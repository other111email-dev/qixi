package app.qixi.mobile.trial;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * The trial's own code without Android, in a plain Java (checks/run.ts starts it with the made-up OpenAI and a throwaway Qixi).
 * Arguments: a file with a setup message; the address of the cell folder isn't needed, run.ts looks at that itself.
 */
final class Checks {
    static final class Memory implements Store {
        final Map<String, String> all = new HashMap<>();
        boolean full;

        @Override
        public synchronized String get(String name) {
            return all.get(name);
        }

        @Override
        public synchronized void put(String... p) throws Said {
            if (full) throw new Said("The phone couldn't keep it.");
            for (int i = 0; i < p.length; i += 2) if (p[i + 1] == null) all.remove(p[i]);
            else all.put(p[i], p[i + 1]);
        }
    }

    static void same(String what, Object is, Object want) {
        if (!String.valueOf(is).equals(String.valueOf(want))) throw new AssertionError(what + ": " + is + ", not " + want);
        System.out.println("ok    " + what);
    }

    static void has(String what, String text, String part) {
        if (text == null || !text.contains(part)) throw new AssertionError(what + ": " + text + ", without " + part);
        System.out.println("ok    " + what);
    }

    /** What a browser does with an address: [status, page]. */
    static String[] get(String url, String host) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(false);
        if (host != null) c.setRequestProperty("Host", host);
        int s = c.getResponseCode();
        java.io.InputStream in = s >= 400 ? c.getErrorStream() : c.getInputStream();
        return new String[] {String.valueOf(s), new String(in.readAllBytes(), StandardCharsets.UTF_8)};
    }

    static final class Browser implements SignIn.Watch {
        final ArrayBlockingQueue<String> ended = new ArrayBlockingQueue<>(9);
        String url;

        @Override
        public void open(String u) {
            url = u;
        }

        @Override
        public void ended(String problem) {
            ended.add(problem == null ? "well" : problem);
        }

        String back() throws IOException {
            String page = get(url, null)[1];
            return page.substring(page.indexOf("href=\"") + 6).split("\"")[0].replace("&amp;", "&");
        }

        String end() throws InterruptedException {
            return ended.poll(20, TimeUnit.SECONDS);
        }
    }

    static class Seen implements Agent.Look {
        final StringBuilder words = new StringBuilder();
        final List<String> done = new ArrayList<>();

        @Override
        public void words(String more) {
            words.append(more);
        }

        @Override
        public void whole() {
            words.append('\n');
        }

        @Override
        public void does(String line) {
            done.add(line);
        }
    }

    /** What goes wrong next (tests/e2e/android/trial-servers.ts). */
    static void odd(String json) throws IOException {
        same("so be it", get("https://other.test:7446/made-up?" + java.net.URLEncoder.encode(json, "UTF-8").replace("+", "%20"), null)[0], "200");
    }

    public static void main(String[] args) throws Exception {
        String odd = "{\"a\":[1,-2.5,true,null,\"\\u00e9\\n\\\"\\\\ \\ud83d\\ude00\"],\"b\":{}}";
        same("JSON there and back", Json.write(Json.read(Json.write(Json.read(odd)))), Json.write(Json.read(odd)));
        for (String bad : new String[] {"{", "{\"a\"}", "[1,]", "\"\\x\"", "tru", "1 2", ""}) {
            try {
                Json.read(bad);
                throw new AssertionError("read " + bad);
            } catch (Json.Bad e) {
                // as it should
            }
        }
        same("an error of JSON doesn't repeat the text", Json.obj("{\"access_token\": secret"), "{}");
        String text = new String(Files.readAllBytes(Paths.get(args[0])), StandardCharsets.UTF_8);
        Mcp.Message m = Mcp.message(text);
        same("the setup message's address", m.mcp, "https://qixi.test:" + args[1] + "/mcp");
        same("with a knowledge base's prefix", Mcp.message("Read https://App.example.com/k/ab-1/connect.md and\nabcde-fghjk-mnpqr-stuvw-xyz23.").mcp, "https://app.example.com/k/ab-1/mcp");
        for (String bad : new String[] {"Read http://qixi.test/connect.md code abcde-fghjk-mnpqr-stuvw-xyz23", "https://qixi.test@evil.test/connect.md abcde-fghjk-mnpqr-stuvw-xyz23", "https://qixi.test/connect.md", "https://qixi.test/a/connect.md abcde-fghjk-mnpqr-stuvw-xyz23"}) same("not a setup message", Mcp.message(bad), null);
        same("a value said twice", SignIn.query("/x?state=a&state=b&code=c").get("state"), "");

        Memory kept = new Memory();
        SignIn openai = new SignIn(kept);
        Mcp qixi = new Mcp(kept);
        Agent agent = new Agent(openai, qixi);
        Browser b = new Browser();
        openai.start(b);
        String back = b.back(), port = back.replaceFirst("^http://127.0.0.1:(\\d+)/.*", "$1");
        same("a wrong state", get(back.replaceAll("state=[^&]*", "state=wrong"), null)[0], "400");
        same("another path", get("http://127.0.0.1:" + port + "/", null)[0], "404");
        same("it still waits", openai.waiting(), true);
        has("the right way back", get(back, null)[1], "You're signed in");
        same("signed in", b.end(), "well");
        same("may use the plan", openai.plan(), true);
        try {
            get(back, null);
            throw new AssertionError("the door is still open");
        } catch (IOException e) {
            System.out.println("ok    the door is shut afterwards");
        }
        same("the models, without the hidden one", openai.models().size(), 2);
        String first = kept.get("tokens"), access = openai.access(null);
        same("a token that is good stays", kept.get("tokens"), first);
        String next = openai.access(access);
        same("one that was refused is renewed, and on the disk", !next.equals(access) && kept.get("tokens").contains(next), true);
        kept.full = true;
        try {
            openai.access(next);
            throw new AssertionError("used although it wasn't kept");
        } catch (Said e) {
            kept.full = false;
        }
        String after = openai.access(null);
        same("tokens the disk didn't take are kept later, not asked for with a used one", kept.get("tokens").contains(after) && !after.equals(next), true);

        odd("{\"lasts\":60}");
        String brief = openai.access(after);
        odd("{\"tokenFails\":{\"status\":503,\"body\":{}}}");
        same("a token that can't be renewed yet does until its end", openai.access(null), brief);
        try {
            openai.access(brief);
            throw new AssertionError("a refused token went on");
        } catch (Said e) {
            has("but not one that was refused", e.getMessage(), "(503)");
        }
        odd("{\"tokenFails\":null,\"lasts\":3600}");
        same("and then it is renewed", !openai.access(null).equals(brief), true);
        for (String[] w : new String[][] {{"{\"claims\":{\"nonce\":\"x\"}}", "(nonce)"}, {"{\"claims\":{\"iss\":\"x\"}}", "(issuer)"}, {"{\"claims\":{\"aud\":\"x\"}}", "(audience)"}, {"{\"claims\":{\"exp\":9}}", "(time)"},
            {"{\"claims\":{},\"strangeKey\":true}", "(signature)"}, {"{\"strangeKey\":false,\"tokenFails\":{\"status\":400,\"body\":{\"error\":\"invalid_client\"}}}", "(400, invalid_client)"}}) {
            odd(w[0]);
            Memory none = new Memory();
            Browser x = new Browser();
            new SignIn(none).start(x);
            get(x.back(), null);
            has("a failed sign-in says why", x.end(), w[1]);
            same("and keeps nothing", none.get("tokens"), null);
        }
        // As a real phone met it: allowed on OpenAI's page, back, and then the exchange refuses.
        odd("{\"tokenFails\":{\"status\":400,\"body\":{\"error\":\"invalid_grant\",\"error_description\":\"Not for this plan. code ac_9fK3xQ7LmN2p <b>\\n\"}}}");
        Memory no = new Memory();
        SignIn free = new SignIn(no);
        Browser y = new Browser();
        free.start(y);
        has("a first sign-in registers", y.url, "client_id=dynamic_agent_client");
        get(y.back(), null);
        String why = y.end(), issued = no.get("pending");
        has("a refused exchange says the likeliest cause", why, "(invalid_grant). Most likely this ChatGPT account has no Plus or Pro plan");
        has("and OpenAI's own words, without what looks like a code", why, "words: Not for this plan. code … <b>");
        same("nobody is signed in", free.signedIn(), false);
        has("the issued id is kept for the next try", issued, "made-up-client");
        free = new SignIn(no); // the app started anew meanwhile
        free.start(y);
        has("which uses it", y.url, "client_id=" + issued + "&");
        same("without registering another Qixi", y.url.contains("agent_name_hint"), false);
        free.cancel();
        free.start(y);
        has("a try that never came back isn't in the way for ever", y.url, "client_id=dynamic_agent_client");
        get(y.back(), null);
        y.end();
        odd("{\"tokenFails\":null}");
        issued = no.get("pending");
        free.start(y);
        get(y.back(), null);
        same("with a plan the next try works", y.end(), "well");
        same("with the same id", no.get("client"), issued);
        same("kept in one place", no.get("pending"), null);

        qixi.connect(m);
        has("connected", qixi.who(), "Connected as Ada, who may edit");
        try {
            qixi.connect(m);
            throw new AssertionError("a code worked twice");
        } catch (Said e) {
            has("the code works once", e.getMessage(), "doesn't work any more");
        }
        same("and the connection stays", qixi.connected(), true);
        Seen s = new Seen();
        odd("{\"mcp\":true}");
        try {
            agent.ask("hello", "made-up-large", s, new Http.Stop());
            throw new AssertionError("answered without tools");
        } catch (Said e) {
            System.out.println("ok    a beginning with Qixi that broke off is said: " + e.getMessage());
        }
        agent.ask("hello", "made-up-large", s, new Http.Stop());
        has("an answer", s.words.toString(), "made-up-large heard: hello");
        s = new Seen();
        agent.ask("call list_cells", "made-up-large", s, new Http.Stop());
        has("a tool", String.valueOf(s.done), "list cells");
        has("its answer went back", s.words.toString(), "The tool said:");
        s = new Seen();
        agent.ask("call create_cell " + args[2], "made-up-large", s, new Http.Stop());
        System.out.println(s.words);
        s = new Seen();
        agent.ask("call place_part " + args[3], "made-up-large", s, new Http.Stop());
        System.out.println(s.words);
        s = new Seen();
        agent.ask("call check_readability {}", "made-up-large", s, new Http.Stop());
        has("a tool that had to be loaded", String.valueOf(s.done), "check readability");
        System.out.println(s.words.substring(0, Math.min(300, s.words.length())));
        s = new Seen();
        agent.ask("call rooms_write {\"room\":\"general\",\"text\":\"Hello from the trial\"}", "made-up-large", s, new Http.Stop());
        same("rooms_write needs no loading", s.done, "[rooms write…]");
        has("and wrote", s.words.toString(), "Written in room general");
        s = new Seen();
        agent.ask("call decide_proposal {}", "made-up-large", s, new Http.Stop());
        has("no tool decides for the person", s.words.toString(), "there is no tool named decide_proposal");
        odd("{\"answer\":\"dotted\"}");
        s = new Seen();
        agent.ask("call list_cells", "made-up-large", s, new Http.Stop());
        same("a tool with the namespace before its name", s.done, "[list cells…]");
        s = new Seen();
        agent.ask("call get_bom {}", "made-up-large", s, new Http.Stop());
        same("also one that had to be loaded", s.done, "[get bom…]");
        odd("{\"answer\":\"whole\"}");
        s = new Seen();
        agent.ask("all at once", "made-up-large", s, new Http.Stop());
        has("an answer without deltas is shown", s.words.toString(), "heard: all at once");
        odd("{\"answer\":\"refusal\"}");
        s = new Seen();
        agent.ask("something bad", "made-up-large", s, new Http.Stop());
        same("a refusal is shown", s.words.toString(), "I can't help with that.\n");
        odd("{\"answer\":null}");
        Http.Stop during = new Http.Stop();
        Seen waits = new Seen() {
            @Override
            public void does(String line) {
                super.does(line);
                if (line.startsWith("rooms wait")) new Thread(() -> {
                    try {
                        Thread.sleep(1500);
                    } catch (InterruptedException e) {
                        // stop now
                    }
                    during.stop();
                }).start();
            }
        };
        try {
            agent.ask("call rooms_wait {\"seconds\":20}", "made-up-large", waits, during);
            throw new AssertionError("went on after Stop");
        } catch (Said e) {
            has("Stop during a step says that it may still finish", e.getMessage(), "may still finish");
        }
        s = new Seen();
        agent.ask("hello", "made-up-large", s, new Http.Stop());
        has("and the chat goes on", s.words.toString(), "heard: hello");
        Http.Stop stop = new Http.Stop();
        stop.stop();
        try {
            agent.ask("hello", "made-up-large", s, stop);
            throw new AssertionError("answered after Stop");
        } catch (Said e) {
            same("stopped", e.getMessage(), "Stopped.");
        }
        same("signed out, and OpenAI was told", openai.out(), null);
        same("nothing of the tokens is left", kept.get("tokens"), null);
        try {
            agent.ask("hello", "made-up-large", s, new Http.Stop());
            throw new AssertionError("answered signed out");
        } catch (Said e) {
            same("signed out", e.getMessage(), SignIn.SIGNED_OUT);
        }
        openai.start(b);
        has("signing in again uses the client id it was given", b.url, "client_id=made-up-client");
        get(b.back(), null);
        same("signed in again", b.end(), "well");
        qixi.disconnect();
        same("disconnected", qixi.connected(), false);
        System.out.println("all passed");
        System.exit(0);
    }
}
