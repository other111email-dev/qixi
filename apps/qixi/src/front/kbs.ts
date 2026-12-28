/**
 * The knowledge bases of a server (Q0112): `<config>/knowledge-bases.json` (0600), which the front process alone writes.
 *
 * The one the server always had is "shared". Its folder and its settings stay where they are, and it isn't in the file.
 * Each other one has a random id, which is its address, so a link says nothing about it or its people. Its folder is `<dir>/<id>` and its
 * settings `<config>/kbs/<id>`, both made from the id: the file has no path in it that could lead somewhere else.
 *
 * It also has who is in each one (Q0117), by the ids of the server's list of people. Shared's are that list itself.
 * One that was deleted stays in the file, and its folder where it is: nobody is in it, and it can be brought back.
 */
import { randomInt, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { KB_ID } from "@zhinu/core";

export const KBS_SCHEMA_VERSION = 1;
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
}
/** `level`: of who keeps it, no matter. In the order they came. */
export interface KbPersonHere {
  id: string;
  level: "editor" | "viewer";
  keeps?: true;
  /** They opened it once. */
  been?: true;
}
type Stored = { id: string; name: string; by: string; at: string; own?: true; people: KbPersonHere[]; deleted?: { at: string; by: string } };
/** Chosen: how many one person may make beside their own, and how many people one may have. */
export const MAX_MADE = 10, MAX_IN_ONE = 50;

const LETTERS = "abcdefghijkmnpqrstuvwxyz23456789"; // no l, o, 0, 1: an address is read aloud sometimes
const newId = () => Array.from({ length: 10 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
const isStored = (x: unknown): x is Stored => {
  const e = x as Partial<Stored> | null;
  return !!e && typeof e.id === "string" && KB_ID.test(e.id) && e.id !== SHARED && [e.name, e.by, e.at].every((v) => typeof v === "string") && (e.own === undefined || e.own === true)
    && Array.isArray(e.people) && e.people.every((p) => typeof p?.id === "string" && (p.level === "editor" || p.level === "viewer") && (p.keeps === undefined || p.keeps === true) && (p.been === undefined || p.been === true))
    && (e.deleted === undefined || (typeof e.deleted?.at === "string" && typeof e.deleted.by === "string"));
};
export function kbName(raw: unknown): string {
  const name = String(raw ?? "").replace(/\p{C}/gu, " ").replace(/\s+/g, " ").trim();
  if (!name || name.length > 60) throw new KbRefusal("A knowledge base's name has 1 to 60 characters");
  return name;
}
/** Refused, in words for the person. */
export class KbRefusal extends Error {}

export class KbList {
  private readonly file: string;
  private readonly o: { config: string; shared: string; dir: string };
  private stored: Stored[];
  /** Where a project is while it goes from one to another (carry.ts). */
  readonly carrying: string;

  /** `config`: the server's settings folder; `shared`: the first knowledge base's folder; `dir`: where new ones are made. */
  constructor(o: { config: string; shared: string; dir: string }) {
    this.o = o;
    this.file = join(o.config, "knowledge-bases.json");
    this.carrying = join(o.config, "carrying");
    this.stored = this.read();
  }

  private read(): Stored[] {
    if (!existsSync(this.file)) return [];
    const f = JSON.parse(readFileSync(this.file, "utf8")) as { schemaVersion?: unknown; kbs?: unknown };
    if (typeof f.schemaVersion === "number" && f.schemaVersion > KBS_SCHEMA_VERSION) throw new Error(`${this.file} was written by a newer Qixi. Update Qixi to use it. Nothing was changed.`);
    if (f.schemaVersion !== KBS_SCHEMA_VERSION || !Array.isArray(f.kbs) || !f.kbs.every(isStored) || new Set(f.kbs.map((k) => k.id)).size !== f.kbs.length) throw new Error(`${this.file} can't be read: mend it, or put it back from a backup`);
    return f.kbs;
  }

  private entry = (k: Stored): KbEntry => ({ ...k, folder: join(this.o.dir, k.id), config: join(this.o.config, "kbs", k.id) });

  list(): KbEntry[] {
    return [{ id: SHARED, name: "Shared", folder: this.o.shared, config: this.o.config }, ...this.stored.filter((k) => !k.deleted).map(this.entry)];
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
    mkdirSync(e.folder, { recursive: true, mode: 0o700 });
    mkdirSync(e.config, { recursive: true, mode: 0o700 });
    this.write([...this.stored, k]);
    return e;
  }
  /** Changes one, whole or not at all. */
  change(id: string, change: (k: Pick<Stored, "name" | "people" | "deleted">) => void): KbEntry {
    const kbs = structuredClone(this.stored), k = kbs.find((x) => x.id === id);
    if (!k) throw new KbRefusal("There is no knowledge base here, or you aren't in it");
    change(k);
    if (k.people.length > MAX_IN_ONE) throw new KbRefusal(`A knowledge base has at most ${MAX_IN_ONE} people here`);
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

  private write(kbs: Stored[]): void {
    const tmp = `${this.file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(tmp, `${JSON.stringify({ schemaVersion: KBS_SCHEMA_VERSION, kbs }, null, 2)}\n`, { mode: 0o600, flag: "wx" });
      renameSync(tmp, this.file);
    } catch (e) {
      rmSync(tmp, { force: true });
      throw e;
    }
    this.stored = kbs;
  }
}
