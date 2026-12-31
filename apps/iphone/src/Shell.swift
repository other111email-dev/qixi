import AuthenticationServices
import UIKit
import WebKit

/// The Qixi app for the iPhone (Q0310): one window onto one Qixi server's page, in the iPhone's own web view.
///
/// What holds here, as in the Android app (Q0180):
///  - The page gets nothing that a page in Safari doesn't get: no object and no script of ours is in it. Camera and microphone
///    only for the chosen server, after the app asked for that server and iOS for the app.
///  - Only the chosen server's pages are shown. Everything else opens outside: at once after a touch, else the app asks.
///  - One server at a time: going to another one removes all that the web view keeps of the last.
///  - https only, and a certificate that is wrong is never let through.
///  - Google refuses its sign-in inside apps. The server sends the page to /sign-in/app then; that address opens in Apple's
///    sheet for signing in, which is Safari's, and a code comes back to this app alone. It is good only together with a cookie
///    of this web view, says which server it is of, and no other one gets it.
final class Shell: UIViewController, WKNavigationDelegate, WKUIDelegate, UITextFieldDelegate, ASWebAuthenticationPresentationContextProviding {
    private static let home = "https://app.qixi.app"
    /// After the browser's name. 1: it signs in as said above. The Android app's 2 (its icon) and 3 (sharing, notifications) aren't here.
    private static let name = "Mobile/15E148 QixiApp/1"
    /// Choices: without an answer after this, "can't be reached" instead of a spinner; and how long a touch counts, as in the Android app.
    private static let patience: TimeInterval = 20, touchCounts: TimeInterval = 5
    private static let accent = UIColor(red: 0x3a / 255, green: 0x6e / 255, blue: 0xa5 / 255, alpha: 1)
    /// The sign-in page's colours (packages/server access/page.ts).
    private static let ground = UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0x1e / 255, alpha: 1) : UIColor(white: 0xfa / 255, alpha: 1) }
    private static let words = UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0xdd / 255, alpha: 1) : UIColor(white: 0x33 / 255, alpha: 1) }

    private let kept = UserDefaults.standard
    private let cover = UIScrollView(), stack = UIStackView()
    private let field = UITextField(), wrong = UILabel()
    private var web: WKWebView?
    private var colour: NSKeyValueObservation?
    private var session: ASWebAuthenticationSession?
    /// The page that is wanted, to try again.
    private var wanted = ""
    /// The load failed: whatever the web view shows, it isn't Qixi.
    private var failed = false
    /// Something of Qixi was seen since the start, so Cancel has something to go back to.
    private var shown = false
    private var asksServer = false

    private var server: String { Address.origin(kept.string(forKey: "server") ?? "") ?? Shell.home }
    private func name(_ origin: String) -> String { String(origin.dropFirst("https://".count)) }
    private func ours(_ url: String?) -> Bool { url != nil && Address.origin(url!) == server }

    override func viewDidLoad() {
        super.viewDidLoad()
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        cover.translatesAutoresizingMaskIntoConstraints = false
        cover.backgroundColor = Shell.ground
        cover.addSubview(stack)
        view.addSubview(cover)
        let inside = cover.contentLayoutGuide, frame = cover.frameLayoutGuide
        NSLayoutConstraint.activate([
            cover.topAnchor.constraint(equalTo: view.topAnchor),
            cover.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            cover.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            // Above the keyboard, also with large letters.
            cover.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            inside.widthAnchor.constraint(equalTo: frame.widthAnchor),
            inside.heightAnchor.constraint(greaterThanOrEqualTo: cover.safeAreaLayoutGuide.heightAnchor),
            stack.topAnchor.constraint(greaterThanOrEqualTo: inside.topAnchor, constant: 24),
            stack.bottomAnchor.constraint(lessThanOrEqualTo: inside.bottomAnchor, constant: -24),
            stack.centerXAnchor.constraint(equalTo: inside.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: inside.centerYAnchor),
            stack.widthAnchor.constraint(lessThanOrEqualToConstant: 420),
            stack.widthAnchor.constraint(lessThanOrEqualTo: frame.widthAnchor, constant: -48),
        ])
        field.borderStyle = .roundedRect
        field.font = .preferredFont(forTextStyle: .body)
        field.adjustsFontForContentSizeCategory = true
        field.keyboardType = .URL
        field.textContentType = .URL
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.returnKeyType = .go
        field.clearButtonMode = .whileEditing
        field.placeholder = Shell.home
        field.accessibilityLabel = "Server address"
        field.delegate = self
        wrong.text = "That isn't an address of a Qixi server. It looks like https://app.qixi.app"
        wrong.textColor = .systemRed
        wrong.numberOfLines = 0
        wrong.textAlignment = .center
        wrong.font = .preferredFont(forTextStyle: .footnote)
        wrong.adjustsFontForContentSizeCategory = true
        newWeb()
        go(server + "/")
    }

    // MARK: the server

    /// To another server: first everything of the last one goes.
    private func change(_ to: String, _ url: String) {
        guard to != server else { return go(url) }
        // The page first, so that it can't write anything any more.
        dropWeb()
        shown = false
        say(busy: true, "Opening Qixi…", name(to))
        kept.set(to, forKey: "server")
        kept.removeObject(forKey: "may")
        WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) { [weak self] in
            self?.newWeb()
            self?.go(url)
        }
    }

    // MARK: the page

    private func newWeb() {
        let c = WKWebViewConfiguration()
        c.applicationNameForUserAgent = Shell.name
        c.allowsInlineMediaPlayback = true
        c.mediaTypesRequiringUserActionForPlayback = []
        // Else window.open does nothing, without a word, once a touch is some time ago. No window opens: it all comes to decidePolicyFor.
        c.preferences.javaScriptCanOpenWindowsAutomatically = true
        c.defaultWebpagePreferences.preferredContentMode = .mobile
        let w = WKWebView(frame: .zero, configuration: c)
        w.navigationDelegate = self
        w.uiDelegate = self
        // An iPhone has no Back button: a swipe from the edge, as in Safari.
        w.allowsBackForwardNavigationGestures = true
        // The page keeps clear of the home bar and the keyboard by itself, as on the home screen.
        w.scrollView.contentInsetAdjustmentBehavior = .never
        w.scrollView.bounces = false
        w.isOpaque = false // no white before the page is there
        w.backgroundColor = .clear
        w.translatesAutoresizingMaskIntoConstraints = false
        view.insertSubview(w, belowSubview: cover)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            w.topAnchor.constraint(equalTo: safe.topAnchor),
            w.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            w.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            w.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        colour = w.observe(\.themeColor) { [weak self] _, _ in MainActor.assumeIsolated { self?.paint() } }
        web = w
        paint()
    }

    private func dropWeb() {
        stopWaiting()
        colour = nil
        web?.stopLoading()
        web?.removeFromSuperview()
        web = nil
    }

    /// Around the page, under the clock: the colour that the page says is its own, also for a theme chosen in Qixi.
    private func paint() {
        view.backgroundColor = cover.isHidden ? web?.themeColor ?? Shell.ground : Shell.ground
        setNeedsStatusBarAppearanceUpdate()
    }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        var white: CGFloat = 1, clear: CGFloat = 0
        guard (view.backgroundColor ?? Shell.ground).resolvedColor(with: traitCollection).getWhite(&white, alpha: &clear) else { return .default }
        return white < 0.5 ? .lightContent : .darkContent
    }

    override func traitCollectionDidChange(_ previous: UITraitCollection?) {
        super.traitCollectionDidChange(previous)
        paint()
    }

    /// Opens a page of the chosen server.
    private func go(_ url: String) {
        wanted = url
        failed = false
        guard let web else { return } // on the way to another server
        say(busy: true, "Opening Qixi…", name(server))
        stopWaiting()
        perform(#selector(gaveUp), with: nil, afterDelay: Shell.patience)
        var to = url
        // An address that differs from the open one only after # loads nothing: the page would have to notice, and not each does.
        if let mark = url.firstIndex(of: "#"), let at = web.url?.absoluteString, at.prefix(while: { $0 != "#" }) == url[..<mark] {
            let first = String(url[..<mark]), once = Int(Date().timeIntervalSince1970 * 1000)
            to = "\(first)\(first.contains("?") ? "&" : "?")again=\(once)\(url[mark...])"
        }
        guard let at = URL(string: to) else { return sayAway() }
        web.load(URLRequest(url: at))
    }

    private func stopWaiting() {
        NSObject.cancelPreviousPerformRequests(withTarget: self, selector: #selector(gaveUp), object: nil)
    }

    @objc private func gaveUp() {
        failed = true // before the stop, which says that the load failed
        web?.stopLoading()
        sayAway()
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler decide: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decide(.cancel) }
        if let frame = action.targetFrame, !frame.isMainFrame { return decide(.allow) }
        let to = url.absoluteString
        if action.shouldPerformDownload || to.hasPrefix("blob:") || to.hasPrefix("data:") {
            decide(.cancel)
            return noSaving()
        }
        guard ours(to) else {
            decide(.cancel)
            return leave(url)
        }
        if Address.path(to) == "/sign-in/app" {
            decide(.cancel)
            return signInOutside(url)
        }
        if action.targetFrame == nil { // a window of its own
            decide(.cancel)
            return go(to)
        }
        wanted = to
        decide(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler decide: @escaping @MainActor @Sendable (WKNavigationResponsePolicy) -> Void) {
        guard response.isForMainFrame else { return decide(.allow) }
        // Qixi's own words ("Qixi is starting") come with its mark; without it a proxy says that Qixi isn't there.
        if let r = response.response as? HTTPURLResponse, (502...504).contains(r.statusCode), r.value(forHTTPHeaderField: "x-qixi-server") == nil {
            decide(.cancel)
            return sayAway()
        }
        guard response.canShowMIMEType else {
            decide(.cancel)
            stopWaiting()
            if shown { cover.isHidden = true }
            return noSaving()
        }
        decide(.allow)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        guard ours(webView.url?.absoluteString) else {
            // Not by any way known: a page of somebody else's never stays in this window.
            webView.stopLoading()
            return go(server + "/")
        }
        guard !failed else { return }
        stopWaiting()
        shown = true
        if !asksServer { cover.isHidden = true }
        paint()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        // Stopped for another page, or by one of the answers above ("frame load interrupted").
        if failed || e.code == NSURLErrorCancelled || (e.domain == "WebKitErrorDomain" && e.code == 102) { return }
        let certificate = [NSURLErrorServerCertificateHasBadDate, NSURLErrorServerCertificateUntrusted, NSURLErrorServerCertificateHasUnknownRoot, NSURLErrorServerCertificateNotYetValid]
        sayAway(unsafe: e.domain == NSURLErrorDomain && certificate.contains(e.code))
    }

    /// iOS ended the page, mostly for want of memory.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        go(wanted)
    }

    // MARK: outside

    private func leave(_ url: URL) {
        let to = url.absoluteString
        if to == Address.scheme + "://server" { return askServer() }
        if to.hasPrefix("https://accounts.google.com/o/oauth2/") || to.hasPrefix("https://github.com/login/oauth/authorize") {
            // A server from before it knew the app: what comes back would end in Safari.
            return tell("Not in the app yet", "This Qixi server can't sign you in with an account inside the app until it is updated. Copy an invitation link and paste it on the sign-in page instead.")
        }
        guard ["https", "http", "mailto", "tel"].contains(url.scheme?.lowercased()) else { return }
        // Nobody touched the page just now, or the server took longer than a touch counts: the person says.
        if let w = view.window as? TouchWindow, Date().timeIntervalSince(w.touched) < Shell.touchCounts { return UIApplication.shared.open(url) }
        let a = UIAlertController(title: "Open \((url.host ?? to).prefix(80))?", message: "The page wants to open this outside Qixi.", preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        a.addAction(UIAlertAction(title: "Open", style: .default) { _ in UIApplication.shared.open(url) })
        ask(a) {}
    }

    /// Google, GitHub: in Apple's sheet, with Safari's own cookies, so that somebody signed in there only picks the account.
    private func signInOutside(_ url: URL) {
        guard session == nil else { return }
        let at = server
        let s = ASWebAuthenticationSession(url: url, callbackURLScheme: Address.scheme) { [weak self] back, _ in
            let link = back?.absoluteString ?? "" // none: the sheet was closed
            DispatchQueue.main.async { self?.cameBack(link, at) }
        }
        s.presentationContextProvider = self
        session = s
        if !s.start() { cameBack("", at) }
    }

    private func cameBack(_ link: String, _ at: String) {
        session = nil
        guard at == server else { return }
        if let pass = Address.pass(link, at) { return go(at + "/sign-in/app-back?code=" + pass) }
        if link.hasPrefix(Address.back + "?of=") {
            tell("Not signed in", "That sign-in was for another Qixi server, so the app didn't give it to \(name(at)). If you didn't expect that, don't sign in here: \(name(at)) may have sent you there to get in with your account.")
        }
        // The sheet lay over the page, which didn't notice: its buttons wait to be seen again, as in a browser.
        web?.evaluateJavaScript("document.dispatchEvent(new Event('visibilitychange'))", completionHandler: nil)
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        view.window ?? ASPresentationAnchor()
    }

    // MARK: what the page may ask for

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler decide: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) {
        let from = "\(origin.protocol)://\(origin.host)" + (origin.port == 0 ? "" : ":\(origin.port)")
        guard frame.isMainFrame, ours(from) else { return decide(.deny) }
        let wants: Set<String> = type == .camera ? ["camera"] : type == .microphone ? ["microphone"] : ["camera", "microphone"]
        let what = type == .camera ? "the camera" : type == .microphone ? "the microphone" : "the camera and the microphone"
        let may = Set(kept.stringArray(forKey: "may") ?? [])
        if wants.isSubset(of: may) { return decide(.grant) }
        // iOS asks once for the app, whichever server it shows: so the app itself asks for each server.
        let a = UIAlertController(title: "Let \(name(server)) use \(what)?", message: "For what you do in Qixi, such as photos for the chat or speaking. This holds until you change the server.", preferredStyle: .alert)
        // Not kept: the page's next try asks again, as there is no other place to change one's mind.
        a.addAction(UIAlertAction(title: "Not now", style: .cancel) { _ in decide(.deny) })
        a.addAction(UIAlertAction(title: "Allow", style: .default) { [kept] _ in
            kept.set(Array(may.union(wants)), forKey: "may")
            decide(.grant)
        })
        ask(a) { decide(.deny) }
    }

    // Without these three, a page's own small questions are answered with no before anybody saw them.
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler done: @escaping @MainActor @Sendable () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in done() })
        ask(a, else: done)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler done: @escaping @MainActor @Sendable (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in done(true) })
        ask(a) { done(false) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler done: @escaping @MainActor @Sendable (String?) -> Void) {
        let a = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        a.addTextField { $0.text = defaultText }
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done(nil) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { [weak a] _ in done(a?.textFields?.first?.text ?? "") })
        ask(a) { done(nil) }
    }

    /// One question at a time, whatever the page does. `no`: this one can't be asked now.
    private func ask(_ a: UIAlertController, else no: @MainActor () -> Void) {
        guard presentedViewController == nil, session == nil, view.window != nil else { return no() }
        present(a, animated: true)
    }

    private func tell(_ title: String, _ why: String) {
        let a = UIAlertController(title: title, message: why, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default))
        ask(a) {}
    }

    private func noSaving() {
        tell("Not in the app yet", "Saving files from the app doesn't work yet. Open Qixi in Safari for that.")
    }

    // MARK: what lies over the page: opening, away, which server

    private func sayAway(unsafe: Bool = false) {
        failed = true
        stopWaiting()
        guard !asksServer else { return }
        if unsafe {
            say("This connection isn't safe", "\(name(server)) couldn't show that it is really itself, so nothing was sent to it. In a café or hotel, sign in to the Wi-Fi first. Otherwise ask whoever runs the server.")
        } else {
            say("Qixi can't be reached just now", "Your internet connection may be off, or the server (\(name(server))) is away for a moment.")
        }
        button("Try again", main: true) { [weak self] in
            guard let self else { return }
            self.go(self.wanted)
        }
        button("Change server") { [weak self] in self?.askServer() }
    }

    func askServer() {
        loadViewIfNeeded()
        guard web != nil, !asksServer else { return }
        say("Which Qixi server?", "Its address, or the whole invitation link you were sent. For another server than \(name(server)) the app forgets its sign-in there and everything it kept of it. \(name(server)) goes on listing this phone as signed in: to end that too, sign out in Qixi's Settings first.")
        asksServer = true
        field.text = server
        wrong.isHidden = true
        stack.addArrangedSubview(field)
        field.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        stack.addArrangedSubview(wrong)
        button("Open", main: true) { [weak self] in self?.openTyped() }
        button("Cancel") { [weak self] in self?.closeServer() }
    }

    private func openTyped() {
        let url = Address.typed(field.text ?? "")
        guard let origin = Address.origin(url) else {
            wrong.isHidden = false
            UIAccessibility.post(notification: .layoutChanged, argument: wrong)
            return
        }
        asksServer = false
        view.endEditing(true)
        change(origin, origin + (Address.invitation(url) ?? "/"))
    }

    private func closeServer() {
        asksServer = false
        view.endEditing(true)
        if shown && !failed { cover.isHidden = true; paint() } else { go(wanted) }
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        openTyped()
        return true
    }

    /// `busy`: something is on its way.
    private func say(busy: Bool = false, _ title: String, _ why: String) {
        asksServer = false
        for v in stack.arrangedSubviews { v.removeFromSuperview() }
        if busy {
            let turning = UIActivityIndicatorView(style: .large)
            turning.startAnimating()
            stack.addArrangedSubview(turning)
        }
        let heading = label(title, .title3)
        heading.accessibilityTraits = .header
        stack.addArrangedSubview(heading)
        stack.addArrangedSubview(label(why, .subheadline))
        cover.isHidden = false
        paint()
        UIAccessibility.post(notification: .screenChanged, argument: heading)
    }

    private func label(_ text: String, _ style: UIFont.TextStyle) -> UILabel {
        let l = UILabel()
        l.text = text
        l.font = .preferredFont(forTextStyle: style)
        l.adjustsFontForContentSizeCategory = true
        l.textColor = Shell.words
        l.textAlignment = .center
        l.numberOfLines = 0
        return l
    }

    private func button(_ words: String, main: Bool = false, _ press: @escaping () -> Void) {
        var c: UIButton.Configuration = main ? .filled() : .gray()
        c.title = words
        c.cornerStyle = .capsule
        if main { c.baseBackgroundColor = Shell.accent; c.baseForegroundColor = .white } else { c.baseForegroundColor = Shell.words }
        c.contentInsets = NSDirectionalEdgeInsets(top: 13, leading: 24, bottom: 13, trailing: 24)
        stack.addArrangedSubview(UIButton(configuration: c, primaryAction: UIAction { _ in press() }))
    }
}
