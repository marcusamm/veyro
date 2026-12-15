import XCTest

final class MailboxUITests: XCTestCase {
    @MainActor
    private func requireHittable(_ element: XCUIElement, in app: XCUIApplication,
                                 file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element.waitForExistence(timeout: 10), app.debugDescription, file: file, line: line)
        let canTap = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: element)
        XCTAssertEqual(XCTWaiter.wait(for: [canTap], timeout: 10), .completed,
                       app.debugDescription, file: file, line: line)
    }

    @MainActor
    private func declinePasswordSaveIfPresented(in app: XCUIApplication, beforeTapping row: XCUIElement) {
        let passwordPrompt = NSPredicate(
            format: "label BEGINSWITH[c] %@ OR label BEGINSWITH[c] %@ OR label BEGINSWITH[c] %@",
            "Save Password", "Gem adgangskod", "Vil du gemme adgangskod"
        )
        let decline = NSPredicate(format: "label ==[c] %@ OR label ==[c] %@", "Not Now", "Ikke nu")
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let prompts = [app.sheets, app.alerts, springboard.sheets, springboard.alerts].map {
            $0.matching(passwordPrompt).firstMatch
        }
        // Password AutoFill can present a second window after the inbox has
        // appeared. Recheck both processes while the first row is obscured.
        // Scope the button to this prompt: the inbox also has an "Ikke nu".
        let deadline = Date().addingTimeInterval(35)
        repeat {
            for prompt in prompts where prompt.exists {
                let button = prompt.buttons.matching(decline).firstMatch
                if button.exists, button.isHittable {
                    button.tap()
                    let dismissed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"),
                                                               object: prompt)
                    XCTAssertEqual(XCTWaiter.wait(for: [dismissed], timeout: 15), .completed, app.debugDescription)
                    return
                }
            }
            if row.isHittable {
                // Allow a delayed sheet to settle before taking the snapshot.
                if !prompts[0].waitForExistence(timeout: 3), row.isHittable { return }
            } else {
                _ = prompts[0].waitForExistence(timeout: 1)
            }
        } while Date() < deadline
    }

    @MainActor
    func testLoginReadAndReplyToFixtureMessage() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchArguments = ["-VeyroMailUITestFixture", "-AppleLanguages", "(da)", "-AppleLocale", "da_DK"]
        app.launch()

        let address = app.textFields["Mailadresse"]
        requireHittable(address, in: app)
        address.tap()
        address.typeText("ida@kontor.example")
        let password = app.secureTextFields["Adgangskode"]
        requireHittable(password, in: app)
        password.tap()
        password.typeText("postkasse\n")

        let row = app.buttons["mail-row-41.7"]
        XCTAssertTrue(row.waitForExistence(timeout: 10), app.debugDescription)
        declinePasswordSaveIfPresented(in: app, beforeTapping: row)
        requireHittable(row, in: app)
        let screenshot = XCTAttachment(data: app.screenshot().pngRepresentation, uniformTypeIdentifier: "public.png")
        screenshot.name = "VeyroMail-Indbakke"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        let calendar = app.tabBars.buttons["Kalender"]
        requireHittable(calendar, in: app)
        calendar.tap()
        let mine = app.buttons["Mine tider"]
        let everyone = app.buttons["Alles tider"]
        requireHittable(everyone, in: app)
        everyone.tap()
        let colleague = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Synstjek")).firstMatch
        XCTAssertTrue(colleague.waitForExistence(timeout: 10), app.debugDescription)
        requireHittable(mine, in: app)
        mine.tap()
        let booking = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Hjulskift")).firstMatch
        let tabBar = app.tabBars.firstMatch
        for _ in 0..<3 {
            if booking.waitForExistence(timeout: 2), booking.isHittable,
               booking.frame.maxY < tabBar.frame.minY { break }
            app.swipeUp()
        }
        requireHittable(booking, in: app)
        XCTAssertFalse(colleague.exists, app.debugDescription)
        XCTAssertLessThan(booking.frame.maxY, tabBar.frame.minY, app.debugDescription)
        booking.tap()
        XCTAssertTrue(app.navigationBars["Værkstedsaftale"].waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertFalse(app.buttons["Gem"].exists)
        XCTAssertFalse(app.buttons["Slet aftale"].exists)
        app.buttons["Luk"].tap()
        app.tabBars.buttons["Mail"].tap()
        requireHittable(row, in: app)
        row.tap()

        let fullText = "Har du tid til at se på planen? Vi mødes tirsdag klokken ti."
        let detail = app.descendants(matching: .any).matching(
            NSPredicate(format: "label == %@ OR value == %@", fullText, fullText)
        ).firstMatch
        XCTAssertTrue(detail.waitForExistence(timeout: 10), app.debugDescription)
        let reply = app.buttons.matching(
            NSPredicate(format: "identifier == %@ OR label == %@", "reader-reply", "Svar")
        ).firstMatch
        requireHittable(reply, in: app)
        reply.tap()
        let send = app.buttons["compose-send"]
        XCTAssertTrue(send.waitForExistence(timeout: 10), app.debugDescription)
        let recipient = app.textFields["compose-to"]
        XCTAssertTrue(recipient.waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertEqual(recipient.value as? String, "nora@kontor.example", app.debugDescription)
        let subject = app.textFields["compose-subject"]
        XCTAssertTrue(subject.waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertEqual(subject.value as? String, "Re: Plan for tirsdag", app.debugDescription)
        let body = app.descendants(matching: .any).matching(identifier: "compose-body").firstMatch
        requireHittable(body, in: app)
        body.tap()
        body.typeText("Jeg har set planen.")
        requireHittable(send, in: app)
        XCTAssertTrue(send.isEnabled, app.debugDescription)
        send.tap()

        // The fixture confirms delivery only for a reply bound to this original
        // folder and UID, with the expected recipient, text and security headers.
        let receipt = app.staticTexts["Mailen er sendt."]
        XCTAssertTrue(receipt.waitForExistence(timeout: 10), app.debugDescription)
        let showSent = app.buttons["mail-show-sent"]
        requireHittable(showSent, in: app)
        XCTAssertTrue(app.frame.contains(receipt.frame), app.debugDescription)
        XCTAssertTrue(app.frame.contains(showSent.frame), app.debugDescription)
        showSent.tap()
        requireHittable(app.buttons["mail-row-51.1"], in: app)
        XCTAssertFalse(showSent.exists, app.debugDescription)
    }
}
