// Finding Qixi (Q0051, batch 40 c2): --url, ZHINU_URL, server.json, starting the installed Qixi, then 5173. On temp
// folders only: never the real config folder, never a real Qixi.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeServerFile, writeServerFile } from "../../../apps/qixi/src/server-file.ts";
import { fromServerFile, installedQixi, makeFinder, readServerPort } from "./find-qixi.ts";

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
    await expect(find()).rejects.toThrow(/didn't start within/);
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
