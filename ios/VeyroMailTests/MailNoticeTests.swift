import XCTest
@testable import VeyroMail

final class MailNoticeTests: XCTestCase {
    private let inbox = MailFolder(id: "inbox", name: "Sendt", role: "inbox", unread: 0)
    private let sent = MailFolder(id: "outgoing", name: "Sent Items", role: "sent", unread: 0)

    func testShortcutRequiresSavedCopyAndCurrentFolderRole() {
        let success = MailNotice(receipt: SendReceipt(sent: true, savedCopy: true, warning: nil, refused: []))
        XCTAssertFalse(success.isWarning)
        XCTAssertEqual(success.sentFolder(in: [inbox, sent]), sent)
        XCTAssertNil(success.sentFolder(in: [inbox]))

        let noCopy = MailNotice(receipt: SendReceipt(sent: true, savedCopy: false, warning: nil, refused: nil))
        XCTAssertTrue(noCopy.isWarning)
        XCTAssertTrue(noCopy.text.contains("ikke gemmes"))
        XCTAssertNil(noCopy.sentFolder(in: [inbox, sent]))
    }

    func testPartialRejectionPreservesServerWarningAndRefusedRecipients() {
        let partial = MailNotice(receipt: SendReceipt(sent: true, savedCopy: true, warning: "Delvist sendt.",
                                                     refused: ["a@example.test", "b@example.test"]))
        XCTAssertTrue(partial.isWarning)
        XCTAssertEqual(partial.text, "Delvist sendt. Afvist for a@example.test, b@example.test.")
        XCTAssertEqual(partial.sentFolder(in: [sent]), sent)
    }

    func testUnconfirmedSubmissionIsNeverReportedAsSent() {
        let unknown = MailNotice(receipt: SendReceipt(sent: false, savedCopy: true, warning: nil, refused: nil))
        XCTAssertTrue(unknown.isWarning)
        XCTAssertTrue(unknown.text.contains("ikke bekræftes"))
        XCTAssertNil(unknown.sentFolder(in: [sent]))
    }
}
