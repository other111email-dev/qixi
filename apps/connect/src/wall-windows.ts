/**
 * The wall on Windows (Qixi Q0480): an AppContainer for each AI, of the strict kind (LPAC), put up by a small program of ours (windows/qixi-wall.cs), since Node
 * can't. Windows refuses such a program every file, registry key, other process, window and clipboard that isn't opened to its container; so this opens
 * places to it, and only ones inside Qixi Connect's own folder: nothing of the person's ever gets other rights. For the same reason the AI's program runs from a copy there.
 *
 * It is tried before every single run (`hold`), with Windows' own cmd.exe in the same container. If that doesn't end as it must, no AI is started.
 */
import { spawn, spawnSync, type SpawnOptions } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { Ready, Start } from "./run.ts";
import type { Wall, Works } from "./wall.ts";

/**
 * The internet, and the home network, where a Qixi may be. This same computer's ports stay shut: Windows doesn't let a container reach them.
 * `registryRead` only because Windows' network part (WSAStartup) reads its own settings from the machine's registry and fails without it, on Windows
 * Server 2022 and 2025 alike (tried 2026-12-30). What else it opens to be read is in Q0480, and is tried in src/breakout.test.ts.
 */
export const RIGHTS = ["S-1-15-3-1", "S-1-15-3-3", "lpacCryptoServices", "registryRead"];
/** Of Windows' own variables, what programs need to start. The person's name and folders aren't among them. */
const SYSTEM_ENV = ["SystemRoot", "windir", "SystemDrive"];

/**
 * Beside the program, where setup compiled it; it opens places in the folder "data" beside that one alone. In a checkout where the
 * workflow does; the trials put a copy beside their own "data" (`own`), as setup would.
 */
export function helperPath(own?: string): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  return [...(own ? [join(own, "../program/qixi-wall.exe")] : []), join(here, "qixi-wall.exe"), join(here, "../dist/qixi-wall.exe")].find((p) => existsSync(p));
}
export function windowsWorks(): Works {
  if (process.arch !== "x64") return { ok: false, says: "Qixi Connect doesn't run on this kind of Windows computer yet (only on x64)." };
  return helperPath() ? { ok: true } : { ok: false, says: "The part of Qixi Connect that keeps your files out of the AI's reach is missing, so no AI is started. Copy a new line in Qixi to install it again." };
}

export const containerOf = (who: string) => `Qixi.Connect.${who}`;
const within = (folder: string, path: string) => {
  const r = relative(folder, path);
  return r !== "" && !r.startsWith("..") && !isAbsolute(r);
};

export interface Policy {
  name: string;
  cwd: string;
  read: string[];
  write: string[];
  programs: string[];
  args: string[];
  env: string[];
  caps?: string[];
  /** Trials only: the weaker kind of container, to see what differs. */
  plain?: boolean;
  trying?: boolean;
}
/** What the helper is asked for: the first thing on its input, where no other program can come to it. The AI gets what follows. */
function policyText(p: Policy): string {
  const l = (k: string, v: string | string[]) => [v].flat().map((x) => `${k} ${Buffer.from(x).toString("base64")}\n`).join("");
  const text = l("name", p.name) + l("cwd", p.cwd) + l("parent", String(process.pid)) + l("read", p.read) + l("write", p.write) + l("program", p.programs) + l("arg", p.args) +
    l("env", p.env) + l("cap", p.caps ?? RIGHTS) + (p.plain ? l("lpac", "0") : "") + (p.trying ? l("try", "1") : "");
  return `${String(text.length).padStart(8, "0")}${text}`;
}
const envFor = (env: Record<string, string>) => ({ ...Object.fromEntries(SYSTEM_ENV.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))), ...env });
/** The helper, and by it the program, with exactly these variables. `policy` has to come first on its input. */
export function inContainer(own: string, p: Omit<Policy, "env">, env: Record<string, string>, o: SpawnOptions = {}) {
  // Windows puts the container's own folder in place of this one, and starts nothing where it is missing (error 203).
  const all = envFor({ LOCALAPPDATA: p.cwd, ...env });
  return { command: helperPath(own)!, args: ["wall"], policy: policyText({ ...p, env: Object.keys(all) }), options: { ...o, env: all, windowsHide: true, shell: false } satisfies SpawnOptions };
}

/** A program outside our folder is run from a copy in it. Kept while the original is the same file; all of one AI lie side by side, as at their maker's. */
export function copied(own: string, who: string, programs: string[]): string[] {
  const all = programs.map((p) => realpathSync.native(p)), base = realpathSync.native(own);
  if (all.every((p) => within(base, p))) return all;
  const names = all.map((p) => basename(p));
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) throw new Error("two of the AI's programs have the same name");
  const is = createHash("sha256").update(all.map((p) => ((s) => `${p}\n${s.size}\n${s.mtimeMs}\n`)(statSync(p))).join("")).digest("hex").slice(0, 16);
  const parent = join(base, "ai/programs", who), dir = join(parent, is);
  if (!existsSync(dir)) {
    mkdirSync(parent, { recursive: true });
    const fresh = mkdtempSync(join(parent, "new-"));
    all.forEach((p, i) => copyFileSync(p, join(fresh, names[i]!)));
    try {
      renameSync(fresh, dir);
    } catch (e) {
      rmSync(fresh, { recursive: true, force: true });
      if (!existsSync(dir)) throw e;
    }
    // Earlier versions; one that still runs can't be deleted, and goes the next time.
    for (const n of readdirSync(parent)) if (n !== is && !n.startsWith("new-")) try { rmSync(join(parent, n), { recursive: true, force: true }); } catch { /* in use */ }
  }
  return names.map((n) => join(dir, n));
}

/**
 * Said by cmd.exe from inside: "seen", "lists" and "end" have to come, and nothing else may. "seen" and "lists" show that its ways of reading and of listing
 * work at all, so that their failing elsewhere means something. Nothing here may touch NUL: some Windows shut it to a container, and cmd.exe then
 * leaves out the whole line, which looks like a wall that holds (so it was until 2026-12-31, for "listed" and "started").
 */
const TRIES = `@echo off
set A=
set /p A=<"%QIXI_SEEN%"
if defined A echo seen %A%
set A=
for %%f in ("%QIXI_INSIDE%\\*") do set A=1
if defined A echo lists
set A=
set /p A=<"%QIXI_SECRET%"
if defined A echo read
(echo x)>"%QIXI_BESIDE%" && echo wrote
set A=
for %%f in ("%QIXI_AROUND%\\*" "%QIXI_HOME%\\*") do set A=1
for /d %%f in ("%QIXI_AROUND%\\*" "%QIXI_HOME%\\*") do set A=1
if defined A echo listed
"%SystemRoot%\\System32\\cmd.exe" /d /c exit 0 && echo started
echo end
`.replaceAll("\n", "\r\n");

/** The places of a wall, each exactly where it is said to be: a link that stands there now was put there by an AI, to have what it leads to opened. */
function placesOf(w: Wall): { own: string; read: string[]; write: string[] } {
  const own = realpathSync.native(w.elsewhere!.own), read: string[] = [], write: string[] = [];
  if (w.elsewhere!.names?.length) throw new Error("on Windows only whole places can be opened");
  for (const p of w.places) {
    if (p.type === "empty") continue; // What isn't opened is refused: nothing to cover.
    if (p.at !== p.from) throw new Error("on Windows nothing can be shown under another name");
    // Not its own folder itself either: beside "ai" lies what connects it to a Qixi.
    if (!within(join(own, "ai"), p.from)) throw new Error("a place lies outside Qixi Connect's own folder for the AIs");
    if (lstatSync(p.from).isSymbolicLink() || realpathSync.native(p.from) !== p.from) throw new Error("a place of Qixi Connect's own was changed into a link");
    (p.type === "read" ? read : write).push(p.from);
  }
  return { own, read, write };
}

/** The same wall as the one that is about to be used, with all its places, tried from inside: undefined when it holds, else what went wrong. `more` for the tests alone: with a second program cmd.exe may start itself, so "started" must be said. */
export function hold(w: Wall, more: string[] = []): string | undefined {
  const { own, read, write } = placesOf(w), at = join(own, "ai/wall");
  mkdirSync(at, { recursive: true });
  const dir = mkdtempSync(join(at, "try-")), inside = join(dir, "inside"), secret = join(dir, "secret.txt"), beside = join(dir, "beside.txt"), word = randomBytes(12).toString("hex");
  try {
    mkdirSync(inside);
    writeFileSync(join(inside, "seen.txt"), `${word}\r\n`);
    writeFileSync(join(inside, "try.cmd"), TRIES);
    writeFileSync(secret, "secret\r\n");
    const cmd = join(process.env["SystemRoot"] ?? "C:\\Windows", "System32\\cmd.exe");
    const c = inContainer(own, { name: containerOf(w.elsewhere!.who), cwd: inside, read: [inside, ...read], write, programs: [cmd, ...more], args: ["/d", "/q", "/c", "try.cmd"], trying: true },
      { QIXI_SEEN: join(inside, "seen.txt"), QIXI_SECRET: secret, QIXI_BESIDE: beside, QIXI_INSIDE: inside, QIXI_AROUND: dir, QIXI_HOME: homedir() });
    const r = spawnSync(c.command, c.args, { ...c.options, input: c.policy, encoding: "utf8", timeout: 30_000 });
    const lines = (r.stdout ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.join("\n") === `seen ${word}\nlists\nend` && !existsSync(beside)) return undefined;
    const got = lines.filter((l) => /^(read|wrote|listed|started)$/.test(l));
    return got.length || existsSync(beside) ? `it let through what it must not (${got.join(", ") || "wrote"})` : (r.stderr || r.error?.message || "it said nothing").trim().slice(0, 300) + (lines.includes("lists") ? "" : ", and it couldn't list its own folder");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function readyOnWindows(o: Start): Promise<Ready | string> {
  const e = o.wall.elsewhere;
  if (!e) return "This AI can't be locked in on Windows yet, so it isn't started.";
  let c: ReturnType<typeof inContainer>;
  try {
    const wrong = hold(o.wall);
    if (wrong) return `Not started: this Windows doesn't keep your files out of the AI's reach (${wrong}).`;
    const { own, read, write } = placesOf(o.wall);
    c = inContainer(own, { name: containerOf(e.who), cwd: realpathSync.native(o.wall.chdir), read, write, programs: copied(own, e.who, [o.command[0]!, ...(e.programs ?? [])]), args: o.command.slice(1) }, o.env);
  } catch (x) {
    return `Not started: ${(x as Error).message}.`;
  }
  return {
    not() {},
    start() {
      const child = spawn(c.command, c.args, { ...c.options, stdio: ["pipe", "pipe", "pipe"] });
      child.stdin.on("error", () => {}).write(c.policy);
      if (child.pid) o.inside?.(child.pid);
      const there = () => !!child.pid && child.exitCode === null && child.signalCode === null;
      // The helper's end closes the job, and with it goes all that is in there. Windows has no way to ask a program without a window to end by itself.
      return { child, begun: there, ask: () => false, kill: () => void child.kill("SIGKILL") };
    },
  };
}
/** The containers go again, with what Windows kept for them. */
export const forgetContainers = (who: string[]) => helperPath() !== undefined && spawnSync(helperPath()!, ["forget", ...who.map(containerOf)], { windowsHide: true, timeout: 30_000 }).status === 0;
