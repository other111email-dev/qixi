/**
 * What the bridge (Q0340) keeps, in `<settings>/discord/` (0600), the front's own folder where there are several knowledge bases:
 *
 *   links.json    which room is linked with which channel, with the webhook that writes there, whose token is a secret;
 *                 and what is still to be said in a room whose link ended while nobody had it open
 *   <link>.json   how far that link has come, written after each message
 *
 * Every start deletes what else is in that folder, an older Qixi's too: so which role is which agent's is beside it (roles.ts).
 * No words of a message are in either. Which message became which is with the messages, in the room (rooms/store.ts).
 */
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { writeSecret } from "../access/accounts.ts";
import { Snowflake } from "./side.ts";

const LinkId = z.string().regex(/^[a-z0-9]{1,40}$/);
const Link = z.object({
  id: LinkId, kb: z.string(), room: z.string(), title: z.string(),
  guild: Snowflake, server: z.string(),
  /** The channel, or the thread; `parent`: the thread's channel, which has the webhook. */
  channel: Snowflake, name: z.string(), parent: Snowflake.optional(),
  webhook: z.object({ id: Snowflake, token: z.string() }),
  /** Whose code it was, here, and who typed it there. */
  by: z.string(), there: z.string(), at: z.string(),
  /** Nothing in Discord up to this id is ever copied. */
  since: Snowflake,
});
export type Link = z.infer<typeof Link>;
const Ended = z.object({ kb: z.string(), room: z.string(), key: z.string(), text: z.string() });
const Links = z.object({ schemaVersion: z.literal(1), links: z.array(Link), ended: z.array(Ended) });
const Place = z.object({
  schemaVersion: z.literal(1),
  /** The last message from Discord that is in the room. */
  in: Snowflake,
  /** The newest message known there, whoever's: what comes after it is looked through when an answer got lost. */
  last: Snowflake.optional(),
  /** The time of the last message that went, and of the last one taken back. */
  out: z.string(), gone: z.string(),
  /** One on its way: which of its parts are there. If Qixi ends now, what is there is looked for first, so nothing comes twice. */
  sending: z.object({ id: z.string(), at: z.string(), from: Snowflake, done: z.array(Snowflake), /** Agents' roles that were put in its text (Q0460): a second try writes the same. */ roles: z.array(z.object({ person: z.string(), ai: z.string().optional(), role: Snowflake })).optional() }).optional(),
});
export type Place = z.infer<typeof Place>;

export class LinkBook {
  private readonly dir: string;
  private data: z.infer<typeof Links>;
  private places = new Map<string, Place>();
  constructor(settings: string) {
    this.dir = join(settings, "discord");
    let text: string | undefined;
    try {
      text = readFileSync(join(this.dir, "links.json"), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    try {
      this.data = text === undefined ? { schemaVersion: 1, links: [], ended: [] } : Links.parse(JSON.parse(text));
    } catch {
      throw new Error(`${join(this.dir, "links.json")} can't be read, or a newer Qixi wrote it: no room is linked with Discord until it is mended or removed`);
    }
  }
  /** First on the disk: what couldn't be written isn't so. */
  private save(to: Partial<Pick<z.infer<typeof Links>, "links" | "ended">>): void {
    const next = { ...this.data, ...to };
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    writeSecret(join(this.dir, "links.json"), next);
    this.data = next;
  }
  get links(): readonly Link[] {
    return this.data.links;
  }
  has(id: string): boolean {
    return this.data.links.some((l) => l.id === id);
  }
  add(l: Link, p: Omit<Place, "schemaVersion">): void {
    this.setPlace(l.id, { schemaVersion: 1, ...p });
    this.save({ links: [...this.data.links, l] });
  }
  change(id: string, to: Partial<Pick<Link, "server" | "name" | "title">>): void {
    const l = this.data.links.find((x) => x.id === id);
    if (l && Object.entries(to).some(([k, v]) => l[k as "name"] !== v)) this.save({ links: this.data.links.map((x) => (x === l ? { ...l, ...to } : x)) });
  }
  end(id: string, said?: z.infer<typeof Ended>): void {
    this.save({ links: this.data.links.filter((l) => l.id !== id), ended: said ? [...this.data.ended, said].slice(-200) : this.data.ended });
    this.places.delete(id);
    rmSync(join(this.dir, `${id}.json`), { force: true });
  }
  ended(kb: string): z.infer<typeof Ended>[] {
    return this.data.ended.filter((e) => e.kb === kb);
  }
  saidEnd(key: string): void {
    this.save({ ended: this.data.ended.filter((e) => e.key !== key) });
  }
  /** Of knowledge bases that are gone: nobody is left to tell. */
  forget(kb: string): void {
    if (this.data.ended.some((e) => e.kb === kb)) this.save({ ended: this.data.ended.filter((e) => e.kb !== kb) });
  }

  place(l: Link): Place {
    let p = this.places.get(l.id);
    if (!p) {
      try {
        p = Place.parse(JSON.parse(readFileSync(join(this.dir, `${l.id}.json`), "utf8")));
      } catch {
        // Lost: from now on, rather than all of it a second time.
        const now = new Date().toISOString();
        p = { schemaVersion: 1, in: l.since, out: now, gone: now };
      }
      this.places.set(l.id, p);
    }
    return p;
  }
  setPlace(id: string, p: Place): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    writeSecret(join(this.dir, `${id}.json`), p);
    this.places.set(id, p);
  }
  /** Files of links that are no more, left by an end in the middle. */
  tidy(): void {
    let names: string[] = [];
    try {
      names = readdirSync(this.dir);
    } catch {
      return;
    }
    for (const n of names) if (n !== "links.json" && !this.has(n.replace(/\.json$/, ""))) rmSync(join(this.dir, n), { force: true });
  }
}
