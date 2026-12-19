import Foundation
#if canImport(Darwin)
import Darwin
#endif

/// LAN routes without any hardcoded computer IP.
/// Sources, in order: user-entered / paired LAN address saved on this phone,
/// LAN endpoints returned by the computer at pairing, then a scan of the
/// phone's current Wi-Fi /24 for the pairing port (38481) and the desktop page port (38081).
enum LanRoutes {
    static let pagePort = 38081
    static let pairPort = 38481
    static let savedLanPageKey = "kwok.lan.page"
    static let savedEnteredKey = "kwok.entered.base"

    /// Normalize what the user typed: trim, add http:// when no scheme, drop trailing slash.
    static func normalize(_ raw: String) -> String {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { return s }
        if !s.lowercased().hasPrefix("http://") && !s.lowercased().hasPrefix("https://") {
            s = "http://" + s
        }
        while s.hasSuffix("/") { s.removeLast() }
        return s
    }

    static func isLan(_ raw: String) -> Bool {
        guard let u = URL(string: normalize(raw)), let scheme = u.scheme?.lowercased() else { return false }
        return scheme == "http" && u.host != nil
    }

    /// Desktop page (the 38081 browser scheme) for a LAN address, whatever port was entered.
    static func pageURL(forLan raw: String) -> String? {
        let s = normalize(raw)
        guard isLan(s), let host = URL(string: s)?.host else { return nil }
        return "http://\(host):\(pagePort)"
    }

    /// Pairing API base (38481) for a LAN address, whatever port was entered.
    static func pairURL(forLan raw: String) -> String? {
        let s = normalize(raw)
        guard isLan(s), let host = URL(string: s)?.host else { return nil }
        return "http://\(host):\(pairPort)"
    }

    static func saveLanPage(_ page: String) {
        UserDefaults.standard.set(page, forKey: savedLanPageKey)
    }

    static func savedLanPage() -> String? {
        UserDefaults.standard.string(forKey: savedLanPageKey)
    }

    static func saveEntered(_ base: String) {
        UserDefaults.standard.set(normalize(base), forKey: savedEnteredKey)
    }

    static func savedEntered() -> String? {
        UserDefaults.standard.string(forKey: savedEnteredKey)
    }

    static func clearSaved() {
        UserDefaults.standard.removeObject(forKey: savedLanPageKey)
        UserDefaults.standard.removeObject(forKey: savedEnteredKey)
    }

    /// IPv4 /24 prefixes of the phone's Wi-Fi (en0) and other non-loopback interfaces.
    static func localPrefixes() -> [String] {
        var prefixes: [String] = []
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0 else { return prefixes }
        defer { freeifaddrs(ifaddr) }
        var ptr = ifaddr
        while let cur = ptr {
            let ifa = cur.pointee
            ptr = ifa.ifa_next
            guard let sa = ifa.ifa_addr, sa.pointee.sa_family == UInt8(AF_INET) else { continue }
            let name = String(cString: ifa.ifa_name)
            if name.hasPrefix("lo") || name.hasPrefix("utun") || name.hasPrefix("ipsec") || name.hasPrefix("pdp_ip") { continue }
            var addr = sa.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr }
            var buf = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
            guard inet_ntop(AF_INET, &addr, &buf, socklen_t(INET_ADDRSTRLEN)) != nil else { continue }
            let ip = String(cString: buf)
            if ip.hasPrefix("127.") || ip.hasPrefix("169.254.") { continue }
            let parts = ip.split(separator: ".")
            guard parts.count == 4 else { continue }
            let prefix = parts[0...2].joined(separator: ".")
            if name == "en0" { prefixes.insert(prefix, at: 0) } else if !prefixes.contains(prefix) { prefixes.append(prefix) }
        }
        var seen = Set<String>()
        return prefixes.filter { seen.insert($0).inserted }
    }

    /// Scan the current /24 for a computer answering the pairing hello on 38481
    /// or serving the desktop page on 38081. Returns desktop page URLs.
    static func discover(timeout: TimeInterval = 0.8, limit: Int = 48) async -> [String] {
        let prefixes = localPrefixes().prefix(2)
        var hosts: [String] = []
        for p in prefixes {
            for i in 1...254 { hosts.append("\(p).\(i)") }
        }
        if hosts.isEmpty { return [] }
        var found: [String] = []
        var index = 0
        while index < hosts.count {
            let slice = Array(hosts[index..<min(index + limit, hosts.count)])
            index += limit
            let hits: [String] = await withTaskGroup(of: String?.self) { group in
                for h in slice {
                    group.addTask {
                        if await helloOK(host: h, timeout: timeout) { return "http://\(h):\(pagePort)" }
                        if await pageOK(host: h, timeout: timeout) { return "http://\(h):\(pagePort)" }
                        return nil
                    }
                }
                var out: [String] = []
                for await r in group { if let r { out.append(r) } }
                return out
            }
            found.append(contentsOf: hits)
            if !found.isEmpty { break }
        }
        return found
    }

    private static func helloOK(host: String, timeout: TimeInterval) async -> Bool {
        guard let url = URL(string: "http://\(host):\(pairPort)/kwok-mobile/v1/hello") else { return false }
        var req = URLRequest(url: url, timeoutInterval: timeout)
        req.httpMethod = "GET"
        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            return (resp as? HTTPURLResponse)?.statusCode == 200
        } catch { return false }
    }

    static func pageOK(host: String, timeout: TimeInterval) async -> Bool {
        guard let url = URL(string: "http://\(host):\(pagePort)/") else { return false }
        var req = URLRequest(url: url, timeoutInterval: timeout)
        req.httpMethod = "GET"
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard (resp as? HTTPURLResponse)?.statusCode == 200 else { return false }
            let text = String(data: data, encoding: .utf8) ?? ""
            return text.range(of: "<html", options: .caseInsensitive) != nil || text.range(of: "<!doctype", options: .caseInsensitive) != nil
        } catch { return false }
    }
}
