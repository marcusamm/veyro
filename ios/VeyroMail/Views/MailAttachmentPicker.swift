import SwiftUI
import PhotosUI
import UniformTypeIdentifiers

private enum AttachmentIssue: LocalizedError {
    case fileLimit, sizeLimit, unreadable

    var errorDescription: String? {
        switch self {
        case .fileLimit: "Du kan vedhæfte op til 30 filer."
        case .sizeLimit: "Vedhæftningerne må tilsammen fylde op til 16 MB."
        case .unreadable: "Filen kunne ikke åbnes. Vælg den igen."
        }
    }
}

private extension MailDraft.Upload {
    static func read(from url: URL, remaining: Int) throws -> Self {
        let values = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard values.isRegularFile == true else { throw AttachmentIssue.unreadable }
        guard (values.fileSize ?? 0) <= remaining else { throw AttachmentIssue.sizeLimit }
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        var bytes = Data()
        while let chunk = try file.read(upToCount: min(64 * 1024, remaining - bytes.count + 1)), !chunk.isEmpty {
            guard bytes.count + chunk.count <= remaining else { throw AttachmentIssue.sizeLimit }
            bytes.append(chunk)
        }
        let name = url.lastPathComponent
        guard !name.isEmpty, name.count <= 255, !name.contains("\\"),
              name.rangeOfCharacter(from: .controlCharacters) == nil else { throw AttachmentIssue.unreadable }
        return Self(filename: name, content: bytes)
    }
}

private struct SelectedPhoto: Transferable {
    let file: MailDraft.Upload
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .image) { received in
            // The picker owns this temporary URL until the import closure returns.
            try Self(file: .read(from: received.file, remaining: MailDraft.Upload.byteLimit))
        }
    }
}

struct MailAttachmentPicker: View {
    @Binding var attachments: [MailDraft.Upload]
    @Binding var importing: Bool
    @Binding var errorText: String?
    @State private var showFiles = false
    @State private var photos: [PhotosPickerItem] = []

    var body: some View {
        Section("Vedhæftninger") {
            Button { showFiles = true } label: { Label("Vælg fra Arkiver", systemImage: "folder") }
            PhotosPicker(selection: $photos, maxSelectionCount: max(1, MailDraft.Upload.countLimit - attachments.count),
                         matching: .images, preferredItemEncoding: .current) {
                Label("Vælg billeder", systemImage: "photo.on.rectangle")
            }
            .onChange(of: photos) { _, selected in
                guard !selected.isEmpty else { return }
                photos = []
                append(count: selected.count) { i, _ in
                    guard let photo = try await selected[i].loadTransferable(type: SelectedPhoto.self) else {
                        throw AttachmentIssue.unreadable
                    }
                    return photo.file
                }
            }
            if importing { ProgressView("Henter vedhæftninger …") }
            ForEach(attachments.indices, id: \.self) { i in
                HStack {
                    Text(attachments[i].filename).lineLimit(2)
                    Spacer()
                    Button(role: .destructive) { attachments.remove(at: i) } label: {
                        Label("Fjern " + attachments[i].filename, systemImage: "minus.circle").labelStyle(.iconOnly)
                    }.buttonStyle(.borderless)
                }
            }
        }
        .disabled(importing)
        .fileImporter(isPresented: $showFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            do {
                let urls = try result.get()
                append(count: urls.count) { i, remaining in
                    let url = urls[i]
                    return try await Task.detached {
                        let scoped = url.startAccessingSecurityScopedResource()
                        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                        return try MailDraft.Upload.read(from: url, remaining: remaining)
                    }.value
                }
            } catch {
                if (error as NSError).code != NSUserCancelledError { errorText = error.localizedDescription }
            }
        }
    }

    private func append(count: Int, load: @escaping (Int, Int) async throws -> MailDraft.Upload) {
        guard !importing, count > 0 else { return }
        guard count <= MailDraft.Upload.countLimit - attachments.count else {
            errorText = AttachmentIssue.fileLimit.localizedDescription
            return
        }
        importing = true
        errorText = nil
        Task { @MainActor in
            defer { importing = false }
            do {
                var remaining = MailDraft.Upload.byteLimit - attachments.reduce(0) { $0 + $1.content.count }
                var added: [MailDraft.Upload] = []
                for i in 0..<count {
                    let file = try await load(i, remaining)
                    guard file.content.count <= remaining else { throw AttachmentIssue.sizeLimit }
                    added.append(file)
                    remaining -= file.content.count
                }
                attachments += added
            } catch { errorText = error.localizedDescription }
        }
    }
}
