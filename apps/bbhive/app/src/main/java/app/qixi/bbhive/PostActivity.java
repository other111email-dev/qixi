package app.qixi.bbhive;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * A text on its way into a room: shared from another app, marked in one, or pasted. It is shown whole and as it came, with who said
 * it and where it goes, and nothing leaves the phone before the person taps Post.
 */
public final class PostActivity extends Activity {
    /** From bbhive's own window, with `pasted`: what was in the clipboard, or `own` if it was written here. */
    static final String OWN = "app.qixi.bbhive.OWN";
    /** Handed over in memory: an intent takes no long text. */
    static String pasted;
    static boolean own;
    private Ui ui;
    private Work work;
    private boolean waits, looking;
    private final Handler again = new Handler(Looper.getMainLooper());
    private LinearLayout names;
    private TextView begins, how, readers, calls, wrong;
    private Button roomButton, post;
    /** What goes, and how far it is. Android may build this page anew at any time (light or dark, larger letters): this stays. */
    private Draft d;

    private static final class Draft {
        /** The page that shows it now. */
        PostActivity page;
        /** Null: a file that is still being read. */
        String shared, fileName;
        /** Written by the person here, not shared or pasted. */
        boolean written;
        /** Null: the person themselves. Holds only once it is `named`: a wrong name is worse than one tap more. */
        String who;
        boolean named;
        List<Rooms.RoomSummary> rooms;
        Rooms.RoomSummary room;
        /** The room it was going to, where Android ended the whole app meanwhile. */
        String was;
        /** Who can be called in the room; null: not known yet. `unknown`: asked, no answer. */
        List<String> people;
        boolean unknown;
        /** What goes, once Post was tapped, and how much of it is there already. */
        List<Rooms.Post> parts;
        volatile int there;
        volatile boolean stop;
        boolean posting;
        /** The last try may have arrived. */
        boolean unsure;
        String say;
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        ui = new Ui(this);
        work = Work.of(this);
        d = (Draft) getLastNonConfigurationInstance();
        if (d != null) {
            d.page = this;
            if (d.shared == null) reading();
            else begin();
            return;
        }
        d = new Draft();
        d.page = this;
        if (b != null) {
            d.there = b.getInt("there");
            d.named = b.getBoolean("named");
            d.who = b.getString("who");
            d.was = b.getString("room");
            d.unsure = b.getBoolean("unsure");
            if (d.unsure) d.say = "Not certain whether it was sent: Android ended bbhive on the way. Look in the room before you post it again.";
        }
        Intent i = getIntent();
        if (OWN.equals(i.getAction())) {
            d.shared = b != null ? b.getString("text", "") : pasted == null ? "" : pasted;
            d.written = b != null ? b.getBoolean("written") : own;
            begin();
            return;
        }
        Uri file = Intent.ACTION_SEND.equals(i.getAction()) ? stream(i) : null;
        CharSequence t = Intent.ACTION_PROCESS_TEXT.equals(i.getAction()) ? i.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT) : i.getCharSequenceExtra(Intent.EXTRA_TEXT);
        String with = t == null ? "" : t.toString();
        if (file == null) {
            d.shared = with;
            begin();
            return;
        }
        reading();
        Draft mine = d;
        ContentResolver from = getApplicationContext().getContentResolver();
        Work.aside(() -> read(from, file), READ_MS, new Said("The other app didn't hand the file over in time. Try it again, or open the file, mark its text and share that."), (r, e) -> {
            PostActivity at = mine.page;
            if (e == null) {
                mine.fileName = r[0];
                mine.shared = with.trim().isEmpty() ? r[1] : with + "\n\n" + r[1];
            }
            if (at.isDestroyed()) return;
            if (e != null) at.dead(e.getMessage());
            else at.begin();
        });
    }

    /** How long another app may take to hand over a file. A choice. */
    private static final int READ_MS = 20_000;

    private void reading() {
        dead("Reading the file …");
    }

    @Override
    public Object onRetainNonConfigurationInstance() {
        return d;
    }

    @Override
    protected void onSaveInstanceState(Bundle b) {
        super.onSaveInstanceState(b);
        b.putInt("there", d.there);
        b.putBoolean("named", d.named);
        b.putString("who", d.who);
        b.putString("room", d.room != null ? d.room.id : d.was);
        b.putBoolean("unsure", d.unsure || d.posting);
        b.putBoolean("written", d.written);
        // Android keeps no long ones.
        if (OWN.equals(getIntent().getAction()) && d.shared != null && d.shared.length() <= Words.GIVE) b.putString("text", d.shared);
    }

    @SuppressWarnings("deprecation")
    private static Uri stream(Intent i) {
        return Build.VERSION.SDK_INT >= 33 ? i.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class) : (Uri) i.getParcelableExtra(Intent.EXTRA_STREAM);
    }

    /** Name and words of a shared file. Only what another app hands over (content:), never a path, which could be one of bbhive's own. */
    private static String[] read(ContentResolver from, Uri u) throws Said {
        if (!ContentResolver.SCHEME_CONTENT.equals(u.getScheme())) throw new Said("This file can't be read from here. Open it, mark its text and share that.");
        String name = "text.txt";
        try (Cursor c = from.query(u, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) name = c.getString(0);
        } catch (RuntimeException e) {
            // Then without its name.
        }
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        try (InputStream in = from.openInputStream(u)) {
            if (in == null) throw new IOException();
            byte[] b = new byte[16384];
            for (int n; (n = in.read(b)) >= 0; all.write(b, 0, n)) if (all.size() + n > Words.TAKE) throw new Said("This file is larger than 1 MB. bbhive takes text files up to that.");
        } catch (IOException | SecurityException e) {
            throw new Said("The other app didn't hand the file over. Open it, mark its text and share that.");
        }
        try {
            String s = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(all.toByteArray())).toString();
            if (s.indexOf('\0') >= 0) throw new CharacterCodingException();
            return new String[] {name, s.startsWith("\ufeff") ? s.substring(1) : s};
        } catch (CharacterCodingException e) {
            throw new Said("This isn't a text file. bbhive carries text, such as .md and .txt files.");
        }
    }

    /** One sentence and a way out. */
    private void dead(String words) {
        LinearLayout p = ui.page();
        p.addView(ui.title("bbhive"), ui.gap(Ui.wide(0), 20, 24, 20, 8));
        p.addView(ui.text(words, 16, R.color.fg), ui.gap(Ui.wide(0), 20, 0, 20, 20));
        p.addView(ui.button("Close", true, v -> finish()), ui.gap(Ui.wide(0), 20, 0, 20, 0));
        setContentView(p);
    }

    private void begin() {
        // A setup message has a code in it that opens this person's Qixi. It never goes into a room.
        if (Setup.in(d.shared) != null) {
            LinearLayout p = ui.page();
            p.addView(ui.title("This is a setup message"), ui.gap(Ui.wide(0), 20, 24, 20, 8));
            p.addView(ui.text("It has a one-time code for your Qixi, so bbhive doesn't post it. You can connect bbhive with it.", 16, R.color.fg), ui.gap(Ui.wide(0), 20, 0, 20, 20));
            p.addView(ui.button("Connect bbhive with it", true, v -> {
                MainActivity.setup = d.shared;
                startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                finish();
            }), ui.gap(Ui.wide(0), 20, 0, 20, 8));
            p.addView(ui.button("Close", false, v -> finish()), ui.gap(Ui.wide(0), 20, 0, 20, 0));
            setContentView(p);
            return;
        }
        if (d.shared.trim().isEmpty()) {
            dead(OWN.equals(getIntent().getAction()) ? "The text is gone. Go back and tap Paste again." : "There was no text in what the other app shared.");
            return;
        }
        if (d.shared.length() > Words.TAKE) {
            dead("This text is longer than bbhive takes (1 MB).");
            return;
        }
        waits = !work.connected();
        if (waits) {
            LinearLayout p = ui.page();
            p.addView(ui.title("bbhive isn't connected yet"), ui.gap(Ui.wide(0), 20, 24, 20, 8));
            p.addView(ui.text("Connect it to your Qixi once. Then come back here: your text waits.", 16, R.color.fg), ui.gap(Ui.wide(0), 20, 0, 20, 20));
            p.addView(ui.button("Connect", true, v -> startActivity(new Intent(this, MainActivity.class))), ui.gap(Ui.wide(0), 20, 0, 20, 0));
            setContentView(p);
            return;
        }
        build();
    }

    private void build() {
        if (!d.named) first();
        LinearLayout p = ui.page();
        p.addView(ui.title("Post to a room"), ui.gap(Ui.wide(0), 16, 12, 16, 0));
        p.addView(ui.text("Who said it?", 14, R.color.muted), ui.gap(Ui.wide(0), 16, 10, 16, 4));
        names = ui.row();
        names.setPadding(ui.dp(16), 0, ui.dp(16), 0);
        HorizontalScrollView s = new HorizontalScrollView(this);
        s.setHorizontalScrollBarEnabled(false);
        s.addView(names);
        p.addView(s, Ui.wide(0));

        roomButton = ui.button("Room …", false, v -> chooseRoom());
        roomButton.setEnabled(false);
        LinearLayout r = ui.row();
        r.addView(ui.text("Where?", 14, R.color.muted), ui.gap(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT), 0, 0, 10, 0));
        r.addView(roomButton);
        p.addView(r, ui.gap(Ui.wide(0), 16, 10, 16, 0));
        readers = ui.text("", 14, R.color.warn);
        p.addView(readers, ui.gap(Ui.wide(0), 16, 6, 16, 0));

        begins = ui.text("", 14, R.color.muted);
        p.addView(begins, ui.gap(Ui.wide(0), 16, 10, 16, 6));
        how = ui.text("", 14, R.color.muted);
        p.addView(how, ui.gap(Ui.wide(0), 16, 0, 16, 6));
        calls = ui.text("", 14, R.color.warn);
        p.addView(calls, ui.gap(Ui.wide(0), 16, 0, 16, 6));
        if (Words.onlyLink(d.shared)) p.addView(ui.text("This is only a link, others may not be able to read it. To pass on the words: touch and hold the answer, Copy, then Paste in bbhive.", 14, R.color.warn), ui.gap(Ui.wide(0), 16, 0, 16, 6));
        ListView text = list(d.shared);
        text.setBackground(ui.round(R.color.bar, 14, true));
        p.addView(text, ui.gap(Ui.wide(1), 12, 0, 12, 0));
        wrong = ui.text("", 15, R.color.warn);
        wrong.setVisibility(View.GONE);
        p.addView(wrong, ui.gap(Ui.wide(0), 16, 6, 16, 0));
        LinearLayout foot = ui.row();
        foot.addView(ui.button("Cancel", false, v -> leave()), ui.gap(Ui.share(1), 0, 0, 8, 0));
        post = ui.button("Post", true, v -> post());
        post.setFilterTouchesWhenObscured(true); // another app's window over this one can't borrow the tap
        post.setEnabled(false);
        foot.addView(post, Ui.share(2));
        p.addView(foot, ui.gap(Ui.wide(0), 16, 8, 16, 10));
        setContentView(p);
        if (d.room != null) {
            roomButton.setText(d.room.name());
            readers.setText(MainActivity.readers(work, d.room));
        }
        showNames();
        say(d.say);
        state();
        if (Work.inFront) look(); // else onResume does
    }

    /** A long text, only as much of it drawn as is seen. */
    private ListView list(String text) {
        ListView l = new ListView(this);
        l.setDivider(null);
        l.setSelector(android.R.color.transparent);
        l.setClipToPadding(false);
        l.setPadding(ui.dp(16), ui.dp(4), ui.dp(16), ui.dp(4));
        l.setAdapter(new ArrayAdapter<String>(this, 0, Words.pieces(text)) {
            @Override
            public View getView(int i, View old, ViewGroup in) {
                TextView t = old instanceof TextView ? (TextView) old : ui.text("", 16, R.color.fg);
                t.setText(Words.visible(getItem(i)));
                return t;
            }

            @Override
            public boolean isEnabled(int i) {
                return false;
            }
        });
        return l;
    }

    // ---- who ----

    /** Known without asking only for what was written here, and where Android says which app shared it. */
    private void first() {
        Uri from = OWN.equals(getIntent().getAction()) ? null : getReferrer();
        d.who = d.written || from == null || !"android-app".equals(from.getScheme()) ? null : Words.app(from.getHost());
        d.named = d.written || d.who != null;
    }

    private void showNames() {
        names.removeAllViews();
        List<String> all = Words.names(work.kept.getString("gave", null), work.kept.getString("used", ""));
        if (d.who != null && !all.contains(d.who)) all.add(0, d.who);
        all.add(null);
        for (String n : all) add(n == null ? "Me (" + work.rooms.me() + ")" : n, d.named && java.util.Objects.equals(n, d.who), v -> choose(n));
        add("Other …", false, v -> other());
        begins.setText(d.named ? "It begins with: " + Words.from(d.who, work.rooms.me()) : "Tap who said it. Then you can post it.");
        begins.setTextColor(getColor(d.named ? R.color.muted : R.color.warn));
        if (d.room != null) how.setText(Words.how(d.who, work.rooms.me(), d.shared, d.fileName, work.rooms.most(), d.room.mayFile));
        showCalls();
    }

    private void add(String name, boolean on, View.OnClickListener tap) {
        names.addView(ui.button(name, on, tap), ui.gap(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT), 0, 0, 8, 0));
    }

    private void choose(String n) {
        if (d.posting || d.there > 0) return; // half of it is in the room under the other name
        d.who = n;
        d.named = true;
        d.parts = null;
        showNames();
        state();
    }

    private void other() {
        EditText e = new EditText(this);
        e.setSingleLine();
        e.setHint("A name, such as Perplexity");
        new AlertDialog.Builder(this).setTitle("Who said it?").setView(e).setNegativeButton("Cancel", null).setPositiveButton("OK", (x, w) -> {
            String n = Words.name(e.getText().toString());
            if (n.isEmpty()) return;
            choose(n);
        }).show();
    }

    // ---- where ----

    private void look() {
        again.removeCallbacksAndMessages(null);
        if (d.room != null || looking || !Work.inFront) return;
        looking = true;
        state();
        Work.go(work.rooms::list, (all, e) -> {
            looking = false;
            if (isDestroyed()) return;
            showNames(); // the server has said by now who this is
            if (e != null) {
                say(e.getMessage());
                state();
                if (!e.over) again.postDelayed(this::look, 3000); // by itself, while this page is in front
                return;
            }
            d.rooms = new ArrayList<>();
            for (Rooms.RoomSummary r : all) if (r.mayWrite) d.rooms.add(r);
            if (d.rooms.isEmpty()) {
                say("There is no room here that you may write in.");
                post.setEnabled(false);
                return;
            }
            String last = d.was != null ? d.was : work.kept.getString("room", "");
            Rooms.RoomSummary to = null;
            for (Rooms.RoomSummary r : d.rooms) if (r.id.equals(last)) to = r;
            if (to == null && d.there > 0) {
                say("The room where the first " + d.there + " parts are isn't there any more.");
                post.setEnabled(false);
                return;
            }
            if (!d.unsure) say(null);
            room(to == null ? d.rooms.get(0) : to);
        });
    }

    private void room(Rooms.RoomSummary r) {
        d.room = r;
        d.parts = null;
        d.people = null;
        d.unknown = false;
        roomButton.setText(r.name());
        readers.setText(MainActivity.readers(work, r));
        showNames();
        state();
        if (d.shared.indexOf('@') >= 0) people(r);
    }

    private void people(Rooms.RoomSummary r) {
        Draft mine = d;
        Work.go(() -> work.rooms.people(r.id), (all, e) -> {
            if (mine.room != r) return;
            mine.people = all;
            mine.unknown = e != null;
            if (mine.page.isDestroyed()) return;
            mine.page.showCalls();
            mine.page.state();
        });
    }

    /** A name after an @ calls that person or their agent, also in a text that an AI wrote: it is said before it goes. */
    private void showCalls() {
        String say = "";
        if (d.room != null && d.shared.indexOf('@') >= 0) {
            if (d.unknown) say = "There is an @ in this text. If a name of somebody here follows it, it calls them; whom couldn't be looked up just now.";
            else if (d.people == null) say = "Looking whom this calls …";
            else {
                List<String> who = new ArrayList<>();
                try {
                    for (Rooms.Post p : pack()) for (String n : Words.calls(p.text, d.people, work.rooms.me())) if (!who.contains(n)) who.add(n);
                } catch (Said e) {
                    // `how` says it.
                }
                if (!who.isEmpty()) say = "This calls " + String.join(", ", who) + ", as their name is in it after an @.";
            }
        }
        calls.setText(say);
        calls.setVisibility(say.isEmpty() ? View.GONE : View.VISIBLE);
    }

    private List<Rooms.Post> pack() throws Said {
        return Words.pack(d.who, work.rooms.me(), d.shared, d.fileName, work.rooms.most(), d.room.mayFile, Instant.now());
    }

    private void chooseRoom() {
        if (d.rooms == null || d.posting || d.there > 0) return;
        String[] t = new String[d.rooms.size()];
        for (int i = 0; i < t.length; i++) t[i] = d.rooms.get(i).name();
        new AlertDialog.Builder(this).setTitle("Which room?").setItems(t, (x, i) -> room(d.rooms.get(i))).show();
    }

    // ---- post ----

    /** The buttons, as things are now. */
    private void state() {
        roomButton.setEnabled(d.room != null && !d.posting && d.there == 0);
        post.setEnabled(!d.posting && !looking && (d.room == null ? d.say != null : d.named && (d.shared.indexOf('@') < 0 || d.people != null || d.unknown)));
        ui.mark(post, post.isEnabled()); // it looks as it is
        post.setText(d.posting ? (d.stop ? "Stopping …" : "Posting …") : d.room == null ? (d.say != null && !d.unsure ? "Try again" : "Post") : d.there > 0 ? "Post the rest" : d.say != null ? "Post again" : "Post");
        back(d.posting);
    }

    private void post() {
        if (d.posting) return;
        if (d.room == null) {
            look();
            return;
        }
        if (d.unsure) {
            new AlertDialog.Builder(this).setTitle("Post it again?").setMessage("It may be in the room already: then it would be there twice. Look in the room first.").setNegativeButton("Not now", null).setPositiveButton("Post again", (x, w) -> {
                d.unsure = false;
                go();
            }).show();
            return;
        }
        go();
    }

    private void go() {
        if (d.posting || d.room == null || !d.named) return;
        if (d.parts == null) {
            try {
                d.parts = pack();
            } catch (Said e) {
                say(e.getMessage());
                return;
            }
        }
        d.posting = true;
        d.stop = false;
        say(null);
        state();
        Draft mine = d;
        Work w = work;
        Rooms.RoomSummary to = d.room;
        List<Rooms.Post> all = d.parts;
        android.content.Context app = getApplicationContext();
        Work.go(() -> {
            Rooms.RoomMessage m = null;
            for (int n = mine.there; n < all.size() && !mine.stop; n++) {
                m = w.rooms.write(to.id, all.get(n));
                mine.there = n + 1;
            }
            return m;
        }, (m, e) -> {
            mine.posting = false;
            PostActivity at = mine.page;
            boolean gone = at.isDestroyed() || at.isFinishing();
            if (e == null && mine.there >= all.size()) {
                w.kept.edit().putString("room", to.id).apply();
                if (mine.who != null) w.kept.edit().putString("used", Words.used(w.kept.getString("used", ""), mine.who)).remove("gave").apply();
                if (m != null) w.saw(to.id, m.at);
                Toast.makeText(app, "Posted in " + to.name(), Toast.LENGTH_LONG).show();
                if (mine.written) MainActivity.sent = true;
                if (!gone) at.finish();
                return;
            }
            mine.unsure = e != null && e.unsure;
            String said = (e == null ? "Stopped. " : mine.unsure ? "Not certain whether it was sent. " : "")
                + (mine.there > 0 ? "The first " + mine.there + " of " + all.size() + " parts are in the room, " + (mine.unsure ? "perhaps one more. " : "the rest isn't. ") : e == null ? "Nothing was posted. " : "") + (e == null ? "" : e.getMessage());
            if (gone) {
                Toast.makeText(app, said, Toast.LENGTH_LONG).show();
                return;
            }
            at.say(said.trim());
            at.state();
        });
    }

    /** Cancel, or the phone's Back. While it is being posted the first tap stops what hasn't gone yet, the next one leaves. */
    private void leave() {
        if (!d.posting || d.stop) {
            d.stop = true;
            finish();
            return;
        }
        d.stop = true;
        say("Stopping. What is on its way now still arrives.");
        state();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (d.posting) leave();
        else super.onBackPressed();
    }

    /** From Android 13 on, Back comes this way. */
    private Object backs;

    private void back(boolean ours) {
        if (Build.VERSION.SDK_INT < 33 || ours == (backs != null)) return;
        if (ours) {
            android.window.OnBackInvokedCallback c = this::leave;
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, c);
            backs = c;
        } else {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback((android.window.OnBackInvokedCallback) backs);
            backs = null;
        }
    }

    private void say(String words) {
        d.say = words;
        wrong.setText(words == null ? "" : words);
        wrong.setVisibility(words == null ? View.GONE : View.VISIBLE);
    }

    @Override
    protected void onResume() {
        super.onResume();
        Work.inFront = true;
        if (waits && work.connected()) begin();
        else if (post != null && d.rooms == null) look();
    }

    @Override
    protected void onPause() {
        super.onPause();
        Work.inFront = false;
        again.removeCallbacksAndMessages(null);
        work.rest();
    }
}
