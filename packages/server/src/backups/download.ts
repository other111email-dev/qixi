/**
 * Downloading a backup (Qixi Q0065). `backups.download` gives an owner a one-time address; `GET /api/backup/<ticket>`
 * answers it once, within a minute, and only for the signed-in device that asked, while its person is still an owner.
 * One at a time for the whole server. The file goes through in pieces and is never whole in memory; its checksum is
 * compared on the way, and the last piece held back until it fits, so a damaged one ends as a failed download.
 */
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { stat } from "node:fs/promises";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import type { BackupLink, BackupMethods, BackupsState } from "@zhinu/core";
import { type Access, requestAccess } from "../access/gate.ts";
import type { AccessCaller, AccessHandlerHost } from "../access/handlers.ts";
import { KB_ID_ENV } from "../several.ts";
import { DesignsOnly } from "./designs-only.ts";
import { askForBackup, backupFile, backupFolder, backupsState } from "./folder.ts";

export const PREFIX = "/api/backup/";
const TICKET_MS = 60_000;
/** A download that has stood still this long is over: the next one may start. */
const STALLED_MS = 2 * 60_000;

interface Ticket {
  device: string;
  person: string;
  dir: string;
  name: string;
  designsOnly: boolean;
  file: string;
  ends: number;
}
const tickets = new Map<string, Ticket>();
let going: { name: string; person: string } | undefined;

type Handlers = { [M in keyof BackupMethods]: (params: BackupMethods[M]["params"], c: AccessCaller) => BackupMethods[M]["result"] };

/** The session's `backups.*` methods. methods.ts has kept everyone but owners out; here, everyone who isn't a person at a signed-in page. */
export function backupHandlers(host: Pick<AccessHandlerHost, "gate" | "standing">): Handlers {
  const owner = (c: AccessCaller): { dir: string; device: string; person: string } => {
    // The built-in chat's agents, those of a signed-in device and those with the token: a backup holds the keys.
    if (c.actor.kind !== "human") throw new Error("Backups hold keys and sign-in data: only a person makes or fetches one, in Settings, under Backups (Q0065)");
    // One of several (Q0144): the front answers, so that no backup goes through a knowledge base's process.
    if (process.env[KB_ID_ENV]) throw new Error("On this server that is asked of Qixi itself, not of a knowledge base. Load the page again");
    const dir = backupFolder(), device = c.access?.device, person = host.standing(c)?.person;
    if (!dir || !host.gate()?.signIn) throw new Error("This Qixi makes no backups itself: only one that was set up as a server for others does");
    if (c.access?.via !== "device" || !device || !person) throw new Error("Sign in as a server admin first");
    return { dir, device, person };
  };
  const state = (dir: string): BackupsState => ({ ...backupsState(dir), ...(going ? { downloading: going } : {}) });
  const free = () => {
    if (going) throw new Error(`${going.person} is downloading a backup now: one at a time`);
  };
  return {
    "backups.list": (_p, c) => state(owner(c).dir),
    "backups.make": (_p, c) => {
      const { dir, person } = owner(c);
      free();
      askForBackup(dir);
      console.log(`Backups: ${person} asked for one now`);
      return state(dir);
    },
    "backups.download": ({ name, designsOnly }, c): BackupLink => {
      const { dir, device, person } = owner(c), now = Date.now();
      free();
      const b = backupFile(dir, String(name));
      for (const [k, t] of tickets) if (t.ends < now || t.device === device) tickets.delete(k);
      const code = randomBytes(32).toString("base64url"), when = b.at.replace(/[-:]|\.\d+Z$/g, "").replace("T", "-");
      const file = designsOnly === true ? `qixi-designs-only-${when}.tar.gz` : `qixi-full-backup-with-keys-${when}.tar.gz`;
      tickets.set(code, { device, person, dir, name: String(name), designsOnly: designsOnly === true, file, ends: now + TICKET_MS });
      return { path: PREFIX + code, file };
    },
  };
}

/** Passes everything on but the last piece, which waits until the checksum fits and the person may still have it. */
function checked(sha256: string | undefined, allowed: () => boolean): Transform {
  const hash = createHash("sha256");
  let last: Buffer | undefined, looked = Date.now();
  return new Transform({
    transform(chunk: Buffer, _e, done) {
      hash.update(chunk);
      const now = Date.now();
      if (now - looked > 1000) {
        looked = now;
        if (!allowed()) return done(new Error("the person is no longer signed in as a server admin"));
      }
      const send = last;
      last = chunk;
      done(null, send);
    },
    flush(done) {
      if (sha256 && hash.digest("hex") !== sha256) return done(new Error("the file is damaged: it isn't what was written"));
      done(null, last);
    },
  });
}

/** Answers `/api/backup/…`; false for anything else. The gate has let the request in. */
export function handleBackup(pathname: string, req: IncomingMessage, res: ServerResponse): boolean {
  if (!pathname.startsWith(PREFIX)) return false;
  void send(pathname.slice(PREFIX.length), req, res);
  return true;
}

async function send(code: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const say = (status: number, words: string) => {
    res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    res.end(`${words}\n`);
  };
  if (req.method !== "GET") return say(405, "Only a download is answered here");
  const t = tickets.get(code), who = requestAccess(req);
  const mine = (a: Access | undefined) => !!t && a?.via === "device" && a.device === t.device;
  // Someone else's try doesn't use it up; nobody learns whether an address was ever one.
  if (!t || t.ends < Date.now() || !mine(who?.access) || who!.standing.level !== "owner") return say(404, "This address works once, for a minute, for the person who asked. Ask again in Settings, under Backups");
  tickets.delete(code);
  if (going) return say(409, `${going.person} is downloading a backup now: one at a time`);
  going = { name: t.name, person: t.person };
  const what = `${t.name}${t.designsOnly ? " without keys and sign-in data" : ""}`;
  try {
    const b = backupFile(t.dir, t.name), bytes = (await stat(b.path)).size;
    const allowed = () => requestAccess(req)?.standing.level === "owner";
    res.setTimeout(STALLED_MS, () => res.destroy());
    res.writeHead(200, {
      "content-type": "application/gzip", "content-disposition": `attachment; filename="${t.file}"`,
      "cache-control": "no-store, private", "referrer-policy": "no-referrer", ...(t.designsOnly ? {} : { "content-length": bytes }),
    });
    const file = createReadStream(b.path, { highWaterMark: 256 * 1024 }), whole = checked(b.sha256, allowed);
    if (t.designsOnly) await pipeline(file, whole, createGunzip(), new DesignsOnly(), createGzip(), res);
    else await pipeline(file, whole, res);
    console.log(`Backups: ${t.person} downloaded ${what}`);
  } catch (e) {
    const { code: c, message } = e as NodeJS.ErrnoException;
    console.error(`Backups: ${t.person}'s download of ${what} ended early: ${c === "ERR_STREAM_PREMATURE_CLOSE" ? "the connection closed" : message}`);
    if (!res.headersSent) say(500, message);
    else res.destroy();
  } finally {
    going = undefined;
  }
}
