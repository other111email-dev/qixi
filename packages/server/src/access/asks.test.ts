/** Asking to join (Q0110), against made-up services: the whole way through the gate, and the list by itself. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccessMethods, Actor } from "@zhinu/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { serveApp } from "../http.ts";
import { ANYONE_HOURS, ANYONE_MOST, ASK_DAYS, ASK_KEPT_MS, couldPassFor, looksLike, MAX_ASKS } from "./asks.ts";
import { BEFORE_SIGN_IN } from "./before-sign-in.ts";
import type { Gate } from "./gate.ts";
import { accessHandlers } from "./handlers.ts";
import { afterServicePage, signInPage } from "./page.ts";
import { serverMode } from "./server-mode.ts";
import { FLOW_MS, ServiceSettings, WAIT_MS } from "./services.ts";
import { GITHUB_APP, GOOGLE_APP, type StandIn, standInServices } from "./stand-in-services.ts";
import { AccessStore } from "./store.ts";

const NAME = "qixi.example.com", ORIGIN = `https://${NAME}`, DAY = 86400_000;
const cfg = mkdtempSync(join(tmpdir(), "zhinu-cfg-")), kb = mkdtempSync(join(tmpdir(), "zhinu-ws-")), dist = mkdtempSync(join(tmpdir(), "zhinu-dist-"));
process.env.ZHINU_CONFIG_DIR = cfg;
process.env.ZHINU_KB = kb;
mkdirSync(join(dist, "assets"));
writeFileSync(join(dist, "index.html"), "<title>the app</title>");
const FILE = join(cfg, "asks.json");

let ahead = 0, caller = 0, n = 9000;
const store = new AccessStore(cfg, () => Date.now() + ahead), said: string[] = [];
let http: Server, port = 0, there: StandIn, gate: Gate;

beforeAll(async () => {
  for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((...a) => void said.push(a.join(" ")));
  there = await standInServices();
  const { Gate } = await import("./gate.ts");
  const server = serverMode({ QIXI_RULES: "later", QIXI_SERVER: "1", QIXI_PUBLIC_URL: ORIGIN, ZHINU_KB: kb, ZHINU_CONFIG_DIR: cfg }, { uid: 1000 })!;
  gate = new Gate({ store, server, endpoints: there.endpoints });
  http = await serveApp(0, dist, { fixtures: kb }, { signIn: true, gate });
  port = (http.address() as AddressInfo).port;
  store.redeem(store.invite({ person: "Ben", level: "owner", by: "test" }).code, "");
  const s = new ServiceSettings(cfg);
  s.set("google", GOOGLE_APP);
  s.set("github", GITHUB_APP);
});
afterAll(() => {
  vi.restoreAllMocks();
  http.close();
  there.close();
});

interface Res { status: number; body: string; headers: Record<string, unknown> }
class Browser {
  readonly jar = new Map<string, string>();
  readonly from: string;
  constructor(from = `203.0.${113 + (++caller >> 8)}.${caller & 255}`) {
    this.from = from;
  }
  ask(path: string, o: { post?: unknown; headers?: Record<string, string>; fromElsewhere?: boolean } = {}): Promise<Res> {
    // A cookie that is SameSite=Strict isn't sent when another site leads here.
    const cookie = [...this.jar].filter(([k]) => !(o.fromElsewhere && !/service/.test(k))).map(([k, v]) => `${k}=${v}`).join("; ");
    const headers = { host: NAME, "x-forwarded-for": this.from, "x-forwarded-proto": "https", "user-agent": "Firefox Linux", accept: "text/html", ...(cookie ? { cookie } : {}), ...(o.post === undefined ? {} : { origin: ORIGIN, "content-type": "application/json" }), ...o.headers };
    return new Promise((ok, no) => {
      const r = request({ host: "127.0.0.1", port, path, method: o.post === undefined ? "GET" : "POST", headers }, (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => {
          for (const c of [res.headers["set-cookie"] ?? []].flat()) {
            const [, k, v] = /^([^=]+)=([^;]*)/.exec(c)!;
            if (/Max-Age=0/.test(c)) this.jar.delete(k!);
            else this.jar.set(k!, v!);
          }
          ok({ status: res.statusCode!, body, headers: res.headers });
        });
      });
      r.on("error", no);
      r.end(o.post === undefined ? undefined : JSON.stringify(o.post));
    });
  }
  /** Signs in with whoever is signed in at the service; the page the browser gets. */
  async with(service: "google" | "github" = "github", more: object = {}): Promise<Res> {
    const r = JSON.parse((await this.ask("/sign-in", { post: { service, ...more } })).body) as { to: string };
    const u = new URL(there.yes(r.to));
    return this.ask(u.pathname + u.search, { fromElsewhere: true });
  }
  /** What the page that waits asks now and then. */
  look = (headers: Record<string, string> = {}) => this.ask("/sign-in", { post: { waiting: true }, headers });
  enter = (headers: Record<string, string> = {}) => this.ask("/sign-in", { post: { enter: true }, headers });
  click = (headers: Record<string, string> = {}) => this.ask("/sign-in", { post: { ask: true }, headers });
  async who(): Promise<unknown> {
    const r = await this.ask("/api/whoami");
    return r.status === 200 ? (JSON.parse(r.body) as { name: string }).name : undefined;
  }
}
/** Somebody new at the service. */
const somebody = (login = `hub-${n + 1}`) => (there.is = { sub: String(++n), id: n, login, email: `${login}@example.com`, verified: true });
const account = (login: string, id = ++n) => ({ service: "github" as const, sub: String(id), name: login });
/** In, by its handle. */
const waits = (login: string) => store.asksWaiting().find((a) => a.name === login);

beforeEach(() => {
  ahead = 0;
  there.reset();
  said.length = 0;
  store.stopAnyone();
  store.setAsking(false);
  store.setAsking(true);
});

describe("off", () => {
  it("everything is as before: the pages, the answer, and no file", async () => {
    const d = mkdtempSync(join(tmpdir(), "zhinu-cfg-")), s = new AccessStore(d);
    s.redeem(s.invite({ person: "Mei", level: "viewer", by: "t" }).code, "", account("mei"));
    s.removePerson("Mei");
    expect([s.asking(), s.asksWaiting(), existsSync(join(d, "asks.json"))]).toEqual([false, [], false]);
    store.setAsking(false);
    const strip = (x: string) => x.replace(/nonce="[^"]*"/g, "");
    expect(strip((await new Browser().ask("/sign-in")).body)).toBe(strip(signInPage({ nonce: "", form: true, services: ["google", "github"], rulesLater: true })));
    somebody();
    const b = new Browser(), r = await b.with();
    expect([r.status, [...b.jar]]).toEqual([403, []]);
    expect(r.body).toContain("Only for people who were invited");
    expect(r.body).toMatch(/signed in with GitHub as hub-\d+, but you haven&#39;t been let into this Qixi yet\. Were you invited\?/);
    expect(r.body).not.toMatch(/Ask to join/);
    expect((await b.click()).status).toBe(400);
  });
  it("a click that comes after it was turned off writes nothing; turning it off ends what waits, not a no", async () => {
    somebody("late");
    const b = new Browser();
    await b.with();
    store.ask(account("other"));
    store.ask(account("refused", 77));
    store.refuseAsk(waits("refused")!.id, "Ben");
    store.setAsking(false);
    expect((await b.click()).status).toBe(409);
    store.setAsking(true);
    expect(store.asksWaiting()).toEqual([]);
    expect(store.asked(account("x", 77))).toBe("refused");
  });
});

describe.each(["google", "github"] as const)("with %s", (service) => {
  it("ask, wait, let in, signed in without a link; until then nothing of the server", async () => {
    const is = somebody(`lin-${service}`), b = new Browser(), page = await b.with(service);
    expect(page.status).toBe(403);
    expect(page.body).toContain(">Ask to join</button>");
    expect(page.body).toContain("<h1>Ask to join this Qixi</h1>");
    // Who they are signed in as, what to do now, and what if they have a link.
    expect(page.body).toContain(`with ${service === "google" ? `Google as ${is.email}` : `GitHub as ${is.login}`}, but you haven&#39;t been let into this Qixi yet. Ask to join, and the server admin decides`);
    expect(page.body).toContain(`Then open your invitation link and choose ${service === "google" ? "Google" : "GitHub"} there.`);
    // Coming back asks nothing yet: only the click does.
    expect(store.asksWaiting()).toEqual([]);
    const r = await b.click();
    expect([r.status, JSON.parse(r.body)]).toEqual([200, { ok: true, title: "Waiting for the server admin", text: expect.stringContaining("asks to join"), waits: service }]);
    const again = await b.with(service);
    expect([again.status, again.body]).toEqual([403, expect.stringContaining("Waiting for the server admin")]);
    expect(again.body).not.toContain(">Ask to join<");
    expect(store.asksWaiting()).toHaveLength(1);
    // No session, no names, no pages.
    for (const p of [page, r, again]) expect(p.body).not.toContain("Ben");
    expect([await b.who(), (await b.ask("/api/cells")).status, (await b.ask("/")).body.includes("<title>the app</title>")]).toEqual([undefined, 403, false]);
    expect([...b.jar.keys()].filter((k) => /device/.test(k))).toEqual([]);

    const a = store.asksWaiting()[0]!;
    expect(a).toMatchObject({ service, suggest: `lin-${service}`, name: service === "google" ? is.email : is.login });
    expect(store.letIn({ id: a.id, person: `Lin ${service}`, level: "viewer", by: "Ben" })).toEqual({ name: `Lin ${service}`, level: "viewer" });
    expect(await b.who()).toBeUndefined(); // the same button first
    expect((await b.with(service)).status).toBe(200);
    expect(await b.who()).toBe(`Lin ${service}`);
    expect(store.asksWaiting()).toEqual([]);
  });

  it("a no: said plainly, with no way to ask again, under another handle either; an invitation still works", async () => {
    const is = somebody(), b = new Browser();
    await b.with(service);
    await b.click();
    const kept = new Map(b.jar);
    store.refuseAsk(store.asksWaiting()[0]!.id, "Ben");
    there.is = { ...is, login: "renamed", email: "renamed@example.com" };
    const r = await b.with(service);
    expect([r.status, r.body]).toEqual([403, expect.stringContaining("The server admin said no")]);
    expect(r.body).not.toMatch(/>Ask to join<|Ben/);
    for (const [k, v] of kept) b.jar.set(k, v);
    await b.click();
    expect(store.asksWaiting()).toEqual([]);
    expect((await b.with(service, { code: store.invite({ person: `Invited ${service}`, level: "editor", by: "Ben" }).code })).status).toBe(200);
    expect(await b.who()).toBe(`Invited ${service}`);
  });
});

describe("whose click it is", () => {
  it("only this page's own call, in the browser that came back, in time", async () => {
    somebody();
    const b = new Browser();
    await b.with();
    expect([...b.jar.keys()]).toEqual(["__Host-qixi_ask"]);
    // Another site's: its origin, a form's type, none at all.
    for (const h of [{ origin: "https://evil.example" }, { "content-type": "text/plain" }, { origin: "" }] as Record<string, string>[]) expect((await b.click(h)).status).toBe(403);
    expect((await new Browser().click()).status).toBe(400);
    // A sign-in's own cookie isn't one, nor the other way round, nor one somebody made.
    const c = new Browser();
    await c.ask("/sign-in", { post: { service: "github" } });
    c.jar.set("__Host-qixi_ask", c.jar.get("__Host-qixi_service")!);
    expect((await c.click()).status).toBe(400);
    c.jar.set("__Host-qixi_ask", `${b.jar.get("__Host-qixi_ask")!.slice(0, -4)}AAAA`);
    expect((await c.click()).status).toBe(400);
    c.jar.set("__Host-qixi_service", b.jar.get("__Host-qixi_ask")!);
    expect((await c.ask("/sign-in/github?code=1&state=undefined", { fromElsewhere: true })).status).toBe(400);
    ahead = FLOW_MS + 1;
    expect((await b.click()).status).toBe(400);
    ahead = 0;
    expect(store.asksWaiting()).toEqual([]);
    expect((await b.click()).status).toBe(200);
  });
  it("the cookie is this host's alone, and never sent from another site", async () => {
    somebody();
    expect(String((await new Browser().with()).headers["set-cookie"])).toMatch(/__Host-qixi_ask=[\w-]+; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=600/);
  });
  it("an address that Google doesn't call confirmed can't ask: an owner couldn't tell who it is", async () => {
    somebody("ben");
    there.is.verified = false;
    const b = new Browser(), r = await b.with("google");
    expect([r.body.includes(">Ask to join<"), r.body.includes("confirmed"), [...b.jar]]).toEqual([false, true, []]);
  });
  it("no secret, code or token in the file, which only Qixi's user reads; a handle is text", async () => {
    somebody(`<img src=x onerror=alert(1)>`);
    const b = new Browser(), r = await b.with();
    expect(r.body).not.toContain("<img");
    await b.click();
    expect(there.leaked(readFileSync(FILE, "utf8") + said.join("\n") + r.body)).toEqual([]);
    if (process.platform !== "win32") expect(statSync(FILE).mode & 0o777).toBe(0o600);
  });
});

describe("a page that is of no use any more", () => {
  /** The page's own script with a made-up browser's parts; the button pressed, answered with this. */
  const press = async (html: string, status: number, body: object) => {
    let to = "";
    const part = () => ({ textContent: "", disabled: false, onclick: undefined as (() => unknown) | undefined });
    const parts: Record<string, ReturnType<typeof part>> = {}, get = (k: string) => (parts[k] ??= part());
    const run = new Function("document", "location", "history", "sessionStorage", "fetch", "addEventListener", /<script nonce[^>]*>([\s\S]*)<\/script>/.exec(html)![1]!);
    const link = { remove: () => (gone = true) };
    let gone = false;
    run({ getElementById: get, querySelector: (k: string) => (k !== "main > a" ? get(k) : gone || !html.includes("<a href") ? null : link), addEventListener: () => undefined }, { origin: ORIGIN, replace: (x: string) => (to = x) }, { replaceState: () => undefined }, { getItem: () => null, removeItem: () => undefined }, async () => ({ status, json: async () => body }), () => undefined);
    await get("on").onclick!();
    const label = get("on").textContent, text = get("p").textContent;
    if (label) await get("on").onclick!();
    return { label, text, to, disabled: get("on").disabled };
  };
  it.each([["ask", false], ["come in", true]] as const)("%s: too old or the server started again, the button leads back to signing in; only too many tries can be tried again", async (_what, anyone) => {
    if (anyone) store.letAnyoneIn({ level: "viewer", most: 3, by: "Ben" });
    somebody();
    const b = new Browser(), html = (await b.with()).body;
    ahead = FLOW_MS + 1;
    const late = anyone ? await b.enter() : await b.click();
    expect(late.status).toBe(400);
    expect(await press(html, late.status, JSON.parse(late.body) as object)).toEqual({ label: "Back to Qixi", text: expect.stringContaining("Start again"), to: "/", disabled: false });
    expect(await press(html, 409, { ok: false, error: "Full" })).toMatchObject({ label: "Back to Qixi", text: "Full", to: "/" });
    expect(await press(html, 429, { ok: false, error: "Wait" })).toEqual({ label: "", text: "Wait", to: "", disabled: false });
  });
  it("adding an account in the app: tried again after too many tries, then the way back, and nothing to refuse any more", async () => {
    const html = afterServicePage({ nonce: "n", title: "Is this your account?", text: "Add x to Mei?", on: false, press: "add" });
    expect(html).toContain(">Don't add it</a>");
    expect(await press(html, 429, { ok: false, error: "Wait" })).toEqual({ label: "", text: "Wait", to: "", disabled: false });
    expect(await press(html, 200, { ok: true, title: "Google added", text: "Yes" })).toMatchObject({ label: "Back to Qixi", text: "Yes", to: "/" });
  });
});

describe("the page that waits (point 12)", () => {
  /** Somebody who asked, and whose request it is. */
  const asked = async (service: "google" | "github" = "github") => {
    const is = somebody(), b = new Browser();
    await b.with(service);
    const r = await b.click();
    return { b, is, r, id: store.askOf({ service, sub: service === "google" ? is.sub : String(is.id), name: is.login })! };
  };
  const at = (r: Res) => [r.status, (JSON.parse(r.body) as { at?: string }).at];
  const devices = () => readFileSync(join(cfg, "access.json"), "utf8");

  it.each(["google", "github"] as const)("%s: waiting, then yes, which makes no session: the ordinary sign-in does", async (service) => {
    const { b, r, id } = await asked(service);
    expect(String(r.headers["set-cookie"])).toMatch(/__Host-qixi_wait=[\w-]+; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=86400/);
    expect(JSON.parse((await b.look()).body)).toEqual({ ok: true, at: "waiting" });
    store.letIn({ id, person: `Waited ${service}`, level: "viewer", by: "Ben" });
    const before = devices(), yes = await b.look();
    expect(at(yes)).toEqual([200, "yes"]);
    expect(yes.body).not.toMatch(/Waited|Ben|viewer/);
    expect([yes.headers["set-cookie"], devices(), await b.who(), (await b.ask("/api/cells")).status]).toEqual([undefined, before, undefined, 403]);
    // Somebody with that cookie alone gets no further: the service has to say who it is.
    const thief = new Browser();
    thief.jar.set("__Host-qixi_wait", b.jar.get("__Host-qixi_wait")!);
    there.is = { ...there.is, sub: "1", id: 1, login: "thief", email: "thief@example.com" };
    expect((await thief.with(service)).status).toBe(403);
    expect(await thief.who()).toBeUndefined();
  });
  it("signed in: the cookie goes", async () => {
    const { b, id } = await asked();
    store.letIn({ id, person: "Goes", level: "viewer", by: "Ben" });
    expect((await b.with()).status).toBe(200);
    expect([await b.who(), b.jar.has("__Host-qixi_wait")]).toEqual(["Goes", false]);
  });
  it("a no is said plainly, and an end; both take the cookie away; coming back while it waits gives a new one", async () => {
    const { b, id } = await asked();
    store.refuseAsk(id, "Ben");
    const no = await b.look();
    expect(at(no)).toEqual([200, "no"]);
    expect(JSON.parse(no.body)).toMatchObject({ title: "The server admin said no", text: expect.stringContaining("can't ask again") });
    expect([no.body.includes("Ben"), b.jar.has("__Host-qixi_wait")]).toEqual([false, false]);

    const c = (await asked()).b;
    c.jar.delete("__Host-qixi_wait");
    const page = await c.with();
    expect(page.body).toContain("After their yes, sign in with GitHub here again");
    expect(at(await c.look())).toEqual([200, "waiting"]);
    store.setAsking(false);
    expect(at(await c.look())).toEqual([200, "ended"]);
    expect(c.jar.has("__Host-qixi_wait")).toBe(false);
  });
  it("only its own request: an earlier one that ended says nothing of a later one, and nobody's cookie is another kind's", async () => {
    const { b, is } = await asked(), old = b.jar.get("__Host-qixi_wait")!;
    store.setAsking(false);
    store.setAsking(true);
    const later = new Browser();
    await later.with();
    await later.click();
    expect(at(await later.look())).toEqual([200, "waiting"]);
    expect(at(await b.look())).toEqual([200, "ended"]);
    // Nobody who didn't ask learns whether an account did: no cookie, a made-up one, the one of the button or of a sign-in.
    const none = new Browser();
    expect(at(await none.look())).toEqual([200, "unknown"]);
    await none.with();
    for (const x of [none.jar.get("__Host-qixi_ask") ?? "x", `${old.slice(0, -4)}AAAA`, Buffer.from(JSON.stringify({ account: { service: "github", sub: String(is.id) } })).toString("base64url")]) {
      none.jar.set("__Host-qixi_wait", x);
      const r = await none.look();
      expect(at(r)).toEqual([200, "unknown"]);
      expect(r.body).not.toContain(is.login);
    }
    // Nor does it press the button.
    const d = new Browser();
    d.jar.set("__Host-qixi_ask", old);
    expect((await d.click()).status).toBe(400);
  });
  it("only from this page, and for a day", async () => {
    const { b } = await asked();
    expect((await b.look({ origin: "https://evil.example" })).status).toBe(403);
    ahead = WAIT_MS + 1;
    expect(at(await b.look())).toEqual([200, "unknown"]);
  });
  it("looking has a limit of its own: signing in still works after it, and the other way round", async () => {
    const { b, id } = await asked();
    let r = await b.look(), n = 0;
    for (; r.status === 200 && n < 2 * BEFORE_SIGN_IN.waiting.burst; n++) r = await b.look();
    expect([r.status, n >= BEFORE_SIGN_IN.waiting.burst - 1, Number(r.headers["retry-after"]) >= 1]).toEqual([429, true, true]);
    store.letIn({ id, person: "Patient", level: "viewer", by: "Ben" });
    expect((await b.with()).status).toBe(200);
    expect(await b.who()).toBe("Patient");
  });

  /** The page's script with a clock and a window of its own; `answers` in turn, the last one stays. */
  const run = (html: string, answers: (object | "none")[]) => {
    let now = 0, next: { at: number; do: () => unknown } | undefined;
    const part = () => ({ textContent: "", disabled: false, onclick: undefined as (() => unknown) | undefined });
    const parts: Record<string, ReturnType<typeof part>> = {}, get = (k: string) => (parts[k] ??= part());
    const on: Record<string, () => unknown> = {}, asked: object[] = [], went: string[] = [];
    const doc = { getElementById: get, querySelector: get, hidden: false, addEventListener: (k: string, f: () => unknown) => (on[k] = f) };
    new Function("document", "location", "history", "sessionStorage", "fetch", "setTimeout", "clearTimeout", "Date", "addEventListener", /<script nonce[^>]*>([\s\S]*)<\/script>/.exec(html)![1]!)(
      doc, { origin: ORIGIN, replace: (x: string) => went.push(x), assign: (x: string) => went.push(x) }, { replaceState: () => undefined }, { getItem: () => null, removeItem: () => undefined },
      async (_: string, o: { body: string }) => {
        const body = JSON.parse(o.body) as { waiting?: true };
        asked.push(body);
        const a = body.waiting ? (answers.length > 1 ? answers.shift()! : answers[0]!) : { ok: true, to: "https://service.example/" };
        if (a === "none") throw new Error("offline");
        return { status: 200, json: async () => a };
      },
      (f: () => unknown, ms: number) => ((next = { at: now + ms, do: f }), 1), () => (next = undefined), { now: () => now }, (k: string, f: () => unknown) => (on[k] = f));
    /** Time passes; every look that falls due is done. */
    const pass = async (ms: number) => {
      const end = now + ms;
      while (next && next.at <= end) {
        now = next.at;
        const f = next.do;
        next = undefined;
        await f();
        await new Promise((r) => setImmediate(r));
      }
      now = end;
    };
    const sight = async (is: boolean) => {
      doc.hidden = !is;
      await on["visibilitychange"]!();
      await new Promise((r) => setImmediate(r));
    };
    return { pass, sight, asked, went, get, press: () => get("on").onclick!() };
  };
  const waitsPage = () => afterServicePage({ nonce: "", title: "Waiting for the server admin", text: "t", on: false, waits: "google" });
  const WAITS = { ok: true, at: "waiting" };

  it("the page: goes on to the service at a yes, also after no answer from Qixi", async () => {
    const p = run(waitsPage(), [WAITS, "none", { ok: false, again: true }, { ok: true, at: "yes", title: "The server admin let you in", text: "x" }]);
    expect(p.get("next").textContent).toBe("This page goes on by itself when you're let in. You can also close it and sign in with Google later.");
    await p.pass(45_000);
    expect([p.asked.length, p.went]).toEqual([3, []]);
    await p.pass(15_000);
    expect([p.asked.at(-1), p.went, p.get("h1").textContent, p.get("on").textContent]).toEqual([{ service: "google" }, ["https://service.example/"], "The server admin let you in", "Sign in with Google"]);
    const n = p.asked.length;
    await p.pass(3600_000);
    // The service's page lay over this one and was closed (Q0310): the button isn't left dead, and nothing is asked by itself.
    expect(p.get("on").disabled).toBe(true);
    await p.sight(true);
    expect(p.get("on").disabled).toBe(false);
    expect(p.asked).toHaveLength(n);
  });
  it("the page: seldom, not while out of sight, and after an hour only with the button", async () => {
    const p = run(waitsPage(), [WAITS]);
    await p.pass(3600_000);
    expect(p.asked.length).toBeLessThanOrEqual(76);
    const n = p.asked.length;
    expect([n > 60, p.get("on").textContent, p.get("next").textContent.includes("stopped looking")]).toEqual([true, "Check again", true]);
    await p.pass(3600_000);
    expect(p.asked).toHaveLength(n);
    await p.press();
    expect([p.asked.length, p.get("on").textContent]).toEqual([n + 1, "Back to Qixi"]);
    await p.sight(false);
    await p.pass(600_000);
    expect(p.asked).toHaveLength(n + 1);
    await p.sight(true);
    expect(p.asked).toHaveLength(n + 2);
  });
  it("the page: after a no it stops, and leads back; without a script it says what to do by itself", async () => {
    const p = run(waitsPage(), [{ ok: true, at: "no", title: "The server admin said no", text: "why" }]);
    await p.pass(15_000);
    expect([p.get("h1").textContent, p.get("p").textContent, p.get("next").textContent, p.get("on").textContent]).toEqual(["The server admin said no", "why", "", "Back to Qixi"]);
    await p.pass(3600_000);
    expect(p.asked).toHaveLength(1);
    expect(waitsPage().replace(/<script nonce[\s\S]*<\/script>/, "")).toMatch(/After their yes, sign in with Google here again/);
    expect(waitsPage().replace(/<script nonce[\s\S]*<\/script>/, "")).not.toMatch(/by itself/);
  });
});

it("names that look alike: Greek, Cyrillic and Armenian letters, small capitals, and letters that show nothing", () => {
  for (const [a, b] of [["Μei", "Mei"], ["Νina", "Nina"], ["Ηarry", "Harry"], ["ɡreg", "greg"], ["Beո", "Ben"], ["Bеn", "Ben"], ["ʙᴇɴ", "Ben"], ["Be\u3164n", "Ben"], ["Be\u200bn", "Ben"]] as const) expect([a, looksLike(a, b), couldPassFor(a, [b])]).toEqual([a, true, true]);
  for (const [a, b] of [["Mei", "Lin"], ["Νίκος", "Мария"], ["李雷", "韩梅"]] as const) expect(looksLike(a, b), a).toBe(false);
  // Where no owner looks, only plain letters: no list of twins is complete.
  expect([couldPassFor("Ζωή", []), couldPassFor("zoe", [])]).toEqual([true, false]);
  for (const c of "\u3164\u115F\u1160\uFFA0") expect(() => store.invite({ person: `Be${c}n`, level: "viewer", by: "Ben" })).toThrow(/letters/);
});

describe("the owner's yes", () => {
  it("never somebody who is here, nor a name that could be taken for theirs", () => {
    store.ask(account("Ben"));
    const a = waits("Ben")!;
    expect(a).toMatchObject({ like: "Ben", suggest: "" });
    for (const person of ["Ben", " ben ", "BEN", "Ｂen"]) expect(() => store.letIn({ id: a.id, person, level: "viewer", by: "Ben" }), person).toThrow(/Ben is here already/);
    for (const person of ["Bеn", "B.e.n", "Bén", "ßen"]) expect(() => store.letIn({ id: a.id, person, level: "viewer", by: "Ben" }), person).toThrow(/could be taken for Ben/);
    expect(() => store.letIn({ id: a.id, person: "", level: "viewer", by: "Ben" })).toThrow(/name/);
    expect(store.list().people.filter((p) => looksLike(p.name, "Ben"))).toEqual([{ name: "Ben", level: "owner" }]);
    expect(waits("Ben")).toBeTruthy();
    expect(store.letIn({ id: a.id, person: "Another Ben", level: "editor", by: "Ben" }).name).toBe("Another Ben");
  });
  it("never as owner, whoever asks for it", () => {
    store.ask(account("grab"));
    for (const level of ["owner", "admin", undefined]) expect(() => store.letIn({ id: waits("grab")!.id, person: "Grab", level: level as never, by: "Ben" })).toThrow(/viewer or editor/);
    expect(store.list().people.some((p) => p.name === "Grab")).toBe(false);
  });
  it("an unused invitation of the same person: the name is taken until they use it, and using it ends the request", async () => {
    const is = somebody("noor"), code = store.invite({ person: "Noor", level: "editor", by: "Ben" }).code;
    store.ask({ service: "github", sub: String(is.id), name: "noor" });
    expect(waits("noor")!.like).toBe("Noor");
    expect(() => store.letIn({ id: waits("noor")!.id, person: "Noor", level: "viewer", by: "Ben" })).toThrow(/send them a link/);
    const b = new Browser();
    expect((await b.with("github", { code })).status).toBe(200);
    expect([await b.who(), waits("noor")]).toEqual(["Noor", undefined]);
  });
  it("two owners at once: the first answer counts, the second is told who was first; two programs too", () => {
    const other = new AccessStore(cfg, () => Date.now() + ahead);
    store.ask(account("one"));
    store.ask(account("two"));
    const [one, two] = [waits("one")!.id, waits("two")!.id];
    store.letIn({ id: one, person: "One", level: "viewer", by: "Ben" });
    expect(() => other.refuseAsk(one, "Olaf")).toThrow(/Ben let them in already/);
    expect(() => other.letIn({ id: one, person: "Uno", level: "editor", by: "Olaf" })).toThrow(/Ben let them in already/);
    other.refuseAsk(two, "Olaf");
    expect(() => store.letIn({ id: two, person: "Two", level: "viewer", by: "Ben" })).toThrow(/Olaf said no/);
    expect(() => store.refuseAsk("nothing", "Ben")).toThrow(/isn't there any more/);
    expect(store.list().people.map((p) => p.name)).toContain("One");
    expect(store.list().people.map((p) => p.name)).not.toContain("Two");
  });
  it("somebody removed, or whose account was ended, may ask once more, as somebody new, and the owner sees whose it was", async () => {
    const is = somebody("rue"), b = new Browser();
    expect((await b.with("github", { code: store.invite({ person: "Rue", level: "editor", by: "Ben" }).code })).status).toBe(200);
    const id = store.personId("Rue");
    store.removePerson("Rue");
    there.is = is;
    await b.with();
    await b.click();
    expect(waits("rue")).toMatchObject({ was: { person: "Rue" } });
    store.letIn({ id: waits("rue")!.id, person: "Rue", level: "viewer", by: "Ben" });
    expect(store.personId("Rue")).not.toBe(id);
    // Signed out everywhere (somebody got into the account): they stay on the list, so a yes can't give out their name.
    store.signOutPerson("Rue");
    store.ask({ service: "github", sub: String(is.id), name: "rue" });
    expect(waits("rue")).toMatchObject({ was: { person: "Rue" }, like: "Rue" });
    expect(() => store.letIn({ id: waits("rue")!.id, person: "Rue", level: "viewer", by: "Ben" })).toThrow(/is here already/);
    store.refuseAsk(waits("rue")!.id, "Ben");
    expect(store.ask({ service: "github", sub: String(is.id), name: "rue" })).toBe("refused");
  });
});

describe("the session's methods", () => {
  const handlers = accessHandlers({ gate: () => gate, standing: () => ({ level: "owner", person: "Ben" }), connected: () => new Set() });
  const call = <M extends keyof AccessMethods>(m: M, p: AccessMethods[M]["params"], actor: Actor = { kind: "human", id: "Ben" }) => (handlers[m] as (p: unknown, c: { actor: Actor }) => AccessMethods[M]["result"])(p, { actor });
  it("an owner sees who waits and answers; an agent never does", () => {
    const told: number[] = [];
    gate.onAsking = (x) => told.push(x);
    store.ask(account("ada"));
    const l = call("access.list", {});
    expect(l.asking).toMatchObject({ on: true, waiting: [{ name: "ada", service: "github" }] });
    expect(JSON.stringify(l)).not.toContain(`"sub"`);
    const agent: Actor = { kind: "agent", model: "some-model", onBehalfOf: "Ben" } as Actor, id = l.asking!.waiting[0]!.id;
    expect(call("access.me", {})).toMatchObject({ asking: 1 });
    for (const f of [() => call("access.letIn", { id, person: "Ada", level: "viewer" }, agent), () => call("access.refuse", { id }, agent), () => call("access.asking", { on: true }, agent), () => call("access.list", {}, agent)]) expect(f).toThrow(/for a person to decide/);
    expect(call("access.letIn", { id, person: "Ada", level: "viewer" })).toEqual({ name: "Ada", level: "viewer" });
    expect(told).toEqual([1, 0]);
    expect(call("access.me", {})).not.toHaveProperty("asking");
    call("access.asking", { on: false });
    expect(call("access.list", {}).asking).toEqual({ on: false, waiting: [] });
    gate.onAsking = () => undefined;
  });
});

describe("a flood", () => {
  it("of one address: a few at once, then one an hour, never enough to fill the list; others go on", async () => {
    const { burst, perSecond } = BEFORE_SIGN_IN.join, from = "198.51.100.7";
    expect(burst + perSecond * (ASK_KEPT_MS / 1000)).toBeLessThan(MAX_ASKS);
    const got: number[] = [];
    let last = new Browser(from);
    for (let i = 0; i < burst + 2; i++) {
      somebody();
      last = new Browser(from);
      await last.with();
      got.push((await last.click()).status);
    }
    expect(got).toEqual([...Array<number>(burst).fill(200), 429, 429]);
    // Who waits already, there: still told so, as is somebody elsewhere who asks.
    expect((await last.with()).body).toContain(">Ask to join<");
    somebody("elsewhere");
    const b = new Browser();
    await b.with();
    expect((await b.click()).status).toBe(200);
  });
  it("of many: the list has an end, nobody is pushed out within a day, and then one place comes free", () => {
    store.ask(account("real"));
    for (let i = 1; i < MAX_ASKS; i++) store.ask(account(`flood-${i}`));
    expect(() => store.ask(account("shut-out"))).toThrow(/list .* is full. A link .* always works/);
    expect([store.asksWaiting().length, !!waits("real")]).toEqual([MAX_ASKS, true]);
    ahead = ASK_KEPT_MS + 1000;
    expect(store.ask(account("next-day"))).toBe("waiting");
    expect([store.asksWaiting().length, waits("real"), !!waits("next-day")]).toEqual([MAX_ASKS, undefined, true]);
    // An invitation is never in the way of it, and off and on again empties it.
    expect(store.redeem(store.invite({ person: "Has a link", level: "viewer", by: "Ben" }).code, "", account("linked"))).toBeTruthy();
    store.setAsking(false);
    expect(store.asksWaiting()).toEqual([]);
  });
  it("what is kept of answers has an end too", () => {
    for (let i = 0; i < 3; i++) store.ask(account(`no-${i}`));
    const f = JSON.parse(readFileSync(FILE, "utf8")) as { refused: object[] };
    f.refused = Array.from({ length: 600 }, (_, i) => ({ id: `r${i}`, service: "github", sub: `old-${i}`, name: "x", at: new Date().toISOString(), by: "Ben" }));
    writeFileSync(FILE, JSON.stringify(f), { mode: 0o600 });
    store.refuseAsk(waits("no-0")!.id, "Ben");
    expect(store.asksRefused()).toHaveLength(500);
    expect(store.asked(account("x", n - 2))).toBe("refused");
  });
});

describe("time, restarts and other versions", () => {
  it("a request ends by itself, and can be made again; asking twice makes one", () => {
    const a = account("patient");
    expect([store.ask(a), store.ask(a), store.asksWaiting().length]).toEqual(["waiting", "waiting", 1]);
    const id = waits("patient")!.id;
    ahead = ASK_DAYS * DAY + 1000;
    expect([store.asksWaiting(), store.asked(a)]).toEqual([[], "may"]);
    expect(() => store.letIn({ id, person: "Patient", level: "viewer", by: "Ben" })).toThrow(/has ended/);
    expect(store.ask(a)).toBe("waiting");
  });
  it("it is all there after a restart; an older Qixi that writes its own files leaves it alone", () => {
    store.ask(account("stays"));
    const had = readFileSync(FILE, "utf8"), next = new AccessStore(cfg);
    expect(next.asksWaiting().map((x) => x.name)).toEqual(["stays"]);
    // What a yes writes is what an older one reads: the same people and accounts, nothing new in them.
    next.letIn({ id: waits("stays")!.id, person: "Stays", level: "viewer", by: "Ben" });
    const people = JSON.parse(readFileSync(join(cfg, "access.json"), "utf8")) as { schemaVersion: number; people: object[] };
    const accounts = JSON.parse(readFileSync(join(cfg, "accounts.json"), "utf8")) as { schemaVersion: number; accounts: object[] };
    expect([people.schemaVersion, Object.keys(people.people.at(-1)!).sort(), accounts.schemaVersion, Object.keys(accounts.accounts.at(-1)!).sort()]).toEqual([1, ["id", "level", "name"], 1, ["at", "devices", "id", "name", "person", "service", "sub"]]);
    // A backup from before the yes, put back only in part: somebody who is in isn't waiting.
    writeFileSync(FILE, had, { mode: 0o600 });
    expect(next.asksWaiting()).toEqual([]);
  });
  it("a file that can't be read stops asking and nothing else, and isn't written over", async () => {
    const had = readFileSync(FILE, "utf8");
    writeFileSync(FILE, `{"a-strangers-name`, { mode: 0o600 });
    somebody();
    const b = new Browser();
    expect((await b.with()).body).toContain("Only for people who were invited");
    expect((await b.with("github", { code: store.invite({ person: "By link", level: "editor", by: "Ben" }).code })).status).toBe(200);
    expect(await b.who()).toBe("By link");
    expect(store.removePerson("By link")).toBe(true);
    expect(gate.asking()).toEqual({ on: false, waiting: [] });
    expect(() => store.setAsking(true)).toThrow(/can't be read/);
    expect(readFileSync(FILE, "utf8")).toBe(`{"a-strangers-name`);
    expect(said.join("\n")).not.toContain("strangers-name");
    writeFileSync(FILE, had, { mode: 0o600 });
  });
});

describe("anyone comes in, on a throwaway server", () => {
  const on = (most = 5, level: "viewer" | "editor" = "editor") => store.letAnyoneIn({ level, most, by: "Ben" });
  /** Back from the service, and the one press. */
  const comes = async (b = new Browser(), service: "google" | "github" = "github") => {
    const page = await b.with(service), r = page.body.includes(">Come in</button>") ? await b.enter() : undefined;
    return { b, page, r, who: await b.who() };
  };

  it("never as owner, never without a number, and off until it is said", async () => {
    for (const level of ["owner", "", undefined]) expect(() => store.letAnyoneIn({ level: level as never, most: 5, by: "Ben" })).toThrow(/never as owner/);
    for (const most of [0, -1, 1.5, NaN, ANYONE_MOST + 1, undefined]) expect(() => store.letAnyoneIn({ level: "viewer", most: most as never, by: "Ben" })).toThrow(/at most/);
    expect(store.anyone()).toBeUndefined();
    somebody();
    const { b, page } = await comes();
    expect(page.body).not.toContain("Come in");
    expect((await b.enter()).status).toBe(409);
    expect(await b.who()).toBeUndefined();
  });

  it.each([["google", true], ["github", false]] as const)("%s, asking on: %s; told first, in with one press, and again without one", async (service, asking) => {
    store.setAsking(asking);
    on(5, "viewer");
    somebody(`walker-${service}`);
    const b = new Browser();
    expect((await b.ask("/sign-in")).body).toContain("for now anyone may come in");
    const page = await b.with(service);
    expect([page.status, await b.who()]).toEqual([200, undefined]);
    expect(page.body).toMatch(/Everybody here sees everything in it.*what you make too.*They will see you as walker-/);
    expect(page.body).not.toContain("Ben");
    expect((await b.enter({ origin: "https://evil.example" })).status).toBe(403);
    expect((await new Browser().enter()).status).toBe(400);
    expect(store.anyone()!.came).toBe(0);
    expect(JSON.parse((await b.enter()).body)).toMatchObject({ ok: true, in: true, person: `walker-${service}` });
    expect(await b.who()).toBe(`walker-${service}`);
    expect(store.list().people.find((p) => p.name === `walker-${service}`)!.level).toBe("viewer");
    const phone = new Browser();
    expect((await phone.with(service)).body).toContain("signed in as");
    expect([await phone.who(), store.anyone()!.came]).toEqual([`walker-${service}`, 1]);
  });

  it("the number holds when many press at the same moment; then the page is what it was: asking, or the refusal", async () => {
    on(2);
    const all: Browser[] = [];
    for (let i = 0; i < 6; i++) {
      somebody(`rush-${i}`);
      all.push(new Browser());
      expect((await all[i]!.with()).body).toContain(">Come in<");
    }
    const got = await Promise.all(all.map((b) => b.enter()));
    expect(got.map((r) => r.status).sort()).toEqual([200, 200, 409, 409, 409, 409]);
    expect((await Promise.all(all.map((b) => b.who()))).filter(Boolean)).toHaveLength(2);
    expect(store.anyone()).toBeUndefined();
    somebody("too-late");
    expect((await new Browser().with()).body).toContain(">Ask to join<");
    store.setAsking(false);
    expect((await new Browser().with()).body).toContain("Only for people who were invited");
  });

  it("the same account pressed twice at once is one person", async () => {
    on();
    somebody("twice");
    const [a, b] = [new Browser(), new Browser()];
    await a.with();
    await b.with();
    expect((await Promise.all([a.enter(), b.enter()])).map((r) => r.status).sort()).toEqual([200, 409]);
    expect(store.anyone()!.came).toBe(1);
  });

  it("the number and the end hold over a restart, two programs, and somebody being removed", async () => {
    on(2);
    const next = new AccessStore(cfg, () => Date.now() + ahead);
    expect(next.comeIn(account("re-1"), "")).toBeTruthy();
    expect(store.anyone()).toMatchObject({ came: 1, most: 2 });
    expect(store.removePerson("re-1")).toBe(true);
    expect(store.comeIn(account("start-2"), "")).toBeTruthy();
    expect(new AccessStore(cfg).comeIn(account("start-3"), "")).toBeUndefined();
    on(5);
    ahead = ANYONE_HOURS * 3600_000 + 1000;
    expect([store.anyone(), store.comeIn(account("next-day"), "")]).toEqual([undefined, undefined]);
    // Who is in stays.
    expect(store.list().people.map((p) => p.name)).toContain("start-2");
  });

  it("who was removed, signed out everywhere or refused doesn't walk in again, under another handle or on another day either", async () => {
    on();
    const is = somebody("pest"), first = await comes();
    expect(first.who).toBe("pest");
    store.removePerson("pest");
    expect(await first.b.who()).toBeUndefined();
    store.stopAnyone();
    on();
    there.is = { ...is, login: "nicer" };
    expect((await comes()).page.body).toContain(">Ask to join<");
    expect(store.comeIn({ service: "github", sub: String(is.id), name: "nicer" }, "")).toBeUndefined();
    const out = account("out");
    expect(store.comeIn(out, "")).toBeTruthy();
    store.signOutPerson("out");
    expect(store.comeIn(out, "")).toBeUndefined();
    const no = account("no");
    store.ask(no);
    store.refuseAsk(waits("no")!.id, "Ben");
    expect(store.comeIn(no, "")).toBeUndefined();
    // Removed between the page and the press.
    somebody("quick");
    const b = new Browser();
    await b.with();
    store.stopAnyone();
    expect((await b.enter()).status).toBe(409);
  });

  it("not before an owner has signed in: nobody comes in under the name the owner is about to take", () => {
    const s = new AccessStore(mkdtempSync(join(tmpdir(), "zhinu-cfg-"))), turnOn = () => s.letAnyoneIn({ level: "editor", most: 3, by: "t" });
    expect(turnOn).toThrow(/No owner is signed in/);
    s.redeem(s.invite({ person: "Mei", level: "editor", by: "t" }).code, "");
    const link = s.invite({ person: "Ben", level: "owner", by: "t" });
    expect(turnOn).toThrow(/No owner is signed in/);
    expect([s.anyone(), s.comeIn(account("Ben"), "")]).toEqual([undefined, undefined]);
    s.redeem(link.code, "");
    expect(turnOn().came).toBe(0);
    expect(s.comeIn(account("Ben"), "")!.person).toMatch(/^Guest/);
  });

  it("a browser that is signed in already stays who it is", async () => {
    on();
    const b = new Browser();
    somebody("firstone");
    await b.with();
    await b.enter();
    const me = (await b.who()) as string, people = store.list().people;
    somebody("secondone");
    await b.with();
    const jar = [...b.jar], came = store.anyone()!.came, r = await b.enter();
    expect([r.status, JSON.parse(r.body)]).toEqual([200, { ok: true, title: "You are here already", text: expect.stringContaining(`You are here already as ${me},`) }]);
    expect([[...b.jar], r.headers["set-cookie"], store.anyone()!.came, await b.who()]).toEqual([jar, undefined, came, me]);
    expect(store.list().people).toEqual(people);
    // Removed since: their browser is a stranger's again.
    store.removePerson(me);
    expect(JSON.parse((await b.enter()).body)).toMatchObject({ ok: true, in: true });
    expect(await b.who()).not.toBe(me);
  });

  it("somebody who waits comes in, and waits no more", async () => {
    const is = somebody("queue");
    store.ask({ service: "github", sub: String(is.id), name: is.login });
    on();
    expect((await comes()).who).toBe("queue");
    expect(waits("queue")).toBeUndefined();
  });

  it("names: nobody's here, nobody's who was, none of the house's, and all different", () => {
    on(20);
    const as = (name: string) => store.comeIn(account(name), "")!.person;
    store.invite({ person: "Removed Rita", level: "viewer", by: "Ben" });
    store.removePerson("Removed Rita");
    const got = ["ben", "BEN-official", "b3n", "removed-rita", "owner", "qixi-admin", "codex", "my-agent", "...", "x".repeat(80)].map(as);
    for (const g of got) expect(g).toMatch(/^Guest \d+$/);
    expect(new Set(got).size).toBe(got.length);
    expect(as("zoltan")).toBe("zoltan");
    expect(as("zoltan")).toMatch(/^Guest/);
    expect([couldPassFor("Lin", ["Ben"]), couldPassFor("ruben", ["Ben"])]).toEqual([false, true]);
  });

  it("an address Google doesn't call confirmed doesn't come in; one network alone doesn't take all the places", async () => {
    on(ANYONE_MOST);
    somebody("unsure");
    there.is.verified = false;
    expect((await comes(new Browser(), "google")).page.body).not.toContain("Come in");
    const got: number[] = [];
    for (let i = 0; i < BEFORE_SIGN_IN.join.burst + 1; i++) {
      somebody(`crowd${i}`);
      got.push((await comes(new Browser("198.51.100.99"))).r!.status);
    }
    expect([got.filter((x) => x === 200).length, got.at(-1)]).toEqual([BEFORE_SIGN_IN.join.burst, 429]);
  });

  it("an owner sees it and ends it with one press; an agent can't, and no method turns it on", () => {
    const h = accessHandlers({ gate: () => gate, standing: () => ({ level: "owner", person: "Ben" }), connected: () => new Set() });
    const c = { actor: { kind: "human", id: "Ben" } as Actor };
    on(7, "viewer");
    store.comeIn(account("seen"), "");
    expect(h["access.list"]({}, c).asking!.anyone).toMatchObject({ level: "viewer", came: 1, most: 7, until: expect.any(String) });
    expect(() => h["access.stopAnyone"]({}, { actor: { kind: "agent", model: "m", onBehalfOf: "Ben" } as Actor })).toThrow(/for a person/);
    h["access.stopAnyone"]({}, c);
    expect(h["access.list"]({}, c).asking).not.toHaveProperty("anyone");
    expect(Object.keys(h).filter((m) => /anyone/i.test(m))).toEqual(["access.stopAnyone"]);
  });
});
