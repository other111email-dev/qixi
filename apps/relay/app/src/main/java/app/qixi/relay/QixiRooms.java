package app.qixi.relay;

import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The shared rooms of a Qixi server (Q0122), over its session at /rpc with the key of a person's program (Q0081). Methods and
 * answers: packages/core/src/rooms-protocol.ts.
 *
 * Not the tools at /mcp: `rooms_read` there marks a room as read for all of the person's agents, and answers in words for a model.
 * One mark is left here too: a call that the person allowed counts as heard by their agent once it was read (Q0200, "What Qixi should
 * offer"). So `list` is what looks for something new, and messages are read only when somebody looks at them.
 */
final class QixiRooms implements Rooms {
    private static final int MOST = 8000, PAGE = 100;
    /** A server may have to start a knowledge base first. */
    private static final int HELLO_MS = 45_000, CALL_MS = 30_000;
    private final Store store;
    private Ws ws;
    private long id;

    QixiRooms(Store store) {
        this.store = store;
    }

    static boolean connected(Store store) {
        return store.get("key") != null && store.get("host") != null;
    }

    static String away(String host) {
        return host + " can't be reached just now. Look at your internet connection, then try again.";
    }

    @Override
    public String where() {
        String h = store.get("host");
        return h == null ? "Qixi" : h;
    }

    @Override
    public String me() {
        String m = store.get("me");
        return m == null ? "me" : m;
    }

    @Override
    public int most() {
        return MOST;
    }

    @Override
    public synchronized List<Room> list() throws Said {
        List<Room> all = new ArrayList<>();
        for (Json.Obj r : call("rooms.list", new Json.Obj(), true).objs("rooms")) {
            Room x = new Room();
            x.id = r.str("id", "");
            x.everybody = "general".equals(r.str("kind"));
            x.title = x.everybody ? "General" : r.str("title", "A thread (Qixi keeps its title back until you answer a call there)");
            x.mayWrite = Boolean.TRUE.equals(r.get("mayWrite"));
            x.mayFile = Boolean.TRUE.equals(r.get("mayFile"));
            x.last = r.str("last", "");
            x.count = (int) r.num("count", 0);
            if (r.get("finished") != null) x.title += " (finished)";
            if (x.id.isEmpty()) continue;
            if (x.everybody) all.add(0, x);
            else all.add(x);
        }
        return all;
    }

    @Override
    public synchronized Page read(String room) throws Said {
        Json.Obj r = call("rooms.read", new Json.Obj().with("room", room).with("limit", (long) PAGE), true);
        Page p = new Page();
        p.more = Boolean.TRUE.equals(r.get("more"));
        for (Json.Obj m : r.objs("messages")) p.messages.add(message(m));
        return p;
    }

    private static Message message(Json.Obj m) {
        Message x = new Message();
        x.id = m.str("id", "");
        x.at = m.str("at", "");
        x.by = m.str("by", "Somebody") + (m.get("left") != null ? " (no longer here)" : "");
        x.agent = m.get("agent") instanceof Json.Obj ? m.obj("agent").str("program", "a program") : null;
        x.mine = m.get("mine") != null;
        x.text = m.str("text", "");
        if (m.get("removed") != null) {
            x.shut = true;
            x.text = "Taken back.";
        } else if (m.get("withheld") != null) {
            x.shut = true;
            x.text = "This calls your agent. Qixi shows its words here once you have said yes, in Qixi's Chat window under Shared.";
        }
        for (Json.Obj f : m.objs("files")) {
            File y = new File();
            y.id = f.str("id", "");
            y.name = f.str("name", "a file");
            y.size = f.num("size", 0);
            y.text = "text".equals(f.str("kind")) || "markdown".equals(f.str("kind"));
            x.files.add(y);
        }
        return x;
    }

    @Override
    public synchronized Message write(String room, Post post) throws Said {
        // Over a line that has just worked: one that broke while nobody looked is found before the message is on it.
        call("rooms.list", new Json.Obj(), true);
        Json.Obj p = new Json.Obj().with("room", room).with("text", post.text);
        if (post.file != null) p.with("files", Json.list(new Json.Obj().with("name", post.fileName).with("data", Base64.getEncoder().encodeToString(post.file.getBytes(StandardCharsets.UTF_8)))));
        return message(call("rooms.write", p, false));
    }

    @Override
    public synchronized String file(String room, String file) throws Said {
        String data = call("rooms.file", new Json.Obj().with("room", room).with("file", file), true).str("data", "");
        return new String(Base64.getDecoder().decode(data), StandardCharsets.UTF_8);
    }

    @Override
    public synchronized void rest() {
        if (ws != null) ws.close();
        ws = null;
    }

    /** `again`: asking twice does no harm. */
    private Json.Obj call(String method, Json.Obj params, boolean again) throws Said {
        for (;;) {
            boolean fresh = ws == null;
            if (fresh) open();
            try {
                return ask(method, params, CALL_MS);
            } catch (IOException e) {
                rest();
                // An old line may have ended while nobody looked; a new one that breaks is no accident.
                if (again && !fresh) continue;
                throw new Said(again ? away(where()) : "The line broke while this was on its way, so it isn't certain that it arrived. Look in the room before you post it again.");
            }
        }
    }

    private void open() throws Said {
        String key = store.get("key"), host = store.get("host"), path = store.get("path");
        if (key == null || host == null) throw new Said("Relay isn't connected yet.", true);
        Map<String, String> head = new LinkedHashMap<>();
        head.put("Authorization", "Bearer " + key);
        try {
            ws = Ws.open(URI.create("https://" + host + (path == null ? "" : path) + "/rpc"), head, CALL_MS);
            byte[] r = new byte[4];
            new java.security.SecureRandom().nextBytes(r);
            // There is no model behind this: what is written was said by whom its first line names, and a person sent it.
            Json.Obj actor = new Json.Obj().with("kind", "agent").with("id", String.format(java.util.Locale.ROOT, "relay-%02x%02x%02x%02x", r[0], r[1], r[2], r[3])).with("model", "none (a person passes text on)").with("provider", "Relay for Android");
            String me = ask("hello", new Json.Obj().with("protocol", "zhinu/v6").with("actor", actor).with("client", new Json.Obj().with("app", "relay")), HELLO_MS).obj("access").str("person");
            if (me != null && !me.equals(store.get("me"))) store.put("me", me);
        } catch (Ws.Refused e) {
            rest();
            if (e.status == 401) throw new Said(host + " doesn't take this phone's connection any more. Copy a new setup message in Qixi and connect again.", true);
            if (e.status == 404 || e.status == 403) throw new Said(host + " has nothing for you at this address any more. Ask whoever runs it, or copy a new setup message in Qixi and connect again.", true);
            if (e.status == 429) throw new Said(host + " asks to wait a few minutes.");
            throw new Said(host + " can't answer just now (" + e.status + "). Try again in a minute.");
        } catch (IOException e) {
            rest();
            throw new Said(away(host));
        } catch (Said e) {
            rest();
            throw e;
        }
    }

    private Json.Obj ask(String method, Json.Obj params, int waitMs) throws IOException, Said {
        long n = ++id, until = System.nanoTime() + waitMs * 1_000_000L;
        ws.send(Json.write(new Json.Obj().with("id", n).with("method", method).with("params", params)));
        for (;;) {
            Json.Obj a = Json.obj(ws.read(until)); // what else the server tells everybody goes by
            if (a.num("id", -1) != n) continue;
            if (a.get("error") instanceof Json.Obj) throw new Said(where() + " says: " + a.obj("error").str("message", "that didn't work"));
            return a.obj("result");
        }
    }
}
