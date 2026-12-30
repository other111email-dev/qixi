/**
 * Signing in with Google or GitHub (Q0106): who somebody is. Whether they may come in, and what they may do, is only ever
 * said here (store.ts), never by the service.
 *
 * The authorization code flow, as the services describe it (read 2026-12-26):
 *   Google  https://developers.google.com/identity/openid-connect/openid-connect
 *   GitHub  https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps
 *
 * `start` gives the service's address to go to and a sealed cookie; `finish` takes what the browser brings back.
 *  - The cookie holds the flow (state, nonce, PKCE's secret, what it is for), encrypted with a key only this run of the
 *    server knows. So a flow belongs to the browser that began it, and a flood of started ones fills no memory.
 *  - A flow ends after FLOW_MS and works once.
 *  - The return address comes from QIXI_PUBLIC_URL and is another one for each service, so an answer of one is never taken
 *    for the other's.
 *  - The service's tokens are used here and dropped. Its e-mail address or handle is kept to be read, never compared.
 *
 * The id and secret of the owner's app are in `<config>/sign-in-with.json` (0600), written by `zhinu people sign-in-with`
 * and read again when it changes. A file others can read isn't used. No file: none of this is there.
 *
 * Another service: a line in SIGN_IN_SERVICES (core) and an entry in SERVICES.
 */
import { createCipheriv, createDecipheriv, createHash, createPublicKey, type JsonWebKey, randomBytes, timingSafeEqual, verify } from "node:crypto";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { SERVICE_NAME, SIGN_IN_SERVICES, type SignInService } from "@zhinu/core";
import { z } from "zod";
import { type ServiceAccount, writeSecret } from "./accounts.ts";
import { GITHUB_PICTURES, pictureUrl } from "./pictures.ts";

/** Choices, not measurements: time to choose an account and type a password. GitHub's own code lasts ten minutes too. */
export const FLOW_MS = 10 * 60_000;
/** From the phone's browser back into the app: one tap. A choice too. */
export const APP_BACK_MS = 2 * 60_000;
const ANSWER_MS = 10_000, ANSWER_MAX = 256 * 1024;
/** Questions to one service going on at once: more are told to try again. Finished flows remembered: then the oldest goes. */
const ASKING_MAX = 20, USED_MAX = 20_000;

// ---- the owner's settings ----

const App = z.object({ id: z.string().min(1), secret: z.string().min(1) });
const Settings = z.object({ schemaVersion: z.literal(1), services: z.partialRecord(z.enum(SIGN_IN_SERVICES), App) });
type App = z.infer<typeof App>;

export class ServiceSettings {
  private readonly dir: string;
  private readonly file: string;
  private stamp = "";
  private data: z.infer<typeof Settings>["services"] = {};
  private warned = "";
  constructor(configDir = process.env["ZHINU_CONFIG_DIR"] ?? join(homedir(), ".config", "zhinu")) {
    this.dir = configDir;
    this.file = join(configDir, "sign-in-with.json");
  }

  private read(): typeof this.data {
    let stamp = "";
    try {
      const s = statSync(this.file, { bigint: true });
      stamp = `${s.ino} ${s.mode} ${s.size} ${s.mtimeNs} ${s.ctimeNs}`;
      if (stamp === this.stamp) return this.data;
      if (process.platform !== "win32" && s.mode & 0o077n) throw new Error(`others on this computer can read it. Make new secrets at the services, then set it up again`);
      this.data = Settings.parse(JSON.parse(readFileSync(this.file, "utf8"))).services;
    } catch (e) {
      this.data = {};
      // Never the parser's words: they can quote the file.
      const why = (e as NodeJS.ErrnoException).code === "ENOENT" ? "" : e instanceof SyntaxError || e instanceof z.ZodError ? "it isn't such a file" : (e as Error).message;
      if (why && why !== this.warned) console.error(`Qixi sign-in: ${this.file} isn't used: ${why}`);
      this.warned = why;
    }
    this.stamp = stamp;
    return this.data;
  }

  on(): SignInService[] {
    const d = this.read();
    return SIGN_IN_SERVICES.filter((s) => d[s]);
  }
  app(service: SignInService): App | undefined {
    return this.read()[service];
  }

  set(service: SignInService, app: App | undefined): void {
    if (app) {
      const google = /^[\w-]+\.apps\.googleusercontent\.com$/;
      if (service === "google" ? !google.test(app.id) : !/^[\w.-]{10,80}$/.test(app.id)) throw new Error(`That isn't a client id of ${SERVICE_NAME[service]}'s${service === "google" ? ": it ends in .apps.googleusercontent.com" : ""}`);
      if (!/^[\x21-\x7e]{16,256}$/.test(app.secret) || google.test(app.secret) || app.secret === app.id) throw new Error("That isn't a client secret. Copy it again; nothing was changed");
    }
    const had = this.read();
    // What can't be read isn't written over: it may hold the other service's.
    if (this.warned) throw new Error(`${this.file} isn't used: ${this.warned}. Remove it first`);
    mkdirSync(this.dir, { recursive: true });
    const { [service]: _, ...rest } = had;
    writeSecret(this.file, { schemaVersion: 1, services: app ? { ...rest, [service]: app } : rest });
  }
}

// ---- the services ----

/** What went wrong, for the person; `log` for the owner, never with a value from a person or a secret. */
export class SignInFault extends Error {
  readonly log: string | undefined;
  /** What counts as the same in the log: `log` itself, unless its words can be anybody's. */
  readonly kind: string | undefined;
  constructor(text: string, log?: string, kind = log) {
    super(text);
    this.log = log;
    this.kind = kind;
  }
}
/** How long a browser that waits for the owner may ask how it stands (Q0110, point 12). The page itself stops sooner. */
export const WAIT_MS = 24 * 3600_000;
export const NOT_THIS_APP = "This took too long, was used already, or began in another app. Go back to Qixi and start again.";
export const START_AGAIN = "This took too long, was used already, or began in another browser. Start again.";
const bad = (service: SignInService, log: string, kind = log) => new SignInFault(`${SERVICE_NAME[service]} couldn't say who you are. Try again, or use a link from the server admin.`, `${SERVICE_NAME[service]}: ${log}`, `${SERVICE_NAME[service]}: ${kind}`);

/** Where the services answer. Google's page says to take everything else from its discovery document. */
export interface Endpoints {
  google: { discovery: string };
  github: { authorize: string; token: string; user: string; pictures: string };
}
export const ENDPOINTS: Endpoints = {
  google: { discovery: "https://accounts.google.com/.well-known/openid-configuration" },
  github: { authorize: "https://github.com/login/oauth/authorize", token: "https://github.com/login/oauth/access_token", user: "https://api.github.com/user", pictures: GITHUB_PICTURES },
};
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

type Json = Record<string, unknown>;
interface Tools {
  ends: Endpoints;
  now: () => number;
  get(service: SignInService, url: string, init?: RequestInit): Promise<{ body: Json; keep: number }>;
  google: { about?: { body: Json; until: number }; keys?: { body: Json; until: number } };
}
interface Service {
  authorize(t: Tools): Promise<string>;
  /** Asked for beside the usual parameters. */
  ask(nonce: string): Record<string, string>;
  token(t: Tools): Promise<string>;
  /** Who the tokens are of. */
  who(tokens: Json, app: App, nonce: string, t: Tools): Promise<ServiceAccount>;
}

/** To be read in Settings: one line, no invisible characters. */
const readable = (s: unknown): { name?: string } => {
  const name = typeof s === "string" ? s.replace(/[^\p{L}\p{M}\p{N}\p{P}\p{S} ]/gu, "").trim().slice(0, 254) : "";
  return name ? { name } : {};
};

async function googleAbout(t: Tools): Promise<Json> {
  const had = t.google.about;
  if (had && had.until > t.now()) return had.body;
  const url = t.ends.google.discovery, { body, keep } = await t.get("google", url);
  if (!GOOGLE_ISSUERS.includes(String(body["issuer"]))) throw bad("google", "its discovery document names another issuer");
  for (const k of ["authorization_endpoint", "token_endpoint", "jwks_uri"]) {
    if (!URL.canParse(String(body[k])) || new URL(String(body[k])).protocol !== new URL(url).protocol) throw bad("google", `its discovery document has no ${k}`);
  }
  t.google.about = { body, until: t.now() + keep };
  return body;
}

async function googleKey(kid: string, t: Tools): Promise<JsonWebKey | undefined> {
  const find = (b: Json) => (Array.isArray(b["keys"]) ? (b["keys"] as (JsonWebKey & { kid?: string; use?: string })[]).find((k) => k?.kid === kid && k.kty === "RSA" && (k.use ?? "sig") === "sig") : undefined);
  const had = t.google.keys, k = had && had.until > t.now() ? find(had.body) : undefined;
  if (k) return k;
  // Not there: they were changed since.
  const { body, keep } = await t.get("google", String((await googleAbout(t))["jwks_uri"]));
  t.google.keys = { body, until: t.now() + keep };
  return find(body);
}

const part = (s: string): Json => {
  const v = JSON.parse(Buffer.from(s, "base64url").toString("utf8")) as unknown;
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("not an object");
  return v as Json;
};

/** Google's page, "Validate an ID token": signature, iss, aud, exp; and the nonce of this very flow. */
async function googleWho(tokens: Json, app: App, nonce: string, t: Tools): Promise<ServiceAccount> {
  const parts = String(tokens["id_token"] ?? "").split(".");
  let head: Json, claims: Json;
  try {
    if (parts.length !== 3 || parts.some((p) => !/^[\w-]+$/.test(p))) throw new Error();
    [head, claims] = [part(parts[0]!), part(parts[1]!)];
  } catch {
    throw bad("google", "no readable ID token came");
  }
  // The one way Google signs (its discovery document). What the token itself says never picks another.
  if (head["alg"] !== "RS256" || typeof head["kid"] !== "string" || "crit" in head) throw bad("google", "the ID token isn't signed as Google does");
  const jwk = await googleKey(head["kid"], t);
  let signed = false;
  try {
    signed = !!jwk && verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(parts[2]!, "base64url"));
  } catch {
    /* a key that isn't one */
  }
  if (!signed) throw bad("google", "the ID token's signature is wrong");
  if (!GOOGLE_ISSUERS.includes(claims["iss"] as string)) throw bad("google", "the ID token has another issuer");
  if (claims["aud"] !== app.id || (claims["azp"] !== undefined && claims["azp"] !== app.id)) throw bad("google", "the ID token is for another app");
  if (typeof claims["exp"] !== "number" || !(claims["exp"] * 1000 > t.now())) throw bad("google", "the ID token has ended (is this computer's clock right?)");
  if (!same(claims["nonce"], nonce)) throw bad("google", "the ID token is another sign-in's");
  const sub = claims["sub"];
  if (typeof sub !== "string" || !/^[\x21-\x7e]{1,255}$/.test(sub)) throw bad("google", "the ID token names nobody");
  // An address nobody has shown to be theirs isn't even shown.
  return { service: "google", sub, ...(claims["email_verified"] === true ? readable(claims["email"]) : {}) };
}

const SERVICES: Record<SignInService, Service> = {
  google: {
    authorize: async (t) => String((await googleAbout(t))["authorization_endpoint"]),
    token: async (t) => String((await googleAbout(t))["token_endpoint"]),
    // The address is only so that the owner can tell whose account it is. Neither name nor picture is asked for.
    ask: (nonce) => ({ scope: "openid email", nonce }),
    who: googleWho,
  },
  github: {
    authorize: async (t) => t.ends.github.authorize,
    token: async (t) => t.ends.github.token,
    // No scope: only what is public about the account.
    ask: () => ({}),
    who: async (tokens, _app, _nonce, t) => {
      const token = tokens["access_token"];
      if (typeof token !== "string" || !/^[\x21-\x7e]+$/.test(token)) throw bad("github", "no token came");
      const { body } = await t.get("github", t.ends.github.user, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" } });
      // "Will never change for the user or be used to point to a different user" (GitHub's best practices); the handle can.
      if (!Number.isSafeInteger(body["id"]) || (body["id"] as number) <= 0) throw bad("github", "it named nobody");
      const picture = pictureUrl(body["avatar_url"], t.ends.github.pictures);
      return { service: "github", sub: String(body["id"]), ...readable(body["login"]), ...(picture ? { picture } : {}) };
    },
  },
};

// ---- the flow ----

export type Purpose =
  /** Sign in as whoever has this account linked. `was`: the entry this browser had (Q0290). */
  | { for: "signIn"; was?: string }
  /** Use an invitation, and link the account. */
  | { for: "invite"; code: string; was?: string }
  /** Link the account for the person of a browser that is signed in. */
  | { for: "link"; device: string }
  /** For the phone's app (Q0180), which waits meanwhile: what is said here goes back to it, and does `then` there. */
  | { for: "app"; id: string; then: Exclude<Purpose, { for: "app" }> };
/** What the app's window began: the browser beside it carries `ask`, only the app has the cookie with the same id. */
interface AppAsk { id: string; service: SignInService; then: Exclude<Purpose, { for: "app" }>; until: number }
/** An account that its person has yet to say yes to, in the app. */
export interface AccountToAdd { account: ServiceAccount; then: Exclude<AppAsk["then"], { for: "signIn" }> }
interface AppBack { id: string; account: ServiceAccount; then: AppAsk["then"]; until: number }
interface Flow {
  id: string;
  service: SignInService;
  state: string;
  nonce: string;
  verifier: string;
  until: number;
  purpose: Purpose;
}

/** A parameter that is there once: said twice, it is nobody's to pick from. */
const one = (q: URLSearchParams, k: string) => (q.getAll(k).length === 1 ? q.get(k)! : undefined);
/** The code of an answer that isn't an error. */
const codeOf = (q: URLSearchParams) => {
  const c = q.has("error") ? undefined : one(q, "code");
  return c && c.length <= 2048 ? c : undefined;
};
const random = () => randomBytes(32).toString("base64url");
const same = (a: unknown, b: string) => typeof a === "string" && a.length === b.length && timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
export const isService = (s: unknown): s is SignInService => SIGN_IN_SERVICES.includes(s as SignInService);
type Sealed = "add" | "flow" | "account" | "wait" | "app" | "appAsk" | "appBack";
/** Where a service sends the browser back to: what the owner enters there. */
export const returnAddress = (origin: string, service: SignInService): string => `${origin}/sign-in/${service}`;

export class SignInWith {
  readonly settings: ServiceSettings;
  private readonly origin: string;
  private readonly key = randomBytes(32);
  /** Flows that came back, until they would have ended anyway. */
  private readonly used = new Map<string, number>();
  private readonly asking: Record<SignInService, number> = { google: 0, github: 0 };
  private readonly tools: Tools;

  constructor(o: { origin: string; settings?: ServiceSettings; endpoints?: Endpoints; now?: () => number }) {
    this.origin = o.origin;
    this.settings = o.settings ?? new ServiceSettings();
    this.tools = { ends: o.endpoints ?? ENDPOINTS, now: o.now ?? Date.now, get: (s, url, init) => this.get(s, url, init), google: {} };
  }

  private app(service: SignInService): App {
    const app = this.settings.app(service);
    if (!app) throw new SignInFault(`This Qixi doesn't offer signing in with ${SERVICE_NAME[service]}.`);
    return app;
  }

  /** The service's address for this browser, and the cookie that says that it began here. */
  async start(service: SignInService, purpose: Purpose): Promise<{ to: string; cookie: string }> {
    const app = this.app(service), s = SERVICES[service];
    const flow: Flow = { id: random(), service, state: random(), nonce: random(), verifier: random(), until: this.tools.now() + FLOW_MS, purpose };
    const to = new URL(await s.authorize(this.tools));
    const ask = {
      response_type: "code", client_id: app.id, redirect_uri: returnAddress(this.origin, service), state: flow.state,
      code_challenge: createHash("sha256").update(flow.verifier).digest("base64url"), code_challenge_method: "S256",
      // Which account is asked each time: on a shared computer the one signed in there may be somebody else's.
      prompt: "select_account", ...s.ask(flow.nonce),
    };
    for (const [k, v] of Object.entries(ask)) to.searchParams.set(k, v);
    return { to: to.href, cookie: this.seal(flow, "flow") };
  }

  // ---- the phone's app (Q0180) ----
  // Google refuses its sign-in inside an app, so the phone's own browser does it, and tells the app who it was by a code.
  // The app has a cookie that never leaves it; the code is good only together with it, once, for two minutes. So a code
  // that somebody else reads, or a sign-in that somebody else began and sent on, signs nobody in anywhere. Unless the app
  // shows that somebody's server and gives it the code: so the way back says whose code it is, from QIXI_PUBLIC_URL and never
  // from a request, and the app gives it to no other server.

  /** This server's public address; without one nothing is handed to the app. */
  private whose(): string {
    if (!/^https:\/\/[^/?#]+$/.test(this.origin)) throw new SignInFault("This Qixi has no public address set, so the app can't sign in with an account here. Use a link from the server admin.", "no public address (QIXI_PUBLIC_URL) for the app's sign-in");
    return this.origin;
  }

  /** What the browser is to be opened with, and the cookie for the app. Neither says anything readable. */
  startForApp(service: SignInService, then: AppAsk["then"]): { ask: string; cookie: string } {
    this.app(service);
    this.whose();
    const id = random(), until = this.tools.now() + FLOW_MS;
    return { ask: this.seal({ id, service, then, until } satisfies AppAsk, "appAsk"), cookie: this.seal({ id, until }, "app") };
  }
  /** The phone's browser goes on to the service with what the app gave it. */
  async startAsApp(ask: string): Promise<{ to: string; cookie: string }> {
    const a = this.open<AppAsk>(ask, "appAsk");
    // Once: a further try needs the app again, which counts there.
    const mark = a && `ask ${a.id}`;
    if (!a || !mark || a.until <= this.tools.now() || this.used.has(mark)) throw new SignInFault(NOT_THIS_APP);
    this.use(mark, a.until);
    return this.start(a.service, { for: "app", id: a.id, then: a.then });
  }
  /** For the app: whose code it is, and the code, which says who it was, readable to this server only. */
  passForApp(account: ServiceAccount, p: Extract<Purpose, { for: "app" }>): { of: string; pass: string } {
    return { of: this.whose(), pass: this.seal({ id: p.id, account, then: p.then, until: this.tools.now() + APP_BACK_MS } satisfies AppBack, "appBack") };
  }
  private appBack(q: URLSearchParams, cookie: string | undefined): (AppBack & { over: number }) | undefined {
    const now = this.tools.now(), mine = this.open<{ id: string; until: number }>(cookie, "app"), back = this.open<AppBack>(one(q, "code"), "appBack");
    return mine && back && mine.until > now && back.until > now && same(back.id, mine.id) && !this.used.has(back.id) ? { ...back, over: mine.until } : undefined;
  }
  expectsApp(q: URLSearchParams, cookie: string | undefined): boolean {
    return !!this.appBack(q, cookie);
  }
  /** As `finish`, in the app's window. */
  finishInApp(q: URLSearchParams, cookie: string | undefined): { account: ServiceAccount; purpose: Purpose } {
    const back = this.appBack(q, cookie);
    if (!back) throw new SignInFault(NOT_THIS_APP);
    this.app(back.account.service);
    this.use(back.id, back.over);
    return { account: back.account, purpose: back.then };
  }

  /**
   * Once for each flow. Never refused for being many: whoever filled this would lock everybody out. For a flow that is
   * forgotten early, a replay needs the browser's cookie, which the answer took away, and the service takes a code once.
   */
  private use(id: string, until: number): void {
    const now = this.tools.now();
    for (const [i, u] of this.used) if (u <= now) this.used.delete(i);
    if (this.used.size >= USED_MAX) this.used.delete(this.used.keys().next().value!);
    this.used.set(id, until);
  }

  /** The flow this browser began here, if this is its answer: right state, in time, the first one. */
  private flow(service: SignInService, q: URLSearchParams, cookie: string | undefined): Flow | undefined {
    const flow = this.open<Flow>(cookie, "flow");
    return flow && flow.service === service && flow.until > this.tools.now() && same(one(q, "state"), flow.state) && !this.used.has(flow.id) ? flow : undefined;
  }
  /** Whether `finish` would ask the service with it: once for each flow. An answer with an error isn't remembered, so it counts for the address like a stranger's. */
  expects(service: SignInService, q: URLSearchParams, cookie: string | undefined): boolean {
    return !!codeOf(q) && !!this.flow(service, q, cookie);
  }

  /** Who came back, and for what. Everything about the browser and the flow is checked before the service is asked anything. */
  async finish(service: SignInService, q: URLSearchParams, cookie: string | undefined): Promise<{ account: ServiceAccount; purpose: Purpose }> {
    const app = this.app(service), flow = this.flow(service, q, cookie);
    if (!flow) throw new SignInFault(START_AGAIN);
    const given = codeOf(q);
    // One that came back with an error asks the service nothing and isn't remembered.
    if (given) this.use(flow.id, flow.until);
    // RFC 9207: whose answer it is, where the service says so (Google does).
    if (q.has("iss") && service === "google" && !GOOGLE_ISSUERS.includes(one(q, "iss") ?? "")) throw bad(service, "the answer is another service's");
    if (q.has("error")) {
      if (one(q, "error") === "access_denied") throw new SignInFault(`You didn't allow it at ${SERVICE_NAME[service]}, so nothing was changed.`);
      throw bad(service, `it refused: ${code(one(q, "error"))}`, "came back with an error");
    }
    if (!given) throw bad(service, "it sent no code");
    const s = SERVICES[service];
    const body = new URLSearchParams({ grant_type: "authorization_code", code: given, client_id: app.id, client_secret: app.secret, redirect_uri: returnAddress(this.origin, service), code_verifier: flow.verifier });
    const { body: tokens } = await this.get(service, await s.token(this.tools), { method: "POST", headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" }, body });
    return { account: await s.who(tokens, app, flow.nonce, this.tools), purpose: flow.purpose };
  }

  /** One question to a service: no redirect followed, an end to the time and the size, and its error by its short name only. */
  private async get(service: SignInService, url: string, init: RequestInit = {}): Promise<{ body: Json; keep: number }> {
    if (this.asking[service] >= ASKING_MAX) throw new SignInFault("Too many people are signing in just now. Try again in a moment.", "too many sign-ins at once");
    this.asking[service]++;
    try {
      let r: Response, text = "";
      try {
        r = await fetch(url, { ...init, headers: { "user-agent": "Qixi", accept: "application/json", ...(init.headers as Record<string, string>) }, redirect: "error", signal: AbortSignal.timeout(ANSWER_MS) });
        const read = new TextDecoder();
        let size = 0;
        for await (const c of r.body ?? []) {
          if ((size += c.length) > ANSWER_MAX) throw new Error("too long");
          text += read.decode(c, { stream: true });
        }
      } catch {
        throw new SignInFault(`${SERVICE_NAME[service]} didn't answer. Try again, or use a link from the server admin.`, `${SERVICE_NAME[service]} (${new URL(url).host}) didn't answer`);
      }
      let body: Json | undefined;
      try {
        body = JSON.parse(text) as Json;
      } catch {
        /* said below */
      }
      // GitHub says an error with status 200.
      if (!r.ok || !body || typeof body !== "object" || body["error"]) throw bad(service, `${new URL(url).host} answered ${r.status}${body?.["error"] ? `, ${code(body["error"])}` : ""}`);
      const age = Number(/max-age=(\d{1,9})/.exec(r.headers.get("cache-control") ?? "")?.[1] ?? 0);
      return { body, keep: Math.min(age, 86_400) * 1000 };
    } finally {
      this.asking[service]--;
    }
  }

  /** For the cookie of a browser whose account is nobody's here, and which may ask to join (Q0110): whose click it is then. */
  sealAccount(account: ServiceAccount): string {
    return this.seal({ account, until: this.tools.now() + FLOW_MS }, "account");
  }
  openAccount(cookie: string | undefined): ServiceAccount | undefined {
    const a = this.open<{ account: ServiceAccount; until: number }>(cookie, "account");
    return a && a.until > this.tools.now() ? a.account : undefined;
  }

  /**
   * For the app's cookie before an account becomes somebody's (Q0180): the phone's browser said whose account it was, and
   * that program could have put in another one. So the person sees it in the app and says yes there.
   */
  sealAdd(add: AccountToAdd): string {
    return this.seal({ ...add, until: this.tools.now() + FLOW_MS }, "add");
  }
  openAdd(cookie: string | undefined): AccountToAdd | undefined {
    const a = this.open<AccountToAdd & { until: number }>(cookie, "add");
    return a && a.until > this.tools.now() ? { account: a.account, then: a.then } : undefined;
  }

  /** For the cookie of a browser that asked to join, or came back while its account waits: which request it may ask about (Q0110, point 12). It signs nobody in. */
  sealWait(account: ServiceAccount, ask: string): string {
    return this.seal({ account, ask, until: this.tools.now() + WAIT_MS }, "wait");
  }
  openWait(cookie: string | undefined): { account: ServiceAccount; ask: string } | undefined {
    const w = this.open<{ account: ServiceAccount; ask: string; until: number }>(cookie, "wait");
    return w && w.until > this.tools.now() ? { account: w.account, ask: w.ask } : undefined;
  }

  /** `what` is sealed in, so one kind is never taken for the other. */
  private seal(value: object, what: Sealed): string {
    const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", this.key, iv).setAAD(Buffer.from(what));
    return Buffer.concat([iv, c.update(JSON.stringify(value), "utf8"), c.final(), c.getAuthTag()]).toString("base64url");
  }
  private open<T>(cookie: string | undefined, what: Sealed): T | undefined {
    if (!cookie || cookie.length > 4096) return undefined;
    try {
      const b = Buffer.from(cookie, "base64url"), d = createDecipheriv("aes-256-gcm", this.key, b.subarray(0, 12), { authTagLength: 16 });
      d.setAAD(Buffer.from(what)).setAuthTag(b.subarray(-16));
      return JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString("utf8")) as T;
    } catch {
      return undefined;
    }
  }
}

/** A service's error by its name ("invalid_client"), as far as it is one. */
const code = (e: unknown) => (typeof e === "string" && /^\w{1,60}$/.test(e) ? e : "no reason given");
