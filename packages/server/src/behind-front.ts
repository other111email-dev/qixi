/**
 * The gate of a Qixi process that has a front process before it (Q0112): one knowledge base of several on a server.
 *
 * The front has signed the person in and asked whether they belong here. This process has none of the server's sign-in files and never sees a
 * cookie or a person's key (Q0144): those open every knowledge base of that person. The front says who is asking, with a key that only the two
 * know, and who belongs here. This gate still asks whether the caller is one of those, and what they may do here.
 *
 *  - Only the front gets in, by a key it made for this run (and programs of this account with this process's own token,
 *    as on a server with one: the chat's agents).
 *  - Nobody is told of before the front has said who belongs here: then everybody is refused.
 *  - "owner" means the machine: its terminals, its disk, its settings. Somebody who isn't an owner of the server is at
 *    most an editor, also in a knowledge base of their own.
 *  - It knows those who belong here, never the server's others. Only the shared one, for the server admin's Server page, has everybody's
 *    names (`everybody`). Links, keys and who is on the server at all are the front's (apps/qixi/src/front/access-api.ts).
 */
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { type AccessLevel, AccessRefusal } from "@zhinu/core";
import { type Access, Gate, type Standing } from "./access/gate.ts";
import { isLocal } from "./access/local.ts";
import type { ServerMode } from "./access/server-mode.ts";
import type { SafetyHere, SafetyOfKb, SafetyStore } from "./safety/store.ts";
import { ACCESS_SCHEMA_VERSION, AccessStore, type File, type Ids, samePerson } from "./access/store.ts";

/** Somebody in a knowledge base: the id they have in the server's sign-in list, and what they may do here. */
export interface KbMember {
  id: string;
  level: AccessLevel;
  /**
   * They may invite to it, rename it and delete it. Apart from `level`, since "owner" is about the machine: the person of a
   * private one is an editor who keeps it. The front acts on it (Q0117), and a process for what reaches only the
   * knowledge base (access/keeper.ts, Q0140).
   */
  keeps?: boolean;
  /** In the shared one only because everybody on the server may look at it (Q0142): no member, so they see nobody there and nobody sees them. */
  looks?: true;
  /** The knowledge base is paused (Q0141): nothing is written and nothing runs, whoever asks. */
  paused?: true;
}

/** The front's key, on every request it passes on. A caller's own header of this name never gets that far. */
export const FRONT_KEY_HEADER = "x-qixi-front";
/** Beside it: the id of the device or program that the front found the caller to be. The cookie or key itself stays with the front (Q0144). */
export const FRONT_WHO_HEADER = "x-qixi-who";

/** What somebody may do in a knowledge base, by what they are on the server. */
export const levelHere = (member: AccessLevel, onServer: AccessLevel): AccessLevel => (member === "owner" && onServer !== "owner" ? "editor" : member);

/**
 * What the front tells a process of the server's people, and all it knows of them (Q0144). Nothing in it lets anybody in: no cookie, key or
 * link, nor what those are compared with. `devices` are ids, of those who belong here.
 */
export interface PeopleHere {
  members: readonly KbMember[];
  /** Somebody's own, where nobody else is, was or can come (Q0590): what is deleted here is erased after a time. */
  private?: true;
  /** Those who belong here; `level` is theirs on the server. */
  people: readonly { id: string; name: string; level: AccessLevel; before?: true; all?: true }[];
  devices: readonly { id: string; person: string; expires: string; program?: string; /** Its AI answers in their chat (Q0270). */ computer?: true; /** What its person turned off there (Q0571). */ off?: readonly string[]; /** Nobody has said yet that this browser is theirs (Q0117). */ new?: true }[];
  /** What those here said once (Q0420): which rules they agreed to (Q0590), which AI services they said OK to, and whom of here, or on Discord, they blocked. */
  safety?: readonly SafetyHere[];
  /** Who was removed from the server: what they left here goes. The name only of somebody who was in here, or whose name somebody here has now. */
  gone: readonly { id: string; name: string; before?: true }[];
  /** Nobody can say any more who was removed. */
  lost?: true;
  /** For the shared one, whose Server page and count of who asks to join are the server admin's. */
  server?: { everybody: readonly { name: string; level: AccessLevel; lastSeen?: string }[]; asking: number; keysLeft: boolean };
}
export const NOBODY_HERE: PeopleHere = { members: [], people: [], devices: [], gone: [] };

/** Made by the front, from the sign-in files. `was`: whether somebody who was removed had been in this one. */
export function peopleHere(store: AccessStore, members: readonly KbMember[], o: { was(id: string): boolean; private?: boolean; server?: { asking: number }; safety?: SafetyStore }): PeopleHere {
  const all = store.people(), people = all.filter((p) => members.some((m) => m.id === p.id)), here = new Set(people.map((p) => p.name)), { devices } = store.list();
  const lastSeen = (name: string) => devices.filter((d) => samePerson(d.person, name)).map((d) => d.lastSeen).sort().at(-1);
  const { gone, lost } = store.leftTheServer();
  // Whose account is being deleted (Q0400): they are still in it, and nothing of theirs gets in.
  const leaving = store.leaving(), out = (name: string) => leaving.length > 0 && leaving.some((l) => people.some((p) => p.id === l.id && p.name === name));
  return {
    members,
    ...(o.private ? { private: true as const } : {}),
    people: people.map(({ id, name, level, before, all }) => ({ id, name, level, ...(before ? { before } : {}), ...(all ? { all } : {}) })),
    devices: devices.filter((d) => !d.idle && here.has(d.person) && !out(d.person)).map((d) => ({ id: d.id, person: d.person, expires: d.expires, ...(d.program ? { program: d.label } : {}), ...(d.program && store.isComputer(d.id) ? { computer: true as const, ...(store.offOn(d.id).length ? { off: store.offOn(d.id) } : {}) } : {}), ...(store.unconfirmed(d.id) ? { new: true as const } : {}) })),
    ...(o.safety ? { safety: o.safety.here(people.map((p) => p.id)) } : {}),
    gone: gone.map((g) => ({ id: g.id, name: o.server || o.was(g.id) || people.some((p) => samePerson(p.name, g.name)) ? g.name : "", ...(g.before ? { before: true as const } : {}) })),
    ...(lost ? { lost: true as const } : {}),
    ...(o.server ? { server: { everybody: all.map(({ name, level }) => ({ name, level, ...(lastSeen(name) ? { lastSeen: lastSeen(name)! } : {}) })), asking: o.server.asking, keysLeft: store.keysLeft() } } : {}),
  };
}

const ELSEWHERE = "On this server that is asked of Qixi itself, not of a knowledge base. Load the page again";

/** The server's people as one knowledge base's process knows them: by what the front said, never from a file. */
class StoreOfKb extends AccessStore {
  private now_: PeopleHere = NOBODY_HERE;
  private times = 0;
  override several = true;

  constructor() {
    super("/nowhere/the-front-has-them");
  }
  set(p: PeopleHere): void {
    this.now_ = p;
    this.stamp = `${++this.times}`;
    this.data = {
      schemaVersion: ACCESS_SCHEMA_VERSION, people: p.people.map((x) => ({ ...x })), invites: [],
      devices: p.devices.map((d) => ({ id: d.id, hash: "", person: d.person, label: d.program ?? "", at: "", lastSeen: "", expires: d.expires, ...(d.program !== undefined ? { program: true as const } : {}) })),
      computers: p.devices.filter((d) => d.computer).map((d) => ({ id: d.id, hash: "", ...(d.off ? { off: [...d.off] } : {}) })),
    };
  }
  member(id: string | undefined): KbMember | undefined {
    return id === undefined ? undefined : this.now_.members.find((m) => m.id === id);
  }
  get private(): boolean {
    return !!this.now_.private;
  }
  get server(): PeopleHere["server"] {
    return this.now_.server;
  }
  /** How a device of somebody here comes in; undefined: it isn't one, or its time is over. */
  via(id: string): "device" | "key" | undefined {
    const d = this.data.devices.find((x) => x.id === id);
    return d && this.byDevice(id) ? (d.program ? "key" : "device") : undefined;
  }

  protected override read(): File {
    return this.data;
  }
  protected override ids(): Ids {
    return { schemaVersion: 1, people: [], gone: this.now_.gone.map((g) => ({ ...g })), ...(this.now_.lost ? { lost: true } : {}) };
  }
  protected override write<T>(): T {
    throw new AccessRefusal(ELSEWHERE);
  }
  override byToken(): undefined {
    return undefined;
  }
  override mayAnswer(device: string): boolean {
    return !this.now_.devices.find((d) => d.id === device && d.program === undefined)?.new;
  }
  override unconfirmed(device: string): boolean {
    return !!this.now_.devices.find((d) => d.id === device)?.new;
  }
  /** The front writes it down. */
  override seen(): void {}
  override asking(): boolean {
    return false;
  }
  override anyone(): undefined {
    return undefined;
  }
  override accounts(): [] {
    return [];
  }
  override setKeysLeft(): void {}
  override keysLeft(): boolean {
    return !!this.now_.server?.keysLeft;
  }
  override everybody(): ReturnType<AccessStore["everybody"]> {
    const all = this.now_.server?.everybody ?? [];
    return { people: all.map(({ name, level }) => ({ name, level })), invites: [], devices: all.flatMap((p) => (p.lastSeen ? [{ id: "", person: p.name, label: "", at: "", expires: "", lastSeen: p.lastSeen }] : [])) };
  }

  override people(): ReturnType<AccessStore["people"]> {
    return super.people().flatMap((p) => {
      const m = this.member(p.id);
      return m ? [{ ...p, level: levelHere(m.level, p.level) }] : [];
    });
  }
  override list(): ReturnType<AccessStore["list"]> {
    return { ...super.list(), people: this.people().map(({ name, level }) => ({ name, level })) };
  }
}

export class GateBehindFront extends Gate {
  private readonly here: StoreOfKb;
  private readonly key: Buffer;
  private readonly prefix: string;

  /** `prefix`: this knowledge base in an address ("" for the shared one). */
  constructor(o: { server: ServerMode; key: string; prefix: string }) {
    const store = new StoreOfKb();
    super({ server: o.server, store, behind: true });
    this.here = store;
    this.key = Buffer.from(o.key);
    this.prefix = o.prefix;
  }

  /** Who belongs here from now on. Connections of those who don't any more are ended. */
  setPeople(p: PeopleHere): void {
    this.here.set(p);
    (this.safety as SafetyOfKb).set(p.safety ?? []);
    this.onChange();
    this.tellAsking();
  }

  override onlyLooks = (id: string): boolean => !!this.here.member(id)?.looks;
  override keeps = (id: string): boolean => {
    const m = this.here.member(id);
    return !!m?.keeps && m.level === "editor";
  };
  override isPrivate = (): boolean => this.here.private;
  override asking(): undefined {
    return undefined;
  }
  /** The front holds to it, for what it lets through. Here it would only come late: an agreement is told after it was given. */
  override mustAgree(): undefined {
    return undefined;
  }
  override waiting(): number {
    return (this.store as StoreOfKb).server?.asking ?? 0; // asked by Gate's constructor too, when `here` isn't set yet
  }

  private fromFront(req: IncomingMessage): boolean {
    const said = Buffer.from(String(req.headers[FRONT_KEY_HEADER] ?? ""));
    return said.length === this.key.length && timingSafeEqual(said, this.key);
  }

  /** The front has looked at the cookie or key, and says whose it was. Anybody else is a program of this process's own. */
  protected override find(req: IncomingMessage): Access | undefined {
    if (!this.fromFront(req)) return super.find(req);
    const device = String(req.headers[FRONT_WHO_HEADER] ?? ""), via = this.here.via(device);
    return via && { via, device };
  }

  /** The front has looked at the link, and says whose computer it is. */
  protected override computerOf(req: IncomingMessage): string | undefined {
    const a = this.fromFront(req) ? this.find(req) : undefined;
    return a?.via === "key" && this.store.isComputer(a.device!) ? a.device : undefined;
  }

  override accessOf(req: IncomingMessage): Access | undefined {
    const a = super.accessOf(req);
    return a && (a.via === "program" || (this.fromFront(req) && this.standing(a))) ? a : undefined;
  }

  /** Through the front, or a program here with this process's own address. */
  protected override mayWatch(req: IncomingMessage): boolean {
    return (isLocal(req) || this.fromFront(req)) && super.mayWatch(req);
  }

  override standing(a: Access): Standing | undefined {
    const s = super.standing(a);
    if (!s || a.via === "program") return s;
    // A person whom the front didn't name doesn't belong here.
    const m = s.person === undefined ? undefined : this.here.member(this.here.personId(s.person));
    if (!m) return undefined;
    // A program's key is an editor's at most: what an owner of the knowledge base may do beyond that is for their browser.
    return { ...s, level: levelHere(m.level, s.level), ...(m.keeps && m.level === "editor" && a.via === "device" ? { keeps: true as const } : {}), ...(m.looks ? { looks: true as const } : {}), ...(m.paused ? { paused: true as const } : {}) };
  }

  override forPerson(id: string): Standing | undefined {
    const s = super.forPerson(id), m = this.here.member(id);
    return s && m && !m.looks ? { ...s, ...(m.paused ? { paused: true as const } : {}) } : undefined;
  }

  override addresses(): string[] {
    return super.addresses().map((a) => a + this.prefix);
  }
}
