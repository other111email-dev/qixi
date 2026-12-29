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

/**
 * The Qixi app (Q0180, step 2): one window onto one Qixi server's page, and Android's own web view in it.
 *
 * What holds here:
 *  - The page gets nothing that a page in a browser doesn't get: no object of ours in its JavaScript, no files, no
 *    content of other apps. Camera, microphone and chosen files only for the chosen server, after Android asked.
 *  - Only the chosen server's pages are shown. Everything else opens in the phone's browser.
 *  - One server at a time: going to another one removes all that the web view keeps of the last (sign-in, storage, cache).
 *  - https only, and a certificate that is wrong is never let through.
 *  - Google refuses its sign-in inside apps. The server sends the page to /sign-in/app then; that address opens in the
 *    phone's browser, and a code comes back that is good only together with a cookie of this web view.
 */
public final class MainActivity extends Activity {
    static final String HOME = "https://app.qixi.app";
    /** Said by the pages that tell that the server is away (apps/qixi away.ts; APP_AWAY in packages/core get-app.ts). */
    private static final String AWAY_TITLE = "Qixi can't be reached";
    /** The server's part of signing in with Google may take ten minutes (FLOW_MS in access/services.ts). */
    private static final long ASKED_MS = 10 * 60_000;
    /** A choice: without an answer after this, "can't be reached" instead of a spinner. The page behind has given up then. */
    private static final long PATIENCE_MS = 20_000;
    /** On the button whose words are white on the accent colour. */
    private static final Object MAIN = new Object();
    private static final int FILES = 1, PHOTO = 2, FOR_PAGE = 3, FOR_PHOTO = 4;

    private SharedPreferences kept;
    private FrameLayout root;
    private WebView web;
    private LinearLayout cover;
    private final Handler later = new Handler(Looper.getMainLooper());
    private final Runnable gaveUp = () -> {
        web.stopLoading();
        sayAway();
    };

    /** The page that is wanted, to try again. */
    private String wanted;
    /** The load failed: whatever the web view shows, it isn't Qixi. `byPage`: Qixi's own page said it, which looks again by itself. */
    private boolean failed, byPage;
    /** Something of Qixi was seen since the start, so Cancel has something to go back to. */
    private boolean shown;
    private boolean asksServer;

    private ValueCallback<Uri[]> files;
    private Uri photo;
    private PermissionRequest asks;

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
        opened(intent);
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
        Uri at = intent.getData();
        if (!Intent.ACTION_VIEW.equals(intent.getAction()) || at == null) return false;
        if ("app.qixi.mobile".equals(at.getScheme())) {
            // Back from the phone's browser. Only if this app sent somebody there, and only into the chosen server's own page.
            long asked = kept.getLong("asked", 0), now = System.currentTimeMillis();
            String code = at.isHierarchical() ? at.getQueryParameter("code") : null;
            if (code == null || !code.matches("[A-Za-z0-9_-]{1,4096}") || now < asked || now - asked > ASKED_MS) return false;
            kept.edit().remove("asked").apply();
            go(server() + "/sign-in/app-back?code=" + code);
            return true;
        }
        String link = at.toString(), code = Address.invitation(link), to = Address.origin(link);
        if (code == null) return false;
        if (to.equals(server())) {
            go(to + "/sign-in#" + code);
            return true;
        }
        boolean first = !shown;
        new AlertDialog.Builder(this)
            .setTitle(R.string.other_title)
            .setMessage(getString(R.string.other_why, name(to), name(server())))
            .setPositiveButton(R.string.change_server, (d, w) -> change(to, to + "/sign-in#" + code))
            .setNegativeButton(R.string.cancel, (d, w) -> { if (first) go(server() + "/"); })
            .setOnCancelListener((d) -> { if (first) go(server() + "/"); })
            .show();
        return true;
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
        dropWeb();
        shown = false;
        say(true, getString(R.string.opening), name(to));
        kept.edit().putString("server", to).remove("asked").commit();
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
        s.setUseWideViewPort(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " QixiApp/1");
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
        if (web == null) return; // on the way to another server
        say(true, getString(R.string.opening), name(server()));
        later.removeCallbacks(gaveUp);
        later.postDelayed(gaveUp, PATIENCE_MS);
        web.loadUrl(url);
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
                if (!Address.path(url).equals("/sign-in/app")) return false;
                kept.edit().putLong("asked", System.currentTimeMillis()).apply();
                outside(uri, true);
                return true;
            }
            if (url.equals("app.qixi.mobile://server")) askServer();
            else if (url.startsWith("https://accounts.google.com/o/oauth2/") || url.startsWith("https://github.com/login/oauth/authorize")) {
                // A server from before it knew this app: what comes back would end in the phone's browser.
                new AlertDialog.Builder(MainActivity.this).setTitle(R.string.google_title).setMessage(R.string.google_why).setPositiveButton(android.R.string.ok, null).show();
            } else if (scheme.equals("https") || scheme.equals("http") || scheme.equals("mailto") || scheme.equals("tel")) outside(uri, false);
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
            shown = true;
            if (!asksServer) cover.setVisibility(View.GONE);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame() && !failed) sayAway();
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse answer) {
            int status = answer.getStatusCode();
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
            if (!ours(error.getUrl()) || shown) return;
            failed = true;
            trouble(R.string.unsafe, getString(R.string.unsafe_why, name(server())));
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
            pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, how.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            start(pick, FILES);
            return true;
        }

        @Override
        public void onPermissionRequest(PermissionRequest request) {
            List<String> need = new ArrayList<>();
            if (ours(request.getOrigin().toString())) {
                for (String r : request.getResources()) {
                    String p = permissionFor(r);
                    if (p != null && !may(p)) need.add(p);
                }
                if (!need.isEmpty() && asks == null) {
                    asks = request;
                    requestPermissions(need.toArray(new String[0]), FOR_PAGE);
                    return;
                }
            }
            answer(request);
        }

        @Override
        public void onPermissionRequestCanceled(PermissionRequest request) {
            if (request == asks) asks = null;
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

    private boolean may(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    /** Camera and microphone as far as Android allows them, to the chosen server only; nothing else to anybody. */
    private void answer(PermissionRequest request) {
        List<String> yes = new ArrayList<>();
        if (ours(request.getOrigin().toString())) {
            for (String r : request.getResources()) {
                String p = permissionFor(r);
                if (p != null && may(p)) yes.add(r);
            }
        }
        if (yes.isEmpty()) request.deny();
        else request.grant(yes.toArray(new String[0]));
    }

    @Override
    public void onRequestPermissionsResult(int which, String[] permissions, int[] results) {
        boolean no = false;
        for (String p : permissions) no |= !may(p);
        if (no) toast(R.string.no_camera);
        if (which == FOR_PAGE && asks != null) {
            PermissionRequest r = asks;
            asks = null;
            answer(r);
        }
        if (which == FOR_PHOTO) {
            if (no) took(null);
            else takePhoto();
        }
    }

    private void takePhoto() {
        ContentValues v = new ContentValues();
        v.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
        photo = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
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

    // ---- what lies over the page: opening, away, which server ----

    private void sayAway() {
        failed = true;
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
            String url = Address.typed(to.getText().toString()), origin = Address.origin(url), code = Address.invitation(url);
            if (origin == null) {
                to.setError(getString(R.string.server_bad));
                return;
            }
            closeKeyboard(to);
            asksServer = false;
            change(origin, origin + (code == null ? "/" : "/sign-in#" + code));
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
        // The sign-in is on the disk before Android may end the app.
        CookieManager.getInstance().flush();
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
