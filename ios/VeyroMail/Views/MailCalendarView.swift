import SwiftUI

struct MailCalendarView: View {
    @ObservedObject var store: MailStore
    @State private var date = Date()
    @State private var events: [MailboxEvent] = []
    @State private var truncated = false
    @State private var loadedDay: Date?
    @State private var request: UUID?
    @State private var problem: String?
    @State private var editor: CalendarEditorItem?

    private var day: Date { Calendar.current.startOfDay(for: date) }

    var body: some View {
        NavigationStack {
            List {
                DatePicker("Dato", selection: $date, displayedComponents: .date)
                    .datePickerStyle(.graphical)
                Section(day.formatted(date: .complete, time: .omitted)) {
                    if let problem {
                        MailProblem(text: problem) { await load(day) }
                    } else if loadedDay != day {
                        ProgressView("Henter aftaler …")
                    } else if events.isEmpty {
                        Text("Ingen aftaler denne dag").foregroundStyle(.secondary)
                    } else {
                        if truncated { Text("Der vises kun en del af dagens aftaler.").foregroundStyle(.secondary) }
                        ForEach(events) { event in
                            Button {
                                editor = CalendarEditorItem(event: event)
                            } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(event.title).font(.headline)
                                    Text(event.timeLabel(on: day))
                                    Text(event.sourceLabel).font(.caption).foregroundStyle(.secondary)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .navigationTitle("Kalender")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("I dag") { date = Date() }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { editor = CalendarEditorItem(event: nil) } label: {
                        Label("Ny aftale", systemImage: "plus")
                    }
                }
            }
            .task(id: day) { await load(day) }
            .refreshable { await load(day) }
            .sheet(item: $editor) { item in
                CalendarEventEditor(store: store, event: item.event, day: day) {
                    await load(day)
                }
            }
        }
    }

    @MainActor private func load(_ selected: Date) async {
        let task = UUID()
        request = task
        problem = nil
        guard let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: selected) else { return }
        do {
            let result = try await store.calendar(from: selected, to: tomorrow)
            guard request == task, day == selected, !Task.isCancelled else { return }
            events = result.events
            truncated = result.truncated
            loadedDay = selected
        } catch {
            if request == task && day == selected && !Task.isCancelled {
                problem = error.localizedDescription
            }
        }
    }
}

private struct CalendarEditorItem: Identifiable {
    let id = UUID()
    let event: MailboxEvent?
}

private struct CalendarEventEditor: View {
    @ObservedObject var store: MailStore
    let event: MailboxEvent?
    let onChange: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var newID = UUID().uuidString.lowercased()
    @State private var title: String
    @State private var location: String
    @State private var notes: String
    @State private var start: Date
    @State private var end: Date
    @State private var busy = false
    @State private var confirmingDelete = false
    @State private var stale = false
    @State private var offerCopy = false
    @State private var problem: String?

    init(store: MailStore, event: MailboxEvent?, day: Date, onChange: @escaping () async -> Void) {
        self.store = store
        self.event = event
        self.onChange = onChange
        let now = Date()
        let cal = Calendar.current
        let defaultTime = cal.isDate(day, inSameDayAs: now)
            ? (cal.nextDate(after: now, matching: DateComponents(minute: 0), matchingPolicy: .nextTime) ?? now)
            : (cal.date(bySettingHour: 9, minute: 0, second: 0, of: day) ?? day)
        _start = State(initialValue: event?.startDate ?? defaultTime)
        _end = State(initialValue: event?.endDate ?? defaultTime.addingTimeInterval(3600))
        _title = State(initialValue: event?.title ?? "")
        _location = State(initialValue: event?.location ?? "")
        _notes = State(initialValue: event?.notes ?? "")
    }

    private var valid: Bool {
        !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
            title.count <= 160 && location.count <= 240 && notes.count <= 2000 &&
            end > start && end.timeIntervalSince(start) <= 366 * 86400
    }

    var body: some View {
        NavigationStack {
            Form {
                if let event, event.source == .aj {
                    Section(event.sourceLabel) {
                        Text(event.title).font(.headline)
                        LabeledContent("Start", value: start.formatted())
                        LabeledContent("Slut", value: end.formatted())
                        if !location.isEmpty { LabeledContent("Sted", value: location).accessibilityIdentifier("calendar-detail-location") }
                        if !notes.isEmpty { Text(notes) }
                    }
                    Link("Åbn værkstedslogin", destination: URL(string: "https://ajauto-slagelse.dk/admin")!)
                } else {
                    Section {
                        TextField("Titel", text: $title)
                        DatePicker("Start", selection: $start)
                            .onChange(of: start) { previous, next in
                                if end <= next {
                                    end = next.addingTimeInterval(max(60, end.timeIntervalSince(previous)))
                                }
                            }
                        DatePicker("Slut", selection: $end, in: start...)
                        TextField("Sted", text: $location)
                        TextField("Noter", text: $notes, axis: .vertical)
                    }
                    if event != nil && !stale {
                        Button("Slet aftale", role: .destructive) { confirmingDelete = true }
                    }
                }
                if let problem { Text(problem).foregroundStyle(.red) }
                if stale {
                    Section {
                        Button("Tilbage til opdateret kalender") { dismiss() }
                        if offerCopy {
                            Button("Gem som ny aftale") { Task { await save(copy: true) } }
                                .disabled(!valid)
                        }
                    }
                }
            }
            .disabled(busy)
            .navigationTitle(event == nil ? "Ny aftale" : (event?.source == .aj ? "Værkstedsaftale" : "Redigér aftale"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(event?.source == .aj ? "Luk" : "Annuller") { dismiss() }.disabled(busy)
                }
                if event?.source != .aj && !stale {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Gem") { Task { await save() } }.disabled(busy || !valid)
                    }
                }
            }
            .interactiveDismissDisabled(busy)
            .confirmationDialog("Vil du slette aftalen?", isPresented: $confirmingDelete, titleVisibility: .visible) {
                Button("Slet aftale", role: .destructive) { Task { await save(deleting: true) } }
                Button("Annuller", role: .cancel) {}
            }
        }
    }

    @MainActor private func save(deleting: Bool = false, copy: Bool = false) async {
        guard !busy, !stale || copy else { return }
        busy = true
        defer { busy = false }
        do {
            if deleting, let event {
                try await store.deleteCalendarEvent(event)
            } else {
                let input = CalendarEventInput(id: copy ? newID : (event?.id ?? newID), title: title, start: Int(start.timeIntervalSince1970),
                                               end: Int(end.timeIntervalSince1970), location: location, notes: notes,
                                               version: copy ? 0 : (event?.version ?? 0))
                try await store.saveCalendarEvent(input)
            }
            await onChange()
            dismiss()
        } catch {
            guard !Task.isCancelled else { return }
            if (error as? MailAPIError)?.statusCode == 409 {
                stale = true
                offerCopy = !deleting
                newID = UUID().uuidString.lowercased()
                problem = deleting
                    ? "Aftalen er ændret. Tjek den opdaterede kalender, før du sletter den."
                    : "Aftalen er ændret eller slettet. Din redigering står stadig her. Du kan gemme den som en separat aftale."
                await onChange()
            } else {
                problem = error.localizedDescription
            }
        }
    }
}
