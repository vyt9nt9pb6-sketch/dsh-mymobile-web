import SwiftUI
import WebKit

struct FrontendContainerView: View {
    @EnvironmentObject var session: AppSession

    var body: some View {
        ZStack(alignment: .topTrailing) {
            FrontendWebView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color(.systemBackground))

            Button {
                NotificationCenter.default.post(name: .kwokOpenPairing, object: nil)
            } label: {
                Text("连接电脑")
                    .font(.caption.weight(.semibold))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(.ultraThinMaterial, in: Capsule())
            }
            .padding(.top, 8)
            .padding(.trailing, 12)
            .accessibilityLabel("连接电脑")
        }
    }
}

struct FrontendWebView: UIViewRepresentable {
    @EnvironmentObject var session: AppSession

    func makeCoordinator() -> Coordinator { Coordinator(session: session) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        let handler = DshAppSchemeHandler()
        config.setURLSchemeHandler(handler, forURLScheme: DshAppSchemeHandler.scheme)
        context.coordinator.schemeHandler = handler

        let uc = config.userContentController
        uc.add(context.coordinator, name: "kwok")
        let bridge = """
        (function(){
          if (typeof Promise.withResolvers !== 'function') {
            Promise.withResolvers = function(){ var a,b; var p=new Promise(function(r,j){a=r;b=j}); return {promise:p,resolve:a,reject:b}; };
          }
          window.kwokMobile = window.kwokMobile || {};
          window.kwokMobile.openPairing = function(){ try { window.webkit.messageHandlers.kwok.postMessage('pair'); } catch(e) {} };
        })();
        """
        uc.addUserScript(WKUserScript(source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.isOpaque = false
        webView.backgroundColor = .systemBackground
        context.coordinator.webView = webView
        context.coordinator.observeHostReady()
        context.coordinator.observeDesktopPage()
        context.coordinator.loadCurrentPage()
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        context.coordinator.session = session
        context.coordinator.loadCurrentPage()
    }

    final class Coordinator: NSObject, WKScriptMessageHandler {
        var schemeHandler: DshAppSchemeHandler?
        var webView: WKWebView?
        var session: AppSession
        var loadedDesktopURL: URL?

        init(session: AppSession) {
            self.session = session
        }

        func observeHostReady() {
            NotificationCenter.default.addObserver(forName: .kwokHostReady, object: nil, queue: .main) { [weak self] _ in
                self?.loadCurrentPage()
            }
        }

        func observeDesktopPage() {
            NotificationCenter.default.addObserver(forName: .kwokDesktopPageReady, object: nil, queue: .main) { [weak self] _ in
                self?.loadCurrentPage()
            }
        }

        @MainActor
        func loadCurrentPage() {
            guard let webView else { return }
            if let url = session.desktopPageURL {
                if loadedDesktopURL != url {
                    loadedDesktopURL = url
                    webView.load(URLRequest(url: url))
                }
                return
            }
            loadedDesktopURL = nil
            injectHostConfig()
            if let url = URL(string: "\(DshAppSchemeHandler.scheme)://localhost/index.html") {
                if webView.url != url {
                    webView.load(URLRequest(url: url))
                }
            }
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "kwok" else { return }
            if (message.body as? String) == "pair" {
                NotificationCenter.default.post(name: .kwokOpenPairing, object: nil)
            }
        }

        @MainActor
        func injectHostConfig() {
            guard let webView else { return }
            let js: String
            if session.isPaired, let base = HostBridge.upstreamBase, let token = HostBridge.deviceToken {
                let http = base.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
                // wsBase mirrors http base with ws scheme
                var ws = http
                if ws.hasPrefix("https://") { ws = "wss://" + ws.dropFirst("https://".count) }
                else if ws.hasPrefix("http://") { ws = "ws://" + ws.dropFirst("http://".count) }
                let payload: [String: String] = ["httpBase": http, "wsBase": ws, "deviceToken": token]
                var json = "null"
                if let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
                   let str = String(data: data, encoding: .utf8) {
                    json = str
                }
                js = "window.__KWOK_HOST__=\(json); if(window.kwokMobile&&window.kwokMobile.setHost){window.kwokMobile.setHost(window.__KWOK_HOST__);}"
            } else {
                js = "window.__KWOK_HOST__=null;"
            }
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }
}

final class DshAppSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "dshapp"

    private let frontendRoot: URL
    private let comboMap: [String: String]
    private let mime: [String: String] = [
        "html": "text/html; charset=utf-8",
        "js": "text/javascript; charset=utf-8",
        "css": "text/css; charset=utf-8",
        "json": "application/json",
        "svg": "image/svg+xml",
        "png": "image/png",
        "webmanifest": "application/manifest+json",
        "map": "application/json",
        "woff2": "font/woff2",
        "ico": "image/x-icon"
    ]

    override init() {
        let bundle = Bundle.main
        if let url = bundle.resourceURL?.appendingPathComponent("Frontend", isDirectory: true),
           FileManager.default.fileExists(atPath: url.path) {
            self.frontendRoot = url
        } else if let idx = bundle.url(forResource: "index", withExtension: "html", subdirectory: "Frontend") {
            self.frontendRoot = idx.deletingLastPathComponent()
        } else {
            self.frontendRoot = bundle.resourceURL ?? bundle.bundleURL
        }
        let mapURL = frontendRoot.appendingPathComponent("offline/combo-map.json")
        if let data = try? Data(contentsOf: mapURL),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: String] {
            self.comboMap = obj
        } else {
            self.comboMap = [:]
        }
        super.init()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(NSError(domain: "dshapp", code: 400))
            return
        }
        let path = url.path

        if path.hasPrefix("/api") || path == "/plugins/events" || path.hasPrefix("/plugins/events") || path.hasPrefix("/kwok-mobile/") {
            Task { @MainActor in
                guard let base = HostBridge.upstreamBase else {
                    self.finish(task: urlSchemeTask, url: url, status: 404, mime: "application/json",
                                body: Data(#"{"ok":false,"error":{"code":"no_host_bridge","message":"Pair with kwok-mobile-host first. Cookie/boot-token proxies are not used."}}"#.utf8))
                    return
                }
                let rewrite: String
                if path.hasPrefix("/kwok-mobile/") {
                    rewrite = path
                } else {
                    rewrite = HostBridge.passthroughPath(for: path)
                }
                self.proxy(task: urlSchemeTask, to: base, rewritePath: rewrite)
            }
            return
        }

        let abs = url.absoluteString
        if let marker = abs.range(of: "/plugins/") {
            let key = "plugins/" + abs[marker.upperBound...]
            if let comboId = comboMap[key] {
                let file = frontendRoot.appendingPathComponent("offline/combo/\(comboId).js")
                respond(file: file, mime: "text/javascript; charset=utf-8", task: urlSchemeTask)
                return
            }
            finish(task: urlSchemeTask, url: url, status: 404, mime: "text/plain", body: Data("combo miss".utf8))
            return
        }

        var rel = path
        if rel == "/" || rel.isEmpty { rel = "/index.html" }
        if rel.hasPrefix("/") { rel.removeFirst() }
        let file = frontendRoot.appendingPathComponent(rel)
        let ext = file.pathExtension.lowercased()
        respond(file: file, mime: mime[ext] ?? "application/octet-stream", task: urlSchemeTask)
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}

    @MainActor
    private func proxy(task: WKURLSchemeTask, to base: URL, rewritePath: String) {
        guard let reqURL = task.request.url else { return }
        var components = URLComponents(url: base, resolvingAgainstBaseURL: false)
        components?.path = rewritePath
        components?.query = URLComponents(url: reqURL, resolvingAgainstBaseURL: false)?.query
        guard let target = components?.url else {
            finish(task: task, url: reqURL, status: 502, mime: "text/plain", body: Data("bad upstream".utf8))
            return
        }
        var up = URLRequest(url: target)
        up.httpMethod = task.request.httpMethod
        up.httpBody = task.request.httpBody
        if let token = HostBridge.deviceToken {
            up.setValue("Device \(token)", forHTTPHeaderField: "Authorization")
        }
        up.setValue("1", forHTTPHeaderField: "X-Kwok-Protocol")
        if let ct = task.request.value(forHTTPHeaderField: "Content-Type") {
            up.setValue(ct, forHTTPHeaderField: "Content-Type")
        }
        URLSession.shared.dataTask(with: up) { data, resp, err in
            if let err {
                task.didFailWithError(err)
                return
            }
            let http = resp as? HTTPURLResponse
            let status = http?.statusCode ?? 502
            var outHeaders: [String: String] = [
                "Content-Type": http?.value(forHTTPHeaderField: "Content-Type") ?? "application/octet-stream"
            ]
            if let len = data?.count { outHeaders["Content-Length"] = String(len) }
            let out = HTTPURLResponse(url: reqURL, statusCode: status, httpVersion: "HTTP/1.1", headerFields: outHeaders)!
            task.didReceive(out)
            task.didReceive(data ?? Data())
            task.didFinish()
        }.resume()
    }

    private func respond(file: URL, mime: String, task: WKURLSchemeTask) {
        guard let reqURL = task.request.url else {
            task.didFailWithError(NSError(domain: "dshapp", code: 400))
            return
        }
        guard FileManager.default.fileExists(atPath: file.path),
              let data = try? Data(contentsOf: file) else {
            finish(task: task, url: reqURL, status: 404, mime: "text/plain", body: Data("not found".utf8))
            return
        }
        finish(task: task, url: reqURL, status: 200, mime: mime, body: data)
    }

    private func finish(task: WKURLSchemeTask, url: URL, status: Int, mime: String, body: Data) {
        let headers = [
            "Content-Type": mime,
            "Content-Length": String(body.count),
            "Access-Control-Allow-Origin": "*"
        ]
        let resp = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        task.didReceive(resp)
        task.didReceive(body)
        task.didFinish()
    }
}
