package app.qixi.mobile.trial;

import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import app.qixi.mobile.MainActivity;
import app.qixi.mobile.R;

/** The Qixi window of the normal app, with the bar over it. Its page gets nothing of the chat's: no object, no token, no key. */
public final class QixiActivity extends MainActivity {
    private LinearLayout all;

    @Override
    protected void onCreate(Bundle state) {
        // The question about an icon on the home screen is the normal app's.
        getSharedPreferences("qixi", MODE_PRIVATE).edit().putBoolean("icon", true).apply();
        super.onCreate(state);
        ViewGroup content = findViewById(android.R.id.content);
        View qixi = content.getChildAt(0);
        content.removeView(qixi);
        all = new LinearLayout(this);
        all.setOrientation(LinearLayout.VERTICAL);
        all.setBackgroundColor(getColor(R.color.ground));
        all.addView(Bar.bar(this, false));
        all.addView(qixi, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(all);
        Bar.room(this, all);
    }

    @Override
    public void onConfigurationChanged(android.content.res.Configuration now) {
        super.onConfigurationChanged(now);
        all.setBackgroundColor(getColor(R.color.ground));
        all.removeViewAt(0);
        all.addView(Bar.bar(this, false), 0);
    }

    /** The trial's icon is the chat's to add. */
    @Override
    protected void addIcon() {}

    /** Which server the window shows (MainActivity.server). */
    static String server(android.content.Context c) {
        return c.getSharedPreferences("qixi", MODE_PRIVATE).getString("server", "https://app.qixi.app");
    }
}
