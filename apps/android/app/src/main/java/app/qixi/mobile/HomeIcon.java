package app.qixi.mobile;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.drawable.Icon;

/**
 * An icon on the home screen that opens the app. Android gives an app that came as a file none by itself; the home screen
 * asks the person before it takes one (ShortcutManager.requestPinShortcut, developer.android.com). Also the trial app's.
 */
public final class HomeIcon {
    private static final String ID = "home";

    private HomeIcon() {}

    /** The home screen takes icons from apps, and this one isn't there. One that was dragged there can't be seen. */
    public static boolean missing(Activity a) {
        ShortcutManager home = a.getSystemService(ShortcutManager.class);
        if (home == null || !home.isRequestPinShortcutSupported()) return false;
        for (ShortcutInfo s : home.getPinnedShortcuts()) if (s.getId().equals(ID)) return false;
        return true;
    }

    /** The phone's own question. False: this home screen doesn't take icons from apps. */
    public static boolean add(Activity a, int label) {
        ShortcutManager home = a.getSystemService(ShortcutManager.class);
        try {
            return home != null && home.isRequestPinShortcutSupported() && home.requestPinShortcut(new ShortcutInfo.Builder(a, ID)
                .setShortLabel(a.getString(label))
                .setIcon(Icon.createWithResource(a, R.mipmap.icon))
                .setIntent(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setClass(a, a.getClass()))
                .build(), null);
        } catch (IllegalStateException e) {
            return false; // not in front any more
        }
    }
}
