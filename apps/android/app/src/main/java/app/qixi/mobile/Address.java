package app.qixi.mobile;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Addresses, read strictly: what isn't plainly https with a name is nobody's. */
final class Address {
    private static final Pattern HTTPS = Pattern.compile("^https://([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::([0-9]{1,5}))?(?:[/?#].*)?$", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Pattern INVITATION = Pattern.compile("^[^?#]*/sign-in#([A-Za-z0-9_-]{1,100})$");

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

    /** The code of an invitation link, or null. */
    static String invitation(String url) {
        Matcher m = INVITATION.matcher(url == null ? "" : url);
        return origin(url) != null && m.matches() ? m.group(1) : null;
    }

    /** The path of an address of this server. */
    static String path(String url) {
        String rest = url.replaceFirst("^https://[^/?#]*", "").replaceFirst("[?#].*$", "");
        return rest.isEmpty() ? "/" : rest;
    }
}
