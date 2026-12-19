import Foundation

/// Upstream for host /api and event streams after pairing.
/// Points at the kwok-mobile-host base (device-auth). Paths /api and /plugins/events
/// are rewritten to /kwok-mobile/v1/host/... on that base.
/// Never point at DshProxy (cookie) or boot-token URL forwarders.
@MainActor
enum HostBridge {
    private(set) static var upstreamBase: URL?
    private(set) static var deviceToken: String?

    static func configure(base: URL?, deviceToken: String?) {
        upstreamBase = base
        self.deviceToken = deviceToken
    }

    static func clear() {
        upstreamBase = nil
        deviceToken = nil
    }

    /// Map a dshapp path onto the device-auth host passthrough path.
    static func passthroughPath(for path: String) -> String {
        if path.hasPrefix("/api") || path == "/plugins/events" || path.hasPrefix("/plugins/events") {
            return "/kwok-mobile/v1/host" + path
        }
        return path
    }
}
