import Foundation

struct MailboxCalendar: Decodable, Sendable {
    let events: [MailboxEvent]
    let truncated: Bool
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

    var startDate: Date { Date(timeIntervalSince1970: TimeInterval(start)) }
    var endDate: Date { Date(timeIntervalSince1970: TimeInterval(end)) }
    var sourceLabel: String { source == .aj ? "AJ Auto · Værksted" : "Min kalender" }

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
