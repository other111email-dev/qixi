/**
 * The front process of a server with several knowledge bases (Q0112). It listens where Qixi listens, signs people in,
 * asks who belongs where (belongs.ts), and passes requests and connections on to the process of the knowledge base
 * that the address names (`/k/<id>/…`), starting it when need be. It reads nothing of any knowledge base itself.
 * It alone reads the sign-in files (Q0144): a process is told who is asking and who belongs there, and gets no cookie and no key.
 *
 *   /k/<id>/…          that knowledge base. The process gets the address without `/k/<id>`, as on a server with one.
 *   /connect(.md)      how a person's agent connects itself, and where its code is exchanged (Q0127)
 *   /sign-in, /mcp     the server's: signing in; a program's key, for the shared one (`/k/<id>/mcp` for another)
 *   /api/access        links, keys, who is on the server (access-api.ts): their answers open more than one knowledge base
 *   /api/kbs           which ones the person is in, making one, inviting to it (kb-api.ts)
 *   /assets/…, …       program files, the same for all, with no data in them
 *   a page elsewhere   an address of before there were several: the shared one's. When a page of another one led there,
 *                      that one's, so a link that forgot where it is stays in its own knowledge base. The plain address leads
 *                      who isn't in the shared one to theirs.
 *   anything else      refused: data is never answered without a knowledge base in the address, so a mistake in a path
 *                      is seen and never reaches another one.
 */
import { randomBytes } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, request, type Server, type ServerResponse, STATUS_CODES } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { CONNECT_PATHS, CONNECT_VERSION, kbOfPath, type NextReply, ROOM_WATCH_HEAD, ROOM_WATCH_SAYS } from "@zhinu/core";
import { refuse } from "@zhinu/server/connect-offer";
import { Gate } from "@zhinu/server/gate";
import { pageFor } from "@zhinu/server/chinese";
import { pagesPolicy, nowherePage, pagePolicy, wordsPage } from "@zhinu/server/page";
import { FRONT_KEY_HEADER, FRONT_WHO_HEADER, type KbMember, type PeopleHere, peopleHere } from "@zhinu/server/behind-front";
import { folderBytes } from "@zhinu/server/limits";
import type { Discord } from "@zhinu/server/discord";
import { Notices, type NoticeSink } from "@zhinu/server/notices";
import type { SafetyHost } from "@zhinu/server/safety";
import type { ServerMode } from "@zhinu/server/server-mode";
import { AWAY_REGISTER, AWAY_WORKER } from "../away.ts";
import { builtFile, NIULANG_BASE, sendFile } from "../built-files.ts";
import { starting, wantsPage } from "../qixi-listen.ts";
import type { WhoBelongs } from "./belongs.ts";
import { handleBackup } from "@zhinu/server/backups";
import { ACCESS_PATH, askAccess } from "./access-api.ts";
import { KbApi, KBS_PATH, NOT_HERE, setMostThrough } from "./kb-api.ts";
import { carrying } from "./carry.ts";
import { leavings } from "./leaving.ts";
import { isPrivate, trashDays } from "./trash-days.ts";
import { type Found, type KbEntry, type KbList, lastUsed, SHARED } from "./kbs.ts";
import { KbAway, Processes, type Start } from "./processes.ts";
import type { KbProcess } from "./spawn.ts";
import { isSocket } from "./unit.ts";

export interface FrontOptions {
  server: ServerMode;
  port: number;
  kbs: KbList;
  /** Where the sign-in files are. */
  gate: Gate;
  who: WhoBelongs;
  start: Start;
  /** Each knowledge base is a Linux user of its own (Q0144, front-main.ts). */
  apart?: { carry(kb: { id: string }): string; found(): Map<string, Found>; /** Its folders go for good (Q0400, unit.ts); its process has ended. */ empty(kb: KbEntry): Promise<void> };
  dist: { zhinu: string; niulang: string };
  sleepMs: number;
  max: number;
  /** The clock for what is erased by time (tests: their own). */
  now?: () => number;
  /** How often it looks for ones to put to sleep, and asks again who belongs where (tests: shorter). */
  lookMs?: number;
  log?: (line: string) => void;
  /** The bridge to Discord (Q0340): its token and its links are the front's alone. */
  discord?: Discord;
}
export interface Front {
  http: Server;
  port: number;
  processes: Processes;
  /** Look now at who belongs where, at what sleeps, and at what removed people left; done when all of it is. */
  look(): Promise<void>;
  close(): Promise<void>;
}

const LOOK_MS = 30_000, SIZE_MS = 60_000;
/** Headers about one connection, which don't go on to the next (RFC 9110, 7.6.1). */
const HOP = new Set(["connection", "keep-alive", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"]);
/** `Expect` was answered here. */
const OURS = new Set([...HOP, "expect"]);
/** What opens every knowledge base of the person: it ends here, whoever is asked (Q0144). */
const SECRET = new Set(["cookie", "authorization", "proxy-authorization"]);
/** What a process has no business telling a browser, which would take it for the whole server's word. */
const NOT_THEIRS = new Set(["set-cookie", "clear-site-data", "service-worker-allowed"]);
/** What `Connection` names isn't passed on, but these are not the caller's to take away: where a request ends, whom it is for, who sent it. */
const KEPT = new Set(["content-length", "host", "origin"]);

/**
 * How a request's body is marked; undefined: not in a way that everybody reads the same, so it is refused. A body that one side sees and
 * the other doesn't would be the start of somebody else's request. Node's own reader refuses most of it before; this doesn't lean on that.
 */
export function bodyOf(req: Pick<IncomingMessage, "rawHeaders">, upgrade = false): "none" | "length" | "chunked" | undefined {
  const all = (name: string) => req.rawHeaders.flatMap((h, i) => (i % 2 === 0 && h.toLowerCase() === name ? [req.rawHeaders[i + 1]!.trim()] : []));
  const length = all("content-length"), coded = all("transfer-encoding");
  if (!length.length && !coded.length) return "none";
  if (coded.length) return !upgrade && !length.length && coded.length === 1 && coded[0]!.toLowerCase() === "chunked" ? "chunked" : undefined;
  if (length.length !== 1 || !/^\d{1,15}$/.test(length[0]!)) return undefined;
  return !upgrade ? "length" : Number(length[0]) === 0 ? "none" : undefined;
}
/**
 * How a process's answer goes on: its number alone, never its words for it, which the front would repeat (Q0144). undefined: it isn't an answer. Node
 * reads from a process what it refuses to write (`HTTP/1.1 000`), and an error over that would end the front, for everybody.
 */
export const statusOf = (r: { statusCode?: number | undefined }): number | undefined => (r.statusCode !== undefined && r.statusCode >= 200 && r.statusCode <= 599 ? r.statusCode : undefined);
const NO_ANSWER = "It gave no proper answer";
/** Where a process answers: its Unix socket (Q0144), never through a link that it put in that place, else its port. */
const where = (r: KbProcess) => {
  if (!r.socket) return { host: "127.0.0.1", port: r.port };
  return { socketPath: isSocket(r.socket) ? r.socket : `${r.socket}.gone` }; // nothing is there: as one that can't be reached
};
const MARKS = { "x-qixi-server": "1", "x-qixi-pages": "built" };

/** Where a request goes: `id` undefined for an address that names none. Set before the sign-in's gate looks at it. */
const goes = new WeakMap<IncomingMessage, { id: string | undefined }>();

export async function startFront(o: FrontOptions): Promise<Front> {
  const { gate, kbs } = o;
  const log = o.log ?? ((l: string) => console.log(l));
  // A list that can't be read lets nobody new in, and mustn't stop the front: each counts alone then.
  const through = (id: string): string => {
    try {
      return gate.store.through(id);
    } catch {
      return id;
    }
  };
  const processes = new Processes({ start: o.start, sleepMs: o.sleepMs, max: o.max, log, through });
  gate.headers = MARKS;
  gate.store.several = true;
  setMostThrough(gate.store, kbs);

  /** Everybody in a knowledge base. An answer that fails is nobody. */
  const members = (kb: KbEntry): readonly KbMember[] => {
    try {
      return o.who(kb);
    } catch (e) {
      log(`Qixi: who belongs in ${kb.id} can't be told, so nobody is let in: ${(e as Error).message}`);
      return [];
    }
  };
  const isIn = (kb: KbEntry | undefined, id: string | undefined) => (kb && id !== undefined && members(kb).some((m) => m.id === id) ? kb : undefined);
  const personOf = (req: IncomingMessage): { id: string; name: string } | undefined => {
    const a = gate.accessOf(req), d = a?.device ? gate.store.byDevice(a.device) : undefined, id = d && gate.store.personId(d.person);
    // Whose account is being deleted (Q0400) is in none until they keep it: what they have open closes too.
    // The same until they agree to the rules (Q0590), whatever way in: only their browsers, never a program's key.
    return id === undefined || gate.leaves(a) || gate.mustAgree(a) ? undefined : { id, name: d!.person };
  };
  /** For the server admin's list (Q0141): read from the sizes and days of files, never from what is in them. Kept a while, since it goes through every folder. */
  const sizes = new Map<string, { at: number; bytes: Promise<number> }>();
  const measure = async (kb: KbEntry) => {
    if (o.apart) {
      const used = lastUsed(kb, !processes.asleep(kb.id));
      return { bytes: o.apart.found().get(kb.id)?.bytes ?? 0, ...(used ? { used } : {}) };
    }
    const known = sizes.get(kb.id), now = Date.now();
    if (!known || now - known.at > SIZE_MS) sizes.set(kb.id, { at: now, bytes: folderBytes(kb.folder).then(async (n) => n + (kb.id === SHARED ? 0 : await folderBytes(kb.config))) });
    const used = lastUsed(kb, !processes.asleep(kb.id));
    return { bytes: await sizes.get(kb.id)!.bytes, ...(used ? { used } : {}) };
  };
  const api = new KbApi({ kbs, store: gate.store, services: () => gate.services(), who: members, blocked: (who, by) => gate.safety.blocked({ name: "", id: who }, { person: by }), mustAgree: (device) => !!gate.mustAgree({ via: "device", device }), origin: o.server.origin, changed: () => void look(), gone: (id) => processes.end(id), measure, carry: carrying({ dir: o.kbs.carrying, ...(o.apart ? { apart: o.apart.carry } : {}), use: (kb, by) => awake(kb, by, true), log }) });
  gate.seesName = (who, whose) => api.seesName(who, whose);
  /** The knowledge base a request is for, if the person asking is in it. The same answer for one that isn't there. */
  const allowed = (req: IncomingMessage): KbEntry | undefined => isIn(kbs.get(goes.get(req)?.id ?? SHARED), personOf(req)?.id);

  /** Notifications (Q0260): a process says what happened to whom, and is believed only of who is in its knowledge base. */
  const notices = new Notices({ dir: gate.store.dir, store: gate.store, origin: o.server.origin, isIn: (kb, id) => !!isIn(kbs.get(kb), id) && !gate.store.leaving().some((l) => l.id === id) });
  gate.notices = notices;
  const newsOf = (kb: KbEntry): NoticeSink => {
    const to = notices.of(kb.id), here = (id: string) => !!isIn(kbs.get(kb.id), id);
    return { tell: (f) => here(f.person) && to.tell(f), answering: (person, n) => (n <= 0 || here(person)) && to.answering(person, n) };
  };
  const heard = new WeakSet<object>();

  /** What each process was told last, and the telling that is under way. */
  const told = new WeakMap<object, { what: string; sent: Promise<void> }>();
  const tell = async (kb: KbEntry, r: KbProcess): Promise<void> => {
    // Throws when the list can't be read: "nobody was ever removed" would be the wrong thing to tell.
    const now = peopleIn(gate, kb, members(kb)), what = JSON.stringify(now), last = told.get(r);
    if (last?.what === what) return await last.sent;
    const t = { what, sent: (last?.sent ?? Promise.resolve()).then(() => r.tell(now)) };
    t.sent.catch(() => told.get(r) === t && told.delete(r)); // not heard: told again with the next request
    told.set(r, t);
    await t.sent;
  };

  /** Its process, which knows who is in it, until `done`. */
  const opened = new Set<string>();
  const awake = async (kb: KbEntry, by?: string, move = false) => {
    opened.add(kb.id);
    const lease = await processes.use(kb, by, move), running = lease.running as KbProcess;
    if (!heard.has(running)) {
      heard.add(running);
      running.news?.(newsOf(kb));
      void running.ended.then(() => notices.ended(kb.id));
      if (o.discord && running.rooms) {
        const { side, gone } = o.discord.attach(kb.id, running.rooms);
        // How the server is connected is its owner's to see, and they see it in the shared one.
        running.discord?.(kb.id === SHARED ? side : { ...side, state: async () => ({ state: "off" }) });
        void running.ended.then(gone);
      }
    }
    try {
      await tell(kb, running);
    } catch (e) {
      lease.done();
      throw e;
    }
    return { running, carrier: running.carrier, done: lease.done };
  };

  /** Noted for who keeps it when its keeper is gone; never in the way of opening it. */
  const arrived = (kb: KbEntry, req: IncomingMessage) => {
    const id = personOf(req)?.id;
    try {
      if (id !== undefined) kbs.arrived(kb.id, id);
    } catch (e) {
      log(`Qixi: ${kb.id}: who opened it couldn't be written: ${(e as Error).message}`);
    }
  };

  const headersOn = (req: IncomingMessage, key: string, upgrade: boolean, watch?: string): string[] => {
    const out: string[] = [], drop = new Set(String(req.headers.connection ?? "").toLowerCase().split(",").map((s) => s.trim()).filter((s) => !KEPT.has(s)));
    let from = false;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i]!, low = name.toLowerCase();
      if (OURS.has(low) || SECRET.has(low) || low.startsWith("x-qixi-") || drop.has(low) || (upgrade && low === "content-length")) continue;
      if (low === "x-forwarded-for") from = true;
      out.push(name, req.rawHeaders[i + 1]!);
    }
    // Always there: what the front passes on is never "a program at this computer" (access/local.ts).
    if (!from) out.push("X-Forwarded-For", req.socket.remoteAddress ?? "unknown");
    if (req.headers["transfer-encoding"] !== undefined) out.push("Transfer-Encoding", "chunked");
    if (upgrade) out.push("Connection", "Upgrade", "Upgrade", String(req.headers.upgrade ?? "websocket"));
    out.push(FRONT_KEY_HEADER, key);
    const who = watch === undefined ? gate.accessOf(req)?.device : undefined;
    if (who !== undefined) out.push(FRONT_WHO_HEADER, who);
    // The token of an agent that waits: that process gave it, and it is good for nothing else.
    if (watch !== undefined) out.push("Authorization", `Bearer ${watch}`);
    return out;
  };

  const plain = (res: ServerResponse, status: number, text: string, more: Record<string, string> = {}) => {
    if (res.headersSent) return void res.destroy();
    res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...MARKS, ...more });
    res.end(`${text}\n`);
  };
  const away = (req: IncomingMessage, res: ServerResponse, e: unknown) => {
    const a = e instanceof KbAway ? e : new KbAway("It can't be reached just now", 5);
    if (!(e instanceof KbAway)) log(`Qixi: ${goes.get(req)?.id ?? SHARED}: ${(e as Error).message}`);
    if (wantsPage(req) && !res.headersSent) starting(res, a.message, a.again ? a.retryAfter : undefined);
    else plain(res, 503, a.message, { "retry-after": String(a.retryAfter) });
  };

  /** Passes a request on to a process that is there. */
  const send = (req: IncomingMessage, res: ServerResponse, kb: KbEntry, running: KbProcess, body: "none" | "length" | "chunked", gone: () => boolean, watch?: string) => {
    // A connection for each request: on a shared one, whatever is left over of one person's request would be read as the start of another's.
    const up = request({ ...where(running), method: req.method, path: req.url, headers: headersOn(req, running.key, false, watch) as never, agent: false }, (r) => {
      const headers: string[] = [];
      for (let i = 0; i < r.rawHeaders.length; i += 2) {
        const name = r.rawHeaders[i]!, low = name.toLowerCase();
        if (HOP.has(low) || NOT_THEIRS.has(low)) continue;
        let v = r.rawHeaders[i + 1]!;
        // The process knows its addresses without the knowledge base.
        if (low === "location" && v.startsWith("/") && !v.startsWith("//") && !/^\/sign-in(\/|#|\?|$)/.test(v)) v = `/k/${kb.id}${v}`;
        headers.push(name, v);
      }
      r.on("error", () => res.destroy());
      const status = statusOf(r);
      try {
        if (status === undefined) throw new Error(`it answered with the status ${r.statusCode}`);
        res.writeHead(status, headers as never);
        // Node keeps the head back until there are words. A channel for news has none for long, and a program that opens one (MCP) waits for its head.
        if (r.headers["content-type"]?.startsWith("text/event-stream")) res.flushHeaders();
      } catch (e) {
        log(`Qixi: ${kb.id}: ${(e as Error).message}`);
        up.destroy();
        return plain(res, 502, NO_ANSWER);
      }
      r.pipe(res);
    });
    up.on("error", (e) => (res.headersSent ? res.destroy() : gone() ? undefined : away(req, res, e)));
    // Neither an answer nor an error: it switched to something nobody asked for (101), which Node closes without a word.
    up.once("close", () => { if (!res.headersSent && !gone()) plain(res, 502, NO_ANSWER); });
    res.once("close", () => up.destroy());
    if (body === "none") up.end();
    else req.pipe(up);
  };

  /** Passes a request on. */
  const pass = async (req: IncomingMessage, res: ServerResponse, kb: KbEntry): Promise<void> => {
    const body = bodyOf(req);
    if (!body) return plain(res, 400, "That request can't be read", { connection: "close" });
    let gone = false;
    res.once("close", () => (gone = true));
    // Somebody who opens a page sees that it starts, instead of a blank one; it loads itself again.
    const slow = wantsPage(req) ? setTimeout(() => !res.headersSent && starting(res), 700) : undefined;
    let lease;
    try {
      lease = await awake(kb, personOf(req)?.id);
    } catch (e) {
      return gone || res.headersSent ? undefined : away(req, res, e);
    } finally {
      clearTimeout(slow);
    }
    const { running, done } = lease;
    if (gone || res.headersSent) return done();
    arrived(kb, req);
    res.once("close", done);
    try {
      send(req, res, kb, running, body, () => gone);
    } catch (e) {
      log(`Qixi: ${kb.id}: ${(e as Error).message}`);
      plain(res, 502, NO_ANSWER);
    }
  };

  const http = createServer((req, res) => {
    // Here only who is signed in: the gate has answered the others, and signing in itself.
    const to = goes.get(req)!, url = new URL(req.url ?? "/", "http://localhost"), path = url.pathname;
    if (to.id === undefined) {
      const device = gate.accessOf(req)?.device;
      if (path === ACCESS_PATH) {
        const access = gate.accessOf(req);
        if (access?.via !== "device") return plain(res, 403, "Refused: this is for a person in a browser");
        return void askAccess({ gate, origin: o.server.origin, connected, prefix, safety: safetyFor, changed: () => void look() }, req, access).then((said) => {
          if (!said || res.headersSent) return void res.destroy();
          res.writeHead(said.status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", ...MARKS, ...(said.status >= 400 ? { connection: "close" } : {}) });
          res.end(JSON.stringify(said.body));
        }).catch((e: Error) => (log(`Qixi: who may come in: ${e.message}`), res.destroy()));
      }
      // A backup that was asked for there: it holds the sign-in files. For the server admin alone, as the ticket says.
      if (device && handleBackup(path, req, res)) return;
      if (path === KBS_PATH) return device ? void api.answer(req, res, device, MARKS) : plain(res, 403, "Refused: this is for a person in a browser");
      if (path === "/sw.js" || path === "/registerSW.js") {
        // The page's offline copy (page-visits.ts) is of one knowledge base: with several there is none, and one from before goes.
        // This one only says so when the server is away (Q0180).
        res.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store", ...MARKS });
        return res.end(path === "/sw.js" ? AWAY_WORKER : AWAY_REGISTER);
      }
      if (req.method === "GET" || req.method === "HEAD") {
        const [dist, rel] = path.startsWith(NIULANG_BASE) ? [o.dist.niulang, path.slice(NIULANG_BASE.length - 1)] : [o.dist.zhinu, path];
        const file = /\.[a-z0-9]+$/i.test(path) && !path.endsWith(".html") ? builtFile(dist, rel) : undefined;
        if (file) {
          for (const [k, v] of Object.entries({ ...MARKS, "content-security-policy": pagesPolicy(req.headers["user-agent"]), "x-content-type-options": "nosniff" })) res.setHeader(k, v);
          return sendFile(res, file, dist);
        }
        if (wantsPage(req)) {
          const me = personOf(req), from = cameFrom(req, o.server.origin);
          // The plain address leads to theirs, also when they may look at the shared one like everybody else.
          // So does a file or link shared to the installed app (Q0260).
          const own = /^\/(niulang\/?)?$/.test(path) && (!url.search || url.search.startsWith("?share")) && me ? api.home(me.id) : undefined;
          const at = (from === undefined ? own : undefined) ?? isIn(kbs.get(from ?? SHARED), me?.id)?.id ?? own;
          if (at === undefined) return me && !api.home(me.id) ? nowhere(res, me.name) : notHere(res);
          res.writeHead(302, { location: `/k/${at}${path}${url.search}`, "cache-control": "no-store", ...MARKS });
          return res.end();
        }
      }
      return plain(res, 404, "Which knowledge base? On this server an address says it: /k/<knowledge base>/…. Load the page again.");
    }
    const kb = allowed(req);
    // What was shared went to the one that was open last (Q0260), which they may have left since: then to theirs.
    if (!kb && wantsPage(req) && url.search.startsWith("?share")) {
      const me = personOf(req), own = me && api.home(me.id);
      if (own) return void res.writeHead(302, { location: `/k/${own}/${url.search}`, "cache-control": "no-store", ...MARKS }).end();
    }
    if (!kb) return wantsPage(req) ? notHere(res) : plain(res, 404, NOT_HERE);
    void pass(req, res, kb);
  });
  const nowhere = (res: ServerResponse, person: string) => {
    const nonce = randomBytes(16).toString("base64");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": pagePolicy(nonce), "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", ...MARKS });
    res.end(pageFor(res.req, nowherePage({ nonce, person, ask: KBS_PATH })));
  };
  const notHere = (res: ServerResponse) => {
    // Always the same bytes, whether it is there or not; nothing on the page is anybody's words, so nothing hangs on this one being a secret.
    const nonce = "not-here";
    res.writeHead(404, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": pagePolicy(nonce), ...MARKS });
    res.end(wordsPage({ nonce, title: "Not here", text: `${NOT_HERE}. Ask whoever sent you the link.` }));
  };

  /** The connections of now, each with the request that opened it. */
  const open = new Map<Duplex, IncomingMessage>();
  const connected = () => new Set([...open.values()].flatMap((req) => gate.accessOf(req)?.device ?? []));
  const prefix = (kb: string, device: string) => {
    const d = gate.store.byDevice(device), at = kb === SHARED ? undefined : isIn(kbs.get(kb), d && gate.store.personId(d.person));
    return at ? `/k/${at.id}` : "";
  };
  /** Reports, blocks and OKs (Q0420): the front keeps them, and the rooms they are about are in a knowledge base's process. */
  const safetyFor = (id: string, device: string): SafetyHost => {
    const d = gate.store.byDevice(device), me = d && gate.store.personId(d.person), kb = isIn(kbs.get(id || SHARED), me);
    const everybody = () => gate.store.people();
    return {
      safety: gate.safety, reports: gate.reports, named: (name) => gate.store.named(name), people: everybody, admins: () => everybody().filter((p) => p.level === "owner"), operator: o.server.operator, ...(o.server.rulesLater ? { rulesLater: true as const } : {}),
      // Of somebody's own one not even the name is anybody else's to know (Q0141).
      kb: kb && { id: kb.id, ...(kb.own ? {} : { name: kb.name }) },
      here: () => (kb && !members(kb).some((m) => m.id === me && m.looks) ? everybody().filter((p) => members(kb).some((m) => m.id === p.id && !m.looks)) : []),
      rooms: async (at, f) => {
        const there = kbs.get(at);
        if (!there) throw new Error("That knowledge base isn't here any more");
        const { running, done } = await awake(there, me);
        try {
          if (!running.rooms) throw new Error("The shared rooms can't be reached just now");
          return await f(running.rooms);
        } finally {
          done();
        }
      },
      tell: (fact) => notices.of("").tell(fact),
      told: () => look(),
    };
  };
  /** Who isn't in it any more is out, also if its process doesn't do what it is told. Who still is was here today. */
  const holdOpen = () => {
    for (const [socket, req] of open) {
      let still = false;
      try {
        const a = gate.accessOf(req);
        still = !!allowed(req);
        if (still && a?.via === "device") gate.store.seen(a.device!);
      } catch (e) {
        log(`Qixi: a connection that is open: ${(e as Error).message}`);
      }
      if (!still) socket.destroy();
    }
  };
  http.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => void (async () => {
    open.set(socket, req);
    socket.once("close", () => open.delete(socket));
    socket.on("error", () => socket.destroy());
    const no = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () => socket.destroy());
    const kb = goes.get(req)?.id === undefined ? undefined : allowed(req);
    if (!kb) return void no("404 Not Found");
    if (!bodyOf(req, true)) return void no("400 Bad Request");
    let lease;
    try {
      lease = await awake(kb, personOf(req)?.id);
    } catch {
      return void no("503 Service Unavailable");
    }
    const { running, done } = lease;
    if (socket.destroyed) return done();
    arrived(kb, req);
    socket.once("close", done);
    const up = request({ ...where(running), path: req.url, headers: headersOn(req, running.key, true) as never, agent: false });
    socket.once("close", () => up.destroy());
    up.on("error", () => no("502 Bad Gateway"));
    up.on("response", (r) => {
      r.on("error", () => undefined).resume();
      const status = statusOf(r) ?? 502;
      no(`${status} ${STATUS_CODES[status] ?? ""}`);
    });
    up.on("upgrade", (r, inner, first) => {
      inner.on("error", () => inner.destroy());
      const lines = ["HTTP/1.1 101 Switching Protocols"];
      for (let i = 0; i < r.rawHeaders.length; i += 2) if (!NOT_THEIRS.has(r.rawHeaders[i]!.toLowerCase())) lines.push(`${r.rawHeaders[i]}: ${r.rawHeaders[i + 1]}`);
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (first.length) socket.write(first);
      if (head.length) inner.write(head);
      inner.pipe(socket).pipe(inner);
      inner.once("close", () => socket.destroy());
      socket.once("close", () => inner.destroy());
    });
    up.end();
  })().catch((e: Error) => {
    log(`Qixi: a connection: ${e.message}`);
    socket.destroy();
  }));

  // A program's key (Q0081), at /mcp: the gate has checked it and hands the request over.
  gate.programs = (req, res) => {
    // Without a knowledge base in its address, the shared one; the program of somebody who isn't in that gets to theirs.
    const me = personOf(req), kb = goes.get(req)?.id !== undefined ? allowed(req) : me && kbs.get(api.home(me.id) ?? "");
    if (!kb) return plain(res, 404, NOT_HERE);
    void pass(req, res, kb);
  };
  // A person's own computer (Q0270): the gate has checked its link. As below, it wakes no process and keeps none awake: while theirs
  // sleeps nobody writes in it, so there is nothing for it to do.
  gate.computers = (req, res, link, path) => void toComputer(req, res, link, path).catch((e: Error) => {
    // Never "ended": the program would forget a connection that is good.
    log(`Qixi: a person's computer: ${e.message}`);
    plain(res, 503, NO_ANSWER);
  });
  const toComputer = async (req: IncomingMessage, res: ServerResponse, link: string, path: string): Promise<void> => {
    let gone = false;
    res.once("close", () => (gone = true));
    // Read directly: what can't be read throws here, and isn't "nobody".
    const d = gate.store.byDevice(link), me = d && gate.store.personId(d.person);
    const all = me === undefined ? [] : kbs.list().map((x) => ({ kb: x, here: o.who(x).some((m) => m.id === me) }));
    const id = goes.get(req)?.id ?? (me === undefined ? undefined : api.home(me)), kb = all.find((x) => x.here && x.kb.id === id)?.kb;
    if (!kb) return refuse(res, "ended", "You aren't in this knowledge base any more");
    const there = processes.awake().find((x) => x.kb.id === kb.id), body = bodyOf(req);
    if (!body) return refuse(res, "bad", "That request can't be read");
    if (!there) {
      if (path !== CONNECT_PATHS.next) return refuse(res, "gone", "This work is over in Qixi");
      req.resume();
      const t = setTimeout(() => {
        if (gone) return;
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify({ v: CONNECT_VERSION, jobs: [], stop: [] } satisfies NextReply));
      }, 5000);
      return void res.once("close", () => clearTimeout(t));
    }
    // It has to know of a computer that was connected a moment ago.
    await tell(there.kb, there.running as KbProcess);
    if (!gone) send(req, res, there.kb, there.running as KbProcess, body, () => gone);
  };
  // An agent that waits to be called (Q0124). Its token is known only to the process that gave it, so one that sleeps has none:
  // nobody wakes a process with this. It takes no place either: it isn't put to sleep for it, but gives way to who needs the place.
  gate.watching = (req, res, token) => {
    const id = goes.get(req)?.id ?? SHARED, there = processes.awake().find((x) => x.kb.id === id);
    // As the process says it of a wrong token: whether there is such a knowledge base isn't said (who knows its
    // id could tell an awake one by how long the answer takes).
    // A person's key, sent here by mistake, isn't passed on.
    let known = true;
    try {
      known = !!gate.store.byToken(token);
    } catch {
      // the list can't be read: nobody can tell
    }
    if (!there || known || bodyOf(req) !== "none") return void res.writeHead(401, ROOM_WATCH_HEAD).end(`${ROOM_WATCH_SAYS.stop}\n`);
    let gone = false;
    res.once("close", () => (gone = true));
    try {
      send(req, res, there.kb, there.running as KbProcess, "none", () => gone, token);
    } catch (e) {
      log(`Qixi: ${there.kb.id}: ${(e as Error).message}`);
      plain(res, 502, NO_ANSWER);
    }
  };
  // What an agent reads to connect itself (Q0127) names the address of the knowledge base it asked under; whether that is there isn't said.
  gate.prefixOf = (req) => (goes.get(req)?.id ? `/k/${goes.get(req)!.id}` : "");
  gate.guard(http);
  // Before the gate: which knowledge base, and the address without it. So the gate sees the addresses it knows, and what
  // the front decides on is exactly what the process gets.
  const emit = http.emit.bind(http) as (event: string, ...args: unknown[]) => boolean;
  http.emit = ((event: string, ...args: unknown[]) => {
    if (event === "request" || event === "upgrade") {
      const req = args[0] as IncomingMessage;
      goes.set(req, { id: undefined });
      let url: URL | undefined;
      try {
        url = new URL(req.url ?? "/", "http://localhost");
      } catch {
        /* no address: the gate says so */
      }
      const k = url && !(req.url ?? "").startsWith("//") ? kbOfPath(url.pathname) : undefined;
      if (k && url) {
        if (k.rest === "" && event === "request") {
          const res = args[1] as ServerResponse;
          res.writeHead(302, { location: `${k.prefix}/${url.search}`, "cache-control": "no-store", ...MARKS });
          res.end();
          return true;
        }
        // After `//` the process would read a host where the front reads a path: such an address is nobody's.
        const same = !k.rest.startsWith("//");
        goes.set(req, { id: same ? k.id : "" });
        if (same) req.url = `${k.rest || "/"}${url.search}`;
      }
    }
    return emit(event, ...args);
  }) as Server["emit"];

  /**
   * What removed people left in knowledge bases that sleep: a key of their own at an AI service. Nobody can use it from the moment they are
   * removed; it is off the disk a few seconds later the first time (the code for it is loaded then), or at a next look. A process does it for its own, but one that is
   * only theirs never starts again (Q0119).
   */
  let forgetting: Promise<void> | undefined;
  const forgotten = new Map<string, string>(), cant = new Map<string, string>();
  /** Accounts that are deleted (Q0400, leaving.ts). */
  const leave = leavings({
    kbs, store: gate.store, who: members, log,
    async forget(kb, who) {
      const l = await awake(kb);
      try {
        await l.running.leave(who);
      } finally {
        l.done();
      }
    },
    async empty(kb) {
      if (kb.id === SHARED) throw new Error("Global stays");
      await processes.end(kb.id);
      if (!processes.asleep(kb.id)) throw new Error("its process hasn't ended");
      if (o.apart) return o.apart.empty(kb);
      for (const d of [kb.folder, kb.config]) rmSync(d, { recursive: true, force: true });
    },
  });
  /** What was deleted 30 days ago in somebody's private one (Q0590, trash-days.ts). */
  const erase = trashDays({
    kbs, dir: gate.store.dir, log, ...(o.now ? { now: o.now } : {}),
    async erase(kb, now) {
      const l = await awake(kb);
      try {
        return await l.running.eraseTrash(now);
      } finally {
        l.done();
      }
    },
  });
  /** One at a time: with a process to start it takes longer than from one look to the next. */
  // Not begun before `forgetting` is there: taking somebody off the list calls `look`, and so this, in the middle of it.
  const forget = () => (forgetting ??= Promise.resolve().then(leave).then(forgetNow).then(erase).finally(() => (forgetting = undefined)));
  const forgetNow = async () => {
    try {
      const gone = gate.store.removed(), upTo = `${gone.length} ${gone.at(-1)?.id}`, there = [...kbs.list(), ...kbs.deleted()];
      for (const id of [...cant.keys()]) if (!there.some((kb) => kb.id === id)) cant.delete(id);
      for (const kb of gone.length ? there : []) {
        if (o.apart) {
          // Its settings are closed to the front. One that has such keys, or may have got some since the server started, is woken once and does it itself.
          if (forgotten.get(kb.id) === upTo || !processes.asleep(kb.id) || !(o.apart.found().get(kb.id)?.keys || opened.has(kb.id))) continue;
          await awake(kb).then((l) => (l.done(), forgotten.set(kb.id, upTo), cant.delete(kb.id)), (e: Error) => {
            if (!cant.has(kb.id)) log(`Qixi: the AI key of somebody who was removed may still be in ${kb.id}: ${e.message}`);
            cant.set(kb.id, e.message);
          });
          continue;
        }
        if (forgotten.get(kb.id) === upTo || !existsSync(join(kb.config, "ai-own-keys.json"))) continue;
        const { forgetOwnKeys } = await import("@zhinu/server/own-keys");
        if (!processes.asleep(kb.id)) continue; // it does it itself; looked at again
        try {
          forgetOwnKeys(kb.config, gate.store);
          forgotten.set(kb.id, upTo);
          cant.delete(kb.id);
        } catch (e) {
          // Not done: tried again at the next look, and the owner is told, without where.
          const why = (e as Error).message;
          if (cant.get(kb.id) !== why) log(`Qixi: the AI key of somebody who was removed is still in ${kb.config}: ${why}`);
          cant.set(kb.id, why);
        }
      }
      gate.store.setKeysLeft(cant.size > 0);
    } catch (e) {
      log(`Qixi: keys of people who were removed couldn't be taken away: ${(e as Error).message}`);
    }
  };
  const look = async () => {
    void forget();
    // A deleted one's rooms aren't there for anybody: its links with Discord end, also if it comes back.
    for (const id of o.discord?.linkedKbs() ?? []) if (!kbs.get(id)) o.discord!.forget(id); // never throws
    await Promise.all(processes.awake().map(({ kb, running }) => tell(kb, running as KbProcess).catch(() => undefined)));
    holdOpen();
    await processes.tidy();
  };
  gate.onChange = () => void look();
  gate.onAsking = () => void look();
  void forget();
  const every = setInterval(() => void look(), o.lookMs ?? LOOK_MS);
  for (const [app, d] of Object.entries(o.dist)) if (!existsSync(d)) throw new Error(`${app}'s built pages aren't in ${d} (run pnpm --filter @qixi/server-app build:pages)`);
  await new Promise<void>((ok, no) => {
    http.once("error", no);
    http.listen(o.port, "127.0.0.1", () => (http.off("error", no), ok()));
  });
  return {
    http, processes, look: () => look().then(() => forgetting), port: (http.address() as AddressInfo).port,
    async close() {
      clearInterval(every);
      o.discord?.close();
      gate.close();
      const closed = new Promise<void>((ok) => http.close(() => ok()));
      await processes.close();
      await forgetting;
      if (!o.apart) await forgetNow(); // a backup may be what it stops for
      http.closeAllConnections();
      for (const s of open.keys()) s.destroy(); // Node leaves those that became something else
      await closed;
    },
  };
}

/** All that a process hears of the server's people. */
export const peopleIn = (gate: Gate, kb: KbEntry, members: readonly KbMember[]): PeopleHere =>
  peopleHere(gate.store, members, { safety: gate.safety, private: isPrivate(kb) && !kb.paused, was: (id) => !!kb.people?.some((p) => p.id === id), ...(kb.id === SHARED ? { server: { asking: gate.waiting() } } : {}) });

/** The knowledge base of the page of this server that led here, if one did. */
function cameFrom(req: IncomingMessage, origin: string): string | undefined {
  try {
    const u = new URL(req.headers.referer ?? "");
    return u.origin === origin ? kbOfPath(u.pathname)?.id : undefined;
  } catch {
    return undefined;
  }
}
