protocol CancellableTake: Sendable {
  func cancel() async
}

/// JS calls can interleave at every await, including the microphone permission sheet.
actor TakeController<Session: CancellableTake> {
  private var owner: String?
  private var opening: Task<Session, Error>?
  private var cancelling: Task<Void, Never>?
  private var session: Session?
  private var pumps: [Task<Void, Never>] = []
  private var finishing = false
  private var closed = false

  func start(
    id: String,
    open: @escaping @Sendable () async throws -> Session,
    observe: (Session) -> [Task<Void, Never>]
  ) async throws -> Bool {
    guard !closed, owner == nil, opening == nil, cancelling == nil else { return false }
    owner = id
    let pending = Task { try await open() }
    opening = pending
    defer { opening = nil }
    do {
      let opened = try await pending.value
      // The SDK may finish opening even after cancellation. cancel() owns disposal.
      guard owner == id else { throw CancellationError() }
      session = opened
      pumps = observe(opened)
      return true
    } catch {
      owner = nil
      throw error
    }
  }

  func finish<Result>(id: String, collect: (Session) async throws -> Result) async throws -> Result? {
    guard owner == id, let session, !finishing else { return nil }
    finishing = true
    defer { if owner == id { clear() } }
    let result = try await collect(session)
    return owner == id ? result : nil
  }

  private func clear() {
    owner = nil
    session = nil
    finishing = false
    pumps.forEach { $0.cancel() }
    pumps = []
  }

  func cancel(id: String) async {
    guard owner == id else { return }
    let pending = opening
    let current = session
    clear()
    pending?.cancel()
    let disposal = Task {
      if let current {
        await current.cancel()
      } else if let late = try? await pending?.value {
        await late.cancel()
      }
    }
    cancelling = disposal
    await disposal.value
    cancelling = nil
  }

  func close() async {
    closed = true
    if let owner { await cancel(id: owner) }
    await cancelling?.value
  }
}
