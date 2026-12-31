/** /api/notices at the gate (Q0260): a signed-in browser or app and nobody else, and its cookie stays as it is. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { Gate } from "../access/gate.ts";
import { AccessStore } from "../access/store.ts";
import { serveApp } from "../http.ts";

const dir = mkdtempSync(join(tmpdir(), "qixi-notices-gate-")), kb = join(dir, "kb"), dist = join(dir, "dist");
process.env["ZHINU_KB"] = kb;
process.env["ZHINU_CONFIG_DIR"] = join(dir, "config");
mkdirSync(kb);
mkdirSync(dist);
writeFileSync(join(dist, "index.html"), "<title>the app</title>");
let http: Server, at = "", cookie = "", gate: Gate, id = "";
beforeAll(async () => {
  const store = new AccessStore(join(dir, "config"));
  gate = new Gate({ signIn: true, store });
  http = await serveApp(0, dist, { fixtures: join(import.meta.dirname, "../../../../fixtures/kicad") }, { gate, workspace: kb });
  at = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  const r = store.redeem(store.invite({ person: "Ben", level: "owner", by: "test" }).code, "test")!;
  cookie = `qixi_device_${new URL(at).port}=${r.token}`;
  id = store.personId("Ben")!;
}, 60_000);
afterAll(() => void http.close());
const post = (body: unknown, headers: Record<string, string> = {}) => fetch(`${at}/api/notices`, { method: "POST", headers: { cookie, origin: at, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

it("nobody signed in: refused, in words the app knows", async () => {
  for (const init of [{}, { headers: { cookie: `${cookie}x` } }]) expect((await fetch(`${at}/api/notices?after=0&hold=1`, init)).status).toBe(403);
});

it("only a page of this Qixi turns it on", async () => {
  expect((await post({ do: "on", way: "app" }, { origin: "https://evil.example" })).status).toBe(403);
  expect((await post({ do: "on", way: "app" }, { "content-type": "text/plain" })).status).toBe(403);
  expect((await post({ do: "on", way: "app", more: "x".repeat(9000) })).status).toBe(413);
});

it("the app's question, as the record has it; no answer touches the cookie", async () => {
  const on = await post({ do: "on", way: "app" });
  expect(await on.json()).toMatchObject({ here: { way: "app" }, anywhere: true });
  const ask = (q: string) => fetch(`${at}/api/notices?${q}`, { headers: { cookie, accept: "application/json" } });
  const none = await ask("after=0&hold=1&shown=0");
  expect(await none.json()).toEqual({ on: true, running: false, next: 0, notices: [] });
  gate.notices!.of().tell({ person: id, kind: "called", room: "general" });
  const one = await ask("after=0&hold=0&shown=1"), said = (await one.json()) as { notices: unknown[] };
  expect(said.notices).toMatchObject([{ kind: "called", title: "Somebody calls you in a room", body: "", open: "/?room=general" }]);
  expect((await ask("after=x")).status).toBe(400);
  for (const r of [on, none, one]) {
    expect(r.headers.get("set-cookie")).toBeNull();
    expect(r.headers.get("cache-control")).toBe("no-store");
  }
  expect(await (await fetch(`${at}/api/notices`, { headers: { cookie } })).json()).toMatchObject({ here: { shown: true } });
});
