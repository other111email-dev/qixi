package app.qixi.relay;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.text.InputType;
import android.view.Gravity;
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
 * A text on its way into a room: shared from another app, marked in one, or written here. It is shown whole, with who said it and
 * where it goes, and nothing leaves the phone before the person taps Post.
 */
public final class PostActivity extends Activity {
    /** From Relay's own window: an empty page to write or paste on. */
    static final String WRITE = "app.qixi.relay.WRITE";
    /** Android keeps a window's words while it is away, but not long ones. A choice. */
    private static final int PASTE = 100_000;
    private static final String ME = "\u0000me";
    private static final String[] FIRST = {"ChatGPT", "Gemini", "Claude"};
    /** Apps we know by their id; it only chooses the name that is marked at first. */
    private static final String[][] APPS = {{"com.openai.chatgpt", "ChatGPT"}, {"com.google.android.apps.bard", "Gemini"}, {"com.anthropic.claude", "Claude"}};

    private Ui ui;
    private Work work;
    private boolean waits, posting;
    /** The text as it came; null: written here. */
    private String shared, fileName;
    /** Null: the person themselves. */
    private String who;
    private EditText field;
    private LinearLayout names;
    private TextView begins, readers, wrong;
    private Button roomButton, post;
    private List<Rooms.Room> rooms;
    private Rooms.Room room;
    /** What goes, once Post was tapped, and how much of it is there already. */
    private List<Rooms.Post> parts;
    private int there;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        ui = new Ui(this);
        work = Work.of(this);
        Intent i = getIntent();
        if (WRITE.equals(i.getAction())) {
            begin();
            return;
        }
        Uri file = Intent.ACTION_SEND.equals(i.getAction()) ? stream(i) : null;
        CharSequence t = Intent.ACTION_PROCESS_TEXT.equals(i.getAction()) ? i.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT) : i.getCharSequenceExtra(Intent.EXTRA_TEXT);
        shared = t == null ? "" : t.toString();
        if (file == null) {
            begin();
            return;
        }
        Work.go(() -> read(file), (r, e) -> {
            if (e != null) {
                dead(e.getMessage());
                return;
            }
            fileName = r[0];
            shared = shared.trim().isEmpty() ? r[1] : shared + "\n\n" + r[1];
            begin();
        });
    }

    @SuppressWarnings("deprecation")
    private static Uri stream(Intent i) {
        return Build.VERSION.SDK_INT >= 33 ? i.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class) : (Uri) i.getParcelableExtra(Intent.EXTRA_STREAM);
    }

    /** Name and words of a shared file. Only what another app hands over (content:), never a path, which could be one of Relay's own. */
    private String[] read(Uri u) throws Said {
        if (!ContentResolver.SCHEME_CONTENT.equals(u.getScheme())) throw new Said("This file can't be read from here. Open it, mark its text and share that.");
        String name = "text.txt";
        try (Cursor c = getContentResolver().query(u, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) name = c.getString(0);
        } catch (RuntimeException e) {
            // Then without its name.
        }
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        try (InputStream in = getContentResolver().openInputStream(u)) {
            if (in == null) throw new IOException();
            byte[] b = new byte[16384];
            for (int n; (n = in.read(b)) >= 0; all.write(b, 0, n)) if (all.size() + n > Words.TAKE) throw new Said("This file is larger than 1 MB. Relay takes text files up to that.");
        } catch (IOException | SecurityException e) {
            throw new Said("The other app didn't hand the file over. Open it, mark its text and share that.");
        }
        try {
            String s = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(all.toByteArray())).toString();
            if (s.indexOf('\0') >= 0) throw new CharacterCodingException();
            return new String[] {name, s.startsWith("\ufeff") ? s.substring(1) : s};
        } catch (CharacterCodingException e) {
            throw new Said("This isn't a text file. Relay carries text, such as .md and .txt files.");
        }
    }

    /** One sentence and a way out. */
    private void dead(String words) {
        LinearLayout p = ui.page();
        p.addView(ui.title("Relay"), ui.gap(Ui.wide(0), 20, 24, 20, 8));
        p.addView(ui.text(words, 16, R.color.words), ui.gap(Ui.wide(0), 20, 0, 20, 20));
        p.addView(ui.button("Close", true, v -> finish()), ui.gap(Ui.wide(0), 20, 0, 20, 0));
        setContentView(p);
    }

    private void begin() {
        // A setup message has a code in it that opens this person's Qixi. It never goes into a room.
        if (shared != null && Setup.in(shared) != null) {
            LinearLayout p = ui.page();
            p.addView(ui.title("This is a setup message"), ui.gap(Ui.wide(0), 20, 24, 20, 8));
            p.addView(ui.text("It has a one-time code for your Qixi, so Relay doesn't post it. You can connect Relay with it.", 16, R.color.words), ui.gap(Ui.wide(0), 20, 0, 20, 20));
            p.addView(ui.button("Connect Relay with it", true, v -> {
                MainActivity.setup = shared;
                startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                finish();
            }), ui.gap(Ui.wide(0), 20, 0, 20, 8));
            p.addView(ui.button("Close", false, v -> finish()), ui.gap(Ui.wide(0), 20, 0, 20, 0));
            setContentView(p);
            return;
        }
        if (shared != null && shared.trim().isEmpty()) {
            dead("There was no text in what the other app shared.");
            return;
        }
        if (shared != null && shared.length() > Words.TAKE) {
            dead("This text is longer than Relay takes (1 MB).");
            return;
        }
        waits = !work.connected();
        if (waits) {
            LinearLayout p = ui.page();
            p.addView(ui.title("Relay isn't connected yet"), ui.gap(Ui.wide(0), 20, 24, 20, 8));
            p.addView(ui.text("Connect it to your Qixi once. Then come back here: your text waits.", 16, R.color.words), ui.gap(Ui.wide(0), 20, 0, 20, 20));
            p.addView(ui.button("Connect", true, v -> startActivity(new Intent(this, MainActivity.class))), ui.gap(Ui.wide(0), 20, 0, 20, 0));
            setContentView(p);
            return;
        }
        build();
    }

    private void build() {
        who = first();
        LinearLayout p = ui.page();
        p.addView(ui.title("Post to a room"), ui.gap(Ui.wide(0), 16, 12, 16, 0));
        p.addView(ui.text("Who said it?", 14, R.color.quiet), ui.gap(Ui.wide(0), 16, 10, 16, 4));
        names = ui.row();
        names.setPadding(ui.dp(16), 0, ui.dp(16), 0);
        HorizontalScrollView s = new HorizontalScrollView(this);
        s.setHorizontalScrollBarEnabled(false);
        s.addView(names);
        p.addView(s, Ui.wide(0));

        roomButton = ui.button("Room …", false, v -> chooseRoom());
        roomButton.setEnabled(false);
        LinearLayout r = ui.row();
        r.addView(ui.text("Where?", 14, R.color.quiet), ui.gap(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT), 0, 0, 10, 0));
        r.addView(roomButton);
        p.addView(r, ui.gap(Ui.wide(0), 16, 10, 16, 0));
        readers = ui.text("", 14, R.color.warn);
        p.addView(readers, ui.gap(Ui.wide(0), 16, 6, 16, 0));

        begins = ui.text("", 14, R.color.quiet);
        p.addView(begins, ui.gap(Ui.wide(0), 16, 10, 16, 6));
        if (shared == null) {
            field = new EditText(this);
            field.setId(android.R.id.edit); // so that Android keeps what is in it while the person copies in another app
            field.setHint("Write or paste here");
            field.setTextSize(16);
            field.setTextColor(getColor(R.color.words));
            field.setHintTextColor(getColor(R.color.quiet));
            field.setGravity(Gravity.TOP | Gravity.START);
            field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
            p.addView(field, ui.gap(Ui.wide(1), 12, 0, 12, 0));
            p.addView(ui.button("Paste what I copied", false, v -> {
                String c = ui.clipboard();
                if (c.isEmpty()) {
                    say("There is no text to paste. Copy it in the other app first.");
                    return;
                }
                if (c.length() + field.length() > PASTE) {
                    say("That is too long to paste here. Share it from the other app instead, or as a file.");
                    return;
                }
                field.getText().replace(Math.max(0, field.getSelectionStart()), Math.max(0, field.getSelectionEnd()), c);
            }), ui.gap(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT), 16, 4, 16, 0));
        } else {
            if (Words.onlyLink(shared)) p.addView(ui.text("This is only a link. If you wanted the words of an answer: go back, copy the answer itself, and share or paste that.", 14, R.color.warn), ui.gap(Ui.wide(0), 16, 0, 16, 6));
            p.addView(list(shared), Ui.wide(1));
        }
        wrong = ui.text("", 15, R.color.warn);
        wrong.setVisibility(View.GONE);
        p.addView(wrong, ui.gap(Ui.wide(0), 16, 6, 16, 0));
        LinearLayout foot = ui.row();
        foot.addView(ui.button("Cancel", false, v -> finish()), ui.gap(Ui.share(1), 0, 0, 8, 0));
        post = ui.button("Post", true, v -> post());
        post.setFilterTouchesWhenObscured(true); // another app's window over this one can't borrow the tap
        post.setEnabled(false);
        foot.addView(post, Ui.share(2));
        p.addView(foot, ui.gap(Ui.wide(0), 16, 8, 16, 10));
        setContentView(p);
        showNames();
        look();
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
                TextView t = old instanceof TextView ? (TextView) old : ui.text("", 16, R.color.words);
                t.setText(getItem(i));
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

    private String first() {
        Uri from = WRITE.equals(getIntent().getAction()) ? null : getReferrer();
        if (from != null && "android-app".equals(from.getScheme())) for (String[] a : APPS) if (a[0].equals(from.getHost())) return a[1];
        String last = work.kept.getString(shared == null ? "wrote" : "who", shared == null ? ME : FIRST[0]);
        return ME.equals(last) ? null : last;
    }

    private void showNames() {
        names.removeAllViews();
        List<String> all = new ArrayList<>(List.of(FIRST));
        String own = work.kept.getString("other", null);
        if (own != null && !all.contains(own)) all.add(own);
        if (who != null && !all.contains(who)) all.add(who);
        all.add(null);
        for (String n : all) add(n == null ? "Me (" + work.rooms.me() + ")" : n, java.util.Objects.equals(n, who), v -> choose(n));
        add("Other …", false, v -> other());
        begins.setText("It begins with: " + Words.from(who, work.rooms.me()));
    }

    private void add(String name, boolean on, View.OnClickListener tap) {
        names.addView(ui.button(name, on, tap), ui.gap(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT), 0, 0, 8, 0));
    }

    private void choose(String n) {
        if (posting || there > 0) return; // half of it is in the room under the other name
        who = n;
        parts = null;
        showNames();
    }

    private void other() {
        EditText e = new EditText(this);
        e.setSingleLine();
        e.setHint("A name, such as Perplexity");
        new AlertDialog.Builder(this).setTitle("Who said it?").setView(e).setNegativeButton("Cancel", null).setPositiveButton("OK", (d, w) -> {
            String n = Words.name(e.getText().toString());
            if (n.isEmpty()) return;
            work.kept.edit().putString("other", n).apply();
            choose(n);
        }).show();
    }

    // ---- where ----

    private void look() {
        Work.go(work.rooms::list, (all, e) -> {
            if (isDestroyed()) return;
            showNames(); // the server has said by now who this is
            if (e != null) {
                say(e.getMessage());
                post.setText("Try again");
                post.setEnabled(true);
                return;
            }
            rooms = new ArrayList<>();
            for (Rooms.Room r : all) if (r.mayWrite) rooms.add(r);
            if (rooms.isEmpty()) {
                say("There is no room here that you may write in.");
                return;
            }
            String last = work.kept.getString("room", "");
            Rooms.Room to = rooms.get(0);
            for (Rooms.Room r : rooms) if (r.id.equals(last)) to = r;
            say(null);
            room(to);
        });
    }

    private void room(Rooms.Room r) {
        room = r;
        parts = null;
        roomButton.setText(r.title);
        roomButton.setEnabled(true);
        readers.setText(MainActivity.readers(work, r));
        post.setText("Post");
        post.setEnabled(true);
    }

    private void chooseRoom() {
        if (rooms == null || posting || there > 0) return;
        String[] t = new String[rooms.size()];
        for (int i = 0; i < t.length; i++) t[i] = rooms.get(i).title;
        new AlertDialog.Builder(this).setTitle("Which room?").setItems(t, (d, i) -> room(rooms.get(i))).show();
    }

    // ---- post ----

    private void post() {
        if (posting) return;
        if (room == null) {
            say(null);
            post.setEnabled(false);
            look();
            return;
        }
        String text = shared != null ? shared : field.getText().toString();
        if (Setup.in(text) != null) {
            say("There is a setup message with a one-time code in this text. Take it out first: everybody in the room would see it.");
            return;
        }
        if (parts == null) {
            try {
                parts = Words.pack(who, work.rooms.me(), text, fileName, work.rooms.most(), room.mayFile, Instant.now());
            } catch (Said e) {
                say(e.getMessage());
                return;
            }
        }
        posting = true;
        say(null);
        post.setEnabled(false);
        post.setText("Posting …");
        if (field != null) field.setEnabled(false);
        Rooms.Room to = room;
        List<Rooms.Post> all = parts;
        Work.go(() -> {
            Rooms.Message m = null;
            for (int n = there; n < all.size(); n++) {
                m = work.rooms.write(to.id, all.get(n));
                there = n + 1;
            }
            return m;
        }, (m, e) -> {
            posting = false;
            if (e == null) {
                work.kept.edit().putString("room", to.id).putString(shared == null ? "wrote" : "who", who == null ? ME : who).apply();
                if (m != null) work.saw(to.id, m.at);
                Toast.makeText(this, "Posted in " + to.title, Toast.LENGTH_LONG).show();
                finish();
                return;
            }
            say((there > 0 ? "The first " + there + " of " + all.size() + " parts are in the room, the rest isn't. " : "") + e.getMessage());
            post.setText(there > 0 ? "Post the rest" : "Post again");
            post.setEnabled(true);
            if (field != null && there == 0) {
                field.setEnabled(true);
                parts = null;
            }
        });
    }

    private void say(String words) {
        wrong.setText(words == null ? "" : words);
        wrong.setVisibility(words == null ? View.GONE : View.VISIBLE);
    }

    @Override
    protected void onResume() {
        super.onResume();
        Work.inFront = true;
        if (waits && work.connected()) begin();
    }

    @Override
    protected void onPause() {
        super.onPause();
        Work.inFront = false;
        work.rest();
    }
}
