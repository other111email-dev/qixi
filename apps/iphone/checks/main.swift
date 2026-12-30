// Address.swift without an iPhone: swiftc src/Address.swift checks/main.swift. The same cases as the Android app's AddressCheck.java.
import Foundation

let ours = "https://qixi.test:7444", back = "app.qixi.mobile://signed-in/"
var bad = 0
func same(_ what: String, _ found: String?, _ want: String?) {
    if found == want { return }
    bad += 1
    print("FAILS \(what.prefix(120)): \(found ?? "nil"), not \(want ?? "nil")")
}

same("a name", Address.origin("https://Qixi.Test/k/ab?x#y"), "https://qixi.test")
same("the usual port", Address.origin("https://qixi.test:443"), "https://qixi.test")
same("another port", Address.origin("HTTPS://qixi.test:7444/"), ours)
for no in ["", "http://qixi.test", "https://", "https://someone@qixi.test", "https://qixi.test:x", "https://qixi.test\\.evil.example", "https://qixi.test evil", "javascript:alert(1)", "file:///etc/hosts", "https://\u{212A}elvin.test", "https://qixi.test\n"] {
    same("nobody's: \(no)", Address.origin(no), nil)
}
same("typed", Address.typed("  qixi.test \n"), "https://qixi.test")
same("typed whole", Address.typed("http://qixi.test"), "http://qixi.test")

// The way back from the sheet: only this server's own.
let of = "?of=https%3A%2F%2Fqixi.test%3A7444"
same("this server's", Address.pass(back + of + "&pass=a-B_9", ours), "a-B_9")
for link in [
    back + "?of=https%3A%2F%2Fapp.qixi.app&pass=a", back + "?of=https%3A%2F%2Fqixi.test&pass=a", back + of + "0&pass=a",
    back + "?code=a", back + "?pass=a", back + "?of=&pass=a", back, back + "?pass=a&of=https%3A%2F%2Fqixi.test%3A7444",
    back + "?of=https%3A%2F%2Fapp.qixi.app&of=https%3A%2F%2Fqixi.test%3A7444&pass=a", back + of + "&pass=",
    back + of + "&pass=a&pass=b", back + of + "&pass=a%2F..", "other" + back + of + "&pass=a", back + of + "&pass=a\n",
    back + of + "&pass=" + String(repeating: "a", count: 4097),
] { same(link, Address.pass(link, ours), nil) }

// Invitations, also to one knowledge base.
same("plain", Address.invitation(ours + "/sign-in#Ab_-9"), "/sign-in#Ab_-9")
same("to one knowledge base", Address.invitation(ours + "/sign-in?go=%2Fk%2Fab-12%2F#Ab"), "/sign-in?go=%2Fk%2Fab-12%2F#Ab")
same("the same, written otherwise", Address.invitation(ours + "/sign-in?go=/k/ab-12/#Ab"), "/sign-in?go=%2Fk%2Fab-12%2F#Ab")
// The invitation holds, the way to somewhere else doesn't.
for go in [
    "https%3A%2F%2Fevil.example%2F", "%2F%2Fevil.example%2F", "//evil.example", "%2F%5Cevil.example", "%2F%09%2Fevil.example", "%2F.%2F%2Fevil.example", "%2Fk%2F..%2F..%2F", "%2Fk%2F%2Fx",
    "javascript%3Aalert(1)", "k%2Fx", "", "%2Fk%2Fa%2F&go=%2F%2Fevil.example", "%2Fk%2F" + String(repeating: "a", count: 400),
] { same("goes to \(go)", Address.invitation(ours + "/sign-in?go=" + go + "#Ab"), "/sign-in#Ab") }
for no in ["", "http://qixi.test/sign-in#Ab", ours + "/sign-in", ours + "/sign-in#", ours + "/sign-in#a b", ours + "/sign-in#a#b", ours + "/other#Ab", "https://someone@qixi.test/sign-in#Ab", ours + "/?x=/sign-in#Ab"] {
    same("no invitation: \(no)", Address.invitation(no), nil)
}
same("path", Address.path(ours + "/sign-in/app#x/y?z"), "/sign-in/app")
same("no path", Address.path(ours), "/")
same("no path but a question", Address.path(ours + "?/sign-in/app"), "/")
print(bad == 0 ? "ok    addresses" : "\(bad) failed")
exit(bad == 0 ? 0 : 1)
