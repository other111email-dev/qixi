package app.qixi.bbhive;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** The one place that the app speaks to, what it remembers, and the thread where waiting is done. */
final class Work {
    interface Task<T> {
        T run() throws Said;
    }

    interface Done<T> {
        /** On the screen's thread; one of the two is null (both, if there is nothing to say). */
        void done(T result, Said wrong);
    }

    private static final ExecutorService LINE = Executors.newSingleThreadExecutor();
    private static final Handler SCREEN = new Handler(Looper.getMainLooper());
    private static Work only;
    final Store vault;
    final Rooms rooms;
    /** Choices and marks, no words of any message: who spoke last, the last room, up to where was read and given on. */
    final SharedPreferences kept;
    /** A window of the app is in front. */
    static volatile boolean inFront;

    private Work(Context c) {
        vault = new Vault(c);
        rooms = new QixiRooms(vault);
        kept = c.getSharedPreferences("kept", Context.MODE_PRIVATE);
    }

    static synchronized Work of(Context c) {
        if (only == null) only = new Work(c.getApplicationContext());
        return only;
    }

    boolean connected() {
        return QixiRooms.connected(vault);
    }

    static <T> void go(Task<T> task, Done<T> then) {
        LINE.execute(() -> {
            T result = null;
            Said wrong = null;
            try {
                result = task.run();
            } catch (Said e) {
                wrong = e;
            } catch (RuntimeException e) {
                wrong = new Said("Something went wrong in bbhive (" + e.getClass().getSimpleName() + "). Try again.");
            }
            T r = result;
            Said w = wrong;
            SCREEN.post(() -> then.done(r, w));
        });
    }

    /** On a thread of its own, for what waits for another app: that may take for ever, and the rooms don't wait for it. */
    static <T> void aside(Task<T> task, int most, Said late, Done<T> then) {
        java.util.concurrent.atomic.AtomicBoolean over = new java.util.concurrent.atomic.AtomicBoolean();
        Thread t = new Thread(() -> {
            T result = null;
            Said wrong = null;
            try {
                result = task.run();
            } catch (Said e) {
                wrong = e;
            } catch (RuntimeException e) {
                wrong = new Said("Something went wrong in bbhive (" + e.getClass().getSimpleName() + "). Try again.");
            }
            T r = result;
            Said w = wrong;
            SCREEN.post(() -> {
                if (over.compareAndSet(false, true)) then.done(r, w);
            });
        }, "aside");
        t.setDaemon(true);
        t.start();
        SCREEN.postDelayed(() -> {
            if (!over.compareAndSet(false, true)) return;
            t.interrupt();
            then.done(null, late);
        }, most);
    }

    /** Lets go of the line once nobody looks, unless somebody looks again meanwhile. */
    void rest() {
        SCREEN.postDelayed(() -> {
            if (!inFront) LINE.execute(rooms::rest);
        }, 3000);
    }

    void forget() throws Said {
        rooms.rest();
        vault.put("key", null, "host", null, "path", null, "me", null);
        kept.edit().clear().apply();
    }

    void saw(String room, String last) {
        if (!last.isEmpty() && last.compareTo(kept.getString("saw " + room, "")) > 0) kept.edit().putString("saw " + room, last).apply();
    }
}
