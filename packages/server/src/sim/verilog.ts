/**
 * Verilog in a simulation (D0527), the server's half: the cell's Verilog files, the person's yes, and what a run needs
 * around ngspice. The portable half is core verilog.ts.
 *
 * Verilog is a program: it can read and write files ($fopen, $readmemh, `include), and Icarus's engine runs inside the
 * ngspice process. So, whoever wrote it:
 *  1. A person says yes to the exact content (a SHA-256 of the file and everything it includes or reads). The yes is kept
 *     in this computer's Qixi settings, never in the knowledge base, which may come from someone else.
 *  2. Only the owner's runs (theirs, or their agents') run it; never a signed-in editor's or viewer's.
 *  3. Only files of the cell's Verilog folder, by plain name, are copied to where it is compiled and run. Icarus lists what
 *     its preprocessor read; anything else refuses the file before it is compiled, and its text is never shown.
 *  4. What Icarus compiled names every system task it will call: only those of ALLOWED run. `$readmemh` and `$readmemb`
 *     read a file named in the source, one of the copies. Nothing opens or writes a file.
 *  5. On Linux with bubblewrap, compiling sees only the system's programs and that folder, and the simulation can write
 *     only in its run's folder and has no network (python/native.ts finds out, as for scripts).
 *  6. Time, memory and file size are limited; Stop ends it.
 *
 * ngspice ends well, with every output at 0 V, when its link to Icarus fails. So a run counts only when the Verilog said
 * it started (verilogTop's marker), and what ngspice or the link complained about is an error (`verilogProblem`).
 */
import { randomBytes, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { isInside } from "@zhinu/kb-host";
import { blankVerilog, type BridgeUse, parseVcd, VERILOG_DIR, VERILOG_MAX_BYTES, VERILOG_MODEL, VERILOG_TOP, VERILOG_TOP_FILE, type VerilogProblem, verilogMainOk, verilogNameOk, type VerilogTool, verilogTop, type VerilogUse, withoutKbEnv } from "@zhinu/core";
import { sharedKbPath } from "../access/methods.ts";
import { privateFolders } from "../backups/folder.ts";
import { detectContainment } from "../python/native.ts";
import type { NgspiceInfo } from "./ngspice.ts";

// ---------- Files ----------

export interface VerilogSources {
  /** The main file first, then what it includes or reads. */
  files: { name: string; text: string }[];
  /** SHA-256 over every file's name and content. */
  hash: string;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** A file of the cell's Verilog folder: a real file in it, never through a link. */
function readOne(dir: string, name: string): string | undefined {
  if (!verilogNameOk(name)) return undefined;
  const f = join(dir, name);
  try {
    if (!lstatSync(f).isFile() || !isInside(realpathSync(f), realpathSync(dirname(dir)))) return undefined;
    if (statSync(f).size > VERILOG_MAX_BYTES) throw new Error(`${name} is over ${VERILOG_MAX_BYTES / 1024 / 1024} MB`);
    // latin1 keeps every byte apart, so the hash is of the file as it is.
    return readFileSync(f, "latin1");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code) return undefined;
    throw e;
  }
}

/**
 * A part's Verilog with every file of the folder its text names, in `include or in a string (a $readmemh's file), and what
 * those name. A name the folder doesn't have isn't an error here: Icarus says so when it matters. A string is the reason
 * it can't be used.
 */
export function readVerilogSources(view: string, main: string): VerilogSources | string {
  const dir = join(view, VERILOG_DIR);
  if (!verilogMainOk(main)) return `${main.slice(0, 80)} isn't a .v or .sv file's name`;
  const files = new Map<string, string>();
  const todo = [main];
  let size = 0;
  try {
    while (todo.length) {
      const name = todo.pop()!;
      if (files.has(name)) continue;
      const text = readOne(dir, name);
      if (text === undefined) {
        if (name === main) return `${main} isn't in the cell (views/simulation/${VERILOG_DIR}/)`;
        continue;
      }
      files.set(name, text);
      size += text.length;
      if (size > VERILOG_MAX_BYTES) return `its files are over ${VERILOG_MAX_BYTES / 1024 / 1024} MB together`;
      if (/\.(v|sv|vh|svh)$/i.test(name)) for (const m of text.matchAll(/"([^"\\\n]{1,120})"/g)) if (verilogNameOk(m[1]!)) todo.push(m[1]!);
    }
  } catch (e) {
    return (e as Error).message;
  }
  const rest = [...files.keys()].filter((n) => n !== main).sort();
  const list = [main, ...rest].map((name) => ({ name, text: files.get(name)! }));
  return { files: list, hash: sha(JSON.stringify(list.map((f) => [f.name, sha(f.text)]))) };
}

/** The cell's Verilog files a part can use. */
export function verilogFiles(view: string | undefined): string[] {
  try {
    return view ? readdirSync(join(view, VERILOG_DIR)).filter(verilogMainOk).sort() : [];
  } catch {
    return [];
  }
}

/** Keep a file in the cell. Runs keep their own copies, so replacing one changes no past run. */
export function writeVerilog(view: string, name: string, text: string): void {
  if (!verilogNameOk(name)) throw new Error(`"${name.slice(0, 80)}" can't be a Verilog file's name here: letters, digits, "-", "_", ".", ending in .v, .sv, .vh, .svh, .hex or .mem, and not starting with zhinu-, firmware-, verilog- or digital`);
  if (Buffer.byteLength(text) > VERILOG_MAX_BYTES) throw new Error(`${name} is over ${VERILOG_MAX_BYTES / 1024 / 1024} MB`);
  if (text.includes("\0")) throw new Error(`${name} isn't text`);
  const dir = join(view, VERILOG_DIR);
  mkdirSync(dir, { recursive: true });
  if (!isInside(realpathSync(dir), realpathSync(view))) throw new Error(`The cell's ${VERILOG_DIR} folder is a link to somewhere else`);
  const tmp = join(dir, `.${name}.tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, join(dir, name));
}

/** A Verilog file elsewhere in the knowledge base, for an agent that wrote it there: only a real file inside. */
export function verilogFromKb(kb: string | undefined, path: string): string {
  if (!kb) throw new Error("No knowledge base is open");
  const p = path.replace(/\\/g, "/");
  const abs = resolve(kb, p);
  if (isAbsolute(p) || p.split("/").includes("..") || !verilogNameOk(basename(p)) || !existsSync(abs) || !isInside(realpathSync(abs), realpathSync(kb))) throw new Error(`${path}: give a Verilog file inside the knowledge base (a relative path), or its text as \`text\``);
  // As for reading a file (access/methods.ts): never the chats, hidden folders or the knowledge base's own records.
  if (!sharedKbPath(relative(realpathSync(kb), realpathSync(abs)))) throw new Error(`${path}: Verilog is taken only from the knowledge base's projects, libraries and technologies, never from chats, _kb or hidden folders`);
  if (statSync(abs).size > VERILOG_MAX_BYTES) throw new Error(`${path} is over ${VERILOG_MAX_BYTES / 1024 / 1024} MB`);
  return readFileSync(abs, "utf8");
}

// ---------- The person's yes ----------

/**
 * Yeses kept, newest last. Bound: 1000, a chosen number (each is about 200 bytes, so the file stays near 200 KB); older
 * ones go, and that Verilog is asked about again. Safe to delete: everything is asked about again.
 */
export const VERILOG_YES_MAX = 1000;
interface YesFile {
  schemaVersion: 1;
  approved: { hash: string; by: string; at: string; file: string }[];
}

/** The Verilog a person said may run on this computer, by content (`verilog-approved.json` in Qixi's settings folder). */
export class VerilogYes {
  readonly file: string;
  constructor(configDir: string) {
    this.file = join(configDir, "verilog-approved.json");
  }
  private read(): YesFile["approved"] {
    try {
      const d = JSON.parse(readFileSync(this.file, "utf8")) as YesFile;
      return d.schemaVersion === 1 && Array.isArray(d.approved) ? d.approved.filter((x) => typeof x?.hash === "string") : [];
    } catch {
      return [];
    }
  }
  private write(approved: YesFile["approved"]): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify({ schemaVersion: 1, approved: approved.slice(-VERILOG_YES_MAX) } satisfies YesFile, null, 1)}\n`, { mode: 0o600 });
    renameSync(tmp, this.file);
  }
  get(hash: string): { by: string; at: string } | undefined {
    const x = this.read().find((a) => a.hash === hash);
    return x && { by: x.by, at: x.at };
  }
  set(hash: string, by: string, file: string): void {
    this.write([...this.read().filter((a) => a.hash !== hash), { hash, by, at: new Date().toISOString(), file }]);
  }
  remove(hash: string): void {
    this.write(this.read().filter((a) => a.hash !== hash));
  }
}

// ---------- Icarus and ngspice's link to it ----------

export interface Icarus {
  tool: VerilogTool;
  iverilog?: string;
  /** Its install folder. */
  root?: string;
  libvvp?: string;
}

/** Where the steps are: they build Icarus and ngspice's link, two small files, not all of ngspice. */
const GUIDE = "INSTALL.md §2.10 (Verilog in a simulation) has the steps, for you or your AI agent";
const GET = `${GUIDE}.`;

function icarusPrograms(): string[] {
  const own = process.env["ZHINU_IVERILOG"];
  if (own === "none") return [];
  const exe = process.platform === "win32" ? "iverilog.exe" : "iverilog";
  if (own) return [own, join(own, "bin", exe)];
  const opt = join(homedir(), ".local", "opt");
  let opts: string[] = [];
  try {
    opts = readdirSync(opt).filter((n) => /^iverilog/i.test(n)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  } catch {
    // none there
  }
  return [...(process.env["PATH"] ?? "").split(delimiter).filter(isAbsolute).map((d) => join(d, exe)), ...opts.map((n) => join(opt, n, "bin", exe)), ...(process.platform === "win32" ? ["C:\\iverilog\\bin\\iverilog.exe"] : ["/usr/local/bin/iverilog", "/opt/homebrew/bin/iverilog"])];
}

const isFile = (p: string) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

/** Icarus's engine as a library: beside its programs (Windows) or in its lib folder, also a distribution's per-system one. */
function libvvpOf(root: string): string | undefined {
  const names = process.platform === "darwin" ? ["libvvp.dylib", "libvvp.so"] : process.platform === "win32" ? ["libvvp.dll"] : ["libvvp.so"];
  const dirs = [join(root, "lib"), join(root, "lib64"), join(root, "lib", "x86_64-linux-gnu"), join(root, "lib", "aarch64-linux-gnu"), join(root, "bin")];
  return dirs.flatMap((d) => names.map((n) => join(d, n))).find(isFile);
}

let found: { at: number; key: string; icarus: Icarus } | undefined;

/** Find Icarus: $ZHINU_IVERILOG, the PATH, ~/.local/opt/iverilog*. One with libvvp wins. Kept for a minute (one entry). */
export async function findIcarus(fresh = false): Promise<Icarus> {
  const key = `${process.env["ZHINU_IVERILOG"] ?? ""}\n${process.env["PATH"] ?? ""}`;
  if (!fresh && found?.key === key && Date.now() - found.at < 60_000) return found.icarus;
  let best: Icarus = { tool: { available: false, why: `Icarus Verilog isn't installed on this computer; Verilog parts are left alone without it. ${GET}` } };
  for (const p of icarusPrograms().filter(isFile)) {
    const iverilog = realpathSync(p);
    const root = dirname(dirname(iverilog));
    const v = await program(iverilog, ["-V"], { cwd: tmpdir(), timeoutMs: 10_000 });
    const version = /Icarus Verilog version (\d+)(\S*)/.exec(v.out);
    if (!version) continue;
    const name = `Icarus Verilog ${version[1]}${version[2]}`;
    const libvvp = libvvpOf(root);
    const why = Number(version[1]) < 12 ? `${name} is too old for this: ngspice's link needs version 12 or newer. ${GET}` : libvvp ? undefined : `${name} is installed without libvvp, the part ngspice's link needs (most packages leave it out). ${GET}`;
    if (!why) {
      best = { tool: { available: true, version: name }, iverilog, root, libvvp: libvvp! };
      break;
    }
    if (!best.tool.version) best = { tool: { available: false, version: name, why } };
  }
  found = { at: Date.now(), key, icarus: best };
  return best;
}

/** ngspice's two halves of the link (ivlng and ivlng.vpi), or why there are none. $ZHINU_IVLNG names their folder. */
export function findIvlng(ng: NgspiceInfo, icarus: Icarus): { so: string; vpi: string } | string {
  if (ng.via !== "program" || !ng.path) return "Verilog needs ngspice as a program; the one found here is a library.";
  const bin = ng.path.includes("/") || ng.path.includes("\\") ? ng.path : (process.env["PATH"] ?? "").split(delimiter).map((d) => join(d, ng.path!)).find(isFile);
  const near = (() => {
    try {
      return bin ? [join(dirname(dirname(realpathSync(bin))), "lib", "ngspice")] : [];
    } catch {
      return [];
    }
  })();
  const dirs = process.env["ZHINU_IVLNG"] ? [process.env["ZHINU_IVLNG"]] : [...near, ...(icarus.root ? [join(icarus.root, "lib", "ngspice")] : [])];
  for (const d of dirs) {
    const so = ["ivlng.so", "ivlng.dylib", "ivlng.dll", "ivlng.DLL"].map((n) => join(d, n)).find(isFile);
    const vpi = join(d, "ivlng.vpi");
    if (so && isFile(vpi)) return { so, vpi };
  }
  return `${ng.version ?? "This ngspice"} came without its link to Icarus (ivlng and ivlng.vpi). They are two small files to compile, no need to build all of ngspice: ${GUIDE}. They go in ${dirs.at(-1) ?? "a folder ZHINU_IVLNG names"}, from the same ngspice version.`;
}

/** Whether Verilog can run here, for the card. */
export async function verilogTool(ng: NgspiceInfo, fresh = false): Promise<VerilogTool> {
  const icarus = await findIcarus(fresh);
  if (!icarus.tool.available) return icarus.tool;
  const link = ng.available ? findIvlng(ng, icarus) : (ng.install ?? "ngspice isn't installed");
  return { ...icarus.tool, ...(typeof link === "string" ? { available: false, why: link } : {}), contained: detectContainment() === "bubblewrap" };
}

// ---------- Running a program with limits ----------

/**
 * Limits, all chosen rather than measured needs: a circuit with a small module ran in under 200 MB of address space
 * (ngspice 47, Icarus 13, 2026-12-23), so 2 GB leaves room for memories, and stops one that would fill the computer.
 */
export const VERILOG_MEMORY_KB = 2 * 1024 * 1024;
/**
 * Most of one result file: the 89 MB that 4 million values take, FIRMWARE_MAX_VALUES's bound and for its reason (the server
 * reads a run's results whole, 1.1 GB of memory for these; measured in batch 44's review of the firmware).
 */
export const VERILOG_RESULT_BYTES = 89_000_000;
const COMPILE_MS = 30_000;
const COMPILE_FILE_KB = 64 * 1024;
export const VERILOG_TIMEOUT_MS = 10 * 60_000;
const KEEP_OUTPUT = 256 * 1024;

function program(cmd: string, args: string[], o: { cwd: string; timeoutMs: number }): Promise<{ code: number | null; out: string; timedOut: boolean }> {
  return new Promise((done) => {
    let out = "";
    let timedOut = false;
    const env = withoutKbEnv(process.env);
    // Icarus reads these: only what Qixi says goes.
    for (const k of Object.keys(env)) if (/^(IVERILOG|VVP|IVL)/i.test(k)) delete env[k];
    const p = spawn(cmd, args, { cwd: o.cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
    const add = (d: Buffer) => {
      if (out.length < KEEP_OUTPUT) out += d.toString("latin1");
    };
    p.stdout.on("data", add);
    p.stderr.on("data", add);
    const t = setTimeout(() => {
      timedOut = true;
      // Its own process group, so iverilog's helpers go too.
      try {
        if (process.platform !== "win32" && p.pid) process.kill(-p.pid, "SIGKILL");
        else p.kill("SIGKILL");
      } catch {
        // gone already
      }
    }, o.timeoutMs);
    p.once("error", (e) => (clearTimeout(t), done({ code: null, out: out + e.message, timedOut })));
    p.once("close", (code) => (clearTimeout(t), done({ code, out, timedOut })));
  });
}

/** A command under Linux's memory (and file size) limits; elsewhere as it is. */
const limited = (cmd: string, args: string[], fileKb?: number): [string, string[]] =>
  process.platform === "linux" ? ["/bin/sh", ["-c", `ulimit -c 0; ulimit -v ${VERILOG_MEMORY_KB} && ${fileKb ? `ulimit -f ${fileKb * 2} && ` : ""}exec "$@"`, "sh", cmd, ...args]] : [cmd, args];

/** Compiling sees the system's programs and libraries, Icarus, and the folder with the copies: no home, no settings, no network. */
function compileBox(cmd: string, args: string[], dir: string, icarus: Icarus): [string, string[]] {
  const [c, a] = limited(cmd, args, COMPILE_FILE_KB);
  if (detectContainment() !== "bubblewrap") return [c, a];
  const ro = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/etc/ld.so.cache", "/nix/store"].filter(existsSync).flatMap((p) => ["--ro-bind", p, p]);
  return ["bwrap", [...ro, "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--ro-bind", icarus.root!, icarus.root!, "--bind", dir, dir, "--unshare-all", "--die-with-parent", "--new-session", "--chdir", dir, c, ...a]];
}

/**
 * The fence ends with the program it was made for, and everything in it: firmware in the same circuit (D0526) writes its
 * serial text just after ngspice closes its pipe, and was killed before it could. So the first process waits for the
 * others, 3 s at most, as finishFirmware does. In the fence /proc shows only its own: bwrap (1), this shell, and those.
 */
const WAIT_FOR_ALL = `"$@"; s=$?; i=0; while [ $i -lt 60 ]; do n=0; for p in /proc/[0-9]*; do case "\${p#/proc/}" in 1|$$) ;; *) n=1 ;; esac; done; [ $n = 0 ] && break; i=$((i+1)); sleep 0.05; done; exit $s`;

/**
 * The simulation itself: everything readable (models, libraries), only its run's folder writable, no network. ngspice
 * keeps a scratch file in /tmp (C's tmpfile), so it gets an empty one of its own; `reads`: what it needs, for those that
 * lie in the real /tmp or /run.
 */
export function verilogRunBox(dir: string, reads: string[] = []): (cmd: string, args: string[]) => { command: string; args: string[] } {
  return (cmd, args) => {
    const [command, a] = limited(cmd, args, Math.ceil(VERILOG_RESULT_BYTES / 1024));
    if (detectContainment() !== "bubblewrap") return { command, args: a };
    // /run too, as for scripts (python/native.ts): the sockets of the desktop, Docker and the like are there.
    // Qixi's settings with their keys, and a server's backups, aren't shown either (Q0065).
    const hide = ["/tmp", "/run"].filter(existsSync);
    hide.push(...privateFolders(hide));
    const shown = [...new Set(reads)].filter((p) => hide.some((h) => isInside(p, h)) && existsSync(p)).flatMap((p) => ["--ro-bind", p, p]);
    return { command: "bwrap", args: ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", ...hide.flatMap((h) => ["--tmpfs", h]), ...shown, "--bind", dir, dir, "--unshare-all", "--die-with-parent", "--new-session", "--chdir", dir, "/bin/sh", "-c", WAIT_FOR_ALL, "sh", command, ...a] };
  };
}

// ---------- Compiling and checking ----------

/** System tasks and functions Verilog may call here: printing, time, random numbers, conversions and maths. None opens a file, except ROM (below). */
const ALLOWED = new Set([
  ...["display", "write", "strobe", "monitor", "swrite"].flatMap((t) => [t, `${t}b`, `${t}h`, `${t}o`]), "monitoron", "monitoroff", "sformat", "sformatf", "sscanf", "timeformat", "printtimescale",
  "time", "stime", "simtime", "realtime", "abstime", "finish", "info", "warning", "error", "fatal",
  "random", "urandom", "urandom_range", "dist_uniform", "dist_normal", "dist_exponential", "dist_poisson", "dist_chi_square", "dist_t", "dist_erlang",
  "bitstoreal", "realtobits", "bitstoshortreal", "shortrealtobits", "itor", "rtoi", "signed", "unsigned", "clog2",
  "acos", "acosh", "asin", "asinh", "atan", "atan2", "atanh", "ceil", "cos", "cosh", "exp", "floor", "hypot", "ln", "log10", "pow", "sin", "sinh", "sqrt", "tan", "tanh", "abs", "max", "min",
  "bits", "size", "left", "right", "low", "high", "increment", "dimensions", "unpacked_dimensions", "countbits", "countones", "onehot", "onehot0", "isunknown",
]);
/** Icarus's own names for SystemVerilog's methods of strings and enums. */
const METHOD = /^ivl_(string|enum)_method\$\w+$/;
const ROM = /^readmem[bh]$/;

const WHY: [RegExp, string][] = [
  [/^(f|sdf_|sreadmem|readmem|writemem|incsave|save|restart|log|nolog|input|key)/, "it reads or writes files"],
  [/^dump/, "it writes a file; the plot shows the pins"],
  [/^system$/, "it runs other programs"],
  [/^stop$/, "it stops for a person at a prompt: use $finish"],
];

/**
 * Why the compiled file (Icarus's text for its engine) must not run; undefined: it may. It names every system task it
 * calls, however the source spelled it: `%vpi_call` and `%vpi_func` in processes, `.sfunc` in assignments, and the
 * modules to load, `:vpi_module`. A line that looks like one of these and isn't in the known form is refused.
 */
export function compiledProblem(vvp: string, icarusRoot: string, data: ReadonlySet<string>): string | undefined {
  for (const line of vvp.split("\n")) {
    // What is outside strings: opcodes, and system functions Icarus writes bare ($time).
    const bare = line.replace(/"(?:[^"\\]|\\.)*"/g, '""');
    // A string left open would go on in the next line for Icarus's engine, and its text be read as code from there
    // (`line 1 "a\" writes such a name), so what is read here wouldn't be what runs.
    if (bare.replaceAll('""', "").includes('"')) return "the compiled file has a name or text Qixi can't read (a \\ before a closing quote, as in a `line directive)";
    if (/:vpi_module/.test(bare)) {
      const m = /^:vpi_module "([^"\\]+)";$/.exec(line.trim());
      if (!m || !/^[\w]+\.vpi$/.test(basename(m[1]!)) || !isInside(resolve(m[1]!), icarusRoot)) return "the compiled file loads a module that isn't Icarus's own";
      continue;
    }
    const calls = bare.match(/%vpi_|\.sfunc\b/g)?.length ?? 0;
    const names = [...bare.matchAll(/\$([A-Za-z_][\w$]*)/g)].map((m) => m[1]!).filter((n) => !/^\s*[\w.]*\s*\.thread\b/.test(bare) || n !== "push" && n !== "init" && n !== "final");
    if (calls) {
      const m = calls > 1 ? null : /^\s*(?:%vpi_(?:call|func)[\w/]*|\S+ \.sfunc(?:\/e)?) \d+ \d+ "\$([A-Za-z_][\w$]*)"(.*)$/.exec(line);
      if (!m) return "the compiled file calls something Qixi can't read";
      names.push(m[1]!);
      if (ROM.test(m[1]!)) {
        const file = /^, "([^"\\]*)"/.exec(m[2]!)?.[1];
        if (file === undefined) return `$${m[1]} takes its file's name from a variable: write the name in the source, so what is read can be checked`;
        if (!data.has(file)) return `$${m[1]} reads "${file.slice(0, 80)}": only a file in the cell's ${VERILOG_DIR} folder, by its plain name (${verilogNameOk(file) ? "it isn't there" : "ending in .hex or .mem"})`;
        names.pop();
      }
    }
    for (const n of names) {
      if (ALLOWED.has(n) || METHOD.test(n)) continue;
      const why = WHY.find(([re]) => re.test(n))?.[1];
      return `it uses $${n}, which isn't allowed here${why ? `: ${why}` : ""}`;
    }
  }
  return undefined;
}

/** Icarus's messages with the file and line each is about, as the person's own files have them. */
export function icarusProblems(out: string, files: ReadonlySet<string>): VerilogProblem[] {
  const list: VerilogProblem[] = [];
  for (const raw of out.split("\n")) {
    const l = raw.trim().replace(/^(\.\/)+/, "");
    const m = /^([\w.+-]+):(\d+):\s*(.*)$/.exec(l);
    if (m && files.has(m[1]!)) {
      const text = m[3]!.replace(/^:\s*/, "");
      const warning = /^warning:/i.test(text);
      const said = text.replace(/^(error|warning|sorry):\s*/i, "");
      // Icarus says "syntax error", then what it was reading on the same line.
      const last = list.at(-1);
      if (last && last.file === m[1] && last.line === Number(m[2]) && last.text === "syntax error") last.text = `syntax error: ${said.replace(/^syntax error\W*/i, "")}`;
      else list.push({ file: m[1]!, line: Number(m[2]), text: said, ...(warning ? { warning } : {}) });
    } else if (m && m[1] === VERILOG_TOP_FILE) {
      const text = m[3]!.replace(/^:\s*/, "").replace(/^(error|warning|sorry):\s*/i, "");
      if (!list.some((x) => x.text === text)) list.push({ text, ...(/^warning:/i.test(m[3]!) ? { warning: true } : {}) });
    }
  }
  return list.slice(0, 50);
}

/** The ports a part's module really has, as compiled, against those read from the text (core parseVerilog). */
function portProblem(vvp: string, p: VerilogUse): string | undefined {
  const lines = vvp.split("\n");
  const at = lines.findIndex((l) => new RegExp(`\\.scope module, "zhinu_${p.key}" "${p.module.replace(/\$/g, "\\$")}"`).test(l));
  if (at < 0) return `${p.ref}: module ${p.module} isn't in the compiled file`;
  const real: string[] = [];
  for (let i = at + 1; i < lines.length && /^\s+\./.test(lines[i]!); i++) {
    const m = /^\s+\.port_info \d+ \/(\w+) (\d+) "([^"]*)"/.exec(lines[i]!);
    if (m) real.push(`${m[1]!.toLowerCase()} ${m[2]} ${m[3]}`);
  }
  const read = p.ports.map((x) => `${x.dir} ${x.msb === undefined ? 1 : Math.abs(x.msb - x.lsb!) + 1} ${x.name}`);
  if (real.join() === read.join()) return undefined;
  return `${p.ref}: Icarus sees module ${p.module}'s ports as ${real.join(", ") || "none"}, Qixi read ${read.join(", ")}. Write the ports out plainly (no macros or \`ifdef round them).`;
}

export interface CompiledVerilog {
  vvp: string;
  marker: string;
  parts: VerilogUse[];
  /** Everything it is made of, to lie beside it in the run's folder. */
  files: { name: string; text: string }[];
  warnings: VerilogProblem[];
}

/**
 * Compile the parts' Verilog together (Icarus runs once in a simulation) and check what came out. Nothing of it has run
 * then: compiling only evaluates constants. `sources`: each part's files, by its Verilog file's name.
 */
export async function compileVerilog(icarus: Icarus, parts: VerilogUse[], sources: ReadonlyMap<string, VerilogSources>): Promise<CompiledVerilog | { problems: VerilogProblem[] }> {
  const fail = (text: string) => ({ problems: [{ text }] });
  if (!icarus.tool.available || !icarus.iverilog || !icarus.root) return fail(icarus.tool.why ?? "Icarus Verilog isn't installed");
  const all = new Map([...sources.values()].flatMap((s) => s.files.map((f) => [f.name, f.text] as const)));
  const mains = [...new Set(parts.map((p) => p.file))];
  for (const f of mains) if (!all.has(f)) return fail(`${f} isn't in the cell any more`);
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "zhinu-verilog-")));
  try {
    for (const [name, text] of all) writeFileSync(join(dir, name), text, "latin1");
    const marker = `Zhinu Verilog runs ${randomBytes(8).toString("hex")}`;
    writeFileSync(join(dir, VERILOG_TOP_FILE), verilogTop(parts, marker));
    // Each part's file is a unit of its own: its `define, `timescale and `default_nettype never reach another part's, and
    // without a `timescale it counts in nanoseconds whatever the others say (-u, and `resetall for Icarus's own 1 s).
    const units = mains.map((file, i) => ({ file, unit: `zhinu-unit-${i}.v` }));
    for (const u of units) writeFileSync(join(dir, u.unit), `\`resetall\n\`timescale 1ns/1ps\n\`include "${u.file}"\n`);
    const names = new Set(all.keys());
    // .sv files are SystemVerilog; a .v file keeps Verilog's own words (`logic` or `do` may be a signal's name in one).
    const gen = mains.some((f) => /\.sv$/i.test(f)) ? ["-g2012"] : [];
    const run = (args: string[], files: string[]) => {
      const [c, a] = compileBox(icarus.iverilog!, [...gen, ...args, ...files], dir, icarus);
      return program(c, a, { cwd: dir, timeoutMs: COMPILE_MS });
    };
    const slow = `Icarus took longer than ${COMPILE_MS / 1000} s to compile it and was stopped`;
    // First what the preprocessor reads. Its messages could quote a file it shouldn't have, so they wait for this check.
    // Each unit by itself, as it is compiled: what one defines could hide another's `include here.
    for (const { file, unit } of units) {
      const pre = await run(["-E", "-Mall=zhinu-reads.txt", "-o", "zhinu-pre.v"], [unit]);
      if (pre.timedOut) return fail(slow);
      let reads: string[];
      try {
        reads = readFileSync(join(dir, "zhinu-reads.txt"), "utf8").split("\n").map((l) => l.trim().replace(/^(\.\/)+/, "")).filter(Boolean);
      } catch {
        return fail("Icarus couldn't read the files (its preprocessor stopped)");
      }
      rmSync(join(dir, "zhinu-reads.txt"));
      const outside = reads.find((f) => f !== unit && !names.has(f));
      if (outside) return fail(`${mains.length > 1 ? `${file}: ` : ""}it includes ${outside.slice(0, 120)}: only files in the cell's ${VERILOG_DIR} folder, by their plain name written in the source`);
      if (pre.code !== 0) {
        const p = icarusProblems(pre.out, names);
        const gone = p.some((x) => /^Include file .* not found/i.test(x.text));
        return p.length ? { problems: gone ? [...p, { text: `Only files in the cell's ${VERILOG_DIR} folder can be included, by their plain name` }] : p } : fail(`Icarus couldn't read the files: ${lastSaid(pre.out)}`);
      }
    }
    const made = await run(["-Wimplicit", "-Wportbind", "-Wselect-range", "-u", "-s", VERILOG_TOP, "-o", "zhinu-out.vvp"], [VERILOG_TOP_FILE, ...units.map((u) => u.unit)]);
    if (made.timedOut) return fail(slow);
    // A file that ends too early is only noticed after it, in the unit's own line: say it of the file's end.
    const ends = made.out.replace(/^(?:\.\/)?zhinu-unit-(\d+)\.v:\d+:/gm, (l, i: string) => ((u) => (u ? `${u.file}:${all.get(u.file)!.trimEnd().split("\n").length}:` : l))(units[Number(i)]));
    const said = icarusProblems(ends, names);
    if (made.code !== 0 || !existsSync(join(dir, "zhinu-out.vvp"))) {
      const errors = said.filter((p) => !p.warning);
      const old = !gen.length && [...all].some(([n, t]) => /\.v$/i.test(n) && /\b(logic|always_ff|always_comb|always_latch|typedef|enum)\b/.test(blankVerilog(t)));
      return { problems: [...(errors.length ? errors : [{ text: `Icarus couldn't compile it: ${lastSaid(made.out)}` }]), ...(old ? [{ text: "This looks like SystemVerilog: give the file the ending .sv." }] : [])] };
    }
    // Linux stops Icarus there; elsewhere it is only refused.
    if (statSync(join(dir, "zhinu-out.vvp")).size >= COMPILE_FILE_KB * 1024) return fail(`it compiles to over ${COMPILE_FILE_KB / 1024} MB, more than Qixi runs`);
    const vvp = readFileSync(join(dir, "zhinu-out.vvp"), "latin1");
    const bad = compiledProblem(vvp, icarus.root, new Set([...names].filter((n) => /\.(hex|mem)$/i.test(n)))) ?? parts.map((p) => portProblem(vvp, p)).find(Boolean);
    if (bad) return fail(bad);
    // `$finish(0)` ends the Verilog without a word, and its outputs would hold with nothing said: make it say so.
    const heard = vvp.replace(/"\$finish", \d+'s?b[01]+ \{0 0 0\}/g, '"$finish" {0 0 0}');
    return { vvp: heard, marker, parts, files: [...all].map(([name, text]) => ({ name, text })), warnings: said.filter((p) => p.warning) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const lastSaid = (out: string) => out.split("\n").map((l) => l.trim()).filter((l) => l && !/preprocessing Verilog program|error\(s\) during elaboration|^\*+/.test(l)).slice(-3).join(" · ").slice(0, 400) || "no message";
export const problemText = (p: VerilogProblem) => `${p.file ? `${p.file}, line ${p.line}: ` : ""}${p.text}`;

// ---------- The run ----------

const LINKS = { so: "zhinu-ivlng.so", vpi: "zhinu-ivlng.vpi", vvp: "zhinu-libvvp.so" } as const;
const PROGRAM_FILE = "zhinu-verilog.vvp";

/**
 * Put a run's Verilog in its folder and give the deck the one `d_cosim` model line. Every path in it is a plain name in
 * the run's folder (links to the libraries), so no path's capitals, spaces or quotes reach ngspice.
 */
export function startVerilog(c: CompiledVerilog, deck: string, dir: string, icarus: Icarus, link: { so: string; vpi: string }): string {
  for (const f of c.files) writeFileSync(join(dir, f.name), f.text, "latin1");
  writeFileSync(join(dir, PROGRAM_FILE), c.vvp, "latin1");
  for (const [from, to] of [[link.so, LINKS.so], [link.vpi, LINKS.vpi], [icarus.libvvp!, LINKS.vvp]] as const) {
    if (process.platform === "win32") copyFileSync(from, join(dir, to));
    else symlinkSync(realpathSync(from), join(dir, to));
  }
  const [title = "", ...rest] = deck.split("\n");
  return [title, "* Zhinü: starts the parts' Verilog (D0527); only Qixi adds this line", `.model ${VERILOG_MODEL} d_cosim(simulation="./${LINKS.so}" sim_args=["${PROGRAM_FILE}"] lib_args=["./${LINKS.vvp}" "./${LINKS.vpi}"])`, ...rest].join("\n");
}

/** What the run leaves: the person's own files and their results. */
export function clearVerilog(dir: string): void {
  for (const f of [...Object.values(LINKS), PROGRAM_FILE]) rmSync(join(dir, f), { force: true });
}

/** What a job keeps of a program's output (jobs.ts, its default): the rest is lost. */
const LOG_KEPT = 32 << 20;

/**
 * Why a finished run's voltages can't be trusted, from ngspice's log (undefined: the Verilog ran). ngspice exits well and
 * writes every output as 0 V when the link fails (seen: "d_cosim failed to load simulation binary").
 */
export function verilogProblem(log: string, marker: string): string | undefined {
  const said = log.split("\n").map((l) => l.trim()).filter((l) => /failed to load simulation binary|no entry function|Icarus shim failed|mismatched XSPICE\/co-simulator|can not be reused|Cannot open (shared|dynamic) library|Cannot open DLL|unable to find definition of model/i.test(l));
  if (/unable to find definition of model|unknown model type/i.test(log) && /d_cosim/i.test(log)) return "this ngspice has no d_cosim code model, which runs the Verilog. Use the ngspice that comes with Qixi, or a newer one";
  if (said.length) return `ngspice's link to Icarus failed, so the parts' outputs mean nothing: ${[...new Set(said)].slice(0, 3).join(" · ").slice(0, 500)}`;
  // Icarus ran ahead of the circuit, which then changed in that time: an input would reach the Verilog late (d_cosim, vpi.c).
  if (/time reversal/i.test(log)) return "the Verilog and the circuit lost step, so the parts' outputs can't be trusted: the simulation's time step is too long for how fast the Verilog's outputs change. Give the .tran a largest step (its fourth number) well below the shortest time between two changes, such as .tran 5n 20u 0 5n";
  if (log.length >= LOG_KEPT) return `the Verilog prints more than ${LOG_KEPT >> 20} MB, so what went wrong after that can't be seen: print less ($display)`;
  if (!log.includes(marker)) return "the Verilog never started, or was ended while it ran (it may use 2 GB of memory), so the parts' outputs mean nothing";
  return undefined;
}

// The bridges and the link hand on a first value 1 ns after the start.
const when = (s: number) => (s < 2e-9 ? "the start" : s < 1e-6 ? `${Number((s * 1e9).toPrecision(4))} ns` : s < 1e-3 ? `${Number((s * 1e6).toPrecision(4))} µs` : `${Number((s * 1e3).toPrecision(4))} ms`);

/**
 * The outputs that were unknown (x) or switched off (z) in a run, from ngspice's own record of the digital nodes. Off onto
 * a net with analog parts is an error: ngspice's bridge reads z as a low (dac_bridge looks at the state only), a voltage
 * nothing gives.
 */
export function verilogLevels(parts: readonly VerilogUse[], bridges: readonly BridgeUse[], vcd: string | undefined): { error?: string; warnings: string[] } {
  const signals = new Map((vcd === undefined ? [] : parseVcd(vcd)).map((s) => [s.name.toLowerCase(), s]));
  const warnings: string[] = [];
  const unseen: string[] = [];
  for (const p of parts) {
    for (const b of p.bits) {
      if (b.dir !== "output" || !b.node) continue;
      const s = signals.get(b.node.toLowerCase());
      if (!s) {
        unseen.push(`${p.ref} ${b.label}`);
        continue;
      }
      const pin = `${p.ref} pin ${b.pinName && b.pinName !== "~" ? b.pinName : b.pin} (${b.net})`;
      const spans = (v: string) => s.v.flatMap((x, i) => (x === v ? [{ from: s.t[i]!, to: s.t[i + 1] }] : []));
      const off = spans("z")[0];
      if (off && bridges.some((x) => x.dir === "dac" && x.digitalNode === b.node)) return { warnings, error: `${pin}: the Verilog switches output ${b.label} off (z) at ${when(off.from)}. What the net does then isn't simulated, and ngspice would have shown it as low. Drive it 0 or 1` };
      const unknown = spans("x");
      if (unknown.length) {
        const f = unknown[0]!;
        warnings.push(`${pin} is unknown (x) from ${when(f.from)} ${f.to === undefined ? "to the end" : `to ${when(f.to)}`}${unknown.length > 1 ? ` and ${unknown.length - 1} more time${unknown.length > 2 ? "s" : ""}` : ""}: drawn half way between low and high, which is not a real voltage. Usual cause: a reg nothing has given a value yet (no reset pulse, no initial value); else an input that floats or sits between low and high.`);
      }
    }
  }
  if (unseen.length) warnings.push(`ngspice left no record of ${unseen.slice(0, 8).join(", ")}${unseen.length > 8 ? " and more" : ""}, so whether ${unseen.length > 1 ? "these outputs were" : "this output was"} ever unknown (x) or switched off (z) can't be told.`);
  return { warnings };
}

/** `$finish` (or `$fatal`) in the Verilog: its outputs stay as they were from then on. */
export const verilogFinished = (log: string): string | undefined => {
  const fatal = /^FATAL: (?:\.\/)?(\S+):(\d+): ?(.*)$/m.exec(log);
  if (fatal) return `The Verilog stopped itself with an error ($fatal, ${fatal[1]} line ${fatal[2]}${fatal[3]!.trim() ? `: ${fatal[3]!.trim().slice(0, 200)}` : ""}): its outputs stay as they were from then on.`;
  const m = /^(?:\.\/)?(\S+):(\d+): \$finish called at/m.exec(log);
  return m ? `The Verilog ended itself ($finish, ${m[1]} line ${m[2]}): its outputs stay as they were from then on.` : undefined;
};
