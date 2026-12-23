import XCTest

/// Sign up, look around in both orientations, sign out of existence: the path App Review takes.
/// Runs against a throwaway server on the build machine, never against production.
final class WalkTests: XCTestCase {
    let app = XCUIApplication(bundleIdentifier: "money.finman.app")
    let password = "Harbour-Violet-7312"
    var dir = ""

    override func setUp() {
        continueAfterFailure = false
        dir = "/tmp/finman-walk/" + UIDevice.current.name.replacingOccurrences(of: " ", with: "_")
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        XCUIDevice.shared.orientation = .portrait
    }

    override func tearDown() { shot("99-last") }

    func shot(_ name: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "\(dir)/\(name).png"))
    }

    func rotate(_ o: UIDeviceOrientation) { XCUIDevice.shared.orientation = o; sleep(2) }

    func tapText(_ label: String, _ timeout: TimeInterval = 15) {
        let p = NSPredicate(format: "label ==[c] %@", label)
        let web = app.webViews.firstMatch
        let end = Date().addingTimeInterval(timeout)
        while Date() < end {
            for q in [web.buttons, web.links, web.tabs, web.staticTexts] {
                let hit = q.matching(p).allElementsBoundByIndex.first { $0.exists && $0.isHittable }
                if let hit { hit.tap(); return }
            }
            usleep(400_000)
        }
        shot("fail-\(label)")
        XCTFail("no element: \(label)")
    }

    func type(_ field: XCUIElement, _ text: String) {
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.tap()
        sleep(1)
        field.typeText(text)
    }

    /// Screenshots may leave a secure keyboard out; its frame tells whether an empty strip is the keyboard.
    func noteKeyboard(_ place: String) {
        let k = app.keyboards.firstMatch
        let line = "\(place): keyboard exists=\(k.exists) frame=\(k.exists ? "\(k.frame)" : "-") web=\(app.webViews.firstMatch.frame) window=\(app.windows.firstMatch.frame)\n"
        let path = "\(dir)/keyboard.txt"
        let old = (try? String(contentsOfFile: path, encoding: .utf8)) ?? ""
        try? (old + line).write(toFile: path, atomically: true, encoding: .utf8)
    }

    func testWalk() {
        app.launch()
        let web = app.webViews.firstMatch
        XCTAssertTrue(web.waitForExistence(timeout: 30))
        // The web view fills the whole screen: no iPhone window in the middle of an iPad.
        let screen = app.windows.firstMatch.frame
        XCTAssertEqual(web.frame.width, screen.width, accuracy: 1)
        XCTAssertEqual(web.frame.height, screen.height, accuracy: 1)
        if UIDevice.current.userInterfaceIdiom == .pad { XCTAssertGreaterThan(screen.width, 700) }

        tapText("Create account", 30)
        sleep(1)
        shot("01-start")
        if UIDevice.current.userInterfaceIdiom == .pad {
            rotate(.landscapeLeft)
            XCTAssertGreaterThan(app.windows.firstMatch.frame.width, app.windows.firstMatch.frame.height)
            shot("02-start-landscape")
            rotate(.portrait)
        }
        type(web.textFields.firstMatch, "sim\(Int(Date().timeIntervalSince1970))@example.com\n")
        type(web.secureTextFields.firstMatch, password + "\n")
        XCTAssertTrue(web.staticTexts["Transactions"].firstMatch.waitForExistence(timeout: 60))
        sleep(4)
        shot("03-home")
        if UIDevice.current.userInterfaceIdiom == .pad { rotate(.landscapeLeft); shot("04-home-landscape"); rotate(.portrait) }
        tapText("Transactions")
        sleep(3)
        shot("05-transactions")
        if UIDevice.current.userInterfaceIdiom == .pad { rotate(.landscapeLeft); shot("06-transactions-landscape"); rotate(.portrait) }
        deleteAccount()
    }

    /// Settings → Delete account → confirm: the account is gone, the app is back outside.
    func deleteAccount() {
        let web = app.webViews.firstMatch
        if app.windows.firstMatch.frame.width < 1024 { tapText("More"); sleep(1) }
        tapText("Settings")
        sleep(2)
        let open = web.buttons.matching(NSPredicate(format: "label ENDSWITH[c] 'Delete account'")).firstMatch
        XCTAssertTrue(open.waitForExistence(timeout: 10))
        for _ in 0..<25 where !(open.isHittable && open.frame.maxY < app.windows.firstMatch.frame.maxY - 140) { web.swipeUp() }
        open.tap()
        sleep(1)
        type(web.textFields.matching(NSPredicate(format: "label CONTAINS 'DELETE'")).firstMatch, "DELETE")
        shot("07a-delete-word")
        noteKeyboard("word field")
        type(web.secureTextFields.matching(NSPredicate(format: "label CONTAINS[c] 'password'")).allElementsBoundByIndex.last!, password)
        shot("07-delete")
        noteKeyboard("password field")
        let confirm = web.buttons["Delete account for good"].firstMatch
        if !confirm.isHittable { web.swipeUp() }
        confirm.tap()
        let gone = web.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'account is deleted'")).firstMatch
        XCTAssertTrue(gone.waitForExistence(timeout: 30))
        shot("08-deleted")
    }
}
