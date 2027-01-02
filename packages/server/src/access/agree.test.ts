/** Who signs in agrees to the rules before anything of Qixi opens (Q0590): the server holds to it at every way in. With several knowledge bases: apps/qixi/src/front/agree.test.ts. */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectSession, NOTICES_PATH, RULES_VERSION } from "@zhinu/core";
import words from "@qixi/words/rules.json" with { type: "json" };
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { WebSocket as WS } from "ws";

const cfg = (process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-agree-cfg-")));
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-agree-kb-"));
process.env.ZHINU_FEATURES = "rooms";
process.env.QIXI_RULES = "";
const { Gate } = await import("./gate.ts"), { AccessStore } = await import("./store.ts"), { serveApp } = await import("../http.ts"), { agreePage } = await import("./terms.ts");
const { GateBehindFront } = await import("../behind-front.ts");

let http: Server, port = 0, origin = "";
const store = new AccessStore(), gate = new Gate({ signIn: true, store }), cookie: Record<string, string> = {};
const comes = (person: string) => (cookie[person] = `qixi_device_${port}=${store.redeem(store.invite({ person, level: "editor", by: "test" }).code, "")!.token}`);
beforeAll(async () => {
  const dist = mkdtempSync(join(tmpdir(), "zhinu-agree-dist-"));
  mkdirSync(join(dist, "assets"));
  writeFileSync(join(dist, "index.html"), "THE APP");
  writeFileSync(join(dist, "assets/app.js"), "THE APP");
  http = await serveApp(0, dist, { fixtures: join(import.meta.dirname, "../../../../fixtures/kicad") }, { signIn: true, gate });
  port = (http.address() as AddressInfo).port;
  origin = `http://127.0.0.1:${port}`;
  comes("Mei");
}, 60_000);
afterAll(() => (http.closeAllConnections(), http.close()));

const ask = (path: string, o: { as?: string; method?: string; body?: string; headers?: Record<string, string> } = {}) => new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((ok, no) => {
  const r = request({ host: "127.0.0.1", port, path, method: o.method ?? "GET", agent: false, headers: { cookie: cookie[o.as ?? "Mei"]!, ...o.headers } }, (res) => {
    let body = "";
    res.on("data", (d) => (body += d)).on("end", () => ok({ status: res.statusCode!, body, headers: res.headers }));
  });
  r.on("error", no).end(o.body);
});
const HTML = { accept: "text/html" }, page = () => ({ origin, "content-type": "application/json" });
const say = (body: object, headers: Record<string, string> = {}, as = "Mei") => ask("/terms", { as, method: "POST", body: JSON.stringify(body), headers: { ...page(), ...headers } });
const socket = (path: string, headers: Record<string, string>) => new Promise<number>((ok) => {
  const w = new WS(`ws://127.0.0.1:${port}${path}`, { headers });
  w.on("open", () => (w.close(), ok(101))).on("unexpected-response", (_q, r) => ok(r.statusCode!)).on("error", () => undefined);
});

it("until then a browser gets the page with the rules, at whatever address, and nothing else", async () => {
  for (const path of ["/", "/niulang/", "/?cell=knob-dimmer", "/k/abc/?cell=x", "/index.html", "/assets/app.js", "/sign-in"]) {
    const r = await ask(path, { headers: HTML });
    expect(r.status, path).toBe(200);
    expect(r.body, path).not.toContain("THE APP");
    if (path !== "/sign-in") expect(r.body, path).toContain("Good to have you here, Mei");
  }
  // Files without a page's wish, the API, uploads, the program address and every socket.
  for (const path of ["/assets/app.js", "/src/main.tsx", "/fixtures/x", "/kb-file/a.png", "/sw.js", "/mcp"]) expect((await ask(path)).status, path).toBe(403);
  for (const path of ["/api/designs", "/api/file?path=x", "/api/access", "/api/about", "/api/licenses", "/api/picture/x"]) expect(await ask(path, { headers: HTML }), path).toMatchObject({ status: 403, body: expect.stringContaining('"agree":true') });
  for (const method of ["POST", "PUT", "DELETE"]) for (const path of ["/", "/api/access", "/api/upload", "/api/kbs", "/mcp"]) expect((await ask(path, { method, body: "{}", headers: page() })).status, `${method} ${path}`).toBe(403);
  for (const path of ["/rpc", "/", "/niulang/rpc"]) expect(await socket(path, { cookie: cookie["Mei"]!, origin }), path).toBe(403);
});

it("what a page that was open, and a phone's app, need not to lose anything", async () => {
  // "A Qixi is here", so the page loads itself again with what wasn't sent; nothing of whose.
  expect(await ask("/api/whoami")).toMatchObject({ status: 200, body: "{}" });
  // Not a "no": at one, the app on Android turns its notifications off for good.
  expect(await ask(NOTICES_PATH)).toMatchObject({ status: 503, headers: { "retry-after": "900" } });
  expect((await ask("/privacy")).status).toBe(200);
  expect((await ask("/terms")).status).toBe(200);
});

it("the page has every word of the rules, the version it is about, and the ways out", () => {
  const html = agreePage({ nonce: "n", person: "<b>Mei</b>" }), text = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, "").replace(/&#(\d+);/g, (_m, n: string) => String.fromCharCode(Number(n)));
  for (const p of words.parts) for (const x of [p.title, p.before, p.text, p.why, ...(p.list ?? []).map((l) => l.text)]) if (x) expect(text).toContain(x.replaceAll("**", ""));
  expect(html).toContain("&#60;b&#62;Mei");
  expect(html).toContain(`agree: ${RULES_VERSION}`);
  // Agreed to are the rules; the privacy policy is only linked. And nobody has to agree in order to leave.
  for (const x of ['href="/privacy"', 'id="out"', 'href="/delete-account"', 'role="alert"']) expect(html).toContain(x);
  // Agreeing comes after the last rule.
  expect(html.indexOf('id="agree"')).toBeGreaterThan(html.indexOf(words.parts.at(-1)!.title));
  // A rule is never only behind "Why?".
  for (const d of html.match(/<details>.*?<\/details>/g)!) expect(words.parts.map((p) => p.why).some((w) => d.replace(/&#(\d+);/g, (_m, n: string) => String.fromCharCode(Number(n))).includes(w)), d).toBe(true);
});

it("only a person on a page of this Qixi can agree, and only to the rules as they are now", async () => {
  const { key } = store.addProgram("Mei", "Codex"), only = { status: 403 };
  expect(await say({ agree: RULES_VERSION }, { origin: "https://evil.example" })).toMatchObject(only);
  expect(await ask("/terms", { method: "POST", body: JSON.stringify({ agree: RULES_VERSION }), headers: { "content-type": "application/json" } })).toMatchObject(only); // no page says so
  expect(await say({ agree: RULES_VERSION }, { "content-type": "text/plain" })).toMatchObject(only); // what another site's form could send
  expect((await say({ agree: RULES_VERSION }, { cookie: "", authorization: `Bearer ${key}` })).status).toBeGreaterThanOrEqual(401);
  expect((await say({ agree: RULES_VERSION }, { cookie: "" })).status).toBeGreaterThanOrEqual(401);
  for (const v of [RULES_VERSION - 1, RULES_VERSION + 1]) expect(await say({ agree: v })).toMatchObject({ status: 409, body: expect.stringContaining("have changed") });
  for (const b of [{}, { agree: true }, { agree: String(RULES_VERSION) }]) expect((await say(b)).status).toBe(400);
  expect((await ask("/terms", { method: "POST", body: "{", headers: page() })).status).toBe(400);
  expect(gate.safety.accepted(store.named("Mei"))).toBe(false);
});

it("their agents go on meanwhile, and write to nobody", async () => {
  const { key } = store.addProgram("Mei", "Robot");
  const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, { kind: "agent", id: "robot", model: "m", provider: "p" }, class extends WS { constructor(url: string) { super(url, { headers: { authorization: `Bearer ${key}` } }); } } as never, 5000);
  expect((await c.call("rooms.read", { room: "general" })).messages).toEqual([]);
  await expect(c.call("rooms.write", { room: "general", text: "hello" })).rejects.toThrow(/hasn't agreed.*only they can/);
  c.close();
});

it("agreed: everything opens, for every browser of that person and nobody else, and which version and when is kept", async () => {
  comes("Lan");
  const second = cookie["Mei"];
  comes("Mei"); // another browser of theirs
  expect(await say({ agree: RULES_VERSION })).toMatchObject({ status: 200 });
  for (const c of [cookie["Mei"]!, second!]) {
    expect((await ask("/", { headers: { ...HTML, cookie: c } })).body).toBe("THE APP");
    expect(await socket("/rpc", { cookie: c, origin })).toBe(101);
  }
  expect(JSON.parse((await ask("/api/whoami")).body)).not.toEqual({});
  expect((await ask("/", { as: "Lan", headers: HTML })).body).toContain("Good to have you here, Lan");
  const kept = JSON.stringify(JSON.parse(readFileSync(join(cfg, "safety.json"), "utf8")));
  expect(kept).toMatch(new RegExp(`"rules":\\{"at":"20[^"]+Z","version":${RULES_VERSION}\\}`));
  // Once more changes nothing of when it was.
  await say({ agree: RULES_VERSION });
  expect(JSON.stringify(JSON.parse(readFileSync(join(cfg, "safety.json"), "utf8")))).toBe(kept);
});

it("who agreed to older rules is asked again, and told why", async () => {
  comes("Kim");
  (gate.safety as unknown as { write(w: object, f: (p: { rules?: object }) => void): void }).write(store.named("Kim"), (p) => void (p.rules = { at: "2026-12-30T00:00:00.000Z", version: RULES_VERSION - 1 }));
  expect((await ask("/", { as: "Kim", headers: HTML })).body).toContain("A few rules have changed");
  expect(await socket("/rpc", { cookie: cookie["Kim"]!, origin })).toBe(403);
  await say({ agree: RULES_VERSION }, {}, "Kim");
  expect((await ask("/", { as: "Kim", headers: HTML })).body).toBe("THE APP");
});

it("signing out instead ends that browser, and nothing was agreed to", async () => {
  expect((await say({ signOut: true }, {}, "Lan")).status).toBe(200);
  expect((await ask("/", { as: "Lan", headers: HTML })).status).toBe(401);
  expect(gate.safety.accepted(store.named("Lan"))).toBe(false);
});

it("nobody is asked with QIXI_RULES=later, without sign-in, or in a knowledge base's process behind the front", () => {
  const { device } = store.byToken(store.redeem(store.invite({ person: "Joe", level: "editor", by: "test" }).code, "")!.token)!, a = { via: "device" as const, device };
  expect(gate.mustAgree(a)).toEqual({ person: "Joe", again: false });
  for (const via of ["open", "program", "key"] as const) expect(gate.mustAgree({ via, device })).toBeUndefined();
  vi.stubEnv("QIXI_RULES", "later");
  const later = new Gate({ signIn: true, store });
  vi.stubEnv("QIXI_RULES", "");
  const off = new Gate({ store });
  expect([later.mustAgree(a), off.mustAgree(a), GateBehindFront.prototype.mustAgree.call(gate as never)]).toEqual([undefined, undefined, undefined]);
  vi.unstubAllEnvs();
  for (const g of [later, off]) g.close();
});
