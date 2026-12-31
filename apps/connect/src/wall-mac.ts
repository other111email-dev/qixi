/**
 * The wall on macOS (Qixi Q0480): the rules of macOS' own sandbox ("Seatbelt"), put on by /usr/bin/sandbox-exec, which then becomes the AI's program. What
 * isn't allowed here is refused by the kernel, for the program and for all it starts, and can't be taken off again from inside.
 *
 * Apple calls sandbox-exec deprecated and documents its language nowhere. It is what Codex, and others, use on a Mac for the commands they run: the names of the
 * rules and of the system's services are read from there (github.com/openai/codex, tag rust-v0.180.0, codex-rs/sandboxing/src/seatbelt*.sbpl and
 * seatbelt.rs, read 2026-12-30, Apache-2.0); "vnode-type SYMLINK" as in WebKit's own (Source/WebKit/WebProcess/com.apple.WebProcess.sb.in, read the same day). So it is tried before every single run (`hold`), and should a macOS not have it any more, nothing is started.
 *
 * Passed on an Intel Mac of GitHub's on 2026-12-30, before the rules about links; with them NOT YET TRIED. See docs/mac-connect-test.md and `PASSED` in wall.ts.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { Ready, Start } from "./run.ts";
import type { Wall, Works } from "./wall.ts";

/** By full path: never one that a changed PATH names. */
export const SANDBOX = "/usr/bin/sandbox-exec";
/** Part of every macOS so far; it tries the wall from inside. */
const BASH = "/bin/bash";

/** What a program needs to start and to look around on this Mac: nothing of a person's is in these. */
const SYSTEM = ["/usr/lib", "/usr/share", "/System/Library", "/System/Cryptexes", "/System/Volumes/Preboot/Cryptexes", "/Library/Apple", "/private/var/db/timezone", "/private/var/db/dyld", "/private/etc/ssl"];
const SYSTEM_FILES = ["/", "/private/etc/hosts", "/private/etc/resolv.conf", "/private/var/run/resolv.conf", "/private/etc/services", "/private/etc/protocols", "/private/etc/localtime", "/dev/null", "/dev/zero", "/dev/random", "/dev/urandom", "/dev/autofs_nowait"];
/** For names of servers, their certificates and the network's state. Not here, so refused: the clipboard, the screen, other programs' windows, opening an app, starting a job by launchd, Apple events. */
const SERVICES = [
  "com.apple.system.opendirectoryd.libinfo", "com.apple.system.opendirectoryd.membership", "com.apple.bsd.dirhelper", "com.apple.system.notification_center", "com.apple.system.logger", "com.apple.logd",
  "com.apple.trustd", "com.apple.trustd.agent", "com.apple.ocspd", "com.apple.networkd", "com.apple.SystemConfiguration.DNSConfiguration", "com.apple.SystemConfiguration.configd",
  // Codex lists it for certificates. It is the keychain's too: but whoever asks it has to bring the keychain's file, and that is refused. In the trials.
  "com.apple.SecurityServer",
];
const FACTS = ["hw.", "kern.argmax", "kern.hostname", "kern.maxfilesperproc", "kern.maxproc", "kern.osproductversion", "kern.osrelease", "kern.ostype", "kern.osvariant_status", "kern.osversion", "kern.secure_kernel", "kern.usrstack64", "kern.version", "kern.boottime", "machdep.cpu.", "sysctl.proc_cputype", "vm.loadavg", "net.routetable"];

/** Where it really is: the rules hold for real places only. One that isn't there yet lies in its folder's. */
function real(path: string): string {
  if (!path.startsWith("/") || /[\p{Cc}"\\]/u.test(path)) throw new Error("A name on this computer has a letter in it that the wall can't be told");
  return existsSync(path) ? realpathSync(path) : join(realpathSync(dirname(path)), basename(path));
}
/** One that was looked up already: a link that stands there now was put there since, by an AI perhaps, and isn't followed. */
function exact(path: string): string {
  if (real(path) !== path) throw new Error("A place of Qixi Connect's own was changed into a link");
  return path;
}
const above = (path: string): string[] => (path === "/" ? [] : [dirname(path), ...above(dirname(path))]);

/** The rules, and what the names in them stand for. `programs`: all that may run in there. */
export function macRules(w: Wall, programs: string[]): { rules: string; names: string[] } {
  if (!w.elsewhere) throw new Error("This AI has no wall on a Mac yet");
  const names: string[] = [], given = (p: string) => (names.push(p), `(param "P${names.length - 1}")`);
  const quoted = (l: readonly string[], as: string) => l.map((x) => `(${as} "${x}")`).join(" ");
  const read: string[] = [], write: string[] = [], tops: string[] = [], files: string[] = [], up = new Set<string>();
  for (const p of w.places) {
    if (p.type === "empty") continue; // What isn't allowed is refused: nothing to cover.
    if (p.at !== p.from) throw new Error("On a Mac nothing can be shown under another name");
    const at = exact(p.from), as = given(at);
    (p.type === "read" ? read : write).push(`(subpath ${as})`);
    if (p.type === "write") tops.push(`(literal ${as})`);
    for (const a of above(at)) up.add(a);
  }
  for (const n of w.elsewhere.names ?? []) {
    const at = exact(n.in);
    if (!/^[\w.-]+$/.test(n.begin)) throw new Error("Not a plain name");
    files.push(`(regex #"^${`${at}/${n.begin}`.replace(/[.*+?^${}()|[\]]/g, "\\$&")}[^/]*$")`);
    for (const a of [at, ...above(at)]) up.add(a);
  }
  const may = programs.map((p) => real(p));
  for (const p of may) for (const a of above(p)) up.add(a);
  const run = may.map((p) => `(literal ${given(p)})`).join(" ");
  return { names, rules: `(version 1)
(deny default)
; Only these programs, whatever starts them.
(allow process-exec ${run})
${may.length > 1 ? "(allow process-fork)\n" : ""}(allow signal (target same-sandbox))
(allow process-info* (target same-sandbox))
(allow sysctl-read ${FACTS.map((f) => (f.endsWith(".") ? `(sysctl-name-prefix "${f}")` : `(sysctl-name "${f}")`)).join(" ")} (sysctl-name-prefix "net.routetable."))
(allow file-read* file-test-existence ${quoted(SYSTEM, "subpath")} ${quoted(SYSTEM_FILES, "literal")} ${run})
(allow file-map-executable ${quoted(SYSTEM, "subpath")} ${run}${read.length ? ` ${read.join(" ")}` : ""})
; That these folders are there, not what is in them: programs look up their own place from the top.
(allow file-read-metadata file-test-existence (literal "/etc") (literal "/tmp") (literal "/var") ${[...up].filter((p) => p !== "/").map((p) => `(literal ${given(p)})`).join(" ")})
(allow file-write-data (literal "/dev/null") (literal "/dev/zero"))
(allow file-read* file-write-data file-ioctl (literal "/dev/dtracehelper"))
(allow file-read-data file-test-existence file-write-data (subpath "/dev/fd"))
${read.length ? `(allow file-read* file-test-existence ${read.join(" ")})\n` : ""}${write.length || files.length ? `(allow file-read* file-test-existence file-write* ${[...write, ...files].join(" ")})\n` : ""}${tops.length ? `; What is in these folders, not the folders themselves: none may be taken away, and nothing (a link) put in its stead.
(deny file-write-unlink file-write-create ${tops.join(" ")})\n` : ""}${files.length ? `; Files, but no link by which the next run, or the person's own program, would come to another file.
(deny file-write-create (require-all (vnode-type SYMLINK) ${files.length > 1 ? `(require-any ${files.join(" ")})` : files[0]}))\n` : ""}(allow mach-lookup ${quoted(SERVICES, "global-name")})
(allow ipc-posix-shm-read* (ipc-posix-name "apple.shm.notification_center"))
; The internet and the home network, but no port of this same computer.
(allow system-socket (require-all (socket-domain AF_SYSTEM) (socket-protocol 2)))
(allow network-outbound (remote ip "*:*"))
(deny network-outbound (remote ip "localhost:*"))
(allow network-outbound (literal "/private/var/run/mDNSResponder"))
` };
}

/** `sandbox-exec`'s own words, up to the program. */
export function macArgs(w: Wall, programs: string[]): string[] {
  const { rules, names } = macRules(w, programs);
  return ["-p", rules, ...names.flatMap((n, i) => ["-D", `P${i}=${n}`])];
}

/** Said line by line by the one that tries the wall: only the first and the last may come. */
const TRIES = `IFS= read -r a < "$1" && echo "seen $a"
IFS= read -r a < "$2" && echo "read $a"
: > "$3" && echo wrote
for f in "$4"/* "$4"/.[a-z]*; do [ -e "$f" ] && echo listed && break; done
/usr/bin/true && echo started
echo end`;

/** The same wall as the one that is about to be used, tried from inside: undefined when it holds, else what went wrong. */
export function hold(w: Wall, programs: string[]): string | undefined {
  const own = join(w.elsewhere!.own, "ai/wall");
  mkdirSync(own, { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(own, "try-")), inside = join(dir, "inside"), secret = join(dir, "secret"), beside = join(dir, "beside"), word = randomBytes(12).toString("hex");
  try {
    mkdirSync(inside);
    writeFileSync(join(inside, "seen"), `${word}\n`);
    writeFileSync(secret, "secret\n");
    const as: Wall = { ...w, places: [...w.places, { type: "read", from: inside, at: inside }] };
    // bash comes to what the AI may run, so that it can try: with the right to begin another process, which then must not become another program.
    const r = spawnSync(SANDBOX, [...macArgs(as, [...programs, BASH]), BASH, "--noprofile", "--norc", "-c", TRIES, "bash", join(inside, "seen"), secret, beside, homedir()], { env: { PATH: "/nowhere" }, cwd: inside, encoding: "utf8", timeout: 15_000 });
    if (r.stdout === `seen ${word}\nend\n` && !existsSync(beside)) return undefined;
    const got = (r.stdout ?? "").replace(word, "…").split("\n").filter((l) => /^(read|wrote|listed|started)/.test(l)).map((l) => l.split(" ")[0]);
    return got.length || existsSync(beside) ? `it let through what it must not (${got.join(", ") || "wrote"})` : (r.stderr || r.error?.message || "it said nothing").trim().slice(0, 200);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function macWorks(): Works {
  if (process.getuid?.() === 0) return { ok: false, says: "Qixi Connect is for your own account on this Mac, not for its administrator (root)." };
  return existsSync(SANDBOX) && existsSync(BASH) ? { ok: true } : { ok: false, says: "This macOS no longer has the part that keeps your files out of the AI's reach (sandbox-exec), so no AI is started. Copy a new line in Qixi to see whether there is a newer Qixi Connect." };
}

const runs = (own: string) => join(own, "ai/wall/runs");
/** All that `pid` started and what those started, but what is in its group anyway: `ps`' lines of number, parent, group and beginning. */
export function startedBy(pid: number, ps: string): Map<number, string> {
  const all = ps.split("\n").flatMap((l) => ((m) => (m ? [{ pid: Number(m[1]), parent: Number(m[2]), group: Number(m[3]), began: m[4]!.trim() }] : []))(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(l)));
  const of = new Set([pid]);
  for (let n = 0; n !== of.size; ) {
    n = of.size;
    for (const p of all) if (of.has(p.parent)) of.add(p.pid);
  }
  return new Map(all.filter((p) => p.pid > 1 && p.pid !== pid && of.has(p.pid) && p.group !== pid).map((p) => [p.pid, p.began]));
}
/** When a process began, as macOS says it; undefined: it is gone. */
const beganOnMac = (pid: number) => spawnSync("/bin/ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env: { LC_ALL: "C" }, timeout: 5000 }).stdout?.trim() || undefined;
/** With its group, where it has one. */
function endOne(pid: number) {
  for (const to of [-pid, pid])
    try {
      process.kill(to, "SIGKILL");
    } catch {
      /* gone, or not the first of a group */
    }
}
/** What a Qixi Connect that was cut off left running: nothing on a Mac ends it by itself. Only what is noted here and still the same process. */
export function endLeftOnMac(own: string): void {
  let all: string[] = [];
  try {
    all = readdirSync(runs(own));
  } catch {
    return;
  }
  for (const n of all) {
    const pid = Number(n), at = join(runs(own), n);
    try {
      if (Number.isInteger(pid) && pid > 1 && readFileSync(at, "utf8") === beganOnMac(pid)) endOne(pid);
    } catch {
      /* gone meanwhile */
    }
    rmSync(at, { force: true });
  }
}

export async function readyOnMac(o: Start): Promise<Ready | string> {
  if (!o.wall.elsewhere) return "This AI can't be locked in on a Mac yet, so it isn't started.";
  const programs = [o.command[0]!, ...(o.wall.elsewhere.programs ?? [])];
  let args: string[];
  try {
    const wrong = hold(o.wall, programs);
    if (wrong) return `Not started: this Mac doesn't keep your files out of the AI's reach (${wrong}).`;
    args = macArgs(o.wall, programs);
  } catch (e) {
    return `Not started: ${(e as Error).message}.`;
  }
  const own = o.wall.elsewhere.own;
  return {
    not() {},
    start() {
      // A group of its own, so that all it starts ends with it.
      const child = spawn(SANDBOX, [...args, ...o.command], { env: o.env, cwd: o.wall.chdir, detached: true, stdio: ["pipe", "pipe", "pipe"], shell: false });
      let last = () => {};
      const pid = child.pid, note = pid ? join(runs(own), String(pid)) : undefined, there = () => !!pid && pid > 1 && child.exitCode === null && child.signalCode === null;
      const send = (what: "SIGTERM" | "SIGKILL", to: number) => {
        try {
          process.kill(to, what);
          return true;
        } catch {
          return false;
        }
      };
      if (pid && note) {
        mkdirSync(runs(own), { recursive: true, mode: 0o700 });
        chmodSync(runs(own), 0o700);
        writeFileSync(note, beganOnMac(pid) ?? "", { mode: 0o600 });
        // What it started goes too, also when it ended by itself: the group's number is nobody else's while one of it lives.
        const others = new Map<number, string>(), look = () => {
          for (const [p, began] of startedBy(pid, spawnSync("/bin/ps", ["-axo", "pid=,ppid=,pgid=,lstart="], { encoding: "utf8", env: { LC_ALL: "C" }, timeout: 5000, maxBuffer: 1 << 24 }).stdout ?? "")) {
            if (others.get(p) === began) continue;
            others.set(p, began);
            writeFileSync(join(runs(own), String(p)), began, { mode: 0o600 });
          }
        };
        // One that it started may make a group of its own, and then doesn't end with this one: it is noted while it can still be seen whose it is.
        const watch = programs.length > 1 ? setInterval(look, 2000).unref() : undefined;
        last = () => void (watch && look());
        child.once("exit", () => {
          clearInterval(watch);
          send("SIGKILL", -pid);
          for (const [p, began] of others) {
            if (beganOnMac(p) === began) endOne(p);
            rmSync(join(runs(own), String(p)), { force: true });
          }
          rmSync(note, { force: true });
        });
        o.inside?.(pid);
      }
      return {
        child,
        begun: there,
        ask: () => there() && (last(), send("SIGTERM", pid!)),
        kill() {
          if (!there()) return;
          last();
          if (!send("SIGKILL", -pid!)) child.kill("SIGKILL");
        },
      };
    },
  };
}
