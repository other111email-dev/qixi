package app.qixi.mobile;

import java.util.Objects;

/** Address.java without Android: run by ../../../../check-addresses.sh. */
final class AddressCheck {
    private static final String OURS = "https://qixi.test:7444", BACK = "app.qixi.mobile://signed-in/";
    private static int bad;

    private static void same(String what, String is, String want) {
        if (Objects.equals(is, want)) return;
        bad++;
        System.out.println("FAILS " + what + ": " + is + ", not " + want);
    }

    public static void main(String[] none) {
        // The way back from the phone's browser: only this server's own.
        same("this server's", Address.pass(BACK + "?of=https%3A%2F%2Fqixi.test%3A7444&pass=a-B_9", OURS), "a-B_9");
        for (String link : new String[] {
            BACK + "?of=https%3A%2F%2Fapp.qixi.app&pass=a", BACK + "?of=https%3A%2F%2Fqixi.test&pass=a", BACK + "?of=https%3A%2F%2Fqixi.test%3A74440&pass=a",
            BACK + "?code=a", BACK + "?pass=a", BACK + "?of=&pass=a", BACK, BACK + "?pass=a&of=https%3A%2F%2Fqixi.test%3A7444",
            BACK + "?of=https%3A%2F%2Fapp.qixi.app&of=https%3A%2F%2Fqixi.test%3A7444&pass=a", BACK + "?of=https%3A%2F%2Fqixi.test%3A7444&pass=",
            BACK + "?of=https%3A%2F%2Fqixi.test%3A7444&pass=a&pass=b", BACK + "?of=https%3A%2F%2Fqixi.test%3A7444&pass=a%2F..", "other" + BACK + "?of=https%3A%2F%2Fqixi.test%3A7444&pass=a",
            BACK + "?of=https%3A%2F%2Fqixi.test%3A7444&pass=" + "a".repeat(4097),
        }) same(link.substring(0, Math.min(120, link.length())), Address.pass(link, OURS), null);

        // Invitations, also to one knowledge base.
        same("plain", Address.invitation(OURS + "/sign-in#Ab_-9"), "/sign-in#Ab_-9");
        same("to one knowledge base", Address.invitation(OURS + "/sign-in?go=%2Fk%2Fab-12%2F#Ab"), "/sign-in?go=%2Fk%2Fab-12%2F#Ab");
        same("the same, written otherwise", Address.invitation(OURS + "/sign-in?go=/k/ab-12/#Ab"), "/sign-in?go=%2Fk%2Fab-12%2F#Ab");
        // The invitation holds, the way to somewhere else doesn't.
        for (String go : new String[] {
            "https%3A%2F%2Fevil.example%2F", "%2F%2Fevil.example%2F", "//evil.example", "%2F%5Cevil.example", "%2F%09%2Fevil.example", "%2F.%2F%2Fevil.example", "%2Fk%2F..%2F..%2F", "%2Fk%2F%2Fx",
            "javascript%3Aalert(1)", "k%2Fx", "", "%2Fk%2Fa%2F&go=%2F%2Fevil.example", "%2Fk%2F" + "a".repeat(400),
        }) same(go.substring(0, Math.min(60, go.length())), Address.invitation(OURS + "/sign-in?go=" + go + "#Ab"), "/sign-in#Ab");
        for (String no : new String[] {null, "", "http://qixi.test/sign-in#Ab", OURS + "/sign-in", OURS + "/sign-in#", OURS + "/sign-in#a b", OURS + "/sign-in#a#b", OURS + "/other#Ab", "https://someone@qixi.test/sign-in#Ab", OURS + "/?x=/sign-in#Ab"})
            same(String.valueOf(no), Address.invitation(no), null);
        System.out.println(bad == 0 ? "ok    addresses" : bad + " failed");
        System.exit(bad == 0 ? 0 : 1);
    }
}
