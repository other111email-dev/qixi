package app.qixi.mobile;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Parcelable;
import android.os.SystemClock;
import java.util.ArrayList;
import java.util.List;

/**
 * What another app handed over in Android's Share list (Q0260), until the page of the chosen server takes it: addresses that
 * Android lets this app read, or one link. In memory only and for half an hour; nothing is read or copied here.
 */
final class Shared {
    /** What a page's file input accepts that wants these files and no picker. */
    static final String TYPE = "application/x-qixi-shared";
    /** Choices (Q0260). */
    static final int MOST = 10;
    private static final long KEPT_MS = 30 * 60_000;

    final List<Uri> files = new ArrayList<>();
    /** More were handed over than are kept. */
    final boolean more;
    final String link;
    private final String kind;
    private final long since = SystemClock.elapsedRealtime();
    /** Not shown to a page yet. `placing`: its address is loading. */
    boolean waiting = true, placing;

    private Shared(List<Uri> all, String type, String link) {
        more = all.size() > MOST;
        files.addAll(more ? all.subList(0, MOST) : all);
        this.link = link;
        kind = type == null ? "file" : type.startsWith("image/") ? "image" : type.equals("application/pdf") ? "pdf" : "file";
    }

    static boolean is(Intent intent) {
        return Intent.ACTION_SEND.equals(intent.getAction()) || Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction());
    }

    /** Null: neither a file that Android lets us read nor a link. */
    static Shared of(Intent intent) {
        List<Uri> all = new ArrayList<>();
        String link = null;
        try {
            streams(intent, all);
            ClipData clip = intent.getClipData();
            if (all.isEmpty() && clip != null) for (int i = 0; i < clip.getItemCount(); i++) add(all, clip.getItemAt(i).getUri());
            CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (all.isEmpty() && text != null) link = Address.link(text.toString());
        } catch (RuntimeException e) {
            return null; // Any app can send anything, also what can't be unpacked.
        }
        return all.isEmpty() && link == null ? null : new Shared(all, intent.getType(), link);
    }

    @SuppressWarnings("deprecation") // the new ones begin with Android 13, and had a fault there
    private static void streams(Intent intent, List<Uri> all) {
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            Parcelable one = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (one instanceof Uri) add(all, (Uri) one);
            return;
        }
        ArrayList<Parcelable> many = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
        if (many != null) for (Parcelable p : many) if (p instanceof Uri) add(all, (Uri) p);
    }

    /** Never a path, which could name a file of this app's own. The app has no addresses of its own to give (no provider). */
    private static void add(List<Uri> all, Uri one) {
        if (one != null && "content".equals(one.getScheme()) && !all.contains(one)) all.add(one);
    }

    boolean over() {
        return SystemClock.elapsedRealtime() - since > KEPT_MS;
    }

    /** The address at the server that asks the person where to put it. No name of a file in it. */
    String address(String kb) {
        return kb + (link != null ? "/?share-url=" + Uri.encode(link) : "/?share=app&n=" + files.size() + "&kind=" + kind);
    }
}
