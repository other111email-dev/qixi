import Foundation

/// Addresses, read strictly: what isn't plainly https with a name is nobody's. As the Android app's Address.java.
enum Address {
    /// What the sheet for signing in comes back with (`toApp` in packages/server access/page.ts).
    static let scheme = "app.qixi.mobile"
    static let back = scheme + "://signed-in/"

    /// The groups of a pattern that holds for the whole text; nil: it doesn't.
    private static func groups(_ pattern: String, _ text: String) -> [String?]? {
        guard let regex = try? NSRegularExpression(pattern: "\\A(?:" + pattern + ")\\z", options: .dotMatchesLineSeparators),
              let m = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
        return (0..<m.numberOfRanges).map { i in Range(m.range(at: i), in: text).map { String(text[$0]) } }
    }

    /// "https://name" or "https://name:port"; nil for anything else, also a name with a password before it.
    static func origin(_ url: String) -> String? {
        guard let m = groups("[Hh][Tt][Tt][Pp][Ss]://([A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)(?::([0-9]{1,5}))?(?:[/?#].*)?", url), let name = m[1] else { return nil }
        let port = m[2].flatMap { Int($0) }
        return "https://" + name.lowercased() + (port == nil || port == 443 ? "" : ":\(port!)")
    }

    /// What a person typed or pasted: https:// may be left out.
    static func typed(_ text: String) -> String {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.contains("://") ? t : "https://" + t
    }

    /// An invitation link as the address to open at its server ("/sign-in#code"), or nil. One to a knowledge base says where to
    /// go afterwards (`go`): kept only when that is plainly on the same server; the invitation holds without it too.
    static func invitation(_ url: String) -> String? {
        guard origin(url) != nil, let m = groups("[^?#]*/sign-in(?:\\?([^#]*))?#([A-Za-z0-9_-]{1,100})", url), let code = m[2] else { return nil }
        var go = ""
        if let more = m[1], more.hasPrefix("go=") { go = more.dropFirst(3).replacingOccurrences(of: "%2F", with: "/", options: .caseInsensitive) }
        // Names and single slashes, nothing that a browser could read as another site.
        let within = go.utf16.count <= 300 && groups("(?:/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)+/?", go) != nil
        return "/sign-in" + (within ? "?go=" + go.replacingOccurrences(of: "/", with: "%2F") : "") + "#" + code
    }

    /// The code that the sheet brings back, if it is of `server`; else nil. Any server can send somebody to sign in at another
    /// one: that one's code, given to the server that the app shows, would let it in there as the person.
    static func pass(_ link: String, _ server: String) -> String? {
        let ours = back + "?of=" + server.replacingOccurrences(of: ":", with: "%3A").replacingOccurrences(of: "/", with: "%2F") + "&pass="
        guard link.hasPrefix(ours) else { return nil }
        let pass = String(link.dropFirst(ours.count))
        return groups("[A-Za-z0-9_-]{1,4096}", pass) == nil ? nil : pass
    }

    /// The path of an address of this server.
    static func path(_ url: String) -> String {
        guard let rest = groups("[Hh][Tt][Tt][Pp][Ss]://[^/?#]*([^?#]*).*", url)?[1], !rest.isEmpty else { return "/" }
        return rest
    }
}
