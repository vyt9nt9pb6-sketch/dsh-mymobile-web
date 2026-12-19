import Foundation

actor ApiClient {
    var baseURL: URL
    var deviceToken: String?

    init(baseURL: URL, deviceToken: String? = nil) {
        self.baseURL = baseURL
        self.deviceToken = deviceToken
    }

    func request<T: Decodable>(
        method: String,
        path: String,
        body: Encodable? = nil,
        authorized: Bool = true
    ) async throws -> T {
        guard let url = URL(string: path, relativeTo: baseURL)?.absoluteURL else {
            throw URLError(.badURL)
        }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("1", forHTTPHeaderField: "X-Kwok-Protocol")
        req.setValue(DeviceIdentity.deviceId, forHTTPHeaderField: "X-Kwok-Device-Id")
        req.setValue("ios/1.0", forHTTPHeaderField: "X-Kwok-App")
        if authorized, let token = deviceToken {
            req.setValue("Device \(token)", forHTTPHeaderField: "Authorization")
        }
        if let body {
            req.httpBody = try JSONEncoder().encode(AnyEncodable(body))
        }
        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        if http.statusCode >= 400 {
            if let err = try? JSONDecoder().decode(ApiErrorBody.self, from: data), let e = err.error {
                throw ApiClientError.server(code: e.code, message: e.message, status: http.statusCode)
            }
            throw ApiClientError.http(http.statusCode)
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
}

enum ApiClientError: Error, LocalizedError {
    case server(code: String, message: String, status: Int)
    case http(Int)

    var errorDescription: String? {
        switch self {
        case .server(let code, let message, let status):
            return "\(message) (HTTP \(status), \(code))"
        case .http(let status):
            return "服务器返回错误 HTTP \(status)"
        }
    }
}

struct OkEnvelope<T: Decodable>: Decodable {
    let ok: Bool
    let data: T
}

struct AnyEncodable: Encodable {
    private let encodeFunc: (Encoder) throws -> Void
    init(_ value: Encodable) { self.encodeFunc = value.encode }
    func encode(to encoder: Encoder) throws { try encodeFunc(encoder) }
}
