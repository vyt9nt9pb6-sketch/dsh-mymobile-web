import Foundation

actor EndpointPicker {
    var endpoints: [Endpoint]
    init(endpoints: [Endpoint]) { self.endpoints = endpoints }

    func pickReachable(timeout: TimeInterval = 1.5) async -> URL? {
        let lan = endpoints.filter { $0.kind == "lan" }
        let publicOnes = endpoints.filter { $0.kind == "public" }
        if let url = await raceHello(lan, timeout: timeout) { return url }
        return await raceHello(publicOnes, timeout: timeout * 2)
    }

    private func raceHello(_ list: [Endpoint], timeout: TimeInterval) async -> URL? {
        await withTaskGroup(of: URL?.self) { group in
            for ep in list {
                group.addTask {
                    guard let base = URL(string: ep.url) else { return nil }
                    guard let hello = URL(string: "/kwok-mobile/v1/hello", relativeTo: base)?.absoluteURL else { return nil }
                    var req = URLRequest(url: hello, timeoutInterval: timeout)
                    req.httpMethod = "GET"
                    do {
                        let (_, resp) = try await URLSession.shared.data(for: req)
                        guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else { return nil }
                        return base
                    } catch {
                        return nil
                    }
                }
            }
            for await result in group {
                if let result {
                    group.cancelAll()
                    return result
                }
            }
            return nil
        }
    }
}
