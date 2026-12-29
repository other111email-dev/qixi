/**
 * The ngspice runner (D0098, bundling: Q0048): runs ngspice as a separate
 * program. Qixi ships its own copy (Q0048); the person's own install is used
 * when they point at it or when no copy ships with this build.
 *
 * Ways in, tried in this order:
 * 1. $ZHINU_NGSPICE (a program the person chose), in batch mode (`ngspice -b deck.cir`).
 * 2. Qixi's own copy (bundledNgspiceHome): <home>/bin/ngspice, its code models in
 *    <home>/lib/ngspice, started with a spinit Qixi writes (bundledSpinit).
 * 3. `ngspice` on the PATH.
 * 4. The ngspice shared library ($ZHINU_LIBNGSPICE, else the usual places;
 *    KiCad installs one) driven by ngspice-shared.py with the system Python
 *    (standard library only). Still a separate process.
 *
 * Either way the deck's .control section runs the analyses and writes ASCII
 * raw files, which sim-raw.ts reads. Offline; nothing is downloaded.
 *
 * Nothing here starts a program: box.ts does, in a sandbox on Linux (Q0095).
 * Runs go through the job runner (D0251): each shows as a job while it runs,
 * can be stopped with jobs.cancel, and a stop or a crash comes back as an
 * error to the caller.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { DIGITAL_FILE, type Element, parseRaw, type RawPlot, type Solver, spiceDeck } from "@zhinu/core";
import { programFolder } from "../fence.ts";
import { JobError, type JobOwner } from "../jobs.ts";
import { askNgspice, askPython, boxNeeded, boxState, NO_BOX, OPEN, startNgspice } from "./box.ts";
import { deckFiles } from "./included.ts";

export interface NgspiceInfo {
  available: boolean;
  /** "ngspice-43", when found. */
  version?: string;
  via?: "program" | "shared library";
  /** The program or library used. */
  path?: string;
  /** True when it is Qixi's own copy (Q0048). */
  bundled?: boolean;
  /** How to install it, when it isn't found (for this OS); on a server whose sandbox doesn't work, that. */
  install?: string;
  /** Linux: whether it runs in the sandbox (Q0095). */
  sandbox?: boolean;
}

const HELPER = join(import.meta.dirname, "ngspice-shared.py");

const LIBS: Record<string, string[]> = {
  linux: ["libngspice.so.0", "libngspice.so", "/usr/lib/x86_64-linux-gnu/libngspice.so.0", "/usr/lib/libngspice.so.0", "/usr/local/lib/libngspice.so", "/usr/lib64/libngspice.so.0"],
  darwin: ["/opt/homebrew/lib/libngspice.dylib", "/usr/local/lib/libngspice.dylib", "/Applications/KiCad/KiCad.app/Contents/Frameworks/libngspice.dylib"],
  win32: ["ngspice.dll", "C:\\Program Files\\KiCad\\9.0\\bin\\ngspice.dll", "C:\\Spice64_dll\\dll-vs\\ngspice.dll"],
};

export function installHint(platform = process.platform): string {
  switch (platform) {
    case "darwin":
      return "Install ngspice with Homebrew: brew install ngspice (or install KiCad 9, which brings the ngspice library). Then press Check again.";
    case "win32":
      return "Download ngspice for Windows from https://ngspice.sourceforge.io/download.html and put ngspice.exe on your PATH (or set ZHINU_NGSPICE to it). Then press Check again.";
    default:
      return "Install ngspice from your package manager, e.g. sudo apt install ngspice (Debian, Ubuntu) or sudo dnf install ngspice (Fedora). Or set ZHINU_NGSPICE to the ngspice program. Then press Check again.";
  }
}

const versionOf = (text: string) => text.match(/ngspice[- ]?(\d+(?:\.\d+)?)/i)?.[1];

/** The folder name of a bundled copy for a system: linux-x64, win32-x64, darwin-arm64 … */
export const ngspicePlatform = (platform: string = process.platform, arch: string = process.arch) => `${platform}-${arch}`;

/**
 * Where Qixi's own ngspice is (Q0048), if this build has one: a folder with
 * bin/ngspice (bin/ngspice_con.exe on Windows) and lib/ngspice/*.cm. Looked for in
 * $ZHINU_NGSPICE_HOME, then the packaged app's resources (<resources>/ngspice),
 * then a source checkout's vendor/ngspice/<platform>-<arch> (scripts/stage-ngspice.sh).
 */
export function bundledNgspiceHome(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, arch: string = process.arch): string | undefined {
  const resources = (process as { resourcesPath?: string }).resourcesPath;
  const candidates = env["ZHINU_NGSPICE_HOME"]
    ? [env["ZHINU_NGSPICE_HOME"]]
    : [...(resources ? [join(resources, "ngspice")] : []), resolve(import.meta.dirname, "../../../../vendor/ngspice", ngspicePlatform(platform, arch))];
  return candidates.find((h) => existsSync(bundledProgram(h, platform)));
}

/** The program inside a bundled copy (the console build on Windows: batch mode writes to stdout). */
export const bundledProgram = (home: string, platform: string = process.platform) => join(home, "bin", platform === "win32" ? "ngspice_con.exe" : "ngspice");

/**
 * The spinit for a bundled copy (Q0048): ngspice's own (src/spinit.in, ngspice 47) loads its code
 * models from paths fixed when it was built (C:/Spice64/… on Windows), so Qixi writes one naming the
 * copy's own lib/ngspice/*.cm with full paths, and starts ngspice with SPICE_SCRIPTS pointing at it
 * (src/misc/ivars.c: SPICE_SCRIPTS overrides <SPICE_LIB_DIR>/scripts). OSDI stays off, as in ngspice's
 * spinit: Zhinü loads compiled Verilog-A models itself (pre_osdi, D0132).
 */
export function spinitText(cmFiles: string[]): string {
  return [
    "* Qixi's spinit for its own ngspice (Q0048), written from ngspice's src/spinit.in",
    "alias exit quit",
    "alias acct rusage all",
    "set x11lineararcs",
    "set num_threads=8",
    "unset osdi_enabled",
    "if $?xspice_enabled",
    ...cmFiles.map((f) => ` codemodel ${f.replace(/\\/g, "/")}`),
    "end",
    "",
  ].join("\n");
}

/** Write the spinit for a bundled copy (once per copy) and return its folder, for SPICE_SCRIPTS. */
function bundledSpinit(home: string): string {
  const libDir = join(home, "lib", "ngspice");
  const cms = existsSync(libDir) ? readdirSync(libDir).filter((f) => f.endsWith(".cm")).sort().map((f) => join(libDir, f)) : [];
  const text = spinitText(cms);
  const dir = join(tmpdir(), `zhinu-ngspice-scripts-${Buffer.from(home).toString("base64url").slice(-40)}`);
  const file = join(dir, "spinit");
  if (!existsSync(file) || readFileSync(file, "utf8") !== text) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, text);
  }
  return dir;
}

/** What a run of this ngspice needs in its environment: a bundled copy gets its spinit (Q0048). */
export function ngspiceEnv(info: NgspiceInfo): { SPICE_LIB_DIR: string; SPICE_SCRIPTS: string } | undefined {
  if (!info.bundled || !info.path) return undefined;
  const home = resolve(info.path, "..", "..");
  return { SPICE_LIB_DIR: join(home, "share", "ngspice"), SPICE_SCRIPTS: bundledSpinit(home) };
}

/** A program by its full path: the sandbox shows the folder it is really in. */
const onPath = (bin: string): string | undefined => (isAbsolute(bin) ? bin : bin.includes("/") ? resolve(bin) : (process.env["PATH"] ?? "").split(delimiter).filter(isAbsolute).map((d) => join(d, bin)).find((p) => existsSync(p)));

/**
 * Ask a program its version: in the sandbox, and on a person's own computer outside it when it doesn't run there (one that
 * needs libraries from a folder of its own). `sandbox` says which it was; runs then go the same way.
 */
async function ask(argv: string[], own: string[], timeoutMs: number, env?: NodeJS.ProcessEnv, good: (out: string) => boolean = () => true): Promise<{ out: string; sandbox: boolean } | undefined> {
  const box = await boxState();
  for (const inBox of box.works ? (box.needed ? [true] : [true, false]) : [false]) {
    const r = await askNgspice({ argv, own, timeoutMs, ...(env ? { env } : {}) }, inBox);
    const out = `${r.stdout}\n${r.stderr}`;
    if (r.code === 0 && good(out)) return { out, sandbox: inBox };
  }
  return undefined;
}

async function tryProgram(bin: string, env?: NodeJS.ProcessEnv): Promise<NgspiceInfo | undefined> {
  const path = process.platform === "win32" ? bin : onPath(bin);
  const r = path ? await ask([path, "--version"], Object.values(env ?? {}).filter((x): x is string => !!x), 10_000, env) : undefined;
  if (!r) return undefined;
  const v = versionOf(r.out);
  return { available: true, via: "program", path: path!, version: v ? `ngspice-${v}` : "ngspice", ...(process.platform === "linux" ? { sandbox: r.sandbox } : {}) };
}

/** A Python for ngspice's library, and the folders it reads itself from. */
interface Py { path: string; dirs: string[] }
const PY = "import ctypes,json,os,sys;print(json.dumps([sys.version_info[0],sys.executable]+[os.path.realpath(p) for p in {sys.prefix,sys.base_prefix,sys.exec_prefix} if p]))";
async function python(): Promise<Py | undefined> {
  for (const p of process.platform === "win32" ? ["python", "py"] : ["python3", "python"]) {
    const path = process.platform === "win32" ? p : onPath(p);
    if (!path) continue;
    // Not ngspice, and a fixed line: outside, where it can say which folders the sandbox has to show.
    const r = await askPython([path, "-I", "-c", PY]);
    try {
      const [version, exe, ...dirs] = JSON.parse(r) as [number, string, ...string[]];
      if (version === 3) return { path: process.platform === "win32" ? p : exe || path, dirs };
    } catch {
      // next
    }
  }
  return undefined;
}

async function tryLibrary(lib: string, py: Py): Promise<NgspiceInfo | undefined> {
  if (lib.includes("/") || lib.includes("\\") ? !existsSync(lib) : false) return undefined;
  const r = await ask([py.path, "-I", HELPER, lib, "version"], libraryReads(lib, py), 15_000, undefined, (out) => !!versionOf(out));
  return r ? { available: true, via: "shared library", path: lib, version: `ngspice-${versionOf(r.out)}`, ...(process.platform === "linux" ? { sandbox: r.sandbox } : {}) } : undefined;
}
const libraryReads = (lib: string, py: Py) => [HELPER, ...py.dirs, ...(isAbsolute(lib) ? [lib, dirname(lib), programFolder(lib)] : [])];

/** What to say when it can't run: not there, or a server without its sandbox. */
export const noNgspice = (info: NgspiceInfo): string => (info.sandbox === false && boxNeeded() ? info.install! : `ngspice isn't installed. ${info.install ?? ""}`.trim());

let cached: { at: number; info: NgspiceInfo; py?: Py } | undefined;

/** Find ngspice (cached for a minute; `fresh` looks again, e.g. after installing it). */
export async function findNgspice(fresh = false): Promise<NgspiceInfo> {
  if (!fresh && cached && Date.now() - cached.at < 60_000) return cached.info;
  const env = process.env;
  let info: NgspiceInfo | undefined;
  let py: Py | undefined;
  const box = await boxState(fresh);
  if (box.needed && !box.works) return { available: false, install: NO_BOX(box.why), sandbox: false };
  if (env["ZHINU_NGSPICE"] !== "none") {
    if (env["ZHINU_NGSPICE"]) info = await tryProgram(env["ZHINU_NGSPICE"]);
    const home = info ? undefined : bundledNgspiceHome(env);
    if (home) {
      const bin = bundledProgram(home);
      const found = await tryProgram(bin, ngspiceEnv({ available: true, bundled: true, path: bin }));
      if (found) info = { ...found, bundled: true };
    }
    if (!info) info = await tryProgram("ngspice");
  }
  if (!info && env["ZHINU_LIBNGSPICE"] !== "none") {
    py = await python();
    if (py) {
      for (const lib of env["ZHINU_LIBNGSPICE"] ? [env["ZHINU_LIBNGSPICE"]] : (LIBS[process.platform] ?? [])) {
        info = await tryLibrary(lib, py);
        if (info) break;
      }
    }
  }
  const result = info ?? { available: false, install: installHint() };
  cached = { at: Date.now(), info: result, ...(py ? { py } : {}) };
  return result;
}

export interface NgspiceOutput {
  plots: RawPlot[];
  /** ngspice's messages. */
  log: string;
}

/** ngspice ≥ 39 knows `.probe alli` (all device currents); older ones only give source currents. */
export const probesCurrents = (version?: string) => Number(version?.match(/(\d+)/)?.[1] ?? 0) >= 39;

/**
 * Run a deck (SPICE text ending in .end) with control commands. Each entry of
 * `runs` is a list of commands (e.g. ["alter R5 = 2k", "op"]); after each, all
 * vectors are written to one raw file, read back in order.
 */
export async function runNgspice(deck: string, runs: string[][], opts: { timeoutMs?: number; osdi?: string[]; saveAll?: { devices: string[] }; job?: JobOwner } = {}): Promise<NgspiceOutput> {
  const info = await findNgspice();
  if (!info.available) throw new Error(noNgspice(info));
  const dir = await mkdtemp(join(tmpdir(), "zhinu-ngspice-"));
  try {
    const raw = join(dir, "out.raw");
    const body = deck.replace(/\n\.end\s*$/i, "\n");
    const control = [
      ".control",
      "set filetype=ascii",
      "set appendwrite",
      "set noaskquit",
      // Compiled Verilog-A models (D0122): pre_ commands run before the circuit is read.
      ...(opts.osdi ?? []).map((f, i) => `pre_osdi ${pathWithoutSpaces(f, dir, i)}`),
      ...runs.flatMap((cmds) => [...cmds, "write out.raw all"]),
      ...(info.via === "program" ? ["quit"] : []),
      ".endc",
    ];
    // Save all (D0123): every node (sub-circuits' insides too) and every device current; ngspice < 39 has no .probe alli, so name the two-terminal devices' currents.
    const saveAll = opts.saveAll ? (probesCurrents(info.version) ? [".save all"] : [`.save all ${opts.saveAll.devices.filter((d) => /^[rcld]/i.test(d)).map((d) => `@${d.toLowerCase()}[i]`).join(" ")}`.trimEnd()]) : [];
    const text = [body.trimEnd(), ...saveAll, ...(probesCurrents(info.version) ? [".probe alli"] : []), ...control, ".end", ""].join("\n");
    await writeFile(join(dir, DECK), text);
    const files = deckFiles(text, dir);
    if (files.refused) throw new Error(files.refused);
    const timeout = opts.timeoutMs ?? 60_000;
    let log = "";
    try {
      const r = await ngspiceRun(info, dir, timeout, opts.job ?? {}, { models: files.files, vars: files.vars, own: opts.osdi ?? [] });
      log = await shortLog(`${r.stdout}\n${r.stderr}`);
      if (r.big.includes("out.raw")) throw new Error(tooBig(r.fileBytes));
    } catch (e) {
      // A stop, a timeout or a crash: the caller gets the error (D0251), never a hang.
      if (e instanceof JobError) throw new Error(e.reason === "crashed" ? `${e.message}. ${problems(await shortLog(`${e.stdout}\n${e.stderr}`))}`.trim() : e.message);
      throw e;
    }
    if (!existsSync(raw)) throw new Error(`ngspice didn't produce results. ${problems(log) || "No message from ngspice."}`);
    const plots = parseRaw(await readFile(raw, "utf8"));
    if (plots.length < runs.length) throw new Error(`ngspice stopped early (${plots.length} of ${runs.length} results). ${problems(log)}`);
    return { plots, log: trimLog(log) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * A path ngspice can read in a `pre_osdi` command, which splits at spaces
 * even inside quotes (seen with ngspice-43, 2026-11-20): the path as it is
 * when it has no space, else relative to the run folder `dir` (ngspice's
 * working directory), else a copy in `dir` (osdi-<i>.osdi).
 */
export function pathWithoutSpaces(file: string, dir: string, i = 0): string {
  const plain = (p: string) => !/\s/.test(p);
  const f = file.replace(/\\/g, "/");
  if (plain(f)) return f;
  const rel = relative(dir, file).replace(/\\/g, "/");
  if (plain(rel)) return rel;
  const name = `osdi-${i}-${basename(file).replace(/\s+/g, "_")}`;
  copyFileSync(file, join(dir, name));
  return name;
}

/**
 * ngspice's shared library says this after any fatal error in a deck (a file
 * it can't open, an undefined parameter, a broken .subckt); it can't go on
 * in that process. Each Zhinü run is a process of its own, so the next run
 * starts fresh.
 */
export const fatalInLibrary = (log: string) => /cannot recover and awaits to be detached|fatal error in ngspice, exit\(\d+\)/i.test(log); // the second: the ngspice program itself, seen with the ngspice-47 Qixi ships
const FATAL_HINT = "ngspice stopped on a fatal error in the deck (the lines above say which); nothing was simulated. Fix that line and run again: each run starts a fresh ngspice.";

/** A log's lines, one after the other. */
function* linesOf(log: string): Generator<string> {
  for (let at = 0; at < log.length; ) {
    const nl = log.indexOf("\n", at), end = nl < 0 ? log.length : nl;
    yield log.slice(at, end);
    at = end + 1;
  }
}
/** The longest line that is read or shown. */
const LINE_MAX = 1000;
/** Chosen: what a log keeps of its start and of its end, and of what lies between: lines about errors, values it printed, and of those for one name. */
const LOG_END = 1_000_000, LOG_ERRORS = 200, LOG_VALUES = 2000, LOG_VALUES_OF_ONE = 100;
/** Bytes that are looked through before others get their turn (chosen: well under 0.2 s here). */
const LOG_PIECE = 4_000_000;
/**
 * What Qixi decides by whether a run can be trusted (below here, in verilog.ts and in handlers.ts), in small letters:
 * each has room of its own in a shortened log, so no other line can push it out. A new check of a log needs its words
 * here (sim-log.test.ts). Plain words, since one pattern of all of them took ten times as long.
 */
const DECIDING = [
  "time reversal", "zhinu verilog runs", "$finish called at", "fatal: ", "failed to load simulation binary", "no entry function", "icarus shim failed", "mismatched xspice/co-simulator",
  "can not be reused", "cannot open shared library", "cannot open dynamic library", "cannot open dll", "unable to find definition", "unknown model", "d_cosim", "d_process", "transient op started",
  "source stepping failed", "gmin stepping failed", "no convergence in dc", "dc solution failed", "iteration limit reached", "circuit not parsed", "error opening osdi lib",
  ".osdi couldn't be loaded", "cannot recover and awaits to be detached", "fatal error in ngspice, exit",
];
const AS_SAID: Record<string, RegExp> = { "fatal: ": /^FATAL: \S+:\d+:/, "$finish called at": /^\S+:\d+: \$finish called at/ };
/** `gain = 1.5e+01`: what .meas and print say. */
const VALUE = /^[ \t]*([^\s=]{1,200})[ \t]*=[ \t]*[-+]?\.?\d/gm;

/**
 * A log short enough to keep, show and search (Q0095: a script can print without end, and the server has one thread for
 * everybody): its start, its end, and of what lies between the lines that say something about the run itself, and the
 * values it printed. What is missing is said.
 */
export async function shortLog(log: string): Promise<string> {
  if (log.length <= 2 * LOG_END) return log;
  const from = log.lastIndexOf("\n", LOG_END) + 1 || LOG_END, to = log.indexOf("\n", log.length - LOG_END) + 1 || log.length - LOG_END;
  const deciding: string[] = [], errors: string[] = [], values: string[] = [], of = new Map<string, number>();
  // The first two lines of each: once it has them its words aren't looked for any more, so a log full of them costs nothing.
  let left = DECIDING.map((words) => ({ words, n: 0 })), osdi = 0, moreErrors = false, moreValues = false;
  for (let at = from; at < to; ) {
    // Whole lines, unless one is longer than a piece.
    const cut = at + LOG_PIECE >= to ? to : log.lastIndexOf("\n", at + LOG_PIECE) + 1;
    const piece = log.slice(at, cut > at ? cut : at + LOG_PIECE);
    at += piece.length;
    // Only the İ gets longer in small letters; then nothing would be where it was.
    const small = piece.replaceAll("İ", "I").toLowerCase();
    /** The line around a place, or what is near it: a line may be all of the log. */
    const lineAt = (k: number) => {
      const before = Math.max(0, k - LINE_MAX), start = before + piece.slice(before, k).lastIndexOf("\n") + 1;
      const after = piece.slice(k, k + LINE_MAX), nl = after.indexOf("\n"), end = k + (nl < 0 ? after.length : nl);
      return { text: piece.slice(start, end), end };
    };
    const found: { k: number; text: string }[] = [];
    for (const d of left)
      for (let k = small.indexOf(d.words), next = 0; k >= 0 && d.n < 2; k = small.indexOf(d.words, next)) {
        const line = lineAt(k);
        next = Math.max(line.end, k + 1);
        // As Icarus says it, with the place (verilogFinished): the same words printed by the Verilog take no room.
        if (AS_SAID[d.words] && !AS_SAID[d.words]!.test(line.text)) continue;
        d.n++;
        found.push({ k, text: line.text });
      }
    left = left.filter((d) => d.n < 2);
    // "osdi … version" in one line.
    for (let k = osdi < 2 ? small.indexOf("osdi") : -1; k >= 0 && osdi < 2; ) {
      const line = lineAt(k);
      if (small.slice(k, line.end).includes("version")) (osdi++, found.push({ k, text: line.text }));
      k = small.indexOf("osdi", Math.max(line.end, k + 1));
    }
    deciding.push(...new Set(found.sort((a, b) => a.k - b.k).map((x) => x.text)));
    const telling = /error|failed|cannot|unable to/g;
    for (let m = moreErrors ? null : telling.exec(small); m; m = telling.exec(small)) {
      if (errors.length >= LOG_ERRORS) {
        moreErrors = true;
        break;
      }
      const line = lineAt(m.index);
      errors.push(line.text);
      telling.lastIndex = Math.max(line.end, m.index + 1);
    }
    VALUE.lastIndex = 0;
    for (let v = values.length < LOG_VALUES || !moreValues ? VALUE.exec(piece) : null; v; v = VALUE.exec(piece)) {
      const n = of.get(v[1]!) ?? 0;
      if (values.length >= LOG_VALUES || n >= LOG_VALUES_OF_ONE) {
        moreValues = true;
        if (values.length >= LOG_VALUES) break;
        continue;
      }
      of.set(v[1]!, n + 1);
      values.push(lineAt(v.index + v[0].length).text);
    }
    await new Promise((ok) => setImmediate(ok));
  }
  const part = (what: string, lines: string[]) => (lines.length ? [`Zhinü: ${what}:`, ...lines] : []);
  return [
    log.slice(0, from).trimEnd(),
    `Zhinü: ${Math.round((to - from) / 1e5) / 10} MB of the log are left out here${deciding.length + errors.length + values.length ? ", but for what follows" : ""}.`,
    ...part("lines that say how the run went", deciding),
    ...part(`its lines about errors${moreErrors ? ` (the first ${LOG_ERRORS}, there are more)` : ""}`, errors),
    ...part(`values it printed${moreValues ? ` (not all: at most ${LOG_VALUES}, and ${LOG_VALUES_OF_ONE} of one name)` : ""}`, values),
    "Zhinü: the end of the log:",
    log.slice(to),
  ].join("\n");
}

/** The lines of a log that say what went wrong. */
export function problems(log: string): string {
  const found = new Set<string>();
  for (const line of linesOf(log)) {
    const l = line.slice(0, LINE_MAX).trim();
    if (!l) continue;
    if (!/error|fatal|singular|not found|unknown|could not|couldn't|cannot|no such file|undefined|failed|timestep too small/i.test(l)) continue;
    if (/cannot recover and awaits to be detached|^simulation interrupted due to error!?$/i.test(l)) continue;
    found.add(l);
    if (found.size === 8) break;
  }
  const said = [...found].join(" · ");
  const hints = [...(osdiLoadFailed(log) ? [OSDI_HINT] : []), ...(fatalInLibrary(log) ? [FATAL_HINT] : [])];
  return [said, ...hints].filter(Boolean).join(" · ");
}

/**
 * A compiled Verilog-A model (OSDI) that ngspice couldn't load (D0132). ngspice-43
 * says `Error opening osdi lib "…"` / `Library … couldn't be loaded!` (seen) or
 * names the OSDI version (FITTED: ngspice's osdiregistry.c checks the version).
 */
export const osdiLoadFailed = (log: string) => {
  if (/error opening osdi lib|\.osdi couldn't be loaded/i.test(log)) return true;
  if (!/osdi/i.test(log)) return false;
  // "osdi … version" in one line; as one pattern it tried every osdi with all that follows it.
  for (const l of linesOf(log.toLowerCase())) {
    const at = l.indexOf("osdi");
    if (at >= 0 && l.includes("version", at)) return true;
  }
  return false;
};
const OSDI_HINT = "ngspice couldn't load the compiled Verilog-A model: OpenVAF and ngspice must agree on the OSDI version (ngspice 43 loads OSDI 0.3, from OpenVAF 23.5 or OpenVAF-reloaded's osdi_0.3 builds; OpenVAF-reloaded 24 writes OSDI 0.4, which needs ngspice 44 or newer).";

const trimLog = (log: string) => {
  const lines = log.split("\n").filter((l) => l.trim() && !/^\*\*|^\*{6}/.test(l.trim()));
  return lines.slice(-60).map((l) => (l.length > LINE_MAX ? `${l.slice(0, LINE_MAX)}…` : l)).join("\n");
};

/**
 * Run a finished deck (core sim-files.ts buildRunDeck: its own .control
 * block) in a run folder (D0124): deck.cir is written there, ngspice runs
 * with the folder as its working directory, so out.raw and any file a
 * script writes by plain name land in it. Nothing is deleted afterwards.
 * Returns the plots of out.raw (none if ngspice wrote none) and the whole log.
 */
export async function runDeckIn(deck: string, dir: string, opts: { timeoutMs?: number; /** A result file (out.raw, digital.vcd) this big or bigger is not read: it goes, and the run failed. */ maxResultBytes?: number; job?: JobOwner; onStart?: (jobId: string) => void; /** Where XSPICE code models read their files (D0510; the shared library only). */ cmPath?: string; /** More for the environment of ngspice and what it starts (firmware, D0526). */ env?: NodeJS.ProcessEnv; /** Folders and files of Qixi's own that this run reads (compiled models, the emulator, Icarus). */ own?: string[]; /** It starts programs of Qixi's own (firmware, Verilog). */ helpers?: boolean; /** The most address space of one program (Verilog). */ addressKb?: number } = {}): Promise<{ plots: RawPlot[]; log: string; timedOut: boolean; stopped?: string; crashed?: string; /** Bytes of log ngspice wrote, and what of its results wasn't read. */ printed?: number; unread?: string[] }> {
  const info = await findNgspice();
  if (!info.available) throw new Error(noNgspice(info));
  await writeFile(join(dir, DECK), deck);
  const files = deckFiles(deck, dir, opts.cmPath);
  if (files.refused) return { plots: [], log: `Zhinü: ${files.refused}\n`, timedOut: false, crashed: files.refused };
  const timeout = opts.timeoutMs ?? 60_000;
  let log = "";
  let timedOut = false;
  let stopped: string | undefined;
  let crashed: string | undefined;
  try {
    const r = await ngspiceRun(info, dir, timeout, opts.job ?? {}, { ...opts, models: files.files, vars: files.vars });
    log = [r.stdout, r.stderr, ...r.notes].join("\n");
    if (r.big.length) crashed = tooBig(r.fileBytes);
    else if (info.sandbox && hidden(log)) log += `\n${SEES}${files.files.length > MANY_FILES ? ` ${DEEP}` : ""}\n`;
    // jobs.ts keeps no more of it.
    if (Math.max(r.stdout.length, r.stderr.length) >= LOG_KEPT) log += `\nZhinü: ngspice printed more than ${LOG_KEPT >> 20} MB; what came after that is lost, values too.\n`;
  } catch (e) {
    if (!(e instanceof JobError)) throw e;
    log = `${e.stdout}\n${e.stderr}`;
    if (e.reason === "timeout") {
      timedOut = true;
      log += `\nZhinü: ngspice took longer than ${Math.round(timeout / 1000)} s and was stopped.\n`;
    } else if (e.reason === "cancelled") {
      stopped = e.message;
      log += `\nZhinü: ${e.message}.\n`;
    } else {
      crashed = /SIGXFSZ/.test(e.message) ? tooBig(opts.maxResultBytes) : e.message;
      log += `\nZhinü: ${crashed}.\n`;
    }
  }
  const raw = join(dir, "out.raw");
  if (opts.maxResultBytes) {
    const big = [raw, join(dir, DIGITAL_FILE)].filter((f) => existsSync(f) && statSync(f).size >= opts.maxResultBytes!);
    for (const f of big) rmSync(f);
    if (big.length) crashed = tooBig(opts.maxResultBytes);
  }
  const unread: string[] = [];
  const plots = existsSync(raw) && !stopped ? parseRaw(await readFile(raw, "utf8"), unread) : [];
  const printed = log.length;
  log = (await shortLog(log)).replace(/\n{3,}/g, "\n\n") + unread.map((u) => `\nZhinü: too much for one run: ${u}.\n`).join("");
  return { plots, log, timedOut, printed, ...(unread.length ? { unread } : {}), ...(stopped ? { stopped } : {}), ...(crashed ? { crashed } : {}) };
}

const DECK = "deck.cir";
const tooBig = (bytes: number | undefined) => `its results are over ${bytes && Number.isFinite(bytes) ? `${Math.round(bytes / 1e6)} MB` : "the size allowed"}, more than one simulation may give. Shorten the .tran, or slow down what switches fastest`;
/** What a job keeps of a program's output (jobs.ts, its default): the rest is lost. */
export const LOG_KEPT = 32 << 20;
const hidden = (log: string) => /no such file or directory|can't open|cannot open|could not open|read-only file system/i.test(log);
const SEES = "Zhinü: the simulation runs in a sandbox. It reads the model files it names with .include or .lib, and writes only in its own folder.";
/** From so many model files on, the number of open files may be why one can't be read (chosen, under box.ts's limit). */
const MANY_FILES = 50;
const DEEP = `It may have ${OPEN} files open at once, and ngspice keeps each one open while it reads those it includes: models that include each other more than about ${MANY_FILES} deep can't be read. Put them in fewer files.`;

/** One ngspice run as a job (D0251), by either path (D0098): the program in batch mode, or the shared library through the Python helper. */
function ngspiceRun(info: NgspiceInfo, dir: string, timeoutMs: number, job: JobOwner, o: { models: string[]; vars: Record<string, string>; own?: string[]; cmPath?: string; env?: NodeJS.ProcessEnv; helpers?: boolean; addressKb?: number; maxResultBytes?: number; onStart?: (jobId: string) => void }) {
  const file = join(info.sandbox ? realpathSync(dir) : dir, DECK), py = cached?.py;
  const spinit = ngspiceEnv(info);
  const common = { dir, timeoutMs, job, models: o.models, env: { ...o.vars, ...spinit, ...o.env }, onStart: o.onStart, helpers: o.helpers, addressKb: o.addressKb, fileBytes: o.maxResultBytes, inBox: info.sandbox };
  return info.via === "program"
    ? startNgspice({ ...common, argv: [info.path!, "-b", file], own: [...(spinit ? Object.values(spinit) : []), ...(o.own ?? [])] })
    : startNgspice({ ...common, argv: [py?.path ?? "python3", "-I", HELPER, info.path!, "run", file, ...(o.cmPath ? [o.cmPath] : [])], own: [...(py ? libraryReads(info.path!, py) : [HELPER]), ...(o.own ?? [])] });
}

/**
 * The node voltages of one of Qixi's own small circuits (fault simulation, D0068), and which ngspice gave them. The ngspice
 * *program* the person has, as before Q0095: with the library only, or the copy Qixi brings, the built-in solver is used.
 */
export async function solveCircuit(elements?: Element[]): Promise<{ name?: string; volts?: [string, number][] }> {
  const info = await findNgspice();
  if (!info.available || info.via !== "program" || info.bundled) return {};
  const name = info.version ?? "ngspice";
  if (!elements) return { name };
  const deck = spiceDeck({ elements, netNode: new Map(), pinNode: new Map(), skipped: [] }).replace(/\n\.control[\s\S]*$/, "\n.end\n");
  const { plots } = await runNgspice(deck, [["op"]], { timeoutMs: 30_000, job: { label: "simulate a fault" } });
  const volts = (plots[0]?.vectors ?? []).flatMap((v): [string, number][] => (v.type === "voltage" && v.real.length ? [[v.name.replace(/^v\((.*)\)$/, "$1"), v.real[0]!]] : []));
  return { name, ...(volts.length ? { volts: [["0", 0], ...volts] } : {}) };
}

/** The same as a solver for the fault library; undefined when there is no such ngspice. */
export async function faultSolver(): Promise<{ solve: Solver; name: string } | undefined> {
  const { name } = await solveCircuit();
  return name ? { name, solve: async (c) => ((v) => (v ? new Map(v) : undefined))((await solveCircuit(c.elements)).volts) } : undefined;
}

export interface XspiceInfo {
  available: boolean;
  /** Why not, in words, with what to do. */
  why?: string;
}
let xspiceCached: { at: number; info: XspiceInfo; ngspice?: string } | undefined;

/**
 * Can the person's ngspice run XSPICE code models (D0510)? ngspice's standard build has them (digital.cm and the
 * others, loaded by its spinit with `codemodel`); some builds leave them out or can't find their spinit. Checked by
 * running a two-line deck with a built-in digital inverter between two bridges (cached for a minute, like findNgspice).
 */
export async function findXspice(fresh = false): Promise<XspiceInfo> {
  const ng = await findNgspice(fresh);
  if (!ng.available) return { available: false, why: noNgspice(ng) };
  if (!fresh && xspiceCached && xspiceCached.ngspice === ng.path && Date.now() - xspiceCached.at < 60_000) return xspiceCached.info;
  const dir = await mkdtemp(join(tmpdir(), "zhinu-xspice-"));
  let info: XspiceInfo;
  try {
    const deck = [
      "Zhinü XSPICE check (D0510)",
      "V1 in 0 PULSE(0 1 0 1n 1n 5n 10n)",
      "a1 [in] [d] zx_adc",
      "a2 d dn zx_inv",
      "a3 [dn] [out] zx_dac",
      "R1 out 0 1k",
      ".model zx_adc adc_bridge(in_low=0.4 in_high=0.6)",
      ".model zx_inv d_inverter",
      ".model zx_dac dac_bridge(out_low=0 out_high=1)",
      ".control",
      "set filetype=ascii",
      "tran 1n 20n",
      "write out.raw v(out)",
      ...(ng.via === "program" ? ["quit"] : []),
      ".endc",
      ".end",
      "",
    ].join("\n");
    const r = await runDeckIn(deck, dir, { timeoutMs: 20_000, job: { label: "check ngspice for XSPICE" } });
    const ok = r.plots.length > 0 && !/unable to find definition of model|unknown model type|no such device|could not find .*codemodel|cannot find.*\.cm/i.test(r.log);
    info = ok
      ? { available: true }
      : { available: false, why: `its XSPICE code models didn't load (${problems(r.log) || "no result"}). ngspice's standard build includes them (digital.cm, analog.cm …, loaded by its spinit); install a full ngspice (e.g. the distribution's ngspice package, or KiCad 9's) or check that its spinit loads the code models.` };
  } catch (e) {
    info = { available: false, why: (e as Error).message };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  xspiceCached = { at: Date.now(), info, ...(ng.path ? { ngspice: ng.path } : {}) };
  return info;
}

/** ngspice's names for a node as people know it: "probe_int_net-_p4-pm__xu1_7" (.probe) → "net-_p4-pm_". */
export function plainNode(node: string, known: string[]): string {
  const n = node.toLowerCase();
  if (!n.startsWith("probe_int_")) return n;
  const rest = n.slice("probe_int_".length);
  return [...known].map((k) => k.toLowerCase()).filter((k) => rest.startsWith(`${k}_`)).sort((a, b) => b.length - a.length)[0] ?? rest;
}

/**
 * Did the DC operating point fail? ngspice tries gmin stepping, then source
 * stepping, then (since ngspice 40) a "transient op": a short transient whose
 * end is reported as the operating point. That end isn't a DC solution (a
 * capacitor can still carry current), so for an operating point Zhinü treats
 * it as failed (D0124). FITTED to ngspice-43's messages.
 */
export function dcSolveFailed(log: string): string | undefined {
  if (/transient op started/i.test(log)) return "ngspice couldn't solve the DC operating point (gmin and source stepping failed) and fell back to a transient start, which isn't a DC solution";
  if (/source stepping failed/i.test(log) && /gmin stepping failed/i.test(log)) return "ngspice couldn't solve the DC operating point (gmin and source stepping failed)";
  if (/no convergence in dc|dc solution failed|iteration limit reached/i.test(log)) return "ngspice couldn't solve the DC operating point (no convergence)";
  return undefined;
}
