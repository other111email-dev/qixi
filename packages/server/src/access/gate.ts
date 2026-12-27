/**
 * The gate (Q0058): in front of every request and WebSocket of the session's server, whoever serves the pages (the
 * Qixi server, either app's Vite dev server, the desktop app). It says who a request is from, or answers it itself:
 *
 *  - sign-in off (the default in a source checkout): this computer is its owner without signing in, as before (D0076);
 *    a phone on the Wi-Fi (ZHINU_LAN=1, D0145) needs a signed-in device's cookie;
 *  - sign-in on: everyone needs one, this computer's browser too; a program of the same account (the MCP bridge) shows
 *    the token in `server.json` (0600) instead;
 *  - a program of a person's own shows a key they made for it, and gets /mcp and /rpc with it, never more than an editor;
 *  - a request a reverse proxy passed on is never "this computer" (local.ts);
 *  - someone who isn't signed in gets the sign-in page and nothing else: no page bundle, no dev source, no API;
 *  - what someone not signed in asks for is counted for each address (Q0104, before-sign-in.ts);
 *  - in server mode (Q0059) only under the public name in the server's settings, over https; any other Host gets 421.
 *
 * It wraps the server's `emit`, so it runs before every listener, also ones added before or after it (Vite's).
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { realpathSync } from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { join, relative, sep } from "node:path";
import type { Duplex } from "node:stream";
import type { AccessLevel } from "@zhinu/core";
import { BeforeSignIn } from "./before-sign-in.ts";
import { fromLoopback, isLocal, localHost, localOrigin, proxied, sameOrigin } from "./local.ts";
import { pagePolicy, signInPage } from "./page.ts";
import { sharedKbPath } from "./methods.ts";
import { chatFilesOf } from "../chat-privacy.ts";
import { hostName, type ServerMode } from "./server-mode.ts";
import { AccessStore, DEVICE_DAYS, type Named } from "./store.ts";

/** Who a request or connection is from. */
export interface Access {
  via: "open" | "device" | "program" | "key";
  /** The signed-in device (via "device"), or the program with a key of a person's own (via "key"). */
  device?: string;
}

/** What an access may do now: read at every call, so a removed device or a changed level counts at once. */
export interface Standing {
  level: AccessLevel;
  /** The person, when the server knows it (a device's). */
  person?: string;
}

/** The access of each request that passed a gate (one per server; the API's handlers ask by request). */
const passed = new WeakMap<IncomingMessage, { access: Access; gate: Gate }>();

/** Who this request is from, for a handler behind a gate. Without a gate: only this computer, under its own name. */
export function requestAccess(req: IncomingMessage): { access: Access; standing: Standing; signIn: boolean; /** Whose what is kept under a name is (store.ts). */ named(person: string): Named } | undefined {
  const p = passed.get(req);
  if (!p) return isLocal(req) && localHost(req.headers.host) ? { access: { via: "open" }, standing: { level: "owner" }, signIn: false, named: (name: string) => ({ name }) } : undefined;
  const standing = p.gate.standing(p.access);
  return standing && { access: p.access, standing, signIn: p.gate.signIn, named: (person: string) => p.gate.store.named(person) };
}

const BODY_MAX = 4096;
/** The sign-in page's few bytes are there at once; a caller that holds them back holds a connection. */
const BODY_MS = 10_000;
/** Connections of devices that ended by time (not by a click) are closed within this. */
const SWEEP_MS = 30_000;

export class Gate {
  readonly signIn: boolean;
  readonly store: AccessStore;
  /** For programs of this account: random for each run, written to `server.json` (0600) by whoever starts the server. */
  readonly programToken = randomBytes(32).toString("base64url");
  /** Server mode (Q0059): the one address people use. */
  readonly server: ServerMode | undefined;
  /** Sent with the gate's own answers (the Qixi server's marks, which scripts read). */
  headers: Record<string, string> = {};
  /** HTTPS on the Wi-Fi is on (lan.ts): its addresses, and its certificate's fingerprint. */
  lan: { port: number; fingerprint: string; addresses: () => string[] } | undefined;
  /** A device may have ended or changed level: look at the open connections (the session sets this). */
  onChange: () => void = () => undefined;
  /** Answers `/mcp` for a program with a key (`@zhinu/mcp/http`, handed in through HostOptions.mcp). */
  programs: ((req: IncomingMessage, res: ServerResponse, access: Access) => void) | undefined;
  private readonly sweep: NodeJS.Timeout;
  private readonly before = new BeforeSignIn();

  constructor(o: { signIn?: boolean; store?: AccessStore; server?: ServerMode | undefined } = {}) {
    if (o.server && o.signIn === false) throw new Error("A Qixi server never runs without sign-in (QIXI_SERVER=1, Q0059)");
    this.server = o.server;
    this.signIn = !!o.signIn || !!o.server;
    this.store = o.store ?? new AccessStore();
    this.store.signInOff = !this.signIn;
    this.store.onChange = () => this.onChange();
    this.sweep = setInterval(() => this.onChange(), SWEEP_MS);
    this.sweep.unref();
  }

  close(): void {
    clearInterval(this.sweep);
  }

  /** Where other devices open this Qixi: the server's public address, or this computer's on the Wi-Fi. */
  addresses(): string[] {
    return this.server ? [this.server.origin] : (this.lan?.addresses() ?? []);
  }

  /** Asked for under a name this Qixi answers people by (any, outside server mode). */
  private named(req: IncomingMessage): boolean {
    return !this.server || hostName(req.headers.host) === this.server.host;
  }

  /** The page asking is this Qixi's own. */
  private ownPage(req: IncomingMessage): boolean {
    return this.server ? req.headers.origin === this.server.origin : sameOrigin(req);
  }

  /** Put it in front of a server. */
  guard(http: Server): void {
    const emit = http.emit.bind(http) as (event: string, ...args: unknown[]) => boolean;
    http.emit = ((event: string, ...args: unknown[]) => {
      if (event === "request" && this.answers(args[0] as IncomingMessage, args[1] as ServerResponse)) return true;
      if (event === "upgrade" && !this.lets(args[0] as IncomingMessage)) {
        this.noUpgrade(args[0] as IncomingMessage, args[1] as Duplex);
        return true;
      }
      // Files of the knowledge base are other people's: a browser takes them as the type said, never as a page it guessed.
      if (event === "request") (args[1] as ServerResponse).setHeader("x-content-type-options", "nosniff");
      return emit(event, ...args);
    }) as Server["emit"];
  }

  /** What an access may do now; undefined: nothing any more (a device removed or ended, or its file broken). */
  standing(a: Access): Standing | undefined {
    if (a.via !== "device" && a.via !== "key") return { level: "owner" };
    try {
      const d = this.store.byDevice(a.device!);
      // A program somewhere else never has the owner's rights, whoever made its key: no terminal, folder or setting.
      return d && { level: a.via === "key" && d.level === "owner" ? "editor" : d.level, person: d.person };
    } catch (e) {
      this.warn(e);
      return undefined;
    }
  }

  private warned = "";
  private warn(e: unknown) {
    const m = (e as Error).message;
    if (m !== this.warned) console.error(`Qixi sign-in: ${(this.warned = m)}`);
  }

  /** Who a request is from, by its connection, cookie or token; undefined: not let in. */
  accessOf(req: IncomingMessage): Access | undefined {
    const known = passed.get(req);
    if (known) return this.standing(known.access) ? known.access : undefined;
    const access = this.find(req);
    if (access) passed.set(req, { access, gate: this });
    return access;
  }

  private find(req: IncomingMessage): Access | undefined {
    if (!this.signIn && isLocal(req)) return localHost(req.headers.host) ? { via: "open" } : undefined;
    // A program here: never a page (a browser sends Origin on a WebSocket) and never through a proxy.
    const bearer = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization ?? "")?.[1];
    if (bearer && this.signIn && !req.headers.origin && this.named(req) && (this.https(req) || isLocal(req))) {
      try {
        const d = this.store.byToken(bearer);
        if (d?.program) {
          this.store.seen(d.device);
          return { via: "key", device: d.device };
        }
      } catch (e) {
        this.warn(e);
        return undefined;
      }
    }
    if (bearer && this.signIn) return fromLoopback(req) && !proxied(req) && !req.headers.origin && (!this.server || localHost(req.headers.host)) && timingSafeEqual(Buffer.from(bearer), Buffer.from(this.programToken)) ? { via: "program" } : undefined;
    if (!this.reachable(req) || !this.named(req)) return undefined;
    const token = this.cookie(req);
    if (!token) return undefined;
    try {
      const d = this.store.byToken(token);
      if (!d || d.program) return undefined;
      this.store.seen(d.device);
      return { via: "device", device: d.device };
    } catch (e) {
      this.warn(e);
      return undefined;
    }
  }

  /** Whether a device can sign in on this connection: sign-in is on, or it is the HTTPS one on the Wi-Fi (D0145). */
  private reachable(req: IncomingMessage): boolean {
    return this.signIn || encrypted(req);
  }

  private https(req: IncomingMessage): boolean {
    // A server's cookies are for https whatever the proxy says or leaves out.
    return !!this.server || encrypted(req) || (fromLoopback(req) && String(req.headers["x-forwarded-proto"] ?? "").split(",")[0]!.trim() === "https");
  }

  /** One cookie per port (browsers share cookies between a host's ports); over https bound to exactly this host. */
  private cookieName(req: IncomingMessage): string {
    const port = /:(\d+)$/.exec(this.server?.host ?? req.headers.host ?? "")?.[1];
    return `${this.https(req) ? "__Host-" : ""}qixi_device${port ? `_${port}` : ""}`;
  }

  private cookie(req: IncomingMessage): string | undefined {
    const name = this.cookieName(req);
    for (const c of (req.headers.cookie ?? "").split(";")) {
      const i = c.indexOf("=");
      if (c.slice(0, i).trim() === name) return c.slice(i + 1).trim();
    }
    return undefined;
  }

  /** An upgrade that may go on: let in, and (a page) from this server's own origin, never another site's. */
  private lets(req: IncomingMessage): boolean {
    const a = this.accessOf(req);
    if (!a || pathOf(req) === undefined) return false;
    if (a.via === "open") return localOrigin(req.headers.origin);
    if (a.via === "key") return pathOf(req) === "/rpc" && !req.headers.origin;
    return a.via === "program" || this.ownPage(req);
  }

  /** A connection that may not be opened: counted like any other request before signing in, and told why. */
  private noUpgrade(req: IncomingMessage, socket: Duplex): void {
    const stranger = !this.accessOf(req), wait = stranger ? this.before.ask(req, "other") : 0;
    const status = wait ? "429 Too Many Requests" : stranger ? "401 Unauthorized" : "403 Forbidden";
    socket.on("error", () => undefined); // the caller may be gone already
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n${wait ? `Retry-After: ${wait}\r\n` : ""}\r\n`, () => socket.destroy());
  }

  /** True when the gate answered the request itself: the sign-in page, or a refusal. */
  answers(req: IncomingMessage, res: ServerResponse): boolean {
    const path = pathOf(req);
    if (path === undefined) {
      this.text(res, 400, "Bad address\n");
      return true;
    }
    if (this.server && !this.named(req)) {
      if (this.accessOf(req)) return false; // a program of this account, at this computer's own address
      const wait = this.before.ask(req, "other");
      if (wait) return this.tooMany(res, wait, false);
      this.text(res, 421, "Refused: this Qixi answers only under its own address\n");
      return true;
    }
    // The proxy says the browser came without https: its cookie wouldn't be sent, and a link would be readable on the way.
    if (this.server && String(req.headers["x-forwarded-proto"] ?? "https").split(",").at(-1)!.trim().toLowerCase() !== "https") {
      this.text(res, 403, "Refused: open this Qixi over https\n");
      return true;
    }
    const rebound = !this.signIn && isLocal(req) && !localHost(req.headers.host);
    const call = path === "/sign-in" && req.method === "POST";
    // The sign-in's calls count for themselves, in signInCall: a link that works is never refused.
    if (!this.accessOf(req) && (!call || rebound)) {
      const wait = this.before.ask(req, "other");
      if (wait) return this.tooMany(res, wait, false);
    }
    if (path === "/sign-in" && !rebound) {
      if (req.method === "POST") void this.signInCall(req, res);
      else this.page(res, 200, this.signIn || encrypted(req) || isLocal(req));
      return true;
    }
    const access = this.accessOf(req);
    // Programs of people's own (Q0081): the one address they have, and nothing else with their key.
    if (path === "/mcp" && this.programs) {
      if (access?.via === "key") this.programs(req, res, access);
      else this.text(res, 401, "Refused: this address is for a program with a key. Make one in Qixi, in the chat's AI list under Claude Code\n");
      return true;
    }
    if (access?.via === "key") {
      this.text(res, 403, "Refused: a program's key opens only /mcp\n");
      return true;
    }
    if (access) return false;
    if (rebound) {
      if (path.startsWith("/api/")) this.json(res, 403, { refused: true });
      else this.text(res, 403, "Refused: Qixi answers only under localhost / 127.0.0.1 on this computer\n");
    } else if (path.startsWith("/api/")) this.json(res, 403, { refused: true, signIn: true });
    else if ((req.method === "GET" || req.method === "HEAD") && !path.startsWith("/kb-file/") && /text\/html/.test(String(req.headers.accept ?? ""))) this.page(res, 401, this.reachable(req));
    else this.text(res, 401, "Sign in to Qixi first: open /sign-in\n");
    return true;
  }

  private tooMany(res: ServerResponse, wait: number, call: boolean): true {
    const more = { "retry-after": String(wait), connection: "close" };
    const why = "Too many requests came from your network just now. Wait a minute, then try again.";
    if (call) this.json(res, 429, { ok: false, again: true, error: why }, more);
    else {
      this.head(res, 429, "text/plain; charset=utf-8", more);
      res.end(`${why}\n`);
    }
    return true;
  }

  private head(res: ServerResponse, status: number, type: string, more: Record<string, string> = {}) {
    // A refusal of a request with a body ends the connection: what the caller still sends isn't read.
    const h = res.req.headers, body = h["transfer-encoding"] !== undefined || Number(h["content-length"] ?? 0) > 0;
    if (status >= 400 && body) more = { connection: "close", ...more };
    res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", ...this.headers, ...more });
  }
  private text(res: ServerResponse, status: number, body: string) {
    this.head(res, status, "text/plain; charset=utf-8");
    res.end(body);
  }
  private json(res: ServerResponse, status: number, body: unknown, more: Record<string, string> = {}) {
    this.head(res, status, "application/json", more);
    res.end(JSON.stringify(body));
  }
  private page(res: ServerResponse, status: number, form: boolean) {
    const nonce = randomBytes(16).toString("base64");
    this.head(res, status, "text/html; charset=utf-8", { "content-security-policy": pagePolicy(nonce), "referrer-policy": "no-referrer" });
    res.end(signInPage({ nonce, form }));
  }

  /**
   * The sign-in page's calls: `{code, look: true}` says who a link is for; `{code}` uses it and sets the cookie. All but a
   * link that works count for the address (Q0104), so a neighbour's flood never keeps somebody with a link out.
   */
  private async signInCall(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const no = (status: number, body: { error?: string } = {}) => {
      const wait = this.accessOf(req) ? 0 : this.before.ask(req, "signIn");
      if (wait) this.tooMany(res, wait, true);
      else this.json(res, status, { ok: false, ...body });
    };
    try {
      // Only from the page itself: another site can't sign a browser in as someone.
      if (!this.ownPage(req) || !/^application\/json\b/.test(req.headers["content-type"] ?? "")) return no(403, { error: "Open the link in the browser you want to sign in." });
      if (!this.reachable(req) && !isLocal(req)) return no(403, { error: "This Qixi answers only its own computer." });
      let body = "";
      const late = setTimeout(() => req.destroy(), BODY_MS);
      try {
        for await (const c of req) {
          body += c;
          if (body.length > BODY_MAX) return no(413);
        }
      } catch {
        if (!this.accessOf(req)) this.before.ask(req, "signIn");
        return void res.destroy(); // too late, or the caller went
      } finally {
        clearTimeout(late);
      }
      let p: { code?: unknown; look?: unknown };
      try {
        p = JSON.parse(body) as typeof p;
      } catch {
        return no(400);
      }
      if (typeof p?.code !== "string" || p.code.length > 100) return no(400);
      if (p.look) {
        const l = this.store.look(p.code);
        return l ? this.json(res, 200, { ok: true, ...l, days: DEVICE_DAYS }) : no(404);
      }
      const r = this.store.redeem(p.code, String(req.headers["user-agent"] ?? ""));
      if (!r) return no(404);
      const secure = this.https(req) ? "; Secure" : "";
      const age = r.days ? `; Max-Age=${r.days * 86400}` : "";
      return this.json(res, 200, { ok: true, person: r.person }, { "set-cookie": `${this.cookieName(req)}=${r.token}; Path=/${secure}; HttpOnly; SameSite=Strict${age}` });
    } catch (e) {
      this.warn(e);
      if (!res.headersSent) this.json(res, 500, { ok: false, error: "Qixi couldn't read its list of people. The owner finds why in Qixi's log." });
      else res.end();
    }
  }
}

const encrypted = (req: IncomingMessage) => (req.socket as { encrypted?: boolean } | undefined)?.encrypted === true;
/** The path asked for; undefined for an address that isn't one (`//`), which the handlers behind would throw on. */
function pathOf(req: IncomingMessage): string | undefined {
  try {
    return new URL(req.url ?? "/", "http://localhost").pathname;
  } catch {
    return undefined;
  }
}

/**
 * Whether `/kb-file/<path>` may answer this request (Q0058): the owner's every file, the others' the projects' and
 * libraries', links resolved. A handler asks it before it reads.
 */
export function mayReadKbFile(workspace: string, req: IncomingMessage, pathname: string): boolean {
  const who = requestAccess(req);
  if (!who) return false;
  if (who.signIn) {
    const theirs = chatFilesOf(workspace, who.named(who.standing.person ?? ""));
    try {
      const at = decodeURIComponent(pathname.slice("/kb-file/".length));
      if (theirs(at) || theirs(relative(realpathSync(workspace), realpathSync(join(workspace, at))).split(sep).join("/"))) return false;
    } catch {
      return false; // not a path, or not there
    }
  }
  if (who.standing.level === "owner") return true;
  try {
    // A mesh is made beside its STEP (`<step>.mesh`): the STEP's own path decides.
    const rel = decodeURIComponent(pathname.slice("/kb-file/".length)).replace(/\.mesh$/, "");
    if (!sharedKbPath(rel)) return false;
    const real = relative(realpathSync(workspace), realpathSync(join(workspace, rel))).split(sep).join("/");
    return sharedKbPath(real);
  } catch {
    return false;
  }
}
