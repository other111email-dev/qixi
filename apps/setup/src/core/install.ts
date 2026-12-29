/**
 * Install, upgrade, downgrade and uninstall Qixi for one person, no admin rights (Qixi Q0049; the installer plan,
 * point 2). Ben, 2026-12-16: "i want installer be able to detect version, be able to upgrade or downgrade and also
 * to uninstall the app."
 *
 * The payload is a folder (or a .tar / .tar.gz / .zip file the person picks) holding `qixi-payload.json` and the Qixi
 * app (electron-builder's `dir` output, n1b). Setup carries one in its resources.
 *
 * Safety rules (the batch 39 review list):
 * - Setup deletes only what it put there: the app folder at the path `installPaths` gives, its own shortcuts and
 *   Windows uninstall entry, `install.json`, the kept Setup. A record naming any other folder is refused.
 * - Designs (the knowledge base) and Qixi's settings are kept on uninstall unless the person ticks those boxes, and
 *   even then go to the trash (the system's recycle bin), not deleted.
 * - A downgrade across a knowledge-base format change needs the person's explicit "I understand".
 * - Commands run as a program plus arguments, never through a shell (files.ts `Runner`).
 */
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { designsChoice, type DesignsOption, findKb, holdsOtherFiles, kbInfo, rememberDesigns } from "./designs.ts";
import { checkLinks, type LinkList, restoreLinks, unlinkLinksIn } from "./links.ts";
import { isInside, readJson, readText, type Runner, showCommand, writeAtomic } from "./files.ts";
import { installPaths, pathFor, type Platform, PLATFORM_NAMES, qixiConfigDir, type SetupEnv } from "./platform.ts";

export { findKb, isInside };

export const PAYLOAD_MANIFEST = "qixi-payload.json";
export const INSTALL_SCHEMA_VERSION = 1;
/**
 * 2 (batch 39 n5): `links`, the folder links a Windows payload carries as a list (links.ts).
 * 3 (batch 40 q5): `files`, the list of every file of the app, which the install is checked against (`checkAppFiles`).
 * Version 1 and 2 payloads read as before (installed without that check).
 */
export const PAYLOAD_SCHEMA_VERSION = 3;
/** The Windows "Add or remove programs" entry (per user, HKCU: no admin rights). */
export const UNINSTALL_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Qixi";

/** `qixi-payload.json`: what a payload carries (written by the build, n1b). */
export interface PayloadManifest {
  payloadSchemaVersion: number;
  product: "Qixi";
  version: string;
  /** The knowledge-base format this Qixi writes (packages/kb `KB_SCHEMA_VERSION`). */
  kbSchemaVersion?: number;
  platform: Platform;
  arch: string;
  /** The app inside the payload folder, relative (e.g. `app`, or `Qixi.app` on macOS). */
  app: string;
  /** The program to start, relative to the app folder (e.g. `qixi`, `Qixi.exe`, `Contents/MacOS/Qixi`). */
  executable: string;
  /** An icon for the Linux menu entry, relative to the app folder. */
  icon?: string;
  /** Qixi's own MCP bridge, for "switch to Qixi's bridge": `{app}` and `{exe}` are filled in with the installed paths. */
  mcp?: { command: string; args: string[]; env?: Record<string, string> };
  /**
   * Payload format 2: a JSON file in the payload (links.ts `LinkList`) listing the app's folder links, taken out by the
   * build because Windows archives can't keep them. Setup puts them back as junctions when it installs.
   */
  links?: string;
  /**
   * Payload format 3: a text file in the payload listing every file of the app (one path per line, relative to the app
   * folder, with `/`). Setup checks the payload and the installed copy against it, so a file lost on the way (Windows'
   * path limit, batch 40 q5) stops the install with a clear message instead of leaving a Qixi that can't load.
   */
  files?: string;
}

export interface Payload {
  dir: string;
  manifest: PayloadManifest;
}

export interface InstallRecord {
  installSchemaVersion: number;
  product: "Qixi";
  version: string;
  kbSchemaVersion?: number;
  platform: Platform;
  arch: string;
  appDir: string;
  executable: string;
  icon?: string;
  mcp?: { command: string; args: string[]; env?: Record<string, string> };
  installedAt: string;
  updatedAt: string;
  installedBy: string;
  shortcuts: string[];
  uninstallEntry?: string;
  setupCopy?: string;
  history: { action: InstallKind; version: string; from?: string; at: string }[];
}

export type InstallKind = "install" | "upgrade" | "downgrade" | "reinstall";

/** What Setup needs from Electron (or from a test): shortcuts on Windows, the trash, a program runner. */
export interface Hooks {
  run: Runner;
  /** Windows .lnk files (Electron's shell.writeShortcutLink). */
  writeShortcut?: (lnk: string, target: string, description: string) => boolean;
  /** Move to the system's trash (Electron's shell.trashItem); designs and settings never go any other way. */
  trash: (path: string) => Promise<void>;
  now?: () => Date;
  setupVersion?: string;
}

export function readPayload(dir: string): Payload | { error: string } {
  const m = readJson<PayloadManifest>(join(dir, PAYLOAD_MANIFEST));
  if (!m) return { error: `${dir} has no readable ${PAYLOAD_MANIFEST}: not a Qixi payload` };
  if (m.product !== "Qixi" || typeof m.version !== "string" || typeof m.app !== "string" || typeof m.executable !== "string") return { error: `${PAYLOAD_MANIFEST} in ${dir} isn't a Qixi payload manifest` };
  if ((m.payloadSchemaVersion ?? 0) > PAYLOAD_SCHEMA_VERSION) return { error: `This payload needs a newer Setup (payload format ${m.payloadSchemaVersion}, this Setup reads ${PAYLOAD_SCHEMA_VERSION})` };
  // Relative paths only, inside the payload: a manifest can't point Setup at another folder.
  for (const rel of [m.app, m.executable, m.icon, m.links, m.files].filter((x): x is string => typeof x === "string")) {
    if (rel.startsWith("/") || /^[A-Za-z]:/.test(rel) || rel.split(/[\\/]/).includes("..")) return { error: `${PAYLOAD_MANIFEST}: "${rel}" must be a path inside the payload` };
  }
  if (!existsSync(join(dir, m.app))) return { error: `The payload's app folder (${m.app}) is missing in ${dir}` };
  // The app must be a real folder inside the payload, not a link out of it (fixS): a linked app would be installed as
  // that link, and macOS's `xattr -dr` would then clear the download flag on whatever it points at.
  const appPath = join(dir, m.app);
  if (lstatSync(appPath).isSymbolicLink() || !statSync(appPath).isDirectory() || !isInside(realpathSync(dir), realpathSync(appPath))) {
    return { error: `${PAYLOAD_MANIFEST}: the app (${m.app}) must be a folder inside the payload, not a link out of it` };
  }
  // Qixi's own bridge (batch 40 c2): always the installed program ({exe}) on a file inside the installed app ({app}),
  // since Setup writes it into AI apps' settings. Anything else is refused rather than written there.
  if (m.mcp !== undefined) {
    const b = m.mcp;
    // Exactly one argument, the bridge's file under {app}/ (no `--url` or other options pointing it elsewhere), and no
    // environment but ELECTRON_RUN_AS_NODE=1 (no NODE_OPTIONS and the like): batch 40 review rq.
    const okArgs = Array.isArray(b?.args) && b.args.length === 1 && typeof b.args[0] === "string" && /^\{app\}[\\/]/.test(b.args[0]) && !b.args[0].split(/[\\/]/).includes("..") && !b.args[0].includes("{exe}");
    const okEnv = b?.env === undefined || (typeof b.env === "object" && b.env !== null && Object.entries(b.env).every(([k, v]) => k === "ELECTRON_RUN_AS_NODE" && v === "1"));
    if (b?.command !== "{exe}" || !okArgs || !okEnv) return { error: `${PAYLOAD_MANIFEST}: its "mcp" entry must run the installed program ({exe}) on a file inside the app ({app}/…)` };
  }
  if (m.files !== undefined && readText(join(dir, m.files)) === undefined) return { error: `The payload's file list (${m.files}) is missing in ${dir}` };
  if (m.links !== undefined) {
    const list = readJson<LinkList>(join(dir, m.links));
    const bad = list ? checkLinks(list) : [`${m.links} is missing or unreadable`];
    if (bad.length) return { error: `The payload's link list is wrong: ${bad.slice(0, 3).join("; ")}` };
  }
  return { dir, manifest: m };
}

/** The folders Setup unpacks picked payload files into (in its root). */
export const PAYLOAD_DIR_PREFIX = ".payload-";

/**
 * Remove the payload files Setup unpacked, except the one holding `keep` (fixS): each is a whole Qixi, and they used
 * to stay in Setup's folder for good, so uninstall left hundreds of MB behind. Only Setup's own `.payload-*` folders.
 */
export function clearUnpackedPayloads(e: SetupEnv, keep?: string): void {
  const root = installPaths(e).root;
  let names: string[] = [];
  try {
    names = readdirSync(root);
  } catch {
    return;
  }
  for (const n of names) {
    if (!n.startsWith(PAYLOAD_DIR_PREFIX)) continue;
    const d = join(root, n);
    if (keep && (resolve(keep) === resolve(d) || isInside(d, keep))) continue;
    rmSync(d, { recursive: true, force: true });
  }
}

/** Unpack a payload file the person picked into a fresh folder under Setup's root, with the system's own `tar`. */
export async function unpackPayloadFile(e: SetupEnv, file: string, hooks: Hooks): Promise<Payload | { error: string; command?: string }> {
  if (!/\.(tar|tar\.gz|tgz|zip)$/i.test(file)) return { error: "Pick a .tar, .tar.gz, .tgz or .zip payload" };
  if (/\.zip$/i.test(file) && e.platform === "linux") return { error: "On Linux pick a .tar or .tar.gz payload (Linux's tar doesn't read .zip)" };
  const dir = join(installPaths(e).root, `${PAYLOAD_DIR_PREFIX}${(hooks.now?.() ?? new Date()).getTime()}`);
  mkdirSync(dir, { recursive: true });
  const r = await hooks.run("tar", ["-xf", file, "-C", dir], { timeoutMs: 10 * 60_000 });
  if (r.code !== 0) {
    rmSync(dir, { recursive: true, force: true });
    return { error: `Couldn't unpack ${file}: ${(r.stderr || r.stdout).trim().split("\n").pop() ?? ""}`, command: showCommand("tar", ["-xf", file, "-C", dir]) };
  }
  // The manifest at the top, or one folder down (an archive of the folder).
  const top = readPayload(dir);
  if (!("error" in top)) return top;
  const subs = readdirSync(dir).filter((n) => statSync(join(dir, n)).isDirectory());
  if (subs.length === 1) {
    const inner = readPayload(join(dir, subs[0]!));
    if (!("error" in inner)) return inner;
  }
  rmSync(dir, { recursive: true, force: true });
  return top;
}

export function readInstall(e: SetupEnv): InstallRecord | undefined {
  return readJson<InstallRecord>(installPaths(e).installJson);
}

export interface Detected {
  installed: boolean;
  record?: InstallRecord;
  /** An app folder with no install.json (copied by hand, or a half-finished install). */
  unknownApp?: string;
  paths: ReturnType<typeof installPaths>;
}

export function detect(e: SetupEnv): Detected {
  const paths = installPaths(e);
  const record = readInstall(e);
  if (record) return { installed: true, record, paths };
  if (existsSync(paths.appDir)) return { installed: true, unknownApp: paths.appDir, paths };
  return { installed: false, paths };
}

/** Compare two versions (1.2.10 > 1.2.9; 1.0.0-alpha.2 < 1.0.0). Returns -1, 0 or 1. */
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => {
    const [main = "", pre] = v.replace(/^v/, "").split("+")[0]!.split(/-(.*)/s);
    return { main: main.split(".").map((x) => Number.parseInt(x, 10) || 0), pre };
  };
  const x = split(a), y = split(b);
  for (let i = 0; i < Math.max(x.main.length, y.main.length); i++) {
    const d = (x.main[i] ?? 0) - (y.main[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === undefined) return 1;
  if (y.pre === undefined) return -1;
  const xp = x.pre.split("."), yp = y.pre.split(".");
  for (let i = 0; i < Math.max(xp.length, yp.length); i++) {
    const p = xp[i], q = yp[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p) ? Number(p) : undefined, qn = /^\d+$/.test(q) ? Number(q) : undefined;
    if (pn !== undefined && qn !== undefined && pn !== qn) return pn < qn ? -1 : 1;
    if (p !== q) return p < q ? -1 : 1;
  }
  return 0;
}

export interface InstallPlan {
  kind: InstallKind;
  from?: string;
  to: string;
  where: string;
  /** What will happen, in words, shown before the person clicks. */
  steps: string[];
  warnings: string[];
  /** A downgrade across a knowledge-base format change: the person must tick "I understand" first. */
  needsAcknowledge: boolean;
  /** Something stops the install (a payload for another system). */
  blocked?: string;
  /** Where the designs go (D0525): `kept` when a folder is already chosen (never changed), else the one offered or picked. */
  designs: { dir: string; kept: boolean; options: DesignsOption[] };
}

export function planInstall(e: SetupEnv, payload: Payload, opts: { desktopShortcut?: boolean; setupFolder?: SetupFolder; designsDir?: string } = {}): InstallPlan {
  const d = detect(e);
  const m = payload.manifest;
  const from = d.record?.version;
  const cmp = from ? compareVersions(m.version, from) : 1;
  const kind: InstallKind = !d.installed ? "install" : !from ? "reinstall" : cmp > 0 ? "upgrade" : cmp < 0 ? "downgrade" : "reinstall";
  const steps: string[] = [];
  const warnings: string[] = [];
  let blocked: string | undefined;
  if (m.platform !== e.platform) blocked = `This payload is Qixi for ${PLATFORM_NAMES[m.platform] ?? m.platform}; this computer runs ${PLATFORM_NAMES[e.platform]}.`;
  else if (m.arch !== e.arch) warnings.push(`This payload is built for ${m.arch}; this computer is ${e.arch}. It may run slowly (through translation) or not at all.`);
  const p = d.paths;
  const path = pathFor(e);
  steps.push(`${kind === "install" ? "Copy" : "Replace"} the Qixi app ${kind === "install" ? "to" : "in"} ${p.appDir}${from ? ` (now ${from})` : ""} with Qixi ${m.version}.`);
  if (d.unknownApp) warnings.push(`${p.appDir} is there but Setup has no record of installing it; it will be replaced.`);
  if (e.platform === "darwin") steps.push("Clear macOS's download flag on the app, so it opens with a double click.");
  if (e.platform === "linux") steps.push(`Add Qixi to the applications menu (${p.menuShortcut}).`);
  if (e.platform === "win32") {
    steps.push(`Add Qixi to the Start menu${opts.desktopShortcut ? " and the desktop" : ""}.`);
    steps.push(`Keep a copy of Setup in ${p.setupDir}${opts.setupFolder ? " (without the Qixi it carries)" : ""} and list Qixi in "Add or remove programs", so it can be uninstalled from there.`);
  }
  steps.push(`Write ${p.installJson} (what is installed and when).`);
  const choice = designsChoice(e, opts.designsDir);
  const designs = { dir: choice.chosen ?? opts.designsDir ?? choice.options[0]!.dir, kept: !!choice.chosen, options: choice.options };
  if (designs.kept) {
    steps.push(`Your designs stay in ${designs.dir}. Settings and AI connections stay as they are.`);
    if (!existsSync(designs.dir)) warnings.push(`${designs.dir}, the folder for your designs, isn't there now. If it is on another drive, connect that before you start Qixi. If you moved it, write the new place in ${path.join(qixiConfigDir(e), "kb.json")}.`);
  }
  else {
    steps.push(`Keep your designs in ${designs.dir} (written to ${path.join(qixiConfigDir(e), "kb.json")}, so Qixi doesn't ask).`);
    steps.push("Other settings and AI connections stay as they are.");
    if (holdsOtherFiles(e, designs.dir)) warnings.push(`${designs.dir} already holds other files. Qixi leaves them alone and puts its own folders beside them.`);
  }
  // Knowledge-base format: a newer Qixi may have moved the knowledge base on; an older one may not read it.
  const kb = kbInfo(e, designs.dir);
  const atFormat = Math.max(d.record?.kbSchemaVersion ?? 0, kb.kbSchemaVersion ?? 0);
  let needsAcknowledge = false;
  if (m.kbSchemaVersion !== undefined && atFormat > m.kbSchemaVersion) {
    needsAcknowledge = true;
    warnings.push(
      `Qixi ${m.version} writes knowledge-base format ${m.kbSchemaVersion}, but ${kb.kbSchemaVersion !== undefined ? `your knowledge base${kb.dir ? ` (${kb.dir})` : ""} is at format ${kb.kbSchemaVersion}` : `the installed Qixi ${from ?? ""} writes format ${atFormat}`}. ` +
        `An older Qixi may not open it, or may misread it. Before every format change Qixi kept a backup${kb.backups ? ` in ${kb.backups}` : " in your knowledge base's _kb/local/backups folder"}: to go back, restore the backup from before that change.`,
    );
  } else if (kind === "downgrade") warnings.push(`This goes back from Qixi ${from} to ${m.version}.`);
  return { kind, ...(from ? { from } : {}), to: m.version, where: p.appDir, steps, warnings, needsAcknowledge, designs, ...(blocked ? { blocked } : {}) };
}

/** Quote a .desktop `Exec` argument (the Desktop Entry spec: double quotes, with `"`, `` ` ``, `$` and `\` escaped). */
export const desktopExecArg = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `"${s.replace(/(["`$\\])/g, "\\$1")}"`);

export function desktopEntry(exe: string, icon?: string): string {
  // Spaces and specials in Exec are quoted; % must be doubled in Exec (field codes).
  const exec = desktopExecArg(exe).replace(/%/g, "%%");
  return [
    "[Desktop Entry]",
    "Type=Application",
    "Name=Qixi",
    "Comment=Schematic editor and mechanical CAD on one knowledge base",
    `Exec=${exec} %U`,
    ...(icon ? [`Icon=${icon}`] : []),
    "Terminal=false",
    "Categories=Development;Electronics;Engineering;",
    // The words people know it by, as scripts/menu-entry.sh has them (Q0097).
    "Keywords=qixi;七夕;zhinu;zhinü;织女;niulang;牛郎;schematic;circuit;electronics;kicad;pcb;layout;simulation;cad;mechanical;enclosure;step;3d;",
    "StartupWMClass=Qixi",
    "X-Qixi-Setup=1",
    "",
  ].join("\n");
}

export interface InstallOptions {
  /** The person ticked "I understand" for a downgrade across a format change. */
  acknowledged?: boolean;
  desktopShortcut?: boolean;
  /** The designs folder the person was shown (D0525); used only while Qixi has none chosen. */
  designsDir?: string;
  /** Windows: Setup's own program, copied into the install for the uninstall entry. */
  setupProgram?: string;
  /**
   * Windows, Setup run from its portable .exe: the folder it was unpacked into. Setup keeps a plain copy of that folder,
   * without the Qixi it carries, instead of the portable .exe (batch 40 q6, `keepSetupFolder`).
   */
  setupFolder?: SetupFolder;
}

/** Setup's own unpacked folder (Windows portable runs): its program's file name and the parts not to keep (the payload). */
export interface SetupFolder {
  dir: string;
  exe: string;
  skip: string[];
}

/**
 * How an AI app starts Setup's MCP face from a packaged Windows Setup program `exe` (batch 40 q6 round 2): as Node
 * (ELECTRON_RUN_AS_NODE=1) on Setup's own `resources/app/setup/src/mcp-main.ts` (build-setup.sh puts the app in setup/), the way Qixi's own bridge runs, not the
 * Electron app with `--mcp`. The kept copy started with `--mcp` on GitHub's Windows runner exited before it answered
 * (Setup run 50394542785, "Connection closed"); a GUI program's main process is the wrong place for stdio there.
 */
export function windowsSetupEntry(e: SetupEnv, exe: string): { command: string; args: string[]; env: Record<string, string> } {
  const path = pathFor(e);
  return { command: exe, args: [path.join(path.dirname(exe), "resources", "app", "setup", "src", "mcp-main.ts")], env: { ELECTRON_RUN_AS_NODE: "1" } };
}

/**
 * Keep a plain copy of Setup in `<setupDir>` (Windows; batch 40 q6) and return its program. The portable .exe unpacks
 * itself, Setup and the whole Qixi it carries, into %TEMP% on every start and removes that folder when Setup quits
 * (electron-builder 26.18.0 templates/nsis/portable.nsi: `RMDir /r $INSTDIR`, `File /r`, `ExecWait`). An AI app
 * starting it with `--mcp` waited for that whole unpack (GitHub's Windows runner: no answer within 60 s). The copy
 * leaves the carried Qixi out (`skip`), so it starts at once; "Add or remove programs" and AI apps run it. Copied
 * beside the old one and swapped, so a failed copy leaves the old one. Nothing to do when Setup already runs from there.
 */
export function keepSetupFolder(e: SetupEnv, from: SetupFolder): string {
  const path = pathFor(e);
  const p = installPaths(e);
  const exe = path.join(p.setupDir, from.exe);
  if (path.resolve(from.dir) === path.resolve(p.setupDir)) return exe;
  if (!existsSync(path.join(from.dir, from.exe))) throw new Error(`Setup's program isn't in ${from.dir}`);
  const next = `${p.setupDir}.qixi-new`;
  rmSync(next, { recursive: true, force: true });
  mkdirSync(dirname(next), { recursive: true });
  const skip = from.skip.map((x) => path.resolve(x));
  cpSync(from.dir, next, { recursive: true, filter: (src) => !skip.some((k) => path.resolve(src) === k || isInside(k, src)) });
  try {
    rmSync(p.setupDir, { recursive: true, force: true });
  } catch (err) {
    rmSync(next, { recursive: true, force: true });
    throw new Error(`The copy of Setup in ${p.setupDir} is in use (an AI app may be running it): close that app and try again (${(err as Error).message})`);
  }
  renameSync(next, p.setupDir);
  return exe;
}

export interface ActionResult {
  ok: boolean;
  lines: string[];
  error?: string;
}

/** Windows' MAX_PATH (260) less its closing NUL (shipped.ts `WINDOWS_MAX_PATH`). */
export const WINDOWS_MAX_PATH = 259;

export interface AppFilesCheck {
  /** Listed files not in `dir`. */
  missing: string[];
  /** Windows: listed files whose full path under `finalDir` is longer than MAX_PATH allows, longest first. */
  tooLong: { path: string; length: number }[];
}

/**
 * Check a copy of the app against the payload's file list (payload format 3, batch 40 q5): every listed file is in
 * `dir`, and on Windows none would sit deeper than MAX_PATH once the app is at `finalDir` (Node itself copies past the
 * limit, but Qixi's modules then can't be loaded from there).
 */
export function checkAppFiles(dir: string, list: string[], windows: boolean, finalDir: string, pathMod: { join: (...p: string[]) => string }): AppFilesCheck {
  const missing: string[] = [];
  const tooLong: AppFilesCheck["tooLong"] = [];
  for (const rel of list) {
    if (!rel) continue;
    const parts = rel.split("/");
    if (!existsSync(join(dir, ...parts))) missing.push(rel);
    if (windows) {
      const full = pathMod.join(finalDir, ...parts);
      if (full.length > WINDOWS_MAX_PATH) tooLong.push({ path: full, length: full.length });
    }
  }
  tooLong.sort((a, b) => b.length - a.length);
  return { missing, tooLong };
}

const listOf = (payload: Payload): string[] | undefined => {
  const f = payload.manifest.files;
  const t = f === undefined ? undefined : readText(join(payload.dir, f));
  return t === undefined ? undefined : t.split(/\r?\n/).filter(Boolean);
};
const some = (xs: string[]) => `${xs.slice(0, 3).join(", ")}${xs.length > 3 ? ` and ${xs.length - 3} more` : ""}`;

const iso = (h: Hooks) => (h.now?.() ?? new Date()).toISOString();

/** Install, upgrade, downgrade or reinstall from a payload. Only on the person's click (the window), never from the MCP. */
export async function install(e: SetupEnv, payload: Payload, opts: InstallOptions, hooks: Hooks): Promise<ActionResult> {
  const plan = planInstall(e, payload, opts);
  if (plan.blocked) return { ok: false, lines: [], error: plan.blocked };
  if (plan.needsAcknowledge && !opts.acknowledged) return { ok: false, lines: [], error: "This goes back across a knowledge-base format change: tick \"I understand\" first." };
  const p = installPaths(e);
  const path = pathFor(e);
  const m = payload.manifest;
  const lines: string[] = [];
  const before = readInstall(e);
  mkdirSync(p.root, { recursive: true });
  mkdirSync(dirname(p.appDir), { recursive: true });
  const staging = `${p.appDir}.qixi-new`;
  const old = `${p.appDir}.qixi-old`;
  // Payload format 3: the payload must hold every file of the app before anything is touched (batch 40 q5). On Windows a
  // Setup unpacked too deep (its %TEMP%) loses files past the path limit without a word.
  const files = listOf(payload);
  if (files) {
    const c = checkAppFiles(join(payload.dir, m.app), files, e.platform === "win32", p.appDir, path);
    if (c.missing.length) {
      return { ok: false, lines, error: `This Qixi payload is incomplete: ${c.missing.length} of its ${files.length} files are missing in ${join(payload.dir, m.app)} (${some(c.missing)}).${e.platform === "win32" ? " Windows drops files whose full path is longer than 260 characters, and Setup was unpacked into a folder too deep for some of them; please report this." : ""} Nothing was changed.` };
    }
    if (c.tooLong.length) {
      return { ok: false, lines, error: `Qixi's files would be deeper than Windows' 260-character limit in ${p.appDir} (${c.tooLong.length} files, the longest ${c.tooLong[0]!.length} characters: ${c.tooLong[0]!.path}). Your user folder's name is too long for this Qixi; please report it. Nothing was changed.` };
    }
  }
  dropApp(e, staging);
  dropApp(e, old);
  try {
    cpSync(join(payload.dir, m.app), staging, { recursive: true, verbatimSymlinks: true });
    if (m.links) restoreLinks(staging, p.appDir, readJson<LinkList>(join(payload.dir, m.links))!, e.platform === "win32", path);
  } catch (err) {
    dropApp(e, staging);
    return { ok: false, lines, error: `Couldn't copy Qixi to ${dirname(p.appDir)}: ${(err as Error).message}` };
  }
  // The copy is complete (the same list, in the new folder) before it replaces anything.
  if (files) {
    const c = checkAppFiles(staging, files, false, p.appDir, path);
    if (c.missing.length) {
      dropApp(e, staging);
      return { ok: false, lines, error: `The copy of Qixi in ${staging} is incomplete: ${c.missing.length} of ${files.length} files didn't arrive (${some(c.missing)}). The Qixi you had is unchanged.` };
    }
    lines.push(`Checked: all ${files.length} files of Qixi ${m.version} are in place.`);
  }
  // Swap: the old app aside, the new one in, then the old one removed. A failure puts the old one back.
  try {
    if (existsSync(p.appDir)) renameSync(p.appDir, old);
  } catch (err) {
    rmSync(staging, { recursive: true, force: true });
    return { ok: false, lines, error: `Couldn't replace ${p.appDir} (is Qixi still open? Close it and try again): ${(err as Error).message}` };
  }
  try {
    renameSync(staging, p.appDir);
  } catch (err) {
    if (existsSync(old)) renameSync(old, p.appDir);
    dropApp(e, staging);
    return { ok: false, lines, error: `Couldn't put the new Qixi in place: ${(err as Error).message}` };
  }
  // The old app's junctions (Windows) point into the new one now: never removed through them.
  dropApp(e, old);
  lines.push(`Qixi ${m.version} is in ${p.appDir}.`);
  const exe = path.join(p.appDir, ...m.executable.split(/[\\/]/));
  const icon = m.icon ? path.join(p.appDir, ...m.icon.split(/[\\/]/)) : undefined;
  const shortcuts: string[] = [];
  if (e.platform === "darwin") {
    const r = await hooks.run("xattr", ["-dr", "com.apple.quarantine", p.appDir]);
    lines.push(r.code === 0 ? "Cleared macOS's download flag, so Qixi opens with a double click." : `Couldn't clear macOS's download flag (${r.stderr.trim()}): the first time, open Qixi with right-click → Open.`);
  }
  if (e.platform === "linux" && p.menuShortcut) {
    writeAtomic(p.menuShortcut, desktopEntry(exe, icon), 0o644);
    shortcuts.push(p.menuShortcut);
    lines.push(`Added Qixi to the applications menu (${p.menuShortcut}).`);
  }
  let uninstallEntry: string | undefined;
  let setupCopy: string | undefined;
  if (e.platform === "win32") {
    for (const lnk of [p.menuShortcut, opts.desktopShortcut ? p.desktopShortcut : undefined]) {
      if (!lnk) continue;
      mkdirSync(dirname(lnk), { recursive: true });
      if (hooks.writeShortcut?.(lnk, exe, "Qixi")) shortcuts.push(lnk);
      else lines.push(`Couldn't make the shortcut ${lnk}.`);
    }
    if (shortcuts.length) lines.push(`Added ${shortcuts.length === 1 ? "a shortcut" : "shortcuts"}: ${shortcuts.join(", ")}.`);
    if (opts.setupFolder) {
      try {
        setupCopy = keepSetupFolder(e, opts.setupFolder);
      } catch (err) {
        lines.push(`Couldn't keep a copy of Setup: ${(err as Error).message}`);
      }
    } else if (opts.setupProgram && existsSync(opts.setupProgram)) {
      setupCopy = path.join(p.setupDir, "Qixi Setup.exe");
      if (path.resolve(opts.setupProgram) !== path.resolve(setupCopy)) {
        mkdirSync(p.setupDir, { recursive: true });
        cpSync(opts.setupProgram, setupCopy);
      }
    }
    if (setupCopy) {
      const reg = (name: string, type: string, data: string) => hooks.run("reg", ["add", UNINSTALL_KEY, "/v", name, "/t", type, "/d", data, "/f"]);
      const results = await Promise.all([
        reg("DisplayName", "REG_SZ", "Qixi"),
        reg("DisplayVersion", "REG_SZ", m.version),
        reg("InstallLocation", "REG_SZ", p.appDir),
        reg("DisplayIcon", "REG_SZ", exe),
        reg("UninstallString", "REG_SZ", `"${setupCopy}" --uninstall`),
        reg("NoModify", "REG_DWORD", "1"),
        reg("NoRepair", "REG_DWORD", "1"),
      ]);
      if (results.every((r) => r.code === 0)) {
        uninstallEntry = UNINSTALL_KEY;
        lines.push('Listed Qixi in "Add or remove programs".');
      } else lines.push(`Couldn't list Qixi in "Add or remove programs" (${results.find((r) => r.code !== 0)?.stderr.trim()}); uninstall from Setup instead.`);
    } else lines.push('Setup\'s own program wasn\'t found, so Qixi isn\'t listed in "Add or remove programs"; uninstall from Setup instead.');
  }
  const at = iso(hooks);
  const record: InstallRecord = {
    installSchemaVersion: INSTALL_SCHEMA_VERSION,
    product: "Qixi",
    version: m.version,
    ...(m.kbSchemaVersion !== undefined ? { kbSchemaVersion: m.kbSchemaVersion } : {}),
    platform: e.platform,
    arch: m.arch,
    appDir: p.appDir,
    executable: exe,
    ...(icon ? { icon } : {}),
    ...(m.mcp ? { mcp: resolveMcp(m.mcp, p.appDir, exe) } : {}),
    installedAt: before?.installedAt ?? at,
    updatedAt: at,
    installedBy: `Qixi Setup ${hooks.setupVersion ?? ""}`.trim(),
    shortcuts,
    ...(uninstallEntry ? { uninstallEntry } : {}),
    ...(setupCopy ? { setupCopy } : {}),
    history: [...(before?.history ?? []), { action: plan.kind, version: m.version, ...(plan.from ? { from: plan.from } : {}), at }],
  };
  writeAtomic(p.installJson, `${JSON.stringify(record, null, 2)}\n`);
  // A payload file the person picked was unpacked into Setup's folder: it has been copied in, so it goes (fixS).
  if (isInside(p.root, payload.dir)) clearUnpackedPayloads(e);
  if (plan.designs.kept) lines.push(`Your designs (${plan.designs.dir}), settings and AI connections are as they were.`);
  else {
    try {
      rememberDesigns(e, plan.designs.dir, hooks.now?.());
      lines.push(`Your designs go in ${plan.designs.dir}. A connected AI app can start using Qixi right away.`);
    } catch (err) {
      lines.push(`Couldn't set ${plan.designs.dir} as the folder for your designs (${(err as Error).message}). Qixi will ask where to keep them when it first starts: open it once before asking your AI app.`);
    }
  }
  return { ok: true, lines };
}

function resolveMcp(mcp: NonNullable<PayloadManifest["mcp"]>, app: string, exe: string): NonNullable<PayloadManifest["mcp"]> {
  const fill = (s: string) => s.replaceAll("{app}", app).replaceAll("{exe}", exe);
  return { command: fill(mcp.command), args: mcp.args.map(fill), ...(mcp.env ? { env: Object.fromEntries(Object.entries(mcp.env).map(([k, v]) => [k, fill(v)])) } : {}) };
}

export interface UninstallOptions {
  /** Ticked: move the knowledge base (designs) to the trash. */
  removeDesigns?: boolean;
  /** Ticked: move Qixi's settings folder (with its Python environment) to the trash. */
  removeSettings?: boolean;
  /** The program running this uninstall (Windows: if it is the kept copy, it is removed after Setup quits). */
  runningProgram?: string;
  /**
   * The knowledge base the person was shown (planUninstall's `kbDir`; the window passes it). If designs are ticked and
   * the knowledge base found now is another one, nothing is changed (fixS).
   */
  shownKbDir?: string | null;
}

/**
 * Why a folder must not go to the trash as "your designs" or "Qixi's settings" (fixS), or undefined when it may.
 * $ZHINU_KB, kb.json and $ZHINU_CONFIG_DIR can name any folder (`~` itself, the Desktop): Setup trashes only a
 * folder that is not the filesystem's top, the home folder or a folder holding it, nor Setup's own; designs also need
 * the knowledge base's `_kb` folder in it.
 */
export function trashProblem(e: SetupEnv, dir: string, kind: "designs" | "settings"): string | undefined {
  const d = resolve(dir);
  const home = resolve(e.home);
  if (d === resolve(d, "..") || d === home || isInside(d, home)) return `${dir} is ${d === home ? "your home folder" : "a folder holding your home folder"}`;
  const root = installPaths(e).root;
  if (d === resolve(root) || isInside(d, root) || isInside(root, d)) return `${dir} is Setup's own folder`;
  if (kind === "designs" && !existsSync(join(d, "_kb"))) return `${dir} has no _kb folder, so it isn't a knowledge base`;
  return undefined;
}

export function planUninstall(e: SetupEnv, opts: UninstallOptions = {}): { steps: string[]; keeps: string[]; blocked?: string; kbDir: string | null } {
  const d = detect(e);
  const kb = findKb(e);
  const kbDir = kb.dir ?? null;
  if (!d.installed) return { steps: [], keeps: [], blocked: "Qixi isn't installed (Setup found nothing to remove).", kbDir };
  const p = d.paths;
  const steps = [`Remove the Qixi app (${p.appDir}).`];
  for (const s of d.record?.shortcuts ?? []) steps.push(`Remove the shortcut ${s}.`);
  if (d.record?.uninstallEntry) steps.push('Remove Qixi from "Add or remove programs".');
  if (d.record?.setupCopy) steps.push(`Remove the copy of Setup kept in ${p.setupDir}.`);
  steps.push(`Remove ${p.installJson}.`);
  const keeps: string[] = [];
  const designsWhy = opts.removeDesigns && kb.dir ? trashProblem(e, kb.dir, "designs") : undefined;
  if (opts.removeDesigns && kb.dir && !designsWhy) steps.push(`Move your designs (the knowledge base, ${kb.dir}) to the trash.`);
  else keeps.push(kb.dir ? `Your designs (the knowledge base, ${kb.dir}) are kept${designsWhy ? `: Setup won't move them, because ${designsWhy}` : ""}.` : "Your designs are kept.");
  const cfg = qixiConfigDir(e);
  const settingsWhy = opts.removeSettings && existsSync(cfg) ? trashProblem(e, cfg, "settings") : undefined;
  if (opts.removeSettings && existsSync(cfg) && !settingsWhy) steps.push(`Move Qixi's settings (${cfg}, with its Python environment) to the trash.`);
  else keeps.push(`Qixi's settings (${cfg}) are kept${settingsWhy ? `: Setup won't move them, because ${settingsWhy}` : ""}.`);
  keeps.push("AI apps you connected keep their Qixi entry until you remove it on the Connect your AI page.");
  return { steps, keeps, kbDir };
}

/**
 * Removes an app folder Setup made (the app, or its staged or set-aside copy). On Windows the folder links it holds are
 * junctions with absolute targets, which a recursive removal must never follow: they are taken out first (fixS2).
 */
function dropApp(e: SetupEnv, dir: string): void {
  if (e.platform === "win32") unlinkLinksIn(dir);
  rmSync(dir, { recursive: true, force: true });
}

/** Uninstall: only on the person's click in the window. Designs and settings only when ticked, and to the trash. */
export async function uninstall(e: SetupEnv, opts: UninstallOptions, hooks: Hooks): Promise<ActionResult> {
  const plan = planUninstall(e, opts);
  if (plan.blocked) return { ok: false, lines: [], error: plan.blocked };
  const p = installPaths(e);
  const path = pathFor(e);
  const record = readInstall(e);
  // Never delete a folder the record names unless it is where Setup puts Qixi.
  if (record && path.resolve(record.appDir) !== path.resolve(p.appDir)) return { ok: false, lines: [], error: `install.json names ${record.appDir}, not ${p.appDir}: Setup only removes what it installed. Nothing was changed.` };
  const lines: string[] = [];
  const kb = findKb(e);
  if (opts.removeDesigns && opts.shownKbDir !== undefined && (kb.dir ?? null) !== opts.shownKbDir) {
    return { ok: false, lines: [], error: `The knowledge base Setup finds now (${kb.dir ?? "none"}) isn't the one it showed (${opts.shownKbDir ?? "none"}). Nothing was changed: look again.` };
  }
  for (const s of record?.shortcuts ?? []) {
    const own = s === p.menuShortcut || s === p.desktopShortcut;
    if (!own) {
      lines.push(`Left ${s} (not a shortcut Setup makes).`);
      continue;
    }
    if (s.endsWith(".desktop") && !(readText(s) ?? "").includes("X-Qixi-Setup=1")) {
      lines.push(`Left ${s} (changed since Setup made it).`);
      continue;
    }
    rmSync(s, { force: true });
    lines.push(`Removed the shortcut ${s}.`);
  }
  if (record?.uninstallEntry === UNINSTALL_KEY) {
    const r = await hooks.run("reg", ["delete", UNINSTALL_KEY, "/f"]);
    lines.push(r.code === 0 ? 'Removed Qixi from "Add or remove programs".' : `Couldn't remove the "Add or remove programs" entry: ${r.stderr.trim()}`);
  }
  try {
    dropApp(e, p.appDir);
    lines.push(`Removed the Qixi app (${p.appDir}).`);
  } catch (err) {
    return { ok: false, lines, error: `Couldn't remove ${p.appDir} (is Qixi still open? Close it and try again): ${(err as Error).message}` };
  }
  // Setup's leftovers in its own folder: unpacked payload files and a staged or set-aside app from a stopped install.
  clearUnpackedPayloads(e);
  for (const left of [`${p.appDir}.qixi-new`, `${p.appDir}.qixi-old`]) dropApp(e, left);
  let trashedDesigns = false;
  let trashedSettings = false;
  if (opts.removeDesigns && kb.dir && existsSync(kb.dir) && !trashProblem(e, kb.dir, "designs")) {
    await hooks.trash(kb.dir);
    trashedDesigns = true;
    lines.push(`Moved your designs (${kb.dir}) to the trash.`);
  }
  const cfg = qixiConfigDir(e);
  if (opts.removeSettings && existsSync(cfg) && !trashProblem(e, cfg, "settings")) {
    await hooks.trash(cfg);
    trashedSettings = true;
    lines.push(`Moved Qixi's settings (${cfg}) to the trash.`);
  }
  rmSync(p.installJson, { force: true });
  let leftSetup = false;
  if (existsSync(p.setupDir)) {
    const running = opts.runningProgram && path.resolve(path.dirname(opts.runningProgram)) === path.resolve(p.setupDir);
    if (running && e.platform === "win32") {
      // A running program can't delete itself on Windows: a hidden PowerShell removes the folder once Setup has quit.
      // The path goes in through the environment, so it is never parsed as command text.
      await hooks.run("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", "Start-Process -WindowStyle Hidden powershell.exe -ArgumentList '-NoProfile','-Command','Start-Sleep 5; Remove-Item -LiteralPath $env:QIXI_SETUP_REMOVE -Recurse -Force; Remove-Item -LiteralPath $env:QIXI_SETUP_ROOT -Force -ErrorAction SilentlyContinue'"], { env: { QIXI_SETUP_REMOVE: p.setupDir, QIXI_SETUP_ROOT: p.root } });
      leftSetup = true;
      lines.push("The copy of Setup removes itself once this window closes.");
    } else {
      rmSync(p.setupDir, { recursive: true, force: true });
      lines.push(`Removed the copy of Setup (${p.setupDir}).`);
    }
  }
  if (!leftSetup) {
    try {
      // Only if empty: anything else in it isn't Setup's to delete.
      if (existsSync(p.root) && readdirSync(p.root).length === 0) rmdirSync(p.root);
    } catch {
      /* left as is */
    }
  }
  lines.push(...plan.keeps.filter((k) => !(trashedDesigns && k.startsWith("Your designs")) && !(trashedSettings && k.startsWith("Qixi's settings"))));
  return { ok: true, lines };
}
