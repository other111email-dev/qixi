/**
 * Finds the person's own Cura (Qixi Q0094): never shipped, never changed. In this order: `QIXI_CURA`, the path the person
 * gave (kept in Qixi's settings folder, slicer.json), then the usual places. An AppImage is one packed file, so what
 * slicing needs of it (the engine, the libraries it brings, the profiles) is unpacked once into Qixi's cache with the
 * AppImage's own `--appimage-extract`; the rest of it, its window above all, never runs.
 *
 * Tried: Cura 5.8.1's AppImage on Linux. The folders of an installed Cura on macOS and Linux are looked in too, untried.
 * Windows: refused in words, as the settings (38 000 characters) are longer than a command line may be there.
 */
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { withoutKbEnv } from "@zhinu/core";
import { type JobOwner, jobs } from "@zhinu/server/jobs";

export interface CuraProgram {
  /** The file or folder found. */
  path: string;
  how: "set" | "given" | "found";
}
/** Ready to slice with. */
export interface CuraReady extends CuraProgram {
  version: string;
  command: string;
  /** Before the engine's own arguments. */
  before: string[];
  resources: string;
  /** The person's settings folder of this version, and their preferences (which printer was last used). */
  settings?: string;
  preferences?: string;
}

/** Why Qixi can't slice on this kind of computer at all, whatever Cura is there; said before anything is looked for or asked. */
export const notHere = (): string | undefined => (process.platform === "win32" ? "Slicing with Cura from Qixi isn't there on Windows yet. Export a 3MF and open it in Cura." : undefined);

const configDir = () => process.env["ZHINU_CONFIG_DIR"] ?? join(homedir(), ".config", "zhinu");
const cacheDir = () => join(process.env["ZHINU_CACHE_DIR"] ?? join(homedir(), ".cache", "zhinu"), "slicers");
const settingsFile = () => join(configDir(), "slicer.json");

export function givenPath(): string | undefined {
  try {
    const f = JSON.parse(readFileSync(settingsFile(), "utf8")) as { path?: unknown };
    return typeof f.path === "string" && f.path ? f.path : undefined;
  } catch { return undefined; }
}
export function keepPath(path: string | null): void {
  if (path === null) return rmSync(settingsFile(), { force: true });
  const p = resolve(path.trim().replace(/^~(?=\/|$)/, homedir()));
  if (!existsSync(p)) throw new Error(`There is no ${p}`);
  if (!appImage(p) && !installed(p)) throw new Error(`${p} isn't a Cura AppImage, nor a folder with CuraEngine and Cura's profiles in it`);
  mkdirSync(configDir(), { recursive: true });
  writeFileSync(settingsFile(), `${JSON.stringify({ schemaVersion: 1, path: p }, null, 2)}\n`);
}

const isFile = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };
const runs = (p: string) => { try { accessSync(p, constants.X_OK); return isFile(p); } catch { return false; } };
const appImage = (p: string) => /\.AppImage$/i.test(p) && isFile(p);
/** "cura" as a word of its own, or behind its maker's name: "Accurate-9.AppImage" isn't one. */
export const isCuraName = (name: string) => /(?:^|[^a-z]|ultimaker)cura(?![a-z])/i.test(name);
const isCura = (name: string) => isCuraName(name) && /\.AppImage$/i.test(name);

/** The engine and the profiles of an installed or unpacked Cura, from its folder or its engine. */
function installed(path: string): { engine: string; resources: string } | undefined {
  const at = isFile(path) ? dirname(path) : path;
  for (const d of [at, join(at, "bin"), join(at, "Contents", "MacOS")]) {
    const engine = join(d, "CuraEngine");
    if (!runs(engine)) continue;
    const resources = [join(d, "share/cura/resources"), join(d, "../share/cura/resources"), join(d, "../Resources/share/cura/resources")].map((r) => resolve(r)).find((r) => existsSync(join(r, "definitions", "fdmprinter.def.json")));
    if (resources) return { engine, resources };
  }
  return undefined;
}

const versionIn = (s: string) => /(\d+)\.(\d+)(?:\.(\d+))?/.exec(s);
const newest = (a: string, b: string) => {
  const x = versionIn(basename(a)) ?? [], y = versionIn(basename(b)) ?? [];
  for (const i of [1, 2, 3]) { const d = Number(y[i] ?? 0) - Number(x[i] ?? 0); if (d) return d; }
  return a.localeCompare(b);
};

export function findCura(): CuraProgram | undefined {
  const set = process.env["QIXI_CURA"];
  // Set to something that isn't there (or to nothing): none, rather than quietly another one.
  if (set !== undefined) return set && existsSync(set) ? { path: set, how: "set" } : undefined;
  const given = givenPath();
  if (given) return existsSync(given) ? { path: given, how: "given" } : undefined;
  const h = homedir(), names = (d: string) => { try { return readdirSync(d); } catch { return []; } };
  const images = [join(h, "Applications"), join(h, "Desktop"), join(h, "Downloads"), join(h, ".local/bin"), "/opt", h].flatMap((d) => names(d).filter(isCura).map((f) => join(d, f))).filter(appImage).sort(newest);
  if (images[0]) return { path: images[0], how: "found" };
  const folders = [
    ...["/Applications", join(h, "Applications")].flatMap((d) => names(d).filter((f) => isCuraName(f) && /\.app$/i.test(f)).map((f) => join(d, f))),
    ...(process.env["PATH"] ?? "").split(delimiter).filter(Boolean), ...names("/opt").filter(isCuraName).map((f) => join("/opt", f)),
  ].filter((d) => installed(d)).sort(newest);
  return folders[0] ? { path: folders[0], how: "found" } : undefined;
}

/** What slicing needs of an AppImage: 75 MB of Cura 5.8.1's 1.2 GB. */
const PARTS = ["CuraEngine", "libArcus*", "libpolyclipping*", "libssl*", "libcrypto*", "runtime/compat/*", ...["definitions", "extruders", "quality", "intent", "variants", "materials"].map((d) => `share/cura/resources/${d}/*`)];
const AT_ONCE = 3;
const UNPACK_MS = 3 * 60_000;

const unpacking = new Map<string, Promise<string>>();
async function unpack(image: string, who: JobOwner): Promise<string> {
  if (!runs(image)) throw new Error(`${image} may not be run as a program yet: allow that in its file properties, or open Cura once`);
  const s = statSync(image), id = createHash("sha256").update(`${image}\n${s.size}\n${s.mtimeMs}\n${PARTS.join()}`).digest("hex").slice(0, 16), to = join(cacheDir(), id);
  if (existsSync(to)) return to;
  const going = unpacking.get(to);
  if (going) return going;
  const work = (async () => {
    mkdirSync(cacheDir(), { recursive: true });
    const tmp = mkdtempSync(join(cacheDir(), ".unpacking-"));
    try {
      const left = [...PARTS];
      const one = async () => {
        for (let p = left.shift(); p; p = left.shift()) {
          const r = await jobs.run({ ...who, kind: "slicer", label: `unpacking ${basename(image)}`, command: image, args: ["--appimage-extract", p], cwd: tmp, timeoutMs: UNPACK_MS, maxBuffer: 1 << 16 }).done;
          if (r.code !== 0) throw new Error(`${basename(image)} couldn't be unpacked: ${r.stderr.trim().slice(-300) || `exit ${r.code}`}`);
        }
      };
      const ends = await Promise.allSettled(Array.from({ length: AT_ONCE }, one));
      const bad = ends.find((e) => e.status === "rejected");
      if (bad) throw bad.reason;
      const root = join(tmp, "squashfs-root");
      if (!installed(root)) throw new Error(`${basename(image)} has no CuraEngine with its profiles where Cura 5.8.1 keeps them`);
      renameSync(root, to);
      // Only the newest two are kept: an older Cura's is unpacked again if it is ever chosen.
      const kept = readdirSync(cacheDir()).filter((d) => /^[0-9a-f]{16}$/.test(d)).map((d) => ({ d, at: statSync(join(cacheDir(), d)).ctimeMs })).sort((a, b) => b.at - a.at);
      for (const k of kept.slice(2)) rmSync(join(cacheDir(), k.d), { recursive: true, force: true });
      return to;
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  })().finally(() => unpacking.delete(to));
  unpacking.set(to, work);
  return work;
}

/** The program with Cura's window: the AppImage itself, the app on a Mac, else what lies beside the engine. */
export function windowOf(path: string): { command: string; before: string[] } | undefined {
  if (appImage(path)) return { command: path, before: [] };
  const app = /^.*\.app(?=\/|$)/i.exec(path)?.[0];
  if (process.platform === "darwin" && app) return { command: "open", before: ["-a", app] };
  const d = isFile(path) ? dirname(path) : path;
  const own = ["UltiMaker-Cura", "Ultimaker-Cura", "cura"].flatMap((n) => [join(d, n), join(d, "bin", n)]).find(runs);
  return own ? { command: own, before: [] } : undefined;
}
/** A part's file for it, outside the knowledge base: the same part's next one takes its place. */
export function fileToOpen(item: string, title: string, bytes: Uint8Array): string {
  const dir = join(cacheDir(), "open", item.replace(/[^\w.-]+/g, "-"));
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${title.replace(/[\\/:*?"<>|\x00-\x1f]+/g, "-").replace(/^[.\s-]+/, "").slice(0, 80) || "part"}.3mf`);
  writeFileSync(file, bytes);
  return file;
}

/** Where the G-code of the last slices waits for Save, outside the knowledge base (slicer.ts). */
export function madeDir(): string {
  const dir = join(cacheDir(), "made");
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Cura's settings folders, for its version: `QIXI_CURA_SETTINGS` (a folder with both in it), else where Cura keeps them. */
function personsSettings(version: string): Pick<CuraReady, "settings" | "preferences"> {
  const own = process.env["QIXI_CURA_SETTINGS"], h = homedir(), v = versionIn(version), mm = v ? `${v[1]}.${v[2]}` : "";
  const [data, config] = own !== undefined ? [own, own]
    : process.platform === "darwin" ? [join(h, "Library/Application Support/cura", mm), join(h, "Library/Application Support/cura", mm)]
    : [join(process.env["XDG_DATA_HOME"] ?? join(h, ".local/share"), "cura", mm), join(process.env["XDG_CONFIG_HOME"] ?? join(h, ".config"), "cura", mm)];
  const prefs = join(config, "cura.cfg");
  return { ...(data && existsSync(join(data, "machine_instances")) ? { settings: data } : {}), ...(existsSync(prefs) ? { preferences: readFileSync(prefs, "utf8") } : {}) };
}

/** A slice's own folder, in the system's temporary one. */
export const SLICE_DIR = "qixi-slice-";
const HOUR = 3_600_000, OPENED_MS = 30 * 24 * HOUR;
const swept = new Set<string>();
/**
 * What a Qixi that was cut off left behind, once per server: half an unpacking and a slice's folder, both longer ago than
 * either may take, the copies made for Cura's window a month ago, and G-code nobody saved. Real folders only: never a link, nor through one.
 */
function sweep(): void {
  const cache = cacheDir();
  if (swept.has(cache)) return;
  swept.add(cache);
  const folder = (p: string) => { try { return lstatSync(p).isDirectory(); } catch { return false; } };
  const names = (p: string) => { try { return readdirSync(p); } catch { return []; } };
  const ours = folder(cache);
  for (const [dir, starts] of [...(ours ? [[cache, ".unpacking-"]] : []), [tmpdir(), SLICE_DIR]] as [string, string][]) {
    for (const p of names(dir).filter((n) => n.startsWith(starts)).map((n) => join(dir, n))) try {
      if (folder(p) && Date.now() - lstatSync(p).mtimeMs > HOUR) rmSync(p, { recursive: true, force: true });
    } catch { /* another person's, or gone meanwhile */ }
  }
  // A slice can be saved only by the Qixi that made it, so what is older than a day is nobody's.
  const made = join(cache, "made");
  if (ours && folder(made)) for (const f of names(made).filter((n) => /^[0-9a-f-]{36}\.gcode$/.test(n)).map((n) => join(made, n))) try {
    const s = lstatSync(f);
    if (s.isFile() && Date.now() - s.mtimeMs > 24 * HOUR) rmSync(f);
  } catch { /* gone meanwhile */ }
  // Only what fileToOpen writes: a part's folder with .3mf files in it. Anything else there isn't Qixi's to remove.
  const open = join(cache, "open");
  if (ours && folder(open)) for (const d of names(open).map((n) => join(open, n)).filter(folder)) {
    for (const f of names(d).filter((n) => n.endsWith(".3mf")).map((n) => join(d, n))) try {
      const s = lstatSync(f);
      if (s.isFile() && Date.now() - s.mtimeMs > OPENED_MS) rmSync(f);
    } catch { /* gone meanwhile */ }
    try { if (!names(d).length) rmdirSync(d); } catch { /* something came into it */ }
  }
}

const versions = new Map<string, string>();
/** Unpacks it when needed and asks the engine for its version, which also shows that it runs here. */
export async function readyCura(p: CuraProgram, who: JobOwner = {}): Promise<CuraReady> {
  const no = notHere();
  if (no) throw new Error(no);
  sweep();
  const image = appImage(p.path), at = installed(image ? await unpack(p.path, who) : p.path);
  if (!at) throw new Error(`${p.path} isn't a Cura that Qixi can slice with: no CuraEngine with Cura's profiles beside it`);
  // The AppImage's engine needs newer libraries than many systems have; it brings them, with their loader.
  const root = dirname(at.engine), loader = join(root, "runtime/compat/lib64/ld-linux-x86-64.so.2");
  const own = image && existsSync(loader);
  const command = own ? loader : at.engine;
  const before = own ? ["--library-path", [root, join(root, "runtime/compat"), join(root, "runtime/compat/lib/x86_64-linux-gnu"), join(root, "runtime/compat/usr/lib/x86_64-linux-gnu")].join(":"), at.engine] : [];
  let version = versions.get(at.engine);
  if (!version) {
    const r = await jobs.run({ ...who, kind: "slicer", label: "asking Cura's engine for its version", command, args: [...before, "help"], timeoutMs: 20_000, env: withoutKbEnv(process.env), maxBuffer: 1 << 16 }).done;
    version = /version (\d+\.\d+(?:\.\d+)?\S*)/.exec(r.stdout + r.stderr)?.[1];
    if (!version) throw new Error(`Cura's engine doesn't run here: ${(r.stderr || r.stdout).trim().slice(-300) || `exit ${r.code}`}`);
    versions.set(at.engine, version);
  }
  return { ...p, version, command, before, resources: at.resources, ...personsSettings(version) };
}
