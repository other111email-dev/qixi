/**
 * An agent as a real mention on Discord (Q0460): one role for each agent that is open to people there, so that it is in Discord's
 * own @ list and drawn in colour. A role is only a way to write the @. Who may call is Q0380's setting, asked in the rooms.
 *
 *  - Kept in `<settings>/discord.roles.json`: which role is which agent's, by its id. Only what is written there is ever changed or
 *    deleted, and only such a role calls anybody: one that somebody else made and called the same is a word. Not in `<settings>/discord/`:
 *    an older Qixi deletes what it doesn't know there, and the roles would stay for ever.
 *  - Written down before it is made, with a name nobody could guess, and named after its agent once its id is kept. So one that was
 *    made when Qixi ended, or whose answer got lost, is found again by that first name, and none is there twice.
 *  - Deleting is at once; making waits a little and is counted. What goes wrong with one role leaves the others alone.
 *  - It has no rights and is given to nobody, so an @ rings nobody.
 *
 * docs.discord.com/developers, read 2026-12-30: "resources/guild" (roles, members), "topics/permissions" (MANAGE_ROLES; a bot edits
 * only roles below its own highest one), "topics/opcodes-and-status-codes" (30005: 250 roles in a server; 60003: two-factor), "events/gateway-events".
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { agentsNamed, type AgentOwner } from "@zhinu/core";
import { z } from "zod";
import { writeSecret } from "../access/accounts.ts";
import type { Link } from "./links.ts";
import { type Ask, DiscordError, DiscordLater, type DiscordRest, DiscordUnsure } from "./rest.ts";
import { type OpenAgent, Snowflake } from "./side.ts";
import { roleName } from "./words.ts";

/** A role as Discord gives it, as far as it is used here. */
export interface DiscordRole { id: string; name: string; permissions?: string; mentionable?: boolean; tags?: { bot_id?: string } }
/** `mine`: the roles the bot itself has. */
export interface RolesGuild { name: string; roles: Map<string, DiscordRole>; mine?: string[] | undefined }

const MANAGE_ROLES = 1n << 28n, ADMINISTRATOR = 1n << 3n;
/** Qixi's own violet, as `--accent` in packages/ui/src/palettes/zhinu.css. */
const COLOUR = 0x7c4ddb;
/** Agents with a role in one server, and the pause after a no. All numbers here are chosen. */
const MOST = 50, PAUSE_MS = 10 * 60_000;
/** For each agent in a server, in an hour: how often its role is made, and how often one that is there is changed, whether its name is new in Qixi or somebody changed it by hand. */
const OFTEN = { make: 5, change: 5 }, HOUR = 3600_000;
/** How long an agent is open before it gets a role; what a limit of Discord's may hold a request up; until something that went wrong is tried again. */
const CALM_MS = 10_000, WAIT_MS = 5000, SOON_MS = 5000;
/** So many without an answer in one look: Discord can't be reached. */
const LOST = 3;

/** Why Discord makes or changes no role there. "order": only that one, which is above the bot's own. */
type No = "rights" | "full" | "twice";
/** A no that holds for the whole server. */
class ServerNo extends Error {
  readonly why: No;
  constructor(why: No, said: string) {
    super(said);
    this.why = why;
  }
}

const Kept = z.object({
  guild: Snowflake, kb: z.string(),
  /** Which agent, as the rooms call it. */
  key: z.string(),
  /** Its name in Qixi ("Ben's agent"), and the two names in it. */
  says: z.string(), person: z.string(), ai: z.string().optional(),
  /** On Discord, which can differ (`roleName`): as it was sent, and as Discord answered it. */
  name: z.string(), there: z.string().optional(),
  /** None yet: it is being made. */
  id: Snowflake.optional(),
  /** The name it is made with, until it has its own. */
  first: z.string().optional(),
});
type Kept = z.infer<typeof Kept>;
const Book = z.object({ schemaVersion: z.literal(1), roles: z.array(Kept) });
interface Wanted { kb: string; key: string; says: string; person: string; ai?: string | undefined }
/** An agent in a server. */
const nameOf = (guild: string, a: { kb: string; key: string }) => JSON.stringify([guild, a.kb, a.key]);

/** What was put in a message's text, kept while it is on its way so that a second try writes the very same. */
export interface PutIn { person: string; ai?: string | undefined; role: string }

export class AgentRoles {
  private readonly o: {
    dir: string; rest: DiscordRest; faster: number;
    /** Connected, with the right app. */
    on(): boolean;
    bot(): string | undefined;
    links(): readonly Link[];
    guild(id: string): RolesGuild | undefined;
    /** What is to be said about a server changed. */
    said(guild: string): void;
    log(line: string): void;
  };
  private readonly file: string;
  private roles: Kept[] = [];
  /** It can't be read: nothing on Discord is touched then, and only typed words call. */
  private broken = false;
  /** Who is open in each link's room, as last heard. None: not asked yet, or its knowledge base sleeps. */
  private readonly open = new Map<string, readonly OpenAgent[]>();
  /** Servers where somebody closed their agent since the last look began. */
  private readonly closed = new Set<string>();
  private readonly runs = new Map<string, { again: boolean }>();
  private readonly refused = new Map<string, { why: No; until: number }>();
  /** Whose role isn't made or changed for a while, and, after "delete ", isn't deleted. */
  private readonly paused = new Map<string, { at: number; until: number; order: boolean }>();
  /** Names in Qixi that Discord refused as a role's. */
  private readonly bad = new Map<string, { says: string; until: number }>();
  /** Since when each agent is open, for each server. */
  private readonly since = new Map<string, Map<string, number>>();
  /** Until when Discord wants none of these requests, by server and method. */
  private readonly later = new Map<string, number>();
  private readonly timers = new Map<string, { at: number; t: NodeJS.Timeout }>();
  private readonly hints = new Map<string, string>();
  /** Counts what Discord told of roles. */
  private told = 0;
  /** When roles were made and changed. */
  private readonly did = { make: new Map<string, number[]>(), change: new Map<string, number[]>() };

  constructor(o: AgentRoles["o"]) {
    this.o = o;
    this.file = join(o.dir, "discord.roles.json");
    try {
      this.roles = Book.parse(JSON.parse(readFileSync(this.file, "utf8"))).roles;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
      this.broken = true;
      o.log(`${this.file} can't be read, or a newer Qixi wrote it: agents have no roles until it is mended or removed`);
    }
  }
  /** First on the disk: what couldn't be written isn't so. */
  private save(roles: Kept[]): void {
    mkdirSync(this.o.dir, { recursive: true, mode: 0o700 });
    writeSecret(this.file, { schemaVersion: 1, roles });
    this.roles = roles;
  }
  /** The record as it is now, changed. */
  private keep(r: Kept, to: Partial<Kept>): Kept {
    const next: Kept = { ...r, ...to };
    for (const k of ["id", "first", "there", "ai"] as const) if (next[k] === undefined) delete next[k];
    this.save(this.roles.map((x) => (x === r ? next : x)));
    return next;
  }

  // ---- What a message says ----------------------------------------------------------------------------------------------

  /** Whose agent's role this is, for the knowledge base that this channel is linked with. By its id, never by its name. */
  of(l: Link, role: string): { key: string; says: string } | undefined {
    const r = this.roles.find((x) => x.id === role && x.guild === l.guild && x.kb === l.kb && !x.first);
    return r && { key: r.key, says: r.says };
  }
  /** Agents that this text names with an @ and that have a role there. */
  inText(l: Link, text: string): PutIn[] {
    const g = this.o.guild(l.guild), open = this.open.get(l.id) ?? [];
    const has = this.roles.filter((r) => r.guild === l.guild && r.kb === l.kb && r.id && !r.first && g?.roles.has(r.id) && open.some((a) => a.key === r.key));
    const once = has.filter((r) => has.filter((x) => x.says === r.says).length === 1).map((r) => ({ person: r.person, ...(r.ai !== undefined ? { ai: r.ai } : {}), role: r.id! }));
    return once.length ? named(text, once).map((x) => x.put).filter((x, i, all) => all.indexOf(x) === i) : [];
  }

  // ---- Keeping them -------------------------------------------------------------------------------------------------------

  heard(l: Link, agents: readonly OpenAgent[]): void {
    if (this.open.get(l.id)?.some((a) => !agents.some((x) => x.key === a.key))) this.closed.add(l.guild);
    this.open.set(l.id, agents);
    this.look(l.guild);
  }
  /** A link has ended. */
  gone(l: Link): void {
    this.open.delete(l.id);
    this.closed.add(l.guild);
    this.look(l.guild);
  }
  /** In a sentence: what somebody in that server has to do so that its agents are in the @ list. */
  hint(guild: string): string | undefined {
    return this.hints.get(guild);
  }
  /** For whoever looks after this Qixi. */
  trouble(): string | undefined {
    return this.broken ? `Agents are not in Discord's @ list now: ${this.file} can't be read, or a newer Qixi wrote it. Mend it, or remove it and delete the agents' roles on Discord by hand; then start Qixi again.` : undefined;
  }
  /** Its roles or the bot's own rights changed there: what was refused may go now. */
  changed(guild: string): void {
    this.told++;
    this.refused.delete(guild);
    // Also told of what was done here itself: so not at once.
    for (const p of this.roles.filter((r) => r.guild === guild).flatMap((r) => this.above(r))) {
      this.wake(guild, (p.until = Math.min(p.until, p.at + SOON_MS / this.o.faster)));
    }
    this.look(guild);
  }
  /** Servers with something of ours in them, also ones whose last link ended while they couldn't be reached. */
  lookAll(): void {
    for (const g of new Set([...this.o.links().map((l) => l.guild), ...this.roles.map((r) => r.guild)])) this.look(g);
  }
  /** One look at a time for each server; it does nothing when all is as it should be. */
  look(guild: string): void {
    const now = this.runs.get(guild);
    if (now) return void (now.again = true);
    const run = { again: false };
    this.runs.set(guild, run);
    void (async () => {
      do {
        run.again = false;
        await this.run(guild).catch((e: Error) => this.o.on() && this.o.log(`roles in ${this.o.guild(guild)?.name ?? guild}: ${e.message}`));
      } while (run.again);
    })().finally(() => this.runs.delete(guild));
  }

  private say(guild: string, hint: string | undefined): void {
    if (this.hints.get(guild) === hint) return;
    if (hint === undefined) this.hints.delete(guild);
    else this.hints.set(guild, hint);
    this.o.said(guild);
  }

  /** What was refused because the role is above the bot's own. */
  private above(r: Kept): { at: number; until: number }[] {
    const k = nameOf(r.guild, r);
    return [k, `delete ${k}`].flatMap((x) => this.paused.get(x) ?? []).filter((p) => p.order);
  }
  /** Looks again then. */
  private wake(guild: string, at: number): void {
    const now = this.timers.get(guild);
    if (now && now.at <= at) return;
    clearTimeout(now?.t);
    const t = setTimeout(() => (this.timers.delete(guild), this.look(guild)), Math.max(0, at - Date.now()) + 5);
    t.unref();
    this.timers.set(guild, { at, t });
  }
  private pause(guild: string, k: string, until: number, order = false): void {
    if (this.paused.size > 1000) for (const [x, p] of this.paused) if (p.until <= Date.now()) this.paused.delete(x);
    this.paused.set(k, { at: Date.now(), until, order });
    this.wake(guild, until);
  }
  private log(guild: string, e: Error): void {
    this.o.log(`roles in ${this.o.guild(guild)?.name ?? guild}: ${e.message}`);
  }
  /** Never waits long: whoever is closed meanwhile would keep their role as long. */
  private async ask<T>(method: Ask["method"], route: string, path: { guild: string; user?: string; role?: string }, body?: unknown): Promise<T> {
    const k = `${path.guild} ${method}`, until = this.later.get(k) ?? 0;
    if (until > Date.now()) throw new DiscordLater(`${method} ${route}`, until);
    try {
      return await this.o.rest.ask<T>({ method, route, path, ...(body ? { body } : {}), most: WAIT_MS / this.o.faster });
    } catch (e) {
      if (e instanceof DiscordLater) {
        this.log(path.guild, e);
        this.later.set(k, e.until);
        this.wake(path.guild, e.until);
      }
      if (!(e instanceof DiscordError)) throw e;
      if (e.code === 30005) throw new ServerNo("full", e.message);
      if (e.code === 60003) throw new ServerNo("twice", e.message);
      if (e.status === 403 && method === "POST") throw new ServerNo("rights", e.message);
      throw e;
    }
  }

  private async run(guild: string): Promise<void> {
    const g = this.o.guild(guild), bot = this.o.bot();
    // Not there now: what is kept stays, for the day the app is added again.
    if (this.broken || !this.o.on() || !g || !bot) return;
    const links = this.o.links().filter((l) => l.guild === guild);
    if (!links.length && !this.roles.some((r) => r.guild === guild)) return this.say(guild, undefined);
    try {
      g.mine ??= (await this.ask<{ roles?: string[] }>("GET", "/guilds/{guild}/members/{user}", { guild, user: bot })).roles ?? [];
      // "topics/permissions": what @everyone may, whose role has the server's id, and what each of the bot's roles adds.
      const may = [guild, ...g.mine].reduce((n, id) => n | BigInt(g.roles.get(id)?.permissions ?? "0"), 0n), no = this.refused.get(guild);
      const held = no && no.until > Date.now() ? no.why : undefined, why = !(may & (MANAGE_ROLES | ADMINISTRATOR)) ? "rights" : held;
      // A full server is no reason to leave a closed agent's role there.
      if (why && why !== "full") return this.say(guild, links.length ? this.sentence(guild, why) : undefined);
      const hint = await this.work(guild, g, links, !why);
      if (!why) this.refused.delete(guild);
      this.say(guild, links.length ? hint ?? (why && this.sentence(guild, why)) : undefined);
    } catch (e) {
      if (e instanceof DiscordLater) return;
      if (!(e instanceof ServerNo)) throw e;
      this.log(guild, e);
      this.refused.set(guild, { why: e.why, until: Date.now() + PAUSE_MS / this.o.faster });
      this.say(guild, links.length ? this.sentence(guild, e.why) : undefined);
    }
  }
  private sentence(guild: string, why: No | "order"): string {
    const g = this.o.guild(guild)!, own = [...g.roles.values()].find((r) => r.tags?.bot_id === this.o.bot())?.name ?? "Qixi";
    if (why === "full") return `${g.name} has 250 roles, the most Discord allows, so not every agent is in its @ list: somebody there deletes a role that nobody needs.`;
    if (why === "twice") return `${g.name} asks for two-factor sign-in of who manages it: to have agents in its @ list, whoever made the Qixi app on Discord turns that on for their own Discord account.`;
    if (why === "order") return `Discord doesn't let Qixi change every role of its agents in ${g.name}: there, in Server Settings, Roles, somebody moves the role “${own}” above them.`;
    return `To have agents in the @ list of ${g.name}, in colour, somebody there turns on Manage Roles for the role “${own}” (Server Settings, Roles).`;
  }

  /** Closed agents' roles go, open ones have one. Answers what is to be said. `make`: whether new ones may be made. */
  private async work(guild: string, g: RolesGuild, links: readonly Link[], make: boolean): Promise<string | undefined> {
    const want = new Map<string, Wanted>(), asleep = new Set<string>(), id = (a: { kb: string; key: string }) => nameOf(guild, a), faster = this.o.faster;
    this.closed.delete(guild);
    for (const l of links) {
      const open = this.open.get(l.id);
      if (!open) asleep.add(l.kb);
      for (const a of open ?? []) want.set(id({ kb: l.kb, key: a.key }), { kb: l.kb, key: a.key, says: a.name, person: a.person, ai: a.ai });
    }
    const had = this.since.get(guild), since = new Map([...want.keys()].map((k) => [k, had?.get(k) ?? Date.now()]));
    this.since.set(guild, since);
    const here = () => this.roles.filter((r) => r.guild === guild), rests = (k: string) => (this.paused.get(k)?.until ?? 0) > Date.now();

    // Who has one or may have one now. Of a knowledge base that sleeps nobody knows who is open, so its own stay.
    const known = new Set(here().map(id)), of = new Map<string, string[]>(), add = (kb: string, k: string) => of.set(kb, [...(of.get(kb) ?? []), k]);
    for (const r of here()) if (want.has(id(r)) || asleep.has(r.kb)) add(r.kb, id(r));
    make &&= (this.later.get(`${guild} POST`) ?? 0) <= Date.now();
    if (make) for (const [k, a] of want) {
      const calm = since.get(k)! + CALM_MS / faster;
      if (known.has(k) || rests(k)) continue;
      if (calm > Date.now()) this.wake(guild, calm);
      else add(a.kb, k);
    }
    const has = shared([...of].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, all]) => all), MOST);

    let lost = 0;
    /** What goes wrong with one is no reason to leave the others. */
    const one = async (k: string, does: () => Promise<void>) => {
      if (rests(k)) return;
      this.paused.delete(k);
      try {
        await does();
      } catch (e) {
        if (e instanceof DiscordLater) return;
        if (e instanceof DiscordUnsure) {
          this.pause(guild, k, Date.now() + SOON_MS / faster);
          if (++lost >= LOST) throw e;
        } else if (e instanceof DiscordError) this.pause(guild, k, Date.now() + (e.code === 10011 ? SOON_MS : PAUSE_MS) / faster, e.status === 403);
        else throw e;
        this.log(guild, e);
      }
    };
    // Closed ones first: nobody should wait for that.
    for (const r of here()) if (!has.has(id(r))) await one(`delete ${id(r)}`, () => this.delete(r, g));

    // What Discord told may be older than what was done here: before anything is made, it is asked how it is.
    const missing = new Set(make ? [...has].filter((k) => want.has(k) && !rests(k) && !here().some((r) => id(r) === k && r.id && g.roles.has(r.id))) : []);
    if (missing.size) {
      let now: DiscordRole[] = [];
      // Something changed while it answered: the answer may be from before.
      for (let i = 0, told = -1; i < 3 && told !== this.told; i++) {
        told = this.told;
        now = await this.ask<DiscordRole[]>("GET", "/guilds/{guild}/roles", { guild });
      }
      g.roles.clear();
      for (const r of now) g.roles.set(r.id, r);
    }
    const own = new Set(here().map((r) => r.id)), others = [...g.roles.values()].filter((r) => !own.has(r.id)).map((r) => r.name), taken = new Set<string>();
    // Two of one name, from two knowledge bases say: the second has a number, and keeps it.
    const free = (name: string) => {
      for (let n = 1; ; n++) {
        const x = n === 1 ? name : `${name.slice(0, 95)} ${n}`;
        if (!taken.has(x.toLowerCase())) return taken.add(x.toLowerCase()), x;
      }
    };
    for (const r of here()) if (!want.has(id(r)) || !has.has(id(r))) taken.add(r.name.toLowerCase());
    for (const k of [...[...known].filter((x) => has.has(x)), ...[...has].filter((x) => !known.has(x))]) {
      const a = want.get(k);
      if (!a) continue;
      // There is another look after this one, and it deletes first.
      if (this.closed.has(guild)) return this.hint(guild);
      const bad = this.bad.get(k), plain = bad?.says === a.says && bad.until > Date.now();
      const name = free(plain ? roleName("Somebody") : roleName(a.person, a.ai, others));
      await one(k, () => this.right(guild, k, g, a, name, plain, missing.has(k)));
    }
    if (here().some((r) => this.above(r).length)) return this.sentence(guild, "order");
    return [...of.values()].flat().length > MOST ? `Only ${MOST} agents have a colour in the @ list of ${g.name}. The others are called by typing their name.` : undefined;
  }
  /** It is there, once, and as it should be. `plain`: its real name was refused. */
  private async right(guild: string, k: string, g: RolesGuild, a: Wanted, name: string, plain: boolean, make: boolean): Promise<void> {
    let r = this.roles.find((x) => nameOf(x.guild, x) === k);
    // Whatever becomes of the name on Discord: Qixi's own texts have the one from Qixi.
    if (r && (r.says !== a.says || r.person !== a.person || r.ai !== a.ai)) r = this.keep(r, { says: a.says, person: a.person, ai: a.ai });
    if (!r?.id || !g.roles.has(r.id)) {
      // An answer that got lost: the look after that finds what was made.
      const found = r && !r.id ? [...g.roles.values()].find((x) => x.name === r!.first) : undefined;
      if (!found && !make) return;
      let is = found;
      if (!is) {
        const until = this.mayAgain("make", k);
        if (until) return this.pause(guild, k, until);
        // Somebody deleted it there. An agent that is open has one: whoever wants none takes Manage Roles away.
        if (r?.id) r = this.keep(r, { id: undefined, there: undefined, first: first() });
        if (!r) {
          r = { guild, kb: a.kb, key: a.key, says: a.says, person: a.person, ...(a.ai !== undefined ? { ai: a.ai } : {}), name, first: first() };
          this.save([...this.roles, r]);
        }
        try {
          is = await this.ask<DiscordRole>("POST", "/guilds/{guild}/roles", { guild }, { name: r.first, permissions: "0", colors: { primary_color: COLOUR }, hoist: false, mentionable: false });
          this.count("make", k);
        } catch (e) {
          if (e instanceof DiscordUnsure) this.count("make", k);
          throw e;
        }
      }
      r = this.keep(r!, { id: is.id });
      if (!g.roles.has(is.id)) g.roles.set(is.id, is);
    }
    const is = g.roles.get(r.id!)!, named = is.name === name || (r.name === name && is.name === r.there);
    if (!named || is.permissions !== "0" || is.mentionable !== true) {
      // Its colour, and whether it stands apart, are that server's own.
      if (!r.first && this.mayAgain("change", k)) return;
      let now: DiscordRole;
      try {
        now = await this.ask<DiscordRole>("PATCH", "/guilds/{guild}/roles/{role}", { guild, role: r.id! }, { name, permissions: "0", mentionable: true });
      } catch (e) {
        if (e instanceof DiscordError && e.code === 10011) g.roles.delete(r.id!); // a later look makes another
        if (!(e instanceof DiscordError) || e.status !== 400 || plain) throw e;
        this.log(guild, e);
        this.bad.set(k, { says: a.says, until: Date.now() + PAUSE_MS / this.o.faster });
        return this.look(guild);
      }
      if (!r.first) this.count("change", k);
      // What Discord told in the meantime is newer than this answer: somebody may have changed it by hand just now.
      if (g.roles.get(r.id!) === is) g.roles.set(r.id!, now);
      r = this.keep(r, { there: now.name === name ? undefined : now.name });
    }
    if (r.first || r.name !== name) this.keep(r, { name, first: undefined });
  }
  private async delete(r: Kept, g: RolesGuild): Promise<void> {
    let id = r.id;
    // Made, perhaps, when Qixi ended: by the name that only it has.
    if (!id) id = (await this.ask<DiscordRole[]>("GET", "/guilds/{guild}/roles", { guild: r.guild })).find((x) => x.name === r.first)?.id;
    if (id) {
      await this.ask("DELETE", "/guilds/{guild}/roles/{role}", { guild: r.guild, role: id }).catch((e: Error) => {
        if (!(e instanceof DiscordError && e.code === 10011)) throw e; // it is gone already
      });
      g.roles.delete(id);
    }
    this.save(this.roles.filter((x) => x !== r));
  }
  /** Not without end: somebody may open and close all day, and another bot may want a role otherwise. Undefined, or when it may again. */
  private mayAgain(what: keyof typeof OFTEN, k: string): number | undefined {
    const lately = (this.did[what].get(k) ?? []).filter((t) => Date.now() - t < HOUR);
    return lately.length < OFTEN[what] ? undefined : lately.at(-OFTEN[what])! + HOUR;
  }
  private count(what: keyof typeof OFTEN, k: string): void {
    const did = this.did[what], now = Date.now();
    did.set(k, [...(did.get(k) ?? []).filter((t) => now - t < HOUR), now]);
    if (did.size > 1000) for (const [x, at] of did) if (now - at.at(-1)! >= HOUR) did.delete(x);
  }
}
/** The first `most`, one from each list in turn: so no knowledge base takes the others' places. */
export function shared(lists: readonly (readonly string[])[], most: number): Set<string> {
  const out = new Set<string>();
  for (let i = 0; out.size < most && lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length && out.size < most) out.add(l[i]!);
  return out;
}
const first = (): string => `Qixi ${randomBytes(8).toString("hex")}`;

/** Where a text names one of these with an @, but not in what it shows as code, where Discord draws no mention. */
function named(text: string, put: readonly PutIn[]): { put: PutIn; at: number; end: number }[] {
  const dots = (s: string) => "\u00b7".repeat(s.length), bare = text.replace(/(`{3,})[\s\S]*?(?:\1|$)/g, dots).replace(/(`{1,2})(?!`)[^`]+\1/g, dots);
  const people = new Map<string, AgentOwner<string> & { ais: { id: string; name: string }[] }>(), of = new Map<string, PutIn>();
  for (const p of put) {
    const one = people.get(p.person) ?? { who: p.person, name: p.person, ais: [] };
    people.set(p.person, one);
    if (p.ai !== undefined) one.ais.push({ id: p.ai, name: p.ai });
    of.set(JSON.stringify([p.person, p.ai]), p);
  }
  return agentsNamed(bare, [...people.values()]).flatMap((n) => {
    const p = n.who === undefined ? undefined : of.get(JSON.stringify([n.who, n.ai?.id]));
    return p ? [{ put: p, at: n.at, end: n.end }] : [];
  });
}
/** The text for Discord, with the roles in it. */
export function withRoles(text: string, put: readonly PutIn[]): string {
  let out = text;
  for (const x of named(text, put).reverse()) out = `${out.slice(0, x.at)}<@&${x.put.role}>${out.slice(x.end)}`;
  return out;
}
