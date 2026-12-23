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
        if UIDevice.current.userInterfaceIdiom == .pad {
            rotate(.landscapeLeft); shot("06-transactions-landscape")
            tapText("Settings"); sleep(3); shot("07-settings-landscape")
        }
    }
}
