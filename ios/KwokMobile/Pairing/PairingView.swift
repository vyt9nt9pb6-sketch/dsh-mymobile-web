import SwiftUI

struct PairingView: View {
    @EnvironmentObject var session: AppSession
    var onClose: (() -> Void)? = nil
    @State private var baseURLText: String = AppSession.suggestedPairingBase
    @State private var pairCode: String = ""
    @State private var pasteText = ""
    @State private var showAdvanced = false
    @State private var preview: PairingPayload?
    @State private var errorText = ""
    @State private var busy = false

    var body: some View {
        Form {
            Section {
                Text("配对一次即可。可填电脑的局域网地址（IP 变了也能自动发现），或填写你自己的公网地址，再输入 6 位配对码。主界面打开的是和网页版相同的桌面网页。")
                    .font(.footnote)
                TextField("电脑地址（局域网 IP:端口，或你的公网地址）", text: $baseURLText)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                if !AppSession.defaultPublicURL.isEmpty {
                    Button("使用已保存的公网地址") {
                        baseURLText = AppSession.defaultPublicURL
                    }
                }
                TextField("6 位配对码", text: $pairCode)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.numberPad)
                Button(busy ? "配对中…" : "配对") {
                    Task { await pairWithCode() }
                }
                .disabled(busy || pairCode.trimmingCharacters(in: .whitespacesAndNewlines).count != 6)
            } header: {
                Text("连接电脑")
            }

            if session.isPaired {
                Section("配对记录") {
                    Text(session.instanceName ?? session.instanceId ?? "已保存配对")
                    Text(session.linkState)
                    if let active = session.activeURL {
                        Text(active).font(.caption.monospaced())
                    }
                    Text("上面的「已保存配对」只表示手机里留着上次的凭据，不代表现在已经连上电脑。")
                        .font(.footnote)
                    Button("用已保存的配对重新连接") {
                        Task { await session.reconnectSaved() }
                    }
                    Button("解除配对", role: .destructive) {
                        Task {
                            await session.unpair()
                            onClose?()
                        }
                    }
                }
            }

            DisclosureGroup("高级：粘贴完整票据", isExpanded: $showAdvanced) {
                TextField("JSON 或 base64url", text: $pasteText, axis: .vertical)
                    .lineLimit(3...6)
                Button("解析并配对") { parseAndPair() }
            }

            if let preview {
                Section("将连接") {
                    Text(preview.instanceName ?? preview.instanceId)
                    ForEach(preview.endpoints) { ep in
                        Text("\(ep.kind): \(ep.url)")
                            .font(.caption.monospaced())
                    }
                    Button(busy ? "配对中…" : "确认配对") {
                        Task { await confirm(preview) }
                    }
                    .disabled(busy)
                }
            }
            if !errorText.isEmpty {
                Section("错误") { Text(errorText).foregroundStyle(.red) }
            }
        }
        .navigationTitle("连接电脑")
        .onAppear {
            if baseURLText.isEmpty {
                baseURLText = AppSession.suggestedPairingBase
            }
        }
    }

    private func pairWithCode() async {
        errorText = ""
        busy = true
        defer { busy = false }
        do {
            try await session.pairWithCode(
                baseURLString: baseURLText.trimmingCharacters(in: .whitespacesAndNewlines),
                pairCode: pairCode.trimmingCharacters(in: .whitespacesAndNewlines)
            )
            onClose?()
        } catch {
            errorText = error.localizedDescription
        }
    }

    private func parseAndPair() {
        errorText = ""
        do {
            preview = try PairingDecoder.decode(pasteText)
        } catch {
            preview = nil
            errorText = error.localizedDescription
        }
    }

    private func confirm(_ payload: PairingPayload) async {
        busy = true
        defer { busy = false }
        do {
            try await session.pair(with: payload)
            onClose?()
        } catch {
            errorText = error.localizedDescription
        }
    }
}
