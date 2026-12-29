package app.qixi.bbhive;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Android says which app was chosen in the share sheet: only then the messages count as given on, and an answer may come from there. */
public final class GivenReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String room = i.getStringExtra("room"), message = i.getStringExtra("message");
        android.content.ComponentName to = to(i);
        String name = to == null ? null : Words.app(to.getPackageName());
        Work.of(c).kept.edit().putString("gave", name).apply();
        if (room != null && message != null) Work.of(c).kept.edit().putString("given " + room, message).apply();
    }

    @SuppressWarnings("deprecation")
    private static android.content.ComponentName to(Intent i) {
        return android.os.Build.VERSION.SDK_INT >= 33 ? i.getParcelableExtra(Intent.EXTRA_CHOSEN_COMPONENT, android.content.ComponentName.class) : (android.content.ComponentName) i.getParcelableExtra(Intent.EXTRA_CHOSEN_COMPONENT);
    }
}
