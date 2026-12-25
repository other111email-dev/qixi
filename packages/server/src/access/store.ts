/**
 * Who may connect (Qixi Q0058): the people, their one-time invite links and their signed-in devices, in
 * `<config>/access.json` (0600). Only SHA-256 hashes of links and cookies are kept: they are 256 random bits, so a
 * fast hash is enough (nothing to guess), and reading the file gives nobody a way in.
 *
 *  - An invite is for a named person, works once and ends after INVITE_HOURS.
 *  - A device is a browser that opened one; its cookie ends after DEVICE_DAYS, or when the device is removed.
 *  - A person has one access level (owner, editor, viewer) on every device of theirs; it is read at every call.
 *
 * The file is read again when it changed (`zhinu people …` writes it too), and written whole under a lock, so a used
 * link can't come back. This is not a cache; its size is bounded all the same: ended links and devices are dropped at
 * every write, and MAX_INVITES / MAX_DEVICES refuse more.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AccessDevice, AccessInvite, AccessLevel, AccessPerson } from "@zhinu/core";
import { z } from "zod";

export const ACCESS_SCHEMA_VERSION = 1;
/** Choices, not measurements (Q0058): a link is for now, a device is asked again a few times a year. */
export const INVITE_HOURS = 24;
export const DEVICE_DAYS = 90;
export const MAX_INVITES = 50;
export const MAX_DEVICES = 200;
/** The link the installed app opens its own window with: used at once. */
const APP_LINK_MS = 2 * 60_000;
/** `lastSeen` is for the list of devices: written at most this often per device. */
const SEEN_EVERY_MS = 24 * 3600_000;

const Level = z.enum(["owner", "editor", "viewer"]);
const File = z.object({
  schemaVersion: z.literal(ACCESS_SCHEMA_VERSION),
  people: z.array(z.object({ name: z.string(), level: Level })),
  invites: z.array(z.object({ id: z.string(), hash: z.string(), person: z.string(), by: z.string(), at: z.string(), expires: z.string(), phone: z.boolean().optional() })),
  devices: z.array(z.object({ id: z.string(), hash: z.string(), person: z.string(), label: z.string(), at: z.string(), expires: z.string(), lastSeen: z.string() })),
});
type File = z.infer<typeof File>;

const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");
const secret = () => randomBytes(32).toString("base64url");
/** Names that look the same are the same person. */
const same = (a: string, b: string) => fold(a) === fold(b);
/** A person's name as a key: two that differ only in case or spaces are one person. */
export const personKey = (s: string): string => fold(s);
const fold = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

/** A person's name as it is kept, or why it can't be one: it ends up in every record they make. */
export function personName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.normalize("NFKC").trim().replace(/\s+/g, " ") : "";
  if (!name) throw new Error("Say who the link is for: their name");
  // No control or invisible characters (two names that look the same), and no name JavaScript objects have already.
  if (name.length > 60 || !/^[\p{L}\p{M}\p{N}\p{P}\p{S} ]+$/u.test(name) || !/[\p{L}\p{N}]/u.test(name) || name in {}) throw new Error("A name is letters, digits and signs, at most 60 characters");
  return name;
}

/** "Firefox on Android", from the browser's own description. */
export function deviceLabel(userAgent: string): string {
  const browser = /Electron\//.test(userAgent) ? "Qixi" : /Edg/.test(userAgent) ? "Edge" : /Firefox|FxiOS/.test(userAgent) ? "Firefox" : /Chrome|CriOS/.test(userAgent) ? "Chrome" : /Safari/.test(userAgent) ? "Safari" : "A browser";
  const os = /Android/.test(userAgent) ? "Android" : /iPhone|iPad/.test(userAgent) ? "iPhone or iPad" : /Windows/.test(userAgent) ? "Windows" : /Mac OS X/.test(userAgent) ? "macOS" : /Linux/.test(userAgent) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

/** A signed-in device as the session needs it. */
export interface SignedIn {
  device: string;
  person: string;
  level: AccessLevel;
}

export class AccessStore {
  private readonly dir: string;
  private readonly file: string;
  private data: File = { schemaVersion: ACCESS_SCHEMA_VERSION, people: [], invites: [], devices: [] };
  private stamp = "";
  /** The installed app's own window: one link and one cookie at a time, in memory, gone with the server. */
  private appLink: { hash: string; person: string; expires: number } | undefined;
  private appDevice: { hash: string; id: string; person: string } | undefined;
  /** Something changed that may end a connection (a device removed, a level changed). */
  onChange: () => void = () => undefined;
  readonly now: () => number;

  constructor(configDir = process.env["ZHINU_CONFIG_DIR"] ?? join(homedir(), ".config", "zhinu"), now: () => number = Date.now) {
    this.dir = configDir;
    this.file = join(configDir, "access.json");
    this.now = now;
  }

  /** The file as it is now. One that can't be read lets nobody in (never "no file, so nobody is refused"). */
  private read(): File {
    let stamp: string;
    try {
      const s = statSync(this.file, { bigint: true });
      stamp = `${s.ino} ${s.size} ${s.mtimeNs} ${s.ctimeNs}`;
    } catch {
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

  /** Change the file: read, change, drop what ended, write whole; under a lock, so two programs don't undo each other. */
  private write<T>(change: (f: File) => T): T {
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
      const f = structuredClone(this.read());
      const out = change(f);
      f.invites = f.invites.filter(this.alive);
      f.devices = f.devices.filter(this.alive);
      // A person with nothing left has no level to keep: inviting them again says it again.
      f.people = f.people.filter((p) => f.invites.some((i) => same(i.person, p.name)) || f.devices.some((d) => same(d.person, p.name)));
      const tmp = `${this.file}.${process.pid}.tmp`;
      rmSync(tmp, { force: true });
      writeFileSync(tmp, `${JSON.stringify(f, null, 2)}\n`, { mode: 0o600, flag: "wx" });
      renameSync(tmp, this.file);
      this.stamp = "";
      return out;
    } finally {
      rmSync(lock, { force: true });
    }
  }

  private levelOf(f: File, person: string): AccessLevel | undefined {
    return f.people.find((p) => same(p.name, person))?.level;
  }

  /** A one-time link's code for a person. An earlier unused link of theirs made the same way is replaced. */
  invite(o: { person: string; level: AccessLevel; by: string; phone?: boolean }): { id: string; code: string; person: string; level: AccessLevel; expires: string } {
    const name = personName(o.person);
    const level = Level.parse(o.level);
    const code = secret();
    const made = this.write((f) => {
      const known = f.people.find((p) => same(p.name, name));
      // The name is the person: a second "Ben" with other rights would speak as the first.
      if (known && known.level !== level) throw new Error(`${known.name} is already here as ${known.level}: change what they may do instead, or use another name`);
      if (!known) f.people.push({ name, level });
      const person = known?.name ?? name;
      f.invites = f.invites.filter((i) => this.alive(i) && !(same(i.person, person) && !!i.phone === !!o.phone));
      if (f.invites.length >= MAX_INVITES) throw new Error(`There are ${MAX_INVITES} unused links already: cancel some first`);
      const at = this.now();
      const i = { id: randomUUID(), hash: hash(code), person, by: o.by, at: new Date(at).toISOString(), expires: new Date(at + INVITE_HOURS * 3600_000).toISOString(), ...(o.phone ? { phone: true } : {}) };
      f.invites.push(i);
      return i;
    });
    return { id: made.id, code, person: made.person, level, expires: made.expires };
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

  /** Use a link: once. The cookie's value for this device, or undefined (unknown, used, ended). */
  redeem(code: string, userAgent: string): { token: string; person: string; days?: number } | undefined {
    const h = hash(code);
    const token = secret();
    if (this.appLink?.hash === h) {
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
      const live = f.devices.filter(this.alive);
      if (live.length >= MAX_DEVICES) throw new Error(`${MAX_DEVICES} devices are signed in already: the owner has to remove some first`);
      f.invites = f.invites.filter((x) => x !== i);
      const at = new Date(this.now()).toISOString();
      f.devices.push({ id: randomUUID(), hash: hash(token), person: i.person, label: deviceLabel(userAgent), at, lastSeen: at, expires: new Date(this.now() + DEVICE_DAYS * 86400_000).toISOString() });
      return { token, person: i.person, days: DEVICE_DAYS };
    });
  }

  /** The device a cookie signs in, if it does now. */
  byToken(token: string): SignedIn | undefined {
    const h = hash(token);
    if (this.appDevice?.hash === h) return { device: this.appDevice.id, person: this.appDevice.person, level: "owner" };
    const f = this.read();
    const d = f.devices.find((x) => x.hash === h && this.alive(x));
    const level = d && this.levelOf(f, d.person);
    return d && level ? { device: d.id, person: d.person, level } : undefined;
  }

  /** The same by its id: whether a connection that is already open still may be. */
  byDevice(id: string): SignedIn | undefined {
    if (this.appDevice?.id === id) return { device: id, person: this.appDevice.person, level: "owner" };
    const f = this.read();
    const d = f.devices.find((x) => x.id === id && this.alive(x));
    const level = d && this.levelOf(f, d.person);
    return d && level ? { device: d.id, person: d.person, level } : undefined;
  }

  /** A device connected (for the list); written at most once a day per device. */
  seen(id: string): void {
    const d = this.read().devices.find((x) => x.id === id);
    if (!d || this.now() - Date.parse(d.lastSeen) < SEEN_EVERY_MS) return;
    this.write((f) => {
      const x = f.devices.find((y) => y.id === id);
      if (x) x.lastSeen = new Date(this.now()).toISOString();
    });
  }

  list(): { people: AccessPerson[]; invites: AccessInvite[]; devices: AccessDevice[] } {
    const f = this.read();
    return {
      people: f.people.map((p) => ({ name: p.name, level: p.level })),
      invites: f.invites.filter(this.alive).map(({ id, person, by, at, expires }) => ({ id, person, by, at, expires })),
      devices: f.devices.filter(this.alive).map(({ id, person, label, at, expires, lastSeen }) => ({ id, person, label, at, expires, lastSeen })),
    };
  }

  cancelInvite(id: string): boolean {
    return this.write((f) => {
      const n = f.invites.length;
      f.invites = f.invites.filter((i) => i.id !== id);
      return f.invites.length < n;
    });
  }

  removeDevice(id: string): boolean {
    if (this.appDevice?.id === id) {
      this.appDevice = undefined;
      this.onChange();
      return true;
    }
    const gone = this.write((f) => {
      const n = f.devices.length;
      f.devices = f.devices.filter((d) => d.id !== id);
      return f.devices.length < n;
    });
    if (gone) this.onChange();
    return gone;
  }

  setLevel(person: string, level: AccessLevel): void {
    const l = Level.parse(level);
    this.write((f) => {
      const p = f.people.find((x) => same(x.name, person));
      if (!p) throw new Error(`Nobody called ${person} is here`);
      p.level = l;
    });
    this.onChange();
  }

  /** Whether some owner can sign in from a device they have (else the server prints a first link). */
  hasOwnerDevice(): boolean {
    const f = this.read();
    return f.devices.some((d) => this.alive(d) && this.levelOf(f, d.person) === "owner");
  }
}

/** Whether two names are the same person's. */
export const samePerson = same;
