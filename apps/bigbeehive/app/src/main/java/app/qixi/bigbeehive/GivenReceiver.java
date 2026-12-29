package app.qixi.bigbeehive;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Android says that an app was chosen in the share sheet: only then the messages count as given on. */
public final class GivenReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String room = i.getStringExtra("room"), message = i.getStringExtra("message");
        if (room != null && message != null) Work.of(c).kept.edit().putString("given " + room, message).apply();
    }
}
