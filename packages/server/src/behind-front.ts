/**
 * The gate of a Qixi process that has a front process before it (Q0112): one knowledge base of several on a server.
 *
 * The front has signed the person in and asked whether they belong here. This gate asks again, by itself: the cookie is
 * checked against the same sign-in files, and a person has the level that the front named for them in this knowledge
 * base, or is refused. So a mistake in one of the two lets nobody in.
 *
 *  - Only the front gets in, by a key it made for this run (and programs of this account with this process's own token,
 *    as on a server with one: the chat's agents).
 *  - Nobody is told of before the front has said who belongs here: then everybody is refused.
 *  - "owner" means the machine: its terminals, its disk, its settings. Somebody who isn't an owner of the server is at
 *    most an editor, also in a knowledge base of their own.
 *  - The lists of people, invitations and devices show those who belong here, never the server's others. Only the Server
 *    page of an owner of the server has everybody (`everybody`), without where they are.
 */
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { AccessLevel } from "@zhinu/core";
import { type Access, Gate, type Standing } from "./access/gate.ts";
import { isLocal } from "./access/local.ts";
import type { ServerMode } from "./access/server-mode.ts";
import { AccessStore } from "./access/store.ts";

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

/** What somebody may do in a knowledge base, by what they are on the server. */
export const levelHere = (member: AccessLevel, onServer: AccessLevel): AccessLevel => (member === "owner" && onServer !== "owner" ? "editor" : member);

/** The server's sign-in files, as one knowledge base may see them. */
class StoreOfKb extends AccessStore {
  members: ReadonlyMap<string, KbMember> = new Map();
  override several = true;

  override people(): ReturnType<AccessStore["people"]> {
    return super.people().flatMap((p) => {
      const m = this.members.get(p.id);
      return m ? [{ ...p, level: levelHere(m.level, p.level) }] : [];
    });
  }
  override list(): ReturnType<AccessStore["list"]> {
    const all = super.list(), people = this.people(), here = new Set(people.map((p) => p.name));
    return {
      people: people.map(({ name, level }) => ({ name, level })),
      invites: all.invites.filter((i) => here.has(i.person)),
      devices: all.devices.filter((d) => here.has(d.person)),
    };
  }
}

export class GateBehindFront extends Gate {
  private readonly here: StoreOfKb;
  private readonly key: Buffer;
  private readonly prefix: string;

  /** `signInDir`: where the server's sign-in files are; `prefix`: this knowledge base in an address ("" for the shared one). */
  constructor(o: { server: ServerMode; signInDir: string; key: string; prefix: string }) {
    const store = new StoreOfKb(o.signInDir);
    super({ server: o.server, store });
    this.here = store;
    this.key = Buffer.from(o.key);
    this.prefix = o.prefix;
  }

  /** Who belongs here from now on. Connections of those who don't any more are ended. */
  setMembers(members: readonly KbMember[]): void {
    this.here.members = new Map(members.map((m) => [m.id, m]));
    this.onChange();
  }

  override onlyLooks = (id: string): boolean => !!this.here.members.get(id)?.looks;

  private fromFront(req: IncomingMessage): boolean {
    const said = Buffer.from(String(req.headers[FRONT_KEY_HEADER] ?? ""));
    return said.length === this.key.length && timingSafeEqual(said, this.key);
  }

  override accessOf(req: IncomingMessage): Access | undefined {
    const a = super.accessOf(req);
    if (!a || a.via === "program") return a;
    return this.fromFront(req) && this.standing(a) ? a : undefined;
  }

  /** Through the front, or a program here with this process's own address. */
  protected override mayWatch(req: IncomingMessage): boolean {
    return (isLocal(req) || this.fromFront(req)) && super.mayWatch(req);
  }

  override standing(a: Access): Standing | undefined {
    const s = super.standing(a);
    if (!s || a.via === "program") return s;
    // A person without an id, or whom the front didn't name, doesn't belong here.
    let id: string | undefined;
    try {
      id = s.person === undefined ? undefined : this.here.personId(s.person);
    } catch {
      return undefined; // the list of people can't be read
    }
    const m = id === undefined ? undefined : this.here.members.get(id);
    if (!m) return undefined;
    // A program's key is an editor's at most: what an owner of the knowledge base may do beyond that is for their browser.
    return { ...s, level: levelHere(m.level, s.level), ...(m.keeps && m.level === "editor" && a.via === "device" ? { keeps: true as const } : {}), ...(m.looks ? { looks: true as const } : {}), ...(m.paused ? { paused: true as const } : {}) };
  }

  override addresses(): string[] {
    return super.addresses().map((a) => a + this.prefix);
  }
}
