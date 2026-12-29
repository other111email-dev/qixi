package app.qixi.mobile.trial;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;
import app.qixi.mobile.HomeIcon;
import app.qixi.mobile.R;
import java.util.ArrayList;
import java.util.List;

/**
 * The chat, and the setup for it. Android's own fields and words, no web page: so there is no bridge between a page and the
 * agent, and nothing here could load one.
 */
@SuppressLint("SetTextI18n") // a trial, in one language
public final class ChatActivity extends Activity {
    private Work work;
    private LinearLayout setup, talk;
    private ScrollView setupRoom, talkRoom;
    private TextView openaiState, needs, qixiState;
    private Button signIn, cancel, signOut, again, connect, disconnect, send, stop, setupButton;
    private Spinner models;
    private EditText paste, write;
    private boolean setsUp;
    private android.app.AlertDialog iconBox;
    private final Work.Shown me = this::changed;
    private List<SignIn.Model> listed = new ArrayList<>();
    /** The views of `work.lines`. */
    private final List<TextView> views = new ArrayList<>();

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        work = Work.of(this);
        LinearLayout all = column();
        all.setBackgroundColor(getColor(R.color.ground));
        LinearLayout bar = Bar.bar(this, true);
        View gap = new View(this);
        bar.addView(gap, new LinearLayout.LayoutParams(0, 1, 1));
        bar.addView(Bar.button(this, "New chat", false, (v) -> work.fresh()));
        bar.addView(setupButton = Bar.button(this, "Setup", false, (v) -> {
            setsUp = !setsUp;
            changed();
        }));
        all.addView(bar);

        setup = column();
        int side = Bar.dp(this, 16);
        setup.setPadding(side, side / 2, side, side);
        setup.addView(heading("1. Your ChatGPT plan"));
        setup.addView(openaiState = text("", 16));
        setup.addView(needs = text("Needs ChatGPT Plus or Pro.", 16));
        setup.addView(row(
            signIn = Bar.button(this, "Continue with ChatGPT", true, (v) -> work.signIn(new Work.Browser() {
                @Override
                public void open(String url) {
                    browser(url);
                }

                @Override
                public void back() {
                    toFront();
                }
            })),
            cancel = Bar.button(this, "Cancel sign-in", false, (v) -> work.cancelSignIn()),
            signOut = Bar.button(this, "Sign out", false, (v) -> work.signOut()),
            again = Bar.button(this, "Look again", false, (v) -> work.listAgain())));
        models = new Spinner(this);
        models.setContentDescription("Model");
        models.setMinimumHeight(Bar.dp(this, 48));
        models.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override
            public void onItemSelected(AdapterView<?> p, View v, int at, long id) {
                if (at < listed.size()) work.use(listed.get(at).id);
            }

            @Override
            public void onNothingSelected(AdapterView<?> p) {}
        });
        setup.addView(models);
        setup.addView(heading("2. Your Qixi"));
        setup.addView(qixiState = text("", 16));
        paste = new EditText(this);
        paste.setHint("Paste the setup message here");
        paste.setTextSize(16);
        paste.setMaxLines(4);
        paste.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        paste.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        setup.addView(paste, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        setup.addView(row(
            connect = Bar.button(this, "Connect", true, (v) -> {
                String t = paste.getText().toString();
                paste.setText(""); // a code that works once has no place on the screen
                work.connect(t, QixiActivity.server(this));
            }),
            disconnect = Bar.button(this, "Disconnect", false, (v) -> work.disconnect())));
        setup.addView(text("What you write here, and what Qixi's tools answer, goes from this phone to OpenAI and counts towards your ChatGPT plan's limits. Your ChatGPT sign-in stays on this phone; Qixi's server never gets it.", 14));
        setup.addView(heading("3. This app"));
        setup.addView(row(Bar.button(this, "Put it on the home screen", false, (v) -> addIcon())));
        setupRoom = new ScrollView(this);
        setupRoom.addView(setup);
        all.addView(setupRoom, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        talk = column();
        talk.setPadding(side / 2, 0, side / 2, side / 2);
        talkRoom = new ScrollView(this);
        talkRoom.addView(talk);
        // The keyboard takes room away: who was at the end stays there.
        talkRoom.addOnLayoutChangeListener((v, l, t, r, b, wasL, wasT, wasR, wasB) -> {
            if (b - t < wasB - wasT && talkRoom.getScrollY() + (wasB - wasT) >= talk.getHeight() - Bar.dp(this, 24)) talkRoom.post(() -> talkRoom.scrollTo(0, talk.getHeight()));
        });
        all.addView(talkRoom, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        LinearLayout foot = new LinearLayout(this);
        foot.setGravity(Gravity.BOTTOM);
        foot.setBaselineAligned(false); // else the button's top is cut off
        foot.setPadding(side / 2, 0, side / 4, side / 4);
        write = new EditText(this);
        write.setHint("Write to ChatGPT");
        write.setTextSize(17);
        write.setMaxLines(6);
        write.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        foot.addView(write, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        foot.addView(send = Bar.button(this, "Send", true, (v) -> {
            String t = write.getText().toString().trim();
            if (t.isEmpty()) return;
            write.setText("");
            setsUp = false;
            work.ask(t, QixiActivity.server(this));
        }));
        foot.addView(stop = Bar.button(this, "Stop", true, (v) -> work.stop()));
        all.addView(foot);
        setContentView(all);
        Bar.room(this, all);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, () -> moveTaskToBack(true));
    }

    @Override
    @SuppressLint("GestureBackNavigation") // Android 13 and later: the callback in onCreate
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        moveTaskToBack(true);
    }

    @Override
    protected void onStart() {
        super.onStart();
        work.shown = me;
        changed();
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (work.shown == me) work.shown = null; // else a second window of this kind is there already
    }

    @Override
    protected void onDestroy() {
        if (iconBox != null) iconBox.dismiss(); // unanswered: it comes again
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean has) {
        super.onWindowFocusChanged(has);
        if (has) offerIcon();
    }

    // ---- the icon on the home screen ----

    private android.content.SharedPreferences asked() {
        return getSharedPreferences("asked", MODE_PRIVATE);
    }

    /** Once, after the first sign-in with ChatGPT; any answer is kept. */
    private void offerIcon() {
        if (!work.plan || work.waiting() || !hasWindowFocus() || iconBox != null && iconBox.isShowing() || asked().getBoolean("icon", false) || !HomeIcon.missing(this)) return;
        iconBox = new android.app.AlertDialog.Builder(this)
            .setTitle("Put it on the home screen?")
            .setMessage("An icon to open this app with. Later: under Setup.")
            .setPositiveButton(R.string.icon_yes, (d, w) -> addIcon())
            .setNegativeButton(R.string.icon_no, (d, w) -> iconAnswered())
            .setOnCancelListener((d) -> iconAnswered())
            .show();
    }

    private void iconAnswered() {
        asked().edit().putBoolean("icon", true).apply();
    }

    private void addIcon() {
        iconAnswered();
        if (!HomeIcon.add(this, R.string.trial_app)) android.widget.Toast.makeText(this, R.string.icon_by_hand, android.widget.Toast.LENGTH_LONG).show();
    }

    // ---- the browser ----

    /** The phone's own browser, as a sheet over the app (a Custom Tab); not an app that takes OpenAI's addresses for itself. */
    private void browser(String url) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE);
        Bundle none = new Bundle();
        none.putBinder("android.support.customtabs.extra.SESSION", null);
        i.putExtras(none);
        ResolveInfo own = getPackageManager().resolveActivity(new Intent(Intent.ACTION_VIEW, Uri.fromParts("https", "", null)).addCategory(Intent.CATEGORY_BROWSABLE), 0);
        if (own != null && own.activityInfo != null && !own.activityInfo.packageName.equals("android")) i.setPackage(own.activityInfo.packageName);
        try {
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            work.cancelSignIn();
            work.openaiSays = "There is no browser on this phone to sign in with.";
            changed();
        }
    }

    /** Over the browser's sheet, which closes with it. Where Android doesn't allow it, the page has a link. */
    private void toFront() {
        startActivity(new Intent(this, ChatActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
    }

    // ---- what is shown ----

    private void changed() {
        boolean ready = work.plan && work.connected, waits = work.waiting(), busy = work.answers || work.sets;
        boolean setting = !ready || setsUp;
        see(setupRoom, setting);
        see(talkRoom, !setting);
        see(setupButton, ready);
        setupButton.setText(setsUp ? "Close" : "Setup");
        String ai = waits ? "Sign in in the browser. This app waits for you." : work.plan ? "Signed in. Using your ChatGPT plan." : "Not signed in.";
        openaiState.setText(work.openaiSays == null ? ai : ai + "\n" + work.openaiSays);
        see(signIn, !waits && !work.plan);
        see(needs, !waits && !work.plan);
        see(cancel, waits);
        see(signOut, !waits && work.signedIn);
        see(again, !waits && work.plan && work.models.isEmpty());
        see(models, work.plan && !work.models.isEmpty());
        if (listed != work.models) {
            listed = work.models;
            List<String> names = new ArrayList<>();
            for (SignIn.Model m : listed) names.add("Model: " + m.name);
            ArrayAdapter<String> a = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, names);
            a.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
            models.setAdapter(a);
            for (int i = 0; i < listed.size(); i++) if (listed.get(i).id.equals(work.model)) models.setSelection(i);
        }
        String q = work.connected ? work.who : "Not connected. In Qixi, open the chat's list of AIs, My own coding agent, and tap Copy setup message. Paste it here within 15 minutes.";
        if (work.sets) q = "One moment…";
        qixiState.setText(work.qixiSays == null ? q : q + "\n" + work.qixiSays);
        see(paste, !work.connected);
        see(connect, !work.connected);
        see(disconnect, work.connected);
        for (Button b : new Button[] {signOut, connect, disconnect}) b.setEnabled(!busy);
        see(write, ready);
        see(send, ready && !work.answers);
        see(stop, work.answers);
        lines();
        offerIcon();
    }

    private void lines() {
        if (work.lines.size() < views.size()) {
            talk.removeAllViews();
            views.clear();
        }
        boolean more = false;
        for (int i = 0; i < work.lines.size(); i++) {
            Work.Line l = work.lines.get(i);
            if (i == views.size()) {
                TextView v = bubble(l.kind);
                views.add(v);
                talk.addView(v);
            }
            String t = l.text.toString();
            if (views.get(i).getText().toString().equals(t)) continue;
            views.get(i).setText(t);
            more = true;
        }
        if (more) talkRoom.post(() -> talkRoom.scrollTo(0, talk.getHeight()));
    }

    private TextView bubble(int kind) {
        TextView t = text("", kind == Work.NOTE ? 14 : 17);
        t.setTextIsSelectable(true);
        int in = Bar.dp(this, 10);
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        at.topMargin = Bar.dp(this, kind == Work.NOTE ? 2 : 10);
        if (kind == Work.PERSON) {
            GradientDrawable round = new GradientDrawable();
            round.setCornerRadius(Bar.dp(this, 14));
            round.setColor(getColor(R.color.accent));
            t.setBackground(round);
            t.setTextColor(0xffffffff);
            t.setPadding(in, in, in, in);
            at.gravity = Gravity.END;
            at.leftMargin = Bar.dp(this, 48);
        } else t.setPadding(in, 0, in, 0);
        if (kind == Work.NOTE) t.setAlpha(0.7f);
        if (kind == Work.PROBLEM) t.setTypeface(t.getTypeface(), android.graphics.Typeface.BOLD);
        t.setLayoutParams(at);
        return t;
    }

    private static void see(View v, boolean yes) {
        v.setVisibility(yes ? View.VISIBLE : View.GONE);
    }

    private LinearLayout column() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        return l;
    }

    private LinearLayout row(View... all) {
        LinearLayout l = new LinearLayout(this);
        for (View v : all) l.addView(v);
        return l;
    }

    private TextView heading(String words) {
        TextView t = text(words, 19);
        t.setAccessibilityHeading(true);
        t.setPadding(0, Bar.dp(this, 16), 0, 0);
        return t;
    }

    private TextView text(String words, int size) {
        TextView t = new TextView(this);
        t.setText(words);
        t.setTextSize(size);
        t.setTextColor(getColor(R.color.words));
        t.setPadding(0, Bar.dp(this, 6), 0, Bar.dp(this, 6));
        return t;
    }
}
