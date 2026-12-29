package app.qixi.bigbeehive;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** The few pieces that the screens are made of. All text is plain text: nothing in it is a link or runs. */
final class Ui {
    private final Activity a;

    Ui(Activity a) {
        this.a = a;
    }

    int dp(float n) {
        return Math.round(n * a.getResources().getDisplayMetrics().density);
    }

    /** From top to bottom, inside what the phone's own bars and the keyboard leave. */
    LinearLayout page() {
        LinearLayout l = column();
        l.setBackgroundColor(a.getColor(R.color.bg));
        l.setFitsSystemWindows(false);
        l.setOnApplyWindowInsetsListener((v, in) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
            return in.consumeSystemWindowInsets();
        });
        return l;
    }

    LinearLayout column() {
        LinearLayout l = new LinearLayout(a);
        l.setOrientation(LinearLayout.VERTICAL);
        return l;
    }

    LinearLayout row() {
        LinearLayout l = new LinearLayout(a);
        l.setGravity(Gravity.CENTER_VERTICAL);
        return l;
    }

    TextView text(CharSequence s, float size, int colour) {
        TextView t = new TextView(a);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, size);
        t.setTextColor(a.getColor(colour));
        t.setLineSpacing(0, 1.12f);
        return t;
    }

    TextView title(CharSequence s) {
        TextView t = text(s, 20, R.color.fg);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    Button button(CharSequence s, boolean main, View.OnClickListener tap) {
        Button b = new Button(a, null, 0);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        b.setGravity(Gravity.CENTER);
        b.setMinHeight(dp(48));
        b.setMinimumHeight(dp(48));
        b.setMinWidth(dp(48));
        b.setPadding(dp(14), dp(6), dp(14), dp(6));
        b.setClickable(true);
        b.setFocusable(true);
        mark(b, main);
        b.setOnClickListener(tap);
        return b;
    }

    /** Filled: what one most likely wants, or what is chosen. As Qixi's round buttons. */
    void mark(Button b, boolean on) {
        GradientDrawable d = on ? new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, new int[] {a.getColor(R.color.on_a), a.getColor(R.color.on_b), a.getColor(R.color.on_c)}) : round(R.color.bg, 24, true);
        d.setCornerRadius(dp(24));
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x33888888), d, null));
        b.setTextColor(new ColorStateList(new int[][] {{-android.R.attr.state_enabled}, {}}, new int[] {a.getColor(on ? R.color.on_ink : R.color.muted), a.getColor(on ? R.color.on_ink : R.color.fg)}));
        b.setSelected(on);
    }

    GradientDrawable round(int colour, float corner, boolean border) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(a.getColor(colour));
        d.setCornerRadius(dp(corner));
        if (border) d.setStroke(dp(1), a.getColor(R.color.border));
        return d;
    }

    /** A small one, inside a message. */
    Button small(CharSequence s, View.OnClickListener tap) {
        Button b = button(s, false, tap);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        b.setMinHeight(dp(40));
        b.setMinimumHeight(dp(40));
        b.setPadding(dp(14), dp(2), dp(14), dp(2));
        b.setFocusable(false); // else the row itself can't be tapped
        return b;
    }

    /** The bar on top, in the colours of a Qixi window that is in front. */
    LinearLayout bar() {
        LinearLayout l = row();
        l.setBackground(new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, new int[] {a.getColor(R.color.title_a), a.getColor(R.color.title_b), a.getColor(R.color.title_c)}));
        l.setPadding(dp(12), dp(6), dp(12), dp(6));
        return l;
    }

    static LinearLayout.LayoutParams wide(float weight) {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, weight > 0 ? 0 : ViewGroup.LayoutParams.WRAP_CONTENT, weight);
    }

    static LinearLayout.LayoutParams share(float weight) {
        return new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, weight);
    }

    LinearLayout.LayoutParams gap(LinearLayout.LayoutParams p, int left, int top, int right, int bottom) {
        p.setMargins(dp(left), dp(top), dp(right), dp(bottom));
        return p;
    }

    /** What is in the clipboard, asked for only when the person taps Paste. */
    String clipboard() {
        ClipData c = ((ClipboardManager) a.getSystemService(Context.CLIPBOARD_SERVICE)).getPrimaryClip();
        CharSequence s = c == null || c.getItemCount() == 0 ? null : c.getItemAt(0).getText();
        return s == null ? "" : s.toString();
    }

    void copy(String s) {
        ((ClipboardManager) a.getSystemService(Context.CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("BigBeehive", s));
    }
}
