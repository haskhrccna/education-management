import ExpoModulesCore
import TajweedFormer

/// Expo wrapper around Quran Lab's TajweedFormer SDK.
///
/// The SDK only recognises: it gives what the model heard, never a score. Scoring is the app's own judge
/// (in TypeScript), built on `referenceWords` and `calibrationJson`.
///
/// Licence (NPL-1.3): run on the learner's device only, never on a server; keep results only for that learner
/// and their teacher; no paywall on anything it powers; never present output as a religious ruling.
public final class TajweedModule: Module {
  private let state = TajweedState()

  public func definition() -> ModuleDefinition {
    Name("Tajweed")

    Events("onChunk", "onTakeEvent", "onDownloadProgress")

    /// Whether this build can run the SDK at all (arm64 only: devices and the arm64 Simulator).
    Function("isSupported") { () -> Bool in
      #if arch(arm64)
        return true
      #else
        return false
      #endif
    }

    /// Makes the Client (once per process) and the Model: downloads the model on first use (55.5 MB, needs a
    /// connection), verifies, opens and warms it. Later calls return the same Model.
    AsyncFunction("prepare") { (key: String?, accelerator: Bool?) async throws -> [String: Any] in
      let model = try await self.state.ensureModel(key: key, accelerator: accelerator ?? true)
      return await Serialize.modelInfo(model)
    }

    /// Downloads the model ahead of time, reporting progress on `onDownloadProgress`.
    AsyncFunction("prefetch") { [weak self] (key: String?, accelerator: Bool?) async throws in
      guard let self else { throw CancellationError() }
      let client = try await self.state.ensureClient(key: key, accelerator: accelerator ?? true)
      try await mapErrors { () async throws(TajweedError) in
        try await client.prefetch(onProgress: { [weak self] done, total in
          self?.sendEvent("onDownloadProgress", ["done": Double(done), "total": Double(total)])
        })
      }
    }

    /// Downloads the reference data (about 1 MB, once). Needed before `referenceWords`.
    AsyncFunction("fetchReference") { () async throws in
      let model = try await self.state.requireModel()
      guard let reference = model.reference else { throw ReferenceUnavailableException() }
      try await mapErrors { () async throws(TajweedError) in try await reference.fetch() }
    }

    /// The ayah's phonetic words: units, per-unit flags, madd entries and legal forms. Data for the app's judge.
    AsyncFunction("referenceWords") { (surah: Int, ayah: Int) async throws -> [[String: Any]] in
      let model = try await self.state.requireModel()
      guard let reference = model.reference else { throw ReferenceUnavailableException() }
      let words = try mapErrorsSync { () throws(TajweedError) in try reference.words(surah: surah, ayah: ayah) }
      return words.map(Serialize.referenceWord)
    }

    /// The vocabulary: token names by id, the blank and the word bar.
    AsyncFunction("tokens") { () async throws -> [String: Any] in
      let model = try await self.state.requireModel()
      return Serialize.tokens(model.tokens)
    }

    /// calibration.json exactly as the model ships it, or null.
    AsyncFunction("calibrationJson") { () async throws -> String? in
      let model = try await self.state.requireModel()
      guard let calibration = model.calibration else { return nil }
      return String(data: calibration.data, encoding: .utf8)
    }

    /// Starts one take from the microphone (asks for the permission). Chunks arrive on `onChunk`, events on
    /// `onTakeEvent`. Call `finishTake()` to stop, or after an `ended` event to collect the final result.
    AsyncFunction("startTake") { [weak self] (id: String, options: TakeOptions) async throws in
      guard let self else { throw CancellationError() }
      guard options.sharingConsentConfirmed else { throw ConsentRequiredException() }
      let sessionOptions = TajweedSessionOptions(
        context: options.context,
        endOnSilenceMs: options.endOnSilenceMs
      )
      try await self.state.startTake(
        id: id,
        options: sessionOptions,
        onChunk: { [weak self] chunk in self?.sendEvent("onChunk", ["takeId": id, "chunk": chunk]) },
        onEvent: { [weak self] event in self?.sendEvent("onTakeEvent", ["takeId": id, "event": event]) }
      )
    }

    /// Ends the take (stops the microphone) and returns the final decoded layer.
    AsyncFunction("finishTake") { (id: String) async throws -> [String: Any] in
      try await self.state.finishTake(id: id)
    }

    /// Ends the take and keeps nothing.
    AsyncFunction("cancelTake") { (id: String) async in
      await self.state.takes.cancel(id: id)
    }

    /// A short report of where the SDK stands (no audio, text or identifiers), for support requests.
    AsyncFunction("diagnose") { () async throws -> String in
      await self.state.diagnose()
    }

    OnDestroy {
      let state = self.state
      Task { await state.close() }
    }
  }

  /// The key passed from JS, else the one the config plugin wrote to Info.plist.
  fileprivate static func resolveKey(_ key: String?) throws -> String {
    if let key, !key.isEmpty { return key }
    if let bundled = Bundle.main.object(forInfoDictionaryKey: "QuranLabTajweedKey") as? String, !bundled.isEmpty {
      return bundled
    }
    throw MissingKeyException()
  }
}

// MARK: - Options from JS

struct TakeOptions: Record {
  @Field var sharingConsentConfirmed: Bool = false
  @Field var context: String?
  @Field var endOnSilenceMs: Int?
}

// MARK: - State

extension TajweedSession: CancellableTake {}

actor TajweedState {
  let takes = TakeController<TajweedSession>()
  private var client: TajweedClient?
  private var model: TajweedModel?
  private var preparing: Task<TajweedModel, Error>?
  private var closed = false

  func ensureClient(key: String?, accelerator: Bool) throws -> TajweedClient {
    guard !closed else { throw CancellationError() }
    if let client { return client }
    let resolved = try TajweedModule.resolveKey(key)
    let made = try mapErrorsSync { () throws(TajweedError) in
      try TajweedClient(key: resolved, options: TajweedClientOptions(accelerator: accelerator))
    }
    client = made
    return made
  }

  func ensureModel(key: String?, accelerator: Bool) async throws -> TajweedModel {
    guard !closed else { throw CancellationError() }
    if let model { return model }
    if let preparing {
      let prepared = try await preparing.value
      guard !closed else { throw CancellationError() }
      model = prepared
      return prepared
    }
    let client = try ensureClient(key: key, accelerator: accelerator)
    let task = Task {
      try await mapErrors { () async throws(TajweedError) in try await client.model() }
    }
    preparing = task
    defer { preparing = nil }
    let made = try await task.value
    guard !closed else { throw CancellationError() }
    model = made
    return made
  }

  func requireModel() throws -> TajweedModel {
    guard !closed else { throw CancellationError() }
    guard let model else { throw NotPreparedException() }
    return model
  }

  func startTake(
    id: String,
    options: TajweedSessionOptions,
    onChunk: @escaping @Sendable ([String: Any]) -> Void,
    onEvent: @escaping @Sendable ([String: Any]) -> Void
  ) async throws {
    let model = try requireModel()
    let accepted = try await takes.start(id: id, open: {
      try await mapErrors { () async throws(TajweedError) in try await model.listen(options: options) }
    }) { opened in
      [
        Task {
          for await chunk in opened.chunks { onChunk(Serialize.chunk(chunk)) }
        },
        Task {
          for await event in opened.events { onEvent(Serialize.event(event)) }
        },
      ]
    }
    if !accepted { throw SessionOpenException() }
  }

  func finishTake(id: String) async throws -> [String: Any] {
    let heads = try await takes.finish(id: id) { session in
      try await mapErrors { () async throws(TajweedError) in try await session.finish() }
    }
    guard let heads else { throw NoTakeException() }
    return Serialize.decoded(heads.decoded())
  }

  func diagnose() async -> String {
    guard let client else { return "client: none" }
    return String(describing: await client.diagnose())
  }

  func close() async {
    closed = true
    let pending = preparing
    pending?.cancel()
    await takes.close()
    if let model { await model.close() }
    else if let late = try? await pending?.value { await late.close() }
    model = nil
    client?.close()
    client = nil
  }
}

// MARK: - Errors

/// A TajweedError as a JS error whose `code` is the SDK's stable code (`needs_connection`, `microphone_denied`, ...).
final class TajweedSDKException: Exception {
  let sdkError: TajweedError
  init(_ error: TajweedError) {
    self.sdkError = error
    super.init()
  }
  override var code: String { sdkError.code }
  override var reason: String { "\(sdkError.message) Fix: \(sdkError.fix) (\(sdkError.docs))" }
}

final class MissingKeyException: Exception {
  override var code: String { "missing_key" }
  override var reason: String {
    "No Quran Lab key: pass one to prepare(), or set QURANLAB_IOS_KEY when running the config plugin."
  }
}

final class NotPreparedException: Exception {
  override var code: String { "not_prepared" }
  override var reason: String { "Call prepare() first." }
}

final class NoTakeException: Exception {
  override var code: String { "no_take" }
  override var reason: String { "No take is open: call startTake() first." }
}

final class SessionOpenException: Exception {
  override var code: String { "session_open" }
  override var reason: String { "Another take is already active." }
}

final class ConsentRequiredException: Exception {
  override var code: String { "consent_required" }
  override var reason: String { "Confirm permission for the audio sharing prompt before recording." }
}

final class ReferenceUnavailableException: Exception {
  override var code: String { "reference_missing" }
  override var reason: String { "This model build has no reference data." }
}

func mapErrors<T>(_ body: () async throws(TajweedError) -> T) async throws -> T {
  do {
    return try await body()
  } catch {
    throw TajweedSDKException(error)
  }
}

func mapErrorsSync<T>(_ body: () throws(TajweedError) -> T) throws -> T {
  do {
    return try body()
  } catch {
    throw TajweedSDKException(error)
  }
}

// MARK: - Serialisation to plain JS values

enum Serialize {
  static func modelInfo(_ model: TajweedModel) async -> [String: Any] {
    [
      "id": model.id,
      "version": model.version,
      "build": model.build,
      "contexts": model.contexts,
      "defaultContext": model.defaultContext,
      "backend": backend(await model.backend),
      "hasReference": model.reference != nil,
      "hasCalibration": model.calibration != nil,
    ]
  }

  static func backend(_ backend: TajweedBackend) -> [String: Any] {
    var out: [String: Any] = ["kind": backend.kind.rawValue, "name": backend.name, "stage": backend.stage.rawValue]
    if let reason = backend.reason { out["reason"] = reason }
    return out
  }

  static func tokens(_ tokens: TajweedTokens) -> [String: Any] {
    var out: [String: Any] = [
      "names": (0..<tokens.count).map { tokens.name($0) },
      "blank": tokens.blank,
    ]
    if let bar = tokens.wordBar { out["wordBar"] = bar }
    return out
  }

  static func chunk(_ chunk: TajweedChunk) -> [String: Any] {
    [
      "index": chunk.index,
      "startMs": chunk.startMs,
      "endMs": chunk.endMs,
      "speech": chunk.speech,
      "backend": backend(chunk.backend),
      "decoded": decoded(chunk.decoded),
    ]
  }

  static func decoded(_ decoded: TajweedDecoded) -> [String: Any] {
    [
      "text": decoded.text,
      "tokens": decoded.tokens.map(token),
      "words": decoded.words.map(word),
      "settled": decoded.settled,
      "isFinal": decoded.isFinal,
    ]
  }

  static func token(_ token: TajweedToken) -> [String: Any] {
    var out: [String: Any] = [
      "id": token.id, "name": token.name,
      "firstMs": token.firstMs, "peakMs": token.peakMs, "lastMs": token.lastMs,
    ]
    if let confidence = token.confidence { out["confidence"] = confidence }
    return out
  }

  static func word(_ word: TajweedWord) -> [String: Any] {
    var out: [String: Any] = [
      "index": word.index, "text": word.text, "tokens": word.tokens,
      "firstMs": word.firstMs, "lastMs": word.lastMs,
    ]
    if let confidence = word.confidence { out["confidence"] = confidence }
    return out
  }

  static func event(_ event: TajweedEvent) -> [String: Any] {
    switch event {
    case .speechStarted(let atMs):
      return ["type": "speechStarted", "atMs": atMs]
    case .speechEnded(let atMs, let silenceMs):
      return ["type": "speechEnded", "atMs": atMs, "silenceMs": silenceMs]
    case .interrupted(let cause):
      return ["type": "interrupted", "cause": cause.rawValue]
    case .resumed:
      return ["type": "resumed"]
    case .backendChanged(let backend, let fromChunk):
      return ["type": "backendChanged", "backend": Self.backend(backend), "fromChunk": fromChunk]
    case .ended(let reason):
      var out: [String: Any] = ["type": "ended"]
      switch reason {
      case .silence: out["reason"] = "silence"
      case .background: out["reason"] = "background"
      case .hidden: out["reason"] = "hidden"
      case .interrupted: out["reason"] = "interrupted"
      case .sourceEnd: out["reason"] = "sourceEnd"
      case .limit: out["reason"] = "limit"
      case .error(let error):
        out["reason"] = "error"
        out["errorCode"] = error.code
        out["errorMessage"] = error.message
      @unknown default: out["reason"] = "unknown"
      }
      return out
    @unknown default:
      return ["type": "unknown"]
    }
  }

  static func referenceWord(_ word: TajweedReferenceWord) -> [String: Any] {
    [
      "index": word.index,
      "offset": word.offset,
      "units": word.units,
      "flags": word.flags.map { flag in
        [
          "geminate": flag.geminate, "qalqalahSite": flag.qalqalahSite,
          "qalqalah": flag.qalqalah, "ghunna": flag.ghunna, "tafkheem": flag.tafkheem,
        ] as [String: Any]
      },
      "madd": word.madd.map { madd in
        [
          "unit": madd.unit, "maddClass": madd.maddClass.rawValue, "kind": madd.kind.rawValue,
          "allowed": madd.allowed, "accepted": madd.accepted, "canonical": madd.canonical,
          "maddLetter": madd.maddLetter,
        ] as [String: Any]
      },
      "forms": word.forms.map { form in
        var out: [String: Any] = [
          "start": form.start.rawValue, "end": form.end.rawValue, "mode": form.mode.rawValue,
          "crossAyah": form.crossAyah, "units": form.units,
        ]
        if let wajh = form.wajh { out["wajh"] = wajh }
        return out
      },
      "stoppableAfter": word.stoppableAfter,
    ]
  }
}
