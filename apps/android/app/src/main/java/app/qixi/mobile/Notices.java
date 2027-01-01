package app.qixi.mobile;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.webkit.CookieManager;
import android.webkit.WebSettings;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.locks.ReentrantLock;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Notifications without anybody's push service (Q0260): the app asks the chosen server, with the web view's own sign-in and
 * nothing else, and shows what it says. On for one server, after the person said yes to that one; off with the sign-in.
 */
final class Notices {
    /** In the intent of a notification that was tapped. */
    static final String TAPPED = "app.qixi.mobile.NOTICE";
    private static final String TAG = "notice", WAITING = "waiting";
    /** Kept with the server's name: on, the last number heard, and whether the server was told that the phone shows them. */
    private static final String ON = "notices", AFTER = "notices.after", TOLD = "notices.told", KEY = "notices.key";
    private static final int JOB = 1, MOST = 20, LONGEST = 1 << 18;
    static final int WAITING_ID = 1;
    /** One question at a time, so nothing is shown twice. */
    private static final ReentrantLock ASKING = new ReentrantLock();

    enum Said { RUNNING, NOTHING_RUNS, OFF, LATER }

    /** The open question, so that it can be broken off. */
    static final class Line {
        private HttpURLConnection open;
        private boolean cut;
        /** The server's wish, in seconds; 0: none. */
        int retryAfter;

        private synchronized void is(HttpURLConnection c) throws IOException {
            if (cut) throw new IOException("over");
            open = c;
        }

        void cut() {
            HttpURLConnection c;
            synchronized (this) {
                cut = true;
                c = open;
            }
            // Closing a connection is something with the network, which Android refuses on the window's own thread.
            if (c != null) new Thread(c::disconnect).start();
        }
    }

    private Notices() {}

    private static SharedPreferences kept(Context c) {
        return c.getSharedPreferences("qixi", Context.MODE_PRIVATE);
    }

    static boolean on(Context c) {
        return kept(c).getBoolean(ON, false);
    }

    /** Whether the phone shows them. */
    static boolean shown(Context c) {
        return c.getSystemService(NotificationManager.class).areNotificationsEnabled()
            && (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED);
    }

    static synchronized void turnOn(Context c) {
        kept(c).edit().putBoolean(ON, true).commit();
        channels(c);
        plan(c);
        lookSoon(c);
    }

    /** Signed out, another server, or the server says so: nothing asks any more, and nothing of it stays on the lock screen. */
    static synchronized void turnOff(Context c) {
        kept(c).edit().remove(ON).remove(AFTER).remove(TOLD).remove(KEY).commit();
        c.getSystemService(JobScheduler.class).cancel(JOB);
        c.stopService(new Intent(c, NoticeWait.class));
        c.getSystemService(NotificationManager.class).cancelAll();
    }

    /** The regular look: the shortest that Android allows, and it decides when. */
    static void plan(Context c) {
        JobScheduler jobs = c.getSystemService(JobScheduler.class);
        if (!on(c) || jobs.getPendingJob(JOB) != null) return;
        jobs.schedule(new JobInfo.Builder(JOB, new ComponentName(c, NoticeJob.class))
            .setPeriodic(15 * 60_000)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPersisted(true)
            .build());
    }

    /** The app is in sight: the server hears if the phone shows them now or no longer. */
    static void inSight(Context c) {
        if (!on(c)) return;
        plan(c);
        if (kept(c).getBoolean(TOLD, false) != shown(c)) lookSoon(c);
    }

    static void lookSoon(Context context) {
        Context c = context.getApplicationContext();
        new Thread(() -> look(c, false, new Line())).start();
    }

    /** Asks the server once. `hold`: it answers when there is something, after 55 s at the latest. */
    static Said look(Context c, boolean hold, Line line) {
        return look(c, hold, line, false);
    }

    /** Not now, said the person: the server, which the page has told otherwise, hears once that nothing is shown here. */
    static void refused(Context context) {
        Context c = context.getApplicationContext();
        new Thread(() -> look(c, false, new Line(), true)).start();
    }

    private static Said look(Context c, boolean hold, Line line, boolean refused) {
        ASKING.lock();
        try {
            String server = server(c);
            if (!on(c) && !refused) return Said.OFF;
            String cookie = CookieManager.getInstance().getCookie(server + "/");
            boolean shown = !refused && shown(c);
            if (cookie == null) {
                over(c, server);
                return Said.OFF;
            }
            HttpURLConnection to = (HttpURLConnection) new URL(server + "/api/notices?after=" + kept(c).getLong(AFTER, 0) + "&hold=" + (hold ? 1 : 0) + "&shown=" + (shown ? 1 : 0)).openConnection();
            try {
                to.setInstanceFollowRedirects(false);
                to.setUseCaches(false);
                to.setConnectTimeout(15_000);
                to.setReadTimeout(hold ? 75_000 : 20_000);
                to.setRequestProperty("Accept", "application/json");
                to.setRequestProperty("Cookie", cookie);
                to.setRequestProperty("User-Agent", WebSettings.getDefaultUserAgent(c) + MainActivity.SHELL);
                line.is(to);
                int status = to.getResponseCode();
                if (status == 401 || status == 403 || status == 404) {
                    over(c, server);
                    return Said.OFF;
                }
                if (status != 200) {
                    line.retryAfter = Address.seconds(to.getHeaderField("Retry-After"));
                    return Said.LATER;
                }
                return took(c, server, shown, new JSONObject(all(to.getInputStream())));
            } finally {
                to.disconnect();
            }
        } catch (IOException | JSONException | RuntimeException e) {
            return Said.LATER; // no network, or an answer that isn't Qixi's
        } finally {
            ASKING.unlock();
        }
    }

    private static String server(Context c) {
        String s = Address.origin(kept(c).getString("server", MainActivity.HOME));
        return s == null ? MainActivity.HOME : s;
    }

    private static String all(InputStream in) throws IOException {
        ByteArrayOutputStream to = new ByteArrayOutputStream();
        byte[] some = new byte[8192];
        for (int n; (n = in.read(some)) > 0; ) {
            to.write(some, 0, n);
            if (to.size() > LONGEST) throw new IOException("too long");
        }
        return new String(to.toByteArray(), StandardCharsets.UTF_8);
    }

    /** Unless the person went to another server, or turned it off, while this one was answering. */
    private static synchronized void over(Context c, String server) {
        if (on(c) && server.equals(server(c))) turnOff(c);
    }

    private static synchronized Said took(Context c, String server, boolean shown, JSONObject said) throws JSONException {
        if (!on(c) || !server.equals(server(c))) return Said.OFF;
        if (!said.getBoolean("on")) {
            turnOff(c);
            return Said.OFF;
        }
        // As the server says, also when it is lower than before.
        kept(c).edit().putLong(AFTER, said.optLong("next", 0)).putBoolean(TOLD, shown).commit();
        JSONArray all = said.optJSONArray("notices");
        if (shown && all != null) for (int i = 0; i < Math.min(all.length(), MOST); i++) {
            JSONObject n = all.optJSONObject(i);
            if (n != null) show(c, server, n);
        }
        return said.optBoolean("running", false) ? Said.RUNNING : Said.NOTHING_RUNS;
    }

    private static void show(Context c, String server, JSONObject n) {
        String title = cut(n.optString("title"), 200), body = cut(n.optString("body"), 400), kind = n.optString("kind");
        if (title.isEmpty()) return;
        channels(c);
        int id = Long.hashCode(n.optLong("id"));
        Intent open = new Intent(TAPPED).setClass(c, MainActivity.class).putExtra("key", key(c)).putExtra("server", server).putExtra("open", n.optString("open"));
        Notification.Builder b = new Notification.Builder(c, kind.equals("asks") || kind.equals("called") ? kind : "answer")
            .setSmallIcon(R.drawable.notice)
            .setColor(c.getColor(R.color.accent))
            .setContentTitle(title)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            // The server keeps the words small enough for a lock screen (Q0260).
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(PendingIntent.getActivity(c, id, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        if (!body.isEmpty()) b.setContentText(body).setStyle(new Notification.BigTextStyle().bigText(body));
        c.getSystemService(NotificationManager.class).notify(TAG, id, b.build());
    }

    private static String cut(String s, int most) {
        return s.length() > most ? s.substring(0, most - 1) + "…" : s;
    }

    /** What proves that a tap comes from a notification of this app: the window can be opened by any other app too. */
    private static String key(Context c) {
        String k = kept(c).getString(KEY, null);
        if (k == null) kept(c).edit().putString(KEY, k = UUID.randomUUID().toString()).commit();
        return k;
    }

    /** The address that a tapped notification opens; null if it isn't one of ours, or of another server than now. */
    static String tapped(Context c, Intent intent) {
        String key = kept(c).getString(KEY, null), server = server(c);
        try {
            if (key == null || !key.equals(intent.getStringExtra("key")) || !server.equals(intent.getStringExtra("server"))) return null;
            return Address.within(server, intent.getStringExtra("open"));
        } catch (RuntimeException e) {
            return null; // Any app can send anything.
        }
    }

    /** One for each kind, so that a person can silence one in the phone's settings. */
    private static void channels(Context c) {
        NotificationManager all = c.getSystemService(NotificationManager.class);
        all.createNotificationChannel(new NotificationChannel("answer", c.getString(R.string.channel_answer), NotificationManager.IMPORTANCE_DEFAULT));
        all.createNotificationChannel(new NotificationChannel("asks", c.getString(R.string.channel_asks), NotificationManager.IMPORTANCE_HIGH));
        all.createNotificationChannel(new NotificationChannel("called", c.getString(R.string.channel_called), NotificationManager.IMPORTANCE_HIGH));
        all.createNotificationChannel(new NotificationChannel(WAITING, c.getString(R.string.channel_waiting), NotificationManager.IMPORTANCE_LOW));
    }

    /** Android's line for as long as the app asks while it is out of sight. */
    static Notification waiting(Context c) {
        channels(c);
        return new Notification.Builder(c, WAITING)
            .setSmallIcon(R.drawable.notice)
            .setColor(c.getColor(R.color.accent))
            .setContentTitle(c.getString(R.string.waiting))
            .setContentIntent(PendingIntent.getActivity(c, 0, new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setClass(c, MainActivity.class), PendingIntent.FLAG_IMMUTABLE))
            .addAction(new Notification.Action.Builder(null, c.getString(R.string.waiting_stop),
                PendingIntent.getService(c, 0, new Intent(NoticeWait.STOP).setClass(c, NoticeWait.class), PendingIntent.FLAG_IMMUTABLE)).build())
            .build();
    }

    /** The app goes out of sight: from now on it asks, until the server says that nothing runs. */
    static void outOfSight(Context c) {
        if (!on(c) || !shown(c)) return;
        try {
            // Not startForegroundService: Android ends an app whose service is stopped again before it began, and somebody
            // who comes right back does that. While the window is still there an ordinary start is allowed.
            c.startService(new Intent(c, NoticeWait.class));
        } catch (IllegalStateException e) {
            // Not allowed just now: the regular look finds what there is.
        }
    }
}
