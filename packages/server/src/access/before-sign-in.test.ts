/** What one address may ask before signing in (Q0104): a flood is refused, an office and the signed in are not. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { type IncomingMessage, request, type Server } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { serveApp } from "../http.ts";
import { addressOf, BEFORE_SIGN_IN, BeforeSignIn } from "./before-sign-in.ts";
import { signInPage } from "./page.ts";
import { serverMode } from "./server-mode.ts";
import { AccessStore } from "./store.ts";

const from = (remoteAddress: string, forwarded?: string) => ({ socket: { remoteAddress }, headers: forwarded === undefined ? {} : { "x-forwarded-for": forwarded } }) as unknown as IncomingMessage;

describe("whose request it is", () => {
  it("the proxy's own word, the last one, and only from this machine", () => {
    expect(addressOf(from("127.0.0.1", "203.0.113.9"))).toBe("203.0.113.9");
    // What the caller wrote before it says nothing.
    expect(addressOf(from("127.0.0.1", "198.51.100.1, 127.0.0.1, 203.0.113.9"))).toBe("203.0.113.9");
    // Straight from another machine: the header is that machine's own claim.
    expect(addressOf(from("203.0.113.9", "198.51.100.1"))).toBe("203.0.113.9");
    expect(addressOf(from("::ffff:203.0.113.9"))).toBe("203.0.113.9");
  });
  it("a household's IPv6 addresses are one", () => {
    const home = addressOf(from("::1", "2001:db8:1:2:aaaa::1"));
    expect(home).toBe("2001:db8:1:2::/64");
    expect(addressOf(from("::1", "2001:0DB8:1:2:ffff:1:2:3"))).toBe(home);
    expect(addressOf(from("::1", "2001:db8:1:3::1"))).not.toBe(home);
    expect(addressOf(from("::1", "2001:db8::1"))).toBe("2001:db8:0:0::/64");
  });
  it("a program here, or a proxy that doesn't say: nobody, so not everybody as one", () => {
    for (const said of [undefined, "", "unknown", "x, y"]) expect(addressOf(from("127.0.0.1", said)), said).toBeUndefined();
    const b = new BeforeSignIn();
    for (let i = 0; i < 2000; i++) expect(b.ask(from("127.0.0.1"), "signIn")).toBe(0);
  });
});

describe("the allowance", () => {
  it("comes back with time, one address doesn't use another's, and the log gets one line a minute", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let now = 0;
    const b = new BeforeSignIn(() => now), a = from("127.0.0.1", "203.0.113.9"), { burst, perSecond } = BEFORE_SIGN_IN.signIn;
    for (let i = 0; i < burst; i++) expect(b.ask(a, "signIn")).toBe(0);
    for (let i = 0; i < 50; i++) expect(b.ask(a, "signIn")).toBeGreaterThan(0);
    expect(b.ask(from("127.0.0.1", "203.0.113.10"), "signIn")).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    now += 1000 / perSecond;
    expect(b.ask(a, "signIn")).toBe(0);
    expect(b.ask(a, "signIn")).toBe(1);
    now += 3600_000;
    for (let i = 0; i < burst; i++) expect(b.ask(a, "signIn")).toBe(0);
    expect(b.ask(a, "signIn")).toBeGreaterThan(0);
    warn.mockRestore();
  });
  it("many addresses don't fill the memory, nor shut anybody out", () => {
    const b = new BeforeSignIn();
    for (let i = 0; i < 30_000; i++) b.ask(from("127.0.0.1", `10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`), "other");
    expect((b as unknown as { left: Map<string, unknown> }).left.size).toBe(20_000);
    expect(b.ask(from("127.0.0.1", "203.0.113.9"), "other")).toBe(0);
  });
});

it("the sign-in page keeps the link when it is told to wait, for the look and for the yes", async () => {
  const script = /<script nonce="n">([\s\S]*?)<\/script>/.exec(signInPage({ nonce: "n", form: true }))![1]!;
  const parts: Record<string, { textContent: string; hidden: boolean; disabled: boolean; onclick?: () => void; focus(): void }> = {};
  const document = { getElementById: (id: string) => (parts[id] ??= { textContent: "", hidden: id === "in", disabled: false, focus: () => undefined }) };
  const sent: { code: string; look?: boolean }[] = [];
  let wait = true, at = "";
  const fetch = async (_: string, o: { body: string }) => {
    const p = JSON.parse(o.body) as { code: string; look?: boolean };
    sent.push(p);
    return { json: async () => (wait ? { ok: false, again: true, error: "Wait a minute" } : { ok: true, person: "Mei", level: "editor", days: 90, idle: 30 }) };
  };
  const location = { hash: "#the-code", pathname: "/sign-in", search: "", origin: "https://q.example", replace: (x: string) => (at = x) };
  new Function("document", "location", "history", "fetch", "addEventListener", "matchMedia", "navigator", script)(document, location, { replaceState: () => undefined }, fetch, () => undefined, () => ({ matches: false }), { userAgent: "" });
  const settled = () => new Promise((r) => setTimeout(r, 5));
  await settled();
  expect(parts["say"]!.textContent).toBe("Wait a minute");
  expect(parts["in"]).toMatchObject({ hidden: false, textContent: "Try again" });
  wait = false;
  parts["in"]!.onclick!();
  await settled();
  expect(parts["in"]).toMatchObject({ hidden: false, textContent: "Sign in as Mei" });
  wait = true;
  parts["in"]!.onclick!();
  await settled();
  expect(parts["in"]).toMatchObject({ hidden: false, disabled: false });
  wait = false;
  parts["in"]!.onclick!();
  await settled();
  expect(at).toBe("/");
  expect(sent.map((x) => [x.code, !!x.look])).toEqual([["the-code", true], ["the-code", true], ["the-code", false], ["the-code", false]]);
});

describe("a server on the internet", () => {
  const NAME = "qixi.example.com", ORIGIN = `https://${NAME}`;
  const cfg = mkdtempSync(join(tmpdir(), "zhinu-cfg-")), kb = mkdtempSync(join(tmpdir(), "zhinu-ws-")), dist = mkdtempSync(join(tmpdir(), "zhinu-dist-"));
  process.env.ZHINU_CONFIG_DIR = cfg;
  process.env.ZHINU_KB = kb;
  mkdirSync(join(dist, "assets"));
  writeFileSync(join(dist, "index.html"), "<title>the app</title>");
  // The clock stands still: else the allowance fills up again meanwhile, and now and then one more gets through after a flood, as it should.
  const at = Date.now(), store = new AccessStore(cfg, () => at);
  let http: Server, port = 0;
  beforeAll(async () => {
    const { Gate } = await import("./gate.ts");
    const server = serverMode({ QIXI_RULES: "later", QIXI_SERVER: "1", QIXI_PUBLIC_URL: ORIGIN, ZHINU_KB: kb, ZHINU_CONFIG_DIR: cfg }, { uid: 1000 })!;
    http = await serveApp(0, dist, { fixtures: kb }, { signIn: true, gate: new Gate({ store, server }) });
    port = (http.address() as AddressInfo).port;
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterAll(() => {
    vi.restoreAllMocks();
    http.close();
  });
  const ask = (path: string, forwarded: string, more: Record<string, string> = {}, post?: unknown) =>
    new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((ok, no) => {
      const r = request({ host: "127.0.0.1", port, path, method: post === undefined ? "GET" : "POST", headers: { host: NAME, "x-forwarded-for": forwarded, "x-forwarded-proto": "https", ...more } }, (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => ok({ status: res.statusCode!, body, headers: res.headers }));
      });
      r.on("error", no);
      r.end(post === undefined ? undefined : JSON.stringify(post));
    });
  const call = (forwarded: string, body: unknown) => ask("/sign-in", forwarded, { origin: ORIGIN, "content-type": "application/json" }, body);
  const flood = async (n: number, one: (i: number) => Promise<{ status: number }>) => {
    const got: number[] = [];
    for (let i = 0; i < n; i += 50) got.push(...(await Promise.all(Array.from({ length: 50 }, (_, j) => one(i + j)))).map((r) => r.status));
    return got;
  };

  it("one address that asks without end is refused, whatever it writes into the header itself; another isn't", async () => {
    const got = await flood(BEFORE_SIGN_IN.other.burst + 150, (i) => ask(["/", "/sign-in", "/api/whoami", "/assets/x.js", "/mcp"][i % 5]!, `198.51.100.${i % 250}, 203.0.113.20`));
    expect(got.slice(0, 500).every((s) => s !== 429)).toBe(true);
    expect(got.filter((s) => s === 429).length).toBeGreaterThan(50);
    const refused = await ask("/", "203.0.113.20", { accept: "text/html" });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers["retry-after"])).toBeGreaterThan(0);
    expect(refused.body).toMatch(/Wait a minute/);
    expect((await ask("/sign-in", "203.0.113.21")).status).toBe(200);
    // The same under a name that isn't this server's.
    expect((await ask("/", "203.0.113.20", { host: "other.example" })).status).toBe(429);
  });

  it("while the page is refused to an office, somebody there can still sign in, and who is signed in works on", async () => {
    const office = "203.0.113.30";
    const mei = await call(office, { code: store.invite({ person: "Mei", level: "editor", by: "Ben" }).code });
    const cookie = String(mei.headers["set-cookie"]).split(";")[0]!;
    await flood(BEFORE_SIGN_IN.other.burst + 100, () => ask("/", office));
    expect((await ask("/", office)).status).toBe(429);
    expect((await ask("/", office, { cookie })).body).toContain("<title>the app</title>");
    const { code } = store.invite({ person: "Li", level: "viewer", by: "Ben" });
    expect(JSON.parse((await call(office, { code, look: true })).body)).toMatchObject({ ok: true, person: "Li" });
    expect((await call(office, { code })).status).toBe(200);
    // The calls of the sign-in page have an end of their own, and it says that the link isn't the reason.
    const got = await flood(BEFORE_SIGN_IN.signIn.burst + 50, () => call(office, { code: "x".repeat(43), look: true }));
    expect(got).toContain(429);
    const wrong = await call(office, { code, look: true }); // used above
    expect(JSON.parse(wrong.body)).toMatchObject({ ok: false, again: true, error: expect.stringMatching(/Wait a minute/) });
    expect(wrong.headers.connection).toBe("close");
    for (const bad of [{ code: 5 }, { code: "x".repeat(5000) }]) expect((await call(office, bad)).status).toBe(429);
    expect((await ask("/sign-in", office, { origin: "https://evil.example", "content-type": "application/json" }, { code })).status).toBe(429);
    // A neighbour's flood doesn't keep out somebody whose link works.
    const kim = store.invite({ person: "Kim", level: "viewer", by: "Ben" }).code;
    await Promise.all([flood(100, () => call(office, { code: "y".repeat(43) })), (async () => {
      for (let i = 0; i < 20; i++) expect((await call(office, { code: kim, look: true })).status).toBe(200);
      expect((await call(office, { code: kim })).status).toBe(200);
    })()]);
    expect((await ask("/api/whoami", office, { cookie })).status).toBe(200);
  });

  /** A body that says 9000 bytes and doesn't come to its end: `sent` of them. No answer: 0. */
  const unfinished = (path: "/sign-in" | "/connect", from: string, sent: number) => new Promise<number>((ok) => {
    const r = request({ host: "127.0.0.1", port, path, method: "POST", agent: false, headers: { host: NAME, "x-forwarded-for": from, "x-forwarded-proto": "https", ...(path === "/sign-in" ? { origin: ORIGIN, "content-type": "application/json" } : {}), "content-length": 9000 } }, (res) => {
      res.resume();
      // Nothing more of it is read: the server ends the connection.
      r.on("close", () => ok(res.statusCode!));
    });
    r.on("error", () => ok(0));
    r.write("x".repeat(sent));
  });
  const BOTH = [["/sign-in", BEFORE_SIGN_IN.signIn.burst], ["/connect", BEFORE_SIGN_IN.connect.burst]] as const;

  it("a body that is too long is answered and counts, though its connection ends with it", async () => {
    for (const [path, burst] of BOTH) {
      for (let i = 0; i < burst; i++) expect(await unfinished(path, "203.0.113.77", 5000), path).toBe(413);
      expect(await unfinished(path, "203.0.113.77", 5000), path).toBe(429);
    }
  });

  it("one that never comes counts too", async () => {
    await Promise.all(BOTH.map(async ([path, burst]) => {
      expect(new Set(await Promise.all(Array.from({ length: burst }, () => unfinished(path, "203.0.113.78", 100)))), path).toEqual(new Set([0]));
      expect(await unfinished(path, "203.0.113.78", 5000), path).toBe(429);
    }));
  }, 40_000);

  it("a WebSocket before signing in is answered and counted too; a refused body ends the connection", async () => {
    const open = (more: Record<string, string>) =>
      new Promise<{ status: number; headers: Record<string, unknown> }>((ok, no) => {
        const r = request({ host: "127.0.0.1", port, path: "/rpc", headers: { host: NAME, "x-forwarded-proto": "https", connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", ...more } }, (res) => (res.resume(), ok({ status: res.statusCode!, headers: res.headers })));
        r.on("upgrade", (res, s) => (s.destroy(), ok({ status: res.statusCode!, headers: res.headers })));
        r.on("error", no);
        r.end();
      });
    const home = "203.0.113.60", mei = await call(home, { code: store.invite({ person: "Mei", level: "editor", by: "Ben" }).code });
    const cookie = String(mei.headers["set-cookie"]).split(";")[0]!;
    expect((await open({ "x-forwarded-for": home })).status).toBe(401);
    const got = await flood(BEFORE_SIGN_IN.other.burst + 100, () => open({ "x-forwarded-for": home }));
    expect(got.filter((s) => s === 429).length).toBeGreaterThan(30);
    expect(Number((await open({ "x-forwarded-for": home })).headers["retry-after"])).toBeGreaterThan(0);
    expect((await ask("/", home)).status).toBe(429);
    expect((await open({ "x-forwarded-for": home, cookie, origin: ORIGIN })).status).toBe(101);
    expect((await open({ "x-forwarded-for": home, cookie, origin: "https://evil.example" })).status).toBe(403);
    for (const [path, more] of [["/api/file", {}], ["/x", {}], ["/x", { host: "other.example" }], ["/sign-in", {}]] as const) {
      const r = await ask(path, "203.0.113.61", { ...more }, { a: 1 });
      expect([r.status >= 400, r.headers.connection], path).toEqual([true, "close"]);
    }
  });

  it("an office of forty signs in at once, each with a page, a look and a yes", async () => {
    const office = "203.0.113.40";
    const one = async (i: number) => {
      const { code } = store.invite({ person: `Person ${i}`, level: "viewer", by: "Ben" });
      return [(await ask("/sign-in", office)).status, (await call(office, { code, look: true })).status, (await call(office, { code })).status];
    };
    for (const r of await Promise.all(Array.from({ length: 40 }, (_, i) => one(i)))) expect(r).toEqual([200, 200, 200]);
  });

  it("a caller that holds back the rest of its few bytes doesn't keep the connection", { timeout: 20_000 }, async () => {
    const t = Date.now();
    await new Promise<void>((ok) => {
      const s = connect(port, "127.0.0.1", () => s.write(`POST /sign-in HTTP/1.1\r\nHost: ${NAME}\r\nOrigin: ${ORIGIN}\r\nX-Forwarded-For: 203.0.113.50\r\nX-Forwarded-Proto: https\r\nContent-Type: application/json\r\nContent-Length: 90\r\n\r\n{`));
      s.on("error", () => undefined);
      s.on("close", () => ok());
    });
    expect(Date.now() - t).toBeLessThan(15_000);
  });
});
