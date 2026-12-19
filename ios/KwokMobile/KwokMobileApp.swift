import SwiftUI

@main
struct KwokMobileApp: App {
    @StateObject private var session = AppSession()
    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(session)
        }
    }
}

struct RootView: View {
    @EnvironmentObject var session: AppSession
    @State private var showPairing = false

    var body: some View {
        MainShellView(showPairing: $showPairing)
            .sheet(isPresented: $showPairing) {
                NavigationStack {
                    PairingView(onClose: { showPairing = false })
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) {
                                Button("关闭") { showPairing = false }
                            }
                        }
                }
            }
    }
}
