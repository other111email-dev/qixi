package app.qixi.mobile;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** The regular look for notices, about every quarter of an hour and when Android wants it (Q0260). */
public final class NoticeJob extends JobService {
    private Notices.Line line;

    @Override
    public boolean onStartJob(JobParameters job) {
        // Not while the phone shows nothing: the app looks again when it is opened.
        if (!Notices.on(this) || !Notices.shown(this)) return false;
        Notices.Line l = line = new Notices.Line();
        new Thread(() -> {
            Notices.look(this, false, l);
            jobFinished(job, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters job) {
        if (line != null) line.cut();
        return false; // the next one comes by itself
    }
}
