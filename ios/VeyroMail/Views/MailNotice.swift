struct MailNotice {
    let text: String
    let isWarning: Bool
    private let savedCopy: Bool

    init(error: String) {
        text = error
        isWarning = true
        savedCopy = false
    }

    init(receipt: SendReceipt) {
        savedCopy = receipt.sent && receipt.savedCopy
        let refused = receipt.refused ?? []
        isWarning = !savedCopy || receipt.warning != nil || !refused.isEmpty
        var message: String
        if !receipt.sent {
            message = "Afsendelsen kunne ikke bekræftes. Tjek mappen Sendt, før du prøver igen."
        } else if let warning = receipt.warning, !warning.isEmpty {
            message = warning
        } else {
            message = savedCopy ? "Mailen er sendt." : "Mailen er sendt, men en kopi kunne ikke gemmes i Sendt."
        }
        if !refused.isEmpty { message += " Afvist for " + refused.joined(separator: ", ") + "." }
        text = message
    }

    func sentFolder(in folders: [MailFolder]) -> MailFolder? {
        savedCopy ? folders.first { $0.role == "sent" } : nil
    }
}
