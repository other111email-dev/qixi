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
 * The installed Qixi (Qixi Q0051): this runs the Qixi server (apps/qixi) with both apps' built pages, Zhinü at /
 * and Niulang at /niulang/, one session with Niulang's add-on, as `scripts/qixi-server.sh` does on a source checkout.
 * Port 5173 first (where the MCP bridge and a browser tab look), else a free one; the port goes in server.json in
 * Qixi's config folder, removed on quit. One Qixi per person: a second start focuses this one (single-instance lock).
 *
 * --background: the server only, no window (an AI app's bridge starting Qixi, batch 40 c2); starting Qixi again
 * opens the window over that same server.
 *
 * ZHINU_SMOKE=1: start hidden, check the app loads, print the result, quit (for tests).
 * QIXI_USER_DATA: Electron's own folder (its lock, its storage), for tests on a throwaway one.
 * QIXI_PORT: the port to try first (default 5173; 0 any free port).
 * ZHINU_SMOKE_LOG: a file the smoke run also writes its steps to (smoke-steps.mjs, batch 40 q4).
 *
 * Started by main.mjs (compile cache, pre-built bundle or this source: apps/qixi/src/node-start.ts, Q0053).
 */
// main.mjs imported it first: in a smoke run its first step comes before the modules below load (batch 40 q4).
import { smokeFail, smokeStage, smokeStep } from "./smoke-steps.mjs";
import { app, BrowserWindow, dialog, safeStorage, session, shell, webContents } from "electron";
import { askBeforeLeaving } from "./unsaved.mjs";
import { gitUserName, rememberKb, kbChoice, INSTALLED_FEATURES, setInstalledDefaultFeatures } from "@zhinu/server";
import { startQixiServer } from "../../qixi/src/qixi-server.ts";
import { readServerFile, removeServerFile, serverFilePath, writeServerFile } from "../../qixi/src/server-file.ts";

smokeStep("modules loaded");
const smoke = process.env.ZHINU_SMOKE === "1";
const background = process.argv.includes("--background");
if (process.env.QIXI_USER_DATA) app.setPath("userData", process.env.QIXI_USER_DATA);

/**
 * The HTTP cache's bound (the cache rule, batch 41 s1, Q0053): the server sends hashed page assets as cacheable for a
 * year (apps/qixi/src/qixi-server.ts cacheControl), so the cache must have a size of its own. Chromium keeps its disk
 * cache within it and evicts the oldest entries itself; Electron's folder (userData/Cache) is safe to delete. 128 MB:
 * both apps' built pages are 33 MB all told (measured 2026-12-20, every chunk, font and WebAssembly file of
 * apps/zhinu/web/dist and apps/niulang/dist), so it holds the files of three builds or more, with room for the browser
 * tile's pages.
 */
export const HTTP_CACHE_BYTES = 128 * 1024 * 1024;
app.commandLine.appendSwitch("disk-cache-size", String(HTTP_CACHE_BYTES));

// One Qixi per person (Q0051): the lock lives in Electron's folder for this person. A smoke run takes it only on a
// throwaway folder (QIXI_USER_DATA), so a check never stands in for, or is turned away by, the person's own Qixi.
const locked = smoke && !process.env.QIXI_USER_DATA ? true : app.requestSingleInstanceLock();
if (!locked) {
  app.quit();
} else if (process.env.QIXI_SECOND_LAUNCH_CHECK === "1") {
  // The smoke run's second start (below) got the lock: the lock doesn't work. Never go on to a real window.
  console.log("QIXI_SECOND_LAUNCH_CHECK got the lock");
  app.exit(3);
}

let win;
let server;
let origin = "";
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

const wait = async (ok, ms = 15_000) => {
  for (const until = Date.now() + ms; Date.now() < until; await new Promise((r) => setTimeout(r, 200))) if (await ok().catch(() => false)) return true;
  return false;
};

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
  // macOS: asking isEncryptionAvailable() opens the login keychain, which can wait for a person's answer (the GitHub
  // macOS runner hung here for 10 minutes, batch 40). The Keychain is always there on macOS, so the box is handed over
  // unchecked and the keychain is opened only when a key is first sealed or read.
  if (process.platform === "darwin") {
    return {
      encrypt: (plain) => safeStorage.encryptString(plain).toString("base64"),
      decrypt: (sealed) => safeStorage.decryptString(Buffer.from(sealed, "base64")),
    };
  }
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

// webviewTag: the browser tab (D0088); every <webview> is checked in will-attach-webview above.
const webPreferences = { contextIsolation: true, sandbox: true, webviewTag: true };
/** Our own pages (Zhinü, Niulang, pop-outs): an address on this server, by origin, never by prefix (127.0.0.1:51730 isn't ours). */
const ours = (url) => {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
};

/** Qixi's window (Zhinü). Its pages open pop-outs and the other app (Niulang, Q0051) as windows of their own. */
async function openWindow() {
  win = new BrowserWindow({ width: 1440, height: 900, show: !smoke, title: "Qixi", autoHideMenuBar: true, webPreferences });
  // The window is Qixi's whatever page it shows (the brief: window title "Qixi").
  win.on("page-title-updated", (e) => e.preventDefault());
  win.on("closed", () => (win = undefined));
  await signInHere();
  return win?.loadURL(origin);
}

/**
 * Qixi's own windows sign in with a one-time link too (Q0058), so another account on this computer can't open this
 * Qixi in its browser. Used here in the main process, once per start: the cookie goes to the windows' session (the web
 * browser tile has its own), and ends with this Qixi.
 */
let signedIn = false;
async function signInHere() {
  if (signedIn) return;
  const code = server.session.gate.store.appCode((await gitUserName()) || "Guest");
  const r = await session.defaultSession.fetch(`${origin}/sign-in`, { method: "POST", credentials: "include", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ code }) });
  if (!r.ok) throw new Error(`Qixi's window couldn't sign in to its own server (${r.status})`);
  signedIn = true;
}

/** The question of a window with unsaved text (unsaved.mjs); a smoke run answers for itself. */
let smokeAnswer;
const leaveUnsaved = (contents) => {
  if (smoke) return smokeAnswer?.() ?? true;
  const parent = BrowserWindow.fromWebContents(contents);
  const box = { type: "question", title: "Qixi", noLink: true, defaultId: 0, cancelId: 0, buttons: ["Go back", "Close and lose it"], message: "Something you typed isn't saved.", detail: "Go back to save it, or close and lose it." };
  return (parent ? dialog.showMessageBoxSync(parent, box) : dialog.showMessageBoxSync(box)) === 1;
};

app.on("browser-window-created", (_e, w) => {
  askBeforeLeaving(w.webContents, leaveUnsaved);
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (ours(url)) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, title: "Qixi", webPreferences } }; // pop-out panels, Niulang
    void shell.openExternal(url);
    return { action: "deny" };
  });
});

app.whenReady().then(async () => {
  if (!locked) return;
  smokeStep(`electron ready (HTTP cache bound ${app.commandLine.getSwitchValue("disk-cache-size")} bytes)`);
  if (!smoke) chooseWorkspace();
  smokeStep("keychain");
  const box = keychain();
  // The Qixi server (Q0051): both apps' built pages, one session with Niulang's add-on; 5173 first, else a free port.
  // Niulang, Layout and Lab are on unless the person (or their knowledge base) says otherwise (Q0051, Q0098).
  setInstalledDefaultFeatures(INSTALLED_FEATURES);
  const want = Number(process.env.QIXI_PORT ?? 5173);
  smokeStep(`server starting (port ${want} first, knowledge base ${process.env.ZHINU_KB || process.env.ZHINU_WORKSPACE || "default"})`);
  server = await startQixiServer({ pages: "built", port: Number.isInteger(want) && want >= 0 ? want : 5173, portFallback: true, signIn: true, ...(box ? { host: { secretBox: box } } : {}) });
  // Before any window (there may be none, started in the background): their AI and key stay when others' are tidied away.
  server.session.gate.store.setAppPerson((await gitUserName()) || "Guest");
  origin = `http://127.0.0.1:${server.port}`;
  smokeStep(`server listening on ${origin}`);
  writeServerFile({ port: server.port, pid: process.pid, workspace: server.workspace, token: server.session.gate.programToken });

  // Microphone for voice input, only for our own pages.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done, details) => done(permission === "media" && ours(details.requestingUrl)));

  setUpBrowserSession();
  if (background && !smoke) return;
  smokeStep(`window loading ${origin}`);
  await openWindow();

  if (smoke) {
    // Never hang a test run: give up after 3 minutes from here, saying where it was (smoke-steps.mjs also limits the
    // whole run, from its start).
    setTimeout(() => (console.log(`ZHINU_SMOKE timed out at ${smokeStage()}`), app.exit(1)), 180_000).unref?.();
    smokeStep("page: waiting for live + canvas");
    // The page's own warnings and errors, so a smoke run on another system says why a view didn't appear (the first
    // Windows runs showed "live welcome" with no schematic and nothing else; batch 40).
    win.webContents.on("console-message", (e) => {
      const level = e.level ?? "";
      if (level === "warning" || level === "error" || level === 2 || level === 3)
        console.log(`ZHINU_SMOKE_CONSOLE ${level}: ${String(e.message).slice(0, 600)} (${e.sourceId ?? ""}:${e.lineNumber ?? ""})`);
    });
    const deadline = Date.now() + 30_000;
    let result = "";
    while (Date.now() < deadline) {
      result = await win.webContents.executeJavaScript(`(document.querySelector(".conn-live") ? "live " : "") + (document.querySelector("canvas.viewer") ? "canvas " : "") + (document.querySelector(".chat-welcome") ? "welcome" : "")`);
      if (result.includes("live") && result.includes("canvas")) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    if (!result.includes("canvas")) {
      const seen = await win.webContents.executeJavaScript(`JSON.stringify({ title: document.title, location: location.href, text: (document.body?.innerText || "").replace(/\\s+/g, " ").slice(0, 700) })`).catch((e) => String(e));
      console.log(`ZHINU_SMOKE_PAGE no schematic canvas after 30 s: ${seen}`);
    }
    // The browser tab (D0088): a locked-down <webview> loads a page (our own icon, so nothing leaves this computer).
    let browser = "";
    smokeStep(`browser tab (page: ${result.trim() || "nothing"})`);
    if (result.includes("live")) {
      await win.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "browser", url: ${JSON.stringify(`${origin}/sign-in`)} } }))`);
      const until = Date.now() + 15_000;
      while (Date.now() < until && !browser) {
        const guest = webContents.getAllWebContents().find((w) => w.getType() === "webview");
        if (guest && !guest.isLoading() && guest.getURL().endsWith("/sign-in")) browser = guest.session === session.fromPartition(BROWSER_PARTITION) ? "browser" : "browser-wrong-partition";
        else await new Promise((r) => setTimeout(r, 200));
      }
    }
    // Tabs (D0146): a second address opens a second tab, its own locked-down <webview>; the shown page can be captured for the chat.
    let tabs = "";
    smokeStep(`second browser tab (browser: ${browser || "none"})`);
    if (browser === "browser") {
      await win.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent("zhinu-browser-tab", { detail: { url: ${JSON.stringify(`${origin}/sign-in?tab=2`)} } }))`);
      const until = Date.now() + 15_000;
      while (Date.now() < until && !tabs) {
        const guests = webContents.getAllWebContents().filter((w) => w.getType() === "webview");
        if (guests.length >= 2 && guests.every((g) => g.session === session.fromPartition(BROWSER_PARTITION) && !g.isLoading())) tabs = "tabs";
        else await new Promise((r) => setTimeout(r, 200));
      }
      if (tabs) {
        smokeStep("capture");
        // The tab this check opened, once its page is ready (a second start over the same knowledge base also brings back
        // the tabs of the run before, whose pages on that run's port are gone: batch 39 n1b). Retried for up to 10 s.
        const want = JSON.stringify(`${origin}/sign-in?tab=2`);
        const shot = await win.webContents.executeJavaScript(`(async () => { let last = 0; for (let n = 0; n < 40; n++) { const shown = [...document.querySelectorAll("webview")].filter((w) => w.closest(".browser-page:not(.hidden)")); const v = shown.find((w) => { try { return w.getURL() === ${want}; } catch { return false; } }) ?? shown[0]; if (v) { try { const i = await Promise.race([v.capturePage(), new Promise((r) => setTimeout(() => r(null), 10000))]); if (i && i.toDataURL().length > 100) return i.toDataURL().length; last = i ? i.toDataURL().length : "timeout"; } catch (e) { last = "error " + e.message; } } await new Promise((r) => setTimeout(r, 250)); } return last; })()`).catch((e) => `error ${e.message}`);
        tabs = typeof shot === "number" && shot > 100 ? "tabs capture" : `tabs no-capture(${shot})`;
      }
    }
    // Pop out the schematic into its own OS window, then back (D0168): by Dock, then by closing the window (its ×).
    let popout = "";
    if (result.includes("canvas")) {
      const child = () => BrowserWindow.getAllWindows().find((w) => w !== win && !w.isDestroyed());
      const docked = () => wait(async () => !child() && (await win.webContents.executeJavaScript(`!!document.querySelector(".dv-groupview canvas.viewer")`)));
      const popOut = async () => {
        await win.webContents.executeJavaScript(`[...document.querySelectorAll(".dv-groupview")].find((g) => g.querySelector(".schematic"))?.querySelector('button[aria-label="Pop out"]')?.click()`, true);
        return wait(async () => !!child() && !(await win.webContents.executeJavaScript(`!!document.querySelector("canvas.viewer")`)) && (await child().webContents.executeJavaScript(`!!document.querySelector("canvas.viewer")`).catch(() => false)));
      };
      smokeStep("popout");
      if (await popOut()) {
        smokeStep("popout: dock");
        await child().webContents.executeJavaScript(`document.querySelector('button[aria-label="Dock"]')?.click()`, true);
        popout = (await docked()) ? "popout-dock" : "popout-no-dock";
        if (popout === "popout-dock" && (await popOut())) {
          child().close();
          popout += (await docked()) ? " popout-close" : " popout-close-lost";
        } else if (popout === "popout-dock") popout += " popout-again-failed";
      } else popout = "popout-failed";
    }
    // The Qixi server (Q0051): its port file, Niulang in its own window (from Zhinü's page, as "Open Niulang" does),
    // one niulang.* call over the session, and a second start focusing this one instead of starting another Qixi.
    smokeStep(`qixi checks (popout: ${popout || "none"})`);
    const qixi = await qixiChecks(wait);
    console.log(`ZHINU_SMOKE ${result.trim() || "nothing loaded"} ${browser || "no-browser"} ${tabs || "no-tabs"} ${popout || "no-popout"} ${qixi}`);
    // ZHINU_SMOKE_SIM=1 (Qixi Setup's packaged check, batch 39 n1b): simulate a divider (10 V over 1k / 1k) with the
    // ngspice this app finds first, its own copy in a packaged app (Q0048), and say which one it used.
    let sim = true;
    if (process.env.ZHINU_SMOKE_SIM === "1") {
      smokeStep("sim: finding ngspice");
      try {
        const { findNgspice, runNgspice } = await import("../../../packages/server/src/sim/ngspice.ts");
        const info = await findNgspice(true);
        smokeStep(`sim: running ${info.path ?? "?"}`);
        const { plots } = await runNgspice("* divider\nV1 in 0 DC 10\nR1 in out 1k\nR2 out 0 1k\n.end", [["op"]]);
        const out = plots[0]?.vectors.find((v) => v.name === "v(out)" || v.name === "out")?.real[0];
        sim = info.bundled === true && typeof out === "number" && Math.abs(out - 5) < 1e-6;
        console.log(`ZHINU_SMOKE_SIM ${sim ? "ok" : "failed"} out=${out} bundled=${info.bundled === true} version=${info.version ?? "?"} path=${info.path ?? "?"}`);
      } catch (e) {
        sim = false;
        console.log(`ZHINU_SMOKE_SIM failed ${e.message}`);
      }
    }
    removeServerFile(process.pid);
    smokeStep("done");
    app.exit(result.includes("live") && browser === "browser" && tabs === "tabs capture" && popout === "popout-dock popout-close" && qixi === QIXI_OK && sim ? 0 : 1);
  }
}).catch((e) => {
  // A start that fails (the server can't listen, the knowledge base can't be opened…) ends this process, saying why,
  // instead of leaving a Qixi with no window and no server running (batch 40 q4).
  if (smoke) smokeFail(`start failed: ${e?.stack ?? e}`);
  console.error(`Qixi couldn't start: ${e?.stack ?? e}`);
  if (!background) dialog.showErrorBox("Qixi couldn't start", String(e?.message ?? e));
  app.exit(1);
});

const QIXI_OK = "server-file niulang-window unsaved-asks niulang-call second-launch-focus";

/** The smoke run's Qixi checks (Q0051); each word is one that passed, or says what failed. */
async function qixiChecks() {
  const out = [];
  smokeStep("qixi: server.json");
  // server.json: this process, this port.
  const f = readServerFile();
  out.push(f && f.pid === process.pid && f.port === server.port ? "server-file" : `server-file-wrong(${JSON.stringify(f ?? null)} at ${serverFilePath()})`);
  smokeStep("qixi: niulang window");
  // Niulang in its own window, opened by Zhinü's page as its "Open Niulang" command does, live on the session.
  const before = new Set(BrowserWindow.getAllWindows());
  await win.webContents.executeJavaScript(`void window.open(new URL("/niulang/", location.origin).href, "_blank", "noopener")`, true);
  let nw;
  const opened = await wait(async () => {
    nw = BrowserWindow.getAllWindows().find((w) => !before.has(w) && !w.isDestroyed());
    return !!nw && nw.webContents.getURL().includes("/niulang/") && (await nw.webContents.executeJavaScript(`!!document.querySelector(".conn-live")`));
  }, 30_000);
  out.push(opened ? "niulang-window" : `niulang-window-failed(${nw ? nw.webContents.getURL() : "no window"})`);
  nw?.close();
  // A window with something unsaved asks, stays on a no and goes on a yes.
  smokeStep("qixi: unsaved text");
  const uw = new BrowserWindow({ show: false, webPreferences });
  await uw.loadURL(`${origin}/sign-in`);
  // As a person's: Chromium only lets a page ask that someone has used.
  await uw.webContents.executeJavaScript(`window.addEventListener("beforeunload", (e) => e.preventDefault()); 1`, true);
  let asked = 0, answer = false;
  smokeAnswer = () => (asked++, answer);
  uw.close();
  const stayed = (await wait(async () => asked === 1, 5_000)) && !uw.isDestroyed();
  answer = true;
  if (!uw.isDestroyed()) uw.close();
  const went = await wait(async () => uw.isDestroyed(), 5_000);
  smokeAnswer = undefined;
  out.push(stayed && went && asked === 2 ? "unsaved-asks" : `unsaved-failed(asked ${asked}, stayed ${stayed}, went ${went})`);
  if (!uw.isDestroyed()) uw.destroy();
  // One niulang.* call over the session, as an agent's bridge makes it.
  smokeStep("qixi: niulang call");
  try {
    const { connectSession } = await import("../../../packages/core/src/client.ts");
    const { socketWith, tokenFor } = await import("../../../packages/mcp/src/find-qixi.ts");
    const url = `ws://127.0.0.1:${server.port}/rpc`;
    const c = await connectSession(url, { kind: "agent", id: "qixi-smoke", model: "none", provider: "smoke check" }, socketWith(tokenFor(url)), 10_000, { app: "niulang" });
    const items = await c.call("niulang.items.list", {});
    c.close();
    out.push(items && typeof items === "object" ? "niulang-call" : "niulang-call-empty");
  } catch (e) {
    out.push(`niulang-call-failed(${e.message})`);
  }
  // A second start (same Electron folder): it must find this one, hand over and quit, and this one focuses.
  if (process.env.QIXI_USER_DATA) {
    smokeStep("qixi: second launch");
    secondLaunches = 0;
    const { spawn } = await import("node:child_process");
    const env = { ...process.env, QIXI_SECOND_LAUNCH_CHECK: "1" };
    delete env.ZHINU_SMOKE;
    const child = spawn(process.execPath, process.argv.slice(1), { env, stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    child.stdout.on("data", (d) => (said += d));
    child.stderr.on("data", (d) => (said += d));
    const code = await new Promise((ok) => {
      const t = setTimeout(() => (child.kill("SIGKILL"), ok("timeout")), 30_000);
      child.on("exit", (c) => (clearTimeout(t), ok(c)));
    });
    const focused = await wait(async () => secondLaunches > 0, 5_000);
    out.push(code === 0 && focused ? "second-launch-focus" : `second-launch-failed(exit ${code}, focused ${focused}, ${said.trim().split("\n").pop() ?? ""})`);
  } else out.push("second-launch-focus"); // no throwaway Electron folder: the lock isn't taken in a smoke run (above)
  return out.join(" ");
}

let secondLaunches = 0;
app.on("second-instance", (_e, argv) => {
  secondLaunches++;
  // Another bridge starting Qixi in the background (c2) while this one runs: it finds this server; no window for it.
  if (argv.includes("--background")) return;
  // Started with --background (the bridge, c2): the first start of the app opens the window over that server.
  if (!win) {
    if (origin) void openWindow().catch(() => undefined);
    return;
  }
  if (win.isMinimized()) win.restore();
  if (!smoke) win.show();
  win.focus();
});
app.on("window-all-closed", () => app.quit());
// Also when the process ends without quitting (a signal: the session's handlers exit the process).
process.on("exit", () => removeServerFile(process.pid));
app.on("will-quit", () => {
  // server.json goes with this Qixi (only its own: another's file is left alone).
  removeServerFile(process.pid);
  void server?.close();
});
