import Foundation

struct MailboxCalendar: Decodable, Sendable {
    let events: [MailboxEvent]
    let truncated: Bool
    let companyCalendar: CompanyCalendar?
}

enum BookingScope: String, Decodable, Sendable { case mine, all }

struct CompanyCalendar: Decodable, Sendable {
    let name: String
    let scope: BookingScope
}

struct MailboxEvent: Decodable, Identifiable, Sendable {
    enum Source: String, Decodable { case personal, aj }
    let id: String
    let source: Source
    let title: String
    let start: Int
    let end: Int
    let location: String
    let notes: String
    let version: Int
    let staffName: String?

    var startDate: Date { Date(timeIntervalSince1970: TimeInterval(start)) }
    var endDate: Date { Date(timeIntervalSince1970: TimeInterval(end)) }
    var sourceLabel: String {
        guard source == .aj else { return "Min kalender" }
        let staff = staffName ?? notes
        return staff.isEmpty ? "AJ Auto · Værksted" : "AJ Auto · " + staff
    }

    func timeLabel(on day: Date) -> String {
        func label(_ date: Date) -> String {
            date.formatted(date: Calendar.current.isDate(date, inSameDayAs: day) ? .omitted : .abbreviated,
                           time: .shortened)
        }
        return label(startDate) + " – " + label(endDate)
    }
}

struct CalendarEventInput: Encodable, Sendable {
    let id: String
    let title: String
    let start: Int
    let end: Int
    let location: String
    let notes: String
    let version: Int
}
