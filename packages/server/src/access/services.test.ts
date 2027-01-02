/** Signing in with Google or GitHub (Q0106), against made-up ones on this computer that also answer wrongly. */
import { createHmac, generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccessLevel, SignInService } from "@zhinu/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { serveApp } from "../http.ts";
import { BEFORE_SIGN_IN } from "./before-sign-in.ts";
import { appLeavesPage, signInPage } from "./page.ts";
import { serverMode } from "./server-mode.ts";
import { APP_BACK_MS, FLOW_MS, ServiceSettings, SignInWith } from "./services.ts";
import { GITHUB_APP, GOOGLE_APP, jwt, type StandIn, standInServices } from "./stand-in-services.ts";
import { AccessStore, IDLE_DAYS, MAX_ACCOUNT_DEVICES } from "./store.ts";

const NAME = "qixi.example.com", ORIGIN = `https://${NAME}`;
const cfg = mkdtempSync(join(tmpdir(), "zhinu-cfg-")), kb = mkdtempSync(join(tmpdir(), "zhinu-ws-")), dist = mkdtempSync(join(tmpdir(), "zhinu-dist-"));
process.env.ZHINU_CONFIG_DIR = cfg;
process.env.ZHINU_KB = kb;
mkdirSync(join(dist, "assets"));
writeFileSync(join(dist, "index.html"), "<title>the app</title>");

let ahead = 0;
const store = new AccessStore(cfg, () => Date.now() + ahead), settings = new ServiceSettings(cfg);
const said: string[] = [];
let http: Server, port = 0, there: StandIn, caller = 0;

beforeAll(async () => {
  for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((...a) => void said.push(a.join(" ")));
  there = await standInServices();
  const { Gate } = await import("./gate.ts");
  const server = serverMode({ QIXI_RULES: "later", QIXI_SERVER: "1", QIXI_PUBLIC_URL: ORIGIN, ZHINU_KB: kb, ZHINU_CONFIG_DIR: cfg }, { uid: 1000 })!;
  http = await serveApp(0, dist, { fixtures: kb }, { signIn: true, gate: new Gate({ store, server, endpoints: there.endpoints }) });
  port = (http.address() as AddressInfo).port;
  store.invite({ person: "Ben", level: "owner", by: "test" });
});
afterAll(() => {
  vi.restoreAllMocks();
  http.close();
  there.close();
});
beforeEach(() => {
  ahead = 0;
  there.reset();
  settings.set("google", GOOGLE_APP);
  settings.set("github", GITHUB_APP);
});

interface Res { status: number; body: string; headers: Record<string, unknown>; json(): Record<string, unknown> }
/** A browser: it keeps its cookies, and (as SameSite says) leaves the strict one out when another site sent it here. */
class Browser {
  readonly jar = new Map<string, string>();
  readonly from: string;
  constructor(from = `203.0.${113 + (++caller >> 8)}.${caller & 255}`) {
    this.from = from;
  }
  ask(path: string, o: { post?: unknown; headers?: Record<string, string>; fromElsewhere?: boolean } = {}): Promise<Res> {
    const cookie = [...this.jar].filter(([n]) => !(o.fromElsewhere && /device/.test(n))).map(([n, v]) => `${n}=${v}`).join("; ");
    const headers = { host: NAME, "x-forwarded-for": this.from, "x-forwarded-proto": "https", "user-agent": "Firefox Linux", accept: "text/html", ...(cookie ? { cookie } : {}), ...(o.post === undefined ? {} : { origin: ORIGIN, "content-type": "application/json" }), ...o.headers };
    return new Promise((ok, no) => {
      const r = request({ host: "127.0.0.1", port, path, method: o.post === undefined ? "GET" : "POST", headers }, (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => {
          for (const c of [res.headers["set-cookie"] ?? []].flat()) {
            const [, n, v] = /^([^=]+)=([^;]*)/.exec(c)!;
            if (/Max-Age=0/.test(c)) this.jar.delete(n!);
            else this.jar.set(n!, v!);
          }
          ok({ status: res.statusCode!, body, headers: res.headers, json: () => JSON.parse(body) as Record<string, unknown> });
        });
      });
      r.on("error", no);
      r.end(o.post === undefined ? undefined : JSON.stringify(o.post));
    });
  }
  start = (service: SignInService, more: object = {}) => this.ask("/sign-in", { post: { service, ...more } });
  /** To the service and, after a yes there, the address it sends this browser back to. */
  async there(service: SignInService, more: object = {}): Promise<URL> {
    const r = (await this.start(service, more)).json();
    expect(r).toMatchObject({ ok: true });
    return new URL(there.yes(String(r["to"])));
  }
  back = (u: URL) => this.ask(u.pathname + u.search, { fromElsewhere: true });
  async all(service: SignInService, more: object = {}): Promise<Res> {
    return this.back(await this.there(service, more));
  }
  /** Which person this browser is here, if any. */
  async who(): Promise<unknown> {
    const r = await this.ask("/api/whoami");
    return r.status === 200 ? r.json()["name"] : undefined;
  }
}
const invite = (person: string, level: AccessLevel = "editor") => store.invite({ person, level, by: "test" }).code;
let n = 5000;
/** Somebody new, with an account of their own linked by their invitation. */
async function member(person: string, service: SignInService = "google", level: AccessLevel = "editor") {
  const is = { sub: String(++n), id: n, email: `${n}@example.com`, login: `hub-${n}`, verified: true };
  there.is = is;
  const b = new Browser(), r = await b.all(service, { code: invite(person, level) });
  expect([r.status, await b.who()]).toEqual([200, person]);
  return { b, is };
}
const files = () => readdirSync(cfg).filter((f) => statSync(join(cfg, f)).isFile()).map((f) => [f, readFileSync(join(cfg, f), "utf8")] as const);

describe("not set up", () => {
  it("nothing of it is there: the page as before, no address, no call, no question to anybody", async () => {
    settings.set("google", undefined);
    settings.set("github", undefined);
    const b = new Browser(), page = await b.ask("/sign-in"), strip = (s: string) => s.replace(/nonce="[^"]*"/g, "");
    expect(strip(page.body)).toBe(strip(signInPage({ nonce: "", form: true, rulesLater: true })));
    expect(page.body).not.toMatch(/google|github|data-with/i);
    expect((await b.start("google")).status).toBe(404);
    expect((await b.ask("/sign-in/google?code=1&state=2")).body).toContain("You need a link");
    expect(there.asked).toEqual([]);
    settings.set("github", GITHUB_APP);
    expect((await b.ask("/sign-in")).body).toContain("Sign in with GitHub");
    expect((await b.ask("/sign-in")).body).not.toContain("Sign in with Google");
    expect((await b.start("google")).status).toBe(404);
  });
  it("only a server has it: the return address is its public one", async () => {
    const { Gate } = await import("./gate.ts");
    const g = new Gate({ signIn: true, store });
    expect(g.services()).toEqual([]);
    g.close();
  });
});

describe.each(["google", "github"] as const)("somebody who was invited, with %s", (service) => {
  it("links it by opening the invitation, and signs in with it elsewhere, as who they are here", async () => {
    const { b, is } = await member(`Mei ${service}`, service, "viewer");
    // Elsewhere, with no link. What the service calls them now doesn't matter.
    there.is = { ...is, email: "ben@example.com", login: "Ben" };
    const phone = new Browser(), r = await phone.all(service);
    expect(r.status).toBe(200);
    expect(r.body).toContain(`signed in as Mei ${service}`);
    expect((await phone.ask("/api/whoami")).json()).toMatchObject({ name: `Mei ${service}`, level: "viewer" });
    expect((await phone.ask("/")).body).toContain("<title>the app</title>");
    expect(await b.who()).toBe(`Mei ${service}`);
    expect(store.accounts().filter((a) => a.person === `Mei ${service}`)).toMatchObject([{ service }]);
  });

  it("one who wasn't invited is told so and gets nothing, and nothing is written", async () => {
    there.is = { sub: "777777", id: 777777, email: "stranger@example.com", login: "stranger", verified: true };
    const before = files(), b = new Browser(), r = await b.all(service);
    expect(r.status).toBe(403);
    expect(r.body).toMatch(/Only for people who were invited/);
    expect(String(r.headers["set-cookie"])).not.toMatch(/device/);
    expect([...b.jar]).toEqual([]);
    expect((await b.ask("/")).body).not.toContain("<title>the app</title>");
    expect(files()).toEqual(before);
  });

  it("sends what the service asks for: state, PKCE, and the address of this server, whatever a caller claims", async () => {
    const b = new Browser();
    const r = await b.ask("/sign-in", { post: { service }, headers: { "x-forwarded-host": "evil.example", forwarded: "host=evil.example" } });
    const q = new URL(String(r.json()["to"])).searchParams;
    expect(q.get("redirect_uri")).toBe(`${ORIGIN}/sign-in/${service}`);
    expect(q.get("state")).toMatch(/^[\w-]{43}$/);
    expect([q.get("code_challenge_method"), q.get("code_challenge")]).toEqual(["S256", expect.stringMatching(/^[\w-]{43}$/)]);
    expect(q.get("scope")).toBe(service === "google" ? "openid email" : null);
    expect(!!q.get("nonce")).toBe(service === "google");
    expect(String(r.headers["set-cookie"])).toMatch(/^__Host-qixi_service=[\w-]+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/);
    // Under another name nothing answers.
    expect((await b.ask("/sign-in", { post: { service }, headers: { host: "evil.example", origin: "https://evil.example" } })).status).toBe(421);
    // Neither secret nor PKCE's own is where the browser or its address could give it away.
    expect(r.body + JSON.stringify(r.headers)).not.toMatch(/made-up-secret|verifier/);
    // PKCE's secret goes with the code: without it the stand-in refuses, as the services do.
    await b.back(new URL(there.yes(String(r.json()["to"]))));
    expect(there.asked.find((a) => a.path.endsWith("/token"))!.form).toMatchObject({ code_verifier: expect.stringMatching(/^[\w-]{43}$/), redirect_uri: `${ORIGIN}/sign-in/${service}` });
  });

  it("a wrong, missing or doubled state; another browser; the same answer twice; another service's address: the service isn't even asked", async () => {
    const { is } = await member(`State ${service}`, service);
    there.is = is;
    const refused = async (b: Browser, u: URL) => {
      there.asked.length = 0;
      const r = await b.back(u);
      expect([r.status, there.asked, await b.who()], u.search).toEqual([400, [], undefined]);
      expect(r.body).toContain("Start again");
    };
    const wrong = async (change: (q: URLSearchParams) => void) => {
      const b = new Browser(), u = await b.there(service);
      change(u.searchParams);
      await refused(b, u);
    };
    await wrong((q) => q.set("state", "x".repeat(43)));
    await wrong((q) => q.delete("state"));
    await wrong((q) => q.append("state", "x"));
    // An attacker's own answer, opened in somebody else's browser: with no flow, and with one of their own.
    const evil = new Browser(), theirs = await evil.there(service);
    await refused(new Browser(), theirs);
    const other = new Browser();
    await other.there(service);
    await refused(other, theirs);
    // Twice, also with the cookie kept.
    const b = new Browser(), u = await b.there(service), kept = new Map(b.jar);
    expect((await b.back(u)).status).toBe(200);
    b.jar.clear();
    for (const [k, v] of kept) b.jar.set(k, v);
    await refused(b, u);
    // The other service's address.
    const c = new Browser(), w = await c.there(service);
    w.pathname = service === "google" ? "/sign-in/github" : "/sign-in/google";
    await refused(c, w);
    // A cookie somebody made up or changed.
    const d = new Browser(), v = await d.there(service), [name, value] = [...d.jar][0]!;
    d.jar.set(name, `${value.slice(0, -4)}AAAA`);
    await refused(d, v);
  });

  it("too late: ended", async () => {
    const b = new Browser(), u = await b.there(service);
    ahead = FLOW_MS + 1;
    expect((await b.back(u)).status).toBe(400);
    expect(await b.who()).toBeUndefined();
  });

  it("the service says no, answers nonsense, too much or not at all: not signed in, and no value of it is shown or logged", async () => {
    const at = service === "google" ? "/google/token" : "/github/token";
    for (const instead of [{ status: 500, body: "SECRET-ish text" }, { body: "not json" }, { body: "[]" }, { body: "{}" }, { body: `{"error":"SECRET <b>ish"}` }, { body: `{"id_token":"a.b","access_token":5}` }, { body: `{"x":"${"y".repeat(300_000)}"}` }, { status: 302, headers: { location: "http://127.0.0.1:1/" } }]) {
      there.instead = { [at]: instead };
      const b = new Browser(), r = await b.all(service);
      expect([r.status, await b.who()], JSON.stringify(instead).slice(0, 60)).toEqual([400, undefined]);
      expect(r.body).not.toMatch(/SECRET|ish/);
    }
    there.instead = {};
    const b = new Browser(), u = await b.there(service);
    u.searchParams.delete("code");
    u.searchParams.set("error", "access_denied");
    expect((await b.back(u)).body).toContain("allow it at");
    const c = new Browser(), w = await c.there(service);
    w.searchParams.set("error", "<script>alert(1)</script>");
    expect((await c.back(w)).body).not.toContain("alert(1)");
    expect(said.join("\n")).not.toMatch(/SECRET|alert/);
    expect(there.leaked(said.join("\n"))).toEqual([]);
  });

  it("a wrong secret of the owner's: the log says which kind of mistake, nobody sees the secret", async () => {
    settings.set(service, { ...(service === "google" ? GOOGLE_APP : GITHUB_APP), secret: "wrong-secret-0123456789" });
    said.length = 0;
    expect((await new Browser().all(service)).status).toBe(400);
    expect(said.join("\n")).toMatch(/invalid_client/);
    expect(said.join("\n")).not.toMatch(/wrong-secret/);
  });
});

describe("Google's ID token", () => {
  let mei: Awaited<ReturnType<typeof member>>;
  beforeAll(async () => {
    settings.set("google", GOOGLE_APP);
    mei = await member("Token Mei");
  });
  beforeEach(() => (there.is = mei.is));
  const status = async () => {
    const b = new Browser(), r = await b.all("google");
    expect(!!(await b.who())).toBe(r.status === 200);
    return r.status;
  };
  it.each<[string, Record<string, unknown>]>([
    ["another app's", { aud: "other.apps.googleusercontent.com" }], ["several apps'", { aud: [GOOGLE_APP.id, "other"] }], ["made for another app's use", { azp: "other.apps.googleusercontent.com" }],
    ["another issuer's", { iss: "https://accounts.google.com.evil.example" }], ["ended", { exp: Math.floor(Date.now() / 1000) - 1 }], ["without an end", { exp: undefined }], ["with an end in words", { exp: "never" }],
    ["another sign-in's", { nonce: "x".repeat(43) }], ["without a nonce", { nonce: undefined }], ["of nobody", { sub: undefined }], ["of a number", { sub: 1001 }], ["of an empty name", { sub: "" }],
  ])("%s: refused", async (_what, claims) => {
    there.claims = claims;
    expect(await status()).toBe(400);
  });
  it("both spellings of its issuer are Google's", async () => {
    expect(await status()).toBe(200);
    there.claims = { iss: "accounts.google.com" };
    expect(await status()).toBe(200);
  });
  it("a signature of somebody else's, none, one with the public key as a password, or another kind: refused", async () => {
    const evil = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    const forged: NonNullable<StandIn["token"]>[] = [
      (c, g) => jwt({ alg: "RS256", kid: g.kid }, c, evil),
      (c, g) => `${jwt({ alg: "none", kid: g.kid }, c, undefined)}`,
      (c, g) => `${jwt({ alg: "none", kid: g.kid }, c, undefined)}AAAA`,
      (c, g) => {
        const t = jwt({ alg: "HS256", kid: g.kid }, c, undefined).slice(0, -1);
        return `${t}.${createHmac("sha256", "public").update(t).digest("base64url")}`;
      },
      (c, g) => jwt({ alg: "RS512", kid: g.kid }, c, g.key),
      (c, g) => jwt({ alg: "RS256", kid: "unknown" }, c, g.key),
      (c, g) => jwt({ alg: "RS256" }, c, g.key),
      (c, g) => jwt({ alg: "RS256", kid: g.kid, crit: ["x"] }, c, g.key),
      // Signed for one person, changed to another.
      (c, g) => {
        const [h, , s] = jwt({ alg: "RS256", kid: g.kid }, c, g.key).split(".");
        return `${h}.${Buffer.from(JSON.stringify({ ...c, email: "x" })).toString("base64url")}.${s}`;
      },
    ];
    for (const [i, f] of forged.entries()) {
      there.token = f;
      expect(await status(), String(i)).toBe(400);
    }
    there.token = undefined;
    expect(await status()).toBe(200);
  });
  it("new keys of Google's are fetched when they are needed", async () => {
    expect(await status()).toBe(200);
    there.newKey();
    there.asked.length = 0;
    expect(await status()).toBe(200);
    expect(await status()).toBe(200);
    expect(there.asked.filter((a) => a.path === "/google/keys")).toHaveLength(1);
  });
  it("an answer that says it is another issuer's (RFC 9207) is refused before Google is asked", async () => {
    const b = new Browser(), u = await b.there("google");
    u.searchParams.set("iss", "https://evil.example");
    there.asked.length = 0;
    expect((await b.back(u)).status).toBe(400);
    expect(there.asked).toEqual([]);
  });
});

describe("whose account it is", () => {
  it("an address or a handle that matches says nothing; an unverified address isn't even shown", async () => {
    const a = await member("Address");
    there.is = { ...a.is, sub: "424242" };
    const b = new Browser();
    expect((await b.all("google")).status).toBe(403);
    there.is = { sub: "434343", id: 1, email: "ben@example.com", login: "x", verified: false };
    const c = new Browser();
    expect((await c.all("google", { code: invite("Unverified") })).status).toBe(200);
    expect(store.accounts().find((x) => x.person === "Unverified")!.name).toBeUndefined();
    // A handle that was given away: GitHub's number says it is another one.
    const h = await member("Handle", "github");
    there.is = { ...h.is, id: 987654 };
    expect((await new Browser().all("github")).status).toBe(403);
  });

  it("two people can't have one account: the second is told, keeps the link, and comes in without it", async () => {
    const a = await member("First"), code = invite("Second");
    there.is = a.is;
    const b = new Browser(), r = await b.all("google", { code });
    expect([r.status, await b.who()]).toEqual([409, undefined]);
    expect(r.body).toContain("somebody else&#39;s here already");
    expect(store.accounts().filter((x) => x.person === "Second")).toEqual([]);
    expect((await b.ask("/sign-in", { post: { code } })).status).toBe(200);
    expect(await b.who()).toBe("Second");
    // Nor by adding it later.
    expect((await b.all("google", { link: true })).status).toBe(409);
    expect((await a.b.ask("/api/whoami")).json()["name"]).toBe("First");
    const c = new Browser();
    await c.all("google");
    expect(await c.who()).toBe("First");
  });

  it("the two at the same moment: one of them", async () => {
    there.is = { ...there.is, sub: "555001" };
    const [a, b] = [new Browser(), new Browser()];
    const [u, v] = [await a.there("google", { code: invite("Race A") }), await b.there("google", { code: invite("Race B") })];
    expect((await Promise.all([a.back(u), b.back(v)])).map((r) => r.status).sort()).toEqual([200, 409]);
    expect(store.accounts().filter((x) => /^Race/.test(x.person))).toHaveLength(1);
  });

  it("an invitation that was used, replaced or cancelled meanwhile links nothing", async () => {
    there.is = { ...there.is, sub: "555002" };
    const code = invite("Late"), b = new Browser(), u = await b.there("google", { code });
    invite("Late");
    const r = await b.back(u);
    expect([r.status, await b.who()]).toEqual([404, undefined]);
    expect(store.accounts().some((x) => x.person === "Late")).toBe(false);
    expect((await b.start("google", { code: "x".repeat(43) })).status).toBe(404);
    expect((await b.start("google", { code: 5 })).status).toBe(400);
  });

  it("adding one needs a browser that is signed in, at the start and at the end, and nobody comes to it from another site", async () => {
    const b = new Browser();
    expect((await b.start("github", { link: true })).status).toBe(403);
    const a = await member("Adds");
    expect((await a.b.ask("/sign-in", { post: { service: "github", link: true }, headers: { origin: "https://evil.example" } })).status).toBe(403);
    expect((await a.b.ask("/sign-in", { post: { service: "github", link: true }, headers: { "content-type": "text/plain" } })).status).toBe(403);
    expect((await a.b.all("github", { link: true })).body).toContain("Adds can sign in with this GitHub account");
    const phone = new Browser();
    await phone.all("github");
    expect(await phone.who()).toBe("Adds");
    // A second one of the same service: the first is ended first, so the owner sees all there is.
    there.is = { ...a.is, id: 565656 };
    expect((await a.b.all("github", { link: true })).status).toBe(409);
    // Signed out in between.
    const c = await member("Leaves"), u = await c.b.there("github", { link: true });
    store.removeDevice(store.list().devices.find((d) => d.person === "Leaves")!.id);
    expect((await c.b.back(u)).status).toBe(409);
    expect(store.accounts().filter((x) => x.person === "Leaves").map((x) => x.service)).toEqual(["google"]);
  });

  it("a removed person's account opens nothing, not for the next one of that name either", async () => {
    const a = await member("Rue"), had = readFileSync(join(cfg, "accounts.json"), "utf8");
    there.is = a.is;
    const u = await new Browser().there("google");
    expect(u).toBeTruthy();
    store.removePerson("Rue");
    expect(await a.b.who()).toBeUndefined();
    expect((await new Browser().all("google")).status).toBe(403);
    invite("Rue", "owner");
    expect((await new Browser().all("google")).status).toBe(403);
    // Not with the old file put back either.
    writeFileSync(join(cfg, "accounts.json"), had, { mode: 0o600 });
    expect((await new Browser().all("google")).status).toBe(403);
    // Free for whoever is invited with it.
    expect((await new Browser().all("google", { code: invite("Rue", "owner") })).status).toBe(200);
  });

  it("ended: it signs nobody in, and the browsers it signed in are signed out, but not the one that asks", async () => {
    const a = await member("Ends");
    there.is = a.is;
    const phone = new Browser(), own = new Browser();
    await phone.all("google");
    await own.ask("/sign-in", { post: { code: invite("Ends") } });
    const id = store.accounts().find((x) => x.person === "Ends")!.id;
    const asks = store.byToken([...a.b.jar].find(([k]) => /device/.test(k))![1])!.device;
    expect(store.unlinkAccount(id, asks)).toBe(true);
    expect([await a.b.who(), await phone.who(), await own.who()]).toEqual(["Ends", undefined, "Ends"]);
    expect((await new Browser().all("google")).status).toBe(403);
    expect(store.unlinkAccount(id)).toBe(false);
  });

  it("one account keeps few browsers signed in, so nobody fills the list for the others", async () => {
    const a = await member("Many");
    there.is = a.is;
    for (let i = 0; i < MAX_ACCOUNT_DEVICES + 3; i++) {
      ahead = (i + 1) * 1000;
      await new Browser().all("google");
    }
    expect(store.list().devices.filter((d) => d.person === "Many")).toHaveLength(MAX_ACCOUNT_DEVICES);
    expect(await a.b.who()).toBeUndefined();
  });

  it("a level is what the owner says, at once", async () => {
    const a = await member("Level");
    there.claims = { level: "owner", hd: "example.com", groups: ["owner"] };
    there.is = a.is;
    const b = new Browser();
    await b.all("google");
    expect((await b.ask("/api/whoami")).json()).toMatchObject({ level: "editor" });
    store.setLevel("Level", "viewer");
    expect((await b.ask("/api/whoami")).json()).toMatchObject({ level: "viewer" });
  });
});

describe("what is kept", () => {
  it("no token, code or secret of a service anywhere but the owner's settings, which only Qixi's user reads", async () => {
    there.asked.length = 0;
    await member("Kept");
    await member("Kept too", "github");
    const pages = [await new Browser().all("google"), await new Browser().all("github")];
    // They were there to be leaked: what Qixi sent the services is full of them.
    expect(there.leaked(JSON.stringify(there.asked))).toEqual(expect.arrayContaining(["a code", "GitHub's token", "Google's client secret", "GitHub's client secret"]));
    for (const [f, text] of files()) expect(there.leaked(text), f).toEqual(f === "sign-in-with.json" ? ["Google's client secret", "GitHub's client secret"] : []);
    for (const p of pages) expect(there.leaked(p.body + JSON.stringify(p.headers))).toEqual([]);
    if (process.platform !== "win32") for (const f of ["accounts.json", "sign-in-with.json"]) expect(statSync(join(cfg, f)).mode & 0o777, f).toBe(0o600);
    expect(there.leaked(said.join("\n"))).toEqual([]);
  });
  it.skipIf(process.platform === "win32")("settings that others can read aren't used, nor written over", () => {
    const f = join(cfg, "sign-in-with.json");
    chmodSync(f, 0o644);
    const s = new ServiceSettings(cfg);
    expect(s.on()).toEqual([]);
    expect(() => s.set("google", GOOGLE_APP)).toThrow(/isn't used/);
    chmodSync(f, 0o600);
    expect(s.on()).toEqual(["google", "github"]);
    writeFileSync(f, `{"secret-in-a-broken-file`, { mode: 0o600 });
    said.length = 0;
    expect(s.on()).toEqual([]);
    expect(said.join()).toMatch(/isn't used/);
    expect(said.join()).not.toMatch(/secret-in/);
    writeFileSync(f, JSON.stringify({ schemaVersion: 1, services: {} }), { mode: 0o600 });
  });
  it("what isn't an id or a secret is refused, and so are the two the wrong way round", () => {
    const s = new ServiceSettings(cfg);
    expect(() => s.set("google", { id: GOOGLE_APP.secret, secret: GOOGLE_APP.id })).toThrow(/client id/);
    expect(() => s.set("google", { id: GOOGLE_APP.id, secret: GOOGLE_APP.id })).toThrow(/client secret/);
    expect(() => s.set("github", { id: "x", secret: GITHUB_APP.secret })).toThrow(/client id/);
    expect(() => s.set("github", { id: GITHUB_APP.id, secret: "" })).toThrow(/client secret/);
    expect(s.app("google")).toEqual(GOOGLE_APP);
  });
  it("a broken list of accounts stops accounts, not links, nor removing somebody", async () => {
    const a = await member("Broken"), f = join(cfg, "accounts.json"), had = readFileSync(f, "utf8");
    writeFileSync(f, "{", { mode: 0o600 });
    there.is = a.is;
    expect((await new Browser().all("google")).status).toBe(500);
    const b = new Browser();
    expect((await b.ask("/sign-in", { post: { code: invite("By link") } })).status).toBe(200);
    expect(await b.who()).toBe("By link");
    const c = new Browser(), code = invite("With both");
    expect((await c.all("google", { code })).status).toBe(500);
    expect(store.look(code)).toBeTruthy();
    expect(store.removePerson("Broken")).toBe(true);
    expect(readFileSync(f, "utf8")).toBe("{");
    writeFileSync(f, had, { mode: 0o600 });
    expect((await new Browser().all("google")).status).toBe(403);
  });
  it("no such file until somebody links an account", () => {
    const d = mkdtempSync(join(tmpdir(), "zhinu-cfg-")), s = new AccessStore(d);
    s.redeem(s.invite({ person: "Mei", level: "viewer", by: "t" }).code, "");
    s.removePerson("Mei");
    expect(existsSync(join(d, "accounts.json"))).toBe(false);
  });
});

describe("the page", () => {
  it("Google's button as its rules ask, and no address of another site in any of the pages", async () => {
    const page = await new Browser().ask("/sign-in");
    expect(page.body).toMatch(/data-with="google"><svg.*#4285F4.*<\/svg>Sign in with Google<\/button>/s);
    expect(page.body).toContain(`data-with="github">Sign in with GitHub</button>`);
    const b = new Browser(), r = await b.all("google", { code: invite("<img src=x>".replace(/[<>=]/g, "") || "x") });
    for (const p of [page, r]) {
      expect(p.body).not.toMatch(/https?:\/\/(?!…)/);
      expect(p.headers).toMatchObject({ "referrer-policy": "no-referrer", "cache-control": "no-store", "content-security-policy": expect.stringMatching(/default-src 'none'.*frame-ancestors 'none'/) });
    }
  });
  it("what a service calls somebody is text, never a tag", async () => {
    there.is = { ...there.is, id: 31337, login: `<img src=x onerror=alert(1)>` };
    const r = await new Browser().all("github");
    expect(r.status).toBe(403);
    expect(r.body).not.toContain("<img");
  });

  /** The script of a page, run with a made-up browser's parts; where it goes. */
  const leaves = (html: string, wanted: string | null, search = "") => {
    let to = "";
    const el = () => ({ textContent: "", hidden: false, disabled: false, focus: () => undefined, onclick: undefined as (() => void) | undefined });
    const parts: Record<string, ReturnType<typeof el>> = {};
    const location = { hash: "", pathname: "/sign-in", search, origin: ORIGIN, replace: (x: string) => (to = x) };
    const run = new Function("document", "location", "history", "sessionStorage", "addEventListener", "fetch", /<script nonce[^>]*>([\s\S]*)<\/script>/.exec(html)![1]!);
    run({ getElementById: (id: string) => (parts[id] ??= el()), querySelectorAll: () => [] }, location, { replaceState: () => undefined }, { getItem: () => wanted, removeItem: () => undefined }, () => undefined, undefined);
    return to;
  };
  it("afterwards it goes to an address of this Qixi only", async () => {
    const { b } = await member("Goes"), html = (await b.all("github", { link: true })).body;
    expect(leaves(html, "/niulang/?x=1#a")).toBe("/niulang/?x=1#a");
    expect(leaves(html, null)).toBe("/");
    for (const evil of ["https://evil.example/", "//evil.example/", "/\t/evil.example", "/\\evil.example", "/.//evil.example", "/x/..//evil.example", "javascript:alert(1)"]) expect(leaves(html, evil), evil).toBe("/");
  });
});

it("tries are limited for each address, coming back as well as starting; one who is signed in goes on", async () => {
  const a = await member("Busy"), flood = new Browser(), got: number[] = [];
  // Somebody behind the same address, who is at the service just now.
  there.is = { ...a.is, sub: "880088" };
  const guest = new Browser(flood.from), code = invite("Guest"), u = await guest.there("google", { code });
  const { burst } = BEFORE_SIGN_IN.signIn;
  for (let i = 0; i < burst + 40; i += 20) got.push(...(await Promise.all(Array.from({ length: 20 }, (_, j) => (j % 2 ? flood.ask("/sign-in/google?code=1&state=2") : flood.start("github"))))).map((r) => r.status));
  expect(got.filter((s) => s === 429).length).toBeGreaterThan(20);
  expect((await flood.ask("/sign-in/google?code=1&state=2")).status).toBe(429);
  expect(there.asked.filter((x) => /token/.test(x.path) && x.form["code"] === "1")).toEqual([]);
  // Somebody else there with a link that works begins and finishes with an account.
  const late = new Browser(flood.from);
  there.is = { ...a.is, sub: "880099" };
  expect([(await late.all("google", { code: invite("Late guest") })).status, await late.who()]).toEqual([200, "Late guest"]);
  expect((await late.start("github", { link: true })).status).toBe(200);
  expect((await new Browser(flood.from).start("github", { code: "x".repeat(43) })).status).toBe(429);
  // The first finishes all the same, once; what isn't an answer to a sign-in of their own waits like the rest.
  const wrong = new URL(u);
  wrong.searchParams.set("state", "x".repeat(43));
  const kept = new Map(guest.jar);
  expect((await guest.back(wrong)).status).toBe(429);
  expect([(await guest.back(u)).status, await guest.who()]).toEqual([200, "Guest"]);
  const again = new Browser(flood.from);
  for (const [k, v] of kept) again.jar.set(k, v);
  expect((await again.back(u)).status).toBe(429);
  there.is = a.is;
  expect((await new Browser().all("google")).status).toBe(200);
}, 20_000);

it("made-up errors don't fill the log", async () => {
  ahead = 61_000; // a new minute for the log
  said.length = 0;
  const b = new Browser();
  for (let i = 0; i < 40; i++) {
    const u = await b.there("github");
    u.searchParams.set("error", `made_up_${i}`);
    expect((await b.back(u)).status).toBe(400);
  }
  expect(said).toEqual(["Qixi sign-in: GitHub: it refused: made_up_0"]);
  // A real mistake is still said.
  there.instead = { "/github/token": { status: 503 } };
  await b.all("github");
  expect(said.join("\n")).toMatch(/answered 503/);
});

it("many finished sign-ins lock nobody out: errors aren't kept, and of the others the oldest is forgotten", async () => {
  const w = new SignInWith({ origin: ORIGIN, settings, endpoints: there.endpoints }), used = (w as unknown as { used: Map<string, number> }).used;
  const begun = async () => {
    const { to, cookie } = await w.start("github", { for: "signIn" });
    return { q: new URL(there.yes(to)).searchParams, cookie };
  };
  const no = await begun(), cancelled = new URLSearchParams({ state: no.q.get("state")!, error: "access_denied" });
  await expect(w.finish("github", cancelled, no.cookie)).rejects.toThrow(/didn't allow it/);
  expect(used.size).toBe(0);
  // So it isn't let past the limit for an address either, nor is an answer without a code that can be one.
  expect(w.expects("github", cancelled, no.cookie)).toBe(false);
  expect(w.expects("github", new URLSearchParams({ state: no.q.get("state")!, code: "x".repeat(2049) }), no.cookie)).toBe(false);
  expect(w.expects("github", no.q, no.cookie)).toBe(true);
  for (let i = 0; i < 20_000; i++) used.set(`f${i}`, Date.now() + FLOW_MS);
  const a = await begun();
  expect((await w.finish("github", a.q, a.cookie)).account.sub).toBe(String(there.is.id));
  expect([used.size, used.has("f0"), used.has("f1")]).toEqual([20_000, false, true]);
  await expect(w.finish("github", a.q, a.cookie)).rejects.toThrow(/used already/);
  // The oldest once it is forgotten: the service itself takes no code twice.
  used.clear();
  await expect(w.finish("github", a.q, a.cookie)).rejects.toThrow(/couldn't say/);
});

it("Sign out everywhere ends all that somebody who got in could have made: browsers, a program's key, another account, a link", async () => {
  const thief = await member("Hit"), second = { ...thief.is, id: 990011, login: "thief" };
  there.is = second;
  expect((await thief.b.all("github", { link: true })).status).toBe(200);
  const program = store.addProgram("Hit", "Claude Code"), link = invite("Hit"), begun = await thief.b.there("github", { link: true });
  const other = await member("Not hit");
  // Ending the one account isn't enough, as Settings says.
  store.unlinkAccount(store.accounts().find((a) => a.person === "Hit" && a.service === "google")!.id);
  expect(store.byToken(program.key)?.person).toBe("Hit");
  expect(store.signOutPerson("hit")).toBe(true);
  expect(store.byToken(program.key)).toBeUndefined();
  expect([store.list().devices, store.list().invites, store.accounts()].map((l) => (l as { person: string }[]).filter((x) => x.person === "Hit"))).toEqual([[], [], []]);
  there.is = second;
  expect((await new Browser().all("github")).status).toBe(403);
  expect((await thief.b.back(begun)).status).toBe(409);
  expect(await thief.b.who()).toBeUndefined();
  expect((await new Browser().start("github", { code: link })).status).toBe(404);
  // Still on the list, and nobody else is touched.
  expect(store.list().people.map((p) => p.name)).toContain("Hit");
  expect(await other.b.who()).toBe("Not hit");
  expect(store.signOutPerson("Nobody of this name")).toBe(false);
});

it("a good answer that is too long, or that is somewhere else, isn't taken", async () => {
  // Without either limit this account would be read, and refused only because nobody here has it (403).
  const good = { id: 777001, login: "somebody" };
  there.instead = { "/github/user": { body: JSON.stringify(good) } };
  expect((await new Browser().all("github")).status).toBe(403);
  there.instead = { "/github/user": { body: JSON.stringify({ ...good, more: "y".repeat(300_000) }) } };
  expect((await new Browser().all("github")).status).toBe(400);
  there.instead = { "/github/user": { status: 302, headers: { location: "/github/moved" } }, "/github/moved": { body: JSON.stringify(good) } };
  expect((await new Browser().all("github")).status).toBe(400);
  expect(there.asked.map((a) => a.path)).not.toContain("/github/moved");
});

describe("signing in again on the same browser (Q0290)", () => {
  const of = (person: string) => store.list().devices.filter((d) => d.person === person);
  it("renews its entry, also when it was idle too long; the old cookie is over", async () => {
    for (const [days, person] of [[1, "Again"], [IDLE_DAYS + 1, "Later"]] as const) {
      const { b, is } = await member(person), [was] = of(person), old = [...b.jar].find(([k]) => /device/.test(k))![1];
      const file = join(cfg, "access.json"), f = JSON.parse(readFileSync(file, "utf8")) as { devices: { id: string; lastSeen: string }[] };
      f.devices.find((d) => d.id === was!.id)!.lastSeen = new Date(Date.now() - days * 86400_000).toISOString();
      writeFileSync(file, JSON.stringify(f));
      expect(await b.who()).toBe(days > IDLE_DAYS ? undefined : person);
      there.is = is;
      expect((await b.all("google")).status).toBe(200);
      expect([await b.who(), of(person).map((d) => d.id)]).toEqual([person, [was!.id]]);
      expect(store.byToken(old)).toBeUndefined();
    }
  });
  it("another browser, and another person on this one, get entries of their own", async () => {
    const { b, is } = await member("Two"), { is: other } = await member("Other");
    there.is = is;
    await new Browser().all("google");
    expect(of("Two")).toHaveLength(2);
    there.is = other;
    await b.all("google");
    expect([await b.who(), of("Two").length, of("Other").length]).toEqual(["Other", 2, 2]);
  });
  it("a link opened there renews it too", async () => {
    const { b } = await member("Link"), [was] = of("Link");
    expect((await b.ask("/sign-in", { post: { code: invite("Link") } })).status).toBe(200);
    expect([await b.who(), of("Link").map((d) => d.id)]).toEqual(["Link", [was!.id]]);
  });
});

describe("the picture (Q0300)", () => {
  it("GitHub's comes along without asking for more, is served to who is signed in only, and goes when it is unlinked", async () => {
    const { b } = await member("Pia", "github"), id = store.personId("Pia")!, at = `/api/picture/${id}`;
    await expect.poll(async () => (await b.ask(at)).status).toBe(200);
    const r = await b.ask(at);
    expect([r.headers["content-type"], r.headers["x-content-type-options"], r.headers["cache-control"]]).toEqual(["image/png", "nosniff", "private, max-age=3600"]);
    expect((await new Browser().ask(at)).status).toBe(403);
    expect((await b.ask("/api/picture/..%2faccess.json")).status).toBe(404);
    expect(new URL(String((await new Browser().start("github")).json()["to"])).searchParams.get("scope")).toBeNull();
    store.unlinkAccount(store.accounts().find((a) => a.person === "Pia")!.id, store.list().devices.find((d) => d.person === "Pia")!.id);
    expect((await b.ask(at)).status).toBe(404);
  });
  it("Google's isn't asked for: a letter", async () => {
    const { b } = await member("Gus", "google");
    expect((await b.ask(`/api/picture/${store.personId("Gus")}`)).status).toBe(404);
    expect(new URL(String((await new Browser().start("google")).json()["to"])).searchParams.get("scope")).toBe("openid email");
  });
});

/** The Android app (Q0180, step 2): its window has one jar of cookies, the phone's browser another, and a code goes between them. */
describe("the phone's app, with the phone's own browser", () => {
  const APP = "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36 QixiApp/1";
  class AppWindow extends Browser {
    override ask(path: string, o: Parameters<Browser["ask"]>[1] = {}) {
      return super.ask(path, { ...o, headers: { "user-agent": APP, ...o.headers } });
    }
    /** What the app opens in the phone's browser. */
    async ask1(more: object = {}): Promise<string> {
      const r = (await this.start("google", more)).json();
      expect(String(r["to"])).toMatch(/^\/sign-in\/app#[\w-]+$/);
      return String(r["to"]).split("#")[1]!;
    }
    code = (code: string) => this.ask(`/sign-in/app-back?code=${code}`);
  }
  /** The phone's browser with that: the code it hands to the app. */
  async function outside(ask: string, b = new Browser()): Promise<string> {
    expect((await b.ask("/sign-in/app")).status).toBe(200);
    const r = (await b.ask("/sign-in", { post: { app: ask } })).json();
    expect(r).toMatchObject({ ok: true });
    const page = await b.back(new URL(there.yes(String(r["to"]))));
    expect(page.status).toBe(200);
    // Nobody is signed in in that browser.
    expect([...b.jar.keys()].filter((n) => /device/.test(n))).toEqual([]);
    expect(await b.who()).toBeUndefined();
    const to = /intent:\/\/signed-in\/\?of=([^&"]+)&pass=([\w-]+)#Intent;scheme=app\.qixi\.mobile;package=app\.qixi\.mobile;end/.exec(page.body);
    // Whose it is: without that the app would give it to whichever server it shows.
    expect(to?.[1]).toBe(encodeURIComponent(ORIGIN));
    // An app from before that looks for this name, and would hand it to any server.
    expect(page.body).not.toMatch(/[?&]code=/);
    return to![2]!;
  }

  it("an invitation used in the app links the account, and another start signs in with it", async () => {
    there.is = { sub: "app-1", id: 9001, email: "phone@example.com", login: "phone", verified: true };
    const app = new AppWindow(), code = await outside(await app.ask1({ code: invite("Phone Mei") }));
    expect(code).not.toContain(Buffer.from("phone@example").toString("base64url").slice(1, -2));
    const r = await app.code(code);
    // The browser beside the app could have put in an account of its own: nothing is added before the person said yes.
    expect([r.status, await app.who()]).toEqual([200, undefined]);
    expect(r.body).toContain("Add phone@example.com to Phone Mei?");
    expect(store.accounts().some((a) => a.person === "Phone Mei")).toBe(false);
    expect((await new AppWindow().ask("/sign-in", { post: { add: true } })).status).toBe(400);
    const yes = await app.ask("/sign-in", { post: { add: true } });
    expect([yes.json()["in"], await app.who()]).toEqual([true, "Phone Mei"]);
    expect((await app.ask("/sign-in", { post: { add: true } })).status).toBe(400);
    const again = new AppWindow();
    expect((await again.code(await outside(await again.ask1()))).status).toBe(200);
    expect(await again.who()).toBe("Phone Mei");
    expect(store.list().devices.filter((d) => d.person === "Phone Mei").map((d) => d.label)).toEqual(["Qixi app on Android", "Qixi app on Android"]);
    expect(there.leaked(r.body + code)).toEqual([]);
  });
  it("every browser gets the address that only our app is given, Apple's too: there any app could claim the plain one", async () => {
    const body = appLeavesPage("", { of: ORIGIN, pass: "a-B_9" }), script = /<script nonce[^>]*>([\s\S]*)<\/script>/.exec(body)![1]!, at = `://signed-in/?of=${encodeURIComponent(ORIGIN)}&pass=a-B_9`;
    const goes = (userAgent: string) => {
      const went: string[] = [], b = { onclick: () => {}, click: () => b.onclick() };
      new Function("document", "history", "sessionStorage", "location", "navigator", script)({ getElementById: () => b }, { replaceState: () => {} }, { removeItem: () => {} }, { assign: (x: string) => went.push(x) }, { userAgent });
      return went;
    };
    const safari = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
    for (const apple of [safari, safari.replace("iPhone;", "iPad;"), "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15"]) expect(goes(apple), apple).toEqual([`intent${at}#Intent;scheme=app.qixi.mobile;package=app.qixi.mobile;end`]);
    // Its keyboard leaves a pasted or typed link as it is.
    expect(signInPage({ nonce: "", form: true })).toMatch(/<input id="link"[^>]* autocapitalize="none" autocorrect="off"/);
    // Android's too when it is asked for the desktop's page.
    for (const other of ["Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36", ""]) expect(goes(other), other).toEqual([`intent${at}#Intent;scheme=app.qixi.mobile;package=app.qixi.mobile;end`]);
  });
  it("the code works once, for two minutes, and only in the app that began", async () => {
    const { is } = await member("App Only");
    there.is = is;
    const app = new AppWindow(), code = await outside(await app.ask1());
    // Read by another app, or by whoever sent the person there: their own beginning doesn't fit.
    const thief = new AppWindow();
    expect((await thief.code(code)).status).toBe(400);
    await thief.ask1();
    expect((await thief.code(code)).status).toBe(400);
    expect(await thief.who()).toBeUndefined();
    expect((await app.code(code)).status).toBe(200);
    const again = await app.code(code);
    expect([again.status, again.body.includes("start again")]).toEqual([400, true]);
    const late = new AppWindow(), old = await outside(await late.ask1());
    ahead = APP_BACK_MS + 1;
    expect((await late.code(old)).status).toBe(400);
    expect(await late.who()).toBeUndefined();
  });
  it("a made-up code, which any page can send to the app, doesn't end a sign-in under way", async () => {
    const { is } = await member("Under Way");
    there.is = is;
    const app = new AppWindow(), code = await outside(await app.ask1());
    for (const wrong of ["x", code.slice(0, -4)]) expect((await app.code(wrong)).status).toBe(400);
    expect((await app.code(code)).status).toBe(200);
    expect(await app.who()).toBe("Under Way");
    // Over after it worked: the app then takes no code any more.
    expect([...app.jar.keys()].filter((k) => /qixi_app/.test(k))).toEqual([]);
  });
  it("whose code it is comes from the server's own settings, never from the request, and without a public address there is none", async () => {
    const app = new AppWindow(), ask = await app.ask1(), b = new Browser();
    const r = (await b.ask("/sign-in", { post: { app: ask } })).json(), u = new URL(there.yes(String(r["to"])));
    const page = await b.ask(u.pathname + u.search, { fromElsewhere: true, headers: { "x-forwarded-host": "hostile.example", forwarded: "host=hostile.example;proto=https", origin: "https://hostile.example", referer: "https://hostile.example/" } });
    expect(page.status).toBe(200);
    expect(page.body).toContain(`of=${encodeURIComponent(ORIGIN)}&pass=`);
    expect(page.body).not.toContain("hostile");
    for (const origin of ["", "http://qixi.example.com", "null"]) {
      const w = new SignInWith({ origin, settings, endpoints: there.endpoints });
      expect(() => w.startForApp("google", { for: "signIn" }), origin).toThrow(/public address/);
      expect(() => w.passForApp({ service: "google", sub: "1" }, { for: "app", id: "x", then: { for: "signIn" } }), origin).toThrow(/public address/);
    }
  });
  it("what the app began opens the phone's browser once", async () => {
    const app = new AppWindow(), ask = await app.ask1(), b = new Browser();
    expect((await Promise.all([1, 2, 3].map(() => b.ask("/sign-in", { post: { app: ask } })))).map((r) => r.status).sort()).toEqual([200, 400, 400]);
    // Further tries count for whoever makes them, as a stranger's do.
    const seen = new Set<number>();
    for (let i = 0; i < BEFORE_SIGN_IN.signIn.burst + 20; i++) seen.add((await b.ask("/sign-in", { post: { app: ask } })).status);
    expect([...seen].sort()).toEqual([400, 429]);
  });
  it("an account that Google doesn't confirm an address of is never asked about in the app: nobody could tell whose it is", async () => {
    const code = invite("Nameless");
    there.is = { sub: "app-9", id: 9101, email: "evil@example.com", login: "evil", verified: false };
    const app = new AppWindow(), r = await app.code(await outside(await app.ask1({ code })));
    expect([r.status, r.body.includes("Add it"), /hasn&#39;t confirmed an address/.test(r.body)]).toEqual([403, false, true]);
    expect((await app.ask("/sign-in", { post: { add: true } })).status).toBe(400);
    expect(store.accounts().some((a) => a.person === "Nameless")).toBe(false);
    // The invitation still works.
    there.is = { ...there.is, verified: true, sub: "app-10" };
    expect((await app.code(await outside(await app.ask1({ code })))).body).toContain("Add evil@example.com to Nameless?");
  });
  it("one kind of sealed text is never taken for another, and a made-up one is nothing", async () => {
    const app = new AppWindow(), ask = await app.ask1();
    const cookie = [...app.jar].find(([k]) => /qixi_app/.test(k))![1];
    for (const x of [ask, cookie, "x", ""]) expect((await app.code(x)).status, x.slice(0, 5)).toBe(400);
    const b = new Browser();
    for (const x of [cookie, "x", "", 5, null]) expect((await b.ask("/sign-in", { post: { app: x } })).status).toBe(400);
    ahead = FLOW_MS + 1;
    expect((await b.ask("/sign-in", { post: { app: ask } })).status).toBe(400);
  });
  it("somebody who isn't in this Qixi asks to join in the app, and a person adds an account there", async () => {
    store.setAsking(true);
    there.is = { sub: "app-2", id: 9002, email: "new@example.com", login: "new", verified: true };
    const app = new AppWindow(), r = await app.code(await outside(await app.ask1()));
    expect([r.status, r.body.includes("Ask to join")]).toEqual([403, true]);
    expect((await app.ask("/sign-in", { post: { ask: true } })).json()).toMatchObject({ ok: true, waits: "google" });
    store.setAsking(false);
    const other = new AppWindow();
    await other.ask("/sign-in", { post: { code: invite("Linker") } });
    there.is = { sub: "app-3", id: 9003, email: "link@example.com", login: "link", verified: true };
    const done = await other.code(await outside(await other.ask1({ link: true })));
    expect([done.status, done.body.includes("Add link@example.com to Linker?")]).toEqual([200, true]);
    expect(store.accounts().some((a) => a.person === "Linker")).toBe(false);
    expect((await other.ask("/sign-in", { post: { add: true } })).json()).toMatchObject({ ok: true, title: "Google added" });
    expect(store.accounts().filter((a) => a.person === "Linker").map((a) => a.name)).toEqual(["link@example.com"]);
  });
  it("a browser is sent to the service as before, and where no service is set up there is no way for the app", async () => {
    expect(String((await new Browser().start("google")).json()["to"])).toContain("/google/authorize");
    settings.set("google", undefined);
    settings.set("github", undefined);
    expect((await new Browser().ask("/sign-in/app")).status).toBe(401);
    expect((await new AppWindow().code("x")).status).toBe(401);
  });
});
