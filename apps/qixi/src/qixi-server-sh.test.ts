/**
 * scripts/qixi-server.sh (what Ben's desktop menu runs, through zhinu-desktop.sh / niulang-desktop.sh) serves the
 * built pages by default (batch 41 d1, Q0051 amended). Its start, status, restart and stop, on a free port, over a
 * throwaway knowledge base, config and state folder, with stand-in build folders (QIXI_DIST_*) and QIXI_REBUILD=0 so
 * no real page build runs (the rebuild rule itself is build-pages.test.ts). Never port 5173, never the real config.
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { REPO } from "./qixi-server.ts";

const SCRIPT = join(REPO, "scripts/qixi-server.sh");

function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => ok(p));
    });
  });
}

interface Env {
  env: NodeJS.ProcessEnv;
  port: number;
  state: string;
}

async function setup(): Promise<Env> {
  const tmp = mkdtempSync(join(tmpdir(), "qixi-sh-"));
  const kb = join(tmp, "Qixi");
  cpSync(join(REPO, "fixtures/niulang/ecc83-kb"), kb, { recursive: true });
  const dist = join(tmp, "dist");
  for (const [app, title] of [["zhinu", "zhinu-from-dist"], ["niulang", "niulang-from-dist"]] as const) {
    mkdirSync(join(dist, app), { recursive: true });
    writeFileSync(join(dist, app, "index.html"), `<!doctype html><title>${title}</title>`);
  }
  const port = await freePort();
  expect(port).not.toBe(5173);
  const state = join(tmp, "state");
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    QIXI_PORT: String(port),
    ZHINU_PORT: "",
    ZHINU_KB: kb,
    ZHINU_CONFIG_DIR: join(tmp, "config"),
    XDG_CONFIG_HOME: join(tmp, "xdg-config"),
    QIXI_STATE_DIR: state,
    QIXI_NO_BROWSER: "1",
    QIXI_REBUILD: "0",
    QIXI_DEV: "",
    QIXI_PAGES: "",
    QIXI_DIST_ZHINU: join(dist, "zhinu"),
    QIXI_DIST_NIULANG: join(dist, "niulang"),
  };
  return { env, port, state };
}

const run = (e: Env, ...args: string[]) => spawnSync("bash", [SCRIPT, ...args], { env: e.env, encoding: "utf8", timeout: 150_000 });

/** Waits until the server answers its page (not the 503 "starting" page). */
async function ready(port: number): Promise<Response> {
  for (let i = 0; i < 240; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/`, { headers: { accept: "text/html" } });
      if (r.status !== 503) return r;
    } catch {
      // Not listening yet.
    }
    await new Promise((ok) => setTimeout(ok, 250));
  }
  throw new Error(`port ${port} never answered`);
}

let started: Env | undefined;
// The stop's own bound (scripts/qixi-server.sh stop_port): up to 15 s for the server to leave after SIGTERM (60 × 0.25 s;
// a server just started may still be indexing or optimising Vite's deps, and handles the signal only after that task),
// then SIGKILL and 0.5 s, plus a `ss`/`lsof` lookup per wait step. Vitest's default hook timeout (10 s) is shorter than
// that grace, so at load ~8 the hook timed out while `stop` was still waiting as designed (batch 41 fx6). 60 s: the
// script's ~16 s worst case with room for slow lookups under load; `stop` never waits on the start lock here (every
// start the tests begin has returned before the hook runs).
const STOP_HOOK_MS = 60_000;
afterEach(() => {
  // Whatever happened, the test's server is stopped.
  if (started) run(started, "stop");
  started = undefined;
}, STOP_HOOK_MS);

describe("scripts/qixi-server.sh serves the built pages (d1)", () => {
  it("start, status, restart, stop on a spare port: / and /niulang/ come from dist/", async () => {
    const e = await setup();
    const before = run(e, "status");
    expect(before.status).toBe(1);
    expect(before.stdout).toMatch(new RegExp(`not running on port ${e.port}`));

    started = e;
    const start = run(e, "start");
    expect(start.status, start.stdout + start.stderr).toBe(0);
    expect(start.stdout).toMatch(/Starting \(built pages\)/);
    const z = await ready(e.port);
    expect(z.headers.get("x-qixi-pages")).toBe("built");
    expect(await z.text()).toMatch(/zhinu-from-dist/);
    expect(await (await fetch(`http://127.0.0.1:${e.port}/niulang/`)).text()).toMatch(/niulang-from-dist/);
    // Its log is in the throwaway state folder, never ~/.cache/qixi.
    const log = join(e.state, `server-${e.port}.log`);
    expect(existsSync(log)).toBe(true);
    for (let i = 0; i < 40 && !/pages: built/.test(readFileSync(log, "utf8")); i++) await new Promise((ok) => setTimeout(ok, 250));
    expect(readFileSync(log, "utf8")).toMatch(/pages: built, dist\//);

    const status = run(e, "status");
    expect(status.status).toBe(0);
    const pid = /pid (\d+)/.exec(status.stdout)?.[1];
    expect(status.stdout).toMatch(/running on port \d+ \(pid \d+, built pages \(dist\/\)\)/);

    // start again: reuses the running server.
    const again = run(e, "start");
    expect(again.status).toBe(0);
    expect(again.stdout).not.toMatch(/Starting/);
    expect(/pid (\d+)/.exec(run(e, "status").stdout)?.[1]).toBe(pid);

    // restart: a new process, still the built pages.
    const restart = run(e, "restart");
    expect(restart.status, restart.stdout + restart.stderr).toBe(0);
    expect(restart.stdout).toMatch(/Stopped\.[\s\S]*Starting \(built pages\)/);
    expect((await ready(e.port)).headers.get("x-qixi-pages")).toBe("built");
    const pid2 = /pid (\d+)/.exec(run(e, "status").stdout)?.[1];
    expect(pid2).toBeDefined();
    expect(pid2).not.toBe(pid);

    const stop = run(e, "stop");
    expect(stop.stdout).toMatch(/Stopped\./);
    expect(run(e, "status").status).toBe(1);
  }, 200_000);

  it("two starts at once: one server, the second waits and reuses it (review rs: the start lock)", async () => {
    const e = await setup();
    started = e;
    const go = () => new Promise<{ code: number | null; out: string }>((ok) => {
      const p = spawn("bash", [SCRIPT, "start"], { env: e.env });
      let out = "";
      p.stdout.on("data", (d) => (out += d));
      p.stderr.on("data", (d) => (out += d));
      p.on("close", (code) => ok({ code, out }));
    });
    const [a, b] = await Promise.all([go(), go()]);
    expect(a.code, a.out).toBe(0);
    expect(b.code, b.out).toBe(0);
    expect((a.out + b.out).match(/Starting \(/g)?.length).toBe(1);
    expect((await ready(e.port)).headers.get("x-qixi-pages")).toBe("built");
    // The server doesn't hold the lock: a later start returns at once.
    const t0 = Date.now();
    expect(run(e, "start").status).toBe(0);
    expect(Date.now() - t0).toBeLessThan(30_000);
  }, 200_000);

  it("no built pages and QIXI_REBUILD=0: says so and starts Vite's dev mode instead (QIXI_DEV=1's pages)", async () => {
    const e = await setup();
    e.env["QIXI_DIST_ZHINU"] = join(tmpdir(), "no-such-dist-for-qixi-sh");
    started = e;
    const start = run(e, "start");
    expect(start.status, start.stdout + start.stderr).toBe(0);
    expect(start.stdout + start.stderr).toMatch(/No built pages \(and QIXI_REBUILD=0\): starting in dev mode/);
    expect(start.stdout).toMatch(/Starting \(Vite dev mode\)/);
    const z = await ready(e.port);
    expect(z.headers.get("x-qixi-pages")).toBe("dev");
    expect(await z.text()).toMatch(/src="\/src\/main\.tsx/);
    expect(run(e, "status").stdout).toMatch(/Vite dev mode/);
  }, 200_000);
});
