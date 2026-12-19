import Foundation

@MainActor
final class ConnectionManager: ObservableObject {
    @Published var state: String = "idle"
    @Published var activeBase: URL?
    private var endpoints: [Endpoint] = []
    private var backoff: TimeInterval = 1
    private var reconnectTask: Task<Void, Never>?

    func updateEndpoints(_ eps: [Endpoint]) {
        // Prefer LAN endpoints from pairing. Do not invent a public tunnel URL.
        endpoints = eps
    }

    func connect() async {
        state = "connecting"
        let picker = EndpointPicker(endpoints: endpoints)
        if let url = await picker.pickReachable() {
            activeBase = url
            state = "connected"
            backoff = 1
            NotificationCenter.default.post(name: .kwokEndpointConnected, object: nil)
        } else {
            state = "unreachable"
            scheduleReconnect()
        }
    }

    func noteTransportFailure(status: Int?) {
        if status == 502 || status == 503 || status == nil {
            state = "reconnecting"
            scheduleReconnect()
        }
    }

    func noteAuthFailure() {
        state = "needs-repair"
        reconnectTask?.cancel()
    }

    private func scheduleReconnect() {
        reconnectTask?.cancel()
        let delay = backoff
        backoff = min(30, backoff * 2)
        reconnectTask = Task {
            try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            await connect()
        }
    }
}

extension Notification.Name {
    static let kwokEndpointConnected = Notification.Name("kwokEndpointConnected")
    static let kwokHostReady = Notification.Name("kwokHostReady")
    static let kwokDesktopPageReady = Notification.Name("kwokDesktopPageReady")
}
