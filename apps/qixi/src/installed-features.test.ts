/**
 * What is on in a server's new knowledge base (Q0098): Niulang, Layout and Lab. A real start in server mode, as the
 * service does it. The process has VITEST set, so that it doesn't count as a source checkout, where every add-on is on.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectSession } from "@zhinu/core";
import { afterEach, expect, it } from "vitest";
import { socketWith } from "../../../packages/mcp/src/find-qixi.ts";
import { readServerFile } from "./server-file.ts";
import { REPO } from "./qixi-server.ts";

const freePort = () => new Promise<number>((ok, no) => {
  const s = createServer().once("error", no).listen(0, "127.0.0.1", () => {
    const { port } = s.address() as AddressInfo;
    s.close(() => ok(port));
  });
});
let child: ChildProcess | undefined;
const stop = async () => {
  const c = child;
  child = undefined;
  if (!c || c.exitCode !== null) return;
  const gone = new Promise((ok) => c.once("exit", ok));
  c.kill();
  await gone;
};
afterEach(stop);

async function onAtStart(tmp: string): Promise<{ on: string[]; source: string }> {
  const port = await freePort(), config = join(tmp, "config");
  const { ZHINU_FEATURES: _f, ZHINU_WORKSPACE: _w, ...env } = process.env;
  let said = "";
  child = spawn(process.execPath, ["apps/qixi/src/main.ts"], {
    cwd: REPO, stdio: ["ignore", "pipe", "pipe"],
    env: { ...env, VITEST: "true", QIXI_SERVER: "1", QIXI_PUBLIC_URL: "https://qixi.example.com", QIXI_PORT: String(port), ZHINU_KB: join(tmp, "kb"), ZHINU_CONFIG_DIR: config, QIXI_DIST_ZHINU: join(tmp, "dist"), QIXI_DIST_NIULANG: join(tmp, "dist") },
  });
  for (const s of [child.stdout!, child.stderr!]) s.on("data", (d) => (said += d));
  const own = () => readServerFile(config);
  for (let i = 0; i < 240 && own()?.pid !== child.pid; i++) {
    if (child.exitCode !== null) throw new Error(said);
    await new Promise((ok) => setTimeout(ok, 250));
  }
  const s = await connectSession(`ws://127.0.0.1:${port}/rpc`, { kind: "agent", id: "test", model: "none", provider: "a test", onBehalfOf: "Ben" }, socketWith(own()!.token), 10_000);
  const { on, source } = await s.call("features.list", {});
  s.close();
  await stop();
  return { on, source };
}

it("a server's new knowledge base has Niulang, Layout and Lab on; a list stored before stays as it is", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "qixi-on-"));
  mkdirSync(join(tmp, "kb"));
  mkdirSync(join(tmp, "dist"));
  writeFileSync(join(tmp, "dist/index.html"), "<title>x</title>");
  const first = await onAtStart(tmp);
  expect(first.source).toBe("default");
  expect(first.on).toEqual(expect.arrayContaining(["niulang", "layout", "lab", "rooms"]));
  for (const off of ["fab", "faults", "units", "interop"]) expect(first.on).not.toContain(off);

  mkdirSync(join(tmp, "kb/_kb"), { recursive: true });
  writeFileSync(join(tmp, "kb/_kb/features.json"), JSON.stringify({ schemaVersion: 3, on: ["niulang"] }));
  const stored = await onAtStart(tmp);
  expect(stored.source).toBe("kb");
  expect(stored.on).toContain("niulang");
  for (const off of ["layout", "lab", "rooms"]) expect(stored.on).not.toContain(off);
}, 180_000);

it("the desktop app starts with the same list", () => {
  expect(readFileSync(join(REPO, "apps/zhinu/desktop/app.mjs"), "utf8")).toContain("setInstalledDefaultFeatures(INSTALLED_FEATURES)");
});
