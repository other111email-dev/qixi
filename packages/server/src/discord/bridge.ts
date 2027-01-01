/**
 * Rooms of Qixi linked with channels and threads of Discord (Q0340): one bridge for a server, with the bot's token.
 *
 *  - Qixi to Discord: by a webhook the bot makes in the channel, under the writer's name here, and never with a mention that
 *    rings (`allowed_mentions` is empty). Discord to Qixi: by the gateway, and by reading the channel after a break.
 *  - What a webhook of ours wrote is never copied back, so nothing goes round in a circle.
 *  - Each side's place is kept after every message (links.ts), and each room knows which message is which. So a message that
 *    was missed comes later and none comes twice, also when Qixi ended in the middle of one.
 *  - A knowledge base that sleeps isn't woken: what was written in Discord is there when somebody opens it.
 *  - Nothing of it can stop the server: each thing that is begun and not waited for ends in `safely`.
 *  - A message from Discord is somebody's words and nothing more: no command here reads it but /qixi, which Discord itself says
 *    who typed, and with which rights.
 *
 * Discord's rules are named where they are used; pages of docs.discord.com/developers, read 2026-12-29.
 */
import { randomBytes } from "node:crypto";
import { type DiscordState, GENERAL_ROOM, KB_ID, kbOfPath, ROOM_LIMITS, roomFileSize } from "@zhinu/core";
import { Gateway, type GatewayState } from "./gateway.ts";
import { type Link, LinkBook, type Place } from "./links.ts";
import { attachment, DiscordError, DiscordRest } from "./rest.ts";
import type { DiscordSettings } from "./settings.ts";
import { AgentRoles, type DiscordRole, withRoles } from "./roles.ts";
import type { BridgeSide, DiscordFile, FromDiscord, RoomOut, RoomsSide } from "./side.ts";
import { type DiscordMessage, type DiscordUser, fromDiscord, isWritten, later, nameOf, shownName, split, toDiscord, type Names, ownWords, quoteOf, rolesCalled } from "./words.ts";

/** What the bot needs in a channel ("topics/permissions"): see it, read what was missed, and make the webhook that writes. */
export const NEEDS = { "View Channel": 1n << 10n, "Read Message History": 1n << 16n, "Manage Webhooks": 1n << 29n } as const;
/** For the whole server, and only for agents in the @ list (Q0460): a link works without it. */
export const MANAGE_ROLES = 1n << 28n;
export const PERMISSIONS = Object.values(NEEDS).reduce((a, b) => a | b, MANAGE_ROLES);
const MANAGE_CHANNELS = 1n << 4n, ADMINISTRATOR = 1n << 3n;
/** The address where somebody adds the app ("topics/oauth2"). */
export const inviteAddress = (app: string): string => `https://discord.com/oauth2/authorize?client_id=${app}&scope=bot%20applications.commands&permissions=${PERMISSIONS}`;

const CODE_MS = 15 * 60_000;
/** Without letters that look alike. 40 bits: nobody finds one in 15 minutes with `WRONG` tries. */
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** Wrong codes that one person at Discord, and all together, may type in 15 minutes. Chosen, as all below. */
const WRONG = 5, WRONG_ALL = 100;
/** Codes that wait at once for one knowledge base. */
const CODES = 20;
/** How often what didn't work is tried again, and pages of 100 that are read after a break. */
const AGAIN_MS = 30_000, PAGES = 10;
/** For a name that Discord refuses: the message goes all the same. */
const NAMELESS = "Somebody in Qixi";
/** Links to a cell that are answered in a minute, in one channel. */
const ANSWERS = 5;
/** Text, announcements, and the three kinds of threads ("resources/channel"). */
const KINDS = new Set([0, 5, 10, 11, 12]), THREADS = new Set([10, 11, 12]);

/** What may be typed in Discord ("interactions/application-commands"): by whom may manage the channel, in servers only. */
export const COMMANDS = [{
  name: "qixi", type: 1, description: "Link this channel with a room in Qixi", default_member_permissions: String(MANAGE_CHANNELS), contexts: [0], integration_types: [0],
  options: [
    { type: 1, name: "link", description: "Link this channel or thread with the room a code is for", options: [{ type: 3, name: "code", description: "From Qixi: the room's menu, Link with Discord", required: true, max_length: 40 }] },
    { type: 1, name: "status", description: "Which Qixi room this channel is linked with" },
    { type: 1, name: "unlink", description: "End the link: nothing more is copied" },
  ],
}, {
  // For everybody who writes there: whose account it is (Q0380). A command of its own, since a permission holds for a whole one.
  name: "qixi-me", type: 1, description: "Your own account in Qixi", contexts: [0], integration_types: [0],
  options: [
    { type: 1, name: "link", description: "Tell Qixi that this Discord account is yours", options: [{ type: 3, name: "code", description: "From Qixi: Your account, Linked accounts", required: true }] },
    { type: 1, name: "status", description: "Who you are in Qixi" },
    { type: 1, name: "unlink", description: "This Discord account isn't you in Qixi any more" },
  ],
}];

interface Interaction {
  id: string; token: string; type: number; guild_id?: string; app_permissions?: string;
  data?: { name?: string; options?: { name: string; options?: { name: string; value?: unknown }[] }[] };
  channel?: { id: string; name?: string; type?: number; parent_id?: string | null };
  member?: { nick?: string | null; permissions?: string; user?: DiscordUser };
}
interface Guild { name: string; channels: Map<string, string>; roles: Map<string, DiscordRole>; mine?: string[] | undefined }
interface Code { code: string; kb: string; room: string; title: string; by: string; maker: string; until: number }

/** Names in a sentence at Discord: nothing in them is drawn as anything else. */
const plain = (s: string) => s.replace(/([\\*_~`|>#[\]()<@:-])/g, "\\$1");
const newCode = () => [...randomBytes(8)].map((b) => LETTERS[b % 32]).join(""), shownCode = (code: string, now: number) => ({ code: `${code.slice(0, 4)}-${code.slice(4)}`, until: new Date(now + CODE_MS).toISOString() });
const quiet = { allowed_mentions: { parse: [] as string[] } };

export class DiscordBridge {
  private readonly o: { settings: DiscordSettings; dir: string; origin: string; several: boolean; log?: (line: string) => void; faster?: number };
  private readonly book: LinkBook;
  private readonly rest: DiscordRest;
  private readonly gateway: Gateway;
  private is: GatewayState = { is: "trying" };
  private name: string | undefined;
  private otherApp = false;
  private bot: string | undefined;
  private readonly sides = new Map<string, RoomsSide>();
  private readonly guilds = new Map<string, Guild>();
  private readonly roles: AgentRoles;
  private codes: Code[] = [];
  /** For a person's own account: worth nothing in another knowledge base than the one that asked. */
  private mine: { code: string; kb: string; maker: string; until: number }[] = [];
  /** `me`: at a person's own code, counted apart, since anybody may try that. */
  private wrong: { user: string; at: number; me?: true }[] = [];
  /** One thing after the other for each link. */
  private readonly turns = new Map<string, Promise<void>>();
  private readonly waits = new Set<string>();
  /** Links whose room has all that is in Discord: only then the next message may be put in by itself. */
  private readonly whole = new Set<string>();
  private readonly trouble = new Map<string, string>();
  private readonly answered = new Map<string, number[]>();
  private readonly look: NodeJS.Timeout;
  private closed = false;
  /** Ended, and not written down yet: nothing is copied any more, and it is tried again. */
  private readonly ending = new Map<string, { l: Link; there: string | undefined; here: string | undefined }>();
  /** Rooms and channels that are being linked just now. */
  private readonly linking = new Set<string>();

  constructor(o: DiscordBridge["o"]) {
    this.o = o;
    this.book = new LinkBook(o.dir);
    this.book.tidy();
    this.rest = new DiscordRest({ token: o.settings.token, ...(o.settings.base ? { base: `${o.settings.base}/api/v10` } : {}) });
    this.gateway = new Gateway({ rest: this.rest, token: o.settings.token, log: (l) => this.log(l), ...(o.faster ? { faster: o.faster } : {}), state: (s) => this.safely(() => this.now(s)), event: (t, d) => this.safely(() => this.event(t, d)) });
    this.roles = new AgentRoles({
      dir: o.dir, rest: this.rest, faster: o.faster ?? 1, on: () => !this.closed && this.is.is === "on" && !this.otherApp, bot: () => this.bot, links: () => this.book.links, guild: (id) => this.guilds.get(id), log: (l) => this.log(l),
      said: (guild) => { for (const kb of new Set(this.book.links.filter((l) => l.guild === guild).map((l) => l.kb))) this.safely(() => this.show(kb)); },
    });
    this.look = setInterval(() => this.safely(() => {
      for (const { l, there, here } of [...this.ending.values()]) this.ends(l, there, here);
      for (const l of this.book.links) if (this.sides.has(l.kb) && (!this.whole.has(l.id) || this.trouble.has(l.id))) this.catchUp(l);
      // Also for people who were taken off the list or have another name now, which nobody tells the bridge.
      for (const kb of this.sides.keys()) this.who(kb);
      this.roles.lookAll();
    }), AGAIN_MS / (o.faster ?? 1));
    this.look.unref();
  }
  start(): void {
    this.gateway.start();
  }
  close(): void {
    this.closed = true;
    clearInterval(this.look);
    this.gateway.close();
    this.rest.close();
  }
  private log(line: string): void {
    (this.o.log ?? console.log)(`Qixi, Discord: ${line}`);
  }

  /** For what nobody waits for: an error is in the log, and never the end of the server. */
  private safely(run: () => unknown): void {
    void (async () => run())().catch((e: Error) => !this.closed && this.log(e.message));
  }
  private ends(l: Link, there: string | undefined, here: string | undefined): void {
    this.safely(() => this.end(l, there, here));
  }

  // ---- The knowledge bases -------------------------------------------------------------------------------------------

  /** A knowledge base's rooms are there, until what this gives back is called. */
  attach(kb: string, side: RoomsSide): () => void {
    this.sides.set(kb, side);
    this.safely(() => this.show(kb));
    this.safely(() => this.sayEnds(kb));
    for (const l of this.book.links) if (l.kb === kb) this.catchUp(l);
    this.who(kb);
    return () => {
      if (this.sides.get(kb) !== side) return;
      this.sides.delete(kb);
      for (const l of this.book.links) if (l.kb === kb) this.whole.delete(l.id);
    };
  }
  /** Asks who may be called from Discord in each linked room (Q0460). */
  private who(kb: string): void {
    const side = this.sides.get(kb);
    if (side) for (const l of this.book.links) if (l.kb === kb) this.safely(async () => {
      const open = await side.open({ room: l.room }).catch(() => undefined); // asked again soon; what is wrong is said where messages wait for it
      if (!open) return;
      if (this.sides.get(kb) === side && this.book.has(l.id)) this.roles.heard(l, open);
    });
  }
  /** The knowledge base is gone for good, with its rooms. */
  forget(kb: string): void {
    for (const l of this.book.links.filter((x) => x.kb === kb)) this.ends(l, "The room was deleted in Qixi.", undefined);
    this.safely(() => this.book.forget(kb));
  }
  /** Whose rooms are linked: the front lets go of those whose knowledge base isn't there any more. */
  linkedKbs(): string[] {
    return [...new Set(this.book.links.map((l) => l.kb))];
  }

  private async show(kb: string): Promise<void> {
    const all = this.is.is === "refused" ? "Discord isn't connected. The server's owner finds why in Settings, Server" : undefined;
    const links = this.book.links.filter((l) => l.kb === kb).map((l) => {
      const trouble = all ?? this.trouble.get(l.id), hint = this.roles.hint(l.guild);
      return { room: l.room, server: l.server, channel: l.name, ...(trouble ? { trouble } : {}), ...(hint ? { hint } : {}) };
    });
    await this.sides.get(kb)?.show({ on: this.is.is !== "refused" && !this.otherApp, links }).catch((e: Error) => this.log(`${kb}: ${e.message}`));
  }
  private showAll(): void {
    for (const kb of this.sides.keys()) this.safely(() => this.show(kb));
  }
  private async sayEnds(kb: string): Promise<void> {
    for (const e of this.book.ended(kb)) {
      const side = this.sides.get(kb);
      if (!side) return;
      try {
        await side.note({ room: e.room, key: e.key, text: e.text });
        this.book.saidEnd(e.key);
      } catch (err) {
        return this.log(`${kb}: ${(err as Error).message}`);
      }
    }
  }

  /** What a knowledge base's process may ask: about its own rooms. */
  side(kb: string): BridgeSide {
    const own = (room: string) => this.book.links.find((l) => l.kb === kb && l.room === room);
    return {
      code: async ({ room, title, by, maker }) => {
        if (this.is.is !== "on" || this.otherApp) throw new Error("Discord isn't connected just now: try again in a few minutes");
        const l = own(room);
        if (l) throw new Error(`This room is linked with #${l.name} in ${l.server} already. End that link first`);
        const now = Date.now(), code = newCode();
        // Of each knowledge base its newest: one that asks for many takes nobody else's away.
        const waiting = this.codes.filter((c) => c.until > now && !(c.kb === kb && c.room === room)), mine = waiting.filter((c) => c.kb === kb).slice(-(CODES - 1));
        this.codes = [...waiting.filter((c) => c.kb !== kb || mine.includes(c)), { code, kb, room, title, by, maker, until: now + CODE_MS }];
        return shownCode(code, now);
      },
      me: async ({ maker }) => {
        if (this.is.is !== "on" || this.otherApp) throw new Error("Discord isn't connected just now: try again in a few minutes");
        const now = Date.now(), code = newCode(), waiting = this.mine.filter((c) => c.until > now && !(c.kb === kb && c.maker === maker));
        this.mine = [...waiting.filter((c) => c.kb !== kb), ...waiting.filter((c) => c.kb === kb).slice(-(CODES - 1)), { code, kb, maker, until: now + CODE_MS }];
        return shownCode(code, now);
      },
      unlink: async ({ room, by }) => {
        this.codes = this.codes.filter((c) => !(c.kb === kb && c.room === room));
        const l = own(room);
        if (l) await this.end(l, `${plain(by)} ended the link in Qixi.`, `${by} ended the link with Discord.`);
      },
      changed: async ({ room }) => {
        const l = own(room);
        if (l) this.push(l);
      },
      gone: async ({ room }) => {
        this.codes = this.codes.filter((c) => !(c.kb === kb && c.room === room));
        const l = own(room);
        if (l) await this.end(l, "The room was deleted in Qixi.", undefined);
      },
      agents: async () => this.who(kb),
      state: async () => this.state(),
    };
  }
  state(): DiscordState {
    const hints = [this.roles.trouble() ?? [], [...new Set(this.book.links.map((l) => l.guild))].flatMap((g) => this.roles.hint(g) ?? [])].flat();
    const more = { ...(hints.length ? { hints } : {}), ...(this.name ? { name: this.name } : {}), invite: inviteAddress(this.o.settings.app), links: this.book.links.length };
    if (this.otherApp) return { state: "wrong", why: "DISCORD_APP_ID is another app's than the token. Copy the Application ID of the app whose bot this is (Discord setup guide, step 5) and restart Qixi", ...more };
    switch (this.is.is) {
      case "on": return { state: "on", ...more };
      case "trying": return { state: "trying", why: `${this.is.why ?? "Discord can't be reached just now"}. Qixi tries again by itself`, ...more };
      case "refused": return {
        state: "wrong", ...more,
        why: this.is.why === "token" ? "Discord refused the token. Make a new one in the Developer Portal (Bot, Reset Token), put it into the file on the server and restart Qixi (Discord setup guide, step 4)"
          : this.is.why === "intent" ? "The Message Content Intent is off. Turn it on in the Developer Portal: your app, Bot, Privileged Gateway Intents. Qixi looks again every few minutes"
          : "Discord refused the connection. Qixi's log on the server has more",
      };
    }
  }

  // ---- What the gateway tells ------------------------------------------------------------------------------------------

  private now(s: GatewayState): void {
    const was = this.is;
    this.is = s;
    if (was.is !== s.is) {
      this.log(s.is === "on" ? "connected" : s.is === "refused" ? `refused (${s.why})` : "not connected, trying");
      this.showAll();
    }
  }
  private of(channel: unknown): Link | undefined {
    return this.book.links.find((l) => l.channel === channel);
  }
  private event(type: string, d: Record<string, unknown>): void {
    // Another app's bot: what it sees and doesn't see says nothing about our links.
    if (this.otherApp && type !== "READY") return;
    switch (type) {
      case "READY": {
        const user = d["user"] as DiscordUser | undefined, app = (d["application"] as { id?: string } | undefined)?.id;
        this.bot = user?.id;
        this.name = user?.username;
        this.otherApp = app !== undefined && app !== this.o.settings.app;
        if (this.otherApp) {
          this.log(this.state().why!);
          this.showAll();
          break;
        }
        // A new session: what happened before it isn't told. So each link is read again.
        this.whole.clear();
        const there = new Set(((d["guilds"] ?? []) as { id: string }[]).map((g) => g.id));
        for (const l of [...this.book.links]) if (!there.has(l.guild)) this.ends(l, undefined, this.removed(l));
        void this.rest.ask({ method: "PUT", route: "/applications/{app}/commands", path: { app: this.o.settings.app }, body: COMMANDS }).catch((e: Error) => !this.closed && this.log(`/qixi couldn't be made: ${e.message}`));
        for (const l of this.book.links) this.catchUp(l);
        break;
      }
      case "RESUMED":
        for (const l of this.book.links) this.push(l);
        break;
      case "GUILD_CREATE": {
        if (d["unavailable"] === true) break;
        const g = d as unknown as { id: string; name: string; channels?: { id: string; name: string }[]; threads?: { id: string; name: string }[]; roles?: DiscordRole[] };
        const names = (x: { id: string; name: string }[] = []) => x.map((c) => [c.id, c.name] as const);
        this.guilds.set(g.id, { name: g.name, channels: new Map([...names(g.channels), ...names(g.threads)]), roles: new Map((g.roles ?? []).map((r) => [r.id, r])) });
        for (const l of this.book.links) if (l.guild === g.id) this.called(l, { server: g.name, name: this.guilds.get(g.id)!.channels.get(l.channel) ?? l.name });
        if (g.roles) this.roles.changed(g.id);
        break;
      }
      case "GUILD_UPDATE": {
        const g = this.guilds.get(String(d["id"])), name = String(d["name"] ?? "");
        if (g) g.name = name;
        for (const l of this.book.links) if (l.guild === d["id"] && name) this.called(l, { server: name });
        break;
      }
      case "GUILD_DELETE":
        // `unavailable`: an outage there, no goodbye.
        if (d["unavailable"] === true) break;
        this.guilds.delete(String(d["id"]));
        for (const l of this.book.links.filter((x) => x.guild === d["id"])) this.ends(l, undefined, this.removed(l));
        break;
      case "GUILD_ROLE_CREATE": case "GUILD_ROLE_UPDATE": {
        const r = d["role"] as DiscordRole, guild = String(d["guild_id"]);
        this.guilds.get(guild)?.roles.set(r.id, r);
        this.roles.changed(guild);
        break;
      }
      case "GUILD_ROLE_DELETE": {
        const guild = String(d["guild_id"]);
        this.guilds.get(guild)?.roles.delete(String(d["role_id"]));
        this.roles.changed(guild);
        break;
      }
      case "GUILD_MEMBER_UPDATE": {
        // Told of the bot itself without another intent ("events/gateway").
        const guild = String(d["guild_id"]), g = this.guilds.get(guild);
        if (!g || (d["user"] as DiscordUser | undefined)?.id !== this.bot || !Array.isArray(d["roles"])) break;
        g.mine = d["roles"] as string[];
        this.roles.changed(guild);
        break;
      }
      case "CHANNEL_CREATE": case "CHANNEL_UPDATE": case "THREAD_CREATE": case "THREAD_UPDATE": {
        const id = String(d["id"]), name = String(d["name"] ?? ""), l = this.of(id);
        this.guilds.get(String(d["guild_id"]))?.channels.set(id, name);
        if (l && name) this.called(l, { name });
        // Rights may have come back with it.
        if (l && this.trouble.has(l.id)) this.catchUp(l);
        break;
      }
      case "CHANNEL_DELETE": case "THREAD_DELETE":
        this.guilds.get(String(d["guild_id"]))?.channels.delete(String(d["id"]));
        for (const l of this.book.links.filter((x) => x.channel === d["id"] || x.parent === d["id"])) this.ends(l, undefined, this.deleted(l));
        break;
      case "MESSAGE_CREATE": {
        const m = d as unknown as DiscordMessage, l = this.of(m.channel_id);
        this.seenCode(m);
        if (l) this.turn(l, async (side) => {
          // Also one that is told after a newer one: a room leaves out what it has.
          if (!this.whole.has(l.id)) return;
          if (this.theirs(l, m)) await this.put(l, side, [m]);
          // Ours, or Discord's own words: read up to here all the same.
          else this.upTo(l, m.id);
        });
        break;
      }
      case "MESSAGE_UPDATE": {
        const m = d as unknown as DiscordMessage, l = this.of(m.channel_id);
        this.seenCode(m);
        // Without it only a preview was added to it.
        if (!l || !m.author || !m.edited_timestamp || !this.theirs(l, m)) break;
        this.turn(l, async (side) => this.reword(l, side, m));
        break;
      }
      case "MESSAGE_DELETE": case "MESSAGE_DELETE_BULK": {
        const l = this.of(d["channel_id"]), ids = type === "MESSAGE_DELETE" ? [String(d["id"])] : ((d["ids"] ?? []) as string[]);
        if (l) this.turn(l, async (side) => side.remove({ room: l.room, ids }));
        break;
      }
      case "INTERACTION_CREATE":
        this.safely(() => this.asked(d as unknown as Interaction));
        break;
    }
  }
  /** A person's code, sent as a message instead of typed into the command: others can read it, so it is worth nothing any more. */
  private seenCode(m: DiscordMessage): void {
    if (this.mine.length && m.content) this.mine = this.mine.filter((c) => !m.content!.toUpperCase().replace(/[^A-Z0-9]/g, "").includes(c.code));
  }
  private called(l: Link, to: { server?: string; name?: string }): void {
    if (Object.entries(to).every(([k, v]) => l[k as "name"] === v)) return;
    this.safely(() => this.book.change(l.id, to));
    this.safely(() => this.show(l.kb));
  }
  private readonly removed = (l: Link) => `The link with #${l.name} in ${l.server} has ended: the Qixi app was removed from that Discord server.`;
  private readonly deleted = (l: Link) => `The link with #${l.name} in ${l.server} has ended: it was deleted in Discord.`;

  // ---- From Discord ------------------------------------------------------------------------------------------------------

  /** Somebody there wrote it, since the link began. Never what we wrote ourselves. */
  private theirs(l: Link, m: DiscordMessage): boolean {
    return isWritten(m) && m.webhook_id !== l.webhook.id && m.author?.id !== this.bot && m.application_id !== this.o.settings.app && later(m.id, l.since);
  }
  private text(l: Link, m: DiscordMessage): string {
    return fromDiscord(m, this.names(l));
  }
  private names(l: Link): Names {
    const g = this.guilds.get(l.guild);
    return { channel: (id) => g?.channels.get(id), role: (id) => g?.roles.get(id)?.name, agent: (id) => this.roles.of(l, id) };
  }
  private async message(l: Link, m: DiscordMessage): Promise<FromDiscord> {
    const files = this.filesOf(m), names = this.names(l), quote = quoteOf(m, names, l.since, l.webhook.id), calls = rolesCalled(m, names);
    let got = 0;
    for (const [i, a] of (m.attachments ?? []).entries()) {
      const b = a.size > ROOM_LIMITS.fileBytes || got >= ROOM_LIMITS.files ? undefined : await attachment(a.url, ROOM_LIMITS.fileBytes, this.o.settings.base);
      if (b) files[i]!.data = Buffer.from(b).toString("base64"), got++;
    }
    return {
      id: m.id, user: m.author.id, name: nameOf(m.author, m.member), at: m.timestamp, ...(m.edited_timestamp ? { edited: m.edited_timestamp } : {}),
      text: this.text(l, m), own: ownWords(m), ...(calls.length ? { calls } : {}), ...(quote ? { quote } : {}), ...(files.length ? { files } : {}),
    };
  }
  private readonly filesOf = (m: DiscordMessage): DiscordFile[] => (m.attachments ?? []).map((a) => ({ id: a.id, name: a.filename, size: a.size }));
  private reword(l: Link, side: RoomsSide, m: DiscordMessage): Promise<void> {
    return side.edit({ room: l.room, id: m.id, text: this.text(l, m), edited: m.edited_timestamp!, ...(m.attachments ? { files: this.filesOf(m) } : {}) });
  }
  /** In the order they were written; the place moves on after each. */
  private async put(l: Link, side: RoomsSide, all: DiscordMessage[]): Promise<void> {
    for (const m of all) {
      const later = await side.put({ room: l.room, messages: [await this.message(l, m)] });
      this.upTo(l, m.id);
      // Said only while somebody waits for it, and never in the way of the next message.
      if (later?.length && Date.now() - Date.parse(m.timestamp) < 60_000 && this.mayAnswer(l)) {
        const names = (is: string) => [...new Set(later.filter((x) => x.is === is).map((x) => plain(x.name)))], asked = names("asked"), off = names("later"), first = names("ok");
        const said = [asked.length ? `Asked ${asked.join(", ")} in Qixi whether their agent may answer.` : "", off.length ? `The agent of ${off.join(", ")} isn't listening now. It finds this when it next looks.` : "", first.length ? `${first.join(", ")}: no agent was called. Say OK in Qixi once first: write to that agent there, in a room.` : ""].filter(Boolean).join(" ");
        await this.hook(l, { username: "Qixi", content: said }).catch((e: Error) => this.log(e.message));
      }
    }
  }
  /** Never back. */
  private upTo(l: Link, id: string): void {
    if (later(id, this.book.place(l).in)) this.moved(l, { in: id });
  }
  private moved(l: Link, to: Partial<Place>): void {
    if (!this.book.has(l.id)) return;
    const p: Place = { ...this.book.place(l), ...to };
    if ("sending" in to && to.sending === undefined) delete p.sending;
    for (const id of [to.in, ...(to.sending?.done ?? [])]) if (id && later(id, p.last ?? l.since)) p.last = id;
    this.book.setPlace(l.id, p);
  }

  /** One thing after the other, with the knowledge base's rooms; what fails is tried again later, from where it stands. */
  private turn(l: Link, run: (side: RoomsSide) => Promise<void>, waiting?: Set<string>): void {
    const next = (this.turns.get(l.id) ?? Promise.resolve()).catch(() => undefined).then(async () => {
      // Its turn has come, also when nothing can be done: a knowledge base still asleep asks again when it is awake.
      waiting?.delete(l.id);
      const side = this.sides.get(l.kb);
      if (this.closed || this.otherApp || !side || !this.book.has(l.id) || this.ending.has(l.id)) return;
      try {
        await run(side);
      } catch (e) {
        if (!this.closed && this.book.has(l.id)) await this.failed(l, e as Error);
      }
    });
    this.turns.set(l.id, next);
    this.safely(async () => (await next.catch((e: Error) => this.log(e.message)), this.turns.get(l.id) === next && this.turns.delete(l.id)));
  }
  private async failed(l: Link, e: Error): Promise<void> {
    this.whole.delete(l.id);
    // Codes: "topics/opcodes-and-status-codes", JSON error codes.
    if (e instanceof DiscordError) {
      if (e.code === 10003) return this.end(l, undefined, this.deleted(l));
      if (e.code === 10015 || e.code === 50027) return this.end(l, undefined, `The link with #${l.name} in ${l.server} has ended: its webhook was deleted in Discord.`);
      const why = e.code === 160005 || e.code === 50083 ? "The thread is locked in Discord: somebody there has to open it again"
        : e.status === 403 ? `The Qixi app may not read #${l.name} any more. Somebody in ${l.server} gives it back View Channel, Read Message History and Manage Webhooks there` : undefined;
      if (why) this.log(`${l.kb}/${l.room}: ${e.message}`);
      return this.troubled(l, why ?? "Messages don't get to Discord just now. Qixi tries again by itself", why ? undefined : e);
    }
    this.troubled(l, "Discord can't be reached just now. Qixi tries again by itself", e);
  }
  private troubled(l: Link, why: string, e?: Error): void {
    if (e) this.log(`${l.kb}/${l.room}: ${e.message}`);
    if (this.trouble.get(l.id) === why) return;
    this.trouble.set(l.id, why);
    this.safely(() => this.show(l.kb));
  }
  private fine(l: Link): void {
    if (this.trouble.delete(l.id)) this.safely(() => this.show(l.kb));
  }

  /** Reads what is in the channel now: what was missed, what was changed and what is gone. Then sends what waits here. */
  private catchUp(l: Link): void {
    if (this.waits.has(l.id)) return;
    this.waits.add(l.id);
    this.turn(l, async (side) => {
      if (this.is.is !== "on") return;
      // A webhook that is gone is the end of the link ("resources/webhook", Get Webhook with Token), before anything is copied.
      await this.rest.ask({ method: "GET", route: "/webhooks/{webhook}/{token}", path: { webhook: l.webhook.id, token: l.webhook.token }, bot: false });
      const p = this.book.place(l), missed: DiscordMessage[] = [];
      let first: DiscordMessage[] | undefined, before: string | undefined, more = true;
      // "resources/message", Get Channel Messages: the newest first, 100 at most.
      for (let i = 0; more && i < PAGES; i++) {
        const page: DiscordMessage[] = await this.rest.ask({ method: "GET", route: "/channels/{channel}/messages", path: { channel: l.channel }, query: { limit: "100", before } });
        // Never with the link's own first message in it, unless somebody deleted that.
        if (!i && !page.length) await this.mayRead(l);
        first ??= page;
        missed.push(...page.filter((m) => later(m.id, p.in)));
        before = page.at(-1)?.id;
        more = page.length === 100 && later(before!, p.in) && later(before!, l.since);
      }
      if (more) await side.note({ room: l.room, key: `missed-${l.id}-${p.in}`, text: `Qixi was away for long: older messages from #${l.name} are only in Discord.` });
      await this.put(l, side, missed.filter((m) => this.theirs(l, m)).reverse());
      // Read up to the newest, ours and Discord's own words too: only what is after it was ever missed.
      if (first![0]) this.upTo(l, first![0].id);
      const there = new Map(first!.map((m) => [m.id, m])), from = first!.length === 100 ? first!.at(-1)!.id : l.since;
      // An empty page takes nothing away: it is also what Discord gives to who may not read.
      for (const k of first!.length ? await side.known({ room: l.room, from }) : []) {
        const m = there.get(k.id);
        if (!m) await side.remove({ room: l.room, ids: [k.id] });
        else if (m.edited_timestamp && Date.parse(m.edited_timestamp) !== Date.parse(k.edited ?? "")) await this.reword(l, side, m);
      }
      this.whole.add(l.id);
      this.fine(l);
      this.push(l);
    }, this.waits);
  }

  /**
   * After an empty page ("resources/message", Get Channel Messages: without READ_MESSAGE_HISTORY "no messages will be
   * returned"): is it empty, or may we not read it? Asked for by its id, the link's first message is refused then, or
   * there, which is a contradiction; only "unknown message" says that somebody emptied the channel.
   */
  private async mayRead(l: Link): Promise<void> {
    try {
      await this.rest.ask({ method: "GET", route: "/channels/{channel}/messages/{message}", path: { channel: l.channel, message: l.since } });
    } catch (e) {
      if (e instanceof DiscordError && e.code === 10008) return;
      throw e;
    }
    throw new DiscordError("GET the channel's messages", 403, 50013, "none are given");
  }

  // ---- To Discord ----------------------------------------------------------------------------------------------------------

  private readonly pushes = new Set<string>();
  private push(l: Link): void {
    if (this.pushes.has(l.id)) return;
    this.pushes.add(l.id);
    this.turn(l, async (side) => {
      for (;;) {
        const p = this.book.place(l), out = await side.out({ room: l.room, after: p.out, gone: p.gone });
        if (!out) return this.end(l, "The room was deleted in Qixi.", undefined);
        this.book.change(l.id, { title: out.title });
        // Taken back while it was on its way: what is there of it already goes too.
        if (p.sending && !out.messages.some((m) => m.id === p.sending!.id)) {
          const s = p.sending, there = [...s.done, ...(await this.ours(l, s.from)).filter((m) => !s.done.includes(m.id)).map((m) => m.id)];
          await side.sent({ room: l.room, id: s.id, to: there });
          this.moved(l, { out: s.at > p.out ? s.at : p.out, sending: undefined });
          continue;
        }
        for (const m of out.messages) await this.send(l, side, m);
        for (const g of out.gone) {
          for (const id of g.sent) await this.unsay(l, id);
          this.moved(l, { gone: g.at });
        }
        if (!out.messages.length && !out.gone.length) break;
      }
      if (this.whole.has(l.id)) this.fine(l);
    }, this.pushes);
  }
  /** What our webhook wrote there from an id on, the oldest first. */
  private async ours(l: Link, from: string): Promise<DiscordMessage[]> {
    const all: DiscordMessage[] = [];
    for (let i = 0, after = from; i < PAGES; i++) {
      const page: DiscordMessage[] = await this.rest.ask({ method: "GET", route: "/channels/{channel}/messages", path: { channel: l.channel }, query: { limit: "100", after } });
      if (!page.length && !all.length) await this.mayRead(l).catch((e: Error) => { if (!(e instanceof DiscordError && e.message.endsWith("none are given"))) throw e; });
      all.push(...page.reverse());
      if (page.length < 100) break;
      after = page.at(-1)!.id;
    }
    return all.filter((m) => m.webhook_id === l.webhook.id && !m.components?.length);
  }
  /** Writes in the channel ("resources/webhook", Execute Webhook); `wait` brings the message's id. */
  private hook(l: Link, body: Record<string, unknown>, files: { name: string; bytes: Uint8Array }[] = []): Promise<DiscordMessage> {
    return this.rest.ask({
      method: "POST", route: "/webhooks/{webhook}/{token}", path: { webhook: l.webhook.id, token: l.webhook.token }, query: { wait: "true", thread_id: l.parent ? l.channel : undefined },
      body: { ...body, ...quiet }, files, bot: false,
    });
  }
  private async unsay(l: Link, id: string): Promise<void> {
    await this.rest.ask({ method: "DELETE", route: "/webhooks/{webhook}/{token}/messages/{message}", path: { webhook: l.webhook.id, token: l.webhook.token, message: id }, query: { thread_id: l.parent ? l.channel : undefined }, bot: false })
      .catch((e: Error) => {
        if (!(e instanceof DiscordError && e.code === 10008)) throw e; // it is gone already
      });
  }

  private async send(l: Link, side: RoomsSide, m: RoomOut): Promise<void> {
    const p = this.book.place(l), again = p.sending?.id === m.id ? p.sending : undefined;
    const files: { name: string; bytes: Uint8Array }[] = [], left: string[] = [];
    for (const f of m.files ?? []) {
      const b = await this.bytes(l, side, f.id);
      if (b) files.push({ name: f.name, bytes: b });
      else left.push(`(${plain(f.name)}, ${roomFileSize(f.size)}, is only in Qixi)`);
    }
    let username = shownName(m.by, m.program), text = (more: string[]) => split([withRoles(toDiscord(m.text), s.roles ?? []), ...more].filter(Boolean).join("\n"));
    // What a try before this one left there: it may have got through though no answer came.
    const there = again ? (await this.ours(l, again.from)).filter((x) => !again.done.includes(x.id)) : [];
    const s = again ? { ...again, done: [...again.done] } : { id: m.id, at: m.at, from: this.lastOf(l), done: [] as string[], roles: this.roles.inText(l, m.text) };
    let parts = text(left);
    if (!parts.length) parts = [""];
    this.moved(l, { sending: s });
    for (let i = s.done.length; i < parts.length; i++) {
      const last = i === parts.length - 1, content = parts[i]!;
      const got = there.findIndex((x) => (x.content ?? "").trim() === content.trim() && x.author.username === username && (!last || (x.attachments?.length ?? 0) === files.length));
      let id = got >= 0 ? there.splice(got, 1)[0]!.id : undefined;
      try {
        id ??= (await this.hook(l, { content, username }, last ? files : [])).id;
      } catch (e) {
        if (!(e instanceof DiscordError) || ![400, 413].includes(e.status)) throw e;
        // Its rules for names are longer than what it writes about them.
        if (e.fields.includes("username") && username !== NAMELESS) {
          username = NAMELESS;
          i--;
          continue;
        }
        // Too large there after all: the words go, the files stay here.
        if (last && files.length) {
          left.push(...files.splice(0).map((f) => `(${plain(f.name)}, ${roomFileSize(f.bytes.length)}, is only in Qixi)`));
          parts = [...parts.slice(0, i), ...split([content, ...left].filter(Boolean).join("\n"))];
          i--;
          continue;
        }
        // Its words aren't wanted there (a server's own rules, say). Tried again it would hold up all the others.
        this.log(`${l.kb}/${l.room}: ${e.message}`);
        await side.note({ room: l.room, key: `refused-${m.id}`, text: `Discord didn't take a message of ${m.by}${m.program === undefined ? "" : "'s agent"}, so it is only here${e.message.includes(": ") ? `. It said: ${e.message.slice(e.message.indexOf(": ") + 2)}` : ""}` });
        break;
      }
      s.done.push(id!);
      this.moved(l, { sending: s });
    }
    if (s.done.length) await side.sent({ room: l.room, id: m.id, to: s.done });
    this.moved(l, { out: m.at, sending: undefined });
    if (Date.now() - Date.parse(m.at) < 60_000) await this.aboutCells(l, side, m.text);
  }
  /** Discord's own numbers, never this computer's clock, which may be wrong. */
  private lastOf(l: Link): string {
    return this.book.place(l).last ?? l.since;
  }
  private async bytes(l: Link, side: RoomsSide, file: string): Promise<Uint8Array | undefined> {
    const parts: Buffer[] = [];
    for (let from = 0; from <= ROOM_LIMITS.fileBytes; ) {
      const r = await side.file({ room: l.room, file, from });
      if (!r) return undefined;
      const b = Buffer.from(r.data, "base64");
      parts.push(b);
      from += b.length;
      if (!r.more || !b.length) break;
    }
    return new Uint8Array(Buffer.concat(parts));
  }

  /**
   * A link that somebody in Qixi wrote, to a cell in this very knowledge base, gets its title and a button; one written in
   * Discord gets no answer, or strangers could ask for titles by guessing. A link to anywhere else gets no answer at all: a
   * "no" would tell that there is something. The address is made anew from its parts, never taken from the message.
   */
  private async aboutCells(l: Link, side: RoomsSide, text: string): Promise<void> {
    const seen = new Set<string>();
    for (const [found] of text.matchAll(/https?:\/\/[^\s<>()"'`\]]+/g)) {
      let u: URL;
      try {
        u = new URL(found);
      } catch {
        continue;
      }
      if (u.origin !== this.o.origin) continue;
      const kb = kbOfPath(u.pathname), path = kb?.rest ?? u.pathname;
      if ((kb?.id ?? "shared") !== l.kb) continue;
      const item = /^\/niulang\/item\/([^/]+)\/?$/.exec(path)?.[1];
      let id: string | null;
      try {
        id = item ? decodeURIComponent(item) : path === "/" || path === "" ? u.searchParams.get("design") : null;
      } catch {
        continue;
      }
      if (!id || id.length > 200 || seen.has(id)) continue;
      seen.add(id);
      if (!this.mayAnswer(l)) return;
      const cell = await side.cell({ id });
      if (!cell) continue;
      const at = `${this.o.origin}${this.o.several && KB_ID.test(l.kb) ? `/k/${l.kb}` : ""}${item ? `/niulang/item/${encodeURIComponent(id)}` : `/?design=${encodeURIComponent(id)}`}`;
      // A row with a button that is a link ("components": 1, 2, style 5); an app's own webhook may always send one.
      if (at.length <= 512) await this.hook(l, { username: "Qixi", content: `**${plain(cell.title)}**`, components: [{ type: 1, components: [{ type: 2, style: 5, label: "Open in Qixi", url: at }] }] }).catch((e: Error) => this.log(`${l.kb}/${l.room}: ${e.message}`));
    }
  }

  /** Qixi itself says only so much in a channel. */
  private mayAnswer(l: Link): boolean {
    const lately = (this.answered.get(l.id) ?? []).filter((t) => Date.now() - t < 60_000);
    if (lately.length >= ANSWERS) return false;
    this.answered.set(l.id, [...lately, Date.now()]);
    return true;
  }

  // ---- /qixi ------------------------------------------------------------------------------------------------------------------

  /** Answered within 3 s, or Discord shows an error ("interactions/receiving-and-responding"): so first "wait", then the answer, seen only by who asked (64). */
  private async asked(i: Interaction): Promise<void> {
    if (i.type !== 2 || (i.data?.name !== "qixi" && i.data?.name !== "qixi-me")) return;
    await this.rest.ask({ method: "POST", route: "/interactions/{interaction}/{token}/callback", path: { interaction: i.id, token: i.token }, body: { type: 5, data: { flags: 64 } }, bot: false });
    let say: string;
    try {
      say = await (i.data.name === "qixi" ? this.answer(i) : this.me(i));
    } catch (e) {
      this.log(`/qixi: ${(e as Error).message}`);
      say = "That didn't work just now. Try again in a minute.";
    }
    await this.rest.ask({ method: "PATCH", route: "/webhooks/{app}/{interaction}/messages/@original", path: { app: this.o.settings.app, interaction: i.token }, body: { content: say.slice(0, 2000), ...quiet }, bot: false });
  }
  private async answer(i: Interaction): Promise<string> {
    const sub = i.data!.options?.[0], here = i.channel, who = i.member?.user, l = here && this.of(here.id);
    if (!i.guild_id || !here || !who) return "This works in a server's channel or thread only.";
    if (sub?.name === "status") return l ? `This channel is linked with the Qixi room “${plain(l.title)}” since ${l.at.slice(0, 10)}. What is written here is copied there, and the other way round.${this.trouble.has(l.id) ? ` Not now: ${this.trouble.get(l.id)}.` : ""}${this.roles.hint(l.guild) ? ` ${plain(this.roles.hint(l.guild)!)}` : ""}` : "This channel isn't linked with a Qixi room.";
    // Discord shows the command only to these, but a server can say otherwise; the rights in this very channel come with the call.
    const may = BigInt(/^\d+$/.test(i.member?.permissions ?? "") ? i.member!.permissions! : 0);
    if (!(may & (MANAGE_CHANNELS | ADMINISTRATOR))) return "That needs the permission Manage Channels here.";
    if (sub?.name === "unlink") {
      if (!l) return "This channel isn't linked with a Qixi room.";
      const by = nameOf(who, i.member);
      await this.end(l, `${plain(by)} ended the link.`, `${by} ended the link with #${l.name} in Discord.`);
      return "Done: nothing more is copied. What was copied before stays where it is, here and in Qixi.";
    }
    if (sub?.name === "link") return this.link(i, String(sub.options?.find((x) => x.name === "code")?.value ?? ""));
    return "Qixi doesn't know that.";
  }
  private tooMany(user: string, me = false): boolean {
    this.wrong = this.wrong.filter((w) => Date.now() - w.at < CODE_MS);
    const those = this.wrong.filter((w) => !!w.me === me);
    return those.length >= WRONG_ALL || those.filter((w) => w.user === user).length >= WRONG;
  }
  /** Whose account it is (Q0380). Only a knowledge base's own rooms keep it, so none can say who somebody is in another. */
  private async me(i: Interaction): Promise<string> {
    const sub = i.data!.options?.[0], who = i.member?.user;
    if (!i.guild_id || !who) return "This works in a Discord server only.";
    if (sub?.name === "link") {
      if (this.tooMany(who.id, true)) return "Too many wrong codes. Try again in 15 minutes.";
      const typed = String(sub.options?.find((x) => x.name === "code")?.value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, ""), code = this.mine.find((c) => c.code === typed);
      if (!code || code.until <= Date.now()) {
        this.wrong.push({ user: who.id, at: Date.now(), me: true });
        return "That code doesn't work: it is used, older than 15 minutes, mistyped, or somebody could read it in a channel. Make a new one in Qixi: Your account, Linked accounts.";
      }
      const side = this.sides.get(code.kb);
      if (!side) return "Nobody has that knowledge base open in Qixi just now. Open it there, then type the same again.";
      this.mine = this.mine.filter((c) => c !== code);
      const shown = nameOf(who, i.member), is = await side.me({ maker: code.maker, user: who.id, name: shown === who.username ? shown : `${shown.slice(0, 40)} (${who.username})` });
      return is ? `Almost done: now say in Qixi that this is you (Your account, Linked accounts). Then write “@my agent” and what you want, in a channel that is linked with it.` : "That code doesn't work any more: who made it isn't in that Qixi now.";
    }
    if (sub?.name !== "status" && sub?.name !== "unlink") return "Qixi doesn't know that.";
    // Only the knowledge base of this channel is asked: no other one has to learn of this account.
    const l = i.channel && this.of(i.channel.id), side = l && this.sides.get(l.kb), end = sub.name === "unlink";
    if (!l) return "Type this in a channel that is linked with Qixi. In Qixi it is in Your account, Your agents.";
    if (!side) return "Nobody has that knowledge base open in Qixi just now. Open it there, then type the same again.";
    const is = await side.whoIs({ user: who.id, ...(end ? { end } : {}) });
    if (!is) return "Here Qixi doesn't know this account as anybody's.";
    return end ? `Done: this account isn't ${plain(is.name)} in Qixi any more.` : `Here you are ${plain(is.name)} in Qixi.`;
  }
  private async link(i: Interaction, typed: string): Promise<string> {
    const here = i.channel!, who = i.member!.user!, now = Date.now();
    const l = this.of(here.id);
    if (l) return `This channel is linked with the Qixi room “${plain(l.title)}” already. End that first: /qixi unlink`;
    if (this.tooMany(who.id)) return "Too many wrong codes. Try again in 15 minutes.";
    const code = this.codes.find((c) => c.code === typed.toUpperCase().replace(/[^A-Z0-9]/g, ""));
    if (!code || code.until <= now) {
      this.wrong.push({ user: who.id, at: now });
      return "That code doesn't work: it is used, older than 15 minutes, or mistyped. Make a new one in Qixi: the room's menu, Link with Discord.";
    }
    if (here.type !== undefined && !KINDS.has(here.type)) return "Only a text channel or a thread can be linked.";
    const has = BigInt(/^\d+$/.test(i.app_permissions ?? "") ? i.app_permissions! : 0), missing = has & ADMINISTRATOR ? [] : Object.entries(NEEDS).filter(([, bit]) => !(has & bit)).map(([n]) => n);
    if (missing.length) return `The Qixi app lacks ${missing.join(", ")} in this channel. Give it that here, then type the same again.`;
    const side = this.sides.get(code.kb);
    if (!side) return "Nobody has that room open in Qixi just now. Open it there, then type the same again.";
    // One at a time for a channel, and for a room: two codes typed at once make one link.
    const taken = [here.id, `${code.kb} ${code.room}`];
    if (taken.some((x) => this.linking.has(x)) || this.book.links.some((x) => x.kb === code.kb && x.room === code.room)) return "This channel, or that room, is being linked just now, or is already. Try again in a minute.";
    for (const x of taken) this.linking.add(x);
    try {
      return await this.linkNow(i, code, side);
    } finally {
      for (const x of taken) this.linking.delete(x);
    }
  }
  private async linkNow(i: Interaction, code: Code, side: RoomsSide): Promise<string> {
    const here = i.channel!, who = i.member!.user!;
    if (!(await side.may({ room: code.room, maker: code.maker }))) {
      this.codes = this.codes.filter((c) => c !== code);
      return "That code doesn't work any more: who made it may not link that room now.";
    }
    // From here on it is used: typed twice at once it links once.
    this.codes = this.codes.filter((c) => c !== code);
    let made: { id: string; token?: string } | undefined, link: Link | undefined;
    try {
      const thread = here.type !== undefined && THREADS.has(here.type), full = here.name && (!thread || here.parent_id) ? here : await this.rest.ask<NonNullable<Interaction["channel"]>>({ method: "GET", route: "/channels/{channel}", path: { channel: here.id } });
      if (thread && !full.parent_id) throw new Error("the thread has no channel");
      made = await this.rest.ask<{ id: string; token?: string }>({ method: "POST", route: "/channels/{channel}/webhooks", path: { channel: thread ? full.parent_id! : here.id }, body: { name: "Qixi" } });
      if (!made.token) throw new Error("the webhook has no token");
      const there = nameOf(who, i.member), server = this.guilds.get(i.guild_id!)?.name ?? "a Discord server";
      link = {
        id: `l${BigInt(made.id).toString(36)}`, kb: code.kb, room: code.room, title: code.title, guild: i.guild_id!, server, channel: here.id, name: full.name ?? "channel", ...(thread ? { parent: full.parent_id! } : {}),
        webhook: { id: made.id, token: made.token }, by: code.by, there, at: new Date().toISOString(), since: "0",
      };
      // Said there before anything is copied; from that message on.
      const all = code.room === GENERAL_ROOM ? "everybody on that Qixi server" : "everybody in that knowledge base";
      const said = await this.hook(link, { username: "Qixi", content: `**This ${thread ? "thread" : "channel"} is now linked with the room “${plain(code.title)}” on ${new URL(this.o.origin).host}.**\nFrom here on, what is written here is copied there with your name and files, for ${all} to read, AI agents of theirs included. What they write there appears here. If you change or delete a message, that goes along.\n${plain(there)} linked it, with a code of ${plain(code.by)}. To end it: /qixi unlink` });
      link.since = said.id;
      const start = await side.linked({ room: code.room, by: `${there} (Discord), with a code of ${code.by}` });
      if (!start) throw new Error("no such room");
      link.title = start.title;
      this.book.add(link, { in: said.id, out: start.at, gone: start.at });
    } catch (e) {
      // Said there already, and not so.
      if (link && link.since !== "0") await this.hook(link, { username: "Qixi", content: "The link couldn't be made after all: nothing is copied." }).catch(() => undefined);
      if (made) await this.rest.ask({ method: "DELETE", route: "/webhooks/{webhook}", path: { webhook: made.id } }).catch(() => undefined);
      this.log(`a link: ${(e as Error).message}`);
      if (e instanceof DiscordError && e.code === 30007) return "This channel has 15 webhooks, the most Discord allows. Delete one you don't need (Edit Channel, Integrations), then make a new code in Qixi.";
      return "The link couldn't be made. Make a new code in Qixi and try again; if it goes on, the server's owner finds why in Qixi's log.";
    }
    await this.show(link.kb);
    await side.note({ room: link.room, key: `linked-${link.id}`, text: `This room is linked with #${link.name} in ${link.server} on Discord: everybody who reads that channel reads what is written here from now on. ${link.there} linked it there, with a code of ${link.by}.` }).catch(() => undefined);
    this.catchUp(link);
    this.who(link.kb);
    return `Linked with the Qixi room “${plain(link.title)}”.`;
  }

  /** The link is over. `there` is said in the channel, if we still may; `here` in the room, now or when it is next opened. */
  private async end(l: Link, there: string | undefined, here: string | undefined): Promise<void> {
    if (!this.book.has(l.id)) return void this.ending.delete(l.id);
    try {
      this.book.end(l.id, here === undefined ? undefined : { kb: l.kb, room: l.room, key: `ended-${l.id}`, text: `${here} What is written here isn't copied to Discord any more; what was copied stays there.` });
    } catch (e) {
      // A full disk, say. It is over all the same; the mark stays until that is written down.
      this.ending.set(l.id, { l, there, here });
      this.troubled(l, "The link has ended: nothing is copied. Qixi couldn't write that down yet and tries again", e as Error);
      // Should Qixi end before it is written: without its webhook the link ends when it is next looked at.
      return this.unhook(l, undefined);
    }
    this.ending.delete(l.id);
    this.whole.delete(l.id);
    this.trouble.delete(l.id);
    this.answered.delete(l.id);
    this.log(`${l.kb}/${l.room}: the link has ended`);
    await this.show(l.kb);
    await this.sayEnds(l.kb);
    await this.unhook(l, there);
    this.roles.gone(l);
  }
  private async unhook(l: Link, there: string | undefined): Promise<void> {
    try {
      if (there !== undefined) await this.hook(l, { username: "Qixi", content: `**This ${l.parent ? "thread" : "channel"} isn't linked with Qixi any more.** ${there} Nothing more is copied. What was copied before stays, here and there.` });
      await this.rest.ask({ method: "DELETE", route: "/webhooks/{webhook}/{token}", path: { webhook: l.webhook.id, token: l.webhook.token }, bot: false });
    } catch (e) {
      // Gone with the channel or the app, mostly.
      if (!this.closed && !(e instanceof DiscordError && [403, 404].includes(e.status))) this.log(`its webhook couldn't be deleted: ${(e as Error).message}`);
    }
  }
}
