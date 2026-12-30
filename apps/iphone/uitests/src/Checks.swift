import XCTest

/// What tests/e2e/iphone/app.ts does for the checks, on the computer around the simulator.
enum Outside {
    static let at = ProcessInfo.processInfo.environment["QIXI_ASK"] ?? "http://127.0.0.1:7460"

    @discardableResult
    static func ask(_ what: String, _ with: [String: String] = [:], body: String? = nil) -> String {
        var c = URLComponents(string: at + what)!
        c.queryItems = with.map { URLQueryItem(name: $0.key, value: $0.value) }
        var r = URLRequest(url: c.url!, timeoutInterval: 130)
        if let body { r.httpMethod = "POST"; r.httpBody = Data(body.utf8) }
        let done = DispatchSemaphore(value: 0), got = Got()
        URLSession.shared.dataTask(with: r) { data, _, error in
            got.text = data.flatMap { String(data: $0, encoding: .utf8) } ?? "no answer: \(String(describing: error))"
            done.signal()
        }.resume()
        done.wait()
        return got.text
    }
    private final class Got: @unchecked Sendable { var text = "" }
}

/// One after the other, in the order of their names: each begins where the one before ended, as a person would go on.
@MainActor
class Checks: XCTestCase {
    lazy var springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override func setUp() async throws { continueAfterFailure = false }

    func picture(_ name: String) { Outside.ask("/picture", ["name": name]) }
    func say(_ words: String) { Outside.ask("/say", ["words": words]) }

    /// Waits for it, and says what was there instead.
    @discardableResult
    func see(_ e: XCUIElement, in app: XCUIApplication, _ what: String, _ seconds: TimeInterval = 40, line: UInt = #line) -> XCUIElement {
        if !e.waitForExistence(timeout: seconds) {
            picture("failed-" + what)
            Outside.ask("/tree", ["name": "failed-" + what], body: app.debugDescription + "\n\n" + springboard.debugDescription)
            XCTFail("Never seen: \(what)", line: line)
        }
        return e
    }
    func words(_ app: XCUIApplication, _ part: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", part)).firstMatch
    }
    /// A button or a link of the page or the app: a web page's buttons are now and then read as other things.
    func thing(_ app: XCUIApplication, _ name: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND (elementType == %d OR elementType == %d)", name, XCUIElement.ElementType.button.rawValue, XCUIElement.ElementType.link.rawValue)).firstMatch
    }
    /// The box to write in at the bottom of Qixi's window: somebody is signed in.
    func box(_ app: XCUIApplication) -> XCUIElement {
        app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == 'Message' AND (elementType == %d OR elementType == %d)", XCUIElement.ElementType.textView.rawValue, XCUIElement.ElementType.textField.rawValue)).firstMatch
    }
    /// The box for a link on the sign-in page.
    func paste(_ link: String, _ app: XCUIApplication) {
        let f = see(app.webViews.textFields.firstMatch, in: app, "the box for the link")
        f.tap()
        f.typeText(link)
        see(thing(app, "Continue"), in: app, "Continue").tap()
    }
    /// The box above the keyboard, and Qixi between the clock and the home bar.
    func boxIsClear(_ app: XCUIApplication, _ name: String) {
        let b = see(box(app), in: app, "the message box")
        picture(name)
        XCTAssertLessThanOrEqual(b.frame.maxY, app.frame.maxY - 20, "the message box is under the home bar")
        b.tap()
        let keys = app.keyboards.firstMatch
        see(keys, in: app, "the keyboard", 15)
        Thread.sleep(forTimeInterval: 1.5)
        picture(name + "-keyboard")
        say("\(name): the box ends at \(Int(b.frame.maxY)), the keyboard begins at \(Int(keys.frame.minY)), the screen is \(Int(app.frame.width)) x \(Int(app.frame.height))")
        XCTAssertLessThanOrEqual(b.frame.maxY, keys.frame.minY + 1, "the keyboard lies over the message box")
        XCTAssertGreaterThan(b.frame.maxY, app.frame.minY + 60, "the message box went out of sight")
    }
}

final class AppChecks: Checks {
    lazy var app = XCUIApplication()
    var base: String { Outside.ask("/base") }

    private func toServer(_ address: String) {
        see(thing(app, "Change server"), in: app, "Change server").tap()
        type(address)
    }
    private func type(_ address: String) {
        let f = see(app.textFields["Server address"], in: app, "the field for the server")
        f.tap()
        if app.buttons["Clear text"].waitForExistence(timeout: 3) { app.buttons["Clear text"].tap() }
        f.typeText(address)
        thing(app, "Open").tap()
    }
    /// Somebody else's phone, so to say: to another server and back, which leaves nothing.
    private func fromTheStart() {
        app.terminate()
        Outside.ask("/away")
        app.launch()
        toServer("nowhere.test")
        see(words(app, "nowhere.test"), in: app, "the other server is away too")
        Outside.ask("/back")
        toServer(base)
        see(words(app, "Sign in to Qixi"), in: app, "the sign-in page")
    }
    /// Apple's own question before the sheet opens.
    private func google(_ answer: String) {
        see(thing(app, "Sign in with Google"), in: app, "Sign in with Google").tap()
        let a = see(springboard.alerts.buttons[answer], in: app, "Apple's question before the sheet")
        picture("apple-asks-before-the-sheet")
        a.tap()
    }

    func test01_FirstStartWithTheServerAway() {
        app.launch()
        // app.qixi.app is this machine here, where nothing answers: a plain page, never a white one.
        see(words(app, "can't be reached just now"), in: app, "away")
        see(words(app, "app.qixi.app"), in: app, "which server")
        see(thing(app, "Try again"), in: app, "Try again")
        picture("first-start-server-away")
    }

    func test02_AnotherServer() {
        app.launch()
        see(thing(app, "Change server"), in: app, "Change server").tap()
        see(words(app, "Which Qixi server?"), in: app, "the question")
        for bad in ["http://qixi.test", "https://someone@qixi.test", "javascript:alert(1)"] {
            type(bad)
            see(words(app, "isn't an address of a Qixi server"), in: app, "refused: " + bad)
        }
        picture("which-server")
        type(base.replacingOccurrences(of: "https://", with: ""))
        see(words(app, "Sign in to Qixi"), in: app, "the sign-in page")
        see(words(app, "copy it and paste it here"), in: app, "the words for the app")
        see(thing(app, "Change server"), in: app, "Change server on the page")
        XCTAssertFalse(words(app, "Get the app").exists, "the app offers itself")
        picture("sign-in-page")
    }

    func test03_AnInvitationPasted() {
        app.launch()
        paste(Outside.ask("/invite", ["name": "Ada"]), app)
        see(thing(app, "Sign in as Ada"), in: app, "Sign in as Ada").tap()
        see(box(app), in: app, "Qixi's window", 120)
        // Ended at once, never having gone out of sight: is the sign-in kept?
        app.terminate()
        app.launch()
        see(box(app), in: app, "still signed in", 120)
        XCTAssertTrue(Outside.ask("/names").contains("QixiApp/1"))
    }

    func test04_TheKeyboardAndTheEdges() {
        app.launch()
        see(box(app), in: app, "Qixi's window", 120)
        Thread.sleep(forTimeInterval: 4)
        boxIsClear(app, "app-window")
    }

    func test05_TurnedAndDark() {
        app.launch()
        see(box(app), in: app, "Qixi's window", 120)
        XCUIDevice.shared.orientation = .landscapeLeft
        Thread.sleep(forTimeInterval: 3)
        picture("app-turned")
        XCUIDevice.shared.orientation = .portrait
        Outside.ask("/dark", ["on": "1"])
        Thread.sleep(forTimeInterval: 3)
        picture("app-dark")
        Outside.ask("/dark", ["on": "0"])
    }

    func test06_TheServerAwayAndBack() {
        app.terminate()
        Outside.ask("/away")
        app.launch()
        see(words(app, "can't be reached just now"), in: app, "away")
        picture("server-away")
        thing(app, "Try again").tap()
        see(words(app, "can't be reached just now"), in: app, "still away")
        Outside.ask("/back")
        see(thing(app, "Try again"), in: app, "Try again").tap()
        see(box(app), in: app, "Qixi again, still signed in", 120)
    }

    func test07_AWrongCertificateIsNeverLetThrough() {
        app.terminate()
        Outside.ask("/certificate", ["right": "0"])
        app.launch()
        see(words(app, "This connection isn't safe"), in: app, "not safe")
        picture("wrong-certificate")
        Outside.ask("/certificate", ["right": "1"])
        thing(app, "Try again").tap()
        see(box(app), in: app, "Qixi again", 120)
    }

    func test08_AnotherServerGetsNothingAndGoogleSignsInWithAnInvitation() {
        fromTheStart()
        paste(Outside.ask("/invite", ["name": "Mei"]), app)
        see(thing(app, "Sign in as Mei"), in: app, "Sign in as Mei")
        google("Cancel")
        // The page didn't notice the sheet: its button must work again.
        let again = see(thing(app, "Sign in with Google"), in: app, "Sign in with Google, again")
        let works = expectation(for: NSPredicate(format: "isEnabled == true"), evaluatedWith: again)
        wait(for: [works], timeout: 10)
        google("Continue")
        see(words(app, "Is this your account?"), in: app, "whose account it is", 60)
        see(words(app, "mei@example.com"), in: app, "the account's address")
        picture("is-this-your-account")
        thing(app, "Add it").tap()
        see(box(app), in: app, "Qixi's window", 120)
        picture("signed-in-with-google")
        XCTAssertEqual(Outside.ask("/given"), URL(string: base).map { "\($0.host!):\($0.port!)" }, "the code went to this server, once")
    }

    func test09_GoogleAlone() {
        fromTheStart()
        google("Continue")
        see(box(app), in: app, "Qixi's window", 120)
    }

    func test10_TheMicrophone() {
        Outside.ask("/mic", ["on": "1"])
        defer { Outside.ask("/mic", ["on": "0"]) }
        app.terminate()
        app.launch()
        see(thing(app, "Ask for the microphone"), in: app, "the page with the microphone").tap()
        // iOS asks for the app, and the app for the server; in which order is WebKit's.
        var asked: [String] = []
        for _ in 0..<20 where asked.count < 2 && !words(app, "answer: ").exists {
            if springboard.alerts.firstMatch.exists {
                picture("microphone-ios-asks")
                let yes = ["Allow", "OK"].map { springboard.alerts.buttons[$0] }.first { $0.exists }
                yes?.tap()
                asked.append("iOS")
            } else if app.alerts.buttons["Allow"].exists {
                XCTAssertTrue(app.alerts.firstMatch.label.contains("qixi.test"))
                picture("microphone-app-asks")
                app.alerts.buttons["Allow"].tap()
                asked.append("the app")
            }
            Thread.sleep(forTimeInterval: 1)
        }
        let answer = see(words(app, "answer: "), in: app, "what the page got").label
        say("microphone: asked by \(asked.joined(separator: ", then ")); the page's \(answer)")
        // This machine may have no microphone at all, which the page is told otherwise.
        XCTAssertFalse(answer.contains("NotAllowedError"), "allowed, and refused all the same")
        if answer.contains("given") { XCTAssertTrue(asked.contains("the app"), "a server got the microphone without the app's question") }
    }
}

/// Today's way, without any app: Safari, and the home screen.
final class SafariChecks: Checks {
    lazy var safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")

    func test20_SafariSignsIn() {
        let base = Outside.ask("/base")
        Outside.ask("/safari", ["url": base])
        XCTAssertTrue(safari.wait(for: .runningForeground, timeout: 60))
        see(words(safari, "Sign in to Qixi"), in: safari, "the sign-in page in Safari", 60)
        see(words(safari, "Add to Home Screen"), in: safari, "how to get the app")
        see(words(safari, "Sign in here first"), in: safari, "sign in first")
        picture("safari-sign-in-page")
        Outside.ask("/safari", ["url": Outside.ask("/invite", ["name": "Lin"])])
        see(thing(safari, "Sign in as Lin"), in: safari, "Sign in as Lin", 60).tap()
        see(box(safari), in: safari, "Qixi's window in Safari", 120)
        Thread.sleep(forTimeInterval: 4)
        boxIsClear(safari, "safari-window")
    }

    /// Looked at, not judged: Safari's own menus are Apple's to change. The log says how far it came.
    func test21_OnTheHomeScreen() {
        safari.activate()
        _ = box(safari).waitForExistence(timeout: 30)
        if safari.keyboards.firstMatch.exists { safari.swipeDown() }
        func press(_ names: [String], in a: XCUIApplication, _ seconds: TimeInterval = 5) -> Bool {
            let e = a.descendants(matching: .any).matching(NSPredicate(format: "(label IN %@ OR identifier IN %@) AND (elementType == %d OR elementType == %d OR elementType == %d)", names, names, XCUIElement.ElementType.button.rawValue, XCUIElement.ElementType.cell.rawValue, XCUIElement.ElementType.menuItem.rawValue)).firstMatch
            guard e.waitForExistence(timeout: seconds), e.isHittable else { return false }
            e.tap()
            return true
        }
        func stop(_ at: String) {
            picture("home-screen-" + at)
            Outside.ask("/tree", ["name": "home-screen-" + at], body: safari.debugDescription)
            say("home screen: not tried further than \(at)")
        }
        if !press(["ShareButton", "Share"], in: safari) {
            guard press(["MoreMenuButton", "More", "Page Menu", "PageFormatMenuButton"], in: safari), press(["ShareButton", "Share"], in: safari) else { return stop("Share") }
        }
        Thread.sleep(forTimeInterval: 2)
        picture("safari-share")
        if !press(["Add to Home Screen"], in: safari) {
            _ = press(["View More", "More"], in: safari)
            safari.swipeUp()
            guard press(["Add to Home Screen"], in: safari) else { return stop("Add to Home Screen") }
        }
        // Another name than our own app's, to tell the two icons apart.
        let name = safari.textFields.firstMatch
        guard name.waitForExistence(timeout: 10) else { return stop("the name") }
        name.tap()
        name.typeText("Web")
        picture("safari-add-to-home-screen")
        guard press(["Add"], in: safari) else { return stop("Add") }
        let icon = springboard.icons.matching(NSPredicate(format: "label CONTAINS 'Web' AND label CONTAINS 'Qixi'")).firstMatch
        guard icon.waitForExistence(timeout: 15), icon.isHittable else { return stop("the icon") }
        picture("home-screen-icon")
        icon.tap()
        Thread.sleep(forTimeInterval: 15)
        picture("home-screen-app")
        let web = XCUIApplication(bundleIdentifier: "com.apple.webapp")
        let signedIn = box(web).waitForExistence(timeout: 30), page = words(web, "Sign in to Qixi").exists
        Outside.ask("/tree", ["name": "home-screen-app"], body: web.debugDescription)
        say("home screen: opened; Safari's sign-in came along: \(signedIn ? "yes" : page ? "no, the sign-in page" : "not told, see the picture")")
    }
}
