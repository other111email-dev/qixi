/**
 * Discord as the tests need it (Q0340): one small server on this computer that speaks the documented part of its gateway and
 * HTTP API (docs.discord.com/developers, read 2026-12-29), refuses what Discord refuses, and can be told to break. Nothing
 * outside the tests imports it. What it can't show is how the real one differs from its documents.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { INTENTS } from "./gateway.ts";
import type { DiscordRole } from "./roles.ts";
import type { DiscordMessage, DiscordUser } from "./words.ts";

export const STAND_IN_TOKEN = "made-up-token.for-the.stand-in-discord";
export const STAND_IN_APP = "100000000000000001";
const BOT: DiscordUser = { id: "100000000000000002", username: "Qixi Test", bot: true };
/** What the bot has in a channel. */
const MANAGE_ROLES = 1n << 28n;
const GIVEN = String((1n << 10n) | (1n << 16n) | (1n << 29n));

interface Channel { id: string; name: string; type: number; parent_id?: string; guild: string }
/** `position`: from the lowest up; a bot changes only what is below its own. */
export type StandInRole = DiscordRole & { position: number; colour?: number; hoist?: boolean };
interface Guild { id: string; name: string; roles: StandInRole[] }
export type Kept = DiscordMessage & { files?: { name: string; bytes: Buffer }[]; buttons?: { label: string; url: string }[] };
interface Hook { id: string; token: string; channel: string; name: string }

export interface StandInDiscord {
  /** For QIXI_DISCORD_STAND_IN. */
  base: string;
  /** What was asked, without the values of ids and tokens in the route. */
  asked: { method: string; path: string; bot: boolean; at: number; body?: unknown }[];
  guild(name: string): Guild;
  channel(g: Guild, name: string, o?: { type?: number; parent?: Channel }): Channel;
  user(name: string, o?: Partial<DiscordUser>): DiscordUser;
  messages(c: Channel): Kept[];
  write(c: Channel, by: DiscordUser, content: string, o?: Partial<DiscordMessage> & { nick?: string; files?: { name: string; bytes: Uint8Array; size?: number }[] }): Kept;
  /** Written a moment before the newest, and told only now. */
  late(c: Channel, by: DiscordUser, content: string): void;
  edit(m: Kept, content: string, files?: number[]): void;
  delete(...m: Kept[]): void;
  /** Somebody types /qixi …; gives what Discord then shows them. */
  type(c: Channel, by: DiscordUser, sub: "link" | "status" | "unlink", o?: { me?: boolean; code?: string; permissions?: bigint; app?: string }): Promise<string>;
  /** The roles there but @everyone's and the bot's own. */
  roles(g: Guild): StandInRole[];
  /** Somebody there makes, changes or deletes a role. */
  role(g: Guild, name: string, o?: Partial<StandInRole>): StandInRole;
  changeRole(g: Guild, r: { id: string }, to: Partial<StandInRole>): void;
  deleteRole(g: Guild, r: { id: string }): void;
  /** Whether the bot has Manage Roles in this server. */
  mayRoles(g: Guild, may: boolean): void;
  /** Doesn't tell that a role was made: as when that comes late. */
  lateRoles: boolean;
  /** The app is added again. */
  addBot(g: Guild): void;
  removeBot(g: Guild): void;
  deleteChannel(c: Channel): void;
  deleteHook(c: Channel): void;
  hooks(): Hook[];
  /** Cuts the line; `forget`: the session can't go on either. While `away`, no line and no answer. */
  drop(o?: { forget?: boolean }): void;
  away: boolean;
  /** The next `n` answers to requests whose path has `part` are these. `after`: it is done all the same, and the answer is lost. */
  instead(part: string, n: number, how: { status: number; body?: object; headers?: Record<string, string> } | "lost"): void;
  /** Whether the bot has Read Message History: without it a list of messages is empty, with 200, as Discord writes. */
  history: boolean;
  /** What the portal has: false closes with 4014. */
  intent: boolean;
  token: string;
  /** Heartbeats and sessions seen. */
  seen: { beats: number; identifies: number; resumes: number };
  mute: boolean;
  /** Every mention that would have rung somebody. */
  rang: string[];
  close(): Promise<void>;
}

let last = 0n;
/** Discord's clock, whatever a test does to this computer's. */
const clock = Date.now;
const newId = (): string => {
  const n = (BigInt(clock()) - 1420070400000n) << 22n;
  last = n > last ? n : last + 4096n;
  return String(last);
};

export async function standInDiscord(port = 0): Promise<StandInDiscord> {
  const guilds: Guild[] = [], channels: Channel[] = [], hooks: Hook[] = [], all = new Map<string, Kept[]>();
  const instead: { part: string; n: number; how: Parameters<StandInDiscord["instead"]>[2] }[] = [];
  const waiting = new Map<string, (text: string) => void>(), acked = new Set<string>();
  const lines = new Map<WebSocket, string>();
  let sessions = new Map<string, { events: { s: number; t: string; d: unknown }[] }>(), base = "";

  const tell = (t: string, d: unknown) => {
    for (const [id, s] of sessions) {
      const e = { s: s.events.length + 1, t, d };
      s.events.push(e);
      for (const [ws, of] of lines) if (of === id) ws.send(JSON.stringify({ op: 0, ...e }));
    }
  };
  const guildOf = (g: Guild) => ({ id: g.id, name: g.name, roles: g.roles, channels: channels.filter((c) => c.guild === g.id && c.type < 10), threads: channels.filter((c) => c.guild === g.id && c.type >= 10) });
  const ownRole = (g: Guild) => g.roles.find((r) => r.tags?.bot_id === BOT.id)!;
  /** Which roles a text mentions: only ones that are there, may be mentioned, and aren't written with a \\ before. */
  const mentioned = (c: Channel, text: string) => [...text.matchAll(/(?<!\\)<@&(\d+)>/g)].flatMap(([, id]) => (guilds.find((g) => g.id === c.guild)?.roles.some((r) => r.id === id && r.mentionable) ? [id!] : []));
  const add = (c: Channel, m: Kept) => {
    m.mention_roles ??= mentioned(c, m.content ?? "");
    all.get(c.id)!.push(m);
    const { files: _f, buttons: _b, ...said } = m;
    tell("MESSAGE_CREATE", { ...said, guild_id: c.guild });
    return m;
  };

  const http = createServer((req, res) => void answer(req, res).catch((e: Error) => res.writeHead(500).end(String(e))));
  async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (me.away) return void req.socket.destroy();
    const u = new URL(req.url!, base), path = u.pathname, parts: Buffer[] = [];
    for await (const c of req) parts.push(c as Buffer);
    const raw = Buffer.concat(parts);
    if (path.startsWith("/cdn/")) {
      const [, , m, i] = path.split("/"), f = [...all.values()].flat().find((x) => x.id === m)?.files?.[Number(i)];
      return void (f ? res.writeHead(200).end(f.bytes) : res.writeHead(404).end());
    }
    const type = req.headers["content-type"] ?? "";
    let body: Record<string, unknown> = {}, files: { name: string; bytes: Buffer }[] = [];
    if (type.startsWith("multipart/")) {
      const f = await new Response(raw, { headers: { "content-type": type } }).formData();
      body = JSON.parse(String(f.get("payload_json"))) as Record<string, unknown>;
      for (const [k, v] of f) if (/^files\[\d+\]$/.test(k) && typeof v !== "string") files.push({ name: v.name, bytes: Buffer.from(await v.arrayBuffer()) });
    } else if (raw.length) body = JSON.parse(String(raw)) as Record<string, unknown>;
    const bot = req.headers.authorization === `Bot ${me.token}`, p = path.replace(/^\/api\/v10/, "");
    me.asked.push({ method: req.method!, path: p, bot, at: Date.now(), ...(raw.length ? { body } : {}) });
    const say = (status: number, is?: unknown, headers: Record<string, string> = {}) => void res.writeHead(status, { "content-type": "application/json", ...headers }).end(is === undefined ? undefined : JSON.stringify(is));
    const no = (status: number, code: number, message: string) => say(status, { code, message });
    const other = instead.find((x) => x.n > 0 && `${req.method} ${p}`.includes(x.part));
    if (other) other.n--;
    if (other && other.how !== "lost") return say(other.how.status, other.how.body ?? {}, other.how.headers);
    // Its answer is done and nobody hears it.
    const end = (status: number, is?: unknown) => (other ? void req.socket.destroy() : say(status, is));
    if (!/^DiscordBot \(https?:\/\/\S+, \S+\)/.test(req.headers["user-agent"] ?? "")) return no(403, 0, "no valid user agent");
    if (req.headers.authorization && !bot) return no(401, 0, "401: Unauthorized");
    const seg = p.split("/").slice(1), needBot = () => (bot ? false : (no(401, 0, "401: Unauthorized"), true));

    if (p === "/gateway/bot") return needBot() ? undefined : say(200, { url: base.replace("http", "ws"), shards: 1, session_start_limit: { total: 1000, remaining: 900, reset_after: 1000, max_concurrency: 1 } });
    if (seg[0] === "applications" && seg[2] === "commands" && req.method === "PUT") return needBot() ? undefined : seg[1] === STAND_IN_APP ? say(200, body) : no(403, 20012, "You are not authorized to perform this action on this application");
    if (seg[0] === "interactions") {
      acked.add(seg[2]!);
      return end(204);
    }
    if (seg[0] === "webhooks" && seg[1] === STAND_IN_APP && seg[4] === "@original") {
      if (!acked.has(seg[2]!)) return no(404, 10015, "Unknown Webhook");
      waiting.get(seg[2]!)?.(String(body["content"]));
      return end(200, {});
    }
    if (seg[0] === "channels") {
      const c = channels.find((x) => x.id === seg[1]);
      if (needBot()) return;
      if (!c) return no(404, 10003, "Unknown Channel");
      if (!guilds.some((g) => g.id === c.guild)) return no(403, 50001, "Missing Access");
      if (seg.length === 2) return say(200, c);
      if (seg[2] === "webhooks" && req.method === "POST") {
        if (c.type >= 10) return no(400, 50024, "Cannot execute action on this channel type");
        if (hooks.filter((h) => h.channel === c.id).length >= 15) return no(400, 30007, "Maximum number of webhooks reached (15)");
        const h = { id: newId(), token: `made-up-hook-${hooks.length}-${Math.random().toString(36).slice(2)}`, channel: c.id, name: String(body["name"]) };
        hooks.push(h);
        return end(200, { ...h, channel_id: c.id, application_id: STAND_IN_APP, type: 1 });
      }
      if (seg[2] === "messages" && seg[3] && req.method === "GET") {
        if (!me.history) return no(403, 50013, "Missing Permissions");
        const m = all.get(c.id)!.find((x) => x.id === seg[3]);
        if (!m) return no(404, 10008, "Unknown Message");
        const { files: _f, buttons: _b, ...said } = m;
        return end(200, said);
      }
      if (seg[2] === "messages" && req.method === "GET") {
        if (!me.history) return end(200, []);
        const q = u.searchParams, after = q.get("after"), before = q.get("before"), n = Number(q.get("limit") ?? 50);
        let l = [...all.get(c.id)!].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
        if (before) l = l.filter((m) => BigInt(m.id) < BigInt(before)).slice(-n);
        else if (after) l = l.filter((m) => BigInt(m.id) > BigInt(after)).slice(0, n);
        else l = l.slice(-n);
        return end(200, l.reverse().map(({ files: _f, buttons: _b, ...m }) => m));
      }
    }
    if (seg[0] === "guilds") {
      if (needBot()) return;
      const g = guilds.find((x) => x.id === seg[1]);
      if (!g) return no(404, 10004, "Unknown Guild");
      const mine = ownRole(g);
      if (seg[2] === "members" && req.method === "GET") return seg[3] === BOT.id ? end(200, { user: BOT, roles: [mine.id] }) : no(404, 10007, "Unknown Member");
      if (seg[2] !== "roles") return no(404, 0, "404");
      if (req.method === "GET") return end(200, g.roles);
      if (!(BigInt(mine.permissions!) & MANAGE_ROLES)) return no(403, 50013, "Missing Permissions");
      const give = (r: StandInRole) => {
        const { name, permissions, mentionable, hoist, colors } = body as { name?: string; permissions?: string; mentionable?: boolean; hoist?: boolean; colors?: { primary_color: number } };
        return Object.assign(r, name === undefined ? {} : { name }, permissions === undefined ? {} : { permissions }, mentionable === undefined ? {} : { mentionable }, hoist === undefined ? {} : { hoist }, colors ? { colour: colors.primary_color } : {});
      };
      if (typeof body["name"] === "string" && (!body["name"].trim() || body["name"].length > 100)) return no(400, 50035, "Invalid Form Body");
      if (req.method === "POST") {
        if (g.roles.length >= 250) return no(400, 30005, "Maximum number of guild roles reached (250)");
        // Without `permissions` a new role has those of @everyone, as documented.
        const r = give({ id: newId(), name: "new role", permissions: g.roles[0]!.permissions!, mentionable: false, hoist: false, position: 1 });
        g.roles.push(r);
        if (!me.lateRoles) tell("GUILD_ROLE_CREATE", { guild_id: g.id, role: { ...r } });
        return end(200, { ...r });
      }
      const r = g.roles.find((x) => x.id === seg[3]);
      if (!r) return no(404, 10011, "Unknown Role");
      if (r.position >= mine.position || r === g.roles[0]) return no(403, 50013, "Missing Permissions");
      if (req.method === "PATCH") {
        give(r);
        tell("GUILD_ROLE_UPDATE", { guild_id: g.id, role: { ...r } });
        return end(200, { ...r });
      }
      if (req.method === "DELETE") return me.deleteRole(g, r), end(204);
    }
    if (seg[0] === "webhooks") {
      const h = hooks.find((x) => x.id === seg[1]);
      if (!h) return no(404, 10015, "Unknown Webhook");
      if (seg.length === 2 && req.method === "DELETE") return needBot() ? undefined : (hooks.splice(hooks.indexOf(h), 1), end(204));
      if (seg[2] !== h.token) return no(401, 50027, "Invalid Webhook Token");
      if (seg.length === 3 && req.method === "GET") return end(200, { ...h, channel_id: h.channel, type: 1 });
      if (seg.length === 3 && req.method === "DELETE") return hooks.splice(hooks.indexOf(h), 1), end(204);
      const c = channels.find((x) => x.id === (u.searchParams.get("thread_id") ?? h.channel));
      if (!c || (c.id !== h.channel && c.parent_id !== h.channel)) return no(400, 10003, "Unknown Channel");
      if (seg[3] === "messages" && req.method === "DELETE") {
        const m = all.get(c.id)!.find((x) => x.id === seg[4] && x.webhook_id === h.id);
        if (!m) return no(404, 10008, "Unknown Message");
        me.delete(m as Kept);
        return end(204);
      }
      if (seg.length === 3 && req.method === "POST") {
        const content = String(body["content"] ?? ""), name = String(body["username"] ?? h.name), rows = (body["components"] ?? []) as { components: { style: number; label: string; url: string }[] }[];
        if (content.length > 2000) return no(400, 50035, "Invalid Form Body: Must be 2000 or fewer in length.");
        if (!content.trim() && !files.length && !rows.length) return no(400, 50006, "Cannot send an empty message");
        if (!name.trim() || name.length > 80 || /discord|clyde|```/i.test(name) || /^(everyone|here)$/i.test(name)) return no(400, 50035, "Invalid Form Body: Username cannot be that");
        const may = (body["allowed_mentions"] as { parse?: string[] } | undefined)?.parse;
        if (!may || may.length) me.rang.push(...(content.match(/@everyone|@here|<@&?\d+>/g) ?? []));
        const id = newId();
        const m = add(c, {
          id, channel_id: c.id, type: 0, author: { id: h.id, username: name.trim(), bot: true }, content: content.trim(), timestamp: new Date().toISOString().replace("Z", "+00:00"), edited_timestamp: null, webhook_id: h.id, application_id: STAND_IN_APP,
          attachments: files.map((f, i) => ({ id: newId(), filename: f.name, size: f.bytes.length, url: `${base}/cdn/${id}/${i}` })), files,
          ...(rows.length ? { components: rows, buttons: rows.flatMap((r) => r.components.map((b) => ({ label: b.label, url: b.url }))) } : {}),
        });
        const { files: _f, buttons: _b, ...said } = m;
        return u.searchParams.get("wait") === "true" ? end(200, said) : end(204);
      }
    }
    return no(404, 0, `404: ${req.method} ${p}`);
  }

  const wss = new WebSocketServer({ server: http });
  wss.on("connection", (ws, req) => {
    if (me.away || !req.url?.includes("v=10")) return ws.terminate();
    ws.on("error", () => undefined);
    ws.on("close", () => lines.delete(ws));
    ws.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 300 } }));
    ws.on("message", (raw) => {
      const m = JSON.parse(String(raw)) as { op: number; d: Record<string, unknown> };
      if (m.op === 1) {
        me.seen.beats++;
        if (!me.mute) ws.send(JSON.stringify({ op: 11 }));
      } else if (m.op === 2) {
        me.seen.identifies++;
        if (m.d["token"] !== me.token) return ws.close(4004, "Authentication failed.");
        if (m.d["intents"] !== INTENTS || !me.intent) return ws.close(4014, "Disallowed intent(s).");
        const id = newId(), s = { events: [] as { s: number; t: string; d: unknown }[] };
        sessions = new Map([[id, s]]);
        lines.set(ws, id);
        tell("READY", { v: 10, user: BOT, guilds: guilds.map((g) => ({ id: g.id, unavailable: true })), session_id: id, resume_gateway_url: base.replace("http", "ws"), application: { id: STAND_IN_APP, flags: 0 } });
        for (const g of guilds) tell("GUILD_CREATE", guildOf(g));
      } else if (m.op === 6) {
        me.seen.resumes++;
        const s = sessions.get(String(m.d["session_id"]));
        if (!s || m.d["token"] !== me.token) return void ws.send(JSON.stringify({ op: 9, d: false }));
        for (const e of s.events.filter((x) => x.s > Number(m.d["seq"]))) ws.send(JSON.stringify({ op: 0, ...e }));
        lines.set(ws, String(m.d["session_id"]));
        tell("RESUMED", {});
      }
    });
  });

  const me: StandInDiscord = {
    base: "", asked: [], away: false, lateRoles: false, history: true, intent: true, token: STAND_IN_TOKEN, seen: { beats: 0, identifies: 0, resumes: 0 }, mute: false, rang: [],
    guild(name) {
      const id = newId(), g: Guild = { id, name, roles: [{ id, name: "@everyone", permissions: "1024", mentionable: false, position: 0 }, { id: newId(), name: BOT.username, permissions: String(BigInt(GIVEN) | MANAGE_ROLES), mentionable: false, position: 100, tags: { bot_id: BOT.id } }] };
      guilds.push(g);
      tell("GUILD_CREATE", guildOf(g));
      return g;
    },
    channel(g, name, o = {}) {
      const c: Channel = { id: newId(), name, type: o.type ?? (o.parent ? 11 : 0), guild: g.id, ...(o.parent ? { parent_id: o.parent.id } : {}) };
      channels.push(c);
      all.set(c.id, []);
      tell(c.type >= 10 ? "THREAD_CREATE" : "CHANNEL_CREATE", { ...c, guild_id: g.id });
      return c;
    },
    user: (name, o = {}) => ({ id: newId(), username: name.toLowerCase().replace(/\W/g, ""), global_name: name, ...o }),
    messages: (c) => all.get(c.id)!,
    write(c, by, content, o = {}) {
      const { nick, files = [], ...more } = o, id = newId();
      return add(c, {
        id, channel_id: c.id, type: 0, author: by, content, timestamp: new Date().toISOString().replace("Z", "+00:00"), edited_timestamp: null, member: { nick: nick ?? null },
        attachments: files.map((f, i) => ({ id: newId(), filename: f.name, size: f.size ?? f.bytes.length, url: `${base}/cdn/${id}/${i}` })), files: files.map((f) => ({ name: f.name, bytes: Buffer.from(f.bytes) })), ...more,
      });
    },
    late(c, by, content) {
      const l = all.get(c.id)!, id = String(BigInt(l.at(-1)!.id) - 1n), m: Kept = { id, channel_id: c.id, type: 0, author: by, content, timestamp: new Date().toISOString(), edited_timestamp: null, attachments: [] };
      l.splice(-1, 0, m);
      tell("MESSAGE_CREATE", { ...m, guild_id: c.guild });
    },
    edit(m, content, files) {
      m.content = content;
      m.mention_roles = mentioned(channels.find((c) => c.id === m.channel_id)!, content);
      if (files) m.attachments = m.attachments!.filter((_a, i) => files.includes(i));
      m.edited_timestamp = new Date().toISOString().replace("Z", "+00:00");
      const { files: _f, buttons: _b, ...said } = m;
      tell("MESSAGE_UPDATE", said);
    },
    delete(...gone) {
      const id = gone[0]!.channel_id, l = all.get(id)!;
      for (const m of gone) l.splice(l.indexOf(m), 1);
      if (gone.length > 1) tell("MESSAGE_DELETE_BULK", { ids: gone.map((m) => m.id), channel_id: id });
      else tell("MESSAGE_DELETE", { id: gone[0]!.id, channel_id: id });
    },
    type(c, by, sub, o = {}) {
      const token = `made-up-interaction-${newId()}`;
      return new Promise((ok, no) => {
        const late = setTimeout(() => no(new Error("The application did not respond")), 10_000);
        waiting.set(token, (text) => (clearTimeout(late), ok(text)));
        setTimeout(() => !acked.has(token) && (clearTimeout(late), no(new Error("The application did not respond"))), 3000);
        const { guild, ...channel } = c;
        tell("INTERACTION_CREATE", {
          id: newId(), token, type: 2, application_id: STAND_IN_APP, guild_id: guild, channel, app_permissions: o.app ?? GIVEN, member: { nick: null, user: by, permissions: String(o.permissions ?? (1n << 4n)) },
          data: { name: o.me ? "qixi-me" : "qixi", type: 1, options: [{ type: 1, name: sub, options: o.code === undefined ? [] : [{ type: 3, name: "code", value: o.code }] }] },
        });
      });
    },
    roles: (g) => g.roles.filter((r) => r.position > 0 && !r.tags),
    role(g, name, o = {}) {
      const r: StandInRole = { id: newId(), name, permissions: "0", mentionable: true, position: 1, ...o };
      g.roles.push(r);
      tell("GUILD_ROLE_CREATE", { guild_id: g.id, role: { ...r } });
      return r;
    },
    changeRole(g, r, to) {
      const x = Object.assign(g.roles.find((y) => y.id === r.id)!, to);
      tell("GUILD_ROLE_UPDATE", { guild_id: g.id, role: { ...x } });
    },
    deleteRole(g, r) {
      g.roles.splice(g.roles.findIndex((x) => x.id === r.id), 1);
      tell("GUILD_ROLE_DELETE", { guild_id: g.id, role_id: r.id });
    },
    mayRoles(g, may) {
      const r = ownRole(g);
      me.changeRole(g, r, { permissions: String(may ? BigInt(r.permissions!) | MANAGE_ROLES : BigInt(r.permissions!) & ~MANAGE_ROLES) });
    },
    addBot(g) {
      guilds.push(g);
      tell("GUILD_CREATE", guildOf(g));
    },
    removeBot(g) {
      guilds.splice(guilds.indexOf(g), 1);
      const its = channels.filter((c) => c.guild === g.id).map((c) => c.id);
      for (const h of hooks.filter((x) => its.includes(x.channel))) hooks.splice(hooks.indexOf(h), 1);
      tell("GUILD_DELETE", { id: g.id });
    },
    deleteChannel(c) {
      channels.splice(channels.indexOf(c), 1);
      for (const h of hooks.filter((x) => x.channel === c.id)) hooks.splice(hooks.indexOf(h), 1);
      tell(c.type >= 10 ? "THREAD_DELETE" : "CHANNEL_DELETE", { id: c.id, guild_id: c.guild, type: c.type, ...(c.parent_id ? { parent_id: c.parent_id } : {}) });
    },
    deleteHook(c) {
      for (const h of hooks.filter((x) => x.channel === c.id)) hooks.splice(hooks.indexOf(h), 1);
    },
    hooks: () => hooks,
    drop(o = {}) {
      if (o.forget) sessions = new Map();
      for (const ws of [...lines.keys()]) ws.terminate();
      lines.clear();
    },
    instead: (part, n, how) => void instead.push({ part, n, how }),
    async close() {
      for (const ws of wss.clients) ws.terminate();
      http.closeAllConnections();
      await new Promise<void>((ok) => http.close(() => ok()));
    },
  };
  await new Promise<void>((ok) => http.listen(port, "127.0.0.1", () => ok()));
  me.base = base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  return me;
}
