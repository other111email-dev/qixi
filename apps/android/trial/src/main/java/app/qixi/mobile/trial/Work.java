package app.qixi.mobile.trial;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** The one agent of this app, and what the chat shows; it goes on while the window is another one. Asked and told on the window's thread. */
final class Work {
    static final int PERSON = 0, ANSWER = 1, NOTE = 2, PROBLEM = 3;

    static final class Line {
        final int kind;
        final StringBuilder text;

        Line(int kind, String text) {
            this.kind = kind;
            this.text = new StringBuilder(text);
        }
    }

    interface Shown {
        void changed();
    }

    private static Work one;
    private final Context app;
    private final Handler window = new Handler(Looper.getMainLooper());
    private final ExecutorService doing = Executors.newSingleThreadExecutor();
    private final Store store;
    private final SignIn openai;
    final Mcp qixi;
    private final Agent agent;

    final List<Line> lines = new ArrayList<>();
    List<SignIn.Model> models = new ArrayList<>();
    /** What the setup has to say. */
    String openaiSays, qixiSays;
    /** As kept, so that the window doesn't open the vault with each look. */
    boolean signedIn, plan, connected;
    String who = "", origin, model;
    /** Something is on its way: an answer, or a step of the setup. */
    boolean answers, sets;
    Shown shown;
    private Http.Stop stop;
    private boolean open, stays;

    private Work(Context c) {
        app = c.getApplicationContext();
        store = new Vault(app);
        openai = new SignIn(store);
        qixi = new Mcp(store);
        agent = new Agent(openai, qixi);
        look();
        if (plan) doing.execute(this::list);
    }

    static Work of(Context c) {
        if (one == null) one = new Work(c);
        return one;
    }

    private void look() {
        signedIn = openai.signedIn();
        plan = signedIn && openai.plan();
        connected = qixi.connected();
        who = qixi.who();
        origin = qixi.origin();
        model = store.get("model");
    }

    boolean waiting() {
        return openai.waiting();
    }

    private void tell() {
        boolean needed = answers || openai.waiting();
        if (needed != stays) Stay.on(app, stays = needed);
        if (shown != null) shown.changed();
    }

    private void later(Runnable r) {
        window.post(() -> {
            r.run();
            tell();
        });
    }

    // ---- the setup ----

    interface Browser {
        void open(String url);

        /** The sign-in is over: the app's own window again. */
        void back();
    }

    void signIn(Browser b) {
        openaiSays = null;
        doing.execute(() -> {
            try {
                openai.start(new SignIn.Watch() {
                    @Override
                    public void open(String url) {
                        later(() -> {
                            tell(); // first what keeps the app going, while it is still in sight
                            b.open(url);
                        });
                    }

                    @Override
                    public void ended(String problem) {
                        later(() -> {
                            look();
                            openaiSays = problem != null ? problem : plan ? null : "You're signed in, but this app wasn't allowed to use your ChatGPT plan. Tap Continue with ChatGPT and allow it.";
                            b.back();
                            if (plan) doing.execute(Work.this::list);
                        });
                    }
                });
            } catch (Said e) {
                later(() -> openaiSays = e.getMessage());
            }
        });
    }

    void cancelSignIn() {
        openai.cancel();
        tell();
    }

    /** Which models there are. */
    private void list() {
        String problem = null;
        List<SignIn.Model> all = new ArrayList<>();
        try {
            all = openai.models();
            if (all.isEmpty()) problem = "OpenAI names no model that this account may use here.";
            String had = store.get("model");
            boolean there = false;
            for (SignIn.Model m : all) there |= m.id.equals(had);
            if (!there && !all.isEmpty()) store.put("model", all.get(0).id);
        } catch (Said e) {
            problem = e.getMessage();
        } catch (java.io.IOException e) {
            problem = "OpenAI couldn't be reached for its list of models. Look at your internet connection, then tap Look again.";
        }
        List<SignIn.Model> got = all;
        String said = problem;
        later(() -> {
            models = got;
            look();
            openaiSays = said;
        });
    }

    void listAgain() {
        doing.execute(this::list);
    }

    void use(String id) {
        if (id.equals(model)) return;
        model = id;
        open = false; // an answer still on its way goes on below the note, not in it
        if (!lines.isEmpty()) lines.add(new Line(NOTE, "Another model: the conversation starts anew for it."));
        tell();
        doing.execute(() -> {
            try {
                agent.fresh(); // one model can't read what another has thought
                store.put("model", id);
            } catch (Said e) {
                later(() -> openaiSays = e.getMessage());
            }
        });
    }

    private interface Step {
        void run() throws Said;
    }

    /** One step of the setup, off the window's thread. */
    private void set(boolean forQixi, Step s) {
        if (sets || answers) return;
        sets = true;
        tell();
        doing.execute(() -> {
            String said = null;
            try {
                s.run();
            } catch (Said e) {
                said = e.getMessage();
            } catch (RuntimeException e) {
                said = "Something went wrong in the app (" + e.getClass().getSimpleName() + ").";
            }
            String words = said;
            later(() -> {
                sets = false;
                look();
                if (forQixi) qixiSays = words;
                else openaiSays = words;
            });
        });
    }

    void signOut() {
        set(false, () -> {
            String said = openai.out();
            agent.fresh(); // a conversation doesn't go on with another account
            later(() -> {
                models = new ArrayList<>();
                lines.clear();
            });
            if (said != null) throw new Said(said);
        });
    }

    /** `shows`: the server of the Qixi window; the agent works on that one and no other. */
    void connect(String text, String shows) {
        Mcp.Message m = Mcp.message(text);
        if (m == null) {
            qixiSays = "That isn't Qixi's setup message. In Qixi open the chat's list of AIs, My own coding agent, tap Copy setup message, and paste all of it here.";
            tell();
            return;
        }
        if (!m.origin.equals(shows)) {
            qixiSays = "This message is from " + m.origin + ", but the Qixi window shows " + shows + ". Both have to be the same Qixi.";
            tell();
            return;
        }
        set(true, () -> {
            qixi.connect(m);
            agent.fresh();
        });
    }

    void disconnect() {
        set(true, () -> {
            qixi.disconnect();
            agent.fresh();
            throw new Said("Disconnected on this phone. To end the key too: in Qixi, under Your connected programs.");
        });
    }

    // ---- the talk ----

    void fresh() {
        if (answers) return;
        lines.clear();
        doing.execute(agent::fresh);
        tell();
    }

    void ask(String text, String shows) {
        if (answers || sets) return;
        lines.add(new Line(PERSON, text));
        if (origin != null && !origin.equals(shows)) {
            lines.add(new Line(PROBLEM, "This chat is connected to " + origin + ", but the Qixi window shows " + shows + ". Connect again under Setup."));
            tell();
            return;
        }
        answers = true;
        open = false;
        Http.Stop s = stop = new Http.Stop();
        String with = model;
        tell();
        // A tool that takes long may be waiting for the person's own yes in Qixi.
        Runnable waits = () -> {
            lines.add(new Line(NOTE, "Still working. If Qixi asks you something, it is in the Qixi window."));
            tell();
        };
        doing.execute(() -> {
            String said = null;
            try {
                if (with == null) throw new Said("No model is chosen. Open Setup.");
                agent.ask(text, with, new Agent.Look() {
                    @Override
                    public void words(String more) {
                        later(() -> {
                            window.removeCallbacks(waits);
                            if (!open) lines.add(new Line(ANSWER, ""));
                            open = true;
                            lines.get(lines.size() - 1).text.append(more);
                        });
                    }

                    @Override
                    public void whole() {
                        later(() -> open = false);
                    }

                    @Override
                    public void does(String line) {
                        later(() -> {
                            open = false;
                            lines.add(new Line(NOTE, line));
                            window.removeCallbacks(waits);
                            window.postDelayed(waits, 20_000);
                        });
                    }
                }, s);
            } catch (Said e) {
                said = e.getMessage();
            } catch (RuntimeException | OutOfMemoryError e) {
                said = "Something went wrong in the app (" + e.getClass().getSimpleName() + "). Tap New chat and try again.";
            }
            String words = said;
            later(() -> {
                window.removeCallbacks(waits);
                answers = open = false;
                if (words != null) lines.add(new Line(PROBLEM, words));
                look();
            });
        });
    }

    void stop() {
        Http.Stop s = stop;
        if (s != null) new Thread(s::stop, "stop").start();
    }
}
