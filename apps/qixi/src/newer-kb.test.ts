/** The Qixi server on a knowledge base newer than itself (Q0111, 6.4): it says so, and writes nothing there. */
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectSession, type Methods } from "@zhinu/core";
import { KB_SCHEMA_VERSION } from "../../../packages/kb/src/index.ts";
import { afterAll, expect, it } from "vitest";
import { REPO, startQixiServer } from "./qixi-server.ts";

const top = mkdtempSync(join(tmpdir(), "qixi-newer-"));
process.env.ZHINU_CONFIG_DIR = join(top, "config");
afterAll(() => rmSync(top, { recursive: true, force: true }));
const kbAt = (name: string, version: number) => {
  const kb = join(top, name);
  cpSync(join(REPO, "fixtures/cards/kb"), kb, { recursive: true });
  setVersion(kb, version);
  return kb;
};
const setVersion = (kb: string, version: number) => {
  const f = join(kb, "_kb/kb.json");
  writeFileSync(f, JSON.stringify({ ...(JSON.parse(readFileSync(f, "utf8")) as object), kbSchemaVersion: version }));
};
const all = (kb: string) => readdirSync(kb, { recursive: true, encoding: "utf8" }).sort().map((f) => { const s = statSync(join(kb, f)); return s.isFile() ? `${f} ${s.size} ${s.mtimeMs}` : f; });
const freePort = () => new Promise<number>((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as AddressInfo).port; s.close(() => ok(p)); }); });

function start(kb: string, port: number, more: Record<string, string>) {
  const { QIXI_SERVER: _s, QIXI_SIGN_IN: _i, ...env } = process.env;
  const p = spawn(process.execPath, ["--no-warnings", join(REPO, "apps/qixi/src/main.ts")], { env: { ...env, QIXI_NODE: "source", QIXI_NO_PAGES: "1", QIXI_PORT: String(port), ZHINU_KB: kb, ZHINU_CONFIG_DIR: join(top, "config"), ZHINU_CACHE_DIR: join(top, "cache"), ...more } });
  let said = "";
  p.stderr.on("data", (d) => (said += d));
  return { p, said: () => said, exit: new Promise<number | null>((ok) => p.once("exit", (c) => ok(c))) };
}

it("on one's own computer the browser shows why, and it waits there", async () => {
  const kb = kbAt("own", KB_SCHEMA_VERSION + 1), was = all(kb), port = await freePort();
  const s = start(kb, port, {});
  try {
    const page = () => fetch(`http://127.0.0.1:${port}/`, { headers: { accept: "text/html" } }).then((r) => r.text(), () => "");
    await expect.poll(page, { timeout: 60_000, interval: 250 }).toMatch(/Qixi couldn't start: This knowledge base was last used by a newer Qixi.*Update Qixi/);
    expect(s.p.exitCode).toBeNull();
  } finally {
    s.p.kill("SIGTERM");
    await s.exit;
  }
  expect(all(kb)).toEqual(was);
}, 90_000);

it("as a server it ends with 78, which systemd doesn't start again, and says why in the log", async () => {
  const kb = kbAt("server", KB_SCHEMA_VERSION + 1), was = all(kb);
  const s = start(kb, await freePort(), { QIXI_SERVER: "1", QIXI_PUBLIC_URL: "https://qixi.example.com", QIXI_NO_PAGES: "" });
  expect(await s.exit).toBe(78);
  expect(s.said()).toMatch(/newer Qixi.*Update Qixi/);
  expect(all(kb)).toEqual(was);
}, 90_000);

it("one that becomes newer under a running Qixi (a sync, another program) is written no more", async () => {
  const kb = kbAt("running", KB_SCHEMA_VERSION), s = await startQixiServer({ port: 0, pages: false, workspace: kb, signIn: false });
  try {
    const c = await connectSession<Methods>(`ws://127.0.0.1:${s.port}/rpc`, { kind: "human", id: "T" }, WebSocket as never, 20_000);
    await c.call("cell.create", { name: "Before" });
    s.session.flush();
    setVersion(kb, KB_SCHEMA_VERSION + 1);
    const was = all(kb);
    await expect(c.call("cell.create", { name: "After" })).rejects.toThrow(/Update Qixi/);
    s.session.flush();
    expect(all(kb)).toEqual(was);
    c.close();
  } finally {
    await s.close();
  }
}, 60_000);
