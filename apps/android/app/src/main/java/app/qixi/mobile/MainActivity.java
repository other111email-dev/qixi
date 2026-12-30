package app.qixi.mobile;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Insets;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * The Qixi app (Q0180, step 2): one window onto one Qixi server's page, and Android's own web view in it.
 *
 * What holds here:
 *  - The page gets nothing that a page in a browser doesn't get: no object of ours in its JavaScript, no files, no
 *    content of other apps. Camera and microphone only for the chosen server, after the app asked for that server and
 *    Android for the app (Android's answer holds for every server, so the app's own question goes with each change).
 *  - Only the chosen server's pages are shown. Everything else opens in the phone's browser.
 *  - One server at a time: going to another one removes what the web view keeps of the last (sign-in, storage, cache). Not
 *    its worker and what that keeps, the program's own files: Android's web view has no way to remove those. They stay that
 *    server's, and no other one can read them.
 *    The last server isn't told: it lists the phone until that ends by itself or the person signs out there.
 *  - https only, and a certificate that is wrong is never let through.
 *  - Google refuses its sign-in inside apps. The server sends the page to /sign-in/app then; that address opens in the
 *    phone's browser, and a code comes back that is good only together with a cookie of this web view. It says which
 *    server it is of, and no other one gets it.
 *  - What another app shares (Q0260) goes to the chosen server's page only, once somebody is signed in there, and only
 *    through a file input as if it had been picked. Notifications: Notices.java.
 */
public final class MainActivity extends Activity {
    static final String HOME = "https://app.qixi.app";
    /** After the browser's name: what this app can do (Q0180: 2, the icon; Q0260: 3, shared files and notifications). */
    static final String SHELL = " QixiApp/3";
    /** Said by the pages that tell that the server is away (apps/qixi away.ts; APP_AWAY in packages/core get-app.ts). */
    private static final String AWAY_TITLE = "Qixi can't be reached";
    /** The cookie of somebody signed in (the same place). */
    private static final Pattern SIGNED_IN = Pattern.compile("(^|; )__Host-qixi_device(_[0-9]+)?=.");
    /** The cookie of a sign-in under way (cookieName in packages/server access/gate.ts). */
    private static final Pattern AWAITED = Pattern.compile("(^|; )__Host-qixi_app(_[0-9]+)?=.");
    /** A choice: without an answer after this, "can't be reached" instead of a spinner. The page behind has given up then. */
    private static final long PATIENCE_MS = 20_000;
    /** A choice. */
    private static final long QUIET_MS = 5_000;
    /** On the button whose words are white on the accent colour. */
    private static final Object MAIN = new Object();
    private static final int FILES = 1, PHOTO = 2, FOR_PAGE = 3, FOR_PHOTO = 4, FOR_NOTICES = 5;

    private SharedPreferences kept;
    private FrameLayout root;
    private WebView web;
    private LinearLayout cover;
    private final Handler later = new Handler(Looper.getMainLooper());
    private final Runnable gaveUp = () -> {
        web.stopLoading();
        sayAway();
    };

    private final Runnable offer = this::offerIcon;

    /** The page that is wanted, to try again. */
    private String wanted;
    /** The load failed: whatever the web view shows, it isn't Qixi. `byPage`: Qixi's own page said it, which looks again by itself. */
    private boolean failed, byPage;
    /** Something of Qixi was seen since the start, so Cancel has something to go back to. */
    private boolean shown;
    private boolean asksServer;
    /** A page for somebody signed in is shown. The cookie alone doesn't say it: only the server can end a sign-in. */
    private boolean within;
    /** The address that was answered with "sign in first". */
    private String refused;
    private Shared shared;
    /** Asked for from under the app's icon: once the app is in front, as Android wants it. */
    private boolean wantsIcon;
    /** The page's address whose certificate was wrong: its load then fails with no reason said. */
    private String unsafe;

    private ValueCallback<Uri[]> files;
    private Uri photo;
    private PermissionRequest asks;
    private AlertDialog question, iconBox, leaves, noticesBox;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        kept = getSharedPreferences("qixi", MODE_PRIVATE);
        root = new FrameLayout(this);
        setContentView(root);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // Between the status bar, the camera's notch and the keyboard: the page itself then has nothing to keep clear of.
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v, all) -> {
                Insets i = all.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        newWeb();
        cover = new LinearLayout(this);
        cover.setOrientation(LinearLayout.VERTICAL);
        cover.setGravity(Gravity.CENTER);
        cover.setClickable(true); // nothing goes through to the page behind
        int side = dp(24);
        cover.setPadding(side, side, side, side);
        root.addView(cover, fill());
        paint();
        // Opened again from the list of recent apps: what it was opened with then is over.
        boolean old = state != null || (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        if (old || !opened(getIntent())) go(server() + "/");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        // A link, a code or another server goes first: the question about the icon makes room, without an answer.
        if (opened(intent) && iconBox != null) iconBox.dismiss();
    }

    @Override
    public void onConfigurationChanged(Configuration now) {
        super.onConfigurationChanged(now);
        paint();
    }

    /** Light or dark, also when the phone changes it while Qixi is open (the page does so by itself). */
    private void paint() {
        int ground = getColor(R.color.ground), words = getColor(R.color.words);
        root.setBackgroundColor(ground);
        cover.setBackgroundColor(ground);
        if (web != null) web.setBackgroundColor(ground);
        for (int i = 0; i < cover.getChildCount(); i++) {
            View v = cover.getChildAt(i);
            if (v instanceof TextView && v.getTag() != MAIN) ((TextView) v).setTextColor(words);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            int dark = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            WindowInsetsController bars = getWindow().getInsetsController();
            if (bars != null) bars.setSystemBarsAppearance(getResources().getBoolean(R.bool.day) ? dark : 0, dark);
        }
    }

    /** What the app was opened with. True: it is dealt with, and something is on its way to the screen. */
    private boolean opened(Intent intent) {
        if ("app.qixi.mobile.SERVER".equals(intent.getAction())) {
            askServer();
            return true;
        }
        if ("app.qixi.mobile.ICON".equals(intent.getAction())) {
            wantsIcon = true;
            return false; // and Qixi as ever
        }
        if (Shared.is(intent)) return share(intent);
        if (Notices.TAPPED.equals(intent.getAction())) {
            String to = Notices.tapped(this, intent);
            if (to != null) go(to);
            return to != null;
        }
        Uri at = intent.getData();
        if (!Intent.ACTION_VIEW.equals(intent.getAction()) || at == null) return false;
        if ("app.qixi.mobile".equals(at.getScheme())) {
            // Back from the phone's browser. Only while the server's cookie for it is there: from the start in the app until it
            // worked, ten minutes at most. Any page can send a made-up code here; that one fails and ends nothing.
            if (!awaited()) return false;
            String way = at.toString(), pass = Address.pass(way, server());
            if (pass != null) {
                go(server() + "/sign-in/app-back?code=" + pass);
                return true;
            }
            // Of another server, or of one from before its codes said whose they are. Without a code it only brings the app to the front.
            if (way.startsWith(Address.BACK + "?of=")) tell(R.string.not_ours_title, getString(R.string.not_ours_why, name(server())));
            else if (way.startsWith(Address.BACK + "?code=")) tell(R.string.google_title, getString(R.string.google_why));
            return false;
        }
        String link = at.toString(), invitation = Address.invitation(link), to = Address.origin(link);
        if (invitation == null) return false;
        if (to.equals(server())) {
            go(to + invitation);
            return true;
        }
        boolean first = !shown;
        new AlertDialog.Builder(this)
            .setTitle(R.string.other_title)
            .setMessage(getString(R.string.other_why, name(to), name(server())))
            .setPositiveButton(R.string.change_server, (d, w) -> change(to, to + invitation))
            .setNegativeButton(R.string.cancel, (d, w) -> { if (first) go(server() + "/"); })
            .setOnCancelListener((d) -> { if (first) go(server() + "/"); })
            .show();
        return true;
    }

    private void tell(int title, String why) {
        new AlertDialog.Builder(this).setTitle(title).setMessage(why).setPositiveButton(android.R.string.ok, null).show();
    }

    /** Whether this app sent somebody to sign in in the phone's browser who isn't back yet. */
    private boolean awaited() {
        return has(AWAITED);
    }

    private boolean has(Pattern cookie) {
        String all = CookieManager.getInstance().getCookie(server() + "/");
        return all != null && cookie.matcher(all).find();
    }

    // ---- what another app shares ----

    /** True: its page is on the way. Else it waits until somebody is signed in. */
    private boolean share(Intent intent) {
        shared = Shared.of(intent);
        if (shared == null) {
            toast(R.string.share_none);
            return false;
        }
        if (shared.more) toast(R.string.share_many);
        if (has(SIGNED_IN) && (within || !shown)) {
            place();
            return true;
        }
        toast(R.string.share_waits);
        return false;
    }

    /** Opens the page that asks where to put it. */
    private void place() {
        if (shared == null || shared.over()) {
            shared = null;
            return;
        }
        String open = web == null ? null : web.getUrl();
        go(server() + shared.address(open != null && ours(open) ? Address.kb(open) : ""));
        shared.placing = true;
    }

    /** A page of Qixi is on the screen: what waits goes to it, or waits on if it is the sign-in page. */
    private void placed() {
        if (shared == null) return;
        boolean asked = shared.placing;
        shared.placing = false;
        if (!within) shared.waiting = true;
        else if (asked) {
            shared.waiting = false;
            if (shared.link != null) shared = null;
        } else if (shared.waiting) later.post(this::place);
    }

    /** For the one input that asks for it (Shared.TYPE): once, and never the phone's own files. */
    private Uri[] takeShared(boolean many) {
        Shared s = shared;
        shared = null;
        if (s == null || s.over() || s.files.isEmpty()) return null;
        return (many ? s.files : s.files.subList(0, 1)).toArray(new Uri[0]);
    }

    // ---- notifications ----

    /**
     * The page's switch was turned on. One question, whichever it is: Android's where it wasn't answered, else the app's own,
     * as Android's yes holds for every server. So it needs no touch just before, and a slow server is no trouble.
     */
    private void askNotices() {
        if (!has(SIGNED_IN) || (noticesBox != null && noticesBox.isShowing())) return;
        if (Notices.on(this)) {
            Notices.lookSoon(this);
            if (!Notices.shown(this)) toast(R.string.no_notices);
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !may(Manifest.permission.POST_NOTIFICATIONS)) {
            requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, FOR_NOTICES);
            return;
        }
        noticesBox = new AlertDialog.Builder(this)
            .setTitle(getString(R.string.notices_title, name(server())))
            .setMessage(R.string.notices_why)
            .setPositiveButton(R.string.allow, (d, w) -> noticesOn())
            .setNegativeButton(R.string.not_now, (d, w) -> Notices.refused(this))
            .setOnCancelListener((d) -> Notices.refused(this))
            .show();
    }

    /** Also when the phone shows none: the server then hears it and says so in Settings. */
    private void noticesOn() {
        Notices.turnOn(this);
        if (!Notices.shown(this)) toast(R.string.no_notices);
    }

    // ---- the server ----

    private String server() {
        String s = Address.origin(kept.getString("server", HOME));
        return s == null ? HOME : s;
    }

    private static String name(String origin) {
        return origin.substring("https://".length());
    }

    /** To another server: first everything of the last one goes. */
    private void change(String to, String url) {
        if (to.equals(server())) {
            go(url);
            return;
        }
        // The page first, so that it can't write anything any more.
        refuse();
        dropWeb();
        shown = within = false;
        shared = null;
        if (noticesBox != null) noticesBox.dismiss();
        Notices.turnOff(this);
        say(true, getString(R.string.opening), name(to));
        kept.edit().putString("server", to).remove(Manifest.permission.CAMERA).remove(Manifest.permission.RECORD_AUDIO).commit();
        WebStorage.getInstance().deleteAllData();
        CookieManager.getInstance().removeAllCookies((any) -> {
            CookieManager.getInstance().flush();
            newWeb();
            web.clearCache(true);
            go(url);
        });
    }

    // ---- the page ----

    @SuppressLint("SetJavaScriptEnabled") // Qixi is a program in a page
    private void newWeb() {
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.ground));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        // Else the web view drops window.open without a word once a touch is five seconds old. No window opens: it all comes to shouldOverrideUrlLoading.
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setUseWideViewPort(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + SHELL);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Wishes());
        web.setDownloadListener((url, agent, disposition, type, length) -> toast(R.string.no_save));
        root.addView(web, 0, fill());
    }

    private void dropWeb() {
        later.removeCallbacks(gaveUp);
        if (web == null) return;
        root.removeView(web);
        web.destroy();
        web = null;
    }

    /** Opens a page of the chosen server. */
    private void go(String url) {
        wanted = url;
        failed = byPage = false;
        unsafe = null;
        if (shared != null) shared.placing = false;
        if (web == null) return; // on the way to another server
        say(true, getString(R.string.opening), name(server()));
        later.removeCallbacks(gaveUp);
        later.postDelayed(gaveUp, PATIENCE_MS);
        // An address that differs from the open one only after # loads nothing: the page would have to notice, and not each does.
        String open = web.getUrl();
        int mark = url.indexOf('#');
        if (mark >= 0 && open != null && open.split("#", 2)[0].equals(url.substring(0, mark))) {
            String first = url.substring(0, mark);
            url = first + (first.indexOf('?') < 0 ? "?" : "&") + "again=" + System.nanoTime() + url.substring(mark);
        }
        web.loadUrl(url);
    }

    /** An address without what comes after #, which no server hears of. */
    private static String page(String url) {
        return url == null ? "" : url.split("#", 2)[0];
    }

    private boolean ours(String url) {
        return server().equals(Address.origin(url));
    }

    private final class Pages extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame()) return false;
            Uri uri = request.getUrl();
            String url = uri.toString(), scheme = String.valueOf(uri.getScheme());
            if (ours(url)) {
                if (!Address.path(url).equals("/sign-in/app")) {
                    wanted = url;
                    return false;
                }
                // Also without a touch: the page goes on by itself once the server admin let somebody in.
                outside(uri, true);
                return true;
            }
            if (url.equals("app.qixi.mobile://server")) askServer();
            else if (url.startsWith("https://accounts.google.com/o/oauth2/") || url.startsWith("https://github.com/login/oauth/authorize")) {
                // A server from before it knew this app: what comes back would end in the phone's browser.
                tell(R.string.google_title, getString(R.string.google_why));
            } else if (url.equals("app.qixi.mobile://icon")) {
                if (request.hasGesture()) addIcon(); // from QixiApp/2 on
            } else if (url.equals("app.qixi.mobile://notices")) {
                askNotices(); // from QixiApp/3 on
            } else if (scheme.equals("https") || scheme.equals("http") || scheme.equals("mailto") || scheme.equals("tel")) {
                // Nobody touched the page just now, or the server took longer than a touch counts (five seconds): the person says.
                if (request.hasGesture()) outside(uri, false);
                else askOutside(uri);
            }
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap icon) {
            if (ours(url)) wanted = url;
            else if (!url.startsWith("about:") && !failed) {
                // Not by any way known: a page of somebody else's never stays in this window.
                view.stopLoading();
                go(server() + "/");
            }
        }

        @Override
        public void onPageCommitVisible(WebView view, String url) {
            if (failed || !ours(url)) return;
            later.removeCallbacks(gaveUp);
            within = has(SIGNED_IN) && !Address.path(url).startsWith("/sign-in") && !page(url).equals(refused);
            refused = null;
            // The sign-in page: signed out perhaps, which only the server knows. If so, it says it and the notifications end.
            if (!within && Notices.on(MainActivity.this)) Notices.lookSoon(MainActivity.this);
            placed();
            shown = true;
            unsafe = null;
            if (!asksServer) cover.setVisibility(View.GONE);
            // At once and not only when the app goes out of sight: the web view itself writes cookies every half a minute, and
            // an app that ended before that had lost the sign-in, with an invitation that works once.
            CookieManager.getInstance().flush();
            quiet();
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame() && !failed) sayAway();
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse answer) {
            int status = answer.getStatusCode();
            if (request.isForMainFrame() && status == 401) refused = page(request.getUrl().toString());
            if (!request.isForMainFrame() || status < 502 || status > 504) return;
            // Qixi's own words ("Qixi is starting") come with its mark; without it a proxy says that Qixi isn't there.
            Map<String, String> head = answer.getResponseHeaders();
            if (head != null) for (String k : head.keySet()) if ("x-qixi-server".equalsIgnoreCase(k)) return;
            sayAway();
        }

        @Override
        @SuppressLint("WebViewClientOnReceivedSslError") // it is always refused
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handler.cancel();
            if (!ours(error.getUrl())) return;
            unsafe = Address.origin(error.getUrl());
            // Over an open page only if a page was to load, not for a picture in it. Android says no more after this: without
            // a word here the old page would stay as if it had loaded again.
            if (cover.getVisibility() == View.VISIBLE || page(error.getUrl()).equals(page(wanted)) || page(error.getUrl()).equals(page(view.getUrl()))) sayAway();
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            // Android ended the page, mostly for want of memory. Without this it would end the app.
            dropWeb();
            newWeb();
            go(wanted);
            return true;
        }
    }

    // ---- what the page may ask for ----

    private final class Wishes extends WebChromeClient {
        @Override
        public void onReceivedTitle(WebView view, String title) {
            if (!ours(view.getUrl())) return;
            if (AWAY_TITLE.equals(title)) {
                sayAway();
                byPage = true;
            } else if (byPage) {
                failed = byPage = false;
                shown = true;
                if (!asksServer) cover.setVisibility(View.GONE);
            }
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> chosen, FileChooserParams how) {
            if (!ours(view.getUrl())) return false;
            boolean many = how.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
            if (how.getAcceptTypes().length == 1 && Shared.TYPE.equals(how.getAcceptTypes()[0])) {
                chosen.onReceiveValue(takeShared(many));
                return true;
            }
            took(null);
            files = chosen;
            List<String> types = new ArrayList<>();
            boolean known = true;
            for (String a : how.getAcceptTypes()) for (String t : a.split(",")) {
                if (t.trim().isEmpty()) continue;
                types.add(t.trim());
                // An ending (".kicad_sch") says nothing to Android: then every file can be chosen, and Qixi looks at it.
                known &= t.contains("/");
            }
            if (how.isCaptureEnabled() && known && !types.isEmpty() && types.get(0).startsWith("image/")) {
                if (may(Manifest.permission.CAMERA)) takePhoto();
                else requestPermissions(new String[] {Manifest.permission.CAMERA}, FOR_PHOTO);
                return true;
            }
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE);
            pick.setType(known && types.size() == 1 ? types.get(0) : "*/*");
            if (known && types.size() > 1) pick.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
            pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, many);
            start(pick, FILES);
            return true;
        }

        @Override
        public void onPermissionRequest(PermissionRequest request) {
            if (!ours(request.getOrigin().toString()) || asks != null) {
                request.deny();
                return;
            }
            boolean camera = false, sound = false, news = false;
            for (String r : request.getResources()) {
                String p = permissionFor(r);
                camera |= Manifest.permission.CAMERA.equals(p);
                sound |= Manifest.permission.RECORD_AUDIO.equals(p);
                news |= p != null && !kept.getBoolean(p, false);
            }
            asks = request;
            if (!news) {
                askAndroid();
                return;
            }
            // Android asks once for the app, whichever server it shows: so the app itself asks for each server.
            boolean both = camera && sound, eye = camera;
            question = new AlertDialog.Builder(MainActivity.this)
                .setTitle(getString(both ? R.string.may_both : eye ? R.string.may_camera : R.string.may_sound, name(server())))
                .setMessage(R.string.may_why)
                .setPositiveButton(R.string.allow, (d, w) -> {
                    if (asks == null) return;
                    SharedPreferences.Editor e = kept.edit();
                    for (String r : asks.getResources()) if (permissionFor(r) != null) e.putBoolean(permissionFor(r), true);
                    e.apply();
                    askAndroid();
                })
                // Not kept: the page's next try asks again, as there is no other place to change one's mind.
                .setNegativeButton(R.string.not_now, (d, w) -> refuse())
                .setOnCancelListener((d) -> refuse())
                .show();
        }

        @Override
        public void onPermissionRequestCanceled(PermissionRequest request) {
            if (request != asks) return;
            asks = null;
            if (question != null) question.dismiss();
        }

        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            callback.invoke(origin, false, false);
        }
    }

    private static String permissionFor(String resource) {
        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) return Manifest.permission.CAMERA;
        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) return Manifest.permission.RECORD_AUDIO;
        return null;
    }

    private void refuse() {
        PermissionRequest r = asks;
        asks = null;
        if (r != null) r.deny();
    }

    /** The server may, as the person said: now Android's own question, where it wasn't answered yet. */
    private void askAndroid() {
        List<String> need = new ArrayList<>();
        for (String r : asks.getResources()) {
            String p = permissionFor(r);
            if (p != null && !may(p)) need.add(p);
        }
        if (!need.isEmpty()) {
            requestPermissions(need.toArray(new String[0]), FOR_PAGE);
            return;
        }
        PermissionRequest r = asks;
        asks = null;
        answer(r);
    }

    private boolean may(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    /** Camera and microphone as far as the person allowed this server and Android the app; nothing else to anybody. */
    private void answer(PermissionRequest request) {
        List<String> yes = new ArrayList<>();
        if (ours(request.getOrigin().toString())) {
            for (String r : request.getResources()) {
                String p = permissionFor(r);
                if (p != null && may(p) && kept.getBoolean(p, false)) yes.add(r);
            }
        }
        if (yes.isEmpty()) request.deny();
        else request.grant(yes.toArray(new String[0]));
    }

    @Override
    public void onRequestPermissionsResult(int which, String[] permissions, int[] results) {
        if (which == FOR_NOTICES) {
            // Nothing in it: Android's question was cut short, and is no answer.
            if (permissions.length > 0) noticesOn();
            return;
        }
        boolean no = false;
        for (String p : permissions) no |= !may(p);
        if (no) toast(R.string.no_camera);
        if (which == FOR_PAGE && asks != null) {
            PermissionRequest r = asks;
            asks = null;
            answer(r);
        }
        if (which == FOR_PHOTO) {
            // Not `no`: Android calls this with nothing in it when its question was cut short.
            if (may(Manifest.permission.CAMERA)) takePhoto();
            else took(null);
        }
    }

    private void takePhoto() {
        ContentValues v = new ContentValues();
        v.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
        photo = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
        toast(R.string.photo_stays);
        start(new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, photo).addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION), PHOTO);
    }

    private void start(Intent intent, int which) {
        try {
            startActivityForResult(intent, which);
        } catch (ActivityNotFoundException e) {
            toast(R.string.no_app);
            onActivityResult(which, RESULT_CANCELED, null);
        }
    }

    @Override
    protected void onActivityResult(int which, int result, Intent data) {
        super.onActivityResult(which, result, data);
        boolean ok = result == RESULT_OK;
        if (which == PHOTO) {
            Uri taken = photo;
            photo = null;
            if (!ok && taken != null) getContentResolver().delete(taken, null, null);
            took(ok && taken != null ? new Uri[] {taken} : null);
        } else if (which == FILES) {
            List<Uri> all = new ArrayList<>();
            ClipData many = ok && data != null ? data.getClipData() : null;
            if (many != null) for (int i = 0; i < many.getItemCount(); i++) add(all, many.getItemAt(i).getUri());
            else if (ok && data != null) add(all, data.getData());
            took(all.isEmpty() ? null : all.toArray(new Uri[0]));
        }
    }

    /** Only what another app hands over, never a path: that could name a file of this app's own. */
    private static void add(List<Uri> all, Uri one) {
        if (one != null && "content".equals(one.getScheme())) all.add(one);
    }

    private void took(Uri[] chosen) {
        ValueCallback<Uri[]> to = files;
        files = null;
        if (to != null) to.onReceiveValue(chosen);
    }

    /** In the phone's browser; `over`: as a sheet over the app (a Custom Tab), which closes by itself on the way back. */
    private void outside(Uri uri, boolean over) {
        Intent i = new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE);
        if (over) {
            // What androidx.browser's CustomTabsIntent sends: a session, here none. A browser without Custom Tabs opens a tab.
            Bundle none = new Bundle();
            none.putBinder("android.support.customtabs.extra.SESSION", null);
            i.putExtras(none);
        }
        try {
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            toast(R.string.no_app);
        }
    }

    /** One question at a time, whatever the page does. */
    private void askOutside(Uri uri) {
        if (leaves != null && leaves.isShowing()) return;
        String to = uri.getHost() == null ? uri.toString() : uri.getHost();
        leaves = new AlertDialog.Builder(this)
            .setTitle(getString(R.string.leave_title, to.length() > 80 ? to.substring(0, 80) + "…" : to))
            .setMessage(R.string.leave_why)
            .setPositiveButton(R.string.open, (d, w) -> outside(uri, false))
            .setNegativeButton(R.string.cancel, null)
            .show();
    }

    // ---- what lies over the page: opening, away, which server ----

    private void sayAway() {
        failed = true;
        if (server().equals(unsafe)) {
            trouble(R.string.unsafe, getString(R.string.unsafe_why, name(server())));
            return;
        }
        trouble(R.string.away, getString(R.string.away_why, name(server())));
    }

    private void trouble(int title, String why) {
        later.removeCallbacks(gaveUp);
        if (asksServer) return;
        say(false, getString(title), why);
        cover.addView(button(R.string.again, true, (v) -> go(wanted)));
        cover.addView(button(R.string.change_server, false, (v) -> askServer()));
    }

    private void askServer() {
        if (web == null) return;
        say(false, getString(R.string.server_title), getString(R.string.server_why, name(server())));
        asksServer = true;
        EditText to = new EditText(this);
        to.setSingleLine(true);
        to.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        to.setImeOptions(EditorInfo.IME_ACTION_GO);
        to.setHint(HOME);
        to.setContentDescription(getString(R.string.server_title));
        to.setText(server());
        to.setSelectAllOnFocus(true);
        cover.addView(to, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        Runnable open = () -> {
            String url = Address.typed(to.getText().toString()), origin = Address.origin(url), invitation = Address.invitation(url);
            if (origin == null) {
                to.setError(getString(R.string.server_bad));
                return;
            }
            closeKeyboard(to);
            asksServer = false;
            change(origin, origin + (invitation == null ? "/" : invitation));
        };
        to.setOnEditorActionListener((v, action, key) -> {
            open.run();
            return true;
        });
        cover.addView(button(R.string.open, true, (v) -> open.run()));
        cover.addView(button(R.string.cancel, false, (v) -> closeServer(to)));
    }

    private void closeServer(View typed) {
        closeKeyboard(typed);
        asksServer = false;
        if (shown && !failed) cover.setVisibility(View.GONE);
        else go(wanted == null ? server() + "/" : wanted);
    }

    private void closeKeyboard(View typed) {
        getSystemService(InputMethodManager.class).hideSoftInputFromWindow(typed.getWindowToken(), 0);
    }

    /** `busy`: something is on its way. */
    private void say(boolean busy, String title, String why) {
        asksServer = false;
        cover.removeAllViews();
        cover.setVisibility(View.VISIBLE);
        if (busy) cover.addView(new ProgressBar(this));
        TextView t = text(title, 19), w = text(why, 15);
        t.setAccessibilityHeading(true);
        cover.addView(t);
        cover.addView(w);
    }

    private TextView text(String words, int size) {
        TextView t = new TextView(this);
        t.setText(words);
        t.setTextSize(size);
        t.setTextColor(getColor(R.color.words));
        t.setGravity(Gravity.CENTER);
        t.setPadding(0, dp(8), 0, dp(8));
        t.setMaxWidth(dp(420));
        return t;
    }

    private Button button(int words, boolean main, View.OnClickListener press) {
        Button b = new Button(this);
        b.setText(words);
        b.setAllCaps(false);
        b.setTextSize(15);
        GradientDrawable round = new GradientDrawable();
        round.setCornerRadius(dp(24));
        if (main) round.setColor(getColor(R.color.accent));
        else round.setStroke(dp(1), getColor(R.color.accent));
        b.setBackground(round);
        if (main) b.setTag(MAIN);
        b.setTextColor(main ? 0xffffffff : getColor(R.color.words));
        b.setPadding(dp(24), 0, dp(24), 0);
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48));
        at.topMargin = dp(12);
        b.setLayoutParams(at);
        b.setOnClickListener(press);
        return b;
    }

    // ---- the phone's own things ----

    /**
     * Many home screens don't show a newly installed app. So once somebody is signed in the app offers its icon there, once:
     * any answer is kept, and one that is there already is answer enough (an icon that was dragged there can't be seen).
     */
    private void offerIcon() {
        // Nothing else is going on: no other question or app over it (then the window has no focus), no signing in, no typing.
        if (web == null || failed || cover.getVisibility() == View.VISIBLE || !hasWindowFocus() || kept.getBoolean("icon", false)) return;
        String path = ours(web.getUrl()) ? Address.path(web.getUrl()) : "/sign-in";
        if (path.startsWith("/sign-in") || !has(SIGNED_IN) || awaited()) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && root.getRootWindowInsets().isVisible(WindowInsets.Type.ime())) {
            quiet();
            return;
        }
        if (!HomeIcon.missing(this)) return;
        iconBox = new AlertDialog.Builder(this)
            .setTitle(R.string.icon_title)
            .setMessage(R.string.icon_why)
            .setPositiveButton(R.string.icon_yes, (d, w) -> addIcon())
            .setNegativeButton(R.string.icon_no, (d, w) -> iconAnswered())
            .setOnCancelListener((d) -> iconAnswered())
            .show();
    }

    /** Asked for by the person, also after a no. */
    private void addIcon() {
        iconAnswered();
        if (iconBox != null) iconBox.dismiss();
        if (!HomeIcon.add(this, R.string.app)) toast(R.string.icon_by_hand);
    }

    @Override
    protected void onResume() {
        super.onResume();
        stopService(new Intent(this, NoticeWait.class));
        Notices.inSight(this);
        if (!wantsIcon) return;
        wantsIcon = false;
        later.post(this::addIcon);
    }

    private void iconAnswered() {
        kept.edit().putBoolean("icon", true).commit();
    }

    /** The question comes once nothing was touched or loaded for a moment. */
    private void quiet() {
        later.removeCallbacks(offer);
        if (!kept.getBoolean("icon", false)) later.postDelayed(offer, QUIET_MS);
    }

    @Override
    public void onUserInteraction() {
        super.onUserInteraction();
        quiet();
    }

    @Override
    public void onWindowFocusChanged(boolean has) {
        super.onWindowFocusChanged(has);
        if (has) quiet();
    }

    /** First out of what lies over the page, then back in the page, then out of the app, which stays as it is. */
    private void back() {
        if (asksServer && shown && !failed) closeServer(cover);
        else if (web != null && cover.getVisibility() != View.VISIBLE && web.canGoBack()) web.goBack();
        else moveTaskToBack(true);
    }

    @Override
    @SuppressLint("GestureBackNavigation") // Android 13 and later: the callback in onCreate
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        back();
    }

    @Override
    protected void onPause() {
        super.onPause();
        // Not the web view's onPause or pauseTimers: it tells the page itself when it goes out of sight and comes back
        // (visibilitychange), and the page then looks after its connection.
        // The sign-in is on the disk before Android may end the app.
        CookieManager.getInstance().flush();
        Notices.outOfSight(this);
    }

    @Override
    protected void onDestroy() {
        later.removeCallbacksAndMessages(null);
        dropWeb();
        super.onDestroy();
    }

    private void toast(int words) {
        Toast.makeText(this, words, Toast.LENGTH_LONG).show();
    }

    private int dp(int n) {
        return Math.round(n * getResources().getDisplayMetrics().density);
    }

    private static FrameLayout.LayoutParams fill() {
        return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    }
}
