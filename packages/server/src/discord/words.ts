/**
 * Words on their way between a Qixi room and Discord (Q0340).
 *
 * Discord's text and its limits, from docs.discord.com/developers, read 2026-12-29: "reference" (message formatting, ids),
 * "resources/message" (2000 characters), "resources/webhook" and "resources/user" (names).
 */
import { ANSWERS_QIXI } from "./side.ts";

/** The most characters of one message there. */
export const MOST_TEXT = 2000;
/** Names there: 80 characters for a webhook's message. */
const MOST_NAME = 80;

/** An id's time, and the least id of a time: ids there grow with time (reference, "Snowflakes"). */
const EPOCH = 1420070400000n;
export const timeOf = (id: string): number => Number((BigInt(id) >> 22n) + EPOCH);
export const idAt = (ms: number): string => String((BigInt(Math.max(Math.floor(ms), Number(EPOCH))) - EPOCH) << 22n);
export const later = (a: string, b: string): boolean => BigInt(a) > BigInt(b);

/**
 * A writer's name as a webhook may have it: not "everyone", "here", nor with "discord" or "clyde" in it, nor @ # : or ```.
 * A letter that is replaced by a look-alike keeps the name readable, where leaving it out would make another one.
 */
export function shownName(name: string, program?: string): string {
  const safe = (s: string) => s.replace(/[@#:]/g, " ").replace(/`/g, "'").replace(/discord/gi, (w) => `${w[0]}\u0131${w.slice(2)}`).replace(/clyde/gi, (w) => `${w.slice(0, 3)}\u0501${w[4]}`).replace(/\s+/g, " ").trim();
  const who = safe(name) || "Somebody";
  if (program !== undefined) {
    const more = `'s agent (AI, ${safe(program).slice(0, 25) || "a program"})`;
    return `${cut(who, MOST_NAME - more.length)}${more}`;
  }
  const s = cut(who, MOST_NAME);
  // Two names Discord doesn't take, and Qixi's own, under which the bridge itself speaks.
  return /^(everyone|here|qixi)$/i.test(s) ? `${s} (a person)` : s;
}
const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/[\ud800-\udbff]$/, "")}…`);

/** Words by which a role looks as if it gave rights there, or were Discord's own. */
const RANKS = /(?:^|[^\p{L}])(?:admin(?:istrator)?|mod(?:erator)?|staff|owner|official|support|system|server|everyone|here)s?(?![\p{L}])/iu;
/** As names are compared: without marks, spaces and signs. */
const bareName = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/**
 * The name of an agent's role (Q0460): "Ben's agent", or with the name of one of Ben's other AIs. Always "somebody's something", and the somebody, a name that people choose
 * themselves, is written as in a webhook's name; one that is like a rank or like a role of that server's own (`others`) is said to be a person.
 */
export function roleName(person: string, ai = "agent", others: readonly string[] = []): string {
  // eslint-disable-next-line no-control-regex
  const seen = (s: string) => s.normalize("NFKC").replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2800\p{Default_Ignorable_Code_Point}]/gu, " ");
  const who = shownName(seen(person)), what = cut(shownName(seen(ai)), 30);
  const looks = !who.endsWith(" (a person)") && (RANKS.test(who.normalize("NFKD").replace(/\p{M}/gu, "")) || others.some((o) => bareName(o) === bareName(who)));
  return `${cut(who, 50)}${looks ? " (a person)" : ""}'s ${what}`;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
/** Qixi's Markdown as Discord draws it: it has no tables and three sizes of titles; the rest is the same or stays readable. */
export function toDiscord(text: string): string {
  const out: string[] = [];
  let fence: string | undefined;
  const all = text.split("\n");
  for (let i = 0; i < all.length; i++) {
    const l = all[i]!, f = FENCE.exec(l);
    if (fence !== undefined) {
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && !f[2]!.trim()) (fence = undefined), out.push("```");
      else out.push(l.replaceAll("```", "'''"));
      continue;
    }
    if (f) {
      fence = f[1]!;
      out.push(`\`\`\`${/^[\w+#-]{1,20}$/.test(f[2]!.trim()) ? f[2]!.trim() : ""}`);
      continue;
    }
    // A table: as it was typed, in letters of one width.
    if (l.includes("|") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(all[i + 1] ?? "")) {
      out.push("```");
      for (; i < all.length && all[i]!.includes("|"); i++) out.push(all[i]!.replaceAll("```", "'''"));
      out.push("```");
      i--;
      continue;
    }
    out.push(l.replace(/^ {0,3}#{4,6}\s+(.*)$/, "**$1**").replace(/!\[([^\]]*)\]\(([^)]*)\)/g, (_m, alt: string) => (alt ? `(picture: ${alt})` : "(picture)")));
  }
  if (fence !== undefined) out.push("```");
  return out.join("\n");
}

/** Pieces of at most `most` characters, cut between lines, else between words; a code block goes on as one in the next piece. */
export function split(text: string, most = MOST_TEXT): string[] {
  const out: string[] = [];
  let now = "", fence: string | undefined;
  const close = () => (fence === undefined ? "" : "\n```"), room = () => most - 4;
  const flush = () => {
    if (now.trim()) out.push(now + close());
    now = fence ?? "";
  };
  for (const whole of text.split("\n")) {
    let l = whole;
    const isFence = l.startsWith("```");
    for (;;) {
      const add = now === "" ? l : `\n${l}`;
      // The line that ends a block always fits: its place is kept free.
      if (now.length + add.length <= room() || (isFence && fence !== undefined && l === "```")) {
        now += add;
        break;
      }
      // A new piece, unless this one has nothing yet but the block's beginning.
      if (now !== "" && now !== fence) {
        flush();
        continue;
      }
      const free = room() - now.length - 1, space = l.lastIndexOf(" ", free);
      let at = space > free / 2 ? space : free;
      if (/[\ud800-\udbff]/.test(l[at - 1] ?? "")) at--;
      now += (now === "" ? "" : "\n") + l.slice(0, at);
      l = l.slice(at).replace(/^ /, "");
      flush();
    }
    if (isFence) fence = fence === undefined ? whole.slice(0, 40) : undefined;
  }
  if (now.trim() && now !== fence) out.push(now + close());
  return out;
}

// ---- From Discord ---------------------------------------------------------------------------------------------------

export interface DiscordUser { id: string; username: string; global_name?: string | null; bot?: boolean }
export interface DiscordMessage {
  id: string;
  channel_id: string;
  type?: number;
  author: DiscordUser;
  member?: { nick?: string | null };
  content?: string;
  timestamp: string;
  edited_timestamp?: string | null;
  /** Ids of the roles it mentions. */
  mention_roles?: string[];
  mentions?: (DiscordUser & { member?: { nick?: string | null } })[];
  attachments?: { id: string; filename: string; size: number; url: string }[];
  sticker_items?: { name: string }[];
  embeds?: unknown[];
  poll?: unknown;
  components?: unknown[];
  webhook_id?: string;
  application_id?: string;
  message_reference?: { type?: number; message_id?: string };
  referenced_message?: DiscordMessage | null;
  message_snapshots?: unknown[];
}
/** What a person wrote: a message (0) or a reply (19). All else is Discord's own words about joining, pins, boosts and commands. */
export const isWritten = (m: DiscordMessage): boolean => m.type === undefined || m.type === 0 || m.type === 19;

/** The name shown there: the server's nickname, else the display name, else the user's name. */
export const nameOf = (u: DiscordUser, member?: { nick?: string | null }): string => member?.nick || u.global_name || u.username;

export interface Names { channel?(id: string): string | undefined; role?(id: string): string | undefined; /** An agent of this Qixi whose role it is (Q0460). */ agent?(id: string): { key: string; says: string } | undefined }
/** A name that somebody chose, in the middle of another's words: always in quotation marks, so it can't go on as a sentence of theirs. */
const inside = (name: string): string => `\u201c${name.replace(/[\s\u201c\u201d"]+/gu, " ").trim().slice(0, 40)}\u201d`;
/** `<@1>` and its like become what the person there sees. */
function plain(text: string, m: DiscordMessage, names: Names): string {
  const people = new Map((m.mentions ?? []).map((u) => [u.id, nameOf(u, u.member)]));
  return text
    .replace(/<@!?(\d+)>/g, (_x, id: string) => `@${people.has(id) ? inside(people.get(id)!) : "somebody"}`)
    .replace(/<@&(\d+)>/g, (_x, id: string) => names.agent?.(id) ? `@${names.agent(id)!.says}` : `@${names.role?.(id) === undefined ? "a role" : inside(names.role(id)!)}`)
    .replace(/<#(\d+)>/g, (_x, id: string) => `#${names.channel?.(id) === undefined ? "a channel" : inside(names.channel(id)!)}`)
    .replace(/<\/([^:>]+):\d+>/g, "/$1")
    .replace(/<a?:(\w+):\d+>/g, ":$1:")
    .replace(/<t:(-?\d{1,13})(?::\w)?>/g, (x, s: string) => {
      const d = new Date(Number(s) * 1000);
      return Number.isNaN(d.getTime()) ? x : `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
    });
}

/** What they wrote, without what they quote or show as code. */
const typed = (m: DiscordMessage): string => (m.content ?? "")
  .replace(/^[ \t]*>>> [\s\S]*/m, "").replace(/(`{3,})[\s\S]*?(?:\1|$)/g, " \u00b7 ").replace(/(`{1,2})(?!`)[^`]+\1/g, " \u00b7 ").replace(/^[ \t]*>.*$/gm, "");
/** Agents whose role they mentioned in those words (Q0460): written there, and a mention for Discord too. Not one in a forwarded message, which has none of its own. */
export function rolesCalled(m: DiscordMessage, names: Names): string[] {
  if (m.message_reference?.type === 1 || m.message_snapshots?.length) return [];
  const keys = [...typed(m).matchAll(/<@&(\d+)>/g)].flatMap(([, id]) => (m.mention_roles?.includes(id!) ? (names.agent?.(id!)?.key ?? []) : []));
  return [...new Set(keys)];
}

/**
 * The writer's own words and nothing else: without the names of people, roles and channels, which others chose, and without what
 * they quote or show as code, by hand too. Only here is looked for whom it calls (Q0380). The same forms as `plain`, no wider.
 */
export const ownWords = (m: DiscordMessage): string => typed(m)
  .replace(/<(?:@[!&]?|#)\d+>|<\/[^:>]+:\d+>|<a?:\w+:\d+>|<t:-?\d{1,13}(?::\w)?>/g, " \u00b7 ");

/** The message that this one answers, in one line, apart from its own words: they are somebody else's.
 * `since`: the link's beginning; what is older is never quoted. Nor is what our `webhook` wrote:
 * it is in the room itself, perhaps as a call that somebody's agent may not have yet, and a quote would hand it over. */
export function quoteOf(m: DiscordMessage, names: Names, since: string, webhook: string): string | undefined {
  const ref = m.message_reference, to = m.referenced_message;
  if (!ref || ref.type === 1) return undefined;
  if (to?.webhook_id === webhook) return ANSWERS_QIXI;
  if (!to || !later(to.id, since)) return "(an answer to an earlier message in Discord)";
  const line = plain(to.content ?? "", to, names).replace(/\s+/g, " ").trim();
  return `${cut(nameOf(to.author, to.member), 80)}: ${cut(line, 120) || "(no words)"}`;
}

/** What a room gets of a message. */
export function fromDiscord(m: DiscordMessage, names: Names): string {
  const out: string[] = [], ref = m.message_reference;
  if (ref?.type === 1 || m.message_snapshots?.length) out.push("(a forwarded message: it is only in Discord)");
  if (m.content) out.push(plain(m.content, m, names));
  for (const s of m.sticker_items ?? []) out.push(`(sticker: ${s.name})`);
  if (m.poll) out.push("(a poll: it is only in Discord)");
  if (!out.length && !m.attachments?.length) out.push("(something that only Discord shows)");
  return out.join("\n").trim();
}
