package app.qixi.mobile.trial;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.RSAPublicKeySpec;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * "Continue with ChatGPT" on the phone (Q0190): signing in, in the phone's browser, and keeping what that brings. After
 * packages/server/src/ai/chatgpt.ts of the same record, and OpenAI's pages sign-in, token-reference, profiles-and-sessions and
 * errors-and-recovery (developers.openai.com/siwc/token-sharing-open-source, read 2026-12-29; a preview).
 *
 * Tokens are in the Store and in calls to OpenAI, nowhere else: no error, page or log here has one.
 */
final class SignIn {
    private static final String FIRST_CLIENT = "dynamic_agent_client", PLAN = "chatgpt.tokens.use.direct";
    private static final String SCOPE = "openid profile email offline_access resource.invoke " + PLAN;
    /** Time to sign in; and how long before its end a token is renewed. Choices. */
    private static final int SIGN_IN_MS = 10 * 60_000, EARLY_MS = 5 * 60_000, CALL_MS = 20_000;
    private static final Set<String> OVER = new HashSet<>(Arrays.asList("invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"));
    static final String SIGNED_OUT = "You aren't signed in with ChatGPT. Open Setup and tap Continue with ChatGPT.";

    /** `what`: a word of ours, so that a report says where it went wrong. */
    private static Said strange(String what) {
        return new Said("OpenAI's answer wasn't complete (" + what + "), so nobody is signed in. Try again.");
    }

    private static Said wrong(String what) {
        return new Said("OpenAI's answer couldn't be checked (" + what + "), so nobody is signed in. Try again.");
    }

    private static String code(String s) {
        return s != null && s.matches("[a-z0-9_]{1,80}") ? s : null;
    }

    interface Watch {
        /** Shows this address in the phone's browser. */
        void open(String url);

        /** The sign-in ended: null is well, else what to tell the person. Not on the window's thread. */
        void ended(String problem);
    }

    static final class Model {
        final String id, name;

        Model(String id, String name) {
            this.id = id;
            this.name = name;
        }
    }

    private final Store store;
    private final SecureRandom random = new SecureRandom();
    /** Held while tokens are renewed or ended, which is network: the window never waits for it. Taken before `this`, never after. */
    private final Object gate = new Object();
    private Attempt attempt;
    /** Renewed tokens the disk didn't take: used only once it has. */
    private String unsaved;

    SignIn(Store store) {
        this.store = store;
    }

    boolean signedIn() {
        return store.get("tokens") != null;
    }

    /** OpenAI said that the plan may be used here. */
    boolean plan() {
        return signedIn() && "yes".equals(store.get("plan"));
    }

    synchronized boolean waiting() {
        return attempt != null;
    }

    // ---- signing in ----

    private final class Attempt extends Thread {
        final String state = secret(), nonce = secret(), verifier = secret(), client;
        /** No sign-in with this client id has worked yet: it is a new one, or was issued in a try that failed. */
        final boolean fresh;
        final ServerSocket door;
        final Watch watch;
        boolean used, over;

        Attempt(Watch watch, String client, boolean fresh) throws IOException {
            super("sign-in");
            this.client = client;
            this.fresh = fresh;
            this.watch = watch;
            // This phone only, on a port that is free; open for this one sign-in.
            door = new ServerSocket(0, 20, InetAddress.getByName("127.0.0.1"));
            door.setSoTimeout(SIGN_IN_MS);
        }

        String redirect() {
            return "http://127.0.0.1:" + door.getLocalPort() + "/auth/callback";
        }

        @Override
        public void run() {
            long until = System.currentTimeMillis() + SIGN_IN_MS;
            try {
                while (System.currentTimeMillis() < until) {
                    Socket s = door.accept();
                    // Each for itself: browsers open connections that say nothing.
                    new Thread(() -> hear(this, s), "sign-in-answer").start();
                }
                finish(this, "Nobody signed in within 10 minutes. Try again when you're ready.");
            } catch (java.net.SocketTimeoutException e) {
                finish(this, "Nobody signed in within 10 minutes. Try again when you're ready.");
            } catch (IOException e) {
                finish(this, "The sign-in was interrupted. Try again."); // closed by finish or cancel: then nothing is said
            }
        }
    }

    void start(Watch watch) throws Said {
        cancel();
        if (store.get("host") == null) store.put("host", "urn:uuid:" + UUID.randomUUID()); // kept before it is first used
        String known = store.get("client"), pending = store.get("pending");
        store.put("pending", null); // tried once: one that OpenAI doesn't know would be in the way for ever
        Attempt a;
        try {
            a = new Attempt(watch, known != null ? known : pending, known == null);
        } catch (IOException e) {
            throw new Said("The phone didn't let the app listen for the way back from the browser. Try again.");
        }
        List<String> q = new ArrayList<>(Arrays.asList("client_id", a.client == null ? FIRST_CLIENT : a.client, "ext_agent_host_id", store.get("host"), "response_type", "code", "redirect_uri", a.redirect(),
            "scope", SCOPE, "resource", OpenAi.API, "state", a.state, "nonce", a.nonce, "code_challenge_method", "S256", "code_challenge", base64(sha256(a.verifier))));
        if (a.client == null) q.addAll(Arrays.asList("agent_name_hint", "Qixi"));
        else if ("no".equals(store.get("plan"))) q.addAll(Arrays.asList("prompt", "consent"));
        synchronized (this) {
            attempt = a;
        }
        a.start();
        watch.open(OpenAi.AUTHORIZE + "?" + Http.form(q.toArray(new String[0])));
    }

    synchronized void cancel() {
        if (attempt == null) return;
        attempt.over = true;
        shut(attempt);
        attempt = null;
    }

    private static void shut(Attempt a) {
        try {
            a.door.close();
        } catch (IOException e) {
            // closed is closed
        }
    }

    private void finish(Attempt a, String problem) {
        synchronized (this) {
            if (a.over) return;
            a.over = true;
            if (attempt == a) attempt = null;
        }
        shut(a);
        a.watch.ended(problem);
    }

    /** One request to the door. */
    private void hear(Attempt a, Socket s) {
        try (Socket socket = s) {
            socket.setSoTimeout(10_000);
            String head = head(socket.getInputStream());
            String[] first = head.split("\r?\n", 2)[0].split(" ");
            boolean host = ("\n" + head).toLowerCase(java.util.Locale.ROOT).contains("\nhost: 127.0.0.1:" + a.door.getLocalPort() + "\r");
            if (first.length != 3 || !first[0].equals("GET") || !host || !(first[1] + "?").startsWith("/auth/callback?")) {
                page(socket, 404, "Nothing here", "Go back to the Qixi trial.");
                return;
            }
            Map<String, String> q = query(first[1]);
            boolean ours;
            synchronized (this) {
                // Not ours, whatever else it says: the sign-in that waits goes on waiting.
                ours = attempt == a && !a.over && !a.used && same(q.get("state"), a.state);
                if (ours) a.used = true;
            }
            if (!ours) {
                page(socket, 400, "This isn't the sign-in that Qixi started", "Go back to the Qixi trial and tap Continue with ChatGPT there.");
                return;
            }
            String problem = null;
            try {
                if (q.get("error") != null) throw new Said("access_denied".equals(q.get("error")) ? "OpenAI says that it wasn't allowed (access_denied). Nothing was changed." : "OpenAI ended the sign-in" + (code(q.get("error")) == null ? "" : " (" + code(q.get("error")) + ")") + ". Try again.");
                take(a, q.get("code"), q.get("client_id"));
            } catch (Said e) {
                problem = e.getMessage();
                if ("invalid_grant".equals(e.code) || e.status >= 500) again(a, q.get("client_id"));
            } catch (IOException e) {
                again(a, q.get("client_id"));
                problem = "OpenAI couldn't be reached. Look at your internet connection, then try again.";
            }
            page(socket, 200, problem == null ? "You're signed in" : "You aren't signed in", problem == null ? "Close this page to go back to the Qixi trial." : "Go back to the Qixi trial: it says why.");
            finish(a, problem);
        } catch (IOException e) {
            // a connection that said nothing, or went
        }
    }

    /**
     * The exchange failed after OpenAI had issued an id: the next try goes on with it ("start a fresh authorization with the issued
     * client ID retained", OpenAI's page sign-in), instead of registering one more Qixi. After packages/server/src/ai/chatgpt.ts, `pending`.
     */
    private void again(Attempt a, String issued) {
        String id = issued != null && !issued.isEmpty() ? issued : a.client;
        if (!a.fresh || id == null || id.equals(FIRST_CLIENT) || id.length() > 500) return;
        try {
            store.put("pending", id);
        } catch (Said e) {
            // then the next try registers anew
        }
    }

    private static String head(InputStream in) throws IOException {
        StringBuilder b = new StringBuilder();
        for (int c; b.length() < 16384 && (c = in.read()) >= 0; ) {
            b.append((char) c);
            if (c == '\n' && (b.toString().endsWith("\r\n\r\n"))) return b.toString();
        }
        throw new IOException("no request");
    }

    private static void page(Socket s, int status, String title, String words) throws IOException {
        String html = "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>Qixi</title><style>body{font:18px/1.5 system-ui,sans-serif;max-width:28em;margin:18vh auto;padding:0 1em;color-scheme:light dark}</style><h1>" + title + "</h1><p>" + words + "</p><p><a href=\"app.qixi.mobile.trial://chat\">Back to the app</a></p></html>";
        byte[] b = html.getBytes(StandardCharsets.UTF_8);
        OutputStream o = s.getOutputStream();
        o.write(("HTTP/1.1 " + status + " OK\r\ncontent-type: text/html; charset=utf-8\r\ncontent-length: " + b.length + "\r\ncache-control: no-store\r\nreferrer-policy: no-referrer\r\nx-content-type-options: nosniff\r\ncontent-security-policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'\r\nconnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        o.write(b);
        o.flush();
    }

    static Map<String, String> query(String path) {
        Map<String, String> q = new HashMap<>();
        int at = path.indexOf('?');
        if (at < 0) return q;
        for (String p : path.substring(at + 1).split("&")) {
            int e = p.indexOf('=');
            if (e <= 0) continue;
            try {
                String k = URLDecoder.decode(p.substring(0, e), "UTF-8");
                // Said twice is said wrong.
                q.put(k, q.containsKey(k) ? "" : URLDecoder.decode(p.substring(e + 1), "UTF-8"));
            } catch (IOException | IllegalArgumentException x) {
                // left out
            }
        }
        return q;
    }

    private void take(Attempt a, String code, String issued) throws Said, IOException {
        if (code == null || code.isEmpty()) throw strange("no code");
        if (a.client == null ? issued == null || issued.isEmpty() || issued.equals(FIRST_CLIENT) : issued != null && !issued.equals(a.client)) throw strange("client id");
        String client = a.client == null ? issued : a.client;
        Json.Obj r;
        try {
            r = token("grant_type", "authorization_code", "client_id", client, "code", code, "code_verifier", a.verifier, "redirect_uri", a.redirect(), "resource", OpenAi.API);
        } catch (Said e) {
            // Others report it for accounts without such a plan (Q0190); OpenAI's pages don't say why it answers so. Plus and Pro: its page quickstart.
            String words = "invalid_grant".equals(e.code) ? "OpenAI refused after you allowed it (invalid_grant). Most likely this ChatGPT account has no Plus or Pro plan, which OpenAI asks for here. If it has one, try once more." : e.getMessage() + ". Try again.";
            throw new Said(words + (e.more == null ? "" : "\nOpenAI's own words: " + e.more), e.code, e.status);
        }
        String account = account(r.str("id_token"), client, a.nonce), tokens = tokens(r, null), before = store.get("account");
        if (tokens == null) throw strange("tokens");
        synchronized (gate) {
            synchronized (this) {
                if (a.over) return; // cancelled meanwhile: what came isn't kept
            }
            // A client id is one account's (profiles-and-sessions).
            if (!a.fresh && before != null && !before.equals(account)) {
                store.put("client", null, "account", null, "tokens", null, "plan", null, "model", null);
                throw new Said("That is another ChatGPT account than before, so the earlier one was forgotten here. Tap Continue with ChatGPT once more to use the new one.");
            }
            unsaved = null;
            store.put("pending", null, "client", client, "account", account, "tokens", tokens, "plan", mayUsePlan(r) ? "yes" : "no");
        }
    }

    /** Whose the ID token is, once everything about it is right. */
    private String account(String token, String client, String nonce) throws Said, IOException {
        String[] p = token == null ? new String[0] : token.split("\\.", -1);
        if (p.length != 3) throw wrong("no ID token");
        try {
            Json.Obj head = Json.obj(utf8(p[0])), c = Json.obj(utf8(p[1]));
            String kid = head.str("kid"), keysAt = discovery().str("jwks_uri", "");
            if (!"RS256".equals(head.str("alg")) || kid == null || !openAis(keysAt)) throw wrong("key");
            boolean good = false, known = false;
            try (Http h = Http.call(keysAt, null, null, null, CALL_MS, null)) {
                for (Json.Obj k : Json.obj(h.all()).objs("keys")) {
                    if (!kid.equals(k.str("kid")) || !"RSA".equals(k.str("kty")) || !"sig".equals(k.str("use", "sig"))) continue;
                    BigInteger n = new BigInteger(1, bytes(k.str("n", ""))), e = new BigInteger(1, bytes(k.str("e", "")));
                    if (n.bitLength() < 2048) continue;
                    known = true;
                    Signature s = Signature.getInstance("SHA256withRSA");
                    s.initVerify(KeyFactory.getInstance("RSA").generatePublic(new RSAPublicKeySpec(n, e)));
                    s.update((p[0] + "." + p[1]).getBytes(StandardCharsets.US_ASCII));
                    good |= s.verify(bytes(p[2]));
                }
            }
            Object aud = c.get("aud");
            boolean forUs = client.equals(aud) || (aud instanceof List && ((List<?>) aud).contains(client) && (((List<?>) aud).size() == 1 || client.equals(c.str("azp"))));
            long late = 60; // clocks differ
            if (!known) throw wrong("key");
            if (!good) throw wrong("signature");
            if (!OpenAi.ISSUER.equals(c.str("iss"))) throw wrong("issuer");
            if (!forUs) throw wrong("audience");
            if (c.num("exp", 0) + late < System.currentTimeMillis() / 1000) throw wrong("time");
            if (!same(c.str("nonce"), nonce)) throw wrong("nonce");
            if (c.str("sub") == null) throw wrong("account");
            return c.str("sub");
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            throw wrong("signature");
        }
    }

    /** Only OpenAI's own sign-in host, whatever an answer says. */
    private static boolean openAis(String url) {
        return url.startsWith(OpenAi.ISSUER + "/");
    }

    private Json.Obj discovery() throws IOException {
        try (Http h = Http.call(OpenAi.DISCOVERY, null, null, null, CALL_MS, null)) {
            if (h.status != 200) throw new IOException("no discovery");
            return Json.obj(h.all());
        }
    }

    // ---- the tokens ----

    private static boolean mayUsePlan(Json.Obj r) {
        return Arrays.asList(r.str("scope", "").split("\\s+")).contains(PLAN);
    }

    private static String tokens(Json.Obj r, Json.Obj had) {
        String access = r.str("access_token"), refresh = r.str("refresh_token", had == null ? null : had.str("refresh"));
        if (access == null || refresh == null || !Mcp.plain(access)) return null;
        long s = r.num("expires_in", 3600);
        return Json.write(new Json.Obj().with("access", access).with("refresh", refresh).with("ends", System.currentTimeMillis() + (s > 0 ? s : 3600) * 1000));
    }

    /** A token that works now, one renewal at a time. `refused`: one that OpenAI didn't take. */
    String access(String refused) throws Said, IOException {
        synchronized (gate) {
            return renewed(refused);
        }
    }

    private String renewed(String refused) throws Said, IOException {
        if (unsaved != null) keep(unsaved); // the one before it is used up
        String kept = store.get("tokens");
        if (kept == null) throw new Said(SIGNED_OUT);
        Json.Obj t = Json.obj(kept);
        if (!t.str("access", "").equals(refused) && t.num("ends", 0) - System.currentTimeMillis() > EARLY_MS) return t.str("access");
        // It is renewed early: until its end the old one does, if OpenAI can't renew it just now.
        boolean does = !t.str("access", "").equals(refused) && t.num("ends", 0) > System.currentTimeMillis();
        Json.Obj r;
        try {
            r = token("grant_type", "refresh_token", "client_id", store.get("client"), "refresh_token", t.str("refresh"), "resource", OpenAi.API);
        } catch (Said e) {
            boolean over = e.code != null && OVER.contains(e.code);
            if (!over && does) return t.str("access");
            if (!over) throw new Said(e.getMessage() + ". You're still signed in: try again in a moment.");
            store.put("tokens", null);
            throw new Said("Your ChatGPT sign-in has ended. Open Setup and tap Continue with ChatGPT.");
        } catch (IOException e) {
            if (does) return t.str("access");
            throw e;
        }
        String next = tokens(r, t);
        if (next == null && does) return t.str("access");
        if (next == null) throw new Said("OpenAI's sign-in gave no answer that could be used: try again in a moment.");
        keep(next);
        if (r.str("scope") != null) store.put("plan", mayUsePlan(r) ? "yes" : "no");
        return Json.obj(next).str("access");
    }

    /** On the disk before it is used. */
    private void keep(String next) throws Said {
        unsaved = next;
        store.put("tokens", next);
        unsaved = null;
    }

    /** Ends it here in any case, and at OpenAI if it can be reached. Null: both. */
    String out() throws Said {
        cancel();
        synchronized (gate) {
            return ended();
        }
    }

    private String ended() throws Said {
        String kept = unsaved != null ? unsaved : store.get("tokens");
        boolean told = kept == null;
        for (int again = 0; !told && again < 2; again++) {
            try {
                String at = discovery().str("revocation_endpoint", "");
                if (!openAis(at)) break;
                try (Http h = Http.call(at, Http.FORM, Http.form("token", Json.obj(kept).str("refresh", ""), "token_type_hint", "refresh_token", "client_id", store.get("client")), null, CALL_MS, null)) {
                    told = h.status == 200;
                    if (h.status < 500) break;
                }
            } catch (IOException e) {
                // once more
            }
        }
        unsaved = null;
        store.put("tokens", null, "plan", null);
        return told ? null : "You're signed out on this phone, but OpenAI couldn't be told. To end it there too, disconnect Qixi in ChatGPT's settings.";
    }

    private static Json.Obj token(String... fields) throws Said, IOException {
        try (Http h = Http.call(OpenAi.TOKEN, Http.FORM, Http.form(fields), null, CALL_MS, null)) {
            Json.Obj r = Json.obj(h.all());
            if (h.status == 200) return r;
            String code = r.get("error") instanceof String ? r.str("error") : r.obj("error").str("code");
            code = code(code);
            throw new Said("OpenAI's sign-in answered with an error (" + h.status + (code == null ? "" : ", " + code) + ")", code, h.status, plain(r.str("error_description", r.obj("error").str("message")), fields));
        }
    }

    /** What a server says, as plain text, short, and without what was sent or anything that looks like a code or a token. */
    static String plain(String said, String... sent) {
        if (said == null) return null;
        for (int i = 0; i < sent.length; i += 2) if (!"grant_type".equals(sent[i]) && sent[i + 1] != null && sent[i + 1].length() > 5) said = said.replace(sent[i + 1], "…");
        said = said.replaceAll("[\\p{C}\\s]+", " ").replaceAll("(?=[A-Za-z0-9_.~+/=-]{0,200}[0-9])[A-Za-z0-9_.~+/=-]{12,}|[A-Za-z0-9_.~+/=-]{26,}", "…").trim();
        return said.isEmpty() ? null : said.length() > 200 ? said.substring(0, 200) + "…" : said;
    }

    /** The models this account may use, in OpenAI's order. */
    List<Model> models() throws Said, IOException {
        List<Model> all = new ArrayList<>();
        try (Http h = Http.call(OpenAi.API + "/models", null, null, java.util.Collections.singletonMap("Authorization", "Bearer " + access(null)), CALL_MS, null)) {
            String body = h.all();
            if (h.status != 200) throw Agent.refused(h.status, Json.obj(body));
            for (Json.Obj m : Json.obj(body).objs("models")) if ("list".equals(m.str("visibility")) && m.str("slug") != null) all.add(new Model(m.str("slug"), m.str("display_name", m.str("slug"))));
        }
        return all;
    }

    // ---- small things ----

    private String secret() {
        byte[] b = new byte[32];
        random.nextBytes(b);
        return base64(b);
    }

    private static byte[] sha256(String s) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.US_ASCII));
        } catch (GeneralSecurityException e) {
            throw new AssertionError("SHA-256");
        }
    }

    private static boolean same(String a, String b) {
        return a != null && b != null && MessageDigest.isEqual(a.getBytes(StandardCharsets.UTF_8), b.getBytes(StandardCharsets.UTF_8));
    }

    private static String base64(byte[] b) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }

    private static byte[] bytes(String s) {
        return Base64.getUrlDecoder().decode(s);
    }

    private static String utf8(String s) {
        return new String(bytes(s), StandardCharsets.UTF_8);
    }
}
