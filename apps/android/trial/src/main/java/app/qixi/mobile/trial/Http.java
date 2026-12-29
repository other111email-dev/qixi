package app.qixi.mobile.trial;

import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UnsupportedEncodingException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/** Calls over https, without following anybody elsewhere. Addresses hold no secret; errors repeat neither what was sent nor what came. */
final class Http implements Closeable {
    /** An answer that is read in one piece, and one line of a stream. Bounds, not measurements. */
    private static final int MOST = 32 * 1024 * 1024;
    static final String FORM = "application/x-www-form-urlencoded", JSON = "application/json";

    final int status;
    private final HttpURLConnection c;
    private final InputStream in;

    private Http(HttpURLConnection c) throws IOException {
        this.c = c;
        status = c.getResponseCode();
        InputStream i = status >= 400 ? c.getErrorStream() : c.getInputStream();
        in = i == null ? new java.io.ByteArrayInputStream(new byte[0]) : new java.io.BufferedInputStream(i, 16384);
    }

    /** `body` null: GET. `stop`: hears of the connection, so that somebody else can end it. */
    static Http call(String url, String type, String body, Map<String, String> head, int waitMs, Stop stop) throws IOException {
        if (!url.startsWith("https://")) throw new IOException("only https");
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        if (stop != null) stop.on(c);
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        c.setConnectTimeout(20_000);
        c.setReadTimeout(waitMs);
        c.setRequestProperty("User-Agent", "Qixi-ChatGPT-trial/0.1 (Android)");
        c.setRequestProperty("Accept", JSON);
        c.setRequestProperty("Accept-Encoding", "identity"); // packed, an answer would come in lumps instead of word by word
        if (head != null) for (Map.Entry<String, String> h : head.entrySet()) c.setRequestProperty(h.getKey(), h.getValue());
        if (body != null) {
            byte[] b = body.getBytes(StandardCharsets.UTF_8);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", type);
            // Also: a body of known length that is sent as it goes isn't sent a second time by itself, which could change a design twice.
            c.setFixedLengthStreamingMode(b.length);
            try (OutputStream o = c.getOutputStream()) {
                o.write(b);
            }
        }
        return new Http(c);
    }

    static String form(String... kv) {
        StringBuilder b = new StringBuilder();
        try {
            for (int i = 0; i < kv.length; i += 2) b.append(i == 0 ? "" : "&").append(URLEncoder.encode(kv[i], "UTF-8")).append('=').append(URLEncoder.encode(kv[i + 1], "UTF-8"));
        } catch (UnsupportedEncodingException e) {
            throw new AssertionError("UTF-8");
        }
        return b.toString();
    }

    String head(String name) {
        return c.getHeaderField(name);
    }

    boolean streams() {
        String t = head("Content-Type");
        return t != null && t.toLowerCase(java.util.Locale.ROOT).startsWith("text/event-stream");
    }

    String all() throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] part = new byte[16384];
        for (int n; (n = in.read(part)) >= 0; ) {
            b.write(part, 0, n);
            if (b.size() > MOST) throw new IOException("too long");
        }
        return b.toString("UTF-8");
    }

    /** The next event of a stream (text/event-stream), its data as JSON; null: the end. */
    Json.Obj event() throws IOException {
        StringBuilder data = new StringBuilder();
        for (String l; (l = line()) != null; ) {
            if (l.startsWith("data:")) {
                if (data.length() > 0) data.append('\n');
                data.append(l.startsWith("data: ") ? l.substring(6) : l.substring(5));
                if (data.length() > MOST) throw new IOException("too long");
            } else if (l.isEmpty() && data.length() > 0) {
                String d = data.toString();
                data.setLength(0);
                if (d.equals("[DONE]")) continue;
                try {
                    Object v = Json.read(d);
                    if (v instanceof Json.Obj) return (Json.Obj) v;
                } catch (Json.Bad e) {
                    throw new IOException("not an event");
                }
            }
        }
        return null;
    }

    private String line() throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        for (int c; (c = in.read()) != '\n'; ) {
            if (c < 0) return b.size() == 0 ? null : b.toString("UTF-8");
            if (b.size() > MOST) throw new IOException("too long");
            if (c != '\r') b.write(c);
        }
        return b.toString("UTF-8");
    }

    @Override
    public void close() {
        c.disconnect();
    }

    /** The person's Stop: ends what is under way and what would come next. */
    static final class Stop {
        private HttpURLConnection now;
        private boolean stopped;

        synchronized void on(HttpURLConnection c) throws IOException {
            if (stopped) throw new IOException("stopped");
            now = c;
        }

        /** Not on the window's thread: closing a connection is network too. */
        void stop() {
            HttpURLConnection c;
            synchronized (this) {
                stopped = true;
                c = now;
            }
            if (c != null) c.disconnect();
        }

        synchronized boolean stopped() {
            return stopped;
        }
    }
}
