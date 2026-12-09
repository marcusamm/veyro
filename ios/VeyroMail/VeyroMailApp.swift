import SwiftUI

@main
struct VeyroMailApp: App {
    @UIApplicationDelegateAdaptor(MailAppDelegate.self) private var appDelegate
    @StateObject private var store: MailStore
    @AppStorage("veyro-mail-theme") private var theme: MailTheme = .dark
    @Environment(\.scenePhase) private var scenePhase

    init() {
        #if DEBUG && targetEnvironment(simulator)
        if ProcessInfo.processInfo.arguments.contains("-VeyroMailUITestFixture") {
            _store = StateObject(wrappedValue: MailStore(api: SimulatorMailboxFixture.api()))
            return
        }
        #endif
        _store = StateObject(wrappedValue: MailStore())
    }

    var body: some Scene {
        WindowGroup {
            ZStack {
                switch store.phase {
                case .starting, .signingOut:
                    ProgressView(store.phase == .starting ? "Åbner Veyro Mail …" : "Logger ud …")
                case .signedOut:
                    SignInView(store: store)
                case .signedIn:
                    SignedInTabs(store: store).id(store.email)
                case .restoreFailed:
                    VStack(spacing: 18) {
                        Image(systemName: "envelope.badge")
                            .font(.largeTitle)
                            .accessibilityHidden(true)
                        Text("Postkassen kunne ikke åbnes").font(.headline)
                        Text(store.authMessage ?? "Prøv igen om lidt.")
                            .foregroundStyle(.secondary)
                        Button("Prøv igen") { Task { await store.restore() } }
                            .buttonStyle(.borderedProminent)
                        Button("Skift konto") { Task { await store.logout() } }
                    }
                    .multilineTextAlignment(.center)
                    .padding()
                }
                if scenePhase != .active && store.phase == .signedIn {
                    Color.mailPaper.ignoresSafeArea()
                        .overlay { VeyroMark().frame(width: 54, height: 54) }
                        .accessibilityHidden(true)
                }
            }
            .tint(Color(uiColor: .init { traits in
                traits.userInterfaceStyle == .dark
                    ? UIColor(red: 1, green: 153/255, blue: 109/255, alpha: 1)
                    : UIColor(red: 0.66, green: 0.22, blue: 0.07, alpha: 1)
            }))
            .preferredColorScheme(theme.scheme)
            .task { await store.restore() }
        }
    }
}


private struct SignedInTabs: View {
    @ObservedObject var store: MailStore
    @StateObject private var notifications = MailNotifications()
    @Environment(\.scenePhase) private var scenePhase

    private var watchInbox: Bool {
        scenePhase == .active && notifications.permission == .authorized
    }

    var body: some View {
        TabView {
            MailboxView(store: store, notifications: notifications)
                .tabItem { Label("Mail", systemImage: "envelope") }
            MailCalendarView(store: store)
                .tabItem { Label("Kalender", systemImage: "calendar") }
        }
        .task(id: scenePhase) {
            if scenePhase == .active { await notifications.refresh() }
        }
        .task(id: watchInbox) {
            if watchInbox { await notifications.watch(store) }
        }
    }
}
