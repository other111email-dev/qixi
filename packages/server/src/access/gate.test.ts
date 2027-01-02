/** The gate in front of a server (Q0058): who a request is from, what someone not signed in gets, and the sign-in itself. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { type IncomingHttpHeaders, request, type Server } from "node:http";
import { type AddressInfo, connect as tcp } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { serveApp } from "../http.ts";
import { signInPage } from "./page.ts";
import { AccessStore } from "./store.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
const cfg = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CONFIG_DIR = cfg;
const REPO = join(import.meta.dirname, "../../../..");
const dist = mkdtempSync(join(tmpdir(), "zhinu-dist-"));
mkdirSync(join(dist, "assets"));
writeFileSync(join(dist, "index.html"), "<title>the app</title>");
writeFileSync(join(dist, "assets", "app.js"), "the bundle");

interface Res { status: number; headers: IncomingHttpHeaders; body: string }
function client(port: () => number) {
  const ask = (path: string, headers: Record<string, string> = {}, post?: unknown) =>
    new Promise<Res>((resolve, reject) => {
      const r = request({ host: "127.0.0.1", port: port(), path, method: post === undefined ? "GET" : "POST", headers }, (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      });
      r.on("error", reject);
      r.end(post === undefined ? undefined : JSON.stringify(post));
    });
  const own = () => `http://127.0.0.1:${port()}`;
  const signIn = (code: string, headers: Record<string, string> = {}) => ask("/sign-in", { "content-type": "application/json", origin: own(), ...headers }, { code });
  const ws = (headers: Record<string, string> = {}, host = "127.0.0.1") =>
    new Promise<boolean>((resolve) => {
      const s = new WS(`ws://${host}:${port()}/rpc`, { headers });
      s.on("open", () => (s.close(), resolve(true)));
      s.on("error", () => resolve(false));
    });
  return { ask, own, signIn, ws };
}
const cookieOf = (r: Res) => String(r.headers["set-cookie"]).split(";")[0]!;
const roots = { fixtures: join(REPO, "fixtures/kicad") };

it("after signing in, the page only goes to an address of its own (batch 43 rs: a tab in `go` led to another site)", () => {
  const go = /const wanted = [\s\S]*?\nconst go = .*/.exec(signInPage({ nonce: "n", form: true }))![0];
  const to = (address: string) => {
    let at = "";
    const location = { search: `?go=${address}`, pathname: "/sign-in", origin: "https://q.example", replace: (x: string) => (at = x) };
    new Function("location", "URLSearchParams", "URL", `${go}; go();`)(location, URLSearchParams, URL);
    return new URL(at, location.origin).href;
  };
  for (const bad of ["/%09/evil.example", "/%0a/evil.example", "//evil.example", "/%5Cevil.example", "https://evil.example/", "javascript:alert(1)", "/%09%5Cevil.example", "/.//evil.example", "/x/..//evil.example"]) expect(to(bad), bad).toBe("https://q.example/");
  expect(to("/niulang/%3Fa=1")).toBe("https://q.example/niulang/?a=1");
});

it("an invitation to one knowledge base pasted on the sign-in page leads there, and only within this Qixi", () => {
  const js = signInPage({ nonce: "n", form: true }), take = /const take = [\s\S]*?\n};/.exec(js)?.[0] ?? "const take = () => {};", wanted = /const wanted = .*/.exec(js)![0];
  const after = (link: string) => {
    const location = { search: "", pathname: "/sign-in", origin: "https://q.example" };
    const history = { replaceState: (_: unknown, __: string, to: string) => Object.assign(location, { search: new URL(to, location.origin).search, pathname: new URL(to, location.origin).pathname }) };
    return new Function("location", "history", "URLSearchParams", "URL", "link", `${take}; ${wanted}; take(link); return wanted();`)(location, history, URLSearchParams, URL, link) as string;
  };
  expect(js).toContain('take($("link").value)');
  expect(after(" https://q.example/sign-in?go=%2Fk%2Fab-1%2F#code ")).toBe("/k/ab-1/");
  for (const plain of ["https://other.example/sign-in?go=%2Fk%2Fab-1%2F#code", "https://q.example/sign-in#code", "code", ""]) expect(after(plain), plain).toBe("/");
});

describe("sign-in on", () => {
  let http: Server, port = 0;
  const store = new AccessStore(cfg);
  const c = client(() => port);
  beforeAll(async () => {
    http = await serveApp(0, dist, roots, { signIn: true });
    port = (http.address() as AddressInfo).port;
  });
  afterAll(() => void http.close());

  it("someone not signed in gets the sign-in page and nothing else, on this computer too", async () => {
    const page = await c.ask("/", { accept: "text/html" });
    expect(page.status).toBe(401);
    expect(page.body).not.toContain("<title>the app</title>");
    // The one script it loads is the night's (Q0599), which everybody gets; nothing of the app.
    expect([...page.body.matchAll(/<script[^>]+src="([^"]*)"/g)].map((m) => m[1])).toEqual(["/night/sky.js"]);
    expect(page.body).not.toMatch(/\/assets\/|\/src\//);
    expect(page.headers["content-security-policy"]).toMatch(/default-src 'none'/);
    for (const path of ["/index.html", "/assets/app.js", "/src/main.tsx", "/@fs/etc/passwd", "/@vite/client", "/kb-file/_kb/kb.json", "/rpc", "/%2e%2e/x", "/sign-in/../assets/app.js", "/nothing"]) {
      const r = await c.ask(path);
      expect(r.status, path).toBe(401);
      expect(r.body, path).not.toMatch(/the app|the bundle/);
    }
    for (const path of ["/api/whoami", "/api/designs", "/api/file?id=x", "/api/about"]) expect((await c.ask(path)).status, path).toBe(403);
    expect(await c.ws()).toBe(false);
    expect(await c.ws({ origin: c.own() })).toBe(false);
  });

  it("an address that isn't one is answered, not thrown on", async () => {
    const status = await new Promise<string>((resolve) => {
      const s = tcp(port, "127.0.0.1", () => s.write("GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"));
      let got = "";
      s.on("data", (d) => (got += d));
      s.on("close", () => resolve(got.split("\r\n")[0]!));
    });
    expect(status).toMatch(/ 40[01] /);
  });

  it("a link signs a browser in; the cookie opens the page, its files and the session", async () => {
    const { code } = store.invite({ person: "Mei", level: "editor", by: "Ben" });
    const look = await c.ask("/sign-in", { "content-type": "application/json", origin: c.own() }, { code, look: true });
    expect(JSON.parse(look.body)).toMatchObject({ ok: true, person: "Mei", level: "editor" });
    expect(look.headers["set-cookie"]).toBeUndefined();
    const r = await c.signIn(code);
    expect(r.status).toBe(200);
    expect(String(r.headers["set-cookie"])).toMatch(/HttpOnly; SameSite=Strict; Max-Age=\d+/);
    const cookie = cookieOf(r);
    expect((await c.ask("/", { cookie })).body).toContain("<title>the app</title>");
    const js = await c.ask("/assets/app.js", { cookie });
    expect([js.body, js.headers["x-content-type-options"]]).toEqual(["the bundle", "nosniff"]);
    expect(JSON.parse((await c.ask("/api/whoami", { cookie })).body)).toMatchObject({ name: "Mei", level: "editor" });
    // The old file API is the owner's.
    expect((await c.ask("/api/designs", { cookie })).status).toBe(403);
    expect(await c.ws({ cookie, origin: c.own() })).toBe(true);
    // A page of another site, or none: the cookie alone isn't enough for a connection.
    expect(await c.ws({ cookie, origin: "http://evil.example" })).toBe(false);
    expect(await c.ws({ cookie, origin: `http://localhost:${port}` })).toBe(false);
    // Used up.
    expect((await c.signIn(code)).status).toBe(404);
    // Signed out: nothing at once.
    store.removeDevice(store.list().devices.find((d) => d.person === "Mei")!.id);
    expect((await c.ask("/", { cookie })).status).toBe(401);
    expect(await c.ws({ cookie, origin: c.own() })).toBe(false);
  });

  it("only the sign-in page itself can use a link, with a small JSON body", async () => {
    const { code } = store.invite({ person: "Li", level: "viewer", by: "Ben" });
    expect((await c.signIn(code, { origin: "https://evil.example" })).status).toBe(403);
    expect((await c.ask("/sign-in", { "content-type": "application/json" }, { code })).status).toBe(403);
    expect((await c.signIn(code, { "content-type": "text/plain" })).status).toBe(403);
    expect((await c.signIn("x".repeat(5000))).status).toBe(413);
    for (const bad of [5, null, "", {}]) expect((await c.signIn(bad as never)).status).toBeGreaterThanOrEqual(400);
    expect((await c.signIn("x".repeat(43))).status).toBe(404);
    expect((await c.signIn(code)).status).toBe(200);
  });

  it("behind a proxy: https cookies are Secure and bound to the host; a stranger is never this computer", async () => {
    const via = { host: "qixi.example.com", origin: "https://qixi.example.com", "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" };
    expect((await c.ask("/assets/app.js", via)).status).toBe(401);
    const r = await c.signIn(store.invite({ person: "Zoë", level: "viewer", by: "Ben" }).code, via);
    expect(r.status).toBe(200);
    expect(String(r.headers["set-cookie"])).toMatch(/^__Host-qixi_device=.*; Path=\/; Secure; HttpOnly; SameSite=Strict/);
    expect((await c.ask("/", { ...via, cookie: cookieOf(r) })).body).toContain("<title>the app</title>");
  });

  it("a program's token: only this server's, from this computer, never through a proxy or from a page", async () => {
    const { Gate } = await import("./gate.ts");
    const gate = new Gate({ signIn: true, store });
    const probe = await serveApp(0, dist, roots, { signIn: true, gate });
    const p = client(() => (probe.address() as AddressInfo).port);
    const authorization = `Bearer ${gate.programToken}`;
    expect(await p.ws({ authorization })).toBe(true);
    expect(await p.ws({ authorization: `Bearer ${"a".repeat(43)}` })).toBe(false);
    expect(await p.ws({ authorization, origin: p.own() })).toBe(false);
    for (const h of [{ "x-forwarded-for": "203.0.113.9" }, { forwarded: "for=203.0.113.9" }, { via: "1.1 caddy" }, { "x-real-ip": "203.0.113.9" }] as Record<string, string>[]) expect(await p.ws({ authorization, ...h }), JSON.stringify(h)).toBe(false);
    expect(await c.ws({ authorization })).toBe(false); // another server's
    probe.close();
  });

  it("a broken access file lets nobody in", async () => {
    const d = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
    writeFileSync(join(d, "access.json"), "{");
    const { Gate } = await import("./gate.ts");
    const s = await serveApp(0, dist, roots, { signIn: true, gate: new Gate({ signIn: true, store: new AccessStore(d) }) });
    const p = (s.address() as AddressInfo).port, b = client(() => p);
    expect((await b.ask("/assets/app.js", { cookie: `qixi_device_${p}=${"a".repeat(43)}` })).status).toBe(401);
    expect((await b.signIn("a".repeat(43))).status).toBe(500);
    s.close();
  });
});

describe("sign-in off (a source checkout, as before)", () => {
  let http: Server, port = 0;
  const c = client(() => port);
  beforeAll(async () => {
    http = await serveApp(0, dist, roots);
    port = (http.address() as AddressInfo).port;
  });
  afterAll(() => void http.close());

  it("this computer connects without signing in, from the page's own origin or a program", async () => {
    expect((await c.ask("/")).body).toContain("<title>the app</title>");
    expect(await c.ws()).toBe(true);
    expect(await c.ws({ origin: `http://localhost:${port}` })).toBe(true);
    expect(await c.ws({ origin: "https://evil.example" })).toBe(false);
    expect((await c.ask("/", { host: "evil.example" })).status).toBe(403);
    expect((await c.ask("/api/whoami", { host: "evil.example" })).status).toBe(403);
  });

  it("a request through a proxy on this computer is not this computer's", async () => {
    for (const h of [{ "x-forwarded-for": "203.0.113.9" }, { "x-forwarded-for": "127.0.0.1" }, { "x-forwarded-host": "q.example" }, { "x-forwarded-proto": "https" }, { forwarded: "for=1.2.3.4" }, { via: "1.1 x" }, { "x-real-ip": "1.2.3.4" }, { "cf-connecting-ip": "1.2.3.4" }] as Record<string, string>[]) {
      expect((await c.ask("/assets/app.js", h)).status, JSON.stringify(h)).toBe(401);
      expect((await c.ask("/api/designs", h)).status, JSON.stringify(h)).toBe(403);
      expect(await c.ws(h), JSON.stringify(h)).toBe(false);
      // Nor does a link help: with sign-in off, devices come in by the encrypted Wi-Fi address only.
      expect((await c.signIn(new AccessStore(cfg).invite({ person: "Vera", level: "viewer", by: "Ben" }).code, h)).status, JSON.stringify(h)).toBe(403);
    }
  });
});
