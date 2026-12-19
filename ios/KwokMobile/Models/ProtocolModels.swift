import Foundation

enum KwokMobileProtocol {
    static let version = "kwok-mobile/1"
    static let pathPrefix = "/kwok-mobile/v1"
    static let publicBase = ""
}

struct Endpoint: Codable, Identifiable, Hashable {
    var id: String { url }
    let kind: String
    let url: String
    let name: String?
}

struct PairingPayload: Codable {
    let protocolVersion: String
    let instanceId: String
    let instanceName: String?
    let pairingTicket: String
    let expiresAt: Double
    let endpoints: [Endpoint]

    enum CodingKeys: String, CodingKey {
        case protocolVersion = "protocol"
        case instanceId, instanceName, pairingTicket, expiresAt, endpoints
    }
}

struct PairResponseData: Codable {
    let instanceId: String
    let instanceName: String?
    let deviceRecordId: String
    let deviceToken: String
    let expiresAt: Double?
    let endpoints: [Endpoint]
    let capabilities: [String]?
    let serverTime: Double?
    let uiNote: String?
}

struct ApiErrorBody: Codable {
    let ok: Bool
    let error: ApiError?
}

struct ApiError: Codable {
    let code: String
    let message: String
}

struct PluginInfo: Codable, Identifiable {
    var id: String { pluginId }
    let pluginId: String
    let name: String?
    let enabled: Bool?
    let capabilities: [String]?
    enum CodingKeys: String, CodingKey {
        case pluginId = "id"
        case name, enabled, capabilities
    }
}
