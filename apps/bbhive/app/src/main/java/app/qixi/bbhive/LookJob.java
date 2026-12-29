package app.qixi.bbhive;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import java.util.List;

/**
 * Looks for new messages every 15 minutes at most, which is as often as Android lets an app that isn't open, and later when the phone
 * saves power. It reads no message: only when somebody last wrote. The notification has no words of anybody's, as others may see it.
 */
public final class LookJob extends JobService {
    private static final int ID = 1;
    static final String CHANNEL = "new";

    static void set(Context c, boolean on) {
        JobScheduler s = c.getSystemService(JobScheduler.class);
        if (!on) s.cancel(ID);
        else if (s.getPendingJob(ID) == null) s.schedule(new JobInfo.Builder(ID, new ComponentName(c, LookJob.class)).setPeriodic(15 * 60_000).build());
    }

    @Override
    public boolean onStartJob(JobParameters p) {
        Work w = Work.of(this);
        if (Work.inFront || !w.connected() || !w.kept.getBoolean("tell", false) || w.kept.getBoolean("ended", false)) return false;
        Work.go(() -> {
            try {
                return w.rooms.list();
            } finally {
                w.rooms.rest();
            }
        }, (rooms, wrong) -> {
            if (rooms != null && !Work.inFront) tell(w, rooms);
            if (wrong != null && wrong.over) {
                w.kept.edit().putBoolean("ended", true).apply(); // said once; connecting again takes it away
                if (!Work.inFront) say("bbhive isn't connected any more", "Open it to connect again.");
            }
            jobFinished(p, false); // no answer: the next time comes by itself
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters p) {
        return false;
    }

    private void tell(Work w, List<Rooms.RoomSummary> rooms) {
        boolean general = false;
        int others = 0;
        SharedPreferences.Editor e = w.kept.edit();
        for (Rooms.RoomSummary r : rooms) {
            // Told once: what was said here isn't said again a quarter of an hour later.
            String had = w.kept.getString("told " + r.id, ""), saw = w.kept.getString("saw " + r.id, "");
            if (r.last.compareTo(had) <= 0 || r.last.compareTo(saw) <= 0) continue;
            e.putString("told " + r.id, r.last);
            if (r.general()) general = true;
            else others++;
        }
        e.apply();
        if (!general && others == 0) return;
        String s = (general ? "In General" : "") + (general && others > 0 ? " and " : "") + (others > 0 ? (general ? "in " : "In ") + (others == 1 ? "a thread" : others + " threads") : "");
        say("New messages", s);
    }

    private void say(String title, String words) {
        NotificationManager m = getSystemService(NotificationManager.class);
        m.createNotificationChannel(new NotificationChannel(CHANNEL, "New messages", NotificationManager.IMPORTANCE_DEFAULT));
        m.notify(1, new Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.note).setColor(getColor(R.color.icon_ground)).setContentTitle(title).setContentText(words).setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)).build());
    }

    /** What is there now is nothing new. */
    static void begin(Work w, List<Rooms.RoomSummary> rooms) {
        SharedPreferences.Editor e = w.kept.edit();
        for (Rooms.RoomSummary r : rooms) e.putString("told " + r.id, r.last);
        e.apply();
    }
}
