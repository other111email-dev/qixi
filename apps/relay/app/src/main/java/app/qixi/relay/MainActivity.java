package app.qixi.relay;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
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
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Connecting once, then one room: its messages, and giving them to another app. */
public final class MainActivity extends Activity {
    /** A setup message that came by the share sheet. Handed over in memory: an intent is kept by Android. */
    static String setup;
    /** While somebody looks. A choice. */
    private static final int LOOK_MS = 10_000;

    private final Handler clock = new Handler(Looper.getMainLooper());
    private Ui ui;
    private Work work;
    private boolean front, asking, connects;
    /** Counts up when another room is chosen: an answer for the one before is late. */
    private int turn;

    private Button roomButton, giveNew;
    private TextView readers, state;
    private ListView list;
    private ArrayAdapter<Rooms.Message> rows;
    private List<Rooms.Room> rooms;
    private Rooms.Room room;
    private String shown = "";

    static String readers(Work w, Rooms.Room r) {
        return r.everybody ? "Everybody on " + w.rooms.where() + " can read this room." : "Everybody in this knowledge base can read this thread.";
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        ui = new Ui(this);
        work = Work.of(this);
        if (work.kept.getBoolean("tell", false)) LookJob.set(this, true); // Android forgets it when the phone starts again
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
        list = null;
        room = null;
        turn++;
        clock.removeCallbacksAndMessages(null);
        LinearLayout p = ui.column();
        p.setPadding(ui.dp(20), ui.dp(20), ui.dp(20), ui.dp(20));
        p.addView(ui.title("Connect Relay to your Qixi"));
        if (why != null) p.addView(ui.text(why, 15, R.color.warn), ui.gap(Ui.wide(0), 0, 10, 0, 0));
        p.addView(ui.text("Relay carries messages between the AI apps on this phone and a room in Qixi. It needs one message from Qixi, once:\n\n1. Open Qixi in this phone's browser and sign in.\n2. In the chat, open the list of AIs, then My own coding agent, and tap Copy setup message.\n3. Come back and paste it here within 15 minutes.", 16, R.color.words), ui.gap(Ui.wide(0), 0, 10, 0, 14));
        EditText e = new EditText(this);
        e.setHint("The setup message");
        e.setTextSize(14);
        e.setTextColor(getColor(R.color.words));
        e.setHintTextColor(getColor(R.color.quiet));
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
        p.addView(ui.text("What Relay may do there is what a program of yours may do. You can end it at any time in Qixi, under Your connected programs.", 14, R.color.quiet), ui.gap(Ui.wide(0), 0, 14, 0, 0));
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
            Work.go(() -> {
                work.rooms.rest();
                s.use(work.vault);
                return work.rooms.list();
            }, (all, no) -> {
                if (isDestroyed()) return;
                if (no != null && !work.connected()) {
                    check.run();
                    wrong.setText(no.getMessage());
                    return;
                }
                rooms = null;
                roomPage();
                if (no != null) {
                    look(false);
                    return;
                }
                // Who swapped the message would have Relay write in a Qixi of theirs.
                new AlertDialog.Builder(this).setTitle("Connected").setMessage("You are " + work.rooms.me() + " on " + work.rooms.where() + ". Is that right?").setCancelable(false).setPositiveButton("Yes", (d, w) -> look(false)).setNegativeButton("No, disconnect", (d, w) -> disconnect()).show();
            });
        });
        ScrollView s = new ScrollView(this);
        s.addView(p);
        LinearLayout all = ui.page();
        all.addView(s, Ui.wide(1));
        setContentView(all);
    }

    private void disconnect() {
        LookJob.set(this, false);
        Work.go(() -> {
            work.forget();
            return null;
        }, (r, e) -> {
            if (!isDestroyed()) connectPage(null, e != null ? e.getMessage() : "Relay has forgotten its key. To end it for good, open Qixi, Your connected programs, and end \"" + Setup.NAME + "\" there.");
        });
    }

    // ---- the room ----

    private void roomPage() {
        connects = false;
        shown = "";
        LinearLayout p = ui.page();
        LinearLayout top = ui.row();
        roomButton = ui.button("Room …", false, v -> chooseRoom());
        LinearLayout.LayoutParams w = Ui.share(1);
        top.addView(roomButton, ui.gap(w, 0, 0, 8, 0));
        top.addView(ui.button("Menu", false, this::menu));
        p.addView(top, ui.gap(Ui.wide(0), 12, 8, 12, 4));
        readers = ui.text("", 13, R.color.quiet);
        p.addView(readers, ui.gap(Ui.wide(0), 16, 0, 16, 2));
        state = ui.text("Looking …", 14, R.color.quiet);
        p.addView(state, ui.gap(Ui.wide(0), 16, 2, 16, 4));
        list = new ListView(this);
        list.setDivider(null);
        list.setSelector(android.R.color.transparent);
        list.setTranscriptMode(ListView.TRANSCRIPT_MODE_NORMAL); // stays at the newest if one is there
        list.setStackFromBottom(false);
        rows = new ArrayAdapter<Rooms.Message>(this, 0, new ArrayList<>()) {
            @Override
            public View getView(int i, View old, ViewGroup in) {
                return row(getItem(i), old);
            }
        };
        list.setAdapter(rows);
        list.setOnItemClickListener((l, v, i, id) -> more(i));
        p.addView(list, Ui.wide(1));
        LinearLayout foot = ui.row();
        foot.addView(ui.button("Write or paste", false, v -> startActivity(new Intent(this, PostActivity.class).setAction(PostActivity.WRITE))), ui.gap(Ui.share(1), 0, 0, 8, 0));
        giveNew = ui.button("Give new ones to …", true, v -> give(fresh(), true));
        giveNew.setEnabled(false);
        foot.addView(giveNew, Ui.share(1));
        p.addView(foot, ui.gap(Ui.wide(0), 12, 6, 12, 8));
        setContentView(p);
    }

    private View row(Rooms.Message m, View old) {
        LinearLayout box;
        if (old instanceof LinearLayout) box = (LinearLayout) old;
        else {
            box = ui.column();
            box.setPadding(ui.dp(16), ui.dp(6), ui.dp(16), ui.dp(6));
            LinearLayout head = ui.row();
            TextView who = ui.text("", 14, R.color.words);
            who.setTypeface(Typeface.DEFAULT_BOLD);
            head.addView(who, Ui.share(1));
            Button give = ui.button("Give to …", false, null);
            give.setFocusable(false); // else the row itself can't be tapped
            head.addView(give, ui.gap(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT), 8, 0, 0, 0));
            box.addView(head);
            box.addView(ui.text("", 16, R.color.words));
        }
        LinearLayout head = (LinearLayout) box.getChildAt(0);
        ((TextView) head.getChildAt(0)).setText(Words.writer(m) + "\n" + Words.when(m.at));
        View give = head.getChildAt(1);
        give.setVisibility(m.shut ? View.INVISIBLE : View.VISIBLE);
        give.setOnClickListener(v -> give(List.of(m), false));
        StringBuilder t = new StringBuilder(m.text);
        for (Rooms.File f : m.files) t.append(t.length() > 0 ? "\n" : "").append("File: ").append(f.name);
        TextView text = (TextView) box.getChildAt(1);
        text.setText(t);
        text.setTextColor(getColor(m.shut ? R.color.quiet : R.color.words));
        return box;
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
            List<Rooms.Room> rooms;
            Rooms.Room room;
            Rooms.Page page;
        }
        Work.go(() -> {
            Seen s = new Seen();
            s.rooms = work.rooms.list();
            for (Rooms.Room r : s.rooms) if (s.room == null || r.id.equals(want)) s.room = r;
            if (s.room != null && (all || !(s.room.id + " " + s.room.last + " " + s.room.count).equals(had))) s.page = work.rooms.read(s.room.id);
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
                state.setText("There is no room for you here. The rooms may be turned off in this Qixi.");
                state.setVisibility(View.VISIBLE);
                return;
            }
            boolean other = room == null || !room.id.equals(s.room.id);
            room = s.room;
            roomButton.setText(room.title);
            readers.setText(readers(work, room));
            if (s.page != null) show(s.page, other);
            else state.setVisibility(state.getTag() != null ? View.VISIBLE : View.GONE);
            if (state.getTag() != null) {
                state.setText((String) state.getTag());
                state.setTextColor(getColor(R.color.quiet));
            }
        });
    }

    private void show(Rooms.Page p, boolean other) {
        shown = room.id + " " + room.last + " " + room.count;
        work.saw(room.id, room.last);
        int at = list.getFirstVisiblePosition();
        View top = list.getChildAt(0);
        boolean end = other || rows.isEmpty() || list.getLastVisiblePosition() >= rows.getCount() - 1;
        rows.setNotifyOnChange(false);
        rows.clear();
        rows.addAll(p.messages);
        rows.notifyDataSetChanged();
        if (end) list.post(() -> list.setSelection(rows.getCount() - 1));
        else list.setSelectionFromTop(at, top == null ? 0 : top.getTop());
        String say = p.messages.isEmpty() ? "Nobody has written here yet." : p.more ? "These are the newest " + p.messages.size() + ". Older ones are in Qixi." : null;
        state.setTag(say);
        state.setVisibility(say == null ? View.GONE : View.VISIBLE);
        count();
    }

    private void count() {
        if (giveNew == null) return;
        int n = 0;
        for (Rooms.Message m : fresh()) if (!m.shut) n++;
        giveNew.setText(n == 0 ? "Nothing new to give" : "Give " + n + " new to …");
        giveNew.setEnabled(n > 0);
        ui.mark(giveNew, n > 0);
    }

    /** What came after the last that was given on; without such a mark all that is on the screen. */
    private List<Rooms.Message> fresh() {
        List<Rooms.Message> out = new ArrayList<>();
        if (room == null) return out;
        String given = work.kept.getString("given " + room.id, "");
        for (int i = 0; i < rows.getCount(); i++) {
            Rooms.Message m = rows.getItem(i);
            out.add(m);
            if (m.id.equals(given)) out.clear();
        }
        return out;
    }

    private void chooseRoom() {
        if (rooms == null || rooms.isEmpty()) return;
        String[] t = new String[rooms.size()];
        for (int i = 0; i < t.length; i++) t[i] = rooms.get(i).title;
        new AlertDialog.Builder(this).setTitle("Which room?").setItems(t, (d, i) -> {
            turn++;
            room = rooms.get(i);
            work.kept.edit().putString("room", room.id).apply();
            shown = "";
            rows.clear();
            state.setTag(null);
            state.setText("Looking …");
            state.setTextColor(getColor(R.color.quiet));
            state.setVisibility(View.VISIBLE);
            roomButton.setText(room.title);
            readers.setText(readers(work, room));
            count();
            look(true);
        }).show();
    }

    /** The other things to do with one message. */
    private void more(int at) {
        Rooms.Message m = rows.getItem(at);
        if (m == null || m.shut) return;
        List<Rooms.Message> on = new ArrayList<>();
        for (int i = at; i < rows.getCount(); i++) on.add(rows.getItem(i));
        List<String> names = new ArrayList<>();
        List<Runnable> does = new ArrayList<>();
        names.add("Copy");
        does.add(() -> ui.copy(m.text));
        if (on.size() > 1) {
            names.add("Give from here to the newest to …");
            does.add(() -> give(on, true));
        }
        for (Rooms.File f : m.files) if (f.text) {
            names.add("Read " + f.name);
            does.add(() -> open(f));
        }
        new AlertDialog.Builder(this).setTitle(Words.writer(m)).setItems(names.toArray(new String[0]), (d, i) -> does.get(i).run()).show();
    }

    private void open(Rooms.File f) {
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
                    TextView t = old instanceof TextView ? (TextView) old : ui.text("", 15, R.color.words);
                    t.setText(getItem(i));
                    return t;
                }
            });
            new AlertDialog.Builder(this).setTitle(f.name).setView(l).setPositiveButton("Close", null).setNegativeButton("Copy all", (d, w) -> ui.copy(s)).show();
        });
    }

    // ---- giving on ----

    /** Opens the phone's own share sheet; the person chooses the app there, and sends it in that app. `upTo`: these are all until the newest. */
    private void give(List<Rooms.Message> all, boolean upTo) {
        if (all.isEmpty() || room == null) return;
        Rooms.Room from = room;
        Work.go(() -> {
            Map<String, String> files = new HashMap<>();
            long left = Words.GIVE;
            for (int i = all.size() - 1; i >= 0; i--) {
                if (all.get(i).shut) continue;
                for (Rooms.File f : all.get(i).files) if (f.text && f.size < left) {
                    files.put(f.id, work.rooms.file(from.id, f.id));
                    left -= f.size;
                }
            }
            return Words.give(from.title, work.rooms.where(), work.rooms.me(), all, files);
        }, (text, e) -> {
            if (isDestroyed() || !front) return;
            if (e != null) {
                note(e.getMessage());
                return;
            }
            Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), sheet;
            if (upTo) {
                // Android adds which app was chosen, so this one can't be sealed; it goes to a class of our own only.
                Intent given = new Intent(this, GivenReceiver.class).putExtra("room", from.id).putExtra("message", all.get(all.size() - 1).id);
                sheet = Intent.createChooser(send, "Give to", PendingIntent.getBroadcast(this, 1, given, PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0)).getIntentSender());
            } else sheet = Intent.createChooser(send, "Give to");
            sheet.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, new ComponentName[] {new ComponentName(this, PostActivity.class)});
            startActivity(sheet);
        });
    }

    @Override
    public void onWindowFocusChanged(boolean has) {
        super.onWindowFocusChanged(has);
        if (has && list != null) count(); // back from the share sheet
    }

    // ---- the menu ----

    private void menu(View at) {
        boolean tell = work.kept.getBoolean("tell", false);
        String[] t = {"Look again now", tell ? "Stop telling me about new messages" : "Tell me about new messages", "Disconnect from " + work.rooms.where()};
        new AlertDialog.Builder(this).setTitle(work.rooms.me() + " on " + work.rooms.where()).setItems(t, (d, i) -> {
            if (i == 0) look(true);
            else if (i == 1) tell(!tell);
            else new AlertDialog.Builder(this).setTitle("Disconnect?").setMessage("Relay forgets its key. The messages stay in the room.").setNegativeButton("Cancel", null).setPositiveButton("Disconnect", (x, y) -> disconnect()).show();
        }).show();
    }

    private void tell(boolean on) {
        if (on && Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, 1);
            return;
        }
        work.kept.edit().putBoolean("tell", on).apply();
        if (on && rooms != null) LookJob.begin(work, rooms);
        LookJob.set(this, on);
        note(on ? "Relay looks about every 15 minutes while it is closed, less often when the phone saves power. After the phone was off, open Relay once." : "Relay looks only while it is open.");
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] given) {
        if (given.length > 0 && given[0] == PackageManager.PERMISSION_GRANTED) tell(true);
        else note("Android doesn't let Relay show notifications. You can allow it in the phone's settings, under Apps, Relay.");
    }

    private void note(String s) {
        Toast.makeText(this, s, Toast.LENGTH_LONG).show();
    }
}
