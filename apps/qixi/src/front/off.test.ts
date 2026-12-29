/** Without QIXI_SEVERAL_KBS nothing of several knowledge bases is there (Q0112): the same one program, addresses and code as before. */
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { REPO } from "../built-files.ts";

const top = mkdtempSync(join(tmpdir(), "qixi-off-")), loaded = join(top, "loaded.txt"), hook = join(top, "hook.mjs");
beforeAll(() => {
  writeFileSync(hook, `import { registerHooks } from "node:module"; import { appendFileSync } from "node:fs";
registerHooks({ load(url, c, next) { appendFileSync(${JSON.stringify(loaded)}, process.pid + " " + url + "\\n"); return next(url, c); } });`);
  for (const app of ["z", "n"]) (mkdirSync(join(top, app)), writeFileSync(join(top, app, "index.html"), `<title>${app}</title>`));
});
afterAll(() => rmSync(top, { recursive: true, force: true }));
const freePort = () => new Promise<number>((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as AddressInfo).port; s.close(() => ok(p)); }); });

function start(name: string, port: number, more: Record<string, string>) {
  const kb = join(top, name);
  cpSync(join(REPO, "fixtures/cards/kb"), kb, { recursive: true });
  writeFileSync(loaded, "");
  const { QIXI_SERVER: _s, QIXI_SIGN_IN: _i, QIXI_SEVERAL_KBS: _k, ...env } = process.env;
  const p = spawn(process.execPath, ["--no-warnings", "--import", hook, join(REPO, "apps/qixi/src/main.ts")], { env: { ...env, QIXI_NODE: "source", QIXI_PORT: String(port), ZHINU_KB: kb, ZHINU_CONFIG_DIR: join(top, `${name}-config`), ZHINU_CACHE_DIR: join(top, "cache"), QIXI_DIST_ZHINU: join(top, "z"), QIXI_DIST_NIULANG: join(top, "n"), ...more } });
  let said = "";
  p.stderr.on("data", (d) => (said += d));
  return { p, said: () => said, exit: new Promise<number | null>((ok) => p.once("exit", (c) => ok(c))) };
}

for (const [what, more, headers, status] of [
  ["a computer of one's own", { QIXI_PAGES: "built" }, {}, 200],
  ["a server with one knowledge base", { QIXI_SERVER: "1", QIXI_PUBLIC_URL: "https://qixi.example.com" }, { host: "qixi.example.com" }, 401],
] as [string, Record<string, string>, Record<string, string>, number][])
  it(`${what}: the pages at their old addresses, one process, none of the new code`, async () => {
    const port = await freePort(), s = start(what.replaceAll(/\W/g, "-"), port, more);
    const { request } = await import("node:http");
    const ask = (path: string) => new Promise<{ status: number; body: string; to: string | undefined }>((ok) => {
      const r = request({ host: "127.0.0.1", port, path, headers: { accept: "text/html", ...headers }, agent: false }, (res) => { let b = ""; res.on("data", (d) => (b += d)); res.on("end", () => ok({ status: res.statusCode!, body: b, to: res.headers.location })); });
      r.on("error", () => ok({ status: 0, body: "", to: undefined }));
      r.end();
    });
    try {
      await expect.poll(async () => (await ask("/")).status, { timeout: 60_000, interval: 250 }).toBe(status);
      expect((await ask("/")).to).toBeUndefined(); // no way on to /k/shared/
      if (status === 200) {
        expect((await ask("/")).body).toContain("<title>z");
        expect((await ask("/niulang/")).body).toContain("<title>n");
        expect((await ask("/api/whoami")).status).toBe(200);
      }
      const lines = readFileSync(loaded, "utf8").trim().split("\n");
      expect(lines.length).toBeGreaterThan(100); // it did look
      expect(lines.filter((l) => /\/qixi\/src\/front\/|behind-front/.test(l))).toEqual([]);
      expect(new Set(lines.filter((l) => l.includes("server-main.ts")).map((l) => l.split(" ")[0]))).toEqual(new Set([String(s.p.pid)]));
    } finally {
      s.p.kill("SIGTERM");
      await s.exit;
    }
  }, 90_000);

it("asked for in a wrong way, it says so and ends with 78", async () => {
  for (const [more, says] of [[{ QIXI_SEVERAL_KBS: "1" }, /needs QIXI_SERVER=1/], [{ QIXI_SEVERAL_KBS: "yes" }, /1 or not set/]] as const) {
    const s = start("wrong", await freePort(), more);
    expect(await s.exit).toBe(78);
    expect(s.said()).toMatch(says);
  }
}, 60_000);
