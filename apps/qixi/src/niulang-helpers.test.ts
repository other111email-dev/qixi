/**
 * Niulang's helpers run only while Niulang is used (Qixi Q0055, batch 41 s3), on a real Qixi server: the OCCT engine
 * process isn't started with the server (a Zhinü-only day never pays for it), a Niulang page request starts it in the
 * background, a connection that used Niulang keeps it, and with none left it stops after the idle time; the next
 * Niulang call starts it again and answers.
 */
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods } from "@niulang/core";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { jobs } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type QixiServer, REPO, startQixiServer } from "./qixi-server.ts";

const saved = { ...process.env };
const ben: Actor = { kind: "human", id: "Ben" };
const IDLE_MS = 3000;

function workspace(): string {
  const ws = join(mkdtempSync(join(tmpdir(), "qixi-helpers-")), "Qixi Designs");
  cpSync(join(REPO, "fixtures/niulang/ecc83-kb"), ws, { recursive: true });
  return ws;
}
function fakeDist(): { zhinu: string; niulang: string } {
  const d = mkdtempSync(join(tmpdir(), "qixi-helpers-dist-"));
  for (const app of ["zhinu", "niulang"]) {
    mkdirSync(join(d, app), { recursive: true });
    writeFileSync(join(d, app, "index.html"), `<!doctype html><title>${app}</title>`);
  }
  return { zhinu: join(d, "zhinu"), niulang: join(d, "niulang") };
}
/** The engine process: the native worker when the routed engine uses it (`auto`, the default since batch 41 o5), else WebAssembly's. */
const engine = () => {
  const ws = jobs.workerInfo();
  return ws.find((w) => w.name === "engine:native") ?? ws.find((w) => w.name === "engine:wasm");
};
const until = async (ok: () => boolean, ms: number, what: string) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting: ${what} (engine ${JSON.stringify(engine())})`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

describe("Niulang's helpers start when Niulang is used and stop after an idle", () => {
  let s: QixiServer;
  beforeAll(async () => {
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "qixi-cfg-"));
    process.env.ZHINU_FEATURES = "niulang";
    process.env.NIULANG_ENGINE_WARM = "1"; // tests otherwise start no helpers
    process.env.NIULANG_IDLE_MS = String(IDLE_MS);
    s = await startQixiServer({ port: 0, workspace: workspace(), pages: "built", dist: fakeDist() });
  }, 60_000);
  afterAll(async () => {
    await s?.close();
    jobs.workerInfo().length && (await import("../../../packages/niulang-engine/src/index.ts")).serverEngine().close(); // the same module the add-on loads (not a dependency of this app)
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  });

  it("no engine with the server; Zhinü's page doesn't start it, Niulang's does; it stops when idle and starts again", async () => {
    const base = `http://127.0.0.1:${s.port}`;
    // Zhinü only: a page and a session call.
    expect((await fetch(`${base}/`)).status).toBe(200);
    const z = await connectSession<Methods>(`ws://127.0.0.1:${s.port}/rpc`, ben, WebSocket as never);
    await z.call("prefs.get", {} as never);
    await new Promise((r) => setTimeout(r, 300));
    expect(engine()?.state ?? "stopped").toBe("stopped");

    // A Niulang page is asked for: the engine starts in the background.
    expect((await fetch(`${base}/niulang/`)).status).toBe(200);
    await until(() => engine()?.state === "ready", 60_000, "engine ready after GET /niulang/");

    // A Niulang connection uses it: kept while it's open, well past the idle time.
    const n = await connectSession<Methods & NiulangSessionMethods>(`ws://127.0.0.1:${s.port}/rpc`, ben, WebSocket as never, 5000, { app: "niulang" });
    expect(JSON.stringify(await n.call("niulang.items.list", {}))).toMatch(/ecc83-enclosure/);
    await new Promise((r) => setTimeout(r, IDLE_MS * 2));
    expect(engine()?.state).toBe("ready");

    // Closed: stopped within the idle time (and a bit).
    n.close();
    await until(() => engine()?.state === "stopped", IDLE_MS * 3 + 5000, "engine stopped after the idle time");

    // The next Niulang call wakes it again, and the call answers.
    const n2 = await connectSession<Methods & NiulangSessionMethods>(`ws://127.0.0.1:${s.port}/rpc`, ben, WebSocket as never, 5000, { app: "niulang" });
    expect(JSON.stringify(await n2.call("niulang.items.list", {}))).toMatch(/ecc83-enclosure/);
    await until(() => engine()?.state === "ready", 60_000, "engine ready again after a Niulang call");
    n2.close();
    z.close();
  }, 180_000);
});
