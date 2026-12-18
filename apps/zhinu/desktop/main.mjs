/**
 * Zhinü desktop app (Electron, D0020, D0045). One window running the web app,
 * served by a session server inside this process (local only, 127.0.0.1), so
 * there's nothing to start in a terminal and no browser tab. Pop-out panels
 * open as app windows; the microphone (voice, D0036) is allowed for Zhinü's
 * own page only; other links open in the person's browser.
 *
 * The browser tile (D0088, D0146) has tabs, each an Electron <webview>: every
 * one is checked before it attaches (no Node, no preload, sandboxed,
 * context-isolated, its own "persist:zhinu-browser" storage, http/https only),
 * may not open windows (a link that would opens a new tab of the tile instead)
 * or ask for permissions, and a PDF it would download opens in the PDF tab.
 * See Electron's security checklist (electronjs.org/docs/latest/tutorial/security).
 *
 * ZHINU_SMOKE=1: start hidden, check the app loads, print the result, quit (for tests).
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, safeStorage, session, shell, webContents } from "electron";
import { defaultRoots, rememberKb, serveApp, kbChoice } from "@zhinu/server";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const DIST = join(REPO, "apps", "zhinu", "web", "dist");
const smoke = process.env.ZHINU_SMOKE === "1";

if (!smoke && !app.requestSingleInstanceLock()) app.quit();

let win;
const BROWSER_PARTITION = "persist:zhinu-browser";
const isWeb = (url) => /^https?:\/\//i.test(url);

/** Every <webview> (the browser tab, D0088): locked down before it attaches; anything else is refused. */
app.on("web-contents-created", (_e, contents) => {
  contents.on("will-attach-webview", (event, prefs, params) => {
    delete prefs.preload;
    prefs.nodeIntegration = false;
    prefs.nodeIntegrationInSubFrames = false;
    prefs.contextIsolation = true;
    prefs.sandbox = true;
    prefs.webSecurity = true;
    prefs.allowRunningInsecureContent = false;
    prefs.plugins = false; // PDFs download (and open in the PDF tab) instead of Chromium's viewer
    prefs.partition = BROWSER_PARTITION;
    if (params.partition !== BROWSER_PARTITION || !isWeb(params.src ?? "")) event.preventDefault();
  });
  if (contents.getType() === "webview") {
    // Links that would open a window open a new tab of the browser tile (D0146), never a window.
    contents.setWindowOpenHandler(({ url }) => {
      if (isWeb(url)) {
        const host = contents.hostWebContents;
        if (host) void host.executeJavaScript(`window.dispatchEvent(new CustomEvent("zhinu-browser-tab", { detail: ${JSON.stringify({ url })} }))`).catch(() => undefined);
        else void contents.loadURL(url);
      }
      return { action: "deny" };
    });
    contents.on("will-navigate", (event, url) => {
      if (!isWeb(url)) event.preventDefault();
    });
  }
});

/** Ask the Zhinü page that holds a browser tab to open a tab (a PDF the browser would download). */
function openTabIn(host, req) {
  void host?.executeJavaScript(`window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: ${JSON.stringify(req)} }))`).catch(() => undefined);
}

function setUpBrowserSession() {
  const ses = session.fromPartition(BROWSER_PARTITION);
  // Sites in the browser tab get no camera, microphone, location, notifications…
  ses.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on("will-download", (_e, item, guest) => {
    const url = item.getURL();
    if (item.getMimeType() === "application/pdf" || /\.pdf($|[?#])/i.test(url)) {
      item.cancel();
      const host = guest?.hostWebContents ?? webContents.getAllWebContents().find((w) => w.getType() === "window");
      openTabIn(host, { tab: "pdf", url, title: item.getFilename() || undefined });
    }
    // Other downloads: Electron asks where to save (the person decides).
  });
}
/**
 * Distributor API keys for part search (D0101) are sealed by the OS keychain
 * (safeStorage: Keychain, DPAPI, libsecret/KWallet). On Linux without a
 * keyring Electron only obfuscates ("basic_text"): then Zhinü keeps them in
 * its 0600 config file like the plain server does, and says so in Keys.
 */
function keychain() {
  if (!safeStorage.isEncryptionAvailable()) return undefined;
  if (process.platform === "linux" && safeStorage.getSelectedStorageBackend?.() === "basic_text") return undefined;
  return {
    encrypt: (plain) => safeStorage.encryptString(plain).toString("base64"),
    decrypt: (sealed) => safeStorage.decryptString(Buffer.from(sealed, "base64")),
  };
}

/**
 * First run (Zhinü D0459, amends D0040): ask where the knowledge base folder is. A folder from before is offered
 * first ("use this one", used where it is, never moved); a new one is "Qixi" in Documents. The answer is kept in
 * kb.json (workspace.json before D0467), so this is asked once; $ZHINU_KB ($ZHINU_WORKSPACE before) or a kept choice skip it.
 */
function chooseWorkspace() {
  const c = kbChoice();
  if (c.chosen) return;
  const buttons = [...c.existing.map((p) => `Use this one: ${p}`), `New folder: ${c.fresh}`, "Choose another folder…"];
  const r = dialog.showMessageBoxSync({
    type: "question", title: "Qixi", noLink: true, defaultId: 0, cancelId: 0, buttons,
    message: "Where should Qixi keep your designs?",
    detail: "Everything (projects, libraries, chats, production records) lives in one folder you can browse and back up. You can change it later in kb.json (in the config folder); Qixi never moves the folder.",
  });
  const path = r < c.existing.length ? c.existing[r] : r === c.existing.length ? c.fresh : (dialog.showOpenDialogSync({ title: "Folder for Qixi", defaultPath: c.fresh, properties: ["openDirectory", "createDirectory"] })?.[0] ?? c.suggested);
  rememberKb(path);
}

app.whenReady().then(async () => {
  if (!smoke) chooseWorkspace();
  const box = keychain();
  const http = await serveApp(0, DIST, defaultRoots(REPO), box ? { secretBox: box } : {});
  const origin = `http://127.0.0.1:${http.address().port}`;

  // Microphone for voice input, only for our own page.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done, details) => done(permission === "media" && details.requestingUrl.startsWith(origin)));

  setUpBrowserSession();
  // webviewTag: the browser tab (D0088); every <webview> is checked in will-attach-webview above.
  const webPreferences = { contextIsolation: true, sandbox: true, webviewTag: true };
  win = new BrowserWindow({ width: 1440, height: 900, show: !smoke, title: "织女 Zhinü", autoHideMenuBar: true, webPreferences });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(origin)) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, title: "织女 Zhinü", webPreferences } }; // pop-out panels
    void shell.openExternal(url);
    return { action: "deny" };
  });
  await win.loadURL(origin);

  if (smoke) {
    // Never hang a test run: give up after 3 minutes, saying where it was.
    let stage = "loading";
    setTimeout(() => (console.log(`ZHINU_SMOKE timed out at ${stage}`), app.exit(1)), 180_000).unref?.();
    const deadline = Date.now() + 30_000;
    let result = "";
    while (Date.now() < deadline) {
      result = await win.webContents.executeJavaScript(`(document.querySelector(".conn-live") ? "live " : "") + (document.querySelector("canvas.viewer") ? "canvas " : "") + (document.querySelector(".chat-welcome") ? "welcome" : "")`);
      if (result.includes("live") && result.includes("canvas")) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    // The browser tab (D0088): a locked-down <webview> loads a page (our own icon, so nothing leaves this computer).
    let browser = "";
    if (result.includes("live")) {
      await win.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "browser", url: ${JSON.stringify(`${origin}/icon.svg`)} } }))`);
      const until = Date.now() + 15_000;
      while (Date.now() < until && !browser) {
        const guest = webContents.getAllWebContents().find((w) => w.getType() === "webview");
        if (guest && !guest.isLoading() && guest.getURL().endsWith("/icon.svg")) browser = guest.session === session.fromPartition(BROWSER_PARTITION) ? "browser" : "browser-wrong-partition";
        else await new Promise((r) => setTimeout(r, 200));
      }
    }
    // Tabs (D0146): a second address opens a second tab, its own locked-down <webview>; the shown page can be captured for the chat.
    let tabs = "";
    stage = `browser ${browser || "none"}`;
    if (browser === "browser") {
      await win.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent("zhinu-browser-tab", { detail: { url: ${JSON.stringify(`${origin}/icon.svg?tab=2`)} } }))`);
      const until = Date.now() + 15_000;
      while (Date.now() < until && !tabs) {
        const guests = webContents.getAllWebContents().filter((w) => w.getType() === "webview");
        if (guests.length >= 2 && guests.every((g) => g.session === session.fromPartition(BROWSER_PARTITION) && !g.isLoading())) tabs = "tabs";
        else await new Promise((r) => setTimeout(r, 200));
      }
      if (tabs) {
        stage = "capture";
        // The tab this check opened, once its page is ready (a second start over the same knowledge base also brings back
        // the tabs of the run before, whose pages on that run's port are gone: batch 39 n1b). Retried for up to 10 s.
        const want = JSON.stringify(`${origin}/icon.svg?tab=2`);
        const shot = await win.webContents.executeJavaScript(`(async () => { let last = 0; for (let n = 0; n < 40; n++) { const shown = [...document.querySelectorAll("webview")].filter((w) => w.closest(".browser-page:not(.hidden)")); const v = shown.find((w) => { try { return w.getURL() === ${want}; } catch { return false; } }) ?? shown[0]; if (v) { try { const i = await Promise.race([v.capturePage(), new Promise((r) => setTimeout(() => r(null), 10000))]); if (i && i.toDataURL().length > 100) return i.toDataURL().length; last = i ? i.toDataURL().length : "timeout"; } catch (e) { last = "error " + e.message; } } await new Promise((r) => setTimeout(r, 250)); } return last; })()`).catch((e) => `error ${e.message}`);
        tabs = typeof shot === "number" && shot > 100 ? "tabs capture" : `tabs no-capture(${shot})`;
      }
    }
    // Pop out the schematic into its own OS window, then back (D0168): by Dock, then by closing the window (its ×).
    let popout = "";
    if (result.includes("canvas")) {
      const wait = async (ok, ms = 15_000) => {
        for (const until = Date.now() + ms; Date.now() < until; await new Promise((r) => setTimeout(r, 200))) if (await ok()) return true;
        return false;
      };
      const child = () => BrowserWindow.getAllWindows().find((w) => w !== win && !w.isDestroyed());
      const docked = () => wait(async () => !child() && (await win.webContents.executeJavaScript(`!!document.querySelector(".dv-groupview canvas.viewer")`)));
      const popOut = async () => {
        await win.webContents.executeJavaScript(`[...document.querySelectorAll(".dv-groupview")].find((g) => g.querySelector(".schematic"))?.querySelector('button[aria-label="Pop out"]')?.click()`, true);
        return wait(async () => !!child() && !(await win.webContents.executeJavaScript(`!!document.querySelector("canvas.viewer")`)) && (await child().webContents.executeJavaScript(`!!document.querySelector("canvas.viewer")`).catch(() => false)));
      };
      stage = "popout";
      if (await popOut()) {
        await child().webContents.executeJavaScript(`document.querySelector('button[aria-label="Dock"]')?.click()`, true);
        popout = (await docked()) ? "popout-dock" : "popout-no-dock";
        if (popout === "popout-dock" && (await popOut())) {
          child().close();
          popout += (await docked()) ? " popout-close" : " popout-close-lost";
        } else if (popout === "popout-dock") popout += " popout-again-failed";
      } else popout = "popout-failed";
    }
    console.log(`ZHINU_SMOKE ${result.trim() || "nothing loaded"} ${browser || "no-browser"} ${tabs || "no-tabs"} ${popout || "no-popout"}`);
    // ZHINU_SMOKE_SIM=1 (Qixi Setup's packaged check, batch 39 n1b): simulate a divider (10 V over 1k / 1k) with the
    // ngspice this app finds first, its own copy in a packaged app (Q0048), and say which one it used.
    let sim = true;
    if (process.env.ZHINU_SMOKE_SIM === "1") {
      stage = "sim";
      try {
        const { findNgspice, runNgspice } = await import("../../../packages/server/src/sim/ngspice.ts");
        const info = await findNgspice(true);
        const { plots } = await runNgspice("* divider\nV1 in 0 DC 10\nR1 in out 1k\nR2 out 0 1k\n.end", [["op"]]);
        const out = plots[0]?.vectors.find((v) => v.name === "v(out)" || v.name === "out")?.real[0];
        sim = info.bundled === true && typeof out === "number" && Math.abs(out - 5) < 1e-6;
        console.log(`ZHINU_SMOKE_SIM ${sim ? "ok" : "failed"} out=${out} bundled=${info.bundled === true} version=${info.version ?? "?"} path=${info.path ?? "?"}`);
      } catch (e) {
        sim = false;
        console.log(`ZHINU_SMOKE_SIM failed ${e.message}`);
      }
    }
    app.exit(result.includes("live") && browser === "browser" && tabs === "tabs capture" && popout === "popout-dock popout-close" && sim ? 0 : 1);
  }
});

app.on("second-instance", () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});
app.on("window-all-closed", () => app.quit());
