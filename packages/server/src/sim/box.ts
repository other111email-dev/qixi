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
 *  - inside a systemd service: no RestrictNamespaces, and no
 *    `--hostname` here: the service's ProtectHostname refuses it, and then nothing starts (the computer's name shows inside).
 * All of bubblewrap's options are in fence.ts `fenceArgs` and in `command` here, nowhere else.
 *
 * On a server (QIXI_SERVER=1) nothing is simulated when the box doesn't work. On a person's own computer without one,
 * ngspice runs as it did before, behind the approvals of D0124.
 *
 * Its limits: it shares the computer's kernel. Enough for people who were invited, not for strangers (Q0078).
 */
import { execFile } from "node:child_process";
import { closeSync, constants, copyFileSync, createReadStream, createWriteStream, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statfsSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdtemp, open, opendir, readdir, readFile, rm, stat } from "node:fs/promises";
import { homedir, release, totalmem } from "node:os";
import { basename, dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { isInside } from "@zhinu/kb-host";
import { RAW_MAX, VCD_MAX, withoutKbEnv } from "@zhinu/core";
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
  // One thread reads for everybody. ngspice writes 22 characters a value, so its largest file here has 4 million.
  RAW_MAX.values = 5_000_000;
  VCD_MAX.words = 3_000_000;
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
        const [cmd, args] = command(["/bin/sh", "-c", '[ -e /etc/shadow ] || grep -q ^root: /etc/passwd && echo sees; unshare -U true 2>/dev/null && echo nests; : > here && echo held'], { scratch, at: ["/box"], reads: [], limits: LIMITS.own, helpers: true });
        const r = await quietly(cmd, args, { cwd: "/", env: boxEnv({}), timeoutMs: 10_000 });
        const lines = r.stdout.split("\n").filter(Boolean);
        if (r.code !== 0 || !lines.includes("held")) {
          const last = r.stderr.trim().split("\n").pop()?.slice(0, 200) || "it gave no answer";
          why = `bubblewrap can't make one here (${last})${/uid map|namespace|Operation not permitted|Permission denied/i.test(last) ? ": the system doesn't allow it user namespaces. On Ubuntu 24.04 it needs an AppArmor profile (Qixi Q0095)" : ""}`;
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

export const NO_BOX = (why: string | undefined) => `Simulations are off on this server: they run only in a sandbox, and it doesn't work here: ${why ?? "it wasn't tried yet"}. Its owner can mend it (\`sudo qixi-server status\` says how it went; Qixi Q0095 what it needs)`;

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
/** Open files of one process: with firmware or Verilog, Node's own too. */
export const OPEN = 64, OPEN_FIRMWARE = 256;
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
  /** Qixi's own programs beside ngspice (firmware, Verilog). */
  helpers: boolean;
  cpuS?: number;
}

/**
 * The first process of the box ends with it, and everything in it: firmware (D0526) writes its serial text just after
 * ngspice closes its pipe. So it waits for the others, 3 s at most: `kill -0 -1` asks whether anything but bubblewrap and
 * this shell is left in the box.
 */
const WAIT_FOR_ALL = `"$@"; s=$?; i=0; while [ $i -lt 60 ] && kill -0 -1 2>/dev/null; do i=$((i+1)); sleep 0.05; done; exit $s`;
/** Bubblewrap says there which process is the first of its box. Not in the box. */
const INFO = "info";
/** Outside the box: when memory runs out the kernel ends the simulation first, not Qixi. On a server it also lets others go before it. */
const OUTSIDE = (nice: boolean) => `echo 1000 2>/dev/null >/proc/self/oom_score_adj; b=$1; f=$2; exec 8>"$3"; shift 3; if [ -n "$f" ]; then exec 9<"$f"; exec ${nice ? "nice -n 5 " : ""}"$b" --seccomp 9 "$@"; fi; exec ${nice ? "nice -n 5 " : ""}"$b" "$@"`;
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
  const limits = ["--core=0", ...(b.limits.addressKb ? [`--as=${b.limits.addressKb * 1024}`] : []), `--fsize=${b.limits.fileBytes}`, `--nofile=${b.helpers ? OPEN_FIRMWARE : OPEN}`, ...(b.cpuS ? [`--cpu=${b.cpuS}`] : []), ...(countsTasks() ? [`--nproc=${b.helpers ? TASKS_FIRMWARE : TASKS}`] : [])];
  const fence = fenceArgs({ reads: b.reads, writes: { from: join(b.scratch, "run"), at: b.at }, chdir: b.at[0]!, tmp: join(b.scratch, "tmp"), accounts: join(b.scratch, "passwd") });
  return ["/bin/sh", ["-c", OUTSIDE(boxNeeded()), "sh", BWRAP!, file, join(b.scratch, INFO), "--info-fd", "8", ...fence, PRLIMIT!, ...limits, "--", ...(b.helpers ? ["/bin/sh", "-c", WAIT_FOR_ALL, "sh"] : []), ...argv]];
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

/** It went while it was looked for. Anything else (no right to, a path too long to ask for) is something that can't be seen. */
const GONE = /^(ENOENT|ENOTDIR)$/;
/** How often a look starts again when something had gone before it could be asked for its size (chosen). */
const AGAIN = 5;
/**
 * Files and bytes in a folder, room set aside in them too; stops counting at FILES_MAX. Links aren't followed. `closed`: a
 * folder that doesn't let itself be looked into. A file renamed all the time slips past one look, not past several right
 * after each other: each is counted once, by its number on the disk, under whatever name it was met. `missed`: in every one
 * of them something had gone, so there may be more (hundreds of files around it make a look slow enough for that).
 */
async function usage(dir: string): Promise<{ files: number; bytes: number; closed: boolean; missed: boolean }> {
  const sizes = new Map<string, number>();
  let files = 0, closed = false, missed = true;
  for (let k = 0; k < AGAIN && missed && !closed && files <= FILES_MAX; k++) {
    const u = await usageOnce(dir, sizes);
    files = Math.max(files, u.files);
    closed = u.closed;
    missed = u.missed;
  }
  return { files, bytes: [...sizes.values()].reduce((a, b) => a + b, 0), closed, missed };
}
async function usageOnce(dir: string, sizes: Map<string, number>): Promise<{ files: number; missed: boolean; closed: boolean }> {
  let files = 0, missed = false, closed = false;
  const todo = [dir];
  for (let d = todo.pop(); d !== undefined && files <= FILES_MAX; d = todo.pop()) {
    try {
      for await (const e of await opendir(d)) {
        if (++files > FILES_MAX) break;
        if (e.isDirectory()) todo.push(join(d, e.name));
        else if (e.isFile()) {
          const s = await stat(join(d, e.name)).catch((x) => void (GONE.test(codeOf(x)) ? (missed = true) : (closed = true)));
          if (s) sizes.set(String(s.ino), Math.max(s.size, s.blocks * 512));
        }
      }
    } catch (x) {
      if (GONE.test(codeOf(x))) missed = true;
      else closed = true;
    }
  }
  return { files, missed, closed };
}

/**
 * Of all of a run's processes: bytes of the kernel's lists of what they have mapped, and open files, that are looked
 * through (chosen). Node has about 50 kB of such a list, so eight emulators stay far under it. More is too much to look at.
 */
const MAPS_MAX = 1_500_000, FDS_MAX = 5000;
interface Held {
  /** Memory of their own with its page tables and what is swapped out, and what they share with nobody outside (kB). */
  kb: number;
  tasks: number;
  /** Bytes on disk that no folder shows: files deleted while open or mapped. */
  bytes: number;
  /** One of them can't be looked at. */
  hides: boolean;
  /** There is more than is looked through. */
  tooMuch: boolean;
  /** A program whose threads came and went so that none could be looked at. */
  churns: boolean;
  /** Why it `hides` or `churns`, for the server's log. */
  why: string;
}
const codeOf = (e: unknown) => (e as NodeJS.ErrnoException).code ?? "";
/** What the kernel puts on a computer: no run can write there, and an update may have replaced one while a run has it open. */
const SYSTEMS = /^\/(usr|bin|sbin|lib|lib32|lib64|nix\/store)\//;

/**
 * A program's threads in the order to look at them: those that were there at the last look, then the first one of all,
 * then the oldest. Never as `readdir` gives them: Node sorts names as text, "10630" before "3459", and for a program
 * started just before the numbers got a digit longer that put the thread that lives shortest first.
 */
export const threadOrder = (p: number, names: string[], stayed: string[] = []): string[] => {
  const was = new Set(stayed), rank = (t: string) => (was.has(t) ? 0 : 2) + (Number(t) === p ? 0 : 1);
  return [...names].sort((a, b) => rank(a) - rank(b) || Number(a) - Number(b));
};

/**
 * What a process and all it started hold. In small steps, none of which holds the server's one thread up: a program
 * decides how much there is to read. `fileBytes`: how big one file may be.
 */
async function held(pid: number, fileBytes: number): Promise<Held> {
  let why = "", kb = 0, tasks = 0, text = 0, fds = 0, hides = false, tooMuch = false, churns = false;
  const shared = new Map<string, number>(), deleted = new Map<string, number>();
  const most = (m: Map<string, number>, k: string, v: number) => void m.set(k, Math.max(m.get(k) ?? 0, v));
  const todo = [pid];
  /** Bubblewrap itself: outside the box, and its first process inside. */
  const own = new Set(todo);
  for (let p = todo.pop(); p !== undefined && tasks < 1000 && !tooMuch; p = todo.pop()) {
    /** Its programs, and its memory: once each, however often it is looked at. */
    const kids = new Set<number>(), before = { text, fds };
    let mem = 0, seen: string[] = [];
    for (let again = 0, look = true; look && again < AGAIN; again++) {
      look = false;
      text = before.text;
      fds = before.fds;
      /** Its thread that is looked at: they share memory and open files (box-filter.ts sees to that), and the first may have ended before the rest. */
      let at = "", asked = `/proc/${p}`, gone = false, threads = 0;
      try {
        const names = threadOrder(p, await readdir(`/proc/${p}/task`), seen);
        if (!again) tasks += names.length;
        seen = names;
        for (const t of names) {
          threads++;
          asked = `/proc/${p}/task/${t}`;
          try {
            const children = (await readFile(`${asked}/children`, "utf8")).split(" ").filter(Boolean).map(Number);
            for (const c of children) kids.add(c);
            if (p === pid) for (const c of children) own.add(c);
            const status = at ? "" : await readFile(`${asked}/status`, "utf8");
            if (!/^VmSize:/m.test(status)) continue;
            at = asked;
            mem = Math.max(mem, [...status.matchAll(/^(?:RssAnon|VmPTE|VmSwap|HugetlbPages):\s+(\d+)/gm)].reduce((x, m) => x + Number(m[1]), 0));
          } catch (e) {
            if (!/^(ENOENT|ESRCH)$/.test(codeOf(e))) throw e;
            gone = true;
          }
        }
        // Threads that come and go beside one that stays are how honest programs work.
        if (gone && threads > 1 && !at) (churns = true), (why = "no thread stayed to be looked at");
        // Without memory it has ended, and nobody asked how: it holds nothing.
        if (!at || own.has(p)) continue;
        const parts: string[] = [], f = await open(`${at}/maps`, "r");
        try {
          const b = Buffer.alloc(65_536);
          for (let n = 1; n > 0 && !tooMuch; ) {
            n = (await f.read(b, 0, b.length, null)).bytesRead;
            parts.push(b.toString("latin1", 0, n));
            tooMuch = (text += n) > MAPS_MAX;
          }
        } finally {
          await f.close();
        }
        if (tooMuch) break;
        // from-to perms offset device inode path
        for (const m of parts.join("").matchAll(/^([0-9a-f]+)-([0-9a-f]+) \S+ ([0-9a-f]+) (\S+) (\d+) +(\/.*) \(deleted\)$/gm)) {
          // Shared memory is in the kernel whole while one page of it is mapped, and in none of its sums for a process. The
          // filter refuses it (box-filter.ts), and what is there all the same (/dev/zero mapped shared) got round it.
          if (/^\/(dev\/zero|memfd:|SYSV)/.test(m[6]!) && syscallFilter()) (hides = true), (why = "shared memory the filter refuses");
          // A processor without a filter: by its size as far as it shows.
          else if (/^\/(dev\/zero|memfd:|SYSV)/.test(m[6]!)) most(shared, `${m[4]} ${m[5]}`, parseInt(m[2]!, 16) - parseInt(m[1]!, 16) + parseInt(m[3]!, 16));
          // One page of a deleted file keeps all of it, and nothing here says how big it is: as big as one may be.
          else if (!SYSTEMS.test(m[6]!)) most(deleted, m[5]!, fileBytes);
        }
        // Again when one had another number before it could be asked for its size, as in `usage`.
        for (let k = 0, missed = true; k < AGAIN && missed && !tooMuch; k++) {
          missed = false;
          const names = await readdir(`${at}/fd`);
          if ((fds += names.length) > FDS_MAX) tooMuch = true;
          for (let i = 0; i < names.length && !tooMuch; i += 32) {
            const some = await Promise.all(names.slice(i, i + 32).map((n) => stat(`${at}/fd/${n}`).catch((e) => {
              if (/^(EACCES|EPERM)$/.test(codeOf(e))) throw e;
              missed = true;
            })));
            for (const s of some) if (s?.isFile() && s.nlink === 0) most(deleted, String(s.ino), s.blocks * 512);
          }
        }
      } catch (e) {
        // One that is just ending refuses too: then its memory is gone.
        if (/^(EACCES|EPERM)$/.test(codeOf(e)) && /^VmSize:/m.test(await readFile(`${at || asked}/status`, "utf8").catch(() => ""))) {
          hides = true;
          why = `refused (${codeOf(e)})`;
          continue;
        }
        // It ended meanwhile; or only the thread that was looked at did, and the others go on with what they hold: then one
        // of those that were there before and still are. Where none is, no thread stays.
        if (threads < 2) continue;
        const now = await readdir(`/proc/${p}/task`).catch(() => []), ended = basename(at || asked);
        if (now.length < 2) continue;
        look = now.some((t) => t !== ended && seen.includes(t));
        if (!look || again === AGAIN - 1) (churns = true), (why = "the threads looked at ended, others go on");
        seen = seen.filter((t) => t !== ended);
      }
    }
    kb += mem;
    todo.push(...kids);
  }
  const sum = (m: Map<string, number>) => [...m.values()].reduce((x, y) => x + y, 0);
  return { kb: kb + sum(shared) / 1024, tasks, bytes: sum(deleted), hides, tooMuch, churns, why };
}

/**
 * Bubblewrap ends when the program it started has, a moment before the kernel has ended the rest of the box: until its
 * first process is gone they may still write. True: everything has ended. `info`: what `--info-fd` wrote.
 */
export async function allEnded(info: string): Promise<boolean> {
  let pid = 0;
  try {
    pid = Number(/"child-pid":\s*(\d+)/.exec(readFileSync(info, "utf8"))?.[1] ?? 0);
  } catch {
    // it never came so far
  }
  for (const until = Date.now() + 10_000; pid > 1; await new Promise((r) => setTimeout(r, 2))) {
    try {
      // Another program may have got its number: that isn't bubblewrap.
      if (!/^\d+ \(bwrap\) [^ZX]/.test(readFileSync(`/proc/${pid}/stat`, "utf8"))) return true;
    } catch {
      return true;
    }
    if (Date.now() > until) return false;
  }
  return true;
}

/** Free space that stays on a server's disk whoever simulates; for others than owners the server's own setting holds too (access/limits.ts). Chosen. */
export const FREE = { bytes: 500 * MB };

/** Runs in the box that go on now, for when the disk gets full. */
interface Running {
  /** Free space that must stay, for whoever's run this is. */
  floor: () => number;
  /** The most bytes it had on the disk in one of the last looks: one that hides isn't seen whole by each. */
  holds: number;
  /** Looks at it now, for `holds`. */
  look: () => Promise<unknown>;
  stopping: boolean;
  stop: (why: string) => void;
}
const running = new Set<Running>();
/** How long after stopping one run its room is waited for before the next one is stopped (chosen). */
const ROOM_MS = 1500;
let madeRoom = 0;
/** Of how many looks, so about a second (chosen). */
const LOOKS = 6;
/**
 * The disk is nearly full: the run that has most on it is stopped, and only if that wasn't enough the next one. Of those
 * whose own floor is reached: the server's setting keeps room for its owners, so an owner's run may go on into it, and down
 * at FREE all are alike.
 */
async function makeRoom(free: number): Promise<void> {
  const reached = () => [...running].filter((r) => free < r.floor() && !r.stopping), now = Date.now();
  if (!reached().length || now - madeRoom < ROOM_MS) return;
  madeRoom = now;
  // One that has just started and wasn't looked at yet would count as empty.
  for (let k = 0; k < 2; k++) await Promise.all([...running].map((r) => r.look()));
  const low = reached();
  if (!low.length) return;
  const most = low.reduce((a, b) => (b.holds > a.holds ? b : a));
  most.stopping = true;
  const more = [...running].some((r) => r.holds > most.holds && !r.stopping);
  most.stop(`the server's disk is nearly full, and ${more ? "the room that is left is kept for the server's owner" : "of the simulations running now it holds the most of it"}`);
}
const freeAt = (dir: string): number => {
  try {
    const s = statfsSync(dir);
    return s.bavail * s.bsize;
  } catch {
    return Infinity;
  }
};
/** Nothing starts while the disk is nearly full. A moment is waited: the run that filled it may just be going. */
async function roomToStart(floor: number): Promise<void> {
  mkdirSync(scratchRoot(), { recursive: true, mode: 0o700 });
  for (const until = Date.now() + 2 * ROOM_MS; freeAt(scratchRoot()) < floor; await new Promise((ok) => setTimeout(ok, 200))) if (Date.now() > until) throw new Error("The simulation wasn't started: the server's disk is nearly full. Its owner has to make room");
}

/** Names Qixi writes in a run's folder itself, or that agents read as instructions. */
const NOT_THEIRS = /^(run\.json|results\.jsonl|setup\.json|firmware\.json|log\.txt|plot-view\.json|(agents|claude|gemini)(\.local)?\.md)$/i;
const plainName = (n: string) => n.length <= 200 && !n.startsWith(".") && !/[\x00-\x1f\x7f<>:"|?*\\/]/.test(n) && !/[ .]$/.test(n);

/**
 * What a run left, into its real folder: plain files by plain names, copied (whatever may still hold one open in the box
 * can't change the copy), never over a file that was there before, never one that is too big, and not more than `totalBytes`
 * of them: a file with nothing in it has its full size once it is copied. The rest is named, not taken.
 */
async function collect(from: string, to: string, before: ReadonlySet<string>, fileBytes: number, totalBytes: number): Promise<{ left: string[]; big: string[] }> {
  const left: string[] = [], big: string[] = [];
  const names: string[] = [];
  for await (const e of await opendir(from)) {
    if (before.has(e.name)) continue;
    names.push(e.name);
    if (names.length > FILES_MAX) break;
  }
  names.sort();
  let kept = 0, total = 0;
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
      if (total + s.size > totalBytes) { say(`all together over ${Math.round(totalBytes / MB)} MB`); continue; }
      const out = join(to, name);
      if (lstatSync(out, { throwIfNoEntry: false })) { say("there was one before"); continue; }
      if (s.size) await pipeline(createReadStream("", { fd, autoClose: false, start: 0, end: s.size - 1 }), createWriteStream(out, { flags: "wx" }));
      else writeFileSync(out, "", { flag: "wx" });
      kept++;
      total += s.size;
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
      const [cmd, args] = command(s.argv, { scratch, at: ["/box"], reads: [programFolder(s.argv[0]!), s.argv[0]!, ...s.own], limits: limits(), helpers: false });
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
  /** It starts programs of Qixi's own (firmware, Verilog): they may be more, and are waited for. */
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
  const person = asked(), floor = () => Math.max(FREE.bytes, person?.diskFloor ?? 0);
  if (box.needed) await roomToStart(floor());
  const scratch = await makeScratch(), run = join(scratch, "run");
  const me: Running = { floor, holds: 0, look: async () => {}, stopping: false, stop: () => {} };
  let unwatch: (() => void) | undefined, look: ReturnType<typeof setTimeout> | undefined, ended = false, over: string | undefined;
  /** Stopped for what it wrote: then nothing of it is kept but its log. */
  let full = false, hiding = 0, churning = 0, missing = 0;
  /** Bytes it held at each look. */
  const seen: number[] = [];
  try {
    const before = giveInputs(r.dir, run);
    const lim = { ...limits(), ...(r.fileBytes ? { fileBytes: Math.min(r.fileBytes, limits().fileBytes) } : {}), ...(r.addressKb ? { addressKb: r.addressKb } : {}) };
    const real = realpathSync(r.dir), dirs = [...new Set([real, r.dir])];
    // A person's own ngspice settings; on a server there are none.
    const rc = join(homedir(), ".spiceinit"), mine = !box.needed && existsSync(rc) && !mayNotRead(rc);
    const env = boxEnv({ ...(mine ? { HOME: homedir() } : {}), ...r.env });
    const [cmd, args] = command(r.argv, { scratch, at: [real, ...dirs.slice(1)], reads: [programFolder(r.argv[0]!), r.argv[0]!, ...r.own, ...r.models, ...(mine ? [rc] : [])], limits: lim, helpers: !!r.helpers, cpuS: Math.ceil(r.timeoutMs / 1000) * 8 });
    const job = jobs.run({ kind: "ngspice", label, ...by, command: cmd, args, cwd: "/", timeoutMs: r.timeoutMs, env, endedBy: signalOf, boxed: true });
    r.onStart?.(job.id);
    // On a server (Q0059): stopped when its results fill the person's day. The disk is `makeRoom`'s.
    unwatch = asked()?.watchFolder(run, (why) => {
      full = true;
      jobs.cancel(job.id, why);
    }, { disk: false });
    const stop = (why: string, forSize = false) => {
      over ??= why;
      full ||= forSize;
      jobs.cancel(job.id, why);
    };
    me.stop = (why) => stop(why, true);
    const lookNow = async () => {
      const pid = jobs.get(job.id)?.pid, h = pid ? await held(pid, lim.fileBytes) : undefined, u = await usage(scratch);
      const now = u.bytes + (h?.bytes ?? 0);
      seen.push(now);
      // An honest program's files are missed once, not in two whole looks in a row: this one may hold anything.
      missing = u.missed ? missing + 1 : 0;
      me.holds = missing > 1 ? Infinity : Math.max(...seen.slice(-LOOKS));
      return { h, u, now };
    };
    me.look = lookNow;
    if (box.needed) running.add(me);
    const watch = async () => {
      const { h, u, now } = await lookNow();
      // It ended while this looked: its folder may be gone.
      if (ended) return;
      // Twice in a row: a program that is just starting can't be looked at for a moment.
      hiding = h?.hides || u.closed ? hiding + 1 : 0;
      // One look can miss them in an honest program too, not each for a second.
      churning = h?.churns ? churning + 1 : 0;
      if (h && h.kb > lim.totalKb) stop(`it took more than ${Number((lim.totalKb / 1024 / 1024).toFixed(1))} GB of memory`);
      else if (h && h.tasks > 2 * TASKS_FIRMWARE) stop("it started too many programs");
      else if (u.files > FILES_MAX) stop(`it made more than ${FILES_MAX} files`, true);
      else if (now > FILES_TOTAL * lim.fileBytes) stop(`it wrote more than ${Math.round((FILES_TOTAL * lim.fileBytes) / MB)} MB`, true);
      else if (h?.tooMuch) stop("it has more mapped or open than Qixi can look through", true);
      else if (hiding > 1 || churning > 6 || missing > 8) {
        // The run is told no more than that it hides. Which of the ways it was is for whoever runs the server.
        const how = [hiding > 1 && (u.closed ? "a folder that can't be read" : h?.why), churning > 6 && h?.why, missing > 8 && "its files change names faster than they can be read"];
        console.warn(`zhinu: simulation ${job.id} was stopped for hiding how much it holds: ${how.filter(Boolean).join("; ")}`);
        stop("it hides how much it holds (a folder or a program that can't be looked into, or files and threads that change all the time)", true);
      } else if (box.needed) await makeRoom(freeAt(scratch));
      if (ended) return;
      look = setTimeout(() => void watch(), LOOK_MS);
    };
    look = setTimeout(() => void watch(), LOOK_MS);
    const clean = (t: string) => withoutFolders(t, dirs);
    const files = async () => {
      ended = true;
      if (!(await allEnded(join(scratch, INFO)))) return { notes: ["Zhinü: something this simulation started didn't end, so its files aren't kept."], big: [], fileBytes: lim.fileBytes };
      if (full) return { notes: ["Zhinü: its files aren't kept, since it was stopped for how much it wrote."], big: [], fileBytes: lim.fileBytes };
      const c = await collect(run, r.dir, before, lim.fileBytes, FILES_TOTAL * lim.fileBytes);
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
    running.delete(me);
    await dropScratch(scratch);
  }
}

/**
 * On a server: another program that reads a text an editor wrote (OpenVAF), in the same box with the same limits, or not
 * at all. In `dir` are its inputs, and afterwards what it made. `own`: what it needs of its own.
 */
export const startCompiler = (r: Omit<NgspiceRun, "models" | "helpers" | "inBox">): Promise<NgspiceRan> => {
  if (!boxNeeded()) throw new Error("startCompiler is for a server");
  return startNgspice({ ...r, models: [] });
};

/** bubblewrap ends with 128 + the signal that ended what is in it. Only those a program doesn't choose: a script can end ngspice with any number. */
const ENDINGS: Record<number, string> = { 132: "SIGILL", 134: "SIGABRT", 135: "SIGBUS", 136: "SIGFPE", 137: "SIGKILL", 139: "SIGSEGV", 152: "SIGXCPU", 153: "SIGXFSZ", 159: "SIGSYS" };
const signalOf = (code: number): string | undefined => ENDINGS[code];

/** For tests: the command as a run would start it, in a folder made with `run` and `tmp` in it. */
export const boxCommand = (argv: string[], reads: string[], scratch: string): [string, string[]] => command(argv, { scratch, at: ["/box"], reads: [programFolder(argv[0]!), ...reads], limits: limits(), helpers: true });

/** For tests: its folders that are there now. */
export const scratchFolders = () => (existsSync(scratchRoot()) ? readdirSync(scratchRoot()).filter((n) => basename(n).startsWith(SCRATCH)) : []);

/** A line for Python about itself (which folders it needs), before anything of ngspice: outside the box, with no deck. */
export const askPython = async (argv: string[]): Promise<string> => (await quietly(argv[0]!, argv.slice(1), { env: withoutKbEnv(process.env), timeoutMs: 10_000 })).stdout.trim();
