package app.qixi.mobile.trial;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.IBinder;

/** Keeps the app going while the browser is in front for the sign-in, and while an answer is on its way. */
public final class Stay extends Service {
    static void on(Context c, boolean needed) {
        Intent i = new Intent(c, Stay.class);
        try {
            if (needed) c.startService(i); // the app is in sight now: somebody has just tapped something
            else c.stopService(i);
        } catch (IllegalStateException e) {
            // Out of sight: then without it, for as long as Android lets the app.
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int id) {
        getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel("work", "While Qixi works", NotificationManager.IMPORTANCE_LOW));
        PendingIntent open = PendingIntent.getActivity(this, 0, getPackageManager().getLaunchIntentForPackage(getPackageName()), PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this, "work").setSmallIcon(android.R.drawable.stat_notify_sync).setContentTitle("Qixi ChatGPT trial").setContentText("Signing in, or working on an answer").setContentIntent(open).build();
        try {
            startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } catch (RuntimeException e) {
            stopSelf(); // not allowed now
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTimeout(int id, int type) {
        stopSelf(); // Android's six hours a day are over
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
