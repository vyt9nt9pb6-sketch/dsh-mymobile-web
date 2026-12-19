import Foundation
import Combine
import UIKit

@MainActor
final class AppSession: ObservableObject {
    /// No hardcoded LAN IP: LAN comes from the paired/saved address, discovery, or user input.
    /// Public address is personal configuration. It is not built in.
    /// Use the address saved when the user paired, or a public endpoint returned by pairing.
    static var defaultPublicURL: String {
        savedPublicURL() ?? ""
    }
    /// Suggested pairing address for the input field: last entered/saved, else the public address.
    static var suggestedPairingBase: String {
        if let e = LanRoutes.savedEntered(), !e.isEmpty { return e }
        if let p = LanRoutes.savedLanPage(), let pair = LanRoutes.pairURL(forLan: p) { return pair }
        return defaultPublicURL
    }

    @Published var isPaired = false
    @Published var instanceId: String?
    @Published var instanceName: String?
    @Published var endpoints: [Endpoint] = []
    @Published var plugins: [PluginInfo] = []
    @Published var pluginsNote: String?
    @Published var frontendStatus: FrontendStatus = .notObtained
    @Published var linkState: String = "未连接"
    @Published var activeURL: String?
    @Published var desktopPageURL: URL?
    @Published var desktopRouteNote: String = "正在寻找电脑"

    let connection = ConnectionManager()
    private var api: ApiClient?

    enum FrontendStatus {
        case notObtained
        case unavailable(String)
    }

    init() {
        if let token = DeviceCredentialStore.loadToken(),
           let saved = UserDefaults.standard.dictionary(forKey: "kwok.pair.meta") {
            isPaired = true
            instanceId = saved["instanceId"] as? String
            instanceName = saved["instanceName"] as? String
            if let data = saved["endpointsData"] as? Data,
               let eps = try? JSONDecoder().decode([Endpoint].self, from: data) {
                endpoints = eps
                connection.updateEndpoints(eps)
            }
            linkState = "正在连接"
            Task { await reconnect(token: token) }
        }
        Task { await connectDesktopPage() }
        NotificationCenter.default.addObserver(forName: .kwokEndpointConnected, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in
                self?.attachActiveEndpoint()
            }
        }
    }

    func pairWithCode(baseURLString: String, pairCode: String) async throws {
        var baseURLString = LanRoutes.normalize(baseURLString)
        // LAN pairing always goes to the pairing API port (38481), whatever port the user typed.
        if let pair = LanRoutes.pairURL(forLan: baseURLString) { baseURLString = pair }
        guard let base = URL(string: baseURLString), base.scheme == "http" || base.scheme == "https" else {
            throw NSError(domain: "Pair", code: 2, userInfo: [NSLocalizedDescriptionKey: "服务器地址无效"])
        }
        guard pairCode.count == 6, pairCode.allSatisfy({ $0.isNumber }) else {
            throw NSError(domain: "Pair", code: 3, userInfo: [NSLocalizedDescriptionKey: "请输入 6 位数字配对码"])
        }
        let isPublic = base.scheme?.lowercased() == "https"
        let ep = Endpoint(kind: isPublic ? "public" : "lan", url: base.absoluteString, name: isPublic ? "公网" : "局域网")
        connection.updateEndpoints([ep])
        connection.activeBase = base
        let client = ApiClient(baseURL: base, deviceToken: nil)
        struct PairBody: Encodable {
            let pairCode: String
            let deviceId: String
            let device: [String: String]
        }
        let body = PairBody(
            pairCode: pairCode,
            deviceId: DeviceIdentity.deviceId,
            device: [
                "name": UIDevice.current.name,
                "platform": "ios",
                "osVersion": UIDevice.current.systemVersion,
                "appVersion": "1.0"
            ]
        )
        let envelope: OkEnvelope<PairResponseData> = try await client.request(
            method: "POST",
            path: "/kwok-mobile/v1/pair",
            body: body,
            authorized: false
        )
        LanRoutes.saveEntered(base.absoluteString)
        if let page = LanRoutes.pageURL(forLan: base.absoluteString) { LanRoutes.saveLanPage(page) }
        try applyPairSuccess(envelope: envelope, preferredBase: base)
        await connectDesktopPage()
    }

    func pair(with payload: PairingPayload) async throws {
        connection.updateEndpoints(payload.endpoints)
        await connection.connect()
        guard let base = connection.activeBase else {
            throw NSError(domain: "Pair", code: 1, userInfo: [NSLocalizedDescriptionKey: "没有可达地址"])
        }
        let client = ApiClient(baseURL: base, deviceToken: nil)
        struct PairBody: Encodable {
            let pairingTicket: String
            let deviceId: String
            let device: [String: String]
        }
        let body = PairBody(
            pairingTicket: payload.pairingTicket,
            deviceId: DeviceIdentity.deviceId,
            device: [
                "name": UIDevice.current.name,
                "platform": "ios",
                "osVersion": UIDevice.current.systemVersion,
                "appVersion": "1.0"
            ]
        )
        let envelope: OkEnvelope<PairResponseData> = try await client.request(
            method: "POST",
            path: "/kwok-mobile/v1/pair",
            body: body,
            authorized: false
        )
        if let page = LanRoutes.pageURL(forLan: base.absoluteString) { LanRoutes.saveLanPage(page) }
        try applyPairSuccess(envelope: envelope, preferredBase: base)
        await connectDesktopPage()
    }

    private func applyPairSuccess(envelope: OkEnvelope<PairResponseData>, preferredBase: URL) throws {
        try DeviceCredentialStore.saveToken(envelope.data.deviceToken)
        instanceId = envelope.data.instanceId
        instanceName = envelope.data.instanceName
        var eps = envelope.data.endpoints
        if !eps.contains(where: { $0.url == preferredBase.absoluteString }) {
            let preferredPublic = preferredBase.scheme?.lowercased() == "https"
            eps.insert(Endpoint(kind: preferredPublic ? "public" : "lan", url: preferredBase.absoluteString, name: preferredPublic ? "公网" : "局域网"), at: 0)
        }
        endpoints = eps
        endpoints = candidateEndpoints()
        connection.updateEndpoints(endpoints)
        connection.activeBase = preferredBase
        persistMeta()
        api = ApiClient(baseURL: preferredBase, deviceToken: envelope.data.deviceToken)
        isPaired = true
        HostBridge.configure(base: preferredBase, deviceToken: envelope.data.deviceToken)
        activeURL = preferredBase.absoluteString
        linkState = "已连上电脑"
        frontendStatus = .notObtained
        NotificationCenter.default.post(name: .kwokHostReady, object: nil)
        Task { await refreshPlugins() }
    }


    /// AI-HUB style: keep the saved computer, try LAN first, then the fixed public address.
    /// The page itself is the working browser scheme (LAN page port 38081, or the saved public address).
    /// LAN order: saved LAN page (paired or last used) -> LAN endpoints from pairing -> user-entered
    /// address -> scan of the phone's current /24. Nothing is hardcoded.
    func connectDesktopPage() async {
        desktopRouteNote = "正在寻找电脑"
        var tried = Set<String>()
        for page in savedLanPageCandidates() {
            if tried.insert(page).inserted, await desktopPageReady(page) {
                useDesktopPage(page, note: "局域网")
                LanRoutes.saveLanPage(page)
                return
            }
        }
        for page in await LanRoutes.discover() {
            if tried.insert(page).inserted, await desktopPageReady(page) {
                useDesktopPage(page, note: "局域网（自动发现）")
                LanRoutes.saveLanPage(page)
                return
            }
        }
        if let publicURL = Self.savedPublicURL(endpoints: endpoints) {
            let pub = await publicDesktopStatus(publicURL)
            switch pub {
            case .page:
                useDesktopPage(publicURL, note: "公网")
                return
            case .accessLogin:
                // Tunnel answered, but the public entry asks for its own login. Load it so the user can sign in there.
                useDesktopPage(publicURL, note: "公网（需要登录）")
                return
            case .unreachable:
                break
            }
        }
        desktopPageURL = nil
        desktopRouteNote = "局域网和公网都还没连上电脑。点右上角「连接电脑」填写电脑地址或配对。"
    }

    private func desktopPageReady(_ raw: String) async -> Bool {
        guard let url = URL(string: raw) else { return false }
        var req = URLRequest(url: url, timeoutInterval: 3)
        req.httpMethod = "GET"
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else { return false }
            let text = String(data: data, encoding: .utf8) ?? ""
            return text.contains("<html") || text.contains("<!doctype") || text.contains("<!DOCTYPE")
        } catch {
            return false
        }
    }

    private func useDesktopPage(_ raw: String, note: String) {
        desktopPageURL = URL(string: raw)
        desktopRouteNote = note
        activeURL = raw
        NotificationCenter.default.post(name: .kwokDesktopPageReady, object: nil)
    }


    static func savedPublicURL(endpoints: [Endpoint] = []) -> String? {
        if let entered = LanRoutes.savedEntered(), entered.lowercased().hasPrefix("https://") {
            return entered
        }
        for ep in endpoints where ep.kind == "public" && ep.url.lowercased().hasPrefix("https://") {
            return ep.url
        }
        return nil
    }

    private func savedLanPageCandidates() -> [String] {
        var out: [String] = []
        func add(_ raw: String?) {
            guard let raw, let page = LanRoutes.pageURL(forLan: raw), !out.contains(page) else { return }
            out.append(page)
        }
        add(LanRoutes.savedLanPage())
        for ep in endpoints where ep.kind == "lan" { add(ep.url) }
        for ep in endpoints where LanRoutes.isLan(ep.url) { add(ep.url) }
        if let entered = LanRoutes.savedEntered(), LanRoutes.isLan(entered) { add(entered) }
        return out
    }

    private enum PublicStatus { case page, accessLogin, unreachable }

    private func publicDesktopStatus(_ raw: String) async -> PublicStatus {
        guard let url = URL(string: raw) else { return .unreachable }
        var req = URLRequest(url: url, timeoutInterval: 8)
        req.httpMethod = "GET"
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse else { return .unreachable }
            let finalHost = http.url?.host?.lowercased() ?? ""
            if finalHost.contains("cloudflareaccess.com") { return .accessLogin }
            if http.statusCode == 200 {
                let text = String(data: data, encoding: .utf8) ?? ""
                if text.range(of: "<html", options: .caseInsensitive) != nil || text.range(of: "<!doctype", options: .caseInsensitive) != nil {
                    return .page
                }
            }
            return .unreachable
        } catch {
            return .unreachable
        }
    }

    func reconnectSaved() async {
        await connectDesktopPage()
        guard let token = DeviceCredentialStore.loadToken() else {
            linkState = "未配对"
            return
        }
        linkState = "正在连接"
        await reconnect(token: token)
    }

    private func candidateEndpoints() -> [Endpoint] {
        var list = endpoints
        func add(_ ep: Endpoint) {
            if !list.contains(where: { $0.url.trimmingCharacters(in: CharacterSet(charactersIn: "/")) == ep.url.trimmingCharacters(in: CharacterSet(charactersIn: "/")) }) {
                list.append(ep)
            }
        }
        if let page = LanRoutes.savedLanPage(), let pair = LanRoutes.pairURL(forLan: page) {
            add(Endpoint(kind: "lan", url: pair, name: "局域网"))
        }
        if let entered = LanRoutes.savedEntered(), let pair = LanRoutes.pairURL(forLan: entered) {
            add(Endpoint(kind: "lan", url: pair, name: "局域网"))
        }
        if let pub = Self.savedPublicURL(endpoints: endpoints) {
            add(Endpoint(kind: "public", url: pub, name: "公网"))
        }
        return list
    }

    private func reconnect(token: String) async {
        connection.updateEndpoints(candidateEndpoints())
        await connection.connect()
        if connection.activeBase != nil {
            attachActiveEndpoint()
        } else {
            linkState = "未连上电脑"
            activeURL = nil
        }
    }

    private func attachActiveEndpoint() {
        guard let token = DeviceCredentialStore.loadToken(), let base = connection.activeBase else { return }
        let changed = HostBridge.upstreamBase != base || HostBridge.deviceToken != token
        api = ApiClient(baseURL: base, deviceToken: token)
        HostBridge.configure(base: base, deviceToken: token)
        activeURL = base.absoluteString
        linkState = "正在确认配对"
        Task {
            await refreshPlugins()
            if let note = pluginsNote, note.contains("401") || note.contains("unauthorized") || note.contains("revoked") {
                linkState = "配对已失效，需要新的配对码"
                HostBridge.clear()
                NotificationCenter.default.post(name: .kwokHostReady, object: nil)
                return
            }
            linkState = "已连上电脑"
            if changed {
                NotificationCenter.default.post(name: .kwokHostReady, object: nil)
            }
        }
    }

    func refreshPlugins() async {
        guard let api else { return }
        do {
            struct PluginsData: Decodable { let plugins: [PluginInfo] }
            let env: OkEnvelope<PluginsData> = try await api.request(
                method: "GET", path: "/kwok-mobile/v1/plugins", authorized: true)
            plugins = env.data.plugins
            pluginsNote = nil
        } catch ApiClientError.server(let code, let message, _) {
            plugins = []
            pluginsNote = "\(code): \(message)"
        } catch {
            plugins = []
            pluginsNote = error.localizedDescription
        }
    }

    func unpair() async {
        HostBridge.clear()
        if let api {
            struct Empty: Decodable {}
            _ = try? await api.request(method: "POST", path: "/kwok-mobile/v1/devices/self/revoke", body: [String: String](), authorized: true) as OkEnvelope<Empty>
        }
        DeviceCredentialStore.clear()
        UserDefaults.standard.removeObject(forKey: "kwok.pair.meta")
        LanRoutes.clearSaved()
        isPaired = false
        api = nil
        linkState = "未配对"
        activeURL = nil
    }

    private func persistMeta() {
        var dict: [String: Any] = [:]
        dict["instanceId"] = instanceId
        dict["instanceName"] = instanceName
        if let data = try? JSONEncoder().encode(endpoints) {
            dict["endpointsData"] = data
        }
        UserDefaults.standard.set(dict, forKey: "kwok.pair.meta")
    }
}
