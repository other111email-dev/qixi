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

/** server.json as apps/qixi/src/server-file.ts `readServerFile` reads it: the port, the process; undefined if not usable. */
export function readServerPort(configDir: string): { port: number; pid: number } | undefined {
  try {
    const f = JSON.parse(readFileSync(join(configDir, "server.json"), "utf8")) as { port?: unknown; pid?: unknown };
    if (typeof f.port !== "number" || !Number.isInteger(f.port) || f.port <= 0 || f.port > 65535 || typeof f.pid !== "number") return undefined;
    return { port: f.port, pid: f.pid };
  } catch {
    return undefined;
  }
}

/** Whether a process with this id is running (signal 0 checks without sending anything). */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The live Qixi's session address from server.json, or undefined (none, broken, or its process is gone). */
export function fromServerFile(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const f = readServerPort(qixiConfigDir(env));
  return f && isAlive(f.pid) ? `ws://127.0.0.1:${f.port}/rpc` : undefined;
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
  const childEnv = { ...env };
  delete childEnv["ELECTRON_RUN_AS_NODE"]; // the program is Qixi itself this time, not Node
  const child = spawn(program, ["--background"], { env: childEnv, detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => undefined); // reported by the wait below (no server.json)
  child.unref();
  return child;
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
      throw new Error(`Qixi didn't start within ${Math.round(timeout / 1000)} s (${program} --background). It may be asking where to keep your designs: answer it, or open Qixi yourself, then try again. The next tool call looks again by itself.`);
    }
    const port = env["QIXI_PORT"] === undefined || env["QIXI_PORT"] === "" ? 5173 : Number(env["QIXI_PORT"]);
    if (Number.isInteger(port) && port > 0 && port <= 65535) return { url: `ws://localhost:${port}/rpc`, by: "default" };
    throw new Error(`Qixi isn't running (no server.json in ${qixiConfigDir(env)}), and this bridge isn't the installed Qixi's, so it can't start one. Open Qixi, then try again.`);
  };
}
