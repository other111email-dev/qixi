package app.qixi.mobile;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Addresses, read strictly: what isn't plainly https with a name is nobody's. */
final class Address {
    private static final Pattern HTTPS = Pattern.compile("^https://([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::([0-9]{1,5}))?(?:[/?#].*)?$", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Pattern INVITATION = Pattern.compile("^[^?#]*/sign-in(?:\\?([^#]*))?#([A-Za-z0-9_-]{1,100})$");
    /** Where an invitation to one knowledge base leads: names and single slashes, nothing that a browser could read as another site. */
    private static final Pattern WITHIN = Pattern.compile("^(?:/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)+/?$");
    private static final Pattern PASS = Pattern.compile("^[A-Za-z0-9_-]{1,4096}$");
    /** What the phone's browser opens to come back (toApp in packages/server access/page.ts). */
    static final String BACK = "app.qixi.mobile://signed-in/";

    private Address() {}

    /** "https://name" or "https://name:port"; null for anything else, also a name with a password before it. */
    static String origin(String url) {
        Matcher m = HTTPS.matcher(url == null ? "" : url);
        if (!m.matches()) return null;
        String port = m.group(2);
        return "https://" + m.group(1).toLowerCase(Locale.ROOT) + (port == null || Integer.parseInt(port) == 443 ? "" : ":" + Integer.parseInt(port));
    }

    /** What a person typed or pasted: https:// may be left out. */
    static String typed(String text) {
        String t = text.trim();
        return t.contains("://") ? t : "https://" + t;
    }

    /**
     * An invitation link as the address to open at its server ("/sign-in#code"), or null. One to a knowledge base says where
     * to go afterwards (`go`): kept only when that is plainly on the same server; the invitation holds without it too.
     */
    static String invitation(String url) {
        Matcher m = INVITATION.matcher(url == null ? "" : url);
        if (origin(url) == null || !m.matches()) return null;
        String more = m.group(1), go = more != null && more.startsWith("go=") ? more.substring(3).replaceAll("(?i)%2f", "/") : "";
        boolean within = go.length() <= 300 && WITHIN.matcher(go).matches();
        return "/sign-in" + (within ? "?go=" + go.replace("/", "%2F") : "") + "#" + m.group(2);
    }

    /**
     * The code that the phone's browser brings back, if it is of `server`; else null. Any server can send somebody to sign in
     * at another one: that one's code, given to the server that the app shows, would let it in there as the person.
     */
    static String pass(String link, String server) {
        String ours = BACK + "?of=" + server.replace(":", "%3A").replace("/", "%2F") + "&pass=";
        String pass = link != null && link.startsWith(ours) ? link.substring(ours.length()) : "";
        return PASS.matcher(pass).matches() ? pass : null;
    }

    /** The path of an address of this server. */
    static String path(String url) {
        String rest = url.replaceFirst("^https://[^/?#]*", "").replaceFirst("[?#].*$", "");
        return rest.isEmpty() ? "/" : rest;
    }
}
