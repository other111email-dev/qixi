/**
 * The knowledge bases of a server (Q0112): `<config>/knowledge-bases.json` (0600), which the front process alone writes.
 *
 * The one the server always had is "shared". Its folder stays where it is, and it isn't in the file. Its settings are in `<config>/kbs/shared`,
 * apart from the server's own (Q0144, own-settings.ts).
 * Each other one has a random id, which is its address, so a link says nothing about it or its people. Its folder is `<dir>/<id>` and its
 * settings `<config>/kbs/<id>`, both made from the id: the file has no path in it that could lead somewhere else.
 *
 * Format 2 (Q0141 to Q0143) adds what the server admin set: `paused` on one of them, and `settings` for all. A file from before is read as it
 * is, with nobody paused and the numbers as they were. It is written as format 1 as long as nothing of that is in it, so whoever goes back
 * to the version before after an update that didn't work can; with it in the file an older Qixi says that it is too old, instead of
 * opening what is paused.
 *
 * It also has who is in each one (Q0117), by the ids of the server's list of people. Shared's are that list itself.
 * One that was deleted stays in the file, and its folder where it is: nobody is in it, and it can be brought back.
 */
import { randomInt, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { KB_ID } from "@zhinu/core";

export const KBS_SCHEMA_VERSION = 2;
export const SHARED = "shared";

export interface KbEntry {
  id: string;
  name: string;
  /** The knowledge base's folder. */
  folder: string;
  /** The settings folder of its process (ZHINU_CONFIG_DIR). */
  config: string;
  /** The id of the person who made it, and when; none for the shared one. */
  by?: string;
  at?: string;
  /** Private: its maker is alone in it, always. */
  own?: true;
  people?: KbPersonHere[];
  deleted?: { at: string; by: string };
  /** The server admin stopped it: its people look, and nothing in it changes or runs. */
  paused?: { at: string; by: string };
}
/** What the server admin set for all of them; what isn't there is as it was before there was such a setting. */
export interface KbsSettings {
  /** Everybody on the server may look at the shared one. */
  everybodyLooks?: true;
  /** People in one. */
  mostInOne?: number;
  /** People who come to the server through one person who isn't an admin (store.ts). */
  mostThrough?: number;
}
/** What a number may be: up to all the places the server's list has, less those kept for its admin (store.ts). */
export const MOST = { mostInOne: [2, 200], mostThrough: [1, 150] } as const;
const isNumber = (x: unknown, [least, most]: readonly [number, number]) => x === undefined || (Number.isInteger(x) && (x as number) >= least && (x as number) <= most);
const isSettings = (x: unknown): x is KbsSettings | undefined => {
  const s = x as Partial<Record<keyof KbsSettings, unknown>> | null | undefined;
  return s === undefined || (!!s && typeof s === "object" && (s.everybodyLooks === undefined || s.everybodyLooks === true) && isNumber(s.mostInOne, MOST.mostInOne) && isNumber(s.mostThrough, MOST.mostThrough));
};
/** `level`: of who keeps it, no matter. In the order they came. */
export interface KbPersonHere {
  id: string;
  level: "editor" | "viewer";
  keeps?: true;
  /** They opened it once. */
  been?: true;
}
type Stored = { id: string; name: string; by: string; at: string; own?: true; people: KbPersonHere[]; deleted?: { at: string; by: string }; paused?: { at: string; by: string } };
/** Chosen: how many one person may make beside their own, and how many people one may have unless the admin says another number (Q0143). */
export const MAX_MADE = 10, MAX_IN_ONE = 50;

const LETTERS = "abcdefghijkmnpqrstuvwxyz23456789"; // no l, o, 0, 1: an address is read aloud sometimes
const newId = () => Array.from({ length: 10 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
const isStored = (x: unknown): x is Stored => {
  const e = x as Partial<Stored> | null;
  return !!e && typeof e.id === "string" && KB_ID.test(e.id) && e.id !== SHARED && [e.name, e.by, e.at].every((v) => typeof v === "string") && (e.own === undefined || e.own === true)
    && Array.isArray(e.people) && e.people.every((p) => typeof p?.id === "string" && (p.level === "editor" || p.level === "viewer") && (p.keeps === undefined || p.keeps === true) && (p.been === undefined || p.been === true))
    && (e.deleted === undefined || (typeof e.deleted?.at === "string" && typeof e.deleted.by === "string"))
    && (e.paused === undefined || (typeof e.paused?.at === "string" && typeof e.paused.by === "string"));
};
export function kbName(raw: unknown): string {
  const name = String(raw ?? "").replace(/\p{C}/gu, " ").replace(/\s+/g, " ").trim();
  if (!name || name.length > 60) throw new KbRefusal("A knowledge base's name has 1 to 60 characters");
  return name;
}
/** Refused, in words for the person. */
export class KbRefusal extends Error {}

/** As scripts/server-setup.sh found them when Qixi started (Q0144), when their folders are closed to the front: `<id> <bytes> <format or -> <keys or ->`. */
export interface Found { bytes: number; format?: number; keys?: true }
export function found(text: string): Map<string, Found> {
  const out = new Map<string, Found>();
  for (const l of text.split("\n")) {
    const m = /^(shared|[a-z0-9]{10}) (\d{1,15}) (\d{1,6}|-) (keys|-)$/.exec(l);
    if (m) out.set(m[1]!, { bytes: Number(m[2]), ...(m[3] !== "-" ? { format: Number(m[3]) } : {}), ...(m[4] === "keys" ? { keys: true } : {}) });
  }
  return out;
}

/** The day one was last open: its process writes a file among its settings when it starts and takes it away when it ends. The shared one's settings are the server's, which change without it. */
export function lastUsed(kb: KbEntry, awake: boolean): string | undefined {
  if (awake) return new Date().toISOString().slice(0, 10);
  return kb.id !== SHARED && existsSync(kb.config) ? statSync(kb.config).mtime.toISOString().slice(0, 10) : undefined;
}

export class KbList {
  private readonly file: string;
  private readonly o: { config: string; shared: string; dir: string; settings?: string };
  private stored: Stored[] = [];
  private set: KbsSettings = {};
  /** Where a project is while it goes from one to another (carry.ts). */
  readonly carrying: string;

  /** `settings`: each is a Linux user of its own (Q0144), with its settings there; its folders are made by the helper. `config`: the server's settings folder; `shared`: the first knowledge base's folder; `dir`: where new ones are made. */
  constructor(o: { config: string; shared: string; dir: string; settings?: string }) {
    this.o = o;
    this.file = join(o.config, "knowledge-bases.json");
    this.carrying = join(o.config, "carrying");
    this.read();
  }

  private read(): void {
    if (!existsSync(this.file)) return;
    const f = JSON.parse(readFileSync(this.file, "utf8")) as { schemaVersion?: unknown; kbs?: unknown; settings?: unknown };
    if (typeof f.schemaVersion === "number" && f.schemaVersion > KBS_SCHEMA_VERSION) throw new Error(`${this.file} was written by a newer Qixi. Update Qixi to use it. Nothing was changed.`);
    if (![1, KBS_SCHEMA_VERSION].includes(f.schemaVersion as number) || !isSettings(f.settings) || !Array.isArray(f.kbs) || !f.kbs.every(isStored) || new Set(f.kbs.map((k) => k.id)).size !== f.kbs.length) throw new Error(`${this.file} can't be read: mend it, or put it back from a backup`);
    this.stored = f.kbs;
    this.set = f.settings ?? {};
  }

  private entry = (k: Stored): KbEntry => ({ ...k, folder: join(this.o.dir, k.id), config: this.settingsOf(k.id) });
  private settingsOf = (id: string) => (this.o.settings ? join(this.o.settings, id) : join(this.o.config, "kbs", id));

  list(): KbEntry[] {
    return [{ id: SHARED, name: "Global", folder: this.o.shared, config: this.settingsOf(SHARED) }, ...this.stored.filter((k) => !k.deleted).map(this.entry)];
  }
  deleted(): KbEntry[] {
    return this.stored.filter((k) => k.deleted).map(this.entry);
  }
  get(id: string): KbEntry | undefined {
    return this.list().find((k) => k.id === id);
  }

  /** A new, empty one. `by`: the id of the person who makes it, and keeps it. */
  add(o: { name: string; by: string; own?: boolean }): KbEntry {
    const name = kbName(o.name);
    if (!o.own && this.stored.filter((k) => k.by === o.by && !k.own && !k.deleted).length >= MAX_MADE) throw new KbRefusal(`You made ${MAX_MADE} knowledge bases here already: delete one first`);
    let id = newId();
    while (this.stored.some((k) => k.id === id) || existsSync(join(this.o.dir, id))) id = newId();
    const k: Stored = { id, name, by: o.by, at: new Date().toISOString(), ...(o.own ? { own: true } : {}), people: [{ id: o.by, level: "editor", keeps: true }] }, e = this.entry(k);
    if (!this.o.settings) for (const d of [e.folder, e.config]) mkdirSync(d, { recursive: true, mode: 0o700 });
    this.write([...this.stored, k]);
    return e;
  }
  get settings(): Readonly<KbsSettings> {
    return this.set;
  }
  mostInOne = (): number => this.set.mostInOne ?? MAX_IN_ONE;
  /** The server admin's; what isn't given stays. A number that is Qixi's own isn't written, so that an older Qixi can read the file again. */
  setSettings(change: { everybodyLooks?: boolean; mostInOne?: number; mostThrough?: number | null }): void {
    const next: KbsSettings = { ...this.set, ...(change.mostInOne !== undefined ? { mostInOne: change.mostInOne } : {}), ...(change.mostThrough != null ? { mostThrough: change.mostThrough } : {}) };
    if (next.mostInOne === MAX_IN_ONE) delete next.mostInOne;
    if (change.mostThrough === null) delete next.mostThrough;
    if (change.everybodyLooks !== undefined) {
      if (change.everybodyLooks) next.everybodyLooks = true;
      else delete next.everybodyLooks;
    }
    if (!isSettings(next)) throw new KbRefusal(`Whole numbers: ${MOST.mostInOne.join(" to ")} people in one knowledge base, ${MOST.mostThrough.join(" to ")} through one person`);
    this.write(this.stored, next);
  }

  /** Changes one, whole or not at all. */
  change(id: string, change: (k: Pick<Stored, "name" | "people" | "deleted" | "paused">) => void): KbEntry {
    const kbs = structuredClone(this.stored), k = kbs.find((x) => x.id === id);
    if (!k) throw new KbRefusal("There is no knowledge base here, or you aren't in it");
    const before = k.people.length;
    change(k);
    // Only somebody more is refused: with a smaller number than are in it already, the others can still be changed and taken out.
    if (k.people.length > before && k.people.length > this.mostInOne()) throw new KbRefusal(`A knowledge base has at most ${this.mostInOne()} people here. The server admin can allow more`);
    this.write(kbs);
    return this.entry(k);
  }

  /** Somebody opened it: written the first time. */
  arrived(id: string, person: string): void {
    const p = this.stored.find((k) => k.id === id && !k.deleted)?.people.find((x) => x.id === person);
    if (p && !p.been) this.change(id, (k) => void (k.people.find((x) => x.id === person)!.been = true));
  }

  /** Its keeper was removed from the server: this one keeps it from now on, whoever comes later. */
  inherited(id: string, person: string): void {
    this.change(id, (k) => void (k.people.find((x) => x.id === person)!.keeps = true));
  }

  /** Off the list for good. Its folders are for the caller to remove (terminal.ts). */
  forget(id: string): void {
    this.write(this.stored.filter((k) => k.id !== id));
  }

  private write(kbs: Stored[], settings = this.set): void {
    const more = Object.keys(settings).length > 0;
    const tmp = `${this.file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(tmp, `${JSON.stringify({ schemaVersion: more || kbs.some((k) => k.paused) ? KBS_SCHEMA_VERSION : 1, ...(more ? { settings } : {}), kbs }, null, 2)}\n`, { mode: 0o600, flag: "wx" });
      renameSync(tmp, this.file);
    } catch (e) {
      rmSync(tmp, { force: true });
      throw e;
    }
    this.stored = kbs;
    this.set = settings;
  }
}
