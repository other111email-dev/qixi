import UIKit

@main
final class App: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let c = UISceneConfiguration(name: nil, sessionRole: session.role)
        c.delegateClass = Scene.self
        return c
    }
}

/// The app's one window. "Change server" is also under the app's icon when it is held (Info.plist): whatever address was
/// typed, and whatever its page shows, there is a way back.
final class Scene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private let shell = Shell()

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let w = TouchWindow(windowScene: scene)
        w.rootViewController = shell
        w.makeKeyAndVisible()
        window = w
        if options.shortcutItem != nil { shell.askServer() }
    }

    func windowScene(_ scene: UIWindowScene, performActionFor item: UIApplicationShortcutItem, completionHandler done: @escaping (Bool) -> Void) {
        shell.askServer()
        done(true)
    }

    /// A backup, on a computer or at Apple, takes neither the sign-in nor what the page keeps.
    func sceneDidEnterBackground(_ scene: UIScene) {
        guard let library = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask).first else { return }
        var no = URLResourceValues()
        no.isExcludedFromBackup = true
        for name in ["WebKit", "Cookies", "HTTPStorages"] {
            var at = library.appendingPathComponent(name)
            try? at.setResourceValues(no) // one that isn't there needs none
        }
    }
}

/// Knows when somebody last touched the app: a page by itself opens nothing outside it without being asked about.
final class TouchWindow: UIWindow {
    private(set) var touched = Date.distantPast

    override func sendEvent(_ event: UIEvent) {
        if event.type == .touches { touched = Date() }
        super.sendEvent(event)
    }
}
