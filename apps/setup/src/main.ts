/**
 * Qixi Setup's Electron main process (Qixi Q0049): one program, two faces (the installer plan, point 1).
 *
 *   Qixi Setup                 the window (Connect your AI first, then Install, Extras, Uninstall)
 *   Qixi Setup --uninstall     the window, on Uninstall (Windows' "Add or remove programs" runs this)
 *   Qixi Setup --mcp           a stdio MCP server (mcp.ts): status, options, recommend, repo; no window
 *
 * The page is sandboxed and context-isolated with no Node; it reaches the core only through `setup:call`, whose
 * methods are listed here. Changes go in two steps: a `plan…` call returns what will happen (kept here under an id),
 * and the matching `apply…` / `install` / `uninstall` call takes only that id and the person's ticks, so the page can
 * never ask for a change it didn't show. Commands are never run through a shell (core/files.ts).
 *
 * QIXI_SETUP_SMOKE=1: open hidden, wait for the page, screenshot it light and dark into $QIXI_SETUP_SHOTS (if set),
 * print the result, quit (scripts/setup-check.sh; like `pnpm desktop:check`).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, unwatchFile, watchFile, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, net, protocol, shell } from "electron";
import { AI_APPS, aiApp, applyConnect, type ConnectPlan, connectState, type McpEntry, otherAppLines, planConnect } from "./core/connect.ts";
import { designsChoice, pickedDesigns } from "./core/designs.ts";
import { extrasState, type ExtraId, runExtra } from "./core/extras.ts";
import { realRunner } from "./core/files.ts";
import { clearUnpackedPayloads, detect, type Hooks, install, keepSetupFolder, windowsSetupEntry, type SetupFolder, type InstallPlan, type Payload, planInstall, planUninstall, readPayload, uninstall, type UninstallOptions, unpackPayloadFile } from "./core/install.ts";
import { noticeSeen, noticeToShow } from "./core/notice.ts";
import { newerQixi, recommendFile, readRecommend, type SetupContext, status } from "./core/state.ts";
import { CARRIED_PAYLOAD_DIRS, processContext, SETUP_VERSION } from "./context.ts";
import { hostEnv, installPaths } from "./core/platform.ts";
import { runMcp } from "./mcp.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(1);
const mcpMode = argv.includes("--mcp");
const uninstallMode = argv.includes("--uninstall");
const smoke = process.env.QIXI_SETUP_SMOKE === "1";

/** The program the person started: the AppImage / portable .exe when packaged, else this process. */
function setupProgram(): string {
  if (!app.isPackaged) return process.execPath;
  return process.env.APPIMAGE || process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
}
/**
 * Windows, run from the portable .exe: the folder it unpacked Setup into (%TEMP%, gone when Setup quits). Setup keeps
 * a plain copy of it, without the Qixi it carries, in <setupDir> (core/install.ts `keepSetupFolder`, batch 40 q6).
 */
const portableFolder: SetupFolder | undefined =
  app.isPackaged && process.platform === "win32" && process.env.PORTABLE_EXECUTABLE_FILE
    ? { dir: dirname(process.execPath), exe: basename(process.execPath), skip: CARRIED_PAYLOAD_DIRS.map((n) => join(process.resourcesPath, n)) }
    : undefined;
const hostE = hostEnv();
/**
 * The program an AI app runs for Setup's MCP face: the AppImage on Linux, the app on macOS; on Windows never the
 * portable .exe, which unpacks the whole Qixi it carries on every start (an AI app gave up before it answered), but the
 * plain copy Setup keeps (made when this entry is written or Qixi installed).
 */
function setupEntry(): McpEntry {
  if (!app.isPackaged) return { command: process.execPath, args: [app.getAppPath(), "--mcp"] };
  if (portableFolder) return windowsSetupEntry(hostE, join(installPaths(hostE).setupDir, portableFolder.exe));
  // Windows: Setup's face runs as Node, not as the Electron app (core/install.ts windowsSetupEntry, batch 40 q6).
  if (process.platform === "win32") return windowsSetupEntry(hostE, process.execPath);
  return { command: setupProgram(), args: ["--mcp"] };
}

const ctx: SetupContext = processContext({ setupEntry: setupEntry(), resourcesPath: process.resourcesPath, e: hostE });

if (mcpMode) {
  app.dock?.hide();
  // stdout belongs to the MCP protocol: nothing else may print there.
  console.log = console.error;
  void app.whenReady().then(async () => {
    const server = await runMcp(ctx);
    server.server.onclose = () => app.quit();
    process.stdin.on("end", () => app.quit());
  });
} else {
  if (!smoke && !app.requestSingleInstanceLock()) app.quit();
  protocol.registerSchemesAsPrivileged([{ scheme: "qixi-setup", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
  void app.whenReady().then(openWindow);
  app.on("window-all-closed", () => app.quit());
}

// ── The page's files: the HTML, the TypeScript page (types stripped as it's served), Qixi's shared look ──────────────
const UI_CSS = fileURLToPath(import.meta.resolve("@qixi/ui/style.css"));
const UI_PALETTE = fileURLToPath(import.meta.resolve("@qixi/ui/palettes/zhinu.css"));
const FILES: Record<string, string> = {
  "/": join(HERE, "window", "index.html"),
  "/index.html": join(HERE, "window", "index.html"),
  "/app.js": join(HERE, "window", "app.ts"),
  "/ui/style.css": UI_CSS,
  "/ui/palette.css": UI_PALETTE,
};
const TYPES: Record<string, string> = { ".html": "text/html", ".css": "text/css", ".ts": "text/javascript", ".js": "text/javascript" };

function serve(req: Request): Response {
  const file = FILES[new URL(req.url).pathname];
  if (!file) return new Response("not found", { status: 404 });
  let body = readFileSync(file, "utf8");
  if (file.endsWith(".ts")) body = stripTypeScriptTypes(body);
  return new Response(body, { headers: { "content-type": `${TYPES[extname(file)] ?? "text/plain"}; charset=utf-8` } });
}

// ── The plans the page has been shown (the page applies by id only) ──────────────────────────────────────────────
let nextId = 1;
const plans = new Map<string, { kind: "install"; plan: InstallPlan; payload: Payload } | { kind: "connect"; plan: ConnectPlan; setupFace: boolean } | { kind: "uninstall"; opts: UninstallOptions; kbDir: string | null }>();
const keep = (v: Parameters<typeof plans.set>[1]) => {
  const id = `p${nextId++}`;
  plans.set(id, v);
  return id;
};
let picked: Payload | undefined;
/** The designs folder the person picked in the system's dialog (D0525): the page can only choose among the offered ones and this. */
let pickedDesignsDir: string | undefined;

const hooks: Hooks = {
  run: realRunner,
  writeShortcut: (lnk, target, description) => process.platform === "win32" && shell.writeShortcutLink(lnk, "create", { target, description }),
  trash: (p) => shell.trashItem(p),
  setupVersion: SETUP_VERSION,
};

function carried(): Payload | undefined {
  return ctx.carried && !("error" in ctx.carried) ? ctx.carried : undefined;
}

function qixiEntry(): McpEntry | undefined {
  const r = detect(ctx.e).record;
  return r?.mcp && existsSync(r.mcp.command) ? r.mcp : undefined;
}

let win: BrowserWindow | undefined;

/** How long the "newer Qixi?" button waits for GitHub before it says it couldn't reach it. */
const NEWER_WAIT_MS = 15_000;

/** Everything the page may ask for. Anything else is refused. */
const METHODS: Record<string, (a: Record<string, unknown>) => unknown> = {
  status: () => status(ctx),
  startPage: () => (uninstallMode ? "uninstall" : "connect"),
  apps: () => {
    const q = qixiEntry();
    return AI_APPS.map((a) => ({ id: a.id, name: a.name, file: a.file(ctx.e), present: a.present(ctx.e), state: connectState(ctx.e, a, ctx.setupEntry, q) }));
  },
  qixiBridge: () => ({ available: !!qixiEntry() }),
  planConnect: (a) => {
    const which = a.which === "qixi" ? qixiEntry() : ctx.setupEntry;
    if (!which) return { error: "Qixi's own bridge isn't available: install Qixi first." };
    if (!aiApp(String(a.app))) return { error: "No such app" };
    const plan = planConnect(ctx.e, String(a.app) as ConnectPlan["app"], which, a.mode === "remove" ? "remove" : "add");
    return { id: keep({ kind: "connect", plan, setupFace: a.which !== "qixi" }), plan };
  },
  applyConnect: (a) => {
    const p = plans.get(String(a.id));
    if (p?.kind !== "connect") return { ok: false, message: "That change wasn't shown here; look again." };
    plans.delete(String(a.id));
    // Setup's own face on Windows runs the plain copy Setup keeps: make it first (batch 40 q6).
    let kept: string | undefined;
    if (portableFolder && p.setupFace && p.plan.mode === "add" && p.plan.action === "write") {
      try {
        kept = keepSetupFolder(ctx.e, portableFolder);
      } catch (err) {
        return { ok: false, message: `Couldn't keep a copy of Setup for the AI app to run: ${(err as Error).message}` };
      }
    }
    const r = applyConnect(ctx.e, p.plan);
    return kept && r.ok ? { ...r, message: `${r.message} Setup keeps a copy of itself, without the Qixi it carries, for the AI app to run (${dirname(kept)}).` } : r;
  },
  otherLines: (a) => {
    const which = a.which === "qixi" ? qixiEntry() : ctx.setupEntry;
    if (!which) return { error: "Install Qixi first." };
    // Lines to paste into another app name the plain copy of Setup (Windows): it must be there (batch 40 q6).
    if (portableFolder && a.which !== "qixi") {
      try {
        keepSetupFolder(ctx.e, portableFolder);
      } catch (err) {
        return { error: `Couldn't keep a copy of Setup for the AI app to run: ${(err as Error).message}` };
      }
    }
    return otherAppLines(which);
  },
  payload: () => {
    const p = picked ?? carried();
    return p ? { from: picked ? "picked" : "carried", dir: p.dir, manifest: p.manifest } : { error: ctx.carried && "error" in ctx.carried ? ctx.carried.error : "No payload" };
  },
  pickPayload: async () => {
    const r = await dialog.showOpenDialog(win!, { title: "Pick a Qixi payload", properties: ["openFile"], filters: [{ name: "Qixi payload", extensions: ["tar", "gz", "tgz", "zip", "json"] }] });
    const f = r.filePaths[0];
    if (!f) return { cancelled: true };
    // A payload folder's qixi-payload.json, or an archive.
    const got = f.endsWith(".json") ? readPayload(dirname(f)) : await unpackPayloadFile(ctx.e, f, hooks);
    if ("error" in got) return got;
    picked = got;
    clearUnpackedPayloads(ctx.e, got.dir); // an earlier pick's unpacked copy
    for (const [id, v] of plans) if (v.kind === "install" && !existsSync(v.payload.dir)) plans.delete(id);
    return { manifest: got.manifest };
  },
  usePayload: (a) => {
    if (a.which === "carried") picked = undefined;
    return { ok: true };
  },
  pickDesigns: async () => {
    const r = await dialog.showOpenDialog(win!, { title: "Folder for your designs", defaultPath: dirname(designsChoice(ctx.e).options[0]!.dir), properties: ["openDirectory", "createDirectory"] });
    const f = r.filePaths[0];
    if (!f) return { cancelled: true };
    const got = pickedDesigns(ctx.e, f);
    if ("dir" in got) pickedDesignsDir = got.dir;
    return got;
  },
  // "Use at your own risk", before the first plan (Q0590). `install` doesn't ask for it: it is a notice, no condition.
  notice: () => noticeToShow(ctx.e) ?? null,
  noticeSeen: () => {
    try {
      noticeSeen(ctx.e);
    } catch {
      /* shown again next time */
    }
    return { ok: true };
  },
  planInstall: (a) => {
    const payload = picked ?? carried();
    if (!payload) return { error: "There's no Qixi to install: this Setup carries none. Pick a payload file." };
    const offered = designsChoice(ctx.e, pickedDesignsDir).options.find((o) => o.dir === a.designsDir)?.dir;
    const plan = planInstall(ctx.e, payload, { desktopShortcut: a.desktopShortcut === true, ...(offered ? { designsDir: offered } : {}), ...(portableFolder ? { setupFolder: portableFolder } : {}) });
    return { id: keep({ kind: "install", plan, payload }), plan };
  },
  install: async (a) => {
    const p = plans.get(String(a.id));
    if (p?.kind !== "install") return { ok: false, lines: [], error: "That install wasn't shown here; look again." };
    plans.delete(String(a.id));
    const r = await install(ctx.e, p.payload, { acknowledged: a.acknowledged === true, desktopShortcut: a.desktopShortcut === true, designsDir: p.plan.designs.dir, setupProgram: setupProgram(), ...(portableFolder ? { setupFolder: portableFolder } : {}) }, hooks);
    // A picked payload file is cleared once installed (core/install.ts): back to the one Setup carries.
    if (picked && !existsSync(picked.dir)) picked = undefined;
    return r;
  },
  planUninstall: (a) => {
    const opts = { removeDesigns: a.removeDesigns === true, removeSettings: a.removeSettings === true };
    const plan = planUninstall(ctx.e, opts);
    return { id: keep({ kind: "uninstall", opts, kbDir: plan.kbDir }), ...plan };
  },
  // By the shown plan's id only, with the ticks and the knowledge base it showed (fixS).
  uninstall: async (a) => {
    const p = plans.get(String(a.id));
    if (p?.kind !== "uninstall") return { ok: false, lines: [], error: "That uninstall wasn't shown here; look again." };
    plans.delete(String(a.id));
    const r = await uninstall(ctx.e, { ...p.opts, shownKbDir: p.kbDir, runningProgram: setupProgram() }, hooks);
    if (picked && !existsSync(picked.dir)) picked = undefined;
    return r;
  },
  extras: () => extrasState(ctx.e, ctx.run),
  runExtra: (a) => runExtra(ctx.e, String(a.id) as ExtraId, ctx.run, (chunk) => win?.webContents.send("setup:output", chunk)),
  recommendation: () => readRecommend(ctx.e) ?? null,
  dismissRecommend: () => {
    rmSync(recommendFile(ctx.e), { force: true });
    return { ok: true };
  },
  // Asks GitHub, on the person's click only (batch 43 a3). Electron's fetch uses the system's proxy settings.
  newer: () => newerQixi(ctx, (url, init) => net.fetch(url, { ...init, credentials: "omit" }), AbortSignal.timeout(NEWER_WAIT_MS)),
  openLink: (a) => {
    const url = String(a.url);
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { ok: true };
  },
  copy: (a) => {
    clipboard.writeText(String(a.text ?? ""));
    return { ok: true };
  },
  theme: (a) => {
    const t = a.theme;
    if (t === "light" || t === "dark" || t === "system") nativeTheme.themeSource = t;
    return { dark: nativeTheme.shouldUseDarkColors };
  },
};

async function openWindow() {
  protocol.handle("qixi-setup", serve);
  ipcMain.handle("setup:call", async (_e, method: string, args: Record<string, unknown> = {}) => {
    const fn = Object.hasOwn(METHODS, method) ? METHODS[method] : undefined;
    if (!fn) throw new Error(`Setup has no "${method}"`);
    return fn(args ?? {});
  });
  win = new BrowserWindow({
    width: 900, height: 700, minWidth: 560, minHeight: 480, show: !smoke, title: "Qixi Setup", autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: join(HERE, "preload.cjs") },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (ev, url) => {
    if (!url.startsWith("qixi-setup://")) ev.preventDefault();
  });
  // The AI's suggestion (recommend.json) shows as soon as it's written.
  const rec = recommendFile(ctx.e);
  watchFile(rec, { interval: 1000 }, () => win?.webContents.send("setup:recommend", readRecommend(ctx.e) ?? null));
  win.on("closed", () => unwatchFile(rec));
  await win.loadURL("qixi-setup://app/");
  if (smoke) await smokeTest(win);
}

async function smokeTest(w: BrowserWindow) {
  const mode = process.env.QIXI_SETUP_SMOKE_FLOW ?? "";
  // The result also goes to a file (QIXI_SETUP_SMOKE_OUT, batch 39 n5): the Windows portable .exe's wrapper doesn't pass
  // the app's output on.
  const say = (line: string) => {
    console.log(line);
    if (process.env.QIXI_SETUP_SMOKE_OUT) appendFileSync(process.env.QIXI_SETUP_SMOKE_OUT, line + "\n");
  };
  // Installing copies about 1 GB, minutes on a slow Windows runner (0.2.0-beta.2: the 60 s meant for a hung page ended an
  // upgrade there, without a word in the result file). Under the check scripts' own 20 minutes.
  const limit = ["1", "install", "uninstall"].includes(mode) ? 15 * 60_000 : 60_000;
  setTimeout(() => (say(`QIXI_SETUP_SMOKE timed out after ${limit / 1000} s`), app.exit(1)), limit).unref?.();
  const ready = async () => {
    const until = Date.now() + 20_000;
    while (Date.now() < until) {
      if (await w.webContents.executeJavaScript(`!!document.querySelector(".setup-ready")`)) return true;
      await new Promise((r) => setTimeout(r, 200));
    }
    return false;
  };
  const ok = await ready();
  const shots = process.env.QIXI_SETUP_SHOTS;
  const pages = (process.env.QIXI_SETUP_SHOT_PAGES ?? "connect").split(",");
  const out: string[] = [];
  if (ok && shots) {
    mkdirSync(shots, { recursive: true });
    for (const theme of ["light", "dark"] as const) {
      for (const page of pages) {
        await w.webContents.executeJavaScript(`window.qixiSetupShow(${JSON.stringify(page)}, ${JSON.stringify(theme)})`);
        await new Promise((r) => setTimeout(r, 400));
        const img = await w.webContents.capturePage();
        const f = join(shots, `${page}-${theme}.png`);
        writeFileSync(f, img.toPNG());
        out.push(f);
      }
    }
  }
  const text = ok ? String(await w.webContents.executeJavaScript(`document.querySelector(".setup-page:not([hidden]) h2")?.textContent ?? ""`)) : "";
  const flow = ok && ["1", "install", "uninstall"].includes(mode) ? await smokeFlow(w, mode === "1" ? "all" : (mode as "install" | "uninstall")) : "";
  const line = `QIXI_SETUP_SMOKE ${ok && !flow.startsWith("failed") ? "ok" : "failed"} page="${text}"${out.length ? ` shots=${out.length}` : ""}${flow ? ` flow=${flow}` : ""}`;
  say(line);
  app.exit(ok && !flow.startsWith("failed") ? 0 : 1);
}

/**
 * QIXI_SETUP_SMOKE_FLOW=1 (setup-check.sh --flow): click through the window as a person would, on the fake home:
 * Install, connect Claude Code (its ~/.claude.json made by the script), Uninstall keeping designs.
 * QIXI_SETUP_SMOKE_FLOW=install or uninstall (setup-appimage-check.sh, batch 39 n1b): only that click, so the packaged
 * check can start the installed Qixi, and upgrade over an install, in between.
 */
async function smokeFlow(w: BrowserWindow, only: "all" | "install" | "uninstall" = "all"): Promise<string> {
  const js = (s: string) => w.webContents.executeJavaScript(s);
  const waitText = async (sel: string, want: string, ms = 20_000) => {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const t = String(await js(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? ""`));
      if (t.includes(want)) return true;
      await new Promise((r) => setTimeout(r, 200));
    }
    return false;
  };
  const COPYING = 10 * 60_000; // installing and uninstalling move about 1 GB
  const click = (sel: string) => js(`document.querySelector(${JSON.stringify(sel)})?.click(), !!document.querySelector(${JSON.stringify(sel)})`);
  const steps: string[] = [];
  if (only === "uninstall") {
    await js(`window.qixiSetupShow("uninstall", "light")`);
    if (!(await click("#uninstall-go")) || !(await waitText("#uninstall-result", "Removed the Qixi app", COPYING))) return "failed:uninstall";
    return "uninstall";
  }
  await js(`window.qixiSetupShow("install", "light")`);
  // With a stand-in GitHub ($QIXI_GITHUB_API, setup-check.sh --flow): "Is there a newer Qixi?" asks and answers (batch 43 a3).
  if (only === "all" && process.env.QIXI_GITHUB_API) {
    if (!(await click("#newer-ask")) || !(await waitText("#newer-answer", "There is a newer Qixi: 9.0.0")) || !(await waitText("#newer-answer", "Open the release page"))) return "failed:newer";
    steps.push("newer");
  }
  if (only === "all" && !(await waitText("#install-plan", "Use at your own risk"))) return `failed:notice ${steps.join(",")}`;
  await js(`new Promise((ok) => { const until = Date.now() + 10000, look = () => (document.querySelector("#notice-go, #install-go") || Date.now() > until ? ok(0) : setTimeout(look, 50)); look(); })`);
  // Once for these words: an upgrade over an install goes straight to its plan.
  if (await click("#notice-go")) steps.push("notice");
  if (!(await waitText("#install-plan #install-go", "Qixi"))) return `failed:plan ${steps.join(",")}`;
  if (!(await click("#install-go")) || !(await waitText("#install-result", "is in", COPYING))) return `failed:install ${steps.join(",")}`;
  // A refusal also lands in #install-result (and may contain "is in": "payload is incomplete"): say it (batch 40 q5).
  const refused = String(await js(`document.querySelector("#install-result .setup-warn")?.textContent ?? ""`));
  if (refused) return `failed:install ${JSON.stringify(refused.slice(0, 600))}`;
  steps.push("install");
  if (!(await waitText("#status", "is installed"))) return `failed:status ${steps.join(",")}`;
  if (only === "install") return steps.join(",");
  await js(`window.qixiSetupShow("connect", "light")`);
  if (!(await click('[data-app="claude-code"] .setup-actions .mini'))) return `failed:connect-button ${steps.join(",")}`;
  if (!(await waitText('[data-app="claude-code"]', "Make this change"))) return `failed:connect-plan ${steps.join(",")}`;
  await click('[data-app="claude-code"] button.primary');
  if (!(await waitText('[data-app="claude-code"]', "Connected to Qixi Setup"))) return `failed:connect ${steps.join(",")}`;
  steps.push("connect");
  await js(`window.qixiSetupShow("uninstall", "light")`);
  if (!(await click("#uninstall-go")) || !(await waitText("#uninstall-result", "Removed the Qixi app", COPYING))) return `failed:uninstall ${steps.join(",")}`;
  steps.push("uninstall");
  return steps.join(",");
}
