import Foundation

enum PluginsClient {
    static func list(api: ApiClient) async throws -> [PluginInfo] {
        struct PluginsData: Decodable { let plugins: [PluginInfo] }
        let env: OkEnvelope<PluginsData> = try await api.request(
            method: "GET",
            path: "/kwok-mobile/v1/plugins",
            authorized: true
        )
        return env.data.plugins
    }

    static func capabilities(api: ApiClient, pluginId: String) async throws -> Data {
        // Typed capabilities decoding waits for host field confirmation.
        struct Raw: Decodable { let ok: Bool }
        let _: OkEnvelope<Raw> = try await api.request(
            method: "GET",
            path: "/kwok-mobile/v1/plugins/\(pluginId)/capabilities",
            authorized: true
        )
        return Data()
    }
}
