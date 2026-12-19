import Foundation

enum DeviceIdentity {
    private static let key = "kwok.mobile.deviceId"

    static var deviceId: String {
        if let existing = UserDefaults.standard.string(forKey: key), !existing.isEmpty {
            return existing
        }
        let id = UUID().uuidString
        UserDefaults.standard.set(id, forKey: key)
        return id
    }
}
