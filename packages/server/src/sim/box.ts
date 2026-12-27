/**
 * The one place that starts ngspice (Q0095). A test (box-only.test.ts) fails when another one appears.
 *
 * ngspice runs commands: a `.control` script, `shell`, backquotes, a code model that starts a program. So on Linux every
 * start of it is in bubblewrap (fence.ts): the system's programs and libraries, ngspice, the files this run names, and an
 * empty folder to write. No home folder, no settings or keys, no network, no other processes, no /proc.
 *
 * It never touches the run's own folder: it works in a copy (`<cache>/simulations/zhinu-box-…`) that appears in the box
 * under the run folder's name. When everything in the box has ended, plain files are copied out of it (`collect`). So a
 * link, a pipe or a huge file that a script makes is never where the rest of Qixi reads, not even while it runs.
 *
 * What it needs from the system (docs/server.md has it for people):
 *  - bubblewrap 0.5 or newer at one of fence.ts BWRAP's places, /bin/sh, and util-linux's `prlimit`;
 *  - user namespaces for bubblewrap: `kernel.unprivileged_userns_clone` 1 where that exists; on Ubuntu 24.04, whose
 *    `kernel.apparmor_restrict_unprivileged_userns` is 1, an AppArmor profile for /usr/bin/bwrap with `userns,`;
 *  - inside a systemd service: no RestrictNamespaces; /proc in full only for circuits with firmware or Verilog. And no
 *    `--hostname` here: the service's ProtectHostname refuses it, and then nothing starts (the computer's name shows inside).
 * All of bubblewrap's options are in fence.ts `fenceArgs` and in `command` here, nowhere else.
 *
 * On a server (QIXI_SERVER=1) nothing is simulated when the box doesn't work. On a person's own computer without one,
 * ngspice runs as it did before, behind the approvals of D0124.
 *
 * Its limits: it shares the computer's kernel. Enough for people who were invited, not for strangers (Q0078).
 */
import { execFile } from "node:child_process";
import { closeSync, constants, copyFileSync, createReadStream, createWriteStream, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdtemp, opendir, rm, stat } from "node:fs/promises";
import { homedir, release, totalmem } from "node:os";
import { basename, dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { isInside } from "@zhinu/kb-host";
import { withoutKbEnv } from "@zhinu/core";
import { asked } from "../access/limits.ts";
import { BWRAP, fenceArgs, programFolder, secrets } from "../fence.ts";
import { JobError, type JobOwner, jobs, type RunResult } from "../jobs.ts";
import { syscallFilter } from "./box-filter.ts";

// ---------- Where it must be, and whether it works ----------

interface Server {
  /** The knowledge base: models are read from what people in it share (sharedKbPath), nothing else of it. */
  kb: string;
  /** Folders beside it with models anybody may read: KiCad's, Qixi's generic ones. */
  libraries: () => string[];
  shared: (rel: string) => boolean;
}
let server: Server | undefined;
/** This Qixi is a server: from now on ngspice only runs in the box. Never taken back. */
export function simulationsOnServer(s: Server): void {
  server = s;
}
/** Nothing may be simulated here without the box. */
export const boxNeeded = (): boolean => !!server || process.env["QIXI_SERVER"] === "1";

export interface BoxState {
  works: boolean;
  /** Why not, in words. */
  why?: string;
  /** A server: without it nothing is simulated. */
  needed: boolean;
}

const PRLIMIT = ["/usr/bin/prlimit", "/bin/prlimit", "/run/current-system/sw/bin/prlimit"].find((p) => existsSync(p));
let state: { at: number; works: boolean; why?: string } | undefined;
let asking: Promise<BoxState> | undefined;

const said = (): BoxState => ({ works: !!state?.works, ...(state?.why ? { why: state.why } : {}), needed: boxNeeded() });

/** Try the box: a shell in it must start, not see the accounts, and not be allowed another user namespace. Kept once it worked; else tried again after a minute (`fresh`: now). */
export function boxState(fresh = false): Promise<BoxState> {
  if (state && !fresh && (state.works || Date.now() - state.at < 60_000)) return Promise.resolve(said());
  return (asking ??= (async () => {
    let why: string | undefined;
    const off = process.env["ZHINU_PYTHON_CONTAIN"]; // tests: pretend a computer can't (python/native.ts)
    if (process.platform !== "linux") why = "only Linux has it";
    else if (off && off !== "bubblewrap") why = "ZHINU_PYTHON_CONTAIN switches it off";
    else if (!BWRAP) why = "bubblewrap isn't installed (its package is called bubblewrap)";
    else if (!PRLIMIT) why = "the program prlimit isn't there (it is in the package util-linux)";
    else {
      const scratch = await makeScratch();
      try {
        const [cmd, args] = command(["/bin/sh", "-c", '[ -e /etc/shadow ] || grep -q ^root: /etc/passwd && echo sees; unshare -U true 2>/dev/null && echo nests; : > here && echo held'], { scratch, at: ["/box"], reads: [], limits: LIMITS.own, proc: false });
        const r = await quietly(cmd, args, { cwd: "/", env: boxEnv({}), timeoutMs: 10_000 });
        const lines = r.stdout.split("\n").filter(Boolean);
        if (r.code !== 0 || !lines.includes("held")) {
          const last = r.stderr.trim().split("\n").pop()?.slice(0, 200) || "it gave no answer";
          why = `bubblewrap can't make one here (${last})${/uid map|namespace|Operation not permitted|Permission denied/i.test(last) ? ": the system doesn't allow it user namespaces. On Ubuntu 24.04 it needs an AppArmor profile (docs/server.md)" : ""}`;
        } else if (lines.includes("sees")) why = "it doesn't hide the computer's files";
        else if (lines.includes("nests") && syscallFilter()) why = "its filter for system calls doesn't hold";
      } catch (e) {
        why = (e as Error).message;
      } finally {
        await dropScratch(scratch);
      }
    }
    state = { at: Date.now(), works: !why, ...(why ? { why } : {}) };
    if (server) tell();
    return said();
  })().finally(() => (asking = undefined)));
}

/** For `qixi-server status`, which can't ask from inside the service, where the box has to work: the last answer, in the cache. */
export const SAID_FILE = "sandbox.txt";
function tell(): void {
  try {
    mkdirSync(scratchRoot(), { recursive: true, mode: 0o700 });
    writeFileSync(join(scratchRoot(), SAID_FILE), `${state?.works ? "simulations run in a sandbox (bubblewrap)" : `SIMULATIONS ARE OFF, their sandbox doesn't work: ${(state?.why ?? "").replace(/[\x00-\x1f]+/g, " ")}`} (tried ${new Date().toISOString()})\n`);
  } catch {
    // It is in the log too.
  }
}

/**
 * A script of a simulation can't reach anything here, so an editor's own runs without the owner's approval (Q0095). As
 * known now: false until `boxState` has answered. Only on a server: elsewhere the approval stays as it is.
 */
export const scriptsContained = (): boolean => boxNeeded() && !!state?.works;

export const NO_BOX = (why: string | undefined) => `Simulations are off on this server: they run only in a sandbox, and it doesn't work here: ${why ?? "it wasn't tried yet"}. Its owner can mend it (docs/server.md, Simulations)`;

// ---------- Limits ----------

const MB = 1_000_000;
/**
 * All chosen, not measured needs. A result file on a server: D0526's bound, since the server reads results whole (89 MB of
 * text took 1.1 GB of memory). On one's own computer: just under what Node can read as one text (512 MiB).
 * Memory: what a run's programs hold together, looked at every LOOK_MS (a cgroup would be the kernel's own count; making
 * one needs rights the server hasn't). Not address space, but where a circuit's own limit says so (Verilog, D0527): ngspice
 * asks at once for room for every point of a .tran and every node, many GB for a long one, and fills it as it goes. Between
 * two looks the kernel's own end comes to the simulation first (oom_score_adj).
 */
export const LIMITS = {
  own: { fileBytes: 500 * MB, totalKb: Math.round((totalmem() / 1024) * 0.75) },
  server: { fileBytes: 89 * MB, totalKb: Math.min(3 * 1024 * 1024, Math.round((totalmem() / 1024) * 0.5)) },
};
type Limits = (typeof LIMITS)["own"] & { addressKb?: number };
/** Threads and programs of one run: ngspice takes a thread for each core, and Node about ten (firmware: up to eight of them). */
const TASKS = 64, TASKS_FIRMWARE = 160;
/** Files a run may leave, and may have at any time (in folders too). */
const FILES_KEPT = 200, FILES_MAX = 2000;
/** All of a run's files together, in result files. */
const FILES_TOTAL = 4;
const LOOK_MS = 150;

// ---------- The command ----------

interface Boxed {
  scratch: string;
  /** The names the run's folder has in the box; the first is where it starts. */
  at: string[];
  reads: string[];
  limits: Limits;
  proc: boolean;
  cpuS?: number;
}

/**
 * The first process of the box ends with it, and everything in it: firmware (D0526) writes its serial text just after
 * ngspice closes its pipe. So it waits for the others, 3 s at most. /proc shows only the box's: bwrap (1), this shell, those.
 */
const WAIT_FOR_ALL = `"$@"; s=$?; i=0; while [ $i -lt 60 ]; do n=0; for p in /proc/[0-9]*; do case "\${p#/proc/}" in 1|$$) ;; *) n=1 ;; esac; done; [ $n = 0 ] && break; i=$((i+1)); sleep 0.05; done; exit $s`;
/** Outside the box: when memory runs out the kernel ends the simulation first, not Qixi. On a server it also lets others go before it. */
const OUTSIDE = (nice: boolean) => `echo 1000 2>/dev/null >/proc/self/oom_score_adj; b=$1; f=$2; shift 2; if [ -n "$f" ]; then exec 9<"$f"; exec ${nice ? "nice -n 5 " : ""}"$b" --seccomp 9 "$@"; fi; exec ${nice ? "nice -n 5 " : ""}"$b" "$@"`;
/** Threads are counted for the box alone since Linux 5.14; before, a limit would count everything this user runs. */
const countsTasks = () => {
  const [a = 0, b = 0] = release().split(".").map(Number);
  return a > 5 || (a === 5 && b >= 14);
};

function command(argv: string[], b: Boxed): [string, string[]] {
  const filter = syscallFilter();
  writeFileSync(join(b.scratch, "passwd"), `qixi:x:${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}::/tmp:/bin/sh\n`);
  const file = filter ? join(b.scratch, "filter") : "";
  if (filter) writeFileSync(file, filter);
  const limits = ["--core=0", ...(b.limits.addressKb ? [`--as=${b.limits.addressKb * 1024}`] : []), `--fsize=${b.limits.fileBytes}`, "--nofile=256", ...(b.cpuS ? [`--cpu=${b.cpuS}`] : []), ...(countsTasks() ? [`--nproc=${b.proc ? TASKS_FIRMWARE : TASKS}`] : [])];
  const fence = fenceArgs({ reads: b.reads, writes: { from: join(b.scratch, "run"), at: b.at }, chdir: b.at[0]!, tmp: join(b.scratch, "tmp"), accounts: join(b.scratch, "passwd"), proc: b.proc });
  return ["/bin/sh", ["-c", OUTSIDE(boxNeeded()), "sh", BWRAP!, file, ...fence, PRLIMIT!, ...limits, "--", ...(b.proc ? ["/bin/sh", "-c", WAIT_FOR_ALL, "sh"] : []), ...argv]];
}

/** Nothing of the server's environment: a script can print it. `extra`: what this run needs. */
function boxEnv(extra: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/tmp", TMPDIR: "/tmp" };
  for (const k of ["LANG", "LC_ALL", "LC_NUMERIC"]) if (process.env[k]) env[k] = process.env[k];
  // A person's own settings for ngspice.
  if (!boxNeeded()) for (const [k, v] of Object.entries(process.env)) if (/^(SPICE_|NGSPICE_|OMP_)/.test(k) || k === "LD_LIBRARY_PATH") env[k] = v;
  return { ...env, ...extra };
}

/** A program that isn't a job: a look at a version. */
function quietly(cmd: string, args: string[], o: { cwd?: string; env: NodeJS.ProcessEnv; timeoutMs: number }): Promise<RunResult> {
  return new Promise((done) =>
    execFile(cmd, args, { ...(o.cwd ? { cwd: o.cwd } : {}), env: o.env, timeout: o.timeoutMs, killSignal: "SIGKILL", windowsHide: true, maxBuffer: 1 << 20 }, (e, stdout, stderr) => done({ stdout, stderr: stderr || (e?.message ?? ""), code: e ? (typeof e.code === "number" ? e.code : 1) : 0 })),
  );
}

// ---------- The box's own folder ----------

const scratchRoot = () => join(process.env["ZHINU_CACHE_DIR"] || join(homedir(), ".cache", "zhinu"), "simulations");
const SCRATCH = "zhinu-box-";
let swept = false;
async function makeScratch(): Promise<string> {
  const root = scratchRoot();
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!swept) {
    swept = true;
    // Left by a Qixi that was ended in the middle; no run takes a day.
    for (const n of readdirSync(root)) if (n.startsWith(SCRATCH) && Date.now() - (lstatSync(join(root, n), { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 86_400_000) await dropScratch(join(root, n));
  }
  const dir = realpathSync(await mkdtemp(join(root, SCRATCH)));
  mkdirSync(join(dir, "run"));
  mkdirSync(join(dir, "tmp"));
  return dir;
}
/** Removes it, folders a script made unreadable too. */
async function dropScratch(dir: string): Promise<void> {
  const gone = () => rm(dir, { recursive: true, force: true, maxRetries: 2 });
  // Nearly always a handful of files: at once, a third of the work of rm's own steps. Many: beside other work.
  try {
    if (readdirSync(join(dir, "run")).length + readdirSync(join(dir, "tmp")).length < 50) return rmSync(dir, { recursive: true, force: true });
  } catch {
    // below
  }
  await gone().catch(async () => {
    await quietly("/bin/chmod", ["-R", "u+rwX", "--", dir], { env: { PATH: "/usr/bin:/bin" }, timeoutMs: 30_000 });
    await gone().catch(() => undefined);
  });
}

/** Files and bytes in a folder; stops counting at FILES_MAX. Links aren't followed. */
async function usage(dir: string): Promise<{ files: number; bytes: number }> {
  let files = 0, bytes = 0;
  const todo = [dir];
  for (let d = todo.pop(); d !== undefined && files <= FILES_MAX; d = todo.pop()) {
    try {
      for await (const e of await opendir(d)) {
        if (++files > FILES_MAX) break;
        if (e.isDirectory()) todo.push(join(d, e.name));
        else if (e.isFile()) bytes += (await stat(join(d, e.name)).catch(() => undefined))?.size ?? 0;
      }
    } catch {
      // gone meanwhile, or closed to us
    }
  }
  return { files, bytes };
}

/** What a process and all it started hold in memory of their own (kB), and how many there are. */
function held(pid: number): { kb: number; tasks: number } {
  let kb = 0, tasks = 0;
  const todo = [pid];
  for (let p = todo.pop(); p !== undefined && tasks < 1000; p = todo.pop()) {
    try {
      const s = readFileSync(`/proc/${p}/status`, "utf8");
      kb += Number(/^RssAnon:\s+(\d+)/m.exec(s)?.[1] ?? 0) + Number(/^RssShmem:\s+(\d+)/m.exec(s)?.[1] ?? 0);
      for (const t of readdirSync(`/proc/${p}/task`)) {
        tasks++;
        todo.push(...readFileSync(`/proc/${p}/task/${t}/children`, "utf8").split(" ").filter(Boolean).map(Number));
      }
    } catch {
      // ended meanwhile
    }
  }
  return { kb, tasks };
}

/** Names Qixi writes in a run's folder itself, or that agents read as instructions. */
const NOT_THEIRS = /^(run\.json|results\.jsonl|setup\.json|firmware\.json|log\.txt|plot-view\.json|(agents|claude|gemini)(\.local)?\.md)$/i;
const plainName = (n: string) => n.length <= 200 && !n.startsWith(".") && !/[\x00-\x1f\x7f<>:"|?*\\/]/.test(n) && !/[ .]$/.test(n);

/**
 * What a run left, into its real folder: plain files by plain names, copied (whatever may still hold one open in the box
 * can't change the copy), never over a file that was there before, never one that is too big. The rest is named, not taken.
 */
async function collect(from: string, to: string, before: ReadonlySet<string>, fileBytes: number): Promise<{ left: string[]; big: string[] }> {
  const left: string[] = [], big: string[] = [];
  const names: string[] = [];
  for await (const e of await opendir(from)) {
    if (before.has(e.name)) continue;
    names.push(e.name);
    if (names.length > FILES_MAX) break;
  }
  names.sort();
  let kept = 0;
  for (const name of names) {
    const say = (why: string) => left.push(`${JSON.stringify(name.slice(0, 80))} (${why})`);
    if (!plainName(name)) { say("its name"); continue; }
    if (NOT_THEIRS.test(name)) { say("a name Qixi uses itself"); continue; }
    if (kept >= FILES_KEPT) { say("too many files"); continue; }
    let fd: number;
    try {
      // Not through a link, and without waiting on a pipe.
      fd = openSync(join(from, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch {
      say("not a plain file");
      continue;
    }
    try {
      const s = fstatSync(fd);
      if (!s.isFile()) { say("not a plain file"); continue; }
      if (s.size >= fileBytes) { big.push(name); continue; }
      const out = join(to, name);
      if (lstatSync(out, { throwIfNoEntry: false })) { say("there was one before"); continue; }
      if (s.size) await pipeline(createReadStream("", { fd, autoClose: false, start: 0, end: s.size - 1 }), createWriteStream(out, { flags: "wx" }));
      else writeFileSync(out, "", { flag: "wx" });
      kept++;
    } finally {
      closeSync(fd);
    }
  }
  return { left, big };
}

/** A run's files as they are given to the box: plain copies, and Qixi's own links to libraries (Verilog). */
function giveInputs(dir: string, run: string): Set<string> {
  const there = new Set<string>();
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isSymbolicLink()) symlinkSync(readlinkSync(join(dir, e.name)), join(run, e.name));
    else if (e.isFile()) copyFileSync(join(dir, e.name), join(run, e.name), constants.COPYFILE_FICLONE);
    else if (!e.isDirectory()) continue;
    there.add(e.name);
  }
  return there;
}

// ---------- What it may read ----------

/**
 * Why a file that a deck names isn't shown in the box (undefined: it is). Everywhere: never Qixi's settings or backups. On
 * a server: only what people share in the knowledge base, KiCad's libraries and Qixi's generic models, whoever runs it,
 * since the results are for everybody who may read the cell.
 */
export function mayNotRead(file: string): string | undefined {
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    return "it isn't there";
  }
  if (secrets().some((s) => real === s || isInside(real, s))) return "Qixi's own settings are there";
  if (!boxNeeded()) return undefined;
  const under = (dir: string) => {
    try {
      const d = realpathSync(dir);
      return isInside(real, d) ? real.slice(d.length + 1) : undefined;
    } catch {
      return undefined;
    }
  };
  const inKb = server && under(server.kb);
  if (inKb !== undefined && server!.shared(inKb)) return undefined;
  if (server?.libraries().some((d) => under(d) !== undefined)) return undefined;
  return "on a server a simulation reads models only from the knowledge base's projects and libraries, KiCad's libraries and Qixi's own";
}

/** The server's folders out of a log that others read. */
function withoutFolders(log: string, dirs: string[]): string {
  if (!boxNeeded()) return log;
  const names: [string, string][] = [...dirs.map((d): [string, string] => [`${d}/`, ""]), ...dirs.map((d): [string, string] => [d, "(the run's folder)"]), ...(server ? [[server.kb, "(knowledge base)"], [realOr(server.kb), "(knowledge base)"]] as [string, string][] : []), [scratchRoot(), "(cache)"], [process.env["ZHINU_CACHE_DIR"] ?? "", "(cache)"], [join(import.meta.dirname, "../../../.."), "(Qixi)"], [homedir(), "(home folder)"]];
  return names.filter(([p]) => p.length > 1).reduce((t, [p, w]) => t.replaceAll(p, w), log);
}
const realOr = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

// ---------- Starting it ----------

export interface NgspiceStart {
  /** The program and its arguments: ngspice, or the Python that drives its library. */
  argv: string[];
  /** Folders and files of ngspice's own that it reads: its programs' folders are added. */
  own: string[];
  env?: NodeJS.ProcessEnv;
  timeoutMs: number;
}

/** A look at what ngspice or Python says of itself: no job, no folder. `inBox` false: known not to work in it (a person's own computer only). */
export async function askNgspice(s: NgspiceStart, inBox = true): Promise<RunResult> {
  const box = await boxState();
  if (box.works && inBox) {
    const scratch = await makeScratch();
    try {
      const [cmd, args] = command(s.argv, { scratch, at: ["/box"], reads: [programFolder(s.argv[0]!), s.argv[0]!, ...s.own], limits: limits(), proc: false });
      return await quietly(cmd, args, { cwd: "/", env: boxEnv(s.env ?? {}), timeoutMs: s.timeoutMs });
    } finally {
      await dropScratch(scratch);
    }
  }
  if (box.needed) return { stdout: "", stderr: NO_BOX(box.why), code: 1 };
  return quietly(s.argv[0]!, s.argv.slice(1), { env: { ...withoutKbEnv(process.env), ...s.env }, timeoutMs: s.timeoutMs });
}

const limits = () => (boxNeeded() ? LIMITS.server : LIMITS.own);

export interface NgspiceRun extends NgspiceStart {
  /** The run's folder, with the deck in it. */
  dir: string;
  /** Files the deck names (included.ts), checked by `mayNotRead`. */
  models: string[];
  job: JobOwner;
  onStart?: ((jobId: string) => void) | undefined;
  /** It starts programs of Qixi's own (firmware, Verilog): they see /proc, may be more, and are waited for. */
  helpers?: boolean | undefined;
  /** A smaller limit for one result file. */
  fileBytes?: number | undefined;
  /** The most address space one program may have (Verilog's limit, D0527). */
  addressKb?: number | undefined;
  /** False: this ngspice is known not to run in the box (a person's own computer only). */
  inBox?: boolean | undefined;
}

export interface NgspiceRan extends RunResult {
  /** What Qixi says of the run's files, for its log. */
  notes: string[];
  /** Result files over the limit: not kept. */
  big: string[];
  fileBytes: number;
}

/** Run a deck to its end, as a job (D0251). Its files are in `dir` when it returns, also when it throws a JobError. */
export async function startNgspice(r: NgspiceRun): Promise<NgspiceRan> {
  const label = r.job.label ?? "ngspice simulation", by = r.job.by ? { by: r.job.by } : {};
  const box = await boxState();
  const inBox = box.works && (r.inBox !== false || box.needed);
  if (!inBox) {
    if (box.needed) throw new Error(NO_BOX(box.why));
    const job = jobs.run({ kind: "ngspice", label, ...by, command: r.argv[0]!, args: r.argv.slice(1), cwd: r.dir, timeoutMs: r.timeoutMs, env: { ...withoutKbEnv(process.env), ...r.env } });
    r.onStart?.(job.id);
    const unwatch = asked()?.watchFolder(r.dir, (why) => jobs.cancel(job.id, why));
    try {
      return { ...(await job.done), notes: [], big: [], fileBytes: Infinity };
    } finally {
      unwatch?.();
    }
  }
  const no = r.models.map((f) => [f, mayNotRead(f)] as const).find(([, why]) => why);
  if (no) throw new Error(`The simulation reads ${withoutFolders(no[0], [])}: ${no[1]}`);
  const scratch = await makeScratch(), run = join(scratch, "run");
  let unwatch: (() => void) | undefined, look: ReturnType<typeof setTimeout> | undefined, ended = false, over: string | undefined;
  try {
    const before = giveInputs(r.dir, run);
    const lim = { ...limits(), ...(r.fileBytes ? { fileBytes: Math.min(r.fileBytes, limits().fileBytes) } : {}), ...(r.addressKb ? { addressKb: r.addressKb } : {}) };
    const real = realpathSync(r.dir), dirs = [...new Set([real, r.dir])];
    // A person's own ngspice settings; on a server there are none.
    const rc = join(homedir(), ".spiceinit"), mine = !box.needed && existsSync(rc) && !mayNotRead(rc);
    const env = boxEnv({ ...(mine ? { HOME: homedir() } : {}), ...r.env });
    const [cmd, args] = command(r.argv, { scratch, at: [real, ...dirs.slice(1)], reads: [programFolder(r.argv[0]!), r.argv[0]!, ...r.own, ...r.models, ...(mine ? [rc] : [])], limits: lim, proc: !!r.helpers, cpuS: Math.ceil(r.timeoutMs / 1000) * 8 });
    const job = jobs.run({ kind: "ngspice", label, ...by, command: cmd, args, cwd: "/", timeoutMs: r.timeoutMs, env, endedBy: signalOf });
    r.onStart?.(job.id);
    // On a server (Q0059): stopped when its results fill the disk or the person's day.
    unwatch = asked()?.watchFolder(run, (why) => jobs.cancel(job.id, why));
    const stop = (why: string) => {
      over ??= why;
      jobs.cancel(job.id, why);
    };
    const watch = async () => {
      const pid = jobs.get(job.id)?.pid, h = pid ? held(pid) : undefined, u = await usage(scratch);
      if (h && h.kb > lim.totalKb) stop(`it took more than ${Number((lim.totalKb / 1024 / 1024).toFixed(1))} GB of memory`);
      else if (h && h.tasks > 2 * TASKS_FIRMWARE) stop("it started too many programs");
      else if (u.files > FILES_MAX) stop(`it made more than ${FILES_MAX} files`);
      else if (u.bytes > FILES_TOTAL * lim.fileBytes) stop(`it wrote more than ${Math.round((FILES_TOTAL * lim.fileBytes) / MB)} MB`);
      if (!ended) look = setTimeout(() => void watch(), LOOK_MS);
    };
    look = setTimeout(() => void watch(), LOOK_MS);
    const clean = (t: string) => withoutFolders(t, dirs);
    const files = async () => {
      ended = true;
      const c = await collect(run, r.dir, before, lim.fileBytes);
      return { notes: c.left.length ? [`Zhinü: not kept from the run's folder: ${c.left.slice(0, 10).join(", ")}${c.left.length > 10 ? ` and ${c.left.length - 10} more` : ""}.`] : [], big: c.big, fileBytes: lim.fileBytes };
    };
    try {
      const out = await job.done;
      return { ...out, stdout: clean(out.stdout), stderr: clean(out.stderr), ...(await files()) };
    } catch (e) {
      const f = await files();
      if (!(e instanceof JobError)) throw e;
      const why = over ? `${label} was stopped: ${over}` : clean(e.message);
      throw new JobError(over ? "crashed" : e.reason, why, { stdout: clean(e.stdout), stderr: [clean(e.stderr), ...f.notes].join("\n") });
    }
  } finally {
    ended = true;
    clearTimeout(look);
    unwatch?.();
    await dropScratch(scratch);
  }
}

/** bubblewrap ends with 128 + the signal that ended what is in it. Only those a program doesn't choose: a script can end ngspice with any number. */
const ENDINGS: Record<number, string> = { 132: "SIGILL", 134: "SIGABRT", 135: "SIGBUS", 136: "SIGFPE", 137: "SIGKILL", 139: "SIGSEGV", 152: "SIGXCPU", 153: "SIGXFSZ", 159: "SIGSYS" };
const signalOf = (code: number): string | undefined => ENDINGS[code];

/** For tests: the command as a run would start it, in a folder made with `run` and `tmp` in it. */
export const boxCommand = (argv: string[], reads: string[], scratch: string): [string, string[]] => command(argv, { scratch, at: ["/box"], reads: [programFolder(argv[0]!), ...reads], limits: limits(), proc: true });

/** For tests: its folders that are there now. */
export const scratchFolders = () => (existsSync(scratchRoot()) ? readdirSync(scratchRoot()).filter((n) => basename(n).startsWith(SCRATCH)) : []);

/** A line for Python about itself (which folders it needs), before anything of ngspice: outside the box, with no deck. */
export const askPython = async (argv: string[]): Promise<string> => (await quietly(argv[0]!, argv.slice(1), { env: withoutKbEnv(process.env), timeoutMs: 10_000 })).stdout.trim();
