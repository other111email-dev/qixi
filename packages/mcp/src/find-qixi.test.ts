// Finding Qixi (Q0051, batch 40 c2): --url, ZHINU_URL, server.json, starting the installed Qixi, then 5173. On temp
// folders only: never the real config folder, never a real Qixi.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeServerFile, writeServerFile } from "../../../apps/qixi/src/server-file.ts";
import { fromServerFile, installedQixi, isAlive, makeFinder, qixiEnv, readServerPort, tokenFor } from "./find-qixi.ts";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "find-qixi-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A process id that isn't running (far above any real one on Linux, macOS and Windows test machines). */
const DEAD = 2 ** 22 - 7;

describe("the finding rule", () => {
  it("--url first, then ZHINU_URL", async () => {
    const cfg = tmp();
    writeServerFile({ port: 51111, pid: process.pid, workspace: "/x" }, cfg);
    const env = { ZHINU_CONFIG_DIR: cfg, ZHINU_URL: "ws://localhost:6000/rpc" };
    expect(await makeFinder({ url: "ws://localhost:7000/rpc", env, program: undefined })()).toEqual({ url: "ws://localhost:7000/rpc", by: "url" });
    expect(await makeFinder({ env, program: undefined })()).toEqual({ url: "ws://localhost:6000/rpc", by: "env" });
  });

  it("reads server.json as apps/qixi writes it; a dead process's file is ignored", async () => {
    const cfg = tmp();
    writeServerFile({ port: 51112, pid: process.pid, workspace: "/x" }, cfg);
    expect(readServerPort(cfg)).toEqual({ port: 51112, pid: process.pid });
    expect(await makeFinder({ env: { ZHINU_CONFIG_DIR: cfg }, program: undefined })()).toEqual({ url: "ws://127.0.0.1:51112/rpc", by: "server-file" });
    removeServerFile(process.pid, cfg);
    writeServerFile({ port: 51113, pid: DEAD, workspace: "/x" }, cfg);
    expect(fromServerFile({ ZHINU_CONFIG_DIR: cfg })).toBeUndefined();
    writeFileSync(join(cfg, "server.json"), "{ not json");
    expect(readServerPort(cfg)).toBeUndefined();
  });

  it("shows the token of server.json to that very server on this computer only (Q0058)", () => {
    const cfg = tmp(), env = { ZHINU_CONFIG_DIR: cfg };
    writeServerFile({ port: 51114, pid: process.pid, workspace: "/x", token: "t0k" }, cfg);
    for (const h of ["localhost", "127.0.0.1", "[::1]"]) expect(tokenFor(`ws://${h}:51114/rpc`, env)).toBe("t0k");
    for (const u of ["ws://127.0.0.1:51115/rpc", "ws://example.com:51114/rpc", "ws://localhost.example.com:51114/rpc", "wss://qixi.example.com/rpc", "not a url"]) expect(tokenFor(u, env)).toBeUndefined();
    removeServerFile(process.pid, cfg);
    writeServerFile({ port: 51114, pid: DEAD, workspace: "/x", token: "t0k" }, cfg);
    expect(tokenFor("ws://127.0.0.1:51114/rpc", env)).toBeUndefined();
  });

  it("then 5173, or QIXI_PORT; QIXI_PORT=0 leaves no usual port", async () => {
    const cfg = tmp();
    expect(await makeFinder({ env: { ZHINU_CONFIG_DIR: cfg }, program: undefined })()).toEqual({ url: "ws://localhost:5173/rpc", by: "default" });
    expect((await makeFinder({ env: { ZHINU_CONFIG_DIR: cfg, QIXI_PORT: "5199" }, program: undefined })()).url).toBe("ws://localhost:5199/rpc");
    await expect(makeFinder({ env: { ZHINU_CONFIG_DIR: cfg, QIXI_PORT: "0" }, program: undefined })()).rejects.toThrow(/Qixi isn't running/);
  });

  it("starts the installed Qixi in the background once, and waits for its server.json", async () => {
    const cfg = tmp();
    const starts: { program: string; env: NodeJS.ProcessEnv }[] = [];
    const find = makeFinder({
      env: { ZHINU_CONFIG_DIR: cfg, QIXI_PORT: "0" },
      program: "/opt/qixi/qixi",
      startTimeout: 5_000,
      start: (program, env) => {
        starts.push({ program, env });
        // Qixi writes its file once its server listens (here: a moment later, as this process).
        setTimeout(() => writeServerFile({ port: 51114, pid: process.pid, workspace: "/x" }, cfg), 300);
        return { pid: 1, exitCode: null };
      },
    });
    // Two connections asking at once start one Qixi.
    const [a, b] = await Promise.all([find(), find()]);
    expect(a).toEqual({ url: "ws://127.0.0.1:51114/rpc", by: "started" });
    expect(b.url).toBe(a.url);
    expect(starts).toHaveLength(1);
    expect(starts[0]!.program).toBe("/opt/qixi/qixi");
    // Once running, it is found by its file.
    expect((await find()).by).toBe("server-file");
  });

  it("says so when the started Qixi doesn't come up in time", async () => {
    const cfg = tmp();
    const find = makeFinder({ env: { ZHINU_CONFIG_DIR: cfg }, program: "/opt/qixi/qixi", startTimeout: 400, start: () => ({ exitCode: null }) });
    // Still running (on a first start: asking where to keep the designs): the person is told to answer it (review rq).
    await expect(find()).rejects.toThrow(/isn't ready yet: the first time Qixi runs it asks where to keep your designs.*answer it, then ask again/);
    // It quit: the person is told to open Qixi.
    const gone = makeFinder({ env: { ZHINU_CONFIG_DIR: tmp() }, program: "/opt/qixi/qixi", startTimeout: 400, start: () => ({ exitCode: 1 }) });
    await expect(gone()).rejects.toThrow(/didn't start .*quit with exit code 1.*open Qixi/);
  });

  it("says it is still starting, not asking, when the designs folder is already chosen (D0525)", async () => {
    const cfg = tmp();
    writeFileSync(join(cfg, "kb.json"), JSON.stringify({ path: "/x/Qixi" }));
    const slow = (env: NodeJS.ProcessEnv) => makeFinder({ env, program: "/opt/qixi/qixi", startTimeout: 300, start: () => ({ exitCode: null }) })();
    await expect(slow({ ZHINU_CONFIG_DIR: cfg })).rejects.toThrow(/still starting/);
    await expect(slow({ ZHINU_CONFIG_DIR: tmp(), ZHINU_KB: "/x" })).rejects.toThrow(/still starting/);
    writeFileSync(join(cfg, "kb.json"), "{ not json");
    writeFileSync(join(cfg, "workspace.json"), JSON.stringify({ path: "/x/old" })); // Qixi doesn't look past a kb.json either
    await expect(slow({ ZHINU_CONFIG_DIR: cfg })).rejects.toThrow(/asks where to keep/);
  });

  it("finds the Qixi it started once its question is answered, without starting another (review rq)", async () => {
    const cfg = tmp();
    let starts = 0;
    const find = makeFinder({ env: { ZHINU_CONFIG_DIR: cfg }, program: "/opt/qixi/qixi", startTimeout: 300, start: () => (starts++, { pid: 1, exitCode: null }) });
    await expect(find()).rejects.toThrow(/isn't ready/);
    await expect(find()).rejects.toThrow(/isn't ready/); // still asking: no second Qixi
    expect(starts).toBe(1);
    writeServerFile({ port: 51115, pid: process.pid, workspace: "/x" }, cfg); // answered: its server is up
    expect(await find()).toEqual({ url: "ws://127.0.0.1:51115/rpc", by: "server-file" });
    expect(starts).toBe(1);
  });
});

describe("the installed Qixi's own bridge", () => {
  it("is the program running it only on Electron, inside an app folder build-setup.sh made", () => {
    const app = tmp();
    const here = join(app, "qixi", "packages", "mcp", "src", "find-qixi.ts");
    mkdirSync(join(app, "qixi", "packages", "mcp", "src"), { recursive: true });
    writeFileSync(join(app, "package.json"), JSON.stringify({ name: "qixi", main: "main.mjs" }));
    const electron = { ...process.versions, electron: "45.1.0" } as NodeJS.ProcessVersions;
    expect(installedQixi(here, electron, "/opt/qixi/qixi")).toBe("/opt/qixi/qixi");
    // Plain Node (a source checkout): none.
    expect(installedQixi(here, { ...process.versions, electron: undefined } as unknown as NodeJS.ProcessVersions, "/usr/bin/node")).toBeUndefined();
    // Electron, but not inside Qixi's app folder (the development Electron): none.
    writeFileSync(join(app, "package.json"), JSON.stringify({ name: "something-else" }));
    expect(installedQixi(here, electron, "/x/electron")).toBeUndefined();
  });
});

describe("review rq", () => {
  it("a server.json whose pid is another user's process (a reused pid) is not this person's Qixi", () => {
    expect(isAlive(process.pid)).toBe(true);
    expect(isAlive(DEAD)).toBe(false);
    expect(isAlive(0)).toBe(false);
    expect(isAlive(-1)).toBe(false);
    // pid 1 (init / launchd) exists but isn't ours: signalling it is EPERM for a normal user.
    if (process.platform !== "win32" && process.getuid?.() !== 0) {
      expect(isAlive(1)).toBe(false);
      const cfg = tmp();
      writeFileSync(join(cfg, "server.json"), JSON.stringify({ serverFileVersion: 1, port: 51112, pid: 1, workspace: "/x", startedAt: "" }));
      expect(fromServerFile({ ZHINU_CONFIG_DIR: cfg })).toBeUndefined();
    }
  });

  it("the Qixi the bridge starts doesn't get Node mode or the AI app's session markers", () => {
    const env = { PATH: "/bin", ELECTRON_RUN_AS_NODE: "1", CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "cli", ZHINU_CONFIG_DIR: "/c" };
    expect(qixiEnv(env)).toEqual({ PATH: "/bin", ZHINU_CONFIG_DIR: "/c" });
    expect(env.ELECTRON_RUN_AS_NODE).toBe("1"); // the bridge's own environment is left as it is
  });
});
