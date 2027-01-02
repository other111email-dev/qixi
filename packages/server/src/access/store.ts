/**
 * Who may connect (Qixi Q0058): the people, their one-time invite links and their signed-in devices, in
 * `<config>/access.json` (0600). Only SHA-256 hashes of links and cookies are kept: they are 256 random bits, so a
 * fast hash is enough (nothing to guess), and reading the file gives nobody a way in.
 *
 *  - An invite is for a named person, works once and ends after INVITE_HOURS.
 *  - A device is a browser that opened one; its cookie ends after DEVICE_DAYS, or when the device is removed.
 *  - A person has one access level (owner, editor, viewer) on every device of theirs; it is read at every call. They stay
 *    on the list, with what an owner opened to them, until an owner removes them: signed out isn't removed.
 *
 * The file is read again when it changed (`zhinu people …` writes it too), and written whole under a lock, so a used
 * link can't come back. This is not a cache; its size is bounded all the same: ended links and devices are dropped at
 * every write, and MAX_PEOPLE / MAX_INVITES / MAX_DEVICES refuse more.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type AccessAccount, type AccessAnyone, type AccessAsk, type AccessDevice, type AccessInvite, type AccessLevel, type AccessPerson, AccessRefusal, CONNECT_LIMITS, CONNECT_LINK, CONNECT_SWITCHED, type ConnectAi, type KbsMine, LEAVE_DAYS, type OwnDevice, PERMISSION, SERVICE_NAME, APP_SHELL } from "@zhinu/core";
import { z } from "zod";
import { type Account, type Accounts, readAccounts, type ServiceAccount, writeAccounts, writeSecret } from "./accounts.ts";
import { keepPicture, readPicture } from "./pictures.ts";
import { dayOf, type Leaving, LeavingFile, lookAt } from "./leaving.ts";
import { severalKbs } from "../several.ts";
import { ANYONE_HOURS, ANYONE_MOST, ASK_DAYS, ASK_KEPT_MS, type Asks, AsksFile, couldPassFor, looksLike, MAX_ASKS } from "./asks.ts";

export const ACCESS_SCHEMA_VERSION = 1;
/** Choices, not measurements (Q0058): a link is for now, a device is asked again a few times a year. */
export const INVITE_HOURS = 24;
export const DEVICE_DAYS = 90;
/** A browser nobody used for so long signs nobody in any more (Q0290, chosen). Programs aren't asked: an agent may have a quiet month. */
export const IDLE_DAYS = 30;
export const MAX_PEOPLE = 200;
export const MAX_INVITES = 50;
export const MAX_DEVICES = 200;
/** Programs of one person: nobody fills the list of devices for the others. */
export const MAX_PROGRAMS = 10;
/** How long the one-time code in a setup message for a person's own agent works (Q0127). */
export const SETUP_CODE_MINUTES = 15;
/** Browsers one account keeps signed in: one more ends the one not seen for longest, so nobody fills the list for the others. */
export const MAX_ACCOUNT_DEVICES = 10;
/** People one person brought to the server who haven't signed in yet (Q0117), and fewer for one who was brought: nobody fills the list for the others. */
export const MAX_BROUGHT = 10, MAX_GUEST_BROUGHT = 3;
/**
 * Everybody who came through one person whom an owner let in, also through those they brought (Q0117), and the browsers of all of them. And
 * what is kept free for the people of the shared one, and for owners: whoever fills the lists, an owner can still invite and sign in. Chosen.
 */
export const MAX_FROM_ONE = 30, MAX_DEVICES_FROM_ONE = 60;
const KEPT_PEOPLE = 50, KEPT_INVITES = 10, KEPT_DEVICES = { guest: 50, other: 10 };
/** The link the installed app opens its own window with: used at once. */
const APP_LINK_MS = 2 * 60_000;
/**
 * `lastSeen` is for the list of devices, which says the day: written once a day per device. `called` is a program's last
 * call, for its own person only (Q0081): written at most once in ten minutes, the exact time is in memory.
 */
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

const Level = z.enum(["owner", "editor", "viewer"]);
const File = z.object({
  schemaVersion: z.literal(ACCESS_SCHEMA_VERSION),
  /** `id`: which Mei. One who is removed and invited again is another, and gets nothing of the first one's. Files from before have none until the next write. */
  people: z.array(z.object({ name: z.string(), level: Level, id: z.string().optional(), /** Here before ids came (or this computer's own person): what is kept under the name without an id is theirs. Nobody invited later. */ before: z.boolean().optional(), /** Whoever runs the machine said that the chats under this name are theirs, whatever id they carry. */ all: z.boolean().optional(), /** Not in the shared knowledge base (Q0117): in others only. `by`: the id of who brought them; `came`: they signed in once. */ guest: z.object({ by: z.string(), came: z.boolean().optional(), /** Through whom of those an owner let in they came, over however many others. */ from: z.string().optional() }).optional() })),
  /** An owner said that people who aren't owners may bring somebody new too (Q0117). */
  bringing: z.boolean().optional(),
  /** There has been an owner: a first one later isn't who set this Qixi up. */
  begun: z.boolean().optional(),
  invites: z.array(z.object({ id: z.string(), hash: z.string(), person: z.string(), by: z.string(), at: z.string(), expires: z.string(), phone: z.boolean().optional(), via: z.string().optional() })),
  /** Setup codes for a person's own agent (Q0127), one for each person. `via`: the browser that made it; the code ends with it. */
  codes: z.array(z.object({ id: z.string(), hash: z.string(), person: z.string(), at: z.string(), expires: z.string(), via: z.string(), /** For Qixi Connect (Q0270): good at /computer/pair and not at /connect. */ computer: z.literal(true).optional() })).optional(),
  /** Computers whose AI answers in their person's chat (Q0270): the second secret of a program's entry in `devices`, by its id; it ends with that one. Apart from it, so a Qixi from before drops it and never takes it for a key. */
  computers: z.array(z.object({ id: z.string(), hash: z.string(), /** Of its AIs, those that their person turned off in Your account (Q0571). */ off: z.array(z.string()).optional() })).optional(),
  devices: z.array(z.object({ id: z.string(), hash: z.string(), person: z.string(), label: z.string(), at: z.string(), expires: z.string(), lastSeen: z.string(), program: z.boolean().optional(), called: z.string().optional(), /** With several knowledge bases (Q0117, `newDevices`). "new": signed in while another could answer for the person, and nobody has said that it is theirs. "may": it may answer. Neither: from before there were several. */ mark: z.enum(["new", "may"]).optional(), /** Which others are this person's too, as said here or in one of those. */ knows: z.array(z.string()).optional(), /** It may answer only because these were idle when it came (Q0290): until one of them knows it, it ends nothing of theirs, and an account it adds proves nothing. */ past: z.array(z.string()).optional(), /** Since when it could answer for the person: as old as what showed that it is theirs. None: since it came. */ since: z.string().optional(), /** Somebody else signed in there since: its cookie is gone, so it is idle. */ left: z.literal(true).optional(), /** The browser that made this key, or the link it came in by. */ via: z.string().optional() })),
});
export type File = z.infer<typeof File>;

/**
 * `<config>/access-ids.json`: which id each person has, with their devices and unused links, so an older Qixi (`back`),
 * which knows no ids and drops them from access.json, doesn't make strangers of everybody. An id goes back to a name
 * only where one of the same devices or links is still there: nobody invited or signed in anew has one of those.
 */
const Ids = z.object({
  schemaVersion: z.literal(1),
  people: z.array(z.object({ id: z.string(), name: z.string(), before: z.boolean().optional(), all: z.boolean().optional(), has: z.array(z.string()) })),
  /** Whom an owner removed: the only thing that says that something kept under a name is another person's for sure. */
  gone: z.array(z.object({ id: z.string(), name: z.string(), before: z.boolean().optional() })).default([]),
  /** The file was missing or damaged once, or grew too long: somebody may have been removed who isn't in `gone`. */
  lost: z.boolean().optional(),
});
const MAX_GONE = 1000;
export type Ids = z.infer<typeof Ids>;

/** Through whom of those an owner let in somebody is here: themselves, if an owner invited or brought them. */
const rootOf = (p: { id?: string | undefined; guest?: { by: string; from?: string | undefined } | undefined }): string => (p.guest ? (p.guest.from ?? p.guest.by) : p.id!);
/** Somebody is an owner now: whoever came through them counts as let in by an owner. A chain with a gap in it stays as it was. */
const nowOwners = (people: readonly { id?: string | undefined; guest?: { by: string; from?: string | undefined } | undefined }[], owner: string): void => {
  for (const x of people) {
    let at = x;
    for (let n = 0; n < people.length && at.guest && at.guest.by !== owner; n++) at = people.find((p) => p.id === at.guest!.by) ?? { id: "" };
    if (x.guest && at.guest?.by === owner) x.guest.from = at.id!;
  }
};
/** The same account at the same service: by the service's own id, never by what it is called. */
const isAccount = (a: Pick<ServiceAccount, "service" | "sub">, b: Pick<ServiceAccount, "service" | "sub">) => a.service === b.service && a.sub === b.sub;
const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");
const secret = () => randomBytes(32).toString("base64url");
/** Written off by a language model, so: short groups, and no letter that looks like another. 25 of 32 signs are 125 bits, nothing to guess. */
const setupCode = () => [...randomBytes(25)].map((b, i) => (i && i % 5 === 0 ? "-" : "") + "abcdefghjkmnpqrstuvwxyz023456789"[b & 31]).join("");
/** Names that look the same are the same person. */
const same = (a: string, b: string) => fold(a) === fold(b);
/** A person's name as a key: two that differ only in case or spaces are one person. */
export const personKey = (s: string): string => fold(s);
const fold = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

/** Letters by Unicode's book that show nothing: Hangul's fillers. */
const BLANK = /[\u115F\u1160\u3164\uFFA0]/;
/** A person's name as it is kept, or why it can't be one: it ends up in every record they make. */
export function personName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.normalize("NFKC").trim().replace(/\s+/g, " ") : "";
  if (!name) throw new Error("Say who the link is for: their name");
  // No control or invisible characters (two names that look the same), and no name JavaScript objects have already.
  if (name.length > 60 || BLANK.test(name) || !/^[\p{L}\p{M}\p{N}\p{P}\p{S} ]+$/u.test(name) || !/[\p{L}\p{N}]/u.test(name) || name in {} || fold(name) in {}) throw new Error("A name is letters, digits and signs, at most 60 characters");
  return name;
}

/** "Firefox on Android", from the browser's own description. */
export function deviceLabel(userAgent: string): string {
  const browser = new RegExp(APP_SHELL).test(userAgent) ? "Qixi app" : /Electron\//.test(userAgent) ? "Qixi" : /Edg/.test(userAgent) ? "Edge" : /Firefox|FxiOS/.test(userAgent) ? "Firefox" : /Chrome|CriOS/.test(userAgent) ? "Chrome" : /Safari/.test(userAgent) ? "Safari" : "A browser";
  const os = /Android/.test(userAgent) ? "Android" : /iPhone|iPad/.test(userAgent) ? "iPhone or iPad" : /Windows/.test(userAgent) ? "Windows" : /Mac OS X/.test(userAgent) ? "macOS" : /Linux/.test(userAgent) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

/** A signed-in device as the session needs it. */
export interface SignedIn {
  device: string;
  person: string;
  level: AccessLevel;
  /** A program's key, not a browser's cookie: neither is taken for the other. */
  program?: boolean;
}

/** Who something is kept for: the name, and which person of that name. No `id`: this computer's own person, by name. */
export interface Named {
  name: string;
  id?: string;
  before?: boolean;
  /** `people take-over`: all chats under the name are theirs. */
  all?: boolean;
  /** An owner: what carries an id nobody here knows (another machine's, a list that was lost) is theirs too; not what a removed person left. */
  owner?: { removed(id: string | undefined): boolean };
}
/** Whether what `by` made, with the id it was kept with (none: from before ids), is this person's. */
export function isOf(x: { by: string; person?: string | undefined }, who: Named): boolean {
  if (!samePerson(x.by, who.name)) return false;
  if (who.id === undefined || who.all || (x.person === undefined ? who.before : x.person === who.id)) return true;
  return !!who.owner && !who.owner.removed(x.person);
}
/**
 * For what gives a right (an "always allow", a yes to send something out): kept with this, and used only where it is
 * the same. None: this computer's own person, or here before ids. What doesn't fit is left where it is, unused.
 */
export const rightsOf = (who: Named): string | undefined => (who.before ? undefined : who.id);

export class AccessStore {
  readonly dir: string;
  private readonly file: string;
  protected data: File = { schemaVersion: ACCESS_SCHEMA_VERSION, people: [], invites: [], devices: [] };
  protected stamp = "";
  /** The installed app's own window: one link and one cookie at a time, in memory, gone with the server. */
  private appLink: { hash: string; person: string; expires: number } | undefined;
  private appDevice: { hash: string; id: string; person: string } | undefined;
  /** Something changed that may end a connection (a device removed, a level changed). */
  onChange: () => void = () => undefined;
  /** Somebody asked to join, or an owner answered. */
  onAsks: () => void = () => undefined;
  readonly now: () => number;
  /** This server has several knowledge bases (Q0112). Without, whoever is in others only is let in nowhere: there is only the shared one. */
  several = severalKbs();
  private readonly asks: AsksFile;
  private readonly leaves: LeavingFile;

  constructor(configDir = process.env["ZHINU_CONFIG_DIR"] ?? join(homedir(), ".config", "zhinu"), now: () => number = Date.now) {
    this.dir = configDir;
    this.file = join(configDir, "access.json");
    this.now = now;
    this.asks = new AsksFile(configDir);
    this.leaves = new LeavingFile(configDir);
  }

  /** Undefined: there have been no ids yet. A file that can't be read gives nobody theirs back. */
  protected ids(): Ids | undefined {
    let text: string;
    try {
      text = readFileSync(join(this.dir, "access-ids.json"), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      text = "";
    }
    try {
      return Ids.parse(JSON.parse(text));
    } catch {
      return { schemaVersion: 1, people: [], gone: [], lost: true };
    }
  }

  /** The file as it is now. One that can't be read lets nobody in (never "no file, so nobody is refused"). */
  protected read(): File {
    let stamp: string;
    try {
      const s = statSync(this.file, { bigint: true });
      stamp = `${s.ino} ${s.size} ${s.mtimeNs} ${s.ctimeNs}`;
    } catch (e) {
      // Only "there is none": a disk or a folder that doesn't answer isn't a server without people.
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      this.stamp = "";
      return (this.data = { schemaVersion: ACCESS_SCHEMA_VERSION, people: [], invites: [], devices: [] });
    }
    if (stamp === this.stamp) return this.data;
    const r = File.safeParse(JSON.parse(readFileSync(this.file, "utf8")));
    if (!r.success) throw new Error(`${this.file} can't be read (${r.error.issues[0]?.message ?? "not an access file"}): nobody can sign in until it is mended or removed`);
    this.stamp = stamp;
    return (this.data = r.data);
  }

  private alive = (x: { expires: string }) => Date.parse(x.expires) > this.now();
  /**
   * It signs somebody in now (Q0290). One that was idle for too long doesn't, but its entry stays until its end: signing in there again
   * renews it (`renew`), what it made isn't ended behind its person's back, and the others are still asked about it.
   * One without a day is in use: behind the front (behind-front.ts) only those are said that are.
   */
  private inUse = (d: File["devices"][number]) => this.alive(d) && !this.idle(d);
  private idle = (d: File["devices"][number]) => !d.program && (!!d.left || Date.parse(d.lastSeen) + IDLE_DAYS * 86400_000 <= this.now());

  /** Change the file: read, change, drop what ended, write whole; under a lock, so two programs don't undo each other. */
  protected write<T>(change: (f: File) => T, /** The browser that somebody else signs out by it. */ byOther?: string): T {
    mkdirSync(this.dir, { recursive: true });
    const lock = `${this.file}.lock`;
    const until = Date.now() + 3000;
    for (;;) {
      try {
        closeSync(openSync(lock, "wx", 0o600));
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        // Left by a program that was killed: a write takes milliseconds.
        try {
          if (Date.now() - statSync(lock).mtimeMs > 10_000) rmSync(lock, { force: true });
        } catch {
          /* gone meanwhile */
        }
        if (Date.now() > until) throw new Error(`${lock} is held by another program: try again`);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      }
    }
    try {
      const f = structuredClone(this.read()), ids = this.ids();
      const hasOf = (name: string) => [...f.devices, ...f.invites].filter((x) => same(x.person, name)).map((x) => x.id);
      // No file though there were ids: what it said about removals is gone too.
      const lost = ids ? ids.lost : f.begun || f.people.some((p) => p.id) || undefined;
      // Before the change: a device that is signed out by it still says who they are.
      for (const p of f.people) {
        if (p.id) continue;
        const has = hasOf(p.name), was = ids?.people.find((x) => same(x.name, p.name) && x.has.some((h) => has.includes(h)));
        // Without an id and no ids ever: from before there were any. Later than that it may be somebody new.
        const before = ids || f.begun ? was?.before : true;
        Object.assign(p, { id: was?.id ?? randomUUID(), ...(before ? { before } : {}), ...(was?.all ? { all: true } : {}) });
      }
      if (ids?.people.length || ids?.gone.length) f.begun = true;
      const were = f.people, before = structuredClone(f.devices);
      // Whose time is over goes before the change: who comes by it isn't somebody who was there already.
      if (this.several && !f.devices.every(this.alive)) {
        f.devices = f.devices.filter(this.alive);
        this.endLeft(f, before);
      }
      const had = structuredClone(f.devices), out = change(f);
      const left = were.filter((p) => !f.people.some((x) => x.id === p.id)).map((p) => ({ id: p.id!, name: p.name, ...(p.before ? { before: true } : {}) }));
      f.invites = f.invites.filter(this.alive);
      f.devices = f.devices.filter(this.alive);
      if (this.several) this.endLeft(f, had, byOther);
      // A code ends with the browser that made it, however that went, and with its person.
      const codes = (f.codes ?? []).filter((c) => this.alive(c) && f.devices.some((d) => d.id === c.via && same(d.person, c.person)));
      if (codes.length) f.codes = codes;
      else delete f.codes;
      const computers = (f.computers ?? []).filter((c) => f.devices.some((d) => d.id === c.id && d.program));
      if (computers.length) f.computers = computers;
      else delete f.computers;
      if (f.people.some((p) => p.level === "owner")) f.begun = true;
      const now: Ids = { schemaVersion: 1, people: f.people.map((p) => ({ id: p.id!, name: p.name, ...(p.before ? { before: true } : {}), ...(p.all ? { all: true } : {}), has: hasOf(p.name) })), gone: [...(ids?.gone ?? []), ...left].slice(-MAX_GONE).map((g) => (g.id === this.nameless && g.name ? { ...g, name: "" } : g)), ...(lost || (ids?.gone.length ?? 0) + left.length > MAX_GONE ? { lost: true } : {}) };
      if (JSON.stringify(now) !== JSON.stringify(ids)) writeSecret(join(this.dir, "access-ids.json"), now);
      writeSecret(this.file, f);
      this.tidyAccounts(f, left);
      this.wentEarly(left);
      this.stamp = "";
      return out;
    } finally {
      rmSync(lock, { force: true });
    }
  }

  private levelOf(f: File, person: string): AccessLevel | undefined {
    const p = f.people.find((x) => same(x.name, person));
    return p?.guest && !this.several ? undefined : p?.level;
  }

  /** A one-time link's code for a person. An earlier unused link of theirs made the same way is replaced. */
  invite(o: { person: string; level: AccessLevel; by: string; phone?: boolean; via?: string }): { id: string; code: string; person: string; level: AccessLevel; expires: string } {
    const name = personName(o.person);
    const level = Level.parse(o.level);
    const code = secret();
    const made = this.write((f) => {
      const known = f.people.find((p) => same(p.name, name));
      // The name is the person: a second "Ben" with other rights would speak as the first.
      if (known && !known.guest && known.level !== level) throw new Error(`${known.name} is already here with the permission ${PERMISSION[known.level]}: change what they may do instead, or use another name`);
      if (!known) this.nameFree(f, name);
      if (!known && f.people.length >= MAX_PEOPLE) throw new Error(`There are ${MAX_PEOPLE} people already: remove some first`);
      // This computer's own person puts themselves on the list: a server's first owner, or from the app or without sign-in.
      const own = this.signInOff || (!!this.appPerson && same(name, this.appPerson)) || (!f.begun && level === "owner" && !f.people.some((p) => p.level === "owner"));
      if (!known) f.people.push({ name, level, id: randomUUID(), ...(own ? { before: true } : {}) });
      const person = known?.name ?? name;
      f.invites = f.invites.filter((i) => this.alive(i) && !(same(i.person, person) && !!i.phone === !!o.phone));
      if (f.invites.length >= MAX_INVITES) throw new Error(`There are ${MAX_INVITES} unused links already: cancel some first`);
      const at = this.now();
      const i = { id: randomUUID(), hash: hash(code), person, by: o.by, at: new Date(at).toISOString(), expires: new Date(at + INVITE_HOURS * 3600_000).toISOString(), ...(o.phone ? { phone: true } : {}), ...(o.via && this.several ? { via: o.via } : {}) };
      f.invites.push(i);
      return i;
    });
    return { id: made.id, code, person: made.person, level: this.levelOf(this.read(), made.person) ?? level, expires: made.expires };
  }

  // ---- people of other knowledge bases than the shared one (Q0117) ----

  /**
   * A link for somebody new, whom a person here brings to a knowledge base of theirs: on the list, but not in the shared
   * one. Never for somebody who is here: whoever has a link signs in as whom it is for. `again`: another link for one they
   * brought who hasn't come yet.
   */
  bring(o: { person: string; by: { id: string; name: string }; again?: boolean }): { id: string; code: string; person: string; personId: string; expires: string } {
    const name = personName(o.person), code = secret(), at = this.now();
    return this.write((f) => {
      const waits = (p: File["people"][number]) => p.guest?.by === o.by.id && !p.guest.came;
      const by = f.people.find((x) => x.id === o.by.id), owner = by?.level === "owner", from = by ? rootOf(by) : o.by.id, brought = from !== o.by.id;
      let p = f.people.find((x) => same(x.name, name));
      if (o.again) {
        if (!p || !waits(p)) throw new AccessRefusal(`Only somebody you brought here, who hasn't signed in yet, gets another link from you. For a new device, ${name} asks the owner of this Qixi`);
      } else {
        if (p || f.people.some((x) => looksLike(x.name, name))) throw new AccessRefusal(`"${name}" is somebody's name on this server already, or looks like one. Choose another name`);
        this.nameFree(f, name);
        if (!f.bringing && !owner) throw new AccessRefusal("On this Qixi only its owners bring somebody new. Ask one of them for a link; whoever is here already you can let in yourself");
        const brood = f.people.filter((x) => x.guest && x.id !== from && rootOf(x) === from);
        if (f.people.length >= MAX_PEOPLE - (owner ? 0 : KEPT_PEOPLE)) throw new AccessRefusal("This Qixi is full: its owner has to remove somebody first");
        // Each counts their own: whom a guest invites and who never comes is not in the way of the one who brought them, nor are all of a guest's.
        const waiting = brought ? MAX_GUEST_BROUGHT : MAX_BROUGHT;
        if (f.people.filter(waits).length >= waiting) throw new AccessRefusal(`${waiting} people you invited haven't come yet: wait for them, or take some out first`);
        if (!owner && brood.length >= MAX_FROM_ONE - (brought ? MAX_BROUGHT : 0)) throw new AccessRefusal(`${brood.length} people came here through the same person, as many as may. The owner of this Qixi can invite more`);
        // Whom an owner brings an owner let in: they don't take the owner's places, nor each other's.
        const id = randomUUID();
        p = { name, level: "viewer", id, guest: { by: o.by.id, from: owner ? id : from } };
        f.people.push(p);
      }
      const person = p.name;
      f.invites = f.invites.filter((i) => this.alive(i) && !same(i.person, person));
      if (f.invites.length >= MAX_INVITES - (owner ? 0 : KEPT_INVITES)) throw new AccessRefusal("Too many links are unused on this server just now. Try again tomorrow");
      const i = { id: randomUUID(), hash: hash(code), person, by: o.by.name, at: new Date(at).toISOString(), expires: new Date(at + INVITE_HOURS * 3600_000).toISOString() };
      f.invites.push(i);
      return { id: i.id, code, person, personId: p.id!, expires: i.expires };
    });
  }
  /** Whether people who aren't owners may bring somebody new; an owner's to say. */
  bringing(): boolean {
    return !!this.read().bringing;
  }
  /** Through whom of those an owner let in somebody is here: limits count them together. */
  through(id: string): string {
    const p = this.read().people.find((x) => x.id === id);
    return p ? rootOf(p) : id;
  }
  setBringing(on: boolean): void {
    this.write((f) => {
      if (on) f.bringing = true;
      else delete f.bringing;
    });
  }
  /** Taken back before they came: nobody of that name is on the server then. */
  unbring(id: string, by: string): void {
    const p = this.read().people.find((x) => x.id === id);
    if (p?.guest?.by === by && !p.guest.came) this.removePerson(p.name);
  }
  /** Into the shared knowledge base, or out of it: an owner's to say. */
  setShared(id: string, to: AccessLevel | undefined, by: string): void {
    this.write((f) => {
      const p = f.people.find((x) => x.id === id);
      if (!p) throw new AccessRefusal("They aren't on this server any more");
      if (to) {
        delete p.guest;
        p.level = to;
      } else if (p.level === "owner") throw new AccessRefusal("An owner of the server is always in Global");
      else p.guest = { by, came: true, from: p.id! };
    });
    this.onChange();
  }

  /** The installed app's own link: for the person at this computer, as owner, for the next two minutes. */
  appCode(person: string): string {
    const code = secret();
    this.appLink = { hash: hash(code), person, expires: this.now() + APP_LINK_MS };
    return code;
  }

  /** Who a link is for, without using it. `app`: the installed app's own (signs in without asking). */
  look(code: string): { person: string; level: AccessLevel; app: boolean } | undefined {
    const h = hash(code);
    if (this.appLink?.hash === h && this.appLink.expires > this.now()) return { person: this.appLink.person, level: "owner", app: true };
    const f = this.read();
    const i = f.invites.find((x) => x.hash === h && this.alive(x));
    const level = i && this.levelOf(f, i.person);
    return i && level ? { person: i.person, level, app: false } : undefined;
  }

  /**
   * Use a link: once. The cookie's value for this device, or undefined (unknown, used, ended). `account`: from now on they
   * sign in with it too; when it can't be theirs, that is refused and the link stays unused.
   */
  redeem(code: string, userAgent: string, account?: ServiceAccount, was?: string): { token: string; person: string; days?: number } | undefined {
    const h = hash(code);
    const token = secret();
    if (this.appLink?.hash === h) {
      if (account) return undefined;
      const l = this.appLink;
      this.appLink = undefined;
      if (l.expires <= this.now()) return undefined;
      this.appDevice = { hash: hash(token), id: `app-${randomUUID()}`, person: l.person };
      this.onChange();
      return { token, person: l.person };
    }
    if (!this.look(code)) return undefined;
    return this.write((f) => {
      const i = f.invites.find((x) => x.hash === h && this.alive(x));
      if (!i) return undefined;
      const person = f.people.find((p) => same(p.name, i.person));
      if (!person) return undefined;
      if (account) this.addAccount(f, person, account, (a, proof) => this.renew(f, person.name, token, userAgent, was, a, proof) || this.addDevice(f, person.name, token, userAgent, a, i.via, proof));
      else if (!this.renew(f, i.person, token, userAgent, was)) this.addDevice(f, i.person, token, userAgent, undefined, i.via);
      f.invites = f.invites.filter((x) => x !== i);
      return { token, person: i.person, days: DEVICE_DAYS };
    });
  }

  /** Refuses one more device when the list is full; with several knowledge bases sooner for those whom no owner let in. */
  private roomFor(f: File, person: string): void {
    const p = f.people.find((x) => same(x.name, person)), live = f.devices.filter(this.alive);
    const kept = !this.several || p?.level === "owner" ? 0 : p?.guest ? KEPT_DEVICES.guest : KEPT_DEVICES.other;
    if (live.length >= MAX_DEVICES - kept) throw new AccessRefusal(`${MAX_DEVICES - kept} devices are signed in already: the owner has to remove some first`);
    if (!this.several || !p?.guest) return;
    const root = rootOf(p), theirs = f.people.filter((x) => x.guest && rootOf(x) === root);
    if (live.filter((d) => theirs.some((x) => same(x.name, d.person))).length >= MAX_DEVICES_FROM_ONE) throw new AccessRefusal(`${MAX_DEVICES_FROM_ONE} devices of people who came here through the same person are signed in already: sign one of yours out first`);
  }

  /**
   * Whoever runs the server can make a link in anybody's name, so a person's browsers ask about each other (Q0117).
   *
   *  - Each is told of every other one that nobody has said is theirs, older ones too.
   *  - One that is new answers nothing until another one said yes to it. The first may answer: the one that signs in while no other could,
   *    as after the invitation, or after "sign out everywhere" and a new link. Nobody has vouched for it, so later ones are told of it.
   *  - A yes goes on: who knows the one that said it knows the other now. So a yes among strangers hides nothing from the rest.
   *  - None is kept from working by any of this. Who has no browser that may answer signs in once more when all are signed out.
   *  - Signing in with an account that `proves` who it is needs no yes (Q0290). The others are told all the same.
   */
  newDevices(device: string): NonNullable<KbsMine["newDevices"]> {
    const f = this.read(), me = f.devices.find((d) => d.id === device), all = this.accountsNow();
    return this.strangers(f, device).map((d) => {
      const by = d.mark === "may" ? all?.accounts.find((a) => a.devices.includes(d.id) && this.proves(f, a)) : undefined, ends = me && me.mark !== "new" ? this.noEnds(f, me, d.id, all) : undefined;
      return { id: d.id, label: d.label, at: d.at, ...(this.idle(d) ? { idle: true as const } : d.mark === "may" ? { may: true as const } : {}), ...(by ? { by: by.service } : {}), ...(ends ? { ends } : {}) };
    });
  }
  /** What a "This wasn't me" said in `me` ends besides that browser, to be said first: accounts, other browsers, programs' keys. Undefined: nothing. */
  private noEnds(f: File, me: File["devices"][number], id: string, all: Accounts | undefined): NonNullable<KbsMine["newDevices"]>[number]["ends"] {
    const { gone, ended } = this.madeBy(f, id, all, this.staysAt(f, me), { me }), its = f.devices.filter((d) => d.id !== id && gone.has(d.id)), links = f.invites.filter((i) => i.via && gone.has(i.via) && this.alive(i));
    if (!ended.size && !its.length && !links.length) return undefined;
    return { key: [...ended, ...its.map((d) => d.id), ...links.map((i) => i.id)].join(" "), links: links.length, accounts: (all?.accounts ?? []).filter((a) => ended.has(a.id)).map((a) => ({ service: a.service, ...(a.name ? { name: a.name } : {}) })), browsers: its.filter((d) => !d.program).map((d) => d.label), programs: its.filter((d) => d.program).length };
  }
  /** Which browsers a no said in `me` leaves. */
  private staysAt = (f: File, me: File["devices"][number]) => new Set([me.id, ...(me.knows ?? []), ...f.devices.filter((d) => this.notByMe(f, me, d)).map((d) => d.id)]);
  /** The services whose account of theirs would show here that a new browser is its person's. */
  provenAt(device: string): ServiceAccount["service"][] {
    const f = this.read(), d = f.devices.find((x) => x.id === device), id = d && f.people.find((p) => same(p.name, d.person))?.id;
    return id === undefined ? [] : (this.accountsNow()?.accounts ?? []).filter((a) => a.person === id && this.proves(f, a)).map((a) => a.service);
  }
  /** The accounts as they are now; undefined: they can't be read, and prove nothing. */
  private accountsNow(): Accounts | undefined {
    try {
      return readAccounts(this.dir);
    } catch {
      return undefined;
    }
  }
  /** A browser of theirs that could say who is theirs, if somebody used it. */
  private answers = (d: File["devices"][number], person: string) => !d.program && d.mark !== "new" && this.alive(d) && same(d.person, person);
  /** It may answer only because nobody used the earlier ones, and none of those that are left has said yes to it. */
  private apart = (f: File, d: File["devices"][number]) => !!d.past?.some((id) => f.devices.some((x) => x.id === id && this.alive(x) && !x.knows?.includes(d.id)));
  /**
   * An account is proof of who signs in with it (Q0290) once a browser that may answer stands behind it: the one that added it, now or when it
   * went (`sure`). One from before there were several knowledge bases, or by which an owner let its person in, has no `via`. Of one whose
   * browser is new, `apart` or unknown nobody but that browser has ever said that it is theirs: a server admin can make such a one. Nor has
   * anybody of one that was added in a browser while it was new, which then signed in with another account (`unsure`): somebody's link opened it.
   */
  private proves(f: File, a: Account): boolean {
    const by = f.devices.find((d) => d.id === a.via);
    if (a.unsure) return false;
    return !a.via || !!a.sure || (!!by && by.mark !== "new" && !this.apart(f, by));
  }
  private since = (d: File["devices"][number]) => Date.parse(d.since ?? d.at);
  /**
   * Whether `me` mustn't end `d`: it could answer and nobody uses it, or didn't when `me` came; it could before `me`, and doesn't know `me`.
   * Its person isn't there to be asked, so somebody who came later could end it. Two that came by the person's accounts are as old as each other.
   */
  private notByMe = (f: File, me: File["devices"][number], d: File["devices"][number]) => d !== me && this.answers(d, me.person) && !d.knows?.includes(me.id) && (!!me.past?.includes(d.id) || (this.idle(d) && this.since(d) < this.since(me)));
  /** Why a browser may not end an account of its own person. */
  mayNotEnd(device: string, account: string): string | undefined {
    const f = this.read(), me = f.devices.find((d) => d.id === device), a = this.accountsNow()?.accounts.find((x) => x.id === account);
    if (!this.several || !me || !a) return undefined;
    if (me.mark === "new") return "This browser is new: first say in an earlier one of yours, in Your account, that it is you";
    // With an account that it came by itself its person may do that; the earlier browsers that are idle stay (`unlinkAccount`).
    return (this.apart(f, me) && this.proves(f, a)) || (!a.devices.includes(me.id) && f.devices.some((d) => d.id === a.via && this.notByMe(f, me, d))) ? NOT_BY_THIS : undefined;
  }
  /** It isn't new itself. */
  mayAnswer(device: string): boolean {
    return this.read().devices.find((d) => d.id === device && this.alive(d))?.mark !== "new";
  }
  /** This browser is new, or what made this key is, over however many steps: nobody has said that it is its person's. */
  unconfirmed(device: string): boolean {
    const { devices } = this.read(), had = new Set<string>();
    for (let d = devices.find((x) => x.id === device); d && !had.has(d.id); d = d.program ? devices.find((x) => x.id === d!.via) : undefined) {
      if (!d.program) return this.alive(d) && d.mark === "new";
      had.add(d.id);
    }
    return false;
  }
  private strangers(f: File, device: string): File["devices"] {
    const me = f.devices.find((d) => d.id === device && this.inUse(d) && !d.program);
    return me ? f.devices.filter((d) => d !== me && d.mark && !d.program && this.alive(d) && same(d.person, me.person) && !me.knows?.includes(d.id)) : [];
  }
  /**
   * It is theirs (`out`: and signed out all the same). Or it isn't: signed out, with what was added there. `said`: the `key` of what the page told them
   * would end; when more would by now, nothing is done.
   */
  answerNewDevice(device: string, id: string, theirs: boolean, { said, out }: { said?: string; out?: boolean } = {}): void {
    this.write((f) => {
      const d = this.strangers(f, device).find((x) => x.id === id), me = f.devices.find((x) => x.id === device)!;
      if (!d) throw new AccessRefusal("That browser isn't signed in any more, or you have answered already");
      if (me.mark === "new") throw new AccessRefusal("This browser is new too: first say in an earlier one, in Your account, that it is yours. If you have none, ask the owner of this Qixi to sign you out everywhere and to send you a new link");
      if (!theirs) {
        const ends = said === undefined ? undefined : this.noEnds(f, me, d.id, this.accountsNow()), told = new Set(said?.split(" "));
        if (ends?.key.split(" ").some((x) => !told.has(x))) throw new AccessRefusal(`More ends with that browser than this page said${ends.accounts.length ? `: also ${ends.accounts.map((a) => SERVICE_NAME[a.service]).join(" and ")}` : ""}. Nothing was done. Look again at what ends, and reload this page if it doesn't say so`);
        return this.endMade(f, d.id, { me });
      }
      if (out && this.notByMe(f, me, d)) throw new AccessRefusal(NOT_BY_THIS);
      if (!this.apart(f, me)) delete d.past;
      else if (d.mark === "new") d.past = [...me.past!]; // it is as good as the one that says so
      d.since = new Date(Math.min(d.mark === "new" ? Infinity : this.since(d), this.since(me))).toISOString();
      d.mark = "may";
      if (!this.apart(f, me)) this.sureOf(f, (a) => a.via === d.id);
      const here = new Set(f.devices.map((x) => x.id)), now = [d.id, ...(d.knows ?? [])];
      for (const x of f.devices) if (x === me || (x !== d && x.knows?.includes(me.id))) x.knows = [...new Set([...(x.knows ?? []), ...now])].filter((k) => k !== x.id && here.has(k));
    });
    // In a second step: by then it is known as theirs, and what was linked there stays theirs.
    if (theirs && out) this.removeDevice(id);
    this.onChange();
  }
  /** Their person says that these accounts are theirs. `by`: the browser that says so stands behind them where the one that added them can't. */
  private sureOf(f: File, which: (a: Account) => boolean, by?: string): boolean {
    const all = this.accountsNow(), its = all?.accounts.filter(which) ?? [], unsure = its.filter((a) => a.unsure);
    for (const a of unsure) {
      delete a.unsure;
      if (by && !this.proves(f, a)) a.via = by; // else a later no to the one that added it still ends it
    }
    if (unsure.length) this.saveAccounts(f, all!);
    return its.length > 0;
  }
  /** The person says in a browser of theirs that an account is theirs which was added while that one, or another, was new. */
  accountMine(device: string, account: string): void {
    this.write((f) => {
      const me = f.devices.find((d) => d.id === device && this.inUse(d) && !d.program), id = me && f.people.find((p) => same(p.name, me.person))?.id;
      if (me?.mark === "new" || (me && this.apart(f, me))) throw new AccessRefusal("This browser is new: first say in an earlier one of yours, in Your account, that it is you");
      if (!id || !this.sureOf(f, (a) => a.id === account && a.person === id, device)) throw new AccessRefusal("That account isn't used here any more");
    });
  }
  /**
   * A browser that wasn't the person's, and all that came of it: keys it made for programs, links, accounts it added, whom those signed in,
   * and so on. `me`: the one that said no; it and whom it knows stay. The account it signed in with goes too then: it is in somebody else's hands.
   * Earlier browsers that are idle stay (`notByMe`), without that account.
   * Without `me` it only left: browsers that aren't new stay, and so do all accounts.
   */
  private endMade(f: File, id: string, { me, byOther }: { me?: File["devices"][number]; byOther?: boolean } = {}): void {
    if (me && f.devices.some((d) => d.id === id && this.notByMe(f, me, d))) throw new AccessRefusal(NOT_BY_THIS);
    const keep = me ? this.staysAt(f, me) : this.known(f);
    let all: Accounts | undefined;
    try {
      all = readAccounts(this.dir);
    } catch (e) {
      console.error(`Qixi sign-in: ${(e as Error).message}`); // it signs nobody in, and mustn't keep the browser in
    }
    const { gone, ended } = this.madeBy(f, id, all, keep, { me });
    if (me && this.apart(f, me) && all?.accounts.some((a) => ended.has(a.id) && this.proves(f, a))) throw new AccessRefusal(NOT_BY_THIS);
    // One that they had themselves, and somebody else came by. Not one that the browser had added which wasn't theirs.
    const own = new Set((all?.accounts ?? []).filter((a) => ended.has(a.id) && this.proves(f, a) && !(a.via && gone.has(a.via))).map((a) => a.id));
    f.devices = f.devices.filter((d) => !gone.has(d.id));
    f.invites = f.invites.filter((i) => !i.via || !gone.has(i.via));
    if (all && ended.size) this.saveAccounts(f, { ...all, accounts: all.accounts.filter((a) => !ended.has(a.id)) }, [], own);
    if (me || !all) return;
    // Nobody could be asked any more whether what it added is theirs: the account page asks. Where it went by itself and nobody else could answer, it may be
    // its person's only way back, and whoever signs in with it is asked about.
    const asks = all.accounts.filter((a) => a.via && gone.has(a.via) && !a.sure && !a.unsure && (byOther || this.othersMay(f, f.people.find((p) => p.id === a.person)?.name ?? "")));
    for (const a of asks) a.unsure = true;
    if (asks.length) this.saveAccounts(f, all);
  }
  /** What came of it: the browsers, and at a no said in `me` the accounts. `keep`: browsers that stay. */
  private madeBy(f: File, id: string, all: Accounts | undefined, keep: ReadonlySet<string>, { me }: { me?: File["devices"][number] | undefined } = {}): { gone: Set<string>; ended: Set<string> } {
    const gone = new Set([id]), ended = new Set<string>();
    for (let n = -1; n !== gone.size + ended.size; ) {
      n = gone.size + ended.size;
      for (const a of all?.accounts ?? []) {
        if (me && !ended.has(a.id) && ((a.via && gone.has(a.via)) || a.devices.includes(id))) ended.add(a.id);
        if (ended.has(a.id)) for (const d of a.devices) if (!keep.has(d)) gone.add(d);
      }
      for (const d of f.devices) if (d.via && gone.has(d.via) && !keep.has(d.id)) gone.add(d.id);
    }
    return { gone, ended };
  }
  private known = (f: File) => new Set(f.devices.filter((d) => !d.program && d.mark !== "new").map((d) => d.id));
  /**
   * However a browser went (signed out, pushed out by newer ones, its account ended, its time over): nobody would be asked about it any more,
   * so nobody could end what it made. A new one's things go with it. Of another one the keys for programs and the links go, unless a browser
   * that is still here said that it is theirs too: that one answers for them from now on. One from before there were several leaves all.
   * Accounts always stay (Q0290, point 7): signing out never unlinks one. One that a new browser added proves nothing then.
   */
  private endLeft(f: File, had: File["devices"], byOther?: string): void {
    this.keepProof(f, had);
    const were = had.filter((d) => d.mark), done = new Set<string>();
    for (;;) {
      const d = were.find((x) => !done.has(x.id) && !f.devices.some((y) => y.id === x.id));
      if (!d) return;
      done.add(d.id);
      if (!f.people.some((p) => same(p.name, d.person))) continue; // removed, with all that was theirs
      const knows = d.mark === "new" ? undefined : f.devices.find((x) => x.knows?.includes(d.id));
      if (d.mark === "new") this.endMade(f, d.id, { byOther: d.id === byOther });
      else if (knows) for (const x of [...f.devices, ...f.invites]) (x.via === d.id && (x.via = knows.id));
      else {
        f.devices = f.devices.filter((x) => !x.program || x.via !== d.id);
        f.invites = f.invites.filter((x) => x.via !== d.id);
      }
    }
  }

  /** A browser that could answer went: what it added is as good as it was. */
  private keepProof(f: File, had: File["devices"]): void {
    const went = new Set(had.filter((d) => !d.program && d.mark !== "new" && !f.devices.some((x) => x.id === d.id) && !this.apart(f, d)).map((d) => d.id));
    const all = went.size ? this.accountsNow() : undefined, its = all?.accounts.filter((a) => a.via && !a.sure && !a.unsure && went.has(a.via)) ?? [];
    for (const a of its) a.sure = true;
    if (its.length) this.saveAccounts(f, all!);
  }

  /**
   * Whether something of theirs could say of a browser that it is them: another one that is in use, or an account that `proves`, with which they
   * get in as themselves, also when none of their browsers is left: else whoever signs them out and opens a link in their name first would be
   * the one who answers. A browser nobody used for long doesn't count: it would keep each later one new, though nobody can open it.
   */
  private othersMay(f: File, person: string, but?: string): boolean {
    return f.devices.some((d) => d.id !== but && this.answers(d, person) && this.inUse(d)) || this.proving(f, person).length > 0;
  }
  private proving(f: File, person: string, all = this.accountsNow()): Account[] {
    const id = f.people.find((p) => same(p.name, person))?.id;
    return id === undefined ? [] : (all?.accounts ?? []).filter((a) => a.person === id && this.proves(f, a));
  }
  /** Whether a browser that signs in may answer. `proof`: with an account that shows who it is; all accounts, which the caller writes. */
  private answersNow(f: File, d: File["devices"][number], proof: Accounts | undefined, by?: Account): void {
    // Its person was asked whether that account is theirs and hasn't said so: who comes by it can't be the one that answers, also when nobody else is left.
    if (by?.unsure && !proof) return;
    if (proof) {
      delete d.past;
      // Whichever account it was: all that came by one are as old as the oldest, and later than the browser that added that.
      const oldest = Math.min(...this.proving(f, d.person, proof).map((a) => Date.parse(a.at) + 1));
      if (d.mark === "new") {
        for (const a of proof.accounts) if (a.via === d.id) a.unsure = true;
        d.since = new Date(oldest).toISOString();
      } else if (oldest < this.since(d)) d.since = new Date(oldest).toISOString();
    } else if (d.mark !== "new" || this.othersMay(f, d.person, d.id)) return;
    else {
      const past = f.devices.filter((x) => x !== d && this.answers(x, d.person)).map((x) => x.id);
      if (past.length) d.past = past;
      d.since = new Date(this.now()).toISOString();
    }
    if (d.mark) d.mark = "may";
  }
  /** Which entry a browser's cookie was for, though it signs nobody in any more: for `renew`, and nothing else. */
  entryOf(token: string): string | undefined {
    const h = hash(token);
    return this.read().devices.find((d) => d.hash === h && !d.program && this.alive(d))?.id;
  }
  /**
   * The same browser signs in again as the same person (Q0290; `was`: the entry its cookie was for): the entry stays the one it was, with
   * what others said of it and what it made, and gets a new cookie. So no second one is left behind, and it isn't new again. False: another
   * person's, or gone; one that was signed out is gone, so nothing brings back what somebody said isn't theirs.
   */
  private renew(f: File, person: string, token: string, userAgent: string, was: string | undefined, account?: Account, proof?: Accounts): boolean {
    const other = f.devices.find((x) => x.id === was && !x.program && !same(x.person, person));
    if (other) other.left = true; // its cookie is overwritten now: nobody can open it any more
    const d = was === undefined ? undefined : f.devices.find((x) => x.id === was && !x.program && same(x.person, person) && this.alive(x));
    if (!d) return false;
    const at = new Date(this.now()).toISOString();
    if (d.mark !== "new") d.since ??= d.at;
    Object.assign(d, { hash: hash(token), label: deviceLabel(userAgent), at, lastSeen: at, expires: new Date(this.now() + DEVICE_DAYS * 86400_000).toISOString() });
    delete d.left;
    this.answersNow(f, d, proof, account);
    if (account && !account.devices.includes(d.id)) account.devices.push(d.id);
    return true;
  }

  /** A browser of a person's, signed in from now on. With an account: one of the few it keeps. */
  private addDevice(f: File, person: string, token: string, userAgent: string, account?: Account, via?: string, proof?: Accounts): void {
    if (account) {
      const its = f.devices.filter((d) => account.devices.includes(d.id) && this.alive(d)).sort((a, b) => a.lastSeen.localeCompare(b.lastSeen) || a.at.localeCompare(b.at));
      const out = new Set(its.slice(0, Math.max(0, its.length - MAX_ACCOUNT_DEVICES + 1)).map((d) => d.id));
      f.devices = f.devices.filter((d) => !out.has(d.id));
    }
    this.roomFor(f, person);
    const at = new Date(this.now()).toISOString(), id = randomUUID();
    const d: File["devices"][number] = { id, hash: hash(token), person, label: deviceLabel(userAgent), at, lastSeen: at, expires: new Date(this.now() + DEVICE_DAYS * 86400_000).toISOString(), ...(this.several ? { mark: "new", ...(via ? { via } : {}) } : {}) };
    f.devices.push(d);
    if (this.several) this.answersNow(f, d, proof, account);
    account?.devices.push(id);
    const p = f.people.find((x) => same(x.name, person));
    if (p?.guest) p.guest.came = true;
  }

  // ---- accounts at Google or GitHub (Q0106, accounts.ts) ----

  /**
   * An account becomes a person's, in the middle of a write. One that is another person's here stays theirs; one of a
   * person who is gone is nobody's. One for each service, so what an owner sees is all there is.
   */
  private addAccount(f: File, person: { name: string; id?: string | undefined }, account: ServiceAccount, more: (a: Account, proof: Accounts | undefined) => void = () => undefined, via?: string): void {
    const all = readAccounts(this.dir), service = SERVICE_NAME[account.service], here = new Set(f.people.map((p) => p.id));
    const its = (a: Account) => a.service === account.service && a.sub === account.sub;
    const known = all.accounts.find((a) => its(a) && here.has(a.person));
    if (known && known.person !== person.id) throw new AccessRefusal(`This ${service} account is somebody else's here already. Choose another one`);
    if (!known && all.accounts.some((a) => a.service === account.service && a.person === person.id)) throw new AccessRefusal(`${person.name} signs in with another ${service} account already. To change it, sign in without it and end that one in Your account first`);
    const a: Account = known ?? { id: randomUUID(), service: account.service, sub: account.sub, person: person.id!, at: new Date(this.now()).toISOString(), devices: [] };
    if (account.name) a.name = account.name;
    more(a, known && this.several && this.proves(f, known) ? all : undefined);
    if (this.several && !known && (via ?? a.devices[0])) a.via = via ?? a.devices[0]!;
    this.saveAccounts(f, { ...all, accounts: [...all.accounts.filter((x) => !its(x)), a] });
    // Somebody here now: what they asked before, or were refused, is over.
    this.askNote((q) => {
      q.waiting = q.waiting.filter((x) => !isAccount(x, account));
      q.refused = q.refused.filter((x) => !isAccount(x, account));
      q.ended = q.ended.filter((x) => !isAccount(x, account));
    });
  }
  /** Without what belongs to nobody any more. */
  private saveAccounts(f: File, all: Accounts, left: readonly { id: string; name: string }[] = [], /** Of those that end: what proved its person. */ own: ReadonlySet<string> = new Set()): void {
    const people = new Set(f.people.map((p) => p.id)), devices = new Set(f.devices.filter(this.alive).map((d) => d.id));
    const keep = all.accounts.filter((a) => people.has(a.person));
    const gone = readAccounts(this.dir).accounts.filter((a) => !keep.some((x) => isAccount(x, a)));
    writeAccounts(this.dir, { schemaVersion: 1, accounts: keep.map((a) => ({ ...a, devices: a.devices.filter((d) => devices.has(d)) })) });
    // Should one of them ask to join: whose it was.
    const at = new Date(this.now()).toISOString();
    const ended = gone.flatMap((a) => {
      const p = [...f.people, ...left].find((x) => x.id === a.person);
      return p ? [{ service: a.service, sub: a.sub, person: p.name, at, id: a.person, ...(own.has(a.id) ? { own: true as const } : {}) }] : [];
    });
    if (ended.length) this.askNote((q) => (q.ended = [...q.ended.filter((x) => !ended.some((e) => isAccount(e, x))), ...ended]));
  }
  /** Something about the requests that goes with another change: only where asking was turned on once, and never in that change's way. */
  private askNote(change: Parameters<AsksFile["change"]>[0]): void {
    try {
      if (this.asks.read()) this.asks.change(change);
    } catch (e) {
      console.error(`Qixi sign-in: ${(e as Error).message}`);
    }
  }
  /** After somebody was removed. Only tidying: an account whose person isn't on the list opens nothing. */
  private tidyAccounts(f: File, left: readonly { id: string; name: string }[]): void {
    try {
      const all = readAccounts(this.dir);
      if (all.accounts.some((a) => !f.people.some((p) => p.id === a.person))) this.saveAccounts(f, all, left);
    } catch (e) {
      console.error(`Qixi sign-in: ${(e as Error).message}`);
    }
  }

  /** Whose account it is, if it is somebody's who is here now. */
  private ofAccount(account: ServiceAccount): { name: string; id: string } | undefined {
    const a = readAccounts(this.dir).accounts.find((x) => x.service === account.service && x.sub === account.sub);
    return a && this.people().find((p) => p.id === a.person);
  }

  /** Sign a browser in as the person whose account it is; undefined: nobody's here (and nothing is written). */
  signInWith(account: ServiceAccount, userAgent: string, was?: string): { token: string; person: string; days: number } | undefined {
    if (!this.ofAccount(account)) return undefined;
    const token = secret();
    const r = this.write((f) => {
      const all = readAccounts(this.dir), a = all.accounts.find((x) => x.service === account.service && x.sub === account.sub);
      const person = a && f.people.find((p) => p.id === a.person);
      if (!person) return undefined;
      if (account.name) a.name = account.name;
      const proof = this.several && this.proves(f, a) ? all : undefined, nobodys = !!a.via && !a.sure && !f.devices.some((d) => d.id === a.via);
      if (!this.renew(f, person.name, token, userAgent, was, a, proof)) this.addDevice(f, person.name, token, userAgent, a, undefined, proof);
      // The browser that added it is gone and nobody stands behind it: this one does from now on, for a yes and a no.
      if (this.several && nobodys) a.via = f.devices.find((d) => d.hash === hash(token))!.id;
      this.saveAccounts(f, all);
      return { token, person: person.name, days: DEVICE_DAYS };
    });
    if (r) this.onChange();
    return r;
  }

  /** An account for the person of a browser that is signed in now. */
  linkAccount(device: string, account: ServiceAccount): string {
    return this.write((f) => {
      const d = f.devices.find((x) => x.id === device && this.inUse(x) && !x.program), person = d && f.people.find((p) => same(p.name, d.person));
      if (!person) throw new AccessRefusal("This browser isn't signed in any more. Sign in first, then add the account");
      this.addAccount(f, person, account, (_a, proof) => proof && this.answersNow(f, d, proof), device);
      return person.name;
    });
  }

  /** After signing in with it: its picture, for the person's page (Q0300). */
  async fetchPicture(account: ServiceAccount): Promise<void> {
    if (account.picture) await keepPicture(this.dir, account.picture, () => readAccounts(this.dir).accounts.find((a) => isAccount(a, account))?.id);
  }
  /** A person's picture, of one of their accounts. */
  picture(id: string): { data: Buffer; type: string; tag: string } | undefined {
    try {
      for (const a of readAccounts(this.dir).accounts) {
        const p = a.person === id ? readPicture(this.dir, a.id) : undefined;
        if (p) return p;
      }
    } catch {
      /* without the list of accounts there is a letter */
    }
    return undefined;
  }

  /** The accounts people here sign in with. */
  accounts(people = this.people()): AccessAccount[] {
    const all = readAccounts(this.dir).accounts;
    if (!all.length) return [];
    return all.flatMap((a) => {
      const p = people.find((x) => x.id === a.person);
      return p ? [{ id: a.id, person: p.name, service: a.service, at: a.at, ...(a.name ? { name: a.name } : {}), ...(this.several && a.unsure ? { unsure: true as const } : {}) }] : [];
    });
  }

  /** The account opens nothing from now on, and the browsers it signed in are signed out (not `keep`, the one that asks, nor earlier ones of the same person that are idle). */
  unlinkAccount(id: string, keep?: string): boolean {
    const gone = this.write((f) => {
      const all = readAccounts(this.dir), a = all.accounts.find((x) => x.id === id);
      if (!a) return false;
      const me = this.several ? f.devices.find((d) => d.id === keep) : undefined, own = new Set(this.proves(f, a) ? [a.id] : []);
      f.devices = f.devices.filter((d) => d.id === keep || !a.devices.includes(d.id) || (me && this.notByMe(f, me, d)));
      this.saveAccounts(f, { ...all, accounts: all.accounts.filter((x) => x !== a) }, [], own);
      return true;
    });
    if (gone) this.onChange();
    return gone;
  }

  /**
   * A request that comes from an account which was this person's own: theirs again, linked in the browser they say it in. Only one that proved them
   * when it ended, by what was written down then and by the person's id, so that a slip gives a stranger nobody's rights.
   */
  linkAsked(device: string, id: string): void {
    const d = this.read().devices.find((x) => x.id === device);
    if (!d || !this.mayAnswer(device)) throw new AccessRefusal("This browser is new: first say in an earlier one of yours, in Your account, that it is you");
    const x = this.stillWaits(id), was = this.asks.read()?.ended.find((e) => isAccount(e, x));
    if (!was?.own || was.id !== this.personId(d.person)) throw new AccessRefusal("That account wasn't yours here. If it is yours, link it in Your account, in this browser");
    this.linkAccount(device, { service: x.service, sub: x.sub, name: x.name });
    this.onChange();
    this.onAsks();
  }
  /** Whether an account that signs nobody in was somebody's own who is here still. */
  wasHere(account: ServiceAccount): boolean {
    return !!this.asks.read()?.ended.some((x) => x.own && isAccount(x, account) && this.read().people.some((p) => p.id === x.id));
  }

  // ---- asking to join (Q0110, asks.ts) ----

  /** Whether an account that belongs to nobody here may ask. A file that can't be read: no. */
  asking(): boolean {
    try {
      return !!this.asks.read()?.on;
    } catch (e) {
      const m = (e as Error).message;
      if (m !== this.asksWarned) console.error(`Qixi sign-in: ${(this.asksWarned = m)}`);
      return false;
    }
  }
  private asksWarned = "";

  /** Off: the requests that wait end. Who was refused stays so. */
  setAsking(on: boolean): void {
    this.write(() => this.asks.change((q) => {
      q.on = on;
      if (!on) q.waiting = [];
    }));
    this.onAsks();
  }

  /** How it is with an account that signs nobody in: it may ask, it waits, or an owner said no. */
  asked(account: ServiceAccount): "may" | "waiting" | "refused" {
    const q = this.asks.read();
    if (q?.refused.some((x) => isAccount(x, account))) return "refused";
    return q?.waiting.some((x) => isAccount(x, account) && this.alive(x)) ? "waiting" : "may";
  }

  /** The request of this account that waits. */
  askOf(account: ServiceAccount): string | undefined {
    return this.asks.read()?.waiting.find((x) => isAccount(x, account) && this.alive(x))?.id;
  }

  /** How that one request stands. "ended": without an answer, turned off, or who was let in is gone again. */
  askStands(account: ServiceAccount, id: string): "waiting" | "yes" | "no" | "ended" {
    const q = this.asks.read();
    if (q?.refused.some((x) => x.id === id && isAccount(x, account))) return "no";
    if (this.isHere(account)) return "yes";
    return q?.waiting.some((x) => x.id === id && isAccount(x, account) && this.alive(x)) ? "waiting" : "ended";
  }
  private isHere(account: ServiceAccount): boolean {
    const a = readAccounts(this.dir).accounts.find((x) => isAccount(x, account));
    return !!a && this.read().people.some((p) => p.id === a.person);
  }

  /** The account asks to join, once. "here": it is somebody's by now. */
  ask(account: ServiceAccount & { name: string }): "waiting" | "refused" | "here" {
    this.people(); // gives everybody an id, in a write of its own
    const r = this.write(() => {
      if (!this.asks.read()?.on) throw new AccessRefusal("This Qixi takes no requests now. Ask its owner for a link");
      if (this.isHere(account)) return "here";
      const was = this.asked(account);
      if (was !== "may") return was;
      return this.asks.change((q) => {
        const now = this.now();
        q.waiting = q.waiting.filter(this.alive);
        if (q.waiting.length >= MAX_ASKS) {
          const oldest = q.waiting.reduce((a, b) => (b.at < a.at ? b : a));
          if (now - Date.parse(oldest.at) < ASK_KEPT_MS) throw new AccessRefusal("The list of people who ask to join is full. A link from the owner of this Qixi always works");
          q.waiting = q.waiting.filter((x) => x !== oldest);
        }
        q.waiting.push({ id: randomUUID(), service: account.service, sub: account.sub, name: account.name, at: new Date(now).toISOString(), expires: new Date(now + ASK_DAYS * 86400_000).toISOString() });
        return "waiting" as const;
      });
    });
    this.onAsks();
    return r;
  }

  /** Who waits for an answer, the first one first. */
  asksWaiting(): AccessAsk[] {
    const q = this.asks.read();
    if (!q?.waiting.length) return [];
    // Everybody on the server, also where this store shows those of one knowledge base: whom a name could be taken for doesn't end there.
    const people = AccessStore.prototype.people.call(this), linked = readAccounts(this.dir).accounts;
    return q.waiting.filter((x) => this.alive(x) && !linked.some((a) => isAccount(a, x) && people.some((p) => p.id === a.person))).map((x) => {
      // Of an address the part before the @: the whole is the owner's to see, a person's name is everybody's.
      const short = x.name.replace(/(.)@.*$/, "$1"), like = people.find((p) => looksLike(p.name, short) || looksLike(p.name, x.name))?.name;
      const was = q.ended.find((e) => isAccount(e, x));
      let suggest = "";
      try {
        if (!like) suggest = personName(short);
      } catch {
        /* the owner thinks of one */
      }
      return { id: x.id, service: x.service, name: x.name, at: x.at, expires: x.expires, suggest, ...(like ? { like } : {}), ...(was ? { was: { person: was.person, at: was.at, ...(was.own && people.some((p) => p.id === was.id && same(p.name, was.person)) ? { own: true as const } : {}) } } : {}) };
    });
  }

  /**
   * An owner says yes: somebody new on the list, whom this account signs in from now on. Never a person who is here already:
   * whoever asks could call themselves that. Never an owner.
   */
  letIn(o: { id: string; person: string; level: AccessLevel; by: string }): AccessPerson {
    const name = personName(o.person);
    const level = Level.exclude(["owner"]).safeParse(o.level).data;
    if (!level) throw new Error("Somebody who asked comes in as viewer or editor. You can change that afterwards");
    const r = this.write((f) => {
      const x = this.stillWaits(o.id);
      const known = f.people.find((p) => same(p.name, name)), like = known ?? f.people.find((p) => looksLike(p.name, name));
      if (known) throw new Error(`${known.name} is here already. If this is ${known.name}, send them a link: they add the account themselves. If it is somebody else, choose another name`);
      if (like) throw new Error(`"${name}" could be taken for ${like.name}, who is here already: choose another name`);
      this.nameFree(f, name);
      if (f.people.length >= MAX_PEOPLE) throw new Error(`There are ${MAX_PEOPLE} people already: remove some first`);
      const person = { name, level, id: randomUUID() };
      f.people.push(person);
      this.addAccount(f, person, { service: x.service, sub: x.sub, name: x.name });
      this.askNote((q) => void q.joined.push({ id: x.id, service: x.service, sub: x.sub, name: x.name, person: person.id, level, at: new Date(this.now()).toISOString(), by: o.by }));
      return { name, level };
    });
    this.onAsks();
    return r;
  }

  /** An owner says no: the account can't ask again. An invitation still works for it. */
  refuseAsk(id: string, by: string): void {
    this.write(() => {
      const x = this.stillWaits(id);
      this.asks.change((q) => {
        q.waiting = q.waiting.filter((y) => y.id !== id);
        q.refused.push({ id: x.id, service: x.service, sub: x.sub, name: x.name, at: new Date(this.now()).toISOString(), by });
      });
    });
    this.onAsks();
  }

  // ---- anyone comes in, for a throwaway server (Q0110, point 11) ----

  /** From now on whoever has an account at the service comes in, for ANYONE_HOURS or until `most` did. Said by whoever runs the machine. */
  letAnyoneIn(o: { level: AccessLevel; most: number; by: string }): AccessAnyone {
    if (this.several) throw new Error(ANYONE_NOT_HERE);
    this.ownerFirst();
    const level = Level.exclude(["owner"]).safeParse(o.level).data;
    if (!level) throw new Error("Strangers come in as viewer or editor, never as owner");
    if (!Number.isInteger(o.most) || o.most < 1 || o.most > ANYONE_MOST) throw new Error(`Say how many may come in at most: a number from 1 to ${ANYONE_MOST}`);
    const now = this.now(), anyone = { level, most: o.most, came: 0, at: new Date(now).toISOString(), until: new Date(now + ANYONE_HOURS * 3600_000).toISOString(), by: o.by };
    this.write(() => this.asks.change((q) => void (q.anyone = anyone)));
    return { level, most: o.most, came: 0, until: anyone.until };
  }
  /** Until an owner has signed in, a stranger could come in under the name the owner is about to take. */
  ownerFirst(): void {
    if (!this.hasOwnerDevice()) throw new Error('No owner is signed in here yet, and a stranger could take your name. First make your own link (zhinu people invite "<your name>" --as owner), open it and sign in, then run this again');
  }
  /** Ended now. Who came in stays. False: it wasn't on. */
  stopAnyone(): boolean {
    return this.write(() => {
      const on = !!this.anyoneOf(this.asks.read());
      if (this.asks.read()?.anyone) this.asks.change((q) => void delete q.anyone);
      return on;
    });
  }
  private anyoneOf(q: Asks | undefined): Asks["anyone"] {
    const a = this.several ? undefined : q?.anyone;
    return a && a.came < a.most && Date.parse(a.until) > this.now() ? a : undefined;
  }
  /** While it is on. A file that can't be read: it isn't. */
  anyone(): AccessAnyone | undefined {
    this.asking(); // says once in the log when the file is broken
    try {
      const a = this.anyoneOf(this.asks.read());
      return a && { level: a.level, most: a.most, came: a.came, until: a.until };
    } catch {
      return undefined;
    }
  }

  /** Not one an owner said no to, nor one that was somebody's here and was ended: removing somebody has to hold. Known from the day asking or this was first turned on. */
  private mayComeIn(q: Asks | undefined, account: ServiceAccount): boolean {
    return !!this.anyoneOf(q) && !q!.refused.some((x) => isAccount(x, account)) && !q!.ended.some((x) => isAccount(x, account));
  }
  /** What an account would be called if it came in now; undefined: it can't. */
  comesInAs(account: ServiceAccount): string | undefined {
    if (!account.name || !this.anyone() || !this.mayComeIn(this.asks.read(), account)) return undefined;
    return this.guestName(this.read(), account.name);
  }
  /** No owner looks at it, so nothing that could pass for somebody here or somebody who was. */
  private guestName(f: File, handle: string): string {
    const taken = [...f.people, ...(this.ids()?.gone ?? []), ...this.leaving()].map((p) => p.name);
    try {
      const name = personName(handle.replace(/(.)@.*$/, "$1"));
      if (!couldPassFor(name, taken)) return name;
    } catch {
      /* not a name */
    }
    for (let i = 1; ; i++) if (!taken.some((t) => looksLike(t, `Guest ${i}`))) return `Guest ${i}`;
  }

  /** Somebody new, and their browser signed in, in one step, so the count holds. Undefined: not any more, or not this account. */
  comeIn(account: ServiceAccount, userAgent: string): { token: string; person: string; days: number } | undefined {
    const token = secret();
    const r = this.write((f) => {
      const q = this.asks.read(), a = this.anyoneOf(q);
      if (!a || !account.name || !this.mayComeIn(q, account)) return undefined;
      if (readAccounts(this.dir).accounts.some((x) => isAccount(x, account) && f.people.some((p) => p.id === x.person))) throw new AccessRefusal(`You are in already: sign in with ${SERVICE_NAME[account.service]} again`);
      if (f.people.length >= MAX_PEOPLE) throw new AccessRefusal("This Qixi is full");
      const person = { name: this.guestName(f, account.name), level: a.level, id: randomUUID() };
      f.people.push(person);
      this.addAccount(f, person, account, (x) => this.addDevice(f, person.name, token, userAgent, x));
      // Not askNote: somebody who can't be counted doesn't come in.
      this.asks.change((x) => {
        x.anyone!.came++;
        x.joined.push({ id: randomUUID(), service: account.service, sub: account.sub, name: account.name!, person: person.id, level: a.level, at: new Date(this.now()).toISOString(), by: `let-anyone-in, ${a.by}` });
      });
      return { token, person: person.name, days: DEVICE_DAYS };
    });
    if (r) this.onAsks();
    return r;
  }

  /** Whom an owner said no to. */
  asksRefused(): { service: ServiceAccount["service"]; name: string; at: string; by: string }[] {
    return (this.asks.read()?.refused ?? []).map(({ service, name, at, by }) => ({ service, name, at, by }));
  }

  /** Two owners may answer at once: the first answer counts, and the second is told. */
  private stillWaits(id: string) {
    const q = this.asks.read(), x = q?.waiting.find((y) => y.id === id && this.alive(y));
    if (x) return x;
    const no = q?.refused.find((y) => y.id === id), yes = q?.joined.find((y) => y.id === id);
    if (no) throw new Error(`${no.by} said no to them already. To let them in after all, send them a link`);
    if (yes) throw new Error(`${yes.by} let them in already`);
    throw new Error("This request isn't there any more: it has ended");
  }

  /** The device a cookie signs in, if it does now. */
  byToken(token: string): SignedIn | undefined {
    const h = hash(token);
    if (this.appDevice?.hash === h) return { device: this.appDevice.id, person: this.appDevice.person, level: "owner" };
    const f = this.read();
    const d = f.devices.find((x) => x.hash === h && this.inUse(x));
    const level = d && this.levelOf(f, d.person);
    return d && level ? { device: d.id, person: d.person, level, ...(d.program ? { program: true } : {}) } : undefined;
  }

  /**
   * A key for a program of a person who is here (Q0081): one of their devices, with its end and its place in
   * the list, that only programs may use. The key is said once; the file keeps its hash.
   */
  addProgram(person: string, name: string, via?: string): { id: string; key: string; at: string } {
    const label = personName(name);
    return this.write((f) => this.putProgram(f, person, label, via));
  }
  /** Whether one more program of this person's has room; their name as it is on the list. */
  private roomForProgram(f: File, person: string, /** The line may be for an update, which needs none: looked at when it is used. */ later = false): string {
    const p = f.people.find((x) => same(x.name, person));
    if (!p) throw new AccessRefusal("You're signed out of this Qixi. Ask the server admin for a new link");
    this.roomFor(f, p.name);
    if (!later && f.devices.filter((d) => this.alive(d) && d.program && same(d.person, person)).length >= MAX_PROGRAMS) throw new AccessRefusal(`You have ${MAX_PROGRAMS} programs connected already: end one first`);
    return p.name;
  }
  private putProgram(f: File, person: string, label: string, via: string | undefined, id: string = randomUUID()): { id: string; key: string; at: string } {
    const name = this.roomForProgram(f, person), key = secret(), at = new Date(this.now()).toISOString();
    f.devices.push({ id, hash: hash(key), person: name, label, at, lastSeen: at, expires: new Date(this.now() + DEVICE_DAYS * 86400_000).toISOString(), program: true, ...(via && this.several ? { via } : {}) });
    return { id, key, at };
  }

  /**
   * A one-time code that a person's own agent exchanges for such a key (Q0127), so the key is in no text anybody copies. An
   * earlier one of theirs that wasn't used is over. The key it gives gets the code's `id`: so its person sees whether it was used.
   */
  setupCode(person: string, via: string, computer = false): { id: string; code: string; expires: string } {
    const code = setupCode(), at = this.now();
    return this.write((f) => {
      const c = { id: randomUUID(), hash: hash(code), person: this.roomForProgram(f, person, computer && !!f.computers?.some((x) => f.devices.some((d) => d.id === x.id && same(d.person, person)))), at: new Date(at).toISOString(), expires: new Date(at + SETUP_CODE_MINUTES * 60_000).toISOString(), via, ...(computer ? { computer: true as const } : {}) };
      f.codes = [...(f.codes ?? []).filter((x) => !same(x.person, person)), c];
      return { id: c.id, code, expires: c.expires };
    });
  }
  /** Uses it: once. Undefined: wrong, used, replaced, too late, or its browser or person is gone. Without room for the key it is refused, and stays unused. */
  useSetupCode(code: string, name: string): { id: string; key: string; person: string; level: AccessLevel } | undefined {
    const r = this.takeCode(code, name, "My coding agent");
    return r && { ...r, key: r.key! };
  }
  /**
   * The same for Qixi Connect (Q0270): with the credential that only fetches its person's jobs. `may`: whether this Qixi offers it to them.
   * `replaces`: the credential that this computer has (Q0571). Of the same person's, that entry goes on, for the new code: its secrets stay, so
   * `link` and `key` are undefined. So an answer that gets lost leaves the computer connected, and an update needs no room of its own.
   * `off`: what the computer wants to be off.
   */
  pairComputer(code: string, name: string, may: (person: string) => boolean, { replaces, off = [] }: { replaces?: string | undefined; off?: readonly ConnectAi[] } = {}): { id: string; key?: string; link?: string; person: string; level: AccessLevel; off: ConnectAi[] } | undefined {
    const link = `qixi-computer-${secret()}`;
    let now: readonly string[] = off, renewed = false;
    const r = this.takeCode(code, name, "My computer", (f, id, person) => {
      if (renewed) return;
      const theirs = (f.computers ?? []).filter((c) => f.devices.some((d) => d.id === c.id && same(d.person, person) && this.alive(d)));
      if (theirs.length >= CONNECT_LIMITS.computers) throw new AccessRefusal(`You have ${CONNECT_LIMITS.computers} computers connected already: end one first`);
      f.computers = [...(f.computers ?? []), { id, hash: hash(link), ...(now.length ? { off: [...now] } : {}) }];
    }, (f, c, label) => {
      if (!may(c.person)) throw new AccessRefusal("This Qixi doesn't offer that to you");
      if (replaces === undefined) return false;
      const its = CONNECT_LINK.test(replaces) ? f.computers?.find((x) => x.hash === hash(replaces)) : undefined;
      const d = its && f.devices.find((x) => x.id === its.id && this.alive(x) && same(x.person, c.person));
      // One that is gone, or another person's: whether it was off isn't known here, so it is.
      if (!its || !d) return (now = CONNECT_SWITCHED), false;
      now = [...new Set([...(its.off ?? []), ...off])];
      const at = new Date(this.now()).toISOString();
      // The code's id, by which its person's page sees that it was used.
      its.id = c.id;
      if (now.length) its.off = [...now];
      Object.assign(d, { id: c.id, label, at, lastSeen: at, expires: new Date(this.now() + DEVICE_DAYS * 86400_000).toISOString(), ...(this.several ? { via: c.via } : {}) });
      return (renewed = true);
    });
    if (r && renewed) this.onChange();
    return r && { id: r.id, person: r.person, level: r.level, ...(renewed ? {} : { key: r.key!, link }), off: CONNECT_SWITCHED.filter((a) => now.includes(a)) };
  }
  /** Whose computer this credential is; its entry's id is the program's. Good for nothing that asks `byToken`. */
  byComputer(link: string): SignedIn | undefined {
    if (!CONNECT_LINK.test(link)) return undefined;
    const h = hash(link), c = this.read().computers?.find((x) => x.hash === h);
    return c && this.byDevice(c.id);
  }
  isComputer(id: string): boolean {
    return !!this.read().computers?.some((c) => c.id === id);
  }
  /** What its person turned off on that computer (Q0571). */
  offOn(id: string): ConnectAi[] {
    const off = this.read().computers?.find((c) => c.id === id)?.off;
    return CONNECT_SWITCHED.filter((a) => off?.includes(a));
  }
  turnOn(id: string, ai: ConnectAi, on: boolean): void {
    if (this.offOn(id).includes(ai) !== on) return;
    this.write((f) => {
      const c = f.computers?.find((x) => x.id === id), off = (c?.off ?? []).filter((a) => a !== ai);
      if (!c) return;
      if (!on) off.push(ai);
      if (off.length) c.off = off;
      else delete c.off;
    });
    this.onChange();
  }
  /** A code that is good now. */
  private codeIn(f: File, code: string, computer: boolean) {
    const h = hash(code.trim().toLowerCase());
    return f.codes?.find((c) => c.hash === h && !!c.computer === computer && this.alive(c) && f.devices.some((d) => d.id === c.via && this.alive(d) && same(d.person, c.person)) && this.levelOf(f, c.person));
  }
  /** Whose computer a code would connect, before anybody says yes to it (Q0330): it can still be used. */
  whoseComputer(code: string): { person: string; level: AccessLevel } | undefined {
    const f = this.read(), c = this.codeIn(f, code, true);
    return c && { person: c.person, level: this.levelOf(f, c.person)! };
  }
  private takeCode(code: string, name: string, otherwise: string, computer?: (f: File, id: string, person: string) => void, /** True: an entry that is there goes on for this code, and no new one is made. */ first?: (f: File, c: { id: string; person: string; via: string }, label: string) => boolean): { id: string; key?: string; person: string; level: AccessLevel } | undefined {
    const find = (f: File) => this.codeIn(f, code, !!computer);
    if (!find(this.read())) return undefined; // nothing is written for a guess
    let label = otherwise;
    try {
      label = personName(name);
    } catch {
      /* a name for the person's own list, no more */
    }
    return this.write((f) => {
      const c = find(f);
      if (!c) return undefined;
      const { id, key } = first?.(f, c, label) ? { id: c.id } : this.putProgram(f, c.person, label, c.via, c.id);
      computer?.(f, id, c.person);
      f.codes = f.codes!.filter((x) => x !== c);
      return { id, ...(key === undefined ? {} : { key }), person: c.person, level: this.levelOf(f, c.person)! };
    });
  }

  /** Whose Qixi the installed app is, on no list: said when it starts, since its window may come much later or never. */
  private appIs: string | undefined;
  get appPerson(): string | undefined {
    return this.appDevice?.person ?? this.appIs;
  }
  setAppPerson(person: string): void {
    this.appIs = person;
  }

  /** The same by its id: whether a connection that is already open still may be. */
  byDevice(id: string): SignedIn | undefined {
    if (this.appDevice?.id === id) return { device: id, person: this.appDevice.person, level: "owner" };
    const f = this.read();
    const d = f.devices.find((x) => x.id === id && this.inUse(x));
    const level = d && this.levelOf(f, d.person);
    return d && level ? { device: d.id, person: d.person, level } : undefined;
  }

  /** When each program last called, to the moment: the file has it from time to time. */
  private readonly heard = new Map<string, number>();
  /** A device connected, or a program called. */
  seen(id: string): void {
    const d = this.read().devices.find((x) => x.id === id), now = this.now();
    if (!d) return;
    if (d.program) this.heard.set(id, now);
    const day = !sameDay(now, Date.parse(d.lastSeen)), call = !!d.program && (!d.called || now - Date.parse(d.called) >= 10 * 60_000);
    if (!day && !call) return;
    this.write((f) => {
      const x = f.devices.find((y) => y.id === id), at = new Date(now).toISOString();
      if (x && day) x.lastSeen = at;
      if (x && call) x.called = at;
    });
  }

  /** A person's own programs, with when each last called (`heard`; none: it never did). For that person: others get `list`. */
  programs(person: string): { id: string; name: string; at: string; heard?: string; computer?: true }[] {
    return this.read().devices.filter((d) => d.program && same(d.person, person) && this.alive(d)).map((d) => {
      const now = this.heard.get(d.id);
      // A key from before `called` has the day it was first used.
      const heard = now !== undefined ? new Date(now).toISOString() : (d.called ?? (d.lastSeen === d.at ? undefined : d.lastSeen));
      return { id: d.id, name: d.label, at: d.at, ...(heard ? { heard } : {}), ...(this.isComputer(d.id) ? { computer: true as const } : {}) };
    });
  }

  list(): { people: AccessPerson[]; invites: AccessInvite[]; devices: AccessDevice[] } {
    const f = this.read();
    return {
      people: f.people.map((p) => ({ name: p.name, level: p.level, ...(p.guest ? { guest: true as const } : {}) })),
      invites: f.invites.filter(this.alive).map(({ id, person, by, at, expires }) => ({ id, person, by, at, expires })),
      // Idle ones too: they take a place in the list, and are somebody's to end.
      devices: f.devices.filter(this.alive).map((d) => ({ id: d.id, person: d.person, label: d.label, at: d.at, expires: d.expires, lastSeen: d.lastSeen, ...(d.program ? { program: d.program } : {}), ...(this.idle(d) ? { idle: true as const } : {}) })),
    };
  }

  /** Everybody on the server, for its owners' Server page; `list` and `accounts` have those of one knowledge base (behind-front.ts). */
  everybody(): { people: AccessPerson[]; invites: AccessInvite[]; devices: AccessDevice[] } {
    return AccessStore.prototype.list.call(this);
  }
  everybodysAccounts(): AccessAccount[] {
    return this.accounts(AccessStore.prototype.people.call(this));
  }
  /** The people, each with their id. */
  people(): { name: string; level: AccessLevel; id: string; before?: true; all?: true; guest?: { by: string; came?: boolean | undefined } }[] {
    if (this.read().people.some((p) => !p.id)) this.write(() => undefined);
    return this.read().people.map((p) => ({ name: p.name, level: p.level, id: p.id!, ...(p.before ? { before: true as const } : {}), ...(p.all ? { all: true as const } : {}), ...(p.guest ? { guest: p.guest } : {}) }));
  }
  /** Nobody signs in at this computer (the gate says so): who is invited then is its own person, for a phone. */
  signInOff = false;

  /** By name: who was removed, as of the last look at the list. */
  private goneNow: { stamp: string; ids: Ids | undefined } | undefined;
  private idsNow(): Ids | undefined {
    this.read();
    if (this.goneNow?.stamp !== this.stamp || !this.stamp) this.goneNow = { stamp: this.stamp, ids: this.ids() };
    return this.goneNow.ids;
  }
  /** Nobody can say any more who was removed: an owner isn't shown what may be somebody else's (`takeOver` is there for that). */
  private unsure = (): boolean => this.idsNow()?.lost ?? !this.idsNow();
  /** Everybody who was removed, by whichever program. */
  removed(): readonly { id: string; name: string }[] {
    return this.idsNow()?.gone ?? [];
  }
  /** The same for a process that is told of it (behind-front.ts); `lost`: nobody can say. */
  leftTheServer(): { gone: readonly { id: string; name: string; before?: boolean | undefined }[]; lost: boolean } {
    return { gone: this.idsNow()?.gone ?? [], lost: this.unsure() };
  }
  /** Whether what was kept with this id (none: from before ids) was somebody's an owner removed. */
  wasRemoved(name: string, id: string | undefined): boolean {
    return !!this.idsNow()?.gone.some((g) => (id ? g.id === id : !!g.before && same(g.name, name)));
  }
  /** The chats under a person's name are theirs, whatever id they carry: said by whoever runs the machine. */
  takeOver(person: string): string {
    const name = this.write((f) => {
      const p = f.people.find((x) => same(x.name, person));
      if (!p) throw new Error(`Nobody called ${person} is here`);
      p.all = true;
      return p.name;
    });
    this.onChange();
    return name;
  }

  /** A person as the owner of what is kept under their name; `id` "": on no list, so nothing is theirs. */
  named(person: string): Named {
    const p = this.people().find((x) => same(x.name, person));
    if (p) return { name: p.name, id: p.id, ...(p.before ? { before: true } : {}), ...(p.all ? { all: true } : {}), ...(p.level === "owner" ? { owner: { removed: (id) => this.unsure() || this.wasRemoved(p.name, id) } } : {}) };
    return this.appPerson && same(person, this.appPerson) ? { name: person } : { name: person, id: "" };
  }
  /** Whether anything of theirs is signed in: a browser, a program, the app's own window. */
  signedIn(person: string): boolean {
    return (!!this.appDevice && same(this.appDevice.person, person)) || this.read().devices.some((d) => this.inUse(d) && same(d.person, person));
  }
  /** The only owner on the list. */
  lastOwner(person: string): boolean {
    const owners = this.read().people.filter((p) => p.level === "owner");
    return owners.length === 1 && same(owners[0]!.name, person);
  }
  personId(person: string): string | undefined {
    return this.people().find((p) => same(p.name, person))?.id;
  }

  /** Off the list, with every device and link. Someone invited later under this name is another person. */
  removePerson(person: string): boolean {
    const gone = this.write((f) => {
      const n = f.people.length;
      f.people = f.people.filter((p) => !same(p.name, person));
      f.invites = f.invites.filter((i) => !same(i.person, person));
      f.devices = f.devices.filter((d) => !same(d.person, person));
      return f.people.length < n;
    });
    if (gone) this.onChange();
    return gone;
  }

  // ---- deleting one's own account (Q0400, leaving.ts) ----

  private leavesWarned = "";
  /** Everybody whose account is being deleted, or waits for its day. A file that can't be read: nobody, and the log says so. */
  leaving(): readonly Leaving[] {
    try {
      return this.leaves.read();
    } catch (e) {
      const m = (e as Error).message;
      if (m !== this.leavesWarned) console.error(`Qixi: ${(this.leavesWarned = m)}`);
      return [];
    }
  }
  /** Whether a person who is here has asked for that: until then they get no further than the page that says so. */
  leavesOf(person: string): Leaving | undefined {
    const all = this.leaving();
    if (!all.length) return undefined;
    const id = this.read().people.find((p) => same(p.name, person))?.id;
    return id === undefined ? undefined : all.find((l) => l.id === id);
  }
  /** Another server admin who can sign in, and stays: without one nobody could look after this server. */
  private otherAdmin(f: File, id: string): boolean {
    const accounts = this.accountsNow()?.accounts ?? [], leaving = this.leaving();
    return f.people.some((p) => p.level === "owner" && p.id !== id && !leaving.some((l) => l.id === p.id) && (accounts.some((a) => a.person === p.id) || f.devices.some((d) => !d.program && same(d.person, p.name) && this.inUse(d))));
  }
  /** Why this browser's person can't ask for it now, and what to do first. */
  whyNotLeave(device: string): string | undefined {
    return this.notLeave(this.read(), device);
  }
  private notLeave(f: File, device: string): string | undefined {
    const me = f.devices.find((d) => d.id === device && this.inUse(d) && !d.program), p = me && f.people.find((x) => same(x.name, me.person));
    if (!this.several) return "Here the server admin deletes accounts: in Settings, under Server, Remove";
    if (!p) return "This browser isn't signed in any more. Sign in first";
    if (me!.mark === "new") return "This browser is new, so it can't delete your account yet: first say in an earlier one of yours, in Your account, that it is you";
    if (p.level === "owner" && !this.otherAdmin(f, p.id!)) return "You are the only server admin who can sign in, and without one nobody could look after this Qixi. First make somebody else a server admin, in Settings, under Server, and wait until they have signed in";
    return undefined;
  }
  /** They typed their name: from now on only this browser and their linked accounts let them in, and no further than to `keepAccount`. */
  askToLeave(device: string, typed: string): Leaving {
    const l = this.write((f) => {
      const no = this.notLeave(f, device);
      if (no) throw new AccessRefusal(no);
      const me = f.devices.find((d) => d.id === device)!, p = f.people.find((x) => same(x.name, me.person))!;
      if (!same(p.name, typed)) throw new AccessRefusal(`That isn't your name here. Type ${p.name} to delete your account`);
      const l = this.leaves.change((all) => {
        const now = this.now(), was = all.find((x) => x.id === p.id);
        if (was) return was;
        const l: Leaving = { id: p.id!, name: p.name, ...(p.before ? { before: true } : {}), ...(p.all ? { all: true } : {}), at: new Date(now).toISOString(), until: new Date(now + LEAVE_DAYS * 86400_000).toISOString(), seen: new Date(now).toISOString(), done: [] };
        all.push(l);
        return l;
      });
      f.devices = f.devices.filter((d) => d === me || !same(d.person, p.name));
      f.invites = f.invites.filter((i) => !same(i.person, p.name));
      f.codes = (f.codes ?? []).filter((c) => !same(c.person, p.name));
      return l;
    });
    this.onChange();
    return l;
  }
  /** They thought better of it. What was signed out stays so. */
  keepAccount(device: string): void {
    this.write((f) => {
      const me = f.devices.find((d) => d.id === device && this.inUse(d) && !d.program), id = me && f.people.find((p) => same(p.name, me.person))?.id;
      if (!id || !this.leaves.read().some((l) => l.id === id && !l.gone)) throw new AccessRefusal("This account isn't being deleted");
      if (me!.mark === "new") throw new AccessRefusal(KEEP_ELSEWHERE);
      this.leaves.change((all) => void all.splice(all.findIndex((l) => l.id === id), 1));
    });
    this.onChange();
  }
  /** What the page says to somebody who has asked for it. `not`: why it can't be taken back in this browser; `held`: it waits for another admin. */
  leavesSoon(device: string): { person: string; until: string; not?: string; held?: true } | undefined {
    const d = this.byDevice(device), l = d && this.leavesOf(d.person);
    return l && { person: d.person, until: dayOf(l), ...(this.mayAnswer(device) ? {} : { not: KEEP_ELSEWHERE }), ...(d.level === "owner" && !this.otherAdmin(this.read(), l.id) ? { held: true as const } : {}) };
  }
  /**
   * Off the list, when their day has come (`dayOf`): "gone" from now on, also if everything stops here. "waits": not yet, or they kept it. "held": they
   * are the only server admin by now. By their id: nobody who came later under the name is taken for them.
   */
  startLeaving(id: string): "gone" | "waits" | "held" {
    let off = false;
    const now = this.now(), waits = (l: Leaving, f: File) => !this.isGone(f, l) && (Date.parse(dayOf(l)) > now || !f.people.some((x) => x.id === id));
    // Most looks change nothing, and take no lock.
    const find = () => this.leaves.read().find((x) => x.id === id), before = find();
    if (!before || (!lookAt(before, now) && waits(before, this.read()))) return "waits";
    const is = this.write((f) => {
      const p = f.people.find((x) => x.id === id), was = find(), note = was && !was.gone && lookAt(was, now);
      if (note) this.leaves.change((all) => void Object.assign(all.find((x) => x.id === id)!, note));
      const l = find();
      if (!l || waits(l, f)) return "waits";
      if (p?.level === "owner" && !l.gone && !this.otherAdmin(f, id)) return "held";
      // First written down: what follows is done again until it is.
      if (!l.gone) this.leaves.change((all) => void (all.find((x) => x.id === id)!.gone = true));
      if (p) {
        off = true;
        f.people = f.people.filter((x) => x !== p);
        f.invites = f.invites.filter((i) => !same(i.person, p.name));
        f.devices = f.devices.filter((d) => !same(d.person, p.name));
      }
      return "gone";
    });
    if (off) this.onChange();
    return is;
  }
  /** One knowledge base has nothing of theirs any more. */
  leftKb(id: string, kb: string): void {
    this.write(() => this.leaves.change((all) => {
      const l = all.find((x) => x.id === id);
      if (l && !l.done.includes(kb)) l.done.push(kb);
    }));
  }
  /** Nothing is left but their id among those who were removed: that says that what a backup may bring back under it is nobody's. */
  leftForGood(id: string): void {
    this.nameless = id;
    try {
      this.write((f) => {
        if (f.people.some((p) => p.id === id) || !this.leaves.read().some((l) => l.id === id && l.gone)) return;
        this.tidyAccounts(f, []);
        if (this.asks.read()) this.asks.change((q) => {
          q.joined = q.joined.filter((x) => x.person !== id);
          q.ended = q.ended.filter((x) => x.id !== id);
        });
        this.leaves.change((all) => void all.splice(all.findIndex((l) => l.id === id), 1));
      });
    } finally {
      this.nameless = undefined;
    }
  }
  private nameless: string | undefined;
  /** A server admin removed somebody who had asked for it: the rest is done now. */
  private wentEarly(left: readonly { id: string }[]): void {
    try {
      if (left.length && this.leaves.read().some((l) => !l.gone && left.some((x) => x.id === l.id))) this.leaves.change((all) => all.forEach((l) => left.some((x) => x.id === l.id) && (l.gone = true)));
    } catch (e) {
      console.error(`Qixi: ${(e as Error).message}`);
    }
  }
  /**
   * Also who was removed when everything stopped before their entry said so. Only one who is known to have been removed: with a list of people
   * that was lost or begun anew nobody is on it, and nothing may be deleted because of that.
   */
  private isGone = (f: File, l: Leaving): boolean => !!l.gone || (!f.people.some((p) => p.id === l.id) && !!this.ids()?.gone.some((g) => g.id === l.id));
  /** Nobody gets the name of somebody whose things are just being taken away: some are kept under the name alone. */
  private nameFree(f: File, name: string): void {
    if (this.leaving().some((l) => this.isGone(f, l) && (same(l.name, name) || looksLike(l.name, name)))) throw new AccessRefusal(`An account with the name ${name} is just being deleted. Try again in a few minutes, or choose another name`);
  }

  /**
   * Out everywhere, in one step, so nothing that somebody else makes under this name meanwhile is left: browsers,
   * programs with a key, unused links, accounts. They stay on the list. False: nobody of that name.
   */
  signOutPerson(person: string): boolean {
    const known = this.write((f) => {
      const p = f.people.find((x) => same(x.name, person));
      if (!p) return false;
      f.invites = f.invites.filter((i) => !same(i.person, person));
      f.devices = f.devices.filter((d) => !same(d.person, person));
      try {
        const all = readAccounts(this.dir);
        if (all.accounts.some((a) => a.person === p.id)) this.saveAccounts(f, { ...all, accounts: all.accounts.filter((a) => a.person !== p.id) });
      } catch (e) {
        // A file that can't be read signs nobody in, and must not keep them signed in either.
        console.error(`Qixi sign-in: ${(e as Error).message}`);
      }
      return true;
    });
    if (known) this.onChange();
    return known;
  }

  cancelInvite(id: string): boolean {
    return this.write((f) => {
      const n = f.invites.length;
      f.invites = f.invites.filter((i) => i.id !== id);
      return f.invites.length < n;
    });
  }

  /** A person's own browsers, for the page in one of them; none for a new one. */
  own(device: string): OwnDevice[] {
    const f = this.read(), me = f.devices.find((d) => d.id === device);
    if (!me || !this.mayAnswer(device)) return []; // asked so: behind the front only that knows
    const all = this.several ? this.accountsNow() : undefined;
    const added = (d: File["devices"][number]) => (d.mark === "new" ? (all?.accounts ?? []).filter((a) => a.via === d.id).map((a) => a.service) : []);
    return f.devices.filter((d) => !d.program && this.alive(d) && same(d.person, me.person)).map((d) => ({ id: d.id, label: d.label, at: d.at, lastSeen: d.lastSeen, ...(this.idle(d) ? { idle: true as const } : {}), ...(d === me ? { current: true as const } : {}), ...(added(d).length ? { added: added(d) } : {}) }));
  }
  /** Another browser of one's own is signed out. */
  removeOwn(device: string, id: string): void {
    const f = this.read(), me = f.devices.find((d) => d.id === device), d = f.devices.find((x) => x.id === id);
    if (!me || !d || d === me || d.program || !same(d.person, me.person)) throw new AccessRefusal("That browser isn't signed in any more");
    if (!this.mayAnswer(device)) throw new AccessRefusal("This browser is new: first say in an earlier one of yours, in Your account, that it is you");
    if (this.several && this.notByMe(f, me, d)) throw new AccessRefusal(NOT_BY_THIS);
    this.removeDevice(id);
  }
  /** Signs a browser out, or ends a program's key. The accounts linked there stay. `itself`: it is the browser that asks. */
  removeDevice(id: string, itself = false): boolean {
    if (this.appDevice?.id === id) {
      this.appDevice = undefined;
      this.onChange();
      return true;
    }
    const gone = this.write((f) => {
      const n = f.devices.length;
      f.devices = f.devices.filter((d) => d.id !== id);
      return f.devices.length < n;
    }, itself ? undefined : id);
    if (gone) this.onChange();
    return gone;
  }

  setLevel(person: string, level: AccessLevel): void {
    const l = Level.parse(level);
    this.write((f) => {
      const p = f.people.find((x) => same(x.name, person));
      if (!p) throw new Error(`Nobody called ${person} is here`);
      p.level = l;
      if (l === "owner") (delete p.guest, nowOwners(f.people, p.id!)); // an owner has the machine
    });
    this.onChange();
  }

  /**
   * For the owners' Server page: a removed person's own AI key is still on the disk, since the file that says whose is whose can't be read.
   * The front process sees that (Q0119), whichever knowledge base it is in; the page is any process's.
   */
  keysLeft(): boolean {
    return existsSync(join(this.dir, "own-keys-left"));
  }
  setKeysLeft(on: boolean): void {
    if (on === this.keysLeft()) return;
    if (on) writeFileSync(join(this.dir, "own-keys-left"), "", { mode: 0o600 });
    else rmSync(join(this.dir, "own-keys-left"), { force: true });
  }

  /** Whether some owner can sign in from a device they have (else the server prints a first link). */
  hasOwnerDevice(): boolean {
    const f = this.read();
    return f.devices.some((d) => !d.program && this.inUse(d) && this.levelOf(f, d.person) === "owner");
  }
}

const KEEP_ELSEWHERE = "This browser is new, so it can't keep the account. Use the browser in which you asked for it to be deleted, or sign in here with an account you had linked";
/** Said to a browser that came while the person's earlier ones were idle, or that those don't know. */
const NOT_BY_THIS = "That would sign out an earlier browser of yours that wasn't used for a while and doesn't know this one. Say there that this one is yours, or ask the server admin to sign it out. Not used, it ends by itself";
/** Why "let anyone in" is refused: it puts everybody in one knowledge base, which is what several are there to avoid. */
export const ANYONE_NOT_HERE = "This server has several knowledge bases (QIXI_SEVERAL_KBS), and letting anyone in would put strangers in Global. Here people are invited, each to where they belong. Nothing was changed";
export { ANYONE_HOURS, ANYONE_MOST } from "./asks.ts";
/** Whether two names are the same person's. */
export const samePerson = same;
