package app.qixi.bbhive;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.Typeface;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.text.SpannableStringBuilder;
import android.text.style.ForegroundColorSpan;
import android.text.style.StyleSpan;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Connecting once, then one room: its messages, and giving them to another app. */
public final class MainActivity extends Activity {
    /** A setup message that came by the share sheet. Handed over in memory: an intent is kept by Android. */
    static String setup;
    /** What was written here went by the other page: the box is empty again. */
    static boolean sent;
    /** The window that is there now, for an answer that comes after Android has built it anew. */
    private static MainActivity now;
    /** One's own words on their way from the box, and those that may have arrived though nothing said so. */
    private static String going, unsure;
    /** What is in the box while the window has none. */
    private String draft = "";
    /** Pages of older messages that are fetched to find the last one given on. A choice. */
    private static final int BACK = 10;
    /** While somebody looks. A choice. */
    private static final int LOOK_MS = 10_000;

    private final Handler clock = new Handler(Looper.getMainLooper());
    private Ui ui;
    private Work work;
    private boolean front, asking, connects;
    /** Counts up when another room is chosen: an answer for the one before is late. */
    private int turn;

    private Button roomButton, giveNew, copyNew, send;
    private EditText box;
    private TextView readers, state;
    private ListView list;
    private ArrayAdapter<Rooms.RoomMessage> rows;
    private List<Rooms.RoomSummary> rooms;
    private Rooms.RoomSummary room;
    private String shown = "";

    static String readers(Work w, Rooms.RoomSummary r) {
        return r.general() ? "Everyone on " + w.rooms.where() + " can read this" : "Everyone in this knowledge base can read this";
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        ui = new Ui(this);
        work = Work.of(this);
        now = this;
        if (b != null) draft = b.getString("draft", "");
        if (work.kept.getBoolean("tell", false)) LookJob.set(this, true); // Android forgets it when the phone starts again
    }

    @Override
    protected void onSaveInstanceState(Bundle b) {
        super.onSaveInstanceState(b);
        String t = list == null ? draft : box.getText().toString();
        if (t.length() <= Words.GIVE) b.putString("draft", t); // Android keeps no long ones
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (now == this) now = null;
    }

    @Override
    protected void onResume() {
        super.onResume();
        front = Work.inFront = true;
        String s = setup;
        setup = null;
        if (s != null || !work.connected()) {
            if (s != null || !connects) connectPage(s, null);
        } else if (!connects) {
            if (list == null) roomPage();
            if (sent && going == null) box.setText("");
            sent = false;
            look(false);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        front = Work.inFront = false;
        clock.removeCallbacksAndMessages(null);
        work.rest();
    }

    // ---- connecting ----

    private void connectPage(String text, String why) {
        connects = true;
        if (list != null) draft = box.getText().toString();
        list = null;
        room = null;
        turn++;
        clock.removeCallbacksAndMessages(null);
        LinearLayout p = ui.column();
        p.setPadding(ui.dp(20), ui.dp(20), ui.dp(20), ui.dp(20));
        p.addView(ui.title("bbhive 大蜂窝"));
        if (why != null) p.addView(ui.text(why, 15, R.color.warn), ui.gap(Ui.wide(0), 0, 10, 0, 0));
        p.addView(ui.text("Connect it to your Qixi, once:\n\n1. Open Qixi in this phone's browser and sign in.\n2. In the chat, open the list of AIs, then My own coding agent, and tap Copy setup message.\n3. Come back and paste it here within 15 minutes.", 16, R.color.fg), ui.gap(Ui.wide(0), 0, 10, 0, 14));
        EditText e = new EditText(this);
        e.setHint("The setup message");
        e.setTextSize(14);
        e.setTextColor(getColor(R.color.fg));
        e.setHintTextColor(getColor(R.color.muted));
        e.setGravity(Gravity.TOP | Gravity.START);
        e.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        e.setLines(4);
        TextView wrong = ui.text("", 15, R.color.warn);
        Button connect = ui.button("Connect", false, null);
        Runnable check = () -> {
            Setup s = Setup.in(e.getText());
            boolean any = e.getText().toString().trim().length() > 0;
            connect.setEnabled(s != null);
            ui.mark(connect, s != null);
            // Whoever wrote the message chose the address: it is said before anything goes there.
            connect.setText(s == null ? "Connect" : "Connect to " + s.host);
            wrong.setText(any && s == null ? "This isn't a whole setup message from Qixi. Copy it there with Copy setup message, then paste it here." : "");
        };
        p.addView(e);
        p.addView(ui.button("Paste", false, v -> {
            e.setText(ui.clipboard());
            check.run();
        }), ui.gap(Ui.wide(0), 0, 8, 0, 0));
        p.addView(connect, ui.gap(Ui.wide(0), 0, 8, 0, 0));
        p.addView(wrong, ui.gap(Ui.wide(0), 0, 10, 0, 0));
        if (why == null && work.connected()) p.addView(ui.button("Keep the connection to " + work.rooms.where(), false, v -> {
            roomPage();
            look(false);
        }), ui.gap(Ui.wide(0), 0, 10, 0, 0));
        p.addView(ui.text("What bbhive may do there is what a program of yours may do. You can end it at any time in Qixi, under Your connected programs.", 14, R.color.muted), ui.gap(Ui.wide(0), 0, 14, 0, 0));
        e.addTextChangedListener(new android.text.TextWatcher() {
            public void beforeTextChanged(CharSequence s, int a, int b, int c) {}

            public void onTextChanged(CharSequence s, int a, int b, int c) {}

            public void afterTextChanged(android.text.Editable s) {
                check.run();
            }
        });
        e.setText(text);
        check.run();
        connect.setOnClickListener(v -> {
            Setup s = Setup.in(e.getText());
            if (s == null) return;
            connect.setEnabled(false);
            connect.setText("Connecting …");
            boolean[] got = {false};
            Work.go(() -> {
                work.rooms.rest();
                s.use(work.vault);
                got[0] = true;
                work.kept.edit().remove("ended").apply();
                return work.rooms.list();
            }, (all, no) -> {
                if (isDestroyed()) return;
                if (no != null && !got[0]) {
                    check.run();
                    wrong.setText(no.getMessage() + (work.connected() ? " Until then bbhive keeps the connection it has." : ""));
                    return;
                }
                rooms = null;
                roomPage();
                if (no != null) {
                    look(false);
                    return;
                }
                // Who swapped the message would have bbhive write in a Qixi of theirs.
                new AlertDialog.Builder(this).setTitle("Connected").setMessage("You are " + work.rooms.me() + " on " + work.rooms.where() + ". Is that right?" + (general(all) ? "" : "\n\n" + NO_GENERAL)).setCancelable(false).setPositiveButton("Yes", (d, w) -> {
                    look(false);
                    icon(false);
                }).setNegativeButton("No, disconnect", (d, w) -> disconnect()).show();
            });
        });
        ScrollView s = new ScrollView(this);
        s.addView(p);
        LinearLayout all = ui.page();
        all.addView(s, Ui.wide(1));
        setContentView(all);
    }

    private static final String NO_GENERAL = "There is no General here: this setup message came from a knowledge base of its own. For General, open the shared knowledge base in Qixi and copy the setup message there.";

    private static boolean general(List<Rooms.RoomSummary> all) {
        for (Rooms.RoomSummary r : all) if (r.general()) return true;
        return false;
    }

    private void disconnect() {
        LookJob.set(this, false);
        Work.go(() -> {
            work.forget();
            return null;
        }, (r, e) -> {
            if (!isDestroyed()) connectPage(null, e != null ? e.getMessage() : "bbhive has forgotten its key. To end it for good, open Qixi, Your connected programs, and end \"" + Setup.NAME + "\" there.");
        });
    }

    // ---- the room ----

    private void roomPage() {
        connects = false;
        shown = "";
        LinearLayout p = ui.page();
        LinearLayout top = ui.bar();
        roomButton = ui.button("General", false, v -> chooseRoom());
        roomButton.setTypeface(Typeface.DEFAULT_BOLD);
        top.addView(roomButton);
        readers = ui.text("", 13, R.color.muted);
        readers.setMaxLines(2);
        top.addView(readers, ui.gap(Ui.share(1), 10, 0, 8, 0));
        top.addView(ui.button("Menu", false, this::menu));
        p.addView(top, Ui.wide(0));
        state = ui.text("Looking …", 14, R.color.muted);
        p.addView(state, ui.gap(Ui.wide(0), 16, 6, 16, 2));
        list = new ListView(this);
        list.setDivider(null);
        list.setSelector(android.R.color.transparent);
        list.setTranscriptMode(ListView.TRANSCRIPT_MODE_NORMAL); // stays at the newest if one is there
        rows = new ArrayAdapter<Rooms.RoomMessage>(this, 0, new ArrayList<>()) {
            @Override
            public View getView(int i, View old, ViewGroup in) {
                return row(getItem(i), old);
            }
        };
        list.setAdapter(rows);
        list.setOnItemClickListener((l, v, i, id) -> more(i));
        p.addView(list, Ui.wide(1));

        LinearLayout all = ui.row();
        copyNew = ui.button("Copy all new", false, v -> give(fresh(), true, true));
        giveNew = ui.button("Give all new to …", false, v -> give(fresh(), true, false));
        all.addView(copyNew, ui.gap(Ui.share(1), 0, 0, 8, 0));
        all.addView(giveNew, Ui.share(1));
        p.addView(all, ui.gap(Ui.wide(0), 10, 4, 10, 6));

        LinearLayout foot = ui.column();
        foot.setBackgroundColor(getColor(R.color.bar));
        foot.setPadding(ui.dp(8), ui.dp(8), ui.dp(8), ui.dp(8));
        LinearLayout in = ui.column();
        in.setBackground(ui.round(R.color.bg, 18, true));
        in.setPadding(ui.dp(8), ui.dp(4), ui.dp(6), ui.dp(6));
        box = new EditText(this);
        box.setBackground(null);
        box.setHint("Write in the room");
        box.setTextSize(16);
        box.setTextColor(getColor(R.color.fg));
        box.setHintTextColor(getColor(R.color.muted));
        box.setMaxLines(6);
        box.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        in.addView(box, Ui.wide(0));
        LinearLayout line = ui.row();
        line.addView(ui.button("Paste an answer", false, v -> paste()));
        line.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1));
        send = ui.button("Send", true, v -> send());
        send.setFilterTouchesWhenObscured(true); // another app's window over this one can't borrow the tap
        send.setEnabled(false); // until it is known where to
        line.addView(send);
        in.addView(line, Ui.wide(0));
        foot.addView(in, Ui.wide(0));
        p.addView(foot, Ui.wide(0));
        box.setText(going != null ? going : draft);
        box.setEnabled(going == null);
        setContentView(p);
        count();
    }

    /** What was copied in another app, looked at only on this tap: on the page where one says who said it. */
    private void paste() {
        String c = ui.clipboard();
        if (c.trim().isEmpty()) {
            note("There is no text to paste. Copy it in the other app first.");
            return;
        }
        page(c, false);
    }

    private void page(String text, boolean own) {
        PostActivity.pasted = text;
        PostActivity.own = own;
        startActivity(new Intent(this, PostActivity.class).setAction(PostActivity.OWN));
    }

    /** One's own words, from the box straight into the room that is on the screen. */
    private void send() {
        String text = box.getText().toString();
        if (text.trim().isEmpty() || room == null) return;
        if (!room.mayWrite) {
            note("You may read this room, not write in it.");
            return;
        }
        if (Setup.in(text) != null) {
            note("This has a setup message with a one-time code in it. It isn't sent.");
            return;
        }
        Rooms.RoomSummary to = room;
        List<Rooms.Post> parts;
        try {
            parts = Words.pack(null, work.rooms.me(), text, null, work.rooms.most(), to.mayFile, Instant.now());
        } catch (Said e) {
            note(e.getMessage());
            return;
        }
        if (parts.size() > 1 || parts.get(0).file != null) {
            page(text, true); // it says there how a long one goes
            return;
        }
        if (text.equals(unsure)) {
            new AlertDialog.Builder(this).setTitle("Send it again?").setMessage("It may be in the room already: then it would be there twice. Look there first.").setNegativeButton("Not now", null).setPositiveButton("Send again", (x, w) -> send(to, text, parts.get(0))).show();
            return;
        }
        send(to, text, parts.get(0));
    }

    private void send(Rooms.RoomSummary to, String text, Rooms.Post post) {
        if (going != null) return;
        going = text;
        unsure = null;
        send.setEnabled(false);
        box.setEnabled(false);
        Work w = work;
        android.content.Context app = getApplicationContext();
        Work.go(() -> w.rooms.write(to.id, post), (m, e) -> {
            going = null;
            if (e != null && e.unsure) unsure = text;
            MainActivity a = now;
            if (a == null || a.list == null) {
                if (e == null) sent = true;
                else Toast.makeText(app, (e.unsure ? "Not certain whether it was sent. " : "Not sent. ") + e.getMessage(), Toast.LENGTH_LONG).show();
                if (a != null && e == null) a.draft = "";
                return;
            }
            a.send.setEnabled(a.room != null);
            a.box.setEnabled(true);
            if (e == null) {
                a.box.setText("");
                a.list.setTranscriptMode(ListView.TRANSCRIPT_MODE_ALWAYS_SCROLL);
                a.look(false);
            } else new AlertDialog.Builder(a).setTitle(e.unsure ? "Not certain whether it was sent" : "Not sent").setMessage(e.getMessage()).setPositiveButton("OK", null).show();
        });
    }

    /** As in Qixi: one's own words to the right in a bubble, everybody else's with their colour, name and time. */
    private View row(Rooms.RoomMessage m, View old) {
        LinearLayout cell;
        if (old instanceof LinearLayout) cell = (LinearLayout) old;
        else {
            cell = ui.column();
            cell.setPadding(ui.dp(12), ui.dp(5), ui.dp(12), ui.dp(5));
            cell.addView(ui.text("", 13, R.color.muted));
            cell.addView(ui.text("", 16, R.color.fg));
            LinearLayout does = ui.row();
            does.addView(ui.small("Copy", null), ui.gap(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT), 0, 0, 8, 0));
            does.addView(ui.small("Give to …", null), new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            cell.addView(does, ui.gap(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT), 0, 4, 0, 2));
        }
        boolean me = m.mine && m.agent == null;
        TextView head = (TextView) cell.getChildAt(0), text = (TextView) cell.getChildAt(1);
        LinearLayout does = (LinearLayout) cell.getChildAt(2);
        String who = m.agent == null ? m.by : m.by + "'s agent";
        SpannableStringBuilder h = new SpannableStringBuilder("\u25cf " + who);
        int[] of = {R.color.person_1, R.color.person_2, R.color.person_3, R.color.person_4, R.color.person_5, R.color.person_6};
        h.setSpan(new ForegroundColorSpan(getColor(of[m.colour - 1])), 0, h.length(), 0);
        h.setSpan(new StyleSpan(Typeface.BOLD), 0, h.length(), 0);
        h.append((m.agent == null ? "" : "  agent \u00b7 " + m.agent) + (m.left ? "  no longer here" : "") + "  " + Words.when(m.at));
        head.setText(h);
        StringBuilder t = new StringBuilder(m.removed ? "Taken back." : m.withheld ? "This calls your agent. Its words are shown here once you have said yes, in Qixi's Chat window under Shared." : Words.visible(m.text));
        for (Rooms.RoomFile f : m.files) t.append(t.length() > 0 ? "\n" : "").append("File: ").append(Words.visible(f.name));
        text.setText(t);
        text.setTextColor(getColor(m.shut() ? R.color.muted : R.color.fg));
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        at.gravity = me ? Gravity.END : Gravity.START;
        if (me) at.setMarginStart(ui.dp(40));
        text.setLayoutParams(at);
        text.setBackground(me ? ui.round(R.color.bubble, 14, false) : null);
        text.setPadding(me ? ui.dp(12) : 0, me ? ui.dp(7) : 0, me ? ui.dp(12) : 0, me ? ui.dp(7) : 0);
        for (View v : new View[] {head, does}) ((LinearLayout.LayoutParams) v.getLayoutParams()).gravity = me ? Gravity.END : Gravity.START;
        does.setVisibility(m.shut() ? View.GONE : View.VISIBLE);
        does.getChildAt(0).setOnClickListener(v -> give(List.of(m), false, true));
        does.getChildAt(1).setOnClickListener(v -> give(List.of(m), false, false));
        return cell;
    }

    private void look(boolean all) {
        clock.removeCallbacksAndMessages(null);
        if (!front || list == null) return;
        if (asking) {
            clock.postDelayed(() -> look(all), 500);
            return;
        }
        asking = true;
        int mine = turn;
        String had = shown, want = room != null ? room.id : work.kept.getString("room", "");
        class Seen {
            List<Rooms.RoomSummary> rooms;
            Rooms.RoomSummary room;
            Rooms.RoomRead page;
        }
        Work.go(() -> {
            Seen s = new Seen();
            s.rooms = work.rooms.list();
            for (Rooms.RoomSummary r : s.rooms) if (s.room == null || r.id.equals(want)) s.room = r;
            if (s.room != null && (all || !(s.room.id + " " + s.room.last + " " + s.room.count).equals(had))) s.page = back(s.room.id, work.rooms.read(s.room.id));
            return s;
        }, (s, e) -> {
            asking = false;
            if (isDestroyed() || list == null || mine != turn) {
                if (!isDestroyed() && list != null && front) look(false);
                return;
            }
            if (e != null && e.over) {
                connectPage(null, e.getMessage());
                return;
            }
            clock.postDelayed(() -> look(false), LOOK_MS);
            if (e != null) {
                state.setText(e.getMessage());
                state.setTextColor(getColor(R.color.warn));
                state.setVisibility(View.VISIBLE);
                return;
            }
            rooms = s.rooms;
            if (s.room == null) {
                state.setText("There is no room for you here. " + NO_GENERAL);
                state.setVisibility(View.VISIBLE);
                return;
            }
            boolean other = room == null || !room.id.equals(s.room.id);
            room = s.room;
            roomButton.setText(room.name());
            readers.setText(readers(work, room));
            if (box.isEnabled()) send.setEnabled(true); // else one is on its way
            if (s.page != null) show(s.page, other);
            else state.setVisibility(state.getTag() != null ? View.VISIBLE : View.GONE);
            if (state.getTag() != null) {
                state.setText((String) state.getTag());
                state.setTextColor(getColor(R.color.muted));
            }
        });
    }

    /** With the older ones too, as far back as the last that was given on: else some would never count as new. */
    private Rooms.RoomRead back(String room, Rooms.RoomRead p) throws Said {
        String given = work.kept.getString("given " + room, "");
        for (int n = 0; n < BACK && p.more && !given.isEmpty() && !p.messages.isEmpty(); n++) {
            for (Rooms.RoomMessage m : p.messages) if (m.id.equals(given)) return p;
            Rooms.RoomRead older = work.rooms.before(room, p.messages.get(0).id);
            p.messages.addAll(0, older.messages);
            p.more = older.more;
        }
        return p;
    }

    private void show(Rooms.RoomRead p, boolean other) {
        shown = room.id + " " + room.last + " " + room.count;
        work.saw(room.id, room.last);
        int at = list.getFirstVisiblePosition();
        View top = list.getChildAt(0);
        boolean end = other || rows.isEmpty() || list.getLastVisiblePosition() >= rows.getCount() - 1;
        rows.setNotifyOnChange(false);
        rows.clear();
        rows.addAll(p.messages);
        rows.notifyDataSetChanged();
        ListView now = list; // the page may be another one by the time this runs
        if (end) now.post(() -> now.setSelection(now.getCount() - 1));
        else list.setSelectionFromTop(at, top == null ? 0 : top.getTop());
        String say = p.messages.isEmpty() ? "Nobody has written here yet." : p.more ? "These are the newest " + p.messages.size() + ". Older ones are in Qixi." : null;
        state.setTag(say);
        state.setVisibility(say == null ? View.GONE : View.VISIBLE);
        count();
    }

    private void count() {
        if (giveNew == null) return;
        int n = 0;
        for (Rooms.RoomMessage m : fresh()) if (!m.shut()) n++;
        giveNew.setText(n == 0 ? "Nothing new to give" : "Give all " + n + " new to …");
        giveNew.setEnabled(n > 0);
        copyNew.setText(n == 0 ? "Nothing new to copy" : "Copy all " + n + " new");
        copyNew.setEnabled(n > 0);
    }

    /** What came after the last that was given on; without such a mark all that is on the screen. */
    private List<Rooms.RoomMessage> fresh() {
        List<Rooms.RoomMessage> out = new ArrayList<>();
        if (room == null) return out;
        String given = work.kept.getString("given " + room.id, "");
        for (int i = 0; i < rows.getCount(); i++) {
            Rooms.RoomMessage m = rows.getItem(i);
            out.add(m);
            if (m.id.equals(given)) out.clear();
        }
        return out;
    }

    private void chooseRoom() {
        if (rooms == null || rooms.isEmpty()) return;
        String[] t = new String[rooms.size()];
        for (int i = 0; i < t.length; i++) t[i] = rooms.get(i).name();
        new AlertDialog.Builder(this).setTitle("Which room?").setItems(t, (d, i) -> {
            turn++;
            room = rooms.get(i);
            work.kept.edit().putString("room", room.id).apply();
            shown = "";
            rows.clear();
            state.setTag(null);
            state.setText("Looking …");
            state.setTextColor(getColor(R.color.muted));
            state.setVisibility(View.VISIBLE);
            roomButton.setText(room.name());
            readers.setText(readers(work, room));
            count();
            look(true);
        }).show();
    }

    /** The other things to do with one message. */
    private void more(int at) {
        Rooms.RoomMessage m = rows.getItem(at);
        if (m == null || m.shut()) return;
        List<Rooms.RoomMessage> on = new ArrayList<>();
        for (int i = at; i < rows.getCount(); i++) on.add(rows.getItem(i));
        List<String> names = new ArrayList<>();
        List<Runnable> does = new ArrayList<>();
        names.add("Copy only the words, without who wrote them");
        does.add(() -> ui.copy(m.text));
        if (on.size() > 1) {
            names.add("Give from here to the newest to …");
            does.add(() -> give(on, true, false));
            names.add("Copy from here to the newest");
            does.add(() -> give(on, true, true));
        }
        for (Rooms.RoomFile f : m.files) if (f.words()) {
            names.add("Read " + Words.visible(f.name));
            does.add(() -> open(f));
        }
        new AlertDialog.Builder(this).setTitle(Words.writer(m)).setItems(names.toArray(new String[0]), (d, i) -> does.get(i).run()).show();
    }

    private void open(Rooms.RoomFile f) {
        String in = room.id;
        Work.go(() -> work.rooms.file(in, f.id), (s, e) -> {
            if (isDestroyed()) return;
            if (e != null) {
                note(e.getMessage());
                return;
            }
            ListView l = new ListView(this);
            l.setDivider(null);
            l.setPadding(ui.dp(20), ui.dp(8), ui.dp(20), 0);
            l.setAdapter(new ArrayAdapter<String>(this, 0, Words.pieces(s)) {
                @Override
                public View getView(int i, View old, ViewGroup p) {
                    TextView t = old instanceof TextView ? (TextView) old : ui.text("", 15, R.color.fg);
                    t.setText(Words.visible(getItem(i)));
                    return t;
                }
            });
            new AlertDialog.Builder(this).setTitle(Words.visible(f.name)).setView(l).setPositiveButton("Close", null).setNegativeButton("Copy all, without who sent it", (d, w) -> ui.copy(s)).show();
        });
    }

    // ---- giving on ----

    /** Opens the phone's own share sheet; the person chooses the app there, and sends it in that app. `copy`: into the
     *  clipboard instead, for an app that takes no shared text. `upTo`: these are all until the newest. */
    private void give(List<Rooms.RoomMessage> all, boolean upTo, boolean copy) {
        if (all.isEmpty() || room == null) return;
        Rooms.RoomSummary from = room;
        // Newer ones than these may count as given only if nothing new before them is left out.
        List<Rooms.RoomMessage> fresh = fresh();
        boolean marks = upTo && !fresh.isEmpty() && all.contains(fresh.get(0));
        Work.go(() -> {
            Map<String, String> files = new HashMap<>();
            long left = Words.GIVE;
            for (int k = 0; k < all.size(); k++) {
                Rooms.RoomMessage m = all.get(upTo ? k : all.size() - 1 - k);
                if (m.shut()) continue;
                for (Rooms.RoomFile f : m.files) if (f.words() && f.size < left) {
                    files.put(f.id, work.rooms.file(from.id, f.id));
                    left -= f.size;
                }
            }
            return Words.give(from.name(), work.rooms.where(), work.rooms.me(), all, files, upTo);
        }, (g, e) -> {
            if (isDestroyed() || !front) return;
            if (e != null) {
                note(e.getMessage());
                return;
            }
            // Up to the last that went along; never back before one that was given earlier.
            String mark = null;
            if (marks && g.last != null) for (Rooms.RoomMessage m : fresh) if (m.id.equals(g.last)) mark = g.last;
            String last = mark, missing = g.missing(upTo);
            if (copy) {
                ui.copy(g.text);
                if (last != null) work.kept.edit().putString("given " + from.id, last).apply();
                count();
                String done = String.format(java.util.Locale.ENGLISH, "Copied, %,d characters. Paste it in the other app.", g.text.length());
                if (missing.isEmpty()) note(done);
                else new AlertDialog.Builder(this).setTitle("Not all of it").setMessage(done + "\n\n" + missing).setPositiveButton("OK", null).show();
                return;
            }
            if (missing.isEmpty()) to(from, g.text, last);
            else new AlertDialog.Builder(this).setTitle("Not all of it").setMessage(missing).setNegativeButton("Cancel", null).setPositiveButton("Give these to …", (x, w) -> to(from, g.text, last)).show();
        });
    }

    /** The AI apps that are here, by their plain names: in Android's own sheet some carry a label nobody knows them by. */
    private void to(Rooms.RoomSummary from, String text, String last) {
        List<Map.Entry<String, String>> here = new ArrayList<>();
        for (Map.Entry<String, String> a : Words.APPS) if (!entries(a.getKey()).isEmpty()) here.add(a);
        if (here.isEmpty()) {
            sheet(from, text, last, null);
            return;
        }
        String[] t = new String[here.size() + 1];
        for (int i = 0; i < here.size(); i++) t[i] = here.get(i).getValue();
        t[here.size()] = "Another app …";
        new AlertDialog.Builder(this).setTitle("Give to").setItems(t, (d, i) -> {
            if (i == here.size()) sheet(from, text, last, null);
            else straight(from, text, last, here.get(i));
        }).show();
    }

    private static Intent words(String text) {
        return new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
    }

    /** Where this app takes a text. */
    @SuppressWarnings("deprecation")
    private List<ComponentName> entries(String app) {
        List<ComponentName> all = new ArrayList<>();
        for (ResolveInfo r : getPackageManager().queryIntentActivities(words("").setPackage(app), PackageManager.MATCH_DEFAULT_ONLY))
            if (r.activityInfo.exported && r.activityInfo.permission == null) all.add(new ComponentName(r.activityInfo.packageName, r.activityInfo.name));
        return all;
    }

    /** To that app itself. If it takes a text in several places, nothing says which of them opens a chat: the sheet with only those. */
    private void straight(Rooms.RoomSummary from, String text, String last, Map.Entry<String, String> app) {
        List<ComponentName> all = entries(app.getKey());
        if (all.size() != 1) {
            sheet(from, text, last, all.isEmpty() ? null : app.getKey());
            return;
        }
        try {
            startActivity(words(text).setComponent(all.get(0)));
        } catch (ActivityNotFoundException | SecurityException e) {
            sheet(from, text, last, null);
            return;
        }
        SharedPreferences.Editor e = work.kept.edit().putString("gave", app.getValue());
        if (last != null) e.putString("given " + from.id, last);
        e.apply();
    }

    /** Android's own. `last`: up to there they count as given on, once an app was chosen. `only`: this app's entries. */
    private void sheet(Rooms.RoomSummary from, String text, String last, String only) {
        // Android adds which app was chosen, so this one can't be sealed; it goes to a class of our own only.
        Intent given = new Intent(this, GivenReceiver.class);
        if (last != null) given.putExtra("room", from.id).putExtra("message", last);
        Intent sheet = Intent.createChooser(words(text).setPackage(only), "Give to", PendingIntent.getBroadcast(this, 1, given, PendingIntent.FLAG_CANCEL_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0)).getIntentSender());
        sheet.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, new ComponentName[] {new ComponentName(this, PostActivity.class)});
        startActivity(sheet);
    }

    @Override
    public void onWindowFocusChanged(boolean has) {
        super.onWindowFocusChanged(has);
        if (has && list != null) count(); // back from the share sheet
    }

    // ---- the menu ----

    private void menu(View at) {
        boolean tell = work.kept.getBoolean("tell", false);
        String[] t = {"Look again now", tell ? "Stop telling me about new messages" : "Tell me about new messages", "Put bbhive on the home screen", "Disconnect from " + work.rooms.where()};
        new AlertDialog.Builder(this).setTitle("bbhive 大蜂窝: " + work.rooms.me() + " on " + work.rooms.where()).setItems(t, (d, i) -> {
            if (i == 0) look(true);
            else if (i == 1) tell(!tell);
            else if (i == 2) icon(true);
            else new AlertDialog.Builder(this).setTitle("Disconnect?").setMessage("bbhive forgets its key. The messages stay in the room.").setNegativeButton("Cancel", null).setPositiveButton("Disconnect", (x, y) -> disconnect()).show();
        }).show();
    }

    /** Android puts no icon on the home screen for an app that comes as a file: the app asks once, after the first connecting. */
    private void icon(boolean asked) {
        ShortcutManager home = getSystemService(ShortcutManager.class);
        if (!home.isRequestPinShortcutSupported()) {
            if (asked) note("This home screen takes no icons from apps. Hold bbhive in the list of apps and drag it there.");
            return;
        }
        Runnable put = () -> home.requestPinShortcut(new ShortcutInfo.Builder(this, "home").setShortLabel(getString(R.string.app)).setIcon(Icon.createWithResource(this, R.mipmap.icon))
            .setIntent(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setClass(this, MainActivity.class)).build(), null);
        if (asked) {
            put.run();
            return;
        }
        if (work.kept.getBoolean("icon", false)) return;
        for (ShortcutInfo s : home.getPinnedShortcuts()) if (s.getId().equals("home")) return;
        work.kept.edit().putBoolean("icon", true).apply();
        new AlertDialog.Builder(this).setTitle("Put bbhive on the home screen?").setPositiveButton("Yes", (d, w) -> put.run()).setNegativeButton("Not now", null).show();
    }

    private void tell(boolean on) {
        if (on && Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, 1);
            return;
        }
        work.kept.edit().putBoolean("tell", on).apply();
        if (on && rooms != null) LookJob.begin(work, rooms);
        LookJob.set(this, on);
        note(on ? "bbhive looks about every 15 minutes while it is closed, less often when the phone saves power. After the phone was off, open bbhive once." : "bbhive looks only while it is open.");
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] given) {
        if (given.length > 0 && given[0] == PackageManager.PERMISSION_GRANTED) tell(true);
        else note("Android doesn't let bbhive show notifications. You can allow it in the phone's settings, under Apps, bbhive.");
    }

    private void note(String s) {
        Toast.makeText(this, s, Toast.LENGTH_LONG).show();
    }
}
