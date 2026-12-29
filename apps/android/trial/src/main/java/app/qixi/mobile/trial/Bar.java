package app.qixi.mobile.trial;

import android.app.Activity;
import android.content.Intent;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.LinearLayout;
import app.qixi.mobile.R;

/** What both windows have: the bar with Chat and Qixi, and room for the phone's own bars and keyboard. */
final class Bar {
    private Bar() {}

    static int dp(Activity a, int n) {
        return Math.round(n * a.getResources().getDisplayMetrics().density);
    }

    static Button button(Activity a, String words, boolean main, View.OnClickListener press) {
        Button b = new Button(a);
        b.setText(words);
        b.setAllCaps(false);
        b.setTextSize(15);
        GradientDrawable round = new GradientDrawable();
        round.setCornerRadius(dp(a, 20));
        if (main) round.setColor(a.getColor(R.color.accent));
        else round.setStroke(dp(a, 1), a.getColor(R.color.accent));
        b.setBackground(round);
        b.setTextColor(main ? 0xffffffff : a.getColor(R.color.words));
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setPadding(dp(a, 16), 0, dp(a, 16), 0);
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(a, 44));
        at.setMargins(dp(a, 4), dp(a, 4), dp(a, 4), dp(a, 4));
        b.setLayoutParams(at);
        b.setOnClickListener(press);
        return b;
    }

    static LinearLayout bar(Activity a, boolean chat) {
        LinearLayout l = new LinearLayout(a);
        l.setPadding(dp(a, 4), 0, dp(a, 4), 0);
        l.addView(button(a, "Chat", chat, (v) -> show(a, ChatActivity.class)));
        l.addView(button(a, "Qixi", !chat, (v) -> show(a, QixiActivity.class)));
        return l;
    }

    /** The other window comes to the front as it was. */
    private static void show(Activity a, Class<? extends Activity> which) {
        if (a.getClass() == which) return;
        a.startActivity(new Intent(a, which).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_NO_ANIMATION));
    }

    /** Between the status bar, the camera's notch and the keyboard. */
    static void room(Activity a, View all) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return;
        a.getWindow().setDecorFitsSystemWindows(false);
        all.setOnApplyWindowInsetsListener((v, i) -> {
            android.graphics.Insets in = i.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(in.left, in.top, in.right, in.bottom);
            return WindowInsets.CONSUMED;
        });
    }
}
