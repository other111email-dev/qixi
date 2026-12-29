package app.qixi.bigbeehive;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;

/**
 * Qixi's setup message (Q0127; packages/workbench agent-forms.ts `setupMessage`): an address and a code that works once, for
 * 15 minutes. The code goes to /connect of that same server and nowhere else, for a key (packages/server access/gate.ts `connect`).
 */
final class Setup {
    private static final Pattern PAGE = Pattern.compile("https://([a-zA-Z0-9.-]+(?::[0-9]{1,5})?)(/k/[A-Za-z0-9_-]{1,64})?/connect\\.md(?![\\w/?#-])");
    private static final Pattern CODE = Pattern.compile("(?<![A-Za-z0-9-])[a-z0-9]{5}(?:-[a-z0-9]{5}){4}(?![A-Za-z0-9-])");
    /** What Qixi calls this phone's connection: under every message, and in the person's list of connected programs. */
    static final String NAME = "BigBeehive on a phone";

    final String host, path, code;

    private Setup(String host, String path, String code) {
        this.host = host;
        this.path = path;
        this.code = code;
    }

    /** Null: it isn't one. */
    static Setup in(CharSequence text) {
        Matcher p = PAGE.matcher(text), c = CODE.matcher(text);
        if (!p.find() || !c.find()) return null;
        return new Setup(p.group(1).toLowerCase(Locale.ROOT), p.group(2) == null ? "" : p.group(2), c.group());
    }

    /** Gets the key and keeps it. */
    void use(Store store) throws Said {
        String key;
        HttpsURLConnection c = null;
        try {
            c = (HttpsURLConnection) URI.create("https://" + host + "/connect").toURL().openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15_000);
            c.setReadTimeout(30_000);
            c.setDoOutput(true);
            byte[] body = ("name=" + URLEncoder.encode(NAME, "UTF-8") + "&code=" + URLEncoder.encode(code, "UTF-8")).getBytes(StandardCharsets.US_ASCII);
            c.setFixedLengthStreamingMode(body.length);
            c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            c.getOutputStream().write(body);
            int status = c.getResponseCode();
            if (status == 404) throw new Said("This code doesn't work any more: it works once, for 15 minutes. Copy a new setup message in Qixi.");
            if (status == 409) throw new Said("Qixi has no room for another program. End one in Qixi, under Your connected programs, then copy a new setup message.");
            if (status == 429) throw new Said("Too many tries just now. Wait a few minutes, then copy a new setup message.");
            String[] l = status == 200 ? read(c.getInputStream()).split("\r?\n") : new String[0];
            if (l.length < 2 || !l[0].matches("[A-Za-z0-9_-]{43}")) throw new Said("What answered at " + host + " doesn't look like Qixi (" + status + ").");
            key = l[0];
        } catch (IOException e) {
            throw new Said(QixiRooms.away(host));
        } finally {
            if (c != null) c.disconnect();
        }
        store.put("key", key, "host", host, "path", path, "me", null);
    }

    private static String read(InputStream in) throws IOException {
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        byte[] b = new byte[1024];
        for (int n; all.size() < 4096 && (n = in.read(b)) >= 0; ) all.write(b, 0, n);
        return new String(all.toByteArray(), StandardCharsets.UTF_8);
    }
}
