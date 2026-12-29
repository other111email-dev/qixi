package app.qixi.mobile.trial;

import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The one Qixi server this phone's agent works on: the one-time code of Qixi's setup message exchanged for a key (Q0127,
 * packages/server access/connect-page.ts), and its tools over MCP (Q0081, packages/mcp/src/http.ts). The key goes to that
 * server's /mcp and nowhere else.
 */
final class Mcp {
    private static final String VERSION = "2025-06-18";
    /** A tool may wait for the person's yes in Qixi, or work for minutes. A choice. */
    private static final int TOOL_MS = 10 * 60_000, CALL_MS = 30_000;
    private static final Pattern PAGE = Pattern.compile("https://[a-zA-Z0-9.-]+(?::[0-9]{1,5})?(/k/[A-Za-z0-9_-]{1,64})?/connect\\.md(?![\\w./?#-])");
    private static final Pattern CODE = Pattern.compile("(?<![a-z0-9-])[a-z0-9]{5}(?:-[a-z0-9]{5}){4}(?![a-z0-9-])");

    private final Store store;
    private String session;
    private int id;
    private boolean stale;
    private List<Json.Obj> tools = new ArrayList<>();
    private String instructions = "";
    /** The model Qixi was told of. */
    private String said;

    Mcp(Store store) {
        this.store = store;
    }

    /** What can stand in a header. */
    static boolean plain(String s) {
        return s.matches("[\\x21-\\x7e]+");
    }

    static final class Message {
        final String origin, mcp, code;

        Message(String origin, String mcp, String code) {
            this.origin = origin;
            this.mcp = mcp;
            this.code = code;
        }
    }

    /** What Qixi's setup message says; null: it isn't one. */
    static Message message(String text) {
        Matcher p = PAGE.matcher(text), c = CODE.matcher(text);
        if (!p.find() || !c.find()) return null;
        String page = p.group(), path = p.group(1) == null ? "" : p.group(1), origin = page.substring(0, page.length() - "/connect.md".length() - path.length()).toLowerCase(java.util.Locale.ROOT);
        return new Message(origin, origin + path + "/mcp", c.group());
    }

    boolean connected() {
        return store.get("key") != null && store.get("mcp") != null;
    }

    /** "Connected as Ada, who may edit, at https://…"; a name and an address, whatever it says. */
    String who() {
        String w = store.get("who");
        return w == null ? "Connected" : w;
    }

    /** The server's address, without a path; null: none. */
    String origin() {
        String at = store.get("mcp");
        return at == null ? null : at.replaceFirst("^(https://[^/]+).*$", "$1");
    }

    synchronized void connect(Message m) throws Said {
        try (Http h = Http.call(m.origin + "/connect", Http.FORM, Http.form("name", "Qixi trial on my phone", "code", m.code), null, CALL_MS, null)) {
            String body = h.all();
            if (h.status == 404) throw new Said("The code doesn't work any more: it is good once, for 15 minutes. Copy a new setup message in Qixi.");
            if (h.status == 409) throw new Said("Qixi has no room for another program. End one in Qixi, under Your connected programs, and copy a new setup message.");
            if (h.status == 429) throw new Said("Qixi asks to wait a minute. Then copy a new setup message.");
            String[] l = body.split("\r?\n");
            if (h.status != 200 || l.length < 2 || !l[0].matches("[A-Za-z0-9_-]{43}")) throw new Said("Qixi didn't answer with a connection (" + h.status + "). Copy a new setup message and try again.");
            forget();
            store.put("key", l[0], "mcp", m.mcp, "who", l[1].replaceAll("\\p{Cntrl}", " ").substring(0, Math.min(200, l[1].length())));
        } catch (IOException e) {
            throw new Said(away(m.origin));
        }
    }

    synchronized void disconnect() throws Said {
        forget();
        store.put("key", null, "mcp", null, "who", null);
    }

    private void forget() {
        session = null;
        said = null;
        tools = new ArrayList<>();
        instructions = "";
    }

    private static String away(String origin) {
        return origin.substring("https://".length()) + " can't be reached just now. Look at your internet connection, then try again.";
    }

    // ---- MCP ----

    synchronized List<Json.Obj> tools(String model, Http.Stop stop) throws Said, IOException {
        open(stop);
        if (stale) {
            try {
                list(stop);
            } catch (Gone e) {
                forget(); // the server started again since
                open(stop);
            }
        }
        if (!model.equals(said)) {
            // So that Qixi's history says which model changed a design (Q0046).
            if (has("say_model")) call("say_model", new Json.Obj().with("model", model), stop);
            said = model;
        }
        return tools;
    }

    String instructions() {
        return instructions;
    }

    private boolean has(String name) {
        for (Json.Obj t : tools) if (name.equals(t.str("name"))) return true;
        return false;
    }

    private void open(Http.Stop stop) throws Said, IOException {
        if (session != null) return;
        if (!connected()) throw new Said("The app isn't connected to your Qixi. Open Setup and paste the setup message.");
        Json.Obj r = ask("initialize", new Json.Obj().with("protocolVersion", VERSION).with("capabilities", new Json.Obj()).with("clientInfo", new Json.Obj().with("name", "qixi-chatgpt-trial").with("version", "0.1")), stop, CALL_MS);
        boolean whole = false;
        try {
            send(new Json.Obj().with("jsonrpc", "2.0").with("method", "notifications/initialized"), -1, stop, CALL_MS);
            list(stop);
            whole = true;
        } finally {
            if (!whole) forget(); // half a beginning isn't one: the next message begins anew, else it would have no tools
        }
        instructions = r.str("instructions", "");
    }

    private void list(Http.Stop stop) throws Said, IOException {
        List<Json.Obj> all = new ArrayList<>();
        String cursor = null;
        for (int page = 0; page < 50; page++) {
            Json.Obj r = ask("tools/list", cursor == null ? new Json.Obj() : new Json.Obj().with("cursor", cursor), stop, 60_000);
            all.addAll(r.objs("tools"));
            if ((cursor = r.str("nextCursor")) == null) break;
        }
        if (all.isEmpty()) throw new Said("Qixi named no tools just now. Try again.");
        tools = all;
        stale = false;
    }

    /** The result of a tool: {content: [...], isError}. */
    synchronized Json.Obj call(String name, Json.Obj args, Http.Stop stop) throws Said, IOException {
        Json.Obj p = new Json.Obj().with("name", name).with("arguments", args);
        try {
            return ask("tools/call", p, stop, TOOL_MS);
        } catch (Gone e) {
            // The server started again since: it heard nothing of this call, so it can be said once more.
            session = null;
            said = null;
            open(stop);
            return ask("tools/call", p, stop, TOOL_MS);
        }
    }

    private static final class Gone extends IOException {}

    private Json.Obj ask(String method, Json.Obj params, Http.Stop stop, int waitMs) throws Said, IOException {
        int n = ++id;
        Json.Obj a = send(new Json.Obj().with("jsonrpc", "2.0").with("id", (long) n).with("method", method).with("params", params), n, stop, waitMs);
        if (a.get("error") instanceof Json.Obj) {
            String why = a.obj("error").str("message", "an error");
            if (method.equals("tools/call")) return new Json.Obj().with("isError", true).with("content", Json.list(new Json.Obj().with("type", "text").with("text", why)));
            throw new Said("Qixi couldn't answer (" + method + "). Try again.");
        }
        return a.obj("result");
    }

    private Json.Obj send(Json.Obj message, int n, Http.Stop stop, int waitMs) throws Said, IOException {
        String key = store.get("key"), at = store.get("mcp");
        if (key == null || at == null || !plain(key)) throw new Said("The app isn't connected to your Qixi. Open Setup and paste the setup message.");
        Map<String, String> head = new LinkedHashMap<>();
        head.put("Authorization", "Bearer " + key);
        head.put("Accept", "application/json, text/event-stream");
        if (session != null) {
            head.put("Mcp-Session-Id", session);
            head.put("MCP-Protocol-Version", VERSION);
        }
        try (Http h = Http.call(at, Http.JSON, Json.write(message), head, waitMs, stop)) {
            if (h.status == 401 || h.status == 403) throw new Said("Your Qixi doesn't take this connection any more. In Qixi, copy a new setup message and paste it under Setup.", null, h.status);
            if (h.status == 404 && session != null) throw new Gone();
            if (h.status == 429) throw new Said("Qixi asks to wait a minute. Then try again.");
            if (h.status >= 500) throw new Said(away(origin()));
            if (h.status >= 300) throw new Said("Qixi refused this (" + h.status + "). Try again.");
            String s = h.head("Mcp-Session-Id");
            if (s != null && plain(s)) session = s;
            if (n < 0) return new Json.Obj();
            if (!h.streams()) return Json.obj(h.all());
            for (Json.Obj e; (e = h.event()) != null; ) {
                if ("notifications/tools/list_changed".equals(e.str("method"))) stale = true;
                if (e.get("method") == null && e.num("id", -1) == n) return e;
            }
            throw new IOException("the answer broke off");
        }
    }
}
