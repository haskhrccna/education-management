// Runs with swiftc on macOS; no microphone, vendor key or device required.
private actor Microphone: CancellableTake {
  private(set) var cancellations = 0
  func cancel() async { cancellations += 1 }
}

@main struct TakeControllerTests {
  static func main() async throws {
    let controller = TakeController<Microphone>()
    let late = Microphone()
    let (started, permission) = AsyncStream<Void>.makeStream()
    let pending = Task {
      try await controller.start(id: "pending", open: {
        permission.yield()
        // Simulate a permission request that succeeds despite task cancellation.
        while !Task.isCancelled { await Task.yield() }
        return late
      }, observe: { _ in fatalError("Observed a cancelled take") })
    }
    for await _ in started { break }
    await controller.cancel(id: "pending")
    do {
      _ = try await pending.value
      fatalError("Cancelled start succeeded")
    } catch is CancellationError {}
    let count = await late.cancellations
    precondition(count == 1)

    let mic = Microphone()
    let accepted = try await controller.start(id: "first", open: { mic }, observe: { _ in [] })
    let competing = try await controller.start(id: "second", open: { late }, observe: { _ in [] })
    precondition(accepted && !competing)
    await controller.cancel(id: "second")
    let untouched = await mic.cancellations
    precondition(untouched == 0)
    let stale = try await controller.finish(id: "first") { _ in
      await controller.cancel(id: "first")
      let next = try await controller.start(id: "second", open: { late }, observe: { _ in [] })
      precondition(next)
      return 1
    }
    let final = try await controller.finish(id: "second") { _ in 2 }
    precondition(stale == nil && final == 2)
    await controller.close()
    let afterClose = try await controller.start(id: "third", open: { mic }, observe: { _ in [] })
    precondition(!afterClose)
    print("TakeController tests passed")
  }
}
