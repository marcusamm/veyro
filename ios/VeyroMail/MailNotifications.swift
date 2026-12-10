import SwiftUI
import UserNotifications

final class MailAppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }
}

@MainActor
final class MailNotifications: ObservableObject {
    @Published private(set) var permission: UNAuthorizationStatus?
    @Published private(set) var requesting = false
    private let center = UNUserNotificationCenter.current()

    func refresh() async { permission = await center.notificationSettings().authorizationStatus }

    func request() async {
        guard !requesting else { return }
        requesting = true
        defer { requesting = false }
        if await center.notificationSettings().authorizationStatus == .notDetermined {
            _ = try? await center.requestAuthorization(options: [.alert, .sound])
        }
        await refresh()
    }

    // IMAP UIDs only increase within one UIDVALIDITY. A fresh folder or login
    // establishes a new baseline so previously received mail stays silent.
    func watch(_ store: MailStore) async {
        var inboxID: String?
        var previous: (validity: Substring, highest: UInt32)?
        var observedEmptyInbox = false
        while !Task.isCancelled {
            do {
                if inboxID == nil {
                    let folders = try await store.folders()
                    try Task.checkCancellation()
                    inboxID = folders.first { $0.role == "inbox" }?.id
                }
                guard let inboxID else {
                    try await Task.sleep(for: .seconds(60))
                    continue
                }
                let page = try await store.messages(folder: inboxID, query: "", cursor: nil)
                try Task.checkCancellation()
                let ids = page.messages.compactMap { item -> (Substring, UInt32)? in
                    let parts = item.id.split(separator: ".")
                    guard parts.count == 2, let uid = UInt32(parts[1]) else { return nil }
                    return (parts[0], uid)
                }
                if let validity = ids.first?.0,
                   let highest = ids.filter({ $0.0 == validity }).map({ $0.1 }).max() {
                    let sameFolderHigh = previous.flatMap { $0.validity == validity ? $0.highest : nil }
                    let arrived = sameFolderHigh.map { highest > $0 } ?? (previous == nil && observedEmptyInbox)
                    previous = (validity, max(highest, sameFolderHigh ?? 0))
                    if arrived {
                        let content = UNMutableNotificationContent()
                        content.title = "Veyro Mail"
                        content.body = "Du har fået ny mail."
                        content.sound = .default
                        let request = UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)
                        try await center.add(request)
                    }
                } else if page.messages.isEmpty {
                    observedEmptyInbox = true
                }
            } catch is CancellationError { return }
            catch { /* Retry temporary mail errors on the next refresh. */ }
            do { try await Task.sleep(for: .seconds(60)) } catch { return }
        }
    }
}
