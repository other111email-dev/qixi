/**
 * The gate (Q0058): in front of every request and WebSocket of the session's server, whoever serves the pages (the
 * Qixi server, either app's Vite dev server, the desktop app). It says who a request is from, or answers it itself:
 *
 *  - sign-in off (the default in a source checkout): this computer is its owner without signing in, as before (D0076);
 *    a phone on the Wi-Fi (ZHINU_LAN=1, D0145) needs a signed-in device's cookie;
 *  - sign-in on: everyone needs one, this computer's browser too; a program of the same account (the MCP bridge) shows
 *    the token in `server.json` (0600) instead;
 *  - a program of a person's own shows a key they made for it, and gets /mcp and /rpc with it, never more than an editor;
 *  - the agent gets that key by itself with a one-time code from a message its person copied (Q0127): /connect.md, /connect;
 *  - a request a reverse proxy passed on is never "this computer" (local.ts);
 *  - someone who isn't signed in gets the sign-in page and nothing else: no page bundle, no dev source, no API;
 *  - what someone not signed in asks for is counted for each address (Q0104, before-sign-in.ts);
 *  - on a server whose owner set it up, invited people also sign in with Google or GitHub (Q0106, services.ts);
 *  - the phone's app signs in with them through the phone's own browser, and comes back with a code only it can use (Q0180);
 *  - where the owner allows it, an account that is nobody's here may ask to join (Q0110): one click, and it waits;
 *  - whose account is being deleted (Q0400) gets the page that says so, where they can still keep it, and nothing else;
 *  - who hasn't agreed to the rules as they are now (Q0590) gets the page where they do, and nothing else: no page bundle, no API, no socket;
 *  - in server mode (Q0059) only under the public name in the server's settings, over https; any other Host gets 421.
 *
 * It wraps the server's `emit`, so it runs before every listener, also ones added before or after it (Vite's).
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { realpathSync } from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { join, relative, sep } from "node:path";
import type { Duplex } from "node:stream";
import { type AccessAccount, type AccessLevel, type AccessList, AccessRefusal, CONNECT_PATHS, CONNECT_SWITCHED, CONNECT_VERSION, DELETE_ACCOUNT_PATH, KBS_PATH, NOTICES_PATH, type PairGoesOn, type PairReply, ROOM_WATCH_PATH, RULES_VERSION, SERVICE_NAME, SHARE_PATH, SHARE_WORKER_PATH, type SignInService, type WhoReply, APP_BACK, APP_OPENS, APP_SHELL } from "@zhinu/core";
import type { ServiceAccount } from "./accounts.ts";
import { PICTURE_PATH } from "./pictures.ts";
import { ASK_DAYS } from "./asks.ts";
import { addressOf, BeforeSignIn } from "./before-sign-in.ts";
import { connectPage, CONNECT_PAGE, CONNECT_PATH } from "./connect-page.ts";
import { fromLoopback, isLocal, localHost, localOrigin, proxied, sameOrigin } from "./local.ts";
import { answerFor, pageFor } from "./chinese.ts";
import { afterServicePage, appLeavesPage, INSTALL_FILES, pagePolicy, signInPage, wordsPage } from "./page.ts";
import { PRIVACY_PATH, privacyPage } from "./privacy.ts";
import { deleteAccountPage, leavingPage } from "./delete-page.ts";
import { agreePage, TERMS_PATH, termsPage } from "./terms.ts";
import type { Notices, Said } from "../notices/notices.ts";
import { sharedKbPath } from "./methods.ts";
import { chatFilesOf } from "../chat-privacy.ts";
import { SHARE_WORKER } from "./share-worker.ts";
import { connectClaudeFor, connectFor, laterFor, refuse } from "../connect/offer.ts";
import { setupFile } from "../connect/setup-file.ts";
import { hostName, type ServerMode } from "./server-mode.ts";
import { type Endpoints, FLOW_MS, isService, type Purpose, START_AGAIN, ServiceSettings, SignInFault, SignInWith, WAIT_MS } from "./services.ts";
import { backFromOlder } from "../safety/kept.ts";
import { Reports } from "../safety/reports.ts";
import { SafetyOfKb, SafetyStore } from "../safety/store.ts";
import { AccessStore, DEVICE_DAYS, IDLE_DAYS, type Named } from "./store.ts";

/** One text for no key, a wrong one and one that ended: whether a key ever was one isn't said. An agent passes it on to its person, so it says what they can do. */
const NO_KEY = "Refused: this address is for a program with a key, and this key is missing, wrong or has ended. Trying again with it doesn't help. Tell your person: they make a new one in Qixi, in Your account, Add an AI\n";
const AGREE_FIRST = "Open Qixi in a browser and agree to its rules first";
const CODE_OVER = "This code doesn't work: it was used, is older than 15 minutes, or a newer one was made. Copy a new line in Qixi";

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
  /** They own the knowledge base this process serves, on a server with several (Q0140): what access/keeper.ts lists, beside their level. */
  keeps?: true;
  /** The server admin paused this knowledge base (Q0141): they look, whatever they were. */
  paused?: true;
  /** They are here only because everybody on the server may look (Q0142). */
  looks?: true;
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
  /** Another number of people ask to join than before (the session sets this). */
  onAsking: (waiting: number) => void = () => undefined;
  /** Answers `/mcp` for a program with a key (`@zhinu/mcp/http`, handed in through HostOptions.mcp). */
  programs: ((req: IncomingMessage, res: ServerResponse, access: Access) => void) | undefined;
  /**
   * Answers `/mcp/watch` (Q0124) for whoever has a token for just that, which the gate doesn't know: it is no sign-in and no
   * key, and opens nothing else. The session sets this, and the front where there are several knowledge bases.
   */
  watching: ((req: IncomingMessage, res: ServerResponse, token: string) => void) | undefined;
  /** Notifications (Q0260), where people sign in: the program that serves sets it, never a knowledge base's process behind a front. */
  notices: Notices | undefined;
  /** What people said once, and reports to the admins (Q0420). A process behind a front knows of the first what it is told, and has no reports. */
  readonly safety: SafetyStore;
  readonly reports: Reports | undefined;
  /** Answers a program on a person's own computer that fetches their messages for its AI (Q0270), once the gate knows whose it is (`link`). The session sets this, and the front. */
  computers: ((req: IncomingMessage, res: ServerResponse, link: string, path: string) => void) | undefined;
  /** Where there are several knowledge bases: the one a request names in its address, as `/k/<id>` (the front sets this). */
  prefixOf: (req: IncomingMessage) => string = () => "";
  private readonly sweep: NodeJS.Timeout;
  /** By the store's clock, which a test can hold still. */
  private readonly before = new BeforeSignIn(() => this.store.now());
  /** Google and GitHub: only a server has the one address that they send people back to. */
  private readonly with: SignInWith | undefined;

  /** `endpoints`: a made-up service's, for tests. */
  /** `behind`: a process that has a front before it, which has the services' settings and people's accounts. */
  readonly behind: boolean;
  constructor(o: { signIn?: boolean; store?: AccessStore; server?: ServerMode | undefined; endpoints?: Endpoints; behind?: true } = {}) {
    if (o.server && o.signIn === false) throw new Error("A Qixi server never runs without sign-in (QIXI_SERVER=1, Q0059)");
    this.server = o.server;
    this.signIn = !!o.signIn || !!o.server;
    this.rulesLater = o.server ? !!o.server.rulesLater : process.env["QIXI_RULES"] === "later";
    this.store = o.store ?? new AccessStore();
    this.with = o.behind || !o.server ? undefined : new SignInWith({ origin: o.server.origin, settings: new ServiceSettings(this.store.dir), now: this.store.now, ...(o.endpoints ? { endpoints: o.endpoints } : {}) });
    this.behind = !!o.behind;
    if (!o.behind) backFromOlder(this.store.dir);
    this.safety = o.behind ? new SafetyOfKb() : new SafetyStore(this.store.dir, this.store.now);
    this.reports = o.behind || !this.signIn ? undefined : new Reports(this.store.dir, this.store.now);
    this.store.signInOff = !this.signIn;
    this.store.onChange = () => (this.onChange(), this.tidy());
    this.store.onAsks = () => this.tellAsking();
    this.askingWas = this.waiting();
    // Requests end by themselves, and the terminal answers them too: looked at with the devices.
    this.sweep = setInterval(() => (this.onChange(), this.tellAsking(), this.tidy()), SWEEP_MS);
    this.sweep.unref();
  }

  /** What was kept of people who are gone from the server goes, and reports whose time is over. */
  private tidy(): void {
    this.notices?.tidy();
    if (!this.reports) return;
    try {
      const gone = this.store.removed().map((p) => p.id);
      this.safety.forget(...gone);
      this.reports.forget(...gone);
      this.reports.tidy();
    } catch (e) {
      console.error(`Qixi: what people who left had said or reported couldn't be tidied: ${(e as Error).message}`);
    }
  }

  close(): void {
    clearInterval(this.sweep);
  }

  /** Where other devices open this Qixi: the server's public address, or this computer's on the Wi-Fi. */
  addresses(): string[] {
    return this.signInAddresses();
  }
  /** Where a link to sign in leads. Never into the knowledge base that it was made in: a link says nothing about where who made it was (Q0117). */
  signInAddresses(): string[] {
    return this.server ? [this.server.origin] : (this.lan?.addresses() ?? []);
  }

  /** What people can sign in with here besides links. */
  services(): SignInService[] {
    return this.with?.settings.on() ?? [];
  }

  /** Whether people may ask to join, and who waits; undefined where nobody signs in with an account. */
  asking(): AccessList["asking"] {
    if (!this.services().length) return undefined;
    try {
      const anyone = this.store.anyone();
      return { on: this.store.asking(), waiting: this.store.asksWaiting(), ...(anyone ? { anyone } : {}) };
    } catch (e) {
      this.warn(e);
      return { on: false, waiting: [] };
    }
  }
  waiting(): number {
    return this.asking()?.waiting.length ?? 0;
  }
  private askingWas = 0;
  protected tellAsking(): void {
    const n = this.waiting();
    if (n !== this.askingWas) this.onAsking((this.askingWas = n));
  }

  /** The accounts people sign in with; none when their file can't be read, so the list of people opens all the same. */
  accounts(everybodys = false): AccessAccount[] {
    try {
      return everybodys ? this.store.everybodysAccounts() : this.store.accounts();
    } catch (e) {
      this.warn(e);
      return [];
    }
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
  /** Whether somebody (by id) is in this knowledge base only to look, like everybody on the server (behind-front.ts). */
  onlyLooks: (id: string) => boolean = () => false;
  /** Whether they own the knowledge base this process serves (`Standing.keeps`). */
  keeps: (id: string) => boolean = () => false;
  /** This knowledge base is one person's own, and nobody else can ever be in it (Q0590). Only a front knows that; anywhere else: no. */
  isPrivate: () => boolean = () => false;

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

  /** What an AI of this person's may do while it answers in a room (Q0572), where no device of theirs is connected: theirs now, never more than an editor. */
  forPerson(id: string): Standing | undefined {
    try {
      const p = this.store.leaving().some((l) => l.id === id) ? undefined : this.store.people().find((x) => x.id === id);
      return p && { level: p.level === "owner" ? "editor" : p.level, person: p.name };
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

  protected find(req: IncomingMessage): Access | undefined {
    if (!this.signIn && isLocal(req)) return localHost(req.headers.host) ? { via: "open" } : undefined;
    // A program here: never a page (a browser sends Origin on a WebSocket) and never through a proxy.
    const bearer = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization ?? "")?.[1];
    if (bearer && this.signIn && !req.headers.origin && this.named(req) && (this.https(req) || isLocal(req))) {
      try {
        const d = this.store.byToken(bearer);
        // A computer's (Q0270) opens nothing while this Qixi doesn't offer that to its person.
        if (d?.program && this.store.isComputer(d.device) && !connectFor()(d.person)) return undefined;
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

  /** The entry this browser had, if its cookie still says so: signing in again renews it (Q0290). */
  private wasHere(req: IncomingMessage): string | undefined {
    const token = this.cookie(req);
    return token ? this.store.entryOf(token) : undefined;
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
  private cookieName(req: IncomingMessage, of: "device" | "service" | "ask" | "wait" | "app" = "device"): string {
    const port = /:(\d+)$/.exec(this.server?.host ?? req.headers.host ?? "")?.[1];
    return `${this.https(req) ? "__Host-" : ""}qixi_${of}${port ? `_${port}` : ""}`;
  }

  private cookie(req: IncomingMessage, name = this.cookieName(req)): string | undefined {
    for (const c of (req.headers.cookie ?? "").split(";")) {
      const i = c.indexOf("=");
      if (c.slice(0, i).trim() === name) return c.slice(i + 1).trim();
    }
    return undefined;
  }

  /** Somebody who asked for their account to be deleted (Q0400). When that can't be told they get in as before: nothing is deleted then either. */
  leaves(a: Access | undefined): ReturnType<AccessStore["leavesSoon"]> {
    if (a?.via !== "device" && a?.via !== "key") return undefined;
    try {
      return this.store.leavesSoon(a.device!);
    } catch (e) {
      this.warn(e);
      return undefined;
    }
  }

  /** This Qixi shows no rules and asks for none yet: QIXI_RULES=later, of a server's settings or beside QIXI_SIGN_IN=1. */
  readonly rulesLater: boolean;
  /**
   * Who has yet to agree to the rules (Q0590): a person in a browser or an app, where people sign in. Their programs and computers go on, and
   * can't write to others (rooms.ts). A browser that isn't confirmed yet may agree like any other, or nobody could come in with a new one.
   */
  mustAgree(a: Access | undefined): { person: string; again: boolean } | undefined {
    if (!this.signIn || this.rulesLater || a?.via !== "device") return undefined;
    try {
      const d = this.store.byDevice(a.device!);
      if (!d) return undefined; // nobody's any more: `standing` refuses
      const who = { name: d.person, id: this.store.personId(d.person) };
      return this.safety.accepted(who) ? undefined : { person: d.person, again: this.safety.agreedBefore(who) };
    } catch (e) {
      this.warn(e);
      return { person: "somebody Qixi can't look up just now", again: false };
    }
  }
  /** What they may still have, besides the pages that anybody gets: how to delete their account, which the front answers (kb-api.ts), and what a phone needs. */
  private beforeRules(req: IncomingMessage, res: ServerResponse, path: string, who: { person: string; again: boolean }): boolean {
    const get = req.method === "GET" || req.method === "HEAD";
    if (get && INSTALL_FILES.has(path)) return false;
    if (path === KBS_PATH && req.method === "POST" && this.store.several) return false;
    // Only that a Qixi is here. A page that was open over an update then loads itself again, with what wasn't sent kept as always (reconnect.ts).
    if (get && path === "/api/whoami") this.json(res, 200, {});
    // Later, not "no": the phone's app turns its notifications off for good at a no.
    else if (path === NOTICES_PATH) this.json(res, 503, { error: AGREE_FIRST }, { "retry-after": "900" });
    else if (path.startsWith("/api/")) this.json(res, 403, { refused: true, agree: true, error: AGREE_FIRST });
    else if (req.method === "GET" && (opened(req) || /text\/html/.test(String(req.headers.accept ?? "")))) this.html(res, 200, (nonce) => agreePage({ nonce, ...who, operator: this.server?.operator, host: this.server?.host }));
    else this.text(res, 403, `${AGREE_FIRST}\n`);
    return true;
  }
  /** From that page: they agree, or sign this browser out. No key gets here, and no other site's page. */
  private async agree(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const a = this.accessOf(req), device = a?.via === "device" ? a.device! : undefined;
    if (!device || !this.ownPage(req) || !/^application\/json\b/.test(String(req.headers["content-type"] ?? ""))) return this.json(res, 403, { error: "Only a person signed in on a page of this Qixi can say that" });
    const body = await this.body(req, res);
    if (body === undefined) return this.json(res, 413, { error: "That is too much at once" });
    if (body === null) return void res.destroy();
    let p = {} as { agree?: unknown; signOut?: unknown } | null;
    try {
      p = JSON.parse(body) as typeof p;
    } catch {
      /* said below */
    }
    try {
      const d = this.store.byDevice(device), id = d && this.store.personId(d.person); // as of now, not of when the question began
      if (!d || id === undefined) return this.json(res, 403, { error: "You're signed out here. Load this page again" });
      if (p?.signOut === true) {
        this.store.removeDevice(device, true);
        return this.json(res, 200, { ok: true });
      }
      if (typeof p?.agree !== "number") return this.json(res, 400, { error: "Qixi doesn't know that question" });
      if (p.agree !== RULES_VERSION) return this.json(res, 409, { error: "The rules have changed. Load this page again and read them" });
      if (!this.safety.accepted({ name: d.person, id })) this.safety.accept({ name: d.person, id });
      this.json(res, 200, { ok: true });
    } catch (e) {
      if (e instanceof AccessRefusal) return this.json(res, 409, { error: e.message });
      this.warn(e);
      this.json(res, 500, { error: "That didn't work. The server admin finds why in Qixi's log" });
    }
  }

  /** An upgrade that may go on: let in, and (a page) from this server's own origin, never another site's. */
  private lets(req: IncomingMessage): boolean {
    const a = this.accessOf(req);
    if (!a || pathOf(req) === undefined || this.leaves(a) || this.mustAgree(a)) return false;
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

  /** Asked for as a program here asks, or under this server's own name over https. */
  protected mayWatch(req: IncomingMessage): boolean {
    if (isLocal(req)) return localHost(req.headers.host);
    return this.signIn && this.named(req) && this.https(req) && !this.withoutHttps(req);
  }
  /** A server's proxy says that this came without https. */
  private withoutHttps(req: IncomingMessage): boolean {
    return !!this.server && String(req.headers["x-forwarded-proto"] ?? "https").split(",").at(-1)!.trim().toLowerCase() !== "https";
  }
  private watch(req: IncomingMessage, res: ServerResponse): true {
    // Everybody counts, with a token too: it can't be looked at before.
    const wait = this.before.ask(req, "other");
    if (wait) return this.tooMany(res, wait, false);
    // Never for a page: what a page sends with a header of its own from elsewhere says where it is from.
    const h = req.headers;
    if (!this.watching || h.origin !== undefined || !this.mayWatch(req)) this.text(res, 403, "Refused: this address is for a command that rooms_watch gave\n");
    else if (req.method !== "GET") this.text(res, 405, "Refused: only GET\n");
    else this.watching(req, res, /^Bearer (\S{1,100})$/.exec(h.authorization ?? "")?.[1] ?? "");
    return true;
  }

  /** Whose computer asks, by its link; throws when the list can't be read. */
  protected computerOf(req: IncomingMessage): string | undefined {
    const link = /^Bearer (\S{1,100})$/.exec(req.headers.authorization ?? "")?.[1];
    return link ? this.store.byComputer(link)?.device : undefined;
  }
  /**
   * `/computer/…` (Q0270). A link opens this and nothing else, and nothing else opens this: not a cookie, not a program's key.
   */
  private computer(req: IncomingMessage, res: ServerResponse, path: string): true {
    let link: string | undefined;
    try {
      link = this.signIn ? this.computerOf(req) : undefined;
    } catch (e) {
      // Not "ended": the program would forget a link that is good.
      this.warn(e);
      this.text(res, 503, "Qixi couldn't read its list of people. Try again later\n");
      return true;
    }
    if (!link) {
      const wait = this.before.ask(req, "other");
      if (wait) return this.tooMany(res, wait, false);
    }
    if (path === CONNECT_PATHS.page) {
      const words = "This line is for Qixi Connect on your computer: copy all of it in Qixi, and paste it there. Nothing was connected.";
      if (opened(req)) this.html(res, 200, (nonce) => wordsPage({ nonce, title: "For Qixi Connect", text: words, back: true }));
      else this.text(res, 200, `${words}\n`);
      return true;
    }
    if (path === CONNECT_PATHS.setup) return this.setup(req, res);
    if (!this.signIn) refuse(res, "off", "This Qixi doesn't offer that: nobody signs in to it");
    else if (req.headers.origin !== undefined) refuse(res, "bad", "This address is for Qixi Connect, not for a page");
    else if (!this.mayWatch(req)) refuse(res, "bad", "Only over https");
    else if (req.method !== "POST") refuse(res, "bad", "Only POST");
    else if (path === CONNECT_PATHS.pair || path === CONNECT_PATHS.who) void this.pairComputer(req, res, path === CONNECT_PATHS.who);
    else if (!link) refuse(res, "ended", "This computer isn't connected to Qixi any more");
    else if (path === CONNECT_PATHS.end) {
      try {
        this.store.removeDevice(link);
      } catch (e) {
        this.warn(e);
        this.text(res, 503, "Qixi couldn't write its list of people, so this computer is still connected. Try again later, or end it in Qixi\n");
        return true;
      }
      this.json(res, 200, {});
    } else if (!this.computers) refuse(res, "off", "This Qixi doesn't offer that");
    else {
      passed.set(req, { access: { via: "key", device: link }, gate: this });
      try {
        this.store.seen(link);
      } catch (e) {
        this.warn(e); // only when it last called
      }
      this.computers(req, res, link, path);
    }
    return true;
  }
  /** The program for a person's computer, the same file for everybody (Q0330): nothing about people or designs, and no secret. */
  private setup(req: IncomingMessage, res: ServerResponse): true {
    const f = req.method === "GET" || req.method === "HEAD" ? setupFile() : undefined;
    if (!f || !this.signIn) this.text(res, f || req.method === "GET" || req.method === "HEAD" ? 404 : 405, "This Qixi has no Qixi Connect to hand out\n");
    else if (this.withoutHttps(req) || (!this.https(req) && !isLocal(req))) this.text(res, 403, "Refused: only over https\n");
    else {
      this.head(res, 200, "text/plain; charset=utf-8");
      res.end(req.method === "GET" ? f.body : undefined);
    }
    return true;
  }
  /** A one-time code for the two secrets of a computer: its link, and the key its AI works in Qixi with. `ask`: only whose it is. */
  private async pairComputer(req: IncomingMessage, res: ServerResponse, ask: boolean): Promise<void> {
    const address = addressOf(req);
    const no = (...why: ["bad" | "code" | "version" | "large", string]) => {
      const wait = this.before.count(address, "connect");
      if (wait) refuse(res, "slow", "Too many tries came from your network. Wait a little", { "retry-after": String(wait) });
      else refuse(res, ...why);
    };
    const body = await this.body(req, res);
    if (body === undefined) return no("large", "That is too much at once");
    if (body === null) return void (this.before.count(address, "connect"), res.destroy());
    let p: { v?: unknown; code?: unknown; name?: unknown; replaces?: unknown; off?: unknown } | null;
    try {
      p = JSON.parse(body) as typeof p;
    } catch {
      p = null;
    }
    if (!p || typeof p !== "object" || typeof p.code !== "string" || p.code.length > 100) return no("bad", "Qixi can't read that");
    if (p.v !== CONNECT_VERSION) return no("version", "Qixi Connect on your computer is another version than this Qixi. Copy a new line in Qixi");
    const levelOf = (level: AccessLevel) => (level === "viewer" ? "look" : "edit");
    try {
      if (ask) {
        const w = this.store.whoseComputer(p.code);
        // As with a wrong code: whether it is a good one of somebody who isn't offered this, is said only to who uses it.
        return w ? this.json(res, 200, { v: CONNECT_VERSION, person: plainName(w.person), level: levelOf(w.level) } satisfies WhoReply) : no("code", CODE_OVER);
      }
      const r = this.store.pairComputer(p.code, typeof p.name === "string" ? p.name : "", connectFor(), { replaces: p.replaces === undefined ? undefined : String(p.replaces).slice(0, 100), off: CONNECT_SWITCHED.filter((a) => Array.isArray(p!.off) && p!.off.includes(a)) });
      if (!r) return no("code", CODE_OVER);
      const qixi = `${this.origin(req)}${this.prefixOf(req)}`, more = laterFor(r.person, connectClaudeFor());
      this.json(res, 200, { v: CONNECT_VERSION, ...(r.link !== undefined ? { link: r.link, key: r.key! } : { goesOn: true as const }), mcp: `${qixi}/mcp`, person: plainName(r.person), level: levelOf(r.level), ...(more.length ? { more } : {}), ...(r.off.length ? { off: r.off } : {}) } satisfies PairReply | PairGoesOn);
    } catch (e) {
      if (e instanceof AccessRefusal) return refuse(res, "off", e.message);
      this.warn(e);
      this.text(res, 500, "Qixi couldn't read its list of people. The server admin finds why in Qixi's log\n");
    }
  }

  /** True when the gate answered the request itself: the sign-in page, or a refusal. */
  answers(req: IncomingMessage, res: ServerResponse): boolean {
    const path = pathOf(req);
    if (path === undefined) {
      this.text(res, 400, "Bad address\n");
      return true;
    }
    if (path === ROOM_WATCH_PATH) return this.watch(req, res);
    if (path === CONNECT_PATHS.page || path.startsWith(`${CONNECT_PATHS.page}/`)) return this.computer(req, res, path);
    if (this.server && !this.named(req)) {
      if (this.accessOf(req)) return false; // a program of this account, at this computer's own address
      const wait = this.before.ask(req, "other");
      if (wait) return this.tooMany(res, wait, false);
      this.text(res, 421, "Refused: this Qixi answers only under its own address\n");
      return true;
    }
    if (this.signIn && path === CONNECT_PATH) {
      void this.connect(req, res);
      return true;
    }
    // The proxy says the browser came without https: its cookie wouldn't be sent, and a link would be readable on the way.
    if (this.withoutHttps(req)) {
      this.text(res, 403, "Refused: open this Qixi over https\n");
      return true;
    }
    const rebound = !this.signIn && isLocal(req) && !localHost(req.headers.host);
    const call = path === "/sign-in" && req.method === "POST";
    // Back from Google or GitHub. An answer of a service that isn't set up is a page nobody has.
    const back = req.method === "GET" && path.startsWith("/sign-in/") ? this.services().find((s) => path === `/sign-in/${s}`) : undefined;
    // A flood from the same address doesn't keep out somebody who began here: only a start gives such an answer, and it counted.
    const query = () => new URL(req.url ?? "/", "http://localhost").searchParams;
    // The app's window, back from the phone's browser (Q0180).
    const appBack = req.method === "GET" && path === APP_BACK && this.services().length > 0;
    const begun = back ? this.with!.expects(back, query(), this.cookie(req, this.cookieName(req, "service"))) : appBack && this.with!.expectsApp(query(), this.cookie(req, this.cookieName(req, "app")));
    // The sign-in's calls count for themselves, in signInCall: a link that works is never refused.
    if (!begun && !this.accessOf(req) && (!call || rebound)) {
      const wait = this.before.ask(req, back || appBack ? "signIn" : "other");
      if (wait) return this.tooMany(res, wait, false);
    }
    if (path === "/sign-in" && !rebound) {
      if (req.method === "POST") void this.signInCall(req, res);
      else this.page(res, 200, this.signIn || encrypted(req) || isLocal(req), this.leaves(this.accessOf(req))?.person);
      return true;
    }
    if (path === DELETE_ACCOUNT_PATH && !rebound) {
      void this.deleteAccount(req, res);
      return true;
    }
    if (this.signIn && path === CONNECT_PAGE) {
      const get = req.method === "GET" || req.method === "HEAD";
      if (get && opened(req)) {
        this.html(res, 200, (nonce) => wordsPage({ nonce, title: "For your coding agent", text: "Your agent reads this page to connect itself. You give it the setup message: in Qixi, in Your account, Add an AI, Copy the message.", more: connectPage(this.origin(req), this.prefixOf(req)) }));
        return true;
      }
      if (get) this.head(res, 200, "text/markdown; charset=utf-8");
      else this.head(res, 405, "text/plain; charset=utf-8");
      res.end(get ? connectPage(this.origin(req), this.prefixOf(req)) : "Refused: only GET\n");
      return true;
    }
    // Open to anybody, as the app stores ask (Q0410): the program's words, this server's public name and what its owner wrote for it.
    if (!rebound && !this.rulesLater && path === PRIVACY_PATH && (req.method === "GET" || req.method === "HEAD") && (this.signIn || isLocal(req) || encrypted(req))) {
      this.html(res, 200, (nonce) => privacyPage({ nonce, operator: this.server?.operator, host: this.server?.host, deletes: this.signIn && !!this.store.several }));
      return true;
    }
    // The same for the rules (Q0420), where people sign in: elsewhere nobody writes to others.
    if (!rebound && !this.rulesLater && this.signIn && path === TERMS_PATH && (req.method === "GET" || req.method === "HEAD")) {
      this.html(res, 200, (nonce) => termsPage({ nonce, operator: this.server?.operator, host: this.server?.host }));
      return true;
    }
    if (!rebound && !this.rulesLater && this.signIn && path === TERMS_PATH && req.method === "POST") {
      void this.agree(req, res);
      return true;
    }
    // For the installed web app (Q0260), whoever asks: there is nothing of this Qixi in it.
    if (!rebound && (path === SHARE_WORKER_PATH || path === SHARE_PATH) && (this.signIn || isLocal(req) || encrypted(req))) {
      if (path === SHARE_WORKER_PATH && (req.method === "GET" || req.method === "HEAD")) {
        this.head(res, 200, "text/javascript; charset=utf-8");
        res.end(req.method === "GET" ? SHARE_WORKER : undefined);
      } else {
        // A file that somebody shared, and the browser's worker wasn't there to keep it: not read, whoever sent it.
        this.head(res, 303, "text/plain; charset=utf-8", { location: req.method === "POST" ? "/?share=lost" : "/", ...(req.method === "POST" ? { connection: "close" } : {}) });
        res.end();
      }
      return true;
    }
    if (back || appBack) {
      void this.backFrom(back ?? "app", req, res);
      return true;
    }
    if (req.method === "GET" && path === APP_OPENS && this.services().length) {
      this.html(res, 200, (nonce) => appLeavesPage(nonce));
      return true;
    }
    const access = this.accessOf(req), leaves = this.leaves(access);
    if (leaves && !((req.method === "GET" || req.method === "HEAD") && INSTALL_FILES.has(path))) {
      if (path.startsWith("/api/")) this.json(res, 403, { refused: true, signIn: true });
      else if (req.method === "GET" && (opened(req) || /text\/html/.test(String(req.headers.accept ?? "")))) this.html(res, 200, (nonce) => leavingPage({ nonce, ...leaves }));
      else this.text(res, 403, "This account is being deleted\n");
      return true;
    }
    const first = this.mustAgree(access);
    if (first) return this.beforeRules(req, res, path, first);
    // Programs of people's own (Q0081): the one address they have, and nothing else with their key.
    if (path === "/mcp" && this.programs) {
      if (access?.via === "key") this.programs(req, res, access);
      else this.text(res, 401, NO_KEY);
      return true;
    }
    if (access?.via === "key") {
      this.text(res, 403, "Refused: a program's key opens only /mcp\n");
      return true;
    }
    if (access && path === NOTICES_PATH && this.notices) {
      void this.notice(this.notices, req, res, access);
      return true;
    }
    if (access && this.signIn && path.startsWith(PICTURE_PATH)) return this.picture(req, res, path.slice(PICTURE_PATH.length), access);
    if (access) return false;
    // To be put on a home screen from the sign-in page (Q0180): these files, for whoever may see that page.
    if (!rebound && (req.method === "GET" || req.method === "HEAD") && INSTALL_FILES.has(path) && this.reachable(req)) return false;
    if (rebound) {
      if (path.startsWith("/api/")) this.json(res, 403, { refused: true });
      else this.text(res, 403, "Refused: Qixi answers only under localhost / 127.0.0.1 on this computer\n");
    } else if (path.startsWith("/api/")) this.json(res, 403, { refused: true, signIn: true });
    else if ((req.method === "GET" || req.method === "HEAD") && !path.startsWith("/kb-file/") && /text\/html/.test(String(req.headers.accept ?? ""))) this.page(res, 401, this.reachable(req));
    else this.text(res, 401, "Sign in to Qixi first: open /sign-in\n");
    return true;
  }

  /** What deleting an account does and how, for anybody; for who is signed in the place to do it, and to take it back (Q0400). */
  private async deleteAccount(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const access = this.accessOf(req), leaves = this.leaves(access), device = access?.via === "device" ? access.device! : undefined;
    if (req.method === "GET" || req.method === "HEAD")
      return this.html(res, 200, (nonce) => (leaves ? leavingPage({ nonce, ...leaves }) : deleteAccountPage({ nonce, kind: !this.signIn ? "open" : this.store.several ? "several" : "one", ...(this.server ? { host: this.server.host } : {}), signedIn: !!device && !!this.store.byDevice(device) })));
    if (req.method !== "POST" || !device || !this.ownPage(req) || !/^application\/json\b/.test(String(req.headers["content-type"] ?? ""))) return this.json(res, 403, { error: "Only a page of this Qixi can ask that" });
    const body = await this.body(req, res);
    if (body === undefined) return this.json(res, 413, { error: "That is too much at once" });
    if (body === null) return void res.destroy();
    try {
      let keep: unknown;
      try {
        keep = (JSON.parse(body) as { keep?: unknown } | null)?.keep;
      } catch {
        /* said below */
      }
      if (keep !== true) return this.json(res, 400, { error: "Qixi doesn't know that question" });
      this.store.keepAccount(device);
      this.json(res, 200, { ok: true });
    } catch (e) {
      if (e instanceof AccessRefusal) return this.json(res, 409, { error: e.message });
      this.warn(e);
      this.json(res, 500, { error: "That didn't work. The server admin finds why in Qixi's log" });
    }
  }

  /** Notifications of the browser or app that asks: its cookie says which. A cookie is neither renewed nor changed here. */
  private async notice(notices: Notices, req: IncomingMessage, res: ServerResponse, access: Access): Promise<void> {
    const say = (said: Said) => { if (!res.headersSent && !res.destroyed) this.json(res, said.status, said.body, said.after ? { "retry-after": String(said.after) } : {}); };
    try {
      if (access.via !== "device") return say({ status: 403, body: { error: "Notifications are for a person who signed in, in a browser or the app" } });
      const q = new URL(req.url ?? "/", "http://localhost").searchParams, device = access.device!;
      if (req.method === "GET" && q.has("after")) {
        const gone = new AbortController(), after = Number(q.get("after")), shown = q.get("shown");
        res.once("close", () => gone.abort());
        if (!Number.isSafeInteger(after) || after < 0) return say({ status: 400, body: { error: "after is a number" } });
        return say(await notices.news(device, { after, hold: q.get("hold") === "1", ...(shown === "0" || shown === "1" ? { shown: shown === "1" } : {}) }, gone.signal));
      }
      if (req.method === "GET") return say(notices.ask(device, undefined));
      if (req.method !== "POST" || !this.ownPage(req) || !/^application\/json\b/.test(String(req.headers["content-type"] ?? ""))) return say({ status: 403, body: { error: "Refused: only a page of this Qixi sets this" } });
      const body = await this.body(req, res);
      if (body === undefined) return say({ status: 413, body: { error: "That is too much at once" } });
      if (body === null) return void res.destroy();
      let asked: unknown = null;
      try {
        asked = JSON.parse(body);
      } catch { /* said below: nothing Qixi knows */ }
      say(notices.ask(device, asked ?? {}));
    } catch (e) {
      this.warn(e);
      say({ status: 500, body: { error: "Qixi couldn't do that. The server admin finds why in its log" } });
    }
  }

  /** This Qixi's address as the caller reached it. */
  private origin(req: IncomingMessage): string {
    const host = String(req.headers.host ?? "");
    return this.server?.origin ?? `${this.https(req) ? "https" : "http"}://${/^[\w.:[\]-]+$/.test(host) ? host : "localhost"}`;
  }

  /**
   * A person's agent exchanges the one-time code from its setup message for a key (Q0127): the same key as one made by hand, at that
   * person's level. The answer is the key, and on the next line whose it is, so a command can show the second without the first, and
   * a message that somebody swapped is noticed. A good code always goes through; everything else counts for its address.
   */
  private async connect(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const address = addressOf(req);
    const no = (status: number, why: string) => {
      const wait = this.before.count(address, "connect");
      if (wait) this.tooMany(res, wait, false);
      else this.text(res, status, `${why}\n`);
    };
    if (req.headers.origin !== undefined) return no(403, "Refused: this address is for a coding agent, not for a page");
    if (this.withoutHttps(req) || (!this.https(req) && !isLocal(req))) return no(403, "Refused: only over https");
    if (req.method !== "POST") return no(405, `Refused: send the code with POST, as ${CONNECT_PAGE} says`);
    const body = await this.body(req, res);
    if (body === undefined) return no(413, "That is too much at once");
    if (body === null) return void (this.before.count(address, "connect"), res.destroy());
    const p = new URLSearchParams(body), code = p.get("code") ?? "";
    try {
      const r = code && code.length <= 100 ? this.store.useSetupCode(code, p.get("name") ?? "") : undefined;
      if (!r) return no(404, "This code doesn't work: it was used, is older than 15 minutes, or a newer one was made. Your person gets a new one with Copy the message in Qixi (Your account, Add an AI). If you didn't use the code yourself, they should look in Your account, under Your AIs, and end the one they don't know");
      this.text(res, 200, `${r.key}\nConnected as ${plainName(r.person)}, who may ${r.level === "viewer" ? "look" : "edit"}, at ${this.origin(req)}\n`);
    } catch (e) {
      if (e instanceof AccessRefusal) return this.text(res, 409, `${e.message}\n`);
      this.warn(e);
      this.text(res, 500, "Qixi couldn't read its list of people. The server admin finds why in Qixi's log\n");
    }
  }

  /** A request's few bytes; undefined: too many, null: too late, or the caller went. */
  private async body(req: IncomingMessage, res: ServerResponse): Promise<string | undefined | null> {
    let body = "";
    const late = setTimeout(() => req.destroy(), BODY_MS);
    try {
      // Leaving the loop would end the connection by itself: before the caller hears why.
      for await (const c of req.iterator({ destroyOnReturn: false })) {
        body += c;
        if (body.length > BODY_MAX) return void res.once("finish", () => req.destroy());
      }
      return body;
    } catch {
      return null;
    } finally {
      clearTimeout(late);
    }
  }

  private tooMany(res: ServerResponse, wait: number, call: boolean): true {
    const more = { "retry-after": String(wait), connection: "close" };
    const why = "Too many requests came from your network just now. Wait a minute, then try again.";
    if (call) this.json(res, 429, { ok: false, again: true, error: why }, more);
    else {
      this.text(res, 429, `${why}\n`, more);
    }
    return true;
  }

  private head(res: ServerResponse, status: number, type: string, more: Record<string, string | string[]> = {}) {
    // A refusal of a request with a body ends the connection: what the caller still sends isn't read.
    const h = res.req.headers, body = h["transfer-encoding"] !== undefined || Number(h["content-length"] ?? 0) > 0;
    if (status >= 400 && body) more = { connection: "close", ...more };
    res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", ...this.headers, ...more });
  }
  private text(res: ServerResponse, status: number, body: string, more: Record<string, string> = {}) {
    // To a person who opened the address, with a way back: the installed app has no address bar (Q0180).
    if (status >= 400 && opened(res.req)) return this.html(res, status, (nonce) => wordsPage({ nonce, title: "That didn't work", text: body.trim().replace(/^Refused: ./, (x) => x.at(-1)!.toUpperCase()), back: status !== 421 }), more); // 421: the address itself is wrong
    this.head(res, status, "text/plain; charset=utf-8", more);
    res.end(body);
  }
  private json(res: ServerResponse, status: number, body: unknown, more: Record<string, string | string[]> = {}) {
    this.head(res, status, "application/json", more);
    res.end(JSON.stringify(answerFor(res.req, body)));
  }
  private html(res: ServerResponse, status: number, page: (nonce: string) => string, more: Record<string, string | string[]> = {}) {
    const nonce = randomBytes(16).toString("base64");
    this.head(res, status, "text/html; charset=utf-8", { "content-security-policy": pagePolicy(nonce), "referrer-policy": "no-referrer", ...more });
    res.end(pageFor(res.req, page(nonce)));
  }
  private page(res: ServerResponse, status: number, form: boolean, leaving?: string) {
    this.html(res, status, (nonce) => signInPage({ nonce, form, ...(leaving ? { leaving } : {}), services: this.services(), asking: this.store.asking(), anyone: !!this.store.anyone(), ...(this.rulesLater ? { rulesLater: true as const } : {}) }));
  }
  private deviceCookie(req: IncomingMessage, r: { token: string; days?: number }): string {
    return `${this.cookieName(req)}=${r.token}; Path=/${this.https(req) ? "; Secure" : ""}; HttpOnly; SameSite=Strict${r.days ? `; Max-Age=${r.days * 86400}` : ""}`;
  }
  /** Lax: the browser has to bring it along when the service sends it back here. Empty: it goes. */
  private serviceCookie(req: IncomingMessage, value: string): string {
    return `${this.cookieName(req, "service")}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${value ? FLOW_MS / 1000 : 0}`;
  }

  /** Stays in the phone's app, whose window alone it belongs to (Q0180). Empty: it goes. */
  private appCookie(req: IncomingMessage, value: string): string {
    return `${this.cookieName(req, "app")}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${value ? FLOW_MS / 1000 : 0}`;
  }

  /** Who may click "Ask to join": only this page's own call brings it along. Empty: it goes. */
  private askCookie(req: IncomingMessage, value: string): string {
    return `${this.cookieName(req, "ask")}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${value ? FLOW_MS / 1000 : 0}`;
  }

  /** Whose request this browser may ask about, once the account asked. It is good for nothing else. Empty: it goes. */
  private waitCookie(req: IncomingMessage, account?: ServiceAccount): string {
    const ask = account && this.store.askOf(account);
    return `${this.cookieName(req, "wait")}=${ask ? this.with!.sealWait(account, ask) : ""}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${ask ? WAIT_MS / 1000 : 0}`;
  }

  private faultAt = new Map<string, number>();
  /** For the owner, one line a minute for each kind: anybody can make a sign-in fail as often as they like. No kind has a stranger's words in it, so there are few. */
  private fault(e: SignInFault): void {
    const now = this.store.now();
    for (const [what, at] of this.faultAt) if (now - at >= 60_000) this.faultAt.delete(what);
    if (!e.log || !e.kind || this.faultAt.has(e.kind)) return;
    this.faultAt.set(e.kind, now);
    console.warn(`Qixi sign-in: ${e.log}`);
  }

  /** `{service}` signs in with an account, with `code` it is linked by that invitation, with `link` for who is signed in here. */
  private async startWith(req: IncomingMessage, res: ServerResponse, p: { service?: unknown; code?: unknown; link?: unknown }, refuse: (status: number, body?: { error?: string }) => void): Promise<void> {
    if (!isService(p.service) || !this.with || !this.services().includes(p.service)) return refuse(404, { error: "This Qixi doesn't offer that." });
    // The service sends the browser back without its cookie (SameSite), so what that was for goes along (Q0290).
    const was = this.wasHere(req);
    let purpose: Exclude<Purpose, { for: "app" }> = { for: "signIn", ...(was ? { was } : {}) };
    if (p.link) {
      const a = this.accessOf(req);
      if (a?.via !== "device" || !this.store.byDevice(a.device!)) return refuse(403, { error: "Sign in first, then add the account." });
      purpose = { for: "link", device: a.device! };
    } else if (p.code !== undefined) {
      if (typeof p.code !== "string" || p.code.length > 100) return refuse(400);
      const l = this.store.look(p.code);
      if (!l || l.app) return refuse(404);
      purpose = { for: "invite", code: p.code, ...(was ? { was } : {}) };
    } else if (!this.accessOf(req)) {
      // Nobody can be told from a stranger yet, so each start counts. A link that works doesn't, as for signing in with it.
      const wait = this.before.ask(req, "signIn");
      if (wait) return void this.tooMany(res, wait, true);
    }
    try {
      if (new RegExp(APP_SHELL).test(req.headers["user-agent"] ?? "")) {
        // After #, as a link's code: in no log. The app opens it in the phone's browser.
        const { ask, cookie } = this.with.startForApp(p.service, purpose);
        return this.json(res, 200, { ok: true, to: `${APP_OPENS}#${ask}` }, { "set-cookie": this.appCookie(req, cookie) });
      }
      const { to, cookie } = await this.with.start(p.service, purpose);
      return this.json(res, 200, { ok: true, to }, { "set-cookie": this.serviceCookie(req, cookie) });
    } catch (e) {
      if (!(e instanceof SignInFault)) throw e;
      this.fault(e);
      return this.json(res, 502, { ok: false, error: e.message });
    }
  }

  /** The phone's browser goes to the service for the app (Q0180). What the app began counted there. */
  private async startAsApp(req: IncomingMessage, res: ServerResponse, ask: unknown, refuse: (status: number, body?: { error?: string }) => void): Promise<void> {
    if (typeof ask !== "string" || !this.services().length) return refuse(400);
    try {
      const { to, cookie } = await this.with!.startAsApp(ask);
      this.json(res, 200, { ok: true, to }, { "set-cookie": this.serviceCookie(req, cookie) });
    } catch (e) {
      if (!(e instanceof SignInFault)) throw e;
      this.fault(e);
      refuse(400, { error: e.message });
    }
  }

  /** The browser is back from the service, or the app's window from that browser: who is it, and is it somebody here? */
  private async backFrom(from: SignInService | "app", req: IncomingMessage, res: ServerResponse): Promise<void> {
    const over = from === "app" ? this.appCookie(req, "") : this.serviceCookie(req, "");
    const no = (status: number, title: string, text: string) => this.html(res, status, (nonce) => afterServicePage({ nonce, title, text, on: false }), { "set-cookie": over });
    // Signed in: whatever this browser waited for is over. Its cookie isn't in this request, which another site began.
    const done = (title: string, text: string, cookie?: string) => this.html(res, 200, (nonce) => afterServicePage({ nonce, title, text, on: true }), { "set-cookie": cookie ? [over, cookie, this.waitCookie(req)] : over });
    try {
      const q = new URL(req.url ?? "/", "http://localhost").searchParams;
      const { account, purpose } = from === "app" ? this.with!.finishInApp(q, this.cookie(req, this.cookieName(req, "app"))) : await this.with!.finish(from, q, this.cookie(req, this.cookieName(req, "service")));
      const service = account.service, name = SERVICE_NAME[service];
      // Nothing is done and nobody signed in here: that is the app's.
      if (purpose.for === "app") {
        const back = this.with!.passForApp(account, purpose);
        return this.html(res, 200, (nonce) => appLeavesPage(nonce, back), { "set-cookie": over });
      }
      if (from === "app" && purpose.for !== "signIn") {
        const person = purpose.for === "link" ? this.store.byDevice(purpose.device)?.person : this.store.look(purpose.code)?.person;
        if (!person) return no(404, "That didn't work", purpose.for === "link" ? "You aren't signed in here any more. Sign in first, then add the account." : "This link was used, has ended or was replaced meanwhile. Ask the server admin for a new one.");
        // "Is this yours?" needs something to know it by.
        if (!account.name) return no(403, "That account can't be added", `${name} hasn't confirmed an address of it, so nobody could tell here whose account it is. Choose another one, or sign in with your link alone.`);
        const text = `Add ${account.name} to ${person}? Whoever has this ${name} account can then sign in here as ${person}. If it isn't yours, don't add it.`;
        return this.html(res, 200, (nonce) => afterServicePage({ nonce, title: "Is this your account?", text, on: false, press: "add" }), { "set-cookie": [over, this.askCookie(req, this.with!.sealAdd({ account, then: purpose }))] });
      }
      const agent = String(req.headers["user-agent"] ?? "");
      if (purpose.for === "link") {
        const person = this.store.linkAccount(purpose.device, account);
        this.fetchPicture(account);
        return done(`${name} added`, `${person} can sign in with this ${name} account${account.name ? ` (${account.name})` : ""} from now on.`);
      }
      const r = purpose.for === "invite" ? this.store.redeem(purpose.code, agent, account, purpose.was) : this.store.signInWith(account, agent, purpose.was);
      if (r) this.fetchPicture(account);
      if (r) return done("Signed in", `You're signed in as ${r.person}.`, this.deviceCookie(req, r));
      if (purpose.for === "invite") return no(404, "This link doesn't work any more", "It was used, has ended or was replaced meanwhile. Ask the server admin for a new one.");
      const whose = `You're signed in with ${name}${account.name ? ` as ${account.name}` : ""}, but you haven't been let into this Qixi yet.`, invited = `Were you invited? Then open your invitation link and choose ${name} there.`;
      const as = this.store.comesInAs(account);
      if (as) {
        const text = `Anyone with a ${name} account may come in for now. Everybody here sees everything in it, what you make too: put in nothing private. They will see you as ${as}.`;
        return this.html(res, 200, (nonce) => afterServicePage({ nonce, title: "Come in?", text, on: false, press: "enter" }), { "set-cookie": [over, this.askCookie(req, this.with!.sealAccount(account))] });
      }
      if (!this.store.asking()) return no(403, "Only for people who were invited", `${whose} ${invited} Otherwise ask the server admin for one.`);
      // Only an account that says something an owner can know somebody by.
      if (!account.name) return no(403, "Only for people who were invited", `${whose} ${name} hasn't confirmed your address, so you can't ask to join here: the server admin couldn't tell who asks. ${invited} Otherwise ask the server admin for one.`);
      const at = this.store.asked(account);
      if (at !== "may") {
        const waits = at === "waiting" ? account.service : undefined;
        return this.html(res, 403, (nonce) => afterServicePage({ nonce, ...askWords(at, account), on: false, ...(waits ? { waits } : {}) }), { "set-cookie": [over, this.waitCookie(req, account)] });
      }
      const before = this.store.wasHere(account) ? `This ${name} account was linked here before. Are you still signed in here in another browser? Then link it there again, in Your account, and don't ask to join. ` : "";
      const text = `${before}${whose} Ask to join, and the server admin decides: they see this ${service === "google" ? "address" : "handle"} and since when you wait. ${invited}`;
      return this.html(res, 403, (nonce) => afterServicePage({ nonce, title: "Ask to join this Qixi", text, on: false, press: "ask" }), { "set-cookie": [over, this.askCookie(req, this.with!.sealAccount(account))] });
    } catch (e) {
      if (e instanceof SignInFault) {
        this.fault(e);
        // Any page can send the app a code: a wrong one doesn't end the sign-in that the person has under way.
        if (from === "app") return this.html(res, 400, (nonce) => afterServicePage({ nonce, title: "That didn't work", text: e.message, on: false }));
        return no(400, "That didn't work", e.message);
      }
      if (e instanceof AccessRefusal) return no(409, "That didn't work", e.message);
      this.warn(e);
      return no(500, "That didn't work", "Qixi couldn't read its list of people. The server admin finds why in Qixi's log.");
    }
  }

  /** Nobody waits for it, and nothing hangs on it. */
  private fetchPicture(account: ServiceAccount): void {
    if (account.picture) void this.store.fetchPicture(account).catch((e: Error) => console.error(`Qixi sign-in: a picture couldn't be kept: ${e.message}`));
  }
  /** Whether somebody may see another one's name, and so their picture (Q0300). With several knowledge bases the front says it. */
  seesName: (who: string, whose: string) => boolean = () => true;
  private picture(req: IncomingMessage, res: ServerResponse, id: string, access: Access): boolean {
    const by = this.standing(access)?.person, me = by === undefined ? undefined : this.store.personId(by);
    const p = req.method === "GET" && me !== undefined && (me === id || this.seesName(me, id)) ? this.store.picture(id) : undefined;
    if (!p) return this.text(res, 404, "There is no picture\n"), true;
    res.writeHead(200, { "content-type": p.type, "content-length": p.data.length, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cross-origin-resource-policy": "same-origin" });
    res.end(p.data);
    return true;
  }

  /** "Ask to join" was clicked, in a browser that came back from a service a moment ago with an account that is nobody's here. */
  private askToJoin(req: IncomingMessage, res: ServerResponse, refuse: (status: number, body?: { error?: string }) => void): void {
    const account = this.with?.openAccount(this.cookie(req, this.cookieName(req, "ask")));
    if (!account?.name || !this.services().includes(account.service)) return refuse(400, { error: START_AGAIN });
    // What is known already is only said again, and counts like any other try.
    if (this.store.asking() && this.store.asked(account) === "may") {
      const wait = this.before.ask(req, "join");
      if (wait) return this.json(res, 429, { ok: false, error: "Many people asked from your network. Try again in an hour, or ask the server admin for a link." }, { "retry-after": String(wait) });
    } else {
      const wait = this.accessOf(req) ? 0 : this.before.ask(req, "signIn");
      if (wait) return void this.tooMany(res, wait, true);
    }
    const at = this.store.ask({ ...account, name: account.name });
    this.json(res, 200, { ok: true, ...askWords(at, account), ...(at === "waiting" ? { waits: account.service } : {}) }, { "set-cookie": [this.askCookie(req, ""), this.waitCookie(req, account)] });
  }

  /**
   * A page that waits for the owner asks how it stands (Q0110, point 12). It learns that of its own request and nothing
   * else, and a yes makes no session here: the page then begins the ordinary sign-in, where the service says again who it is.
   */
  private howItStands(req: IncomingMessage, res: ServerResponse, address: string | undefined): void {
    const tooSoon = this.before.count(address, "waiting");
    if (tooSoon) return void this.tooMany(res, tooSoon, true);
    const w = this.with?.openWait(this.cookie(req, this.cookieName(req, "wait")));
    const over = { "set-cookie": this.waitCookie(req) };
    // Too old, the server started again, or not this browser's: signing in says it.
    if (!w || !this.services().includes(w.account.service)) return this.json(res, 200, { ok: true, at: "unknown", title: "Sign in to see the answer", text: "This page can't look any more. Go back to Qixi and sign in with your account: then you see how it stands." }, over);
    const at = this.store.askStands(w.account, w.ask), name = SERVICE_NAME[w.account.service];
    if (at === "waiting") return this.json(res, 200, { ok: true, at });
    if (at === "yes") return this.json(res, 200, { ok: true, at, service: w.account.service, title: "The server admin let you in", text: `Sign in with ${name} once more, and you are in.` });
    if (at === "no") return this.json(res, 200, { ok: true, at, ...askWords("refused", w.account) }, over);
    return this.json(res, 200, { ok: true, at, title: "Your request has ended", text: `Nobody waits here any more with your ${name} account (${w.account.name}). Go back to Qixi and sign in with it to see what you can do.` }, over);
  }

  /** "Add it" was clicked, in the app (Q0180): what the browser beside it couldn't be trusted to say alone. */
  private addAccount(req: IncomingMessage, res: ServerResponse, refuse: (status: number, body?: { error?: string }) => void): void {
    const add = this.with?.openAdd(this.cookie(req, this.cookieName(req, "ask")));
    if (!add?.account.name || !this.services().includes(add.account.service)) return refuse(400, { error: START_AGAIN });
    const name = SERVICE_NAME[add.account.service], over = this.askCookie(req, "");
    if (add.then.for === "link") {
      const person = this.store.linkAccount(add.then.device, add.account);
      this.fetchPicture(add.account);
      return this.json(res, 200, { ok: true, title: `${name} added`, text: `${person} can sign in with this ${name} account from now on.` }, { "set-cookie": over });
    }
    const r = this.store.redeem(add.then.code, String(req.headers["user-agent"] ?? ""), add.account, this.wasHere(req));
    if (!r) return refuse(409, { error: "This link was used, has ended or was replaced meanwhile. Ask the server admin for a new one." });
    this.fetchPicture(add.account);
    this.json(res, 200, { ok: true, in: true, person: r.person }, { "set-cookie": [over, this.deviceCookie(req, r), this.waitCookie(req)] });
  }

  /** "Come in" was clicked, on a server that lets anyone in for now. */
  private comeIn(req: IncomingMessage, res: ServerResponse, refuse: (status: number, body?: { error?: string }) => void): void {
    const account = this.with?.openAccount(this.cookie(req, this.cookieName(req, "ask")));
    if (!account?.name || !this.services().includes(account.service)) return refuse(400, { error: START_AGAIN });
    // Somebody signed in here keeps their own sign-in: this would replace it with a stranger's.
    const a = this.accessOf(req), here = a?.device && this.store.byDevice(a.device)?.person;
    if (here) return this.json(res, 200, { ok: true, title: "You are here already", text: `You are here already as ${here}, and nothing was changed. To come in as somebody else, use another browser or sign out first.` });
    // As for a request to join: one address alone doesn't use up all the places.
    const wait = this.before.ask(req, "join");
    if (wait) return this.json(res, 429, { ok: false, error: "Many people came from your network. Try again in an hour, or ask the server admin for a link." }, { "retry-after": String(wait) });
    const r = this.store.comeIn(account, String(req.headers["user-agent"] ?? ""));
    if (!r) return refuse(409, { error: `This Qixi doesn't let everybody in any more. Sign in with ${SERVICE_NAME[account.service]} again to see what you can do.` });
    res.setHeader("set-cookie", [this.askCookie(req, ""), this.deviceCookie(req, r)]);
    this.json(res, 200, { ok: true, in: true, person: r.person });
  }

  /**
   * The sign-in page's calls: `{code, look: true}` says who a link is for; `{code}` uses it and sets the cookie. All but a
   * link that works count for the address (Q0104), so a neighbour's flood never keeps somebody with a link out.
   */
  private async signInCall(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Before anything is read: a request that has ended doesn't say any more whose it was. Who is signed in counts for nobody.
    const address = this.accessOf(req) ? undefined : addressOf(req);
    const no = (status: number, body: { error?: string } = {}) => {
      const wait = this.before.count(address, "signIn");
      if (wait) this.tooMany(res, wait, true);
      else this.json(res, status, { ok: false, ...body });
    };
    try {
      // Only from the page itself: another site can't sign a browser in as someone.
      if (!this.ownPage(req) || !/^application\/json\b/.test(req.headers["content-type"] ?? "")) return no(403, { error: "Open the link in the browser you want to sign in." });
      if (!this.reachable(req) && !isLocal(req)) return no(403, { error: "This Qixi answers only its own computer." });
      const body = await this.body(req, res);
      if (body === undefined) return no(413);
      if (body === null) {
        this.before.count(address, "signIn");
        return void res.destroy();
      }
      let p: { code?: unknown; look?: unknown; service?: unknown; link?: unknown; app?: unknown; add?: unknown; ask?: unknown; enter?: unknown; waiting?: unknown };
      try {
        p = JSON.parse(body) as typeof p;
      } catch {
        return no(400);
      }
      if (p?.add === true) return this.addAccount(req, res, no);
      if (p?.ask === true) return this.askToJoin(req, res, no);
      if (p?.waiting === true) return this.howItStands(req, res, address);
      if (p?.enter === true) return this.comeIn(req, res, no);
      if (p?.app !== undefined) return await this.startAsApp(req, res, p.app, no);
      if (p?.service !== undefined) return await this.startWith(req, res, p, no);
      if (typeof p?.code !== "string" || p.code.length > 100) return no(400);
      if (p.look) {
        const l = this.store.look(p.code);
        return l ? this.json(res, 200, { ok: true, ...l, days: DEVICE_DAYS, idle: IDLE_DAYS }) : no(404);
      }
      const r = this.store.redeem(p.code, String(req.headers["user-agent"] ?? ""), undefined, this.wasHere(req));
      if (!r) return no(404);
      return this.json(res, 200, { ok: true, person: r.person }, { "set-cookie": this.deviceCookie(req, r) });
    } catch (e) {
      if (e instanceof AccessRefusal) return this.json(res, 409, { ok: false, error: e.message });
      this.warn(e);
      if (!res.headersSent) this.json(res, 500, { ok: false, error: "Qixi couldn't read its list of people. The server admin finds why in Qixi's log." });
      else res.end();
    }
  }
}

/** What somebody who asked is told: nothing of who is here. */
function askWords(at: "waiting" | "refused" | "here", a: ServiceAccount): { title: string; text: string } {
  const name = SERVICE_NAME[a.service], account = `${name} account (${a.name})`;
  if (at === "waiting") return { title: "Waiting for the server admin", text: `The server admin sees that your ${account} asks to join. Without an answer the request ends after ${ASK_DAYS} days.` };
  if (at === "refused") return { title: "The server admin said no", text: `The server admin didn't let your ${account} in, and it can't ask again. If you are signed in here in another browser, link the account there, in Your account: then it works again.` };
  return { title: "You are in", text: `Sign in with ${name} again.` };
}

/** In a line that an agent repeats: without what could look like the end of the name. */
const plainName = (s: string) => s.replace(/["'`“”„‘’‚«»<>]/g, "").trim();
/**
 * A browser went to this address itself: only browsers say so, and a page can't make them. An agent that reads a page, or a
 * script, doesn't. Through Qixi's own worker (apps/qixi/src/away.ts) Chromium says "empty" for where it goes, and still that it is a visit.
 */
const opened = (req: IncomingMessage) => {
  const to = req.headers["sec-fetch-dest"];
  return req.method === "GET" && (to === "document" || (to === "empty" && req.headers["sec-fetch-mode"] === "navigate"));
};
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
