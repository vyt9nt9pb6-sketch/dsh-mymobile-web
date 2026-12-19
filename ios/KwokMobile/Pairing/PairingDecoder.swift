import Foundation

enum PairingDecoder {
    static func decode(_ raw: String) throws -> PairingPayload {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            throw PairingError.empty
        }
        let data: Data
        if trimmed.hasPrefix("{") {
            data = Data(trimmed.utf8)
        } else {
            guard let d = Data(base64URLEncoded: trimmed) else {
                throw PairingError.badEncoding
            }
            data = d
        }
        let payload: PairingPayload
        do {
            payload = try JSONDecoder().decode(PairingPayload.self, from: data)
        } catch {
            throw PairingError.badFormat
        }
        guard payload.protocolVersion == KwokMobileProtocol.version else {
            throw PairingError.unsupportedProtocol
        }
        if Date().timeIntervalSince1970 * 1000 > Double(payload.expiresAt) {
            throw PairingError.expired
        }
        return payload
    }
}

enum PairingError: LocalizedError {
    case empty
    case badEncoding
    case badFormat
    case unsupportedProtocol
    case expired

    var errorDescription: String? {
        switch self {
        case .empty:
            return "请先粘贴配对内容，或扫描电脑上的配对二维码。"
        case .badEncoding:
            return "配对内容不是有效的 JSON 或 base64url，请重新复制。"
        case .badFormat:
            return "配对内容格式不正确，请确认复制完整后再试。"
        case .unsupportedProtocol:
            return "协议版本不支持，请更新 App 或电脑端。"
        case .expired:
            return "配对已过期，请在电脑上重新生成。"
        }
    }
}

extension Data {
    init?(base64URLEncoded string: String) {
        var s = string
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        let pad = (4 - s.count % 4) % 4
        s.append(String(repeating: "=", count: pad))
        self.init(base64Encoded: s)
    }
}
