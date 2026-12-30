/**
 * Google and GitHub as the tests need them (Q0106): one small server on this computer that speaks their part of the flow,
 * checks what Qixi sends as they do, and can be told to answer wrongly. Nothing outside the tests imports it.
 */
import { createHash, generateKeyPairSync, type JsonWebKey, randomBytes, sign } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Endpoints } from "./services.ts";

export const GOOGLE_APP = { id: "made-up-1.apps.googleusercontent.com", secret: "made-up-secret-of-google" };
export const GITHUB_APP = { id: "Iv1.madeup0000", secret: "made-up-secret-of-github" };
/** One dot, a PNG. */
export const PICTURE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
type Claims = Record<string, unknown>;

const pair = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
export const jwt = (head: Claims, claims: Claims, key: Parameters<typeof sign>[2] | undefined): string => {
  const text = [head, claims].map((x) => Buffer.from(JSON.stringify(x)).toString("base64url")).join(".");
  return `${text}.${key ? sign("RSA-SHA256", Buffer.from(text), key).toString("base64url") : ""}`;
};

export interface StandIn {
  endpoints: Endpoints;
  /** Who is signed in there: whoever goes there next. */
  is: { sub: string; email: string; verified: boolean; id: unknown; login: string };
  /** What the ID token says instead. */
  claims: Claims;
  /** The whole token instead. */
  token: ((claims: Claims, good: { kid: string; key: ReturnType<typeof pair>["privateKey"] }) => string) | undefined;
  /** An answer instead, by path. */
  instead: Record<string, { status?: number; body?: string; headers?: Record<string, string> }>;
  /** What it was asked, and with what. */
  asked: { path: string; form: Record<string, string>; authorization?: string }[];
  /** Which of the secrets, codes and tokens made here so far a text holds (an ID token's parts too): none ever should. */
  leaked(text: string): string[];
  /** As a browser with somebody signed in there: goes to `to`, says yes, and is sent back to this address. */
  yes(to: string): string;
  newKey(): void;
  now: () => number;
  reset(): void;
  close(): void;
}

export async function standInServices(): Promise<StandIn> {
  let key = pair(), kid = "key-1";
  const codes = new Map<string, { q: URLSearchParams; who: StandIn["is"]; service: string }>(), tokens = new Map<string, StandIn["is"]>();
  /** What must stay between Qixi and the services: every value itself, with the name of what it is. */
  const given = new Map<string, string>([[GOOGLE_APP.secret, "Google's client secret"], [GITHUB_APP.secret, "GitHub's client secret"]]);
  const give = (what: string, value: string): string => {
    given.set(value, what);
    return value;
  };
  const first = { sub: "1001", email: "mei@example.com", verified: true, id: 2002, login: "mei-hub" };
  const http: Server = createServer((req, res) => void (async () => {
    const u = new URL(req.url!, base);
    let raw = "";
    for await (const c of req) raw += c;
    const form = Object.fromEntries(new URLSearchParams(raw));
    // The picture is fetched in the background: not part of what a sign-in asks.
    if (u.pathname !== "/github/picture") s.asked.push({ path: u.pathname, form, ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}) });
    const say = (body: unknown, status = 200, headers: Record<string, string> = {}) => res.writeHead(status, { "content-type": "application/json", ...headers }).end(typeof body === "string" ? body : JSON.stringify(body));
    const other = s.instead[u.pathname];
    if (other) return say(other.body ?? "{}", other.status ?? 200, other.headers);
    // A browser really goes there (the browser test): whoever is signed in there says yes.
    if (u.pathname.endsWith("/authorize")) return res.writeHead(302, { location: s.yes(u.href) }).end();
    if (u.pathname === "/google/about") return say({ issuer: "https://accounts.google.com", authorization_endpoint: `${base}/google/authorize`, token_endpoint: `${base}/google/token`, jwks_uri: `${base}/google/keys` }, 200, { "cache-control": "public, max-age=3600" });
    if (u.pathname === "/google/keys") return say({ keys: [{ ...(key.publicKey.export({ format: "jwk" }) as JsonWebKey), kid, use: "sig", alg: "RS256" }] }, 200, { "cache-control": "public, max-age=3600" });
    if (u.pathname === "/github/user") {
      const who = tokens.get(/^Bearer (.*)$/.exec(req.headers.authorization ?? "")?.[1] ?? "");
      return who ? say({ id: who.id, login: who.login, avatar_url: `${base}/github/picture?v=4`, name: "Somebody", email: "public@example.com" }) : say({ message: "Bad credentials" }, 401);
    }
    if (u.pathname === "/github/picture") return res.writeHead(200, { "content-type": "image/png" }).end(PICTURE);
    const service = u.pathname.split("/")[1]!, app = service === "google" ? GOOGLE_APP : GITHUB_APP, c = codes.get(form["code"] ?? "");
    const no = (error: string) => say({ error, error_description: `about ${form["client_secret"]}` }, service === "google" ? 400 : 200);
    if (req.method !== "POST" || !/\/token$/.test(u.pathname)) return say("{}", 404);
    if (form["client_id"] !== app.id || form["client_secret"] !== app.secret) return no("invalid_client");
    codes.delete(form["code"] ?? "");
    if (!c || c.service !== service || form["grant_type"] !== "authorization_code" || form["redirect_uri"] !== c.q.get("redirect_uri")) return no("invalid_grant");
    if (c.q.get("code_challenge_method") !== "S256" || createHash("sha256").update(form["code_verifier"] ?? "").digest("base64url") !== c.q.get("code_challenge")) return no("invalid_grant");
    if (service === "github") {
      const t = give("GitHub's token", `made-up-github-token-${randomBytes(12).toString("hex")}`);
      tokens.set(t, c.who);
      return say({ access_token: t, scope: "", token_type: "bearer" });
    }
    const now = Math.floor(s.now() / 1000);
    const claims = { iss: "https://accounts.google.com", aud: app.id, azp: app.id, sub: c.who.sub, email: c.who.email, email_verified: c.who.verified, nonce: c.q.get("nonce"), iat: now, exp: now + 3600, ...s.claims };
    const id = give("Google's ID token", s.token ? s.token(claims, { kid, key: key.privateKey }) : jwt({ alg: "RS256", kid, typ: "JWT" }, claims, key.privateKey));
    for (const p of id.split(".").slice(1)) if (p.length > 20) give("a part of Google's ID token", p);
    return say({ access_token: give("Google's token", `made-up-google-token-${randomBytes(12).toString("hex")}`), token_type: "Bearer", expires_in: 3599, scope: "openid email", id_token: id });
  })());
  await new Promise<void>((ok) => http.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  const s: StandIn = {
    endpoints: { google: { discovery: `${base}/google/about` }, github: { authorize: `${base}/github/authorize`, token: `${base}/github/token`, user: `${base}/github/user`, pictures: base } },
    is: { ...first }, claims: {}, token: undefined, instead: {}, asked: [], now: Date.now,
    yes(to) {
      const u = new URL(to), code = give("a code", randomBytes(12).toString("hex")), back = new URL(u.searchParams.get("redirect_uri")!);
      codes.set(code, { q: u.searchParams, who: { ...s.is }, service: u.pathname.split("/")[1]! });
      back.searchParams.set("code", code);
      back.searchParams.set("state", u.searchParams.get("state")!);
      if (u.pathname.startsWith("/google")) back.searchParams.set("iss", "https://accounts.google.com");
      return back.href;
    },
    leaked: (text) => [...given].filter(([value]) => text.includes(value)).map(([, what]) => what),
    newKey() {
      key = pair();
      kid = "key-2";
    },
    reset() {
      Object.assign(s, { is: { ...first }, claims: {}, token: undefined, instead: {}, now: Date.now });
      s.asked.length = 0;
    },
    close: () => void http.close(),
  };
  return s;
}
