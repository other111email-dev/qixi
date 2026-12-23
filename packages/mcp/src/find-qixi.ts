/**
 * Finding Qixi (Qixi Q0051, batch 40 c2): which session the bridge connects to, and starting the installed Qixi when it
 * isn't running.
 *
 * The finding rule, first that applies:
 *   1. `--url`;
 *   2. `ZHINU_URL`;
 *   3. `server.json` in Qixi's config folder, when its process is alive (the installed Qixi writes it once its server
 *      listens: apps/qixi/src/server-file.ts; that file's reader is copied here, since the bridge ships without
 *      apps/qixi's dependencies);
 *   4. this bridge runs on the installed Qixi's own Electron (Setup's "Qixi's own bridge" entry): start that Qixi in the
 *      background (server only, no window: `--background`, c1) and wait up to 30 s for its `server.json`;
 *   5. `ws://localhost:5173/rpc`, Qixi's usual port (`QIXI_PORT` moves it, as it does for the desktop app; `QIXI_PORT=0`,
 *      "any free port", leaves no usual port, so there is no fifth step: tests on a fake home set it, so a bridge that
 *      found nothing never reaches a person's own Qixi on 5173).
 *
 * Steps 3–5 run again for every new connection, so a Qixi that was closed and started again on another port is found.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Where the URL came from (said once on stderr, the client's log). */
export type FoundBy = "url" | "env" | "server-file" | "started" | "default";

export interface Found {
  url: string;
  by: FoundBy;
}

export interface FindOptions {
  /** `--url`, if given. */
  url?: string;
  env?: NodeJS.ProcessEnv;
  /** The installed Qixi program to start (undefined: none, step 4 is skipped). Default: `installedQixi()`. */
  program?: string | undefined;
  /** How long step 4 waits for server.json (ms). */
  startTimeout?: number;
  /** For tests: start the program (default: detached, no window, no output kept). */
  start?: (program: string, env: NodeJS.ProcessEnv) => ChildProcess | { pid?: number; exitCode: number | null };
}

/** Qixi's config folder, as apps/qixi/src/server-file.ts `qixiConfigDir`. */
export const qixiConfigDir = (env: NodeJS.ProcessEnv = process.env): string => env["ZHINU_CONFIG_DIR"] ?? join(homedir(), ".config", "zhinu");

/** server.json as apps/qixi/src/server-file.ts `readServerFile` reads it: the port, the process, the token when sign-in is on (Q0058); undefined if not usable. */
export function readServerPort(configDir: string): { port: number; pid: number; token?: string } | undefined {
  try {
    const f = JSON.parse(readFileSync(join(configDir, "server.json"), "utf8")) as { port?: unknown; pid?: unknown; token?: unknown };
    if (typeof f.port !== "number" || !Number.isInteger(f.port) || f.port <= 0 || f.port > 65535 || typeof f.pid !== "number") return undefined;
    return { port: f.port, pid: f.pid, ...(typeof f.token === "string" ? { token: f.token } : {}) };
  } catch {
    return undefined;
  }
}

/**
 * Whether a process with this id is running and is this person's (signal 0 checks without sending anything). A process
 * we may not signal (EPERM) belongs to another user: after a crash its pid was reused, so it is not this person's Qixi,
 * and the port in the file may now be another user's server (batch 40 review rq). Treated as gone.
 */
export function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * The AI app's environment, for the Qixi this bridge starts (it outlives the bridge and is the person's app): without
 * ELECTRON_RUN_AS_NODE (the program is Qixi itself this time, not Node), and without the markers of the AI app's own
 * session (Claude Code's CLAUDECODE / CLAUDE_CODE_ENTRYPOINT), which Qixi's built-in chat would otherwise pass to the
 * Claude Code it starts, and that one refuses to run "inside another Claude Code session" (batch 40 review rq).
 */
export function qixiEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out = { ...env };
  for (const k of ["ELECTRON_RUN_AS_NODE", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"]) delete out[k];
  return out;
}

/** The live Qixi's session address from server.json, or undefined (none, broken, or its process is gone). */
export function fromServerFile(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const f = readServerPort(qixiConfigDir(env));
  return f && isAlive(f.pid) ? `ws://127.0.0.1:${f.port}/rpc` : undefined;
}

/**
 * The token to show the Qixi at `url` (Q0058, sign-in on), from its own server.json: only for that very server, on this
 * computer (loopback, the same port, its process alive), however the address was found. Never sent anywhere else.
 */
export function tokenFor(url: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const f = readServerPort(qixiConfigDir(env));
  if (!f?.token || !isAlive(f.pid)) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === "ws:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) && Number(u.port || 80) === f.port ? f.token : undefined;
  } catch {
    return undefined;
  }
}

/** A WebSocket that shows the token when there is one (Node's own takes headers; a page's can't). */
export function socketWith(token: string | undefined): typeof WebSocket {
  if (!token) return WebSocket;
  return class extends WebSocket {
    constructor(url: string | URL) {
      super(url, { headers: { authorization: `Bearer ${token}` } } as never);
    }
  };
}

/**
 * The installed Qixi's program, when this bridge runs on it: on Electron (`ELECTRON_RUN_AS_NODE`), from inside an app
 * folder that build-setup.sh made (`…/app/package.json` named "qixi", with this file under `…/app/qixi/`). From a
 * source checkout (plain Node, or the development Electron) there is none.
 */
export function installedQixi(here = fileURLToPath(import.meta.url), versions: NodeJS.ProcessVersions = process.versions, execPath = process.execPath): string | undefined {
  if (!versions.electron) return undefined;
  // here = <resources>/app/qixi/packages/mcp/src/find-qixi.ts
  const appDir = resolve(dirname(here), "..", "..", "..", "..");
  try {
    const pkg = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")) as { name?: string };
    if (pkg.name !== "qixi" || !existsSync(join(appDir, "qixi", "packages", "mcp", "src"))) return undefined;
  } catch {
    return undefined;
  }
  return execPath;
}

/** Start Qixi in the background: its own process (it outlives the bridge), no window, no Node mode, no output kept. */
function startDetached(program: string, env: NodeJS.ProcessEnv): ChildProcess {
  const child = spawn(program, ["--background"], { env: qixiEnv(env), detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => undefined); // reported by the wait below (no server.json)
  child.unref();
  return child;
}

/**
 * Why the Qixi this bridge started isn't answering, in words for the person (batch 40 review rq: a tester's first AI
 * request on a fresh install). Still running without a server.json: on a first start Qixi asks where to keep the
 * designs (a small window titled Qixi) before its server starts, so the person is told to answer it and ask again; the
 * same Qixi is then found by its server.json (no second start). Gone: it quit, so the person is told to open Qixi.
 * `chosen`: the designs folder is already settled (Setup's Install page asks since Zhinü D0525), so Qixi asks nothing
 * and is only slow to start.
 */
export function notReady(started: { pid?: number; exitCode: number | null } | undefined, timeout: number, program: string, chosen = false): string {
  const s = Math.round(timeout / 1000);
  if (started && started.exitCode === null && chosen)
    return `Qixi is still starting (${program} --background, ${s} s ago). Ask again in a moment; the next tool call finds it by itself.`;
  if (started && started.exitCode === null)
    return `Qixi isn't ready yet: the first time Qixi runs it asks where to keep your designs, in a small window titled "Qixi" (it may be behind other windows). Please answer it, then ask again; the next tool call finds Qixi by itself. (Tell the person this in these words. Started ${program} --background ${s} s ago.)`;
  return `Qixi didn't start (${program} --background${started?.exitCode != null ? ` quit with exit code ${started.exitCode}` : ""}). Ask the person to open Qixi from their app menu, then try again; the next tool call looks again by itself.`;
}

/** Is Qixi's designs folder settled ($ZHINU_KB, or its setting; packages/server/src/workspace.ts `kbChoice`)? */
export function designsChosen(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env["ZHINU_KB"] || env["ZHINU_WORKSPACE"]) return true;
  // As kbChoice: workspace.json (the old name) only without a kb.json, even one that can't be read.
  const f = ["kb.json", "workspace.json"].map((n) => join(qixiConfigDir(env), n)).find((x) => existsSync(x));
  try {
    return !!f && !!(JSON.parse(readFileSync(f, "utf8")) as { path?: unknown }).path;
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The finding rule (above). Throws with words for the person when nothing is found. */
export function makeFinder(opts: FindOptions = {}): () => Promise<Found> {
  const env = opts.env ?? process.env;
  const program = "program" in opts ? opts.program : installedQixi();
  const timeout = opts.startTimeout ?? 30_000;
  const start = opts.start ?? startDetached;
  /** The Qixi this bridge started, while it may still be starting: never a second one meanwhile. */
  let started: { pid?: number; exitCode: number | null } | undefined;
  let starting: Promise<string | undefined> | undefined;

  const startAndWait = async (prog: string): Promise<string | undefined> => {
    if (!started || started.exitCode !== null) started = start(prog, env);
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(200)) {
      const url = fromServerFile(env);
      if (url) return url;
    }
    return undefined;
  };

  return async () => {
    if (opts.url) return { url: opts.url, by: "url" };
    if (env["ZHINU_URL"]) return { url: env["ZHINU_URL"], by: "env" };
    const live = fromServerFile(env);
    if (live) return { url: live, by: "server-file" };
    if (program) {
      starting ??= startAndWait(program).finally(() => (starting = undefined));
      const url = await starting;
      if (url) return { url, by: "started" };
      throw new Error(notReady(started, timeout, program, designsChosen(env)));
    }
    const port = env["QIXI_PORT"] === undefined || env["QIXI_PORT"] === "" ? 5173 : Number(env["QIXI_PORT"]);
    if (Number.isInteger(port) && port > 0 && port <= 65535) return { url: `ws://localhost:${port}/rpc`, by: "default" };
    throw new Error(`Qixi isn't running (no server.json in ${qixiConfigDir(env)}), and this bridge isn't the installed Qixi's, so it can't start one. Open Qixi, then try again.`);
  };
}
