import SwiftUI

struct MainShellView: View {
    @EnvironmentObject var session: AppSession
    @Binding var showPairing: Bool

    var body: some View {
        FrontendContainerView()
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            // Do not ignore safe area: keep content clear of Dynamic Island / home indicator.
            // No native navigation title or bottom bar.
            .background(Color(.systemBackground))
            .onReceive(NotificationCenter.default.publisher(for: .kwokOpenPairing)) { _ in
                showPairing = true
            }
    }
}

extension Notification.Name {
    static let kwokOpenPairing = Notification.Name("kwokOpenPairing")
}
