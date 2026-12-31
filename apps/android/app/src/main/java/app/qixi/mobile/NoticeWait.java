package app.qixi.mobile;

import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

/** While an answer runs and the app is out of sight: asks the server until nothing runs any more (Q0260). */
public final class NoticeWait extends Service {
    /** Choices: that many tries without an answer, the first pause (doubled each time), and the longest the server may ask for. */
    private static final int TRIES = 5, PAUSE_S = 30, LONGEST_S = 600;

    /** The button in Android's line: no more asking until the person leaves the app the next time (Q0410). */
    static final String STOP = "app.qixi.mobile.STOP_WAITING";

    private final Notices.Line line = new Notices.Line();
    private Thread asks;
    private volatile boolean over;

    @Override
    public int onStartCommand(Intent intent, int flags, int id) {
        if (intent != null && STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (asks != null) return START_NOT_STICKY;
        try {
            startForeground(Notices.WAITING_ID, Notices.waiting(this), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } catch (IllegalStateException | SecurityException e) {
            // Out of sight already, or Android's six hours for today are used up: the regular look finds what there is.
            stopSelf();
            return START_NOT_STICKY;
        }
        asks = new Thread(this::ask);
        asks.start();
        return START_NOT_STICKY;
    }

    private void ask() {
        int failed = 0;
        while (!over && failed < TRIES) {
            Notices.Said said = Notices.look(this, true, line);
            if (said == Notices.Said.OFF || said == Notices.Said.NOTHING_RUNS) break;
            long pause = 1; // also between answers that come at once: never a storm of questions
            if (said == Notices.Said.RUNNING) failed = 0;
            else {
                pause = line.retryAfter > 0 ? Math.min(line.retryAfter, LONGEST_S) : (long) PAUSE_S << failed;
                line.retryAfter = 0;
                failed++;
            }
            if (over || failed == TRIES) break;
            try {
                Thread.sleep(pause * 1000);
            } catch (InterruptedException e) {
                break;
            }
        }
        new Handler(Looper.getMainLooper()).post(this::stopSelf);
    }

    /** Android 15: six hours in a day are the most. */
    @Override
    public void onTimeout(int id, int type) {
        stopSelf();
    }

    @Override
    public void onDestroy() {
        over = true;
        line.cut();
        if (asks != null) asks.interrupt();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
