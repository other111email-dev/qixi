/**
 * A folder of chats (Zhinü D0315, batch 14 item 7): several chats per design, Niulang item or knowledge base, each
 * a JSONL file of exchanges (as D0057's transcript), listed in an index with its title, times, model and who.
 *
 *   chat/
 *     index.json          { schemaVersion: 4, chats: [{ id, title, created, last, model, by, exchanges, file, cells? }] }
 *     chats/<id>.jsonl    one chat's exchanges, oldest first
 *     transcript.jsonl    a chat from before D0315 (schemaVersion 1): the index lists it as the first chat, in place
 *     trash/<id>.jsonl    a deleted chat (index entry kept with `trashed`), so a delete can be undone by hand
 *     <attachments>       images saved with the exchanges (D0074), shared by the folder's chats
 *
 * Version 1 was the folder with only `transcript.jsonl` (D0057). The migration (`readIndex`) turns it into the first
 * chat without moving the file, and only in memory: index.json is written the first time something changes (a new
 * exchange, a rename, a delete), so opening an old design never rewrites it. Hard rule 4 (D0013).
 *
 * Version 3 (D0468): one folder for the whole knowledge base (`chat/`, D0460); an entry names the cell it is about
 * (`item`: the cell's folder name; none: the knowledge base's own) and marks a chat from before D0315 (`legacy`).
 * A cell's list is a filter on that: the functions below take `cell` (undefined: every chat in the folder, as for a
 * folder of one design's chats before kbSchemaVersion 5; null: only the knowledge base's own; a name: that cell's).
 *
 * Version 4 (Qixi Q0019): a chat belongs to the knowledge base, not to a cell. `item` is gone; an entry lists the
 * cells it touched (`cells`, from its lines: each exchange says where the person was, D0447), and a cell's filter
 * is "the chats that touched it". Older indexes are read as v4 in memory (their cells read from the lines); a
 * knowledge base's is rewritten once by @zhinu/kb-host's migrateChatIndexV4 when the server opens it.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { ChatExchange, ChatSummary, SavedAttachment } from "@zhinu/core";
import { didOf } from "./chat-turns.ts";
import { isOf, type Named } from "./access/store.ts";
import { addCell, CHAT_DIR, CHAT_INDEX_VERSION, cellOfLine, entryToV4, KB_BACKUPS_DIR, KB_CONFIG_PATH, touches, type ChatCellRef } from "@zhinu/kb";

export { CHAT_INDEX_VERSION };
/** Whose chats: a person of the list, or only a name (no sign-in, the command line). */
export type Whose = Named | string;
export const theirs = (c: { by: string; person?: string | undefined }, who: Whose): boolean => isOf(c, typeof who === "string" ? { name: who } : who);
/** The id the migrated chat gets (its file stays `transcript.jsonl`). */
export const LEGACY_CHAT_ID = "transcript";

export interface ChatMeta extends ChatSummary {
  /** Its exchanges, relative to the chat folder. */
  file: string;
  /** Deleted to the folder's trash/ (D0315): left out of lists. */
  trashed?: { at: string; by: string };
  /** v3 only (D0468): the cell the chat was filed under, its folder name. Read, then folded into `cells` (Q0019). */
  item?: string;
  /** The cells the chat touched (v4, Qixi Q0019), oldest first: from its lines, and v3's `item`. */
  cells?: ChatCellRef[];
  /** Which person of the name `by` (AccessStore's id), where people sign in (Q0079). None: from before ids, or without sign-in. */
  person?: string;
  /** A chat from before D0315 (a design's one transcript), moved here by the chat layout migration: listed for everyone. */
  legacy?: boolean;
}

/**
 * Which of a folder's chats: undefined every one, null those that touched no cell, a name those that touched that cell
 * (its folder name, id or name; Q0019: a filter, never a home).
 */
export type CellFilter = string | readonly string[] | null | undefined;
const inCell = (c: { item?: string; cells?: ChatCellRef[] }, cell: CellFilter): boolean =>
  cell === undefined || (cell === null ? !c.item && !c.cells?.length : typeof cell !== "string" ? cell.some((x) => inCell(c, x)) : c.item === cell || touches(c.cells, cell));

export interface ChatIndex {
  schemaVersion: number;
  chats: ChatMeta[];
}

const TITLE_MAX = 80;

/** A chat's title from its first question, as Claude Desktop names a new chat until it's renamed. */
export function titleFrom(question: string): string {
  const t = question.replace(/\s+/g, " ").trim();
  return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1)}…` : t || "Chat";
}

/** The files in an exchange, a note's too (Q0450). */
export const shownIn = (x: ChatExchange): SavedAttachment[] => [...(x.attachments ?? []), ...(x.noteAttachments ?? [])];

/** What a chat is named after: its first question, and a note to oneself only as long as nothing was asked (Q0450). */
export const titleOf = (all: readonly ChatExchange[]): string => {
  const first = all.find((x) => x.note === undefined);
  return titleFrom(first ? first.question : (all[0]?.note ?? ""));
};

/** What an AI is told of a chat's earlier exchanges: who asked and who answered. Notes to oneself are no AI's to know (Q0450). */
export const recapOf = (all: readonly ChatExchange[]): string =>
  all.filter((x) => x.note === undefined).slice(-8).map((x) => `${x.by}: ${x.question}${(x.attachments ?? []).map((t) => (t.text ? ` [showed: ${t.text}]` : "")).join("")}\nAssistant${x.model ? ` (${x.model})` : ""}: ${x.answer.slice(0, 600)}${didOf(x)}`).join("\n\n").slice(-4000);

export function readExchanges(file: string): ChatExchange[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((l) => {
    try {
      return [JSON.parse(l) as ChatExchange];
    } catch {
      return [];
    }
  });
}

/** Version 1 (D0057): the folder's one transcript, as the first chat. Undefined when there is none. */
function legacyChat(dir: string): ChatMeta | undefined {
  const all = readExchanges(join(dir, "transcript.jsonl"));
  if (!all.length) return undefined;
  const first = all[0]!, last = all.at(-1)!;
  return { id: LEGACY_CHAT_ID, title: titleFrom(first.question), titleBy: "question", created: first.at, last: last.at, model: last.model, by: first.by, exchanges: all.length, file: "transcript.jsonl" };
}

/** Any version → the current one, in memory (nothing written). */
export function migrateIndex(raw: unknown, dir: string): ChatIndex {
  const r = raw as Partial<ChatIndex> & { schemaVersion?: number } | undefined;
  if (!r || r.schemaVersion === undefined) {
    const legacy = legacyChat(dir);
    return { schemaVersion: CHAT_INDEX_VERSION, chats: legacy ? [legacy] : [] };
  }
  if (r.schemaVersion > CHAT_INDEX_VERSION) throw new Error(`The chat index in ${dir} is version ${r.schemaVersion}, newer than this Zhinü (${CHAT_INDEX_VERSION}): update Zhinü`);
  // An entry that isn't an object (a hand edit, a bad merge) is skipped, as migrateChatIndexV4 does, rather than throwing
  // and losing the whole index on the next write (batch 32 review fix).
  const chats = Array.isArray(r.chats) ? r.chats.filter((c): c is ChatMeta => !!c && typeof c === "object" && !Array.isArray(c)) : [];
  // v3 and older (Q0019): `item` folds into `cells`, with the cells read from each chat's lines. In memory only.
  if (r.schemaVersion < CHAT_INDEX_VERSION || chats.some((c) => c && "item" in c))
    return { schemaVersion: CHAT_INDEX_VERSION, chats: chats.map((c) => (r.schemaVersion! < CHAT_INDEX_VERSION || "item" in c ? (entryToV4(c, () => (c.file && !c.file.includes("..") ? readExchanges(join(dir, c.file)) : [])) as ChatMeta) : c)) };
  return { schemaVersion: CHAT_INDEX_VERSION, chats };
}

/**
 * Older indexes read as v4 (batch 32 review fix): the upgrade reads every chat's lines, so it is kept per file until the
 * file changes (its size and time), and each read gets its own copy (callers change what they get, then write it).
 */
const upgraded = new Map<string, { stamp: string; idx: ChatIndex }>();

export function readIndex(dir: string): ChatIndex {
  const f = join(dir, "index.json");
  if (!existsSync(f)) return migrateIndex(undefined, dir);
  try {
    const st = statSync(f);
    const stamp = `${st.size}:${st.mtimeMs}`;
    const hit = upgraded.get(f);
    if (hit && hit.stamp === stamp) return structuredClone(hit.idx);
    const raw = JSON.parse(readFileSync(f, "utf8")) as { schemaVersion?: unknown } | null;
    const idx = migrateIndex(raw, dir);
    if (raw && typeof raw === "object" && Number(raw.schemaVersion) < CHAT_INDEX_VERSION) upgraded.set(f, { stamp, idx: structuredClone(idx) });
    else upgraded.delete(f);
    return idx;
  } catch (e) {
    if (/newer than this/.test((e as Error).message)) throw e;
    // A broken index: the files are still there; list what can be read rather than lose the chats.
    return migrateIndex(undefined, dir);
  }
}

/**
 * Before the first write over an older index (one read as v4 in memory: a folder outside a knowledge base, or a
 * knowledge base whose migrateChatIndexV4 didn't run), the old file is kept (batch 32 review fix): in a knowledge base's
 * chat/ with its backups (`_kb/local/backups/chat-index-v4/`), else beside it (`index.json.before-v4`). Once only.
 */
function keepOlderIndex(dir: string): void {
  const f = join(dir, "index.json");
  if (!existsSync(f)) return;
  let text: string;
  try {
    text = readFileSync(f, "utf8");
    const v = Number((JSON.parse(text) as { schemaVersion?: unknown } | null)?.schemaVersion);
    if (!(v < CHAT_INDEX_VERSION)) return;
  } catch {
    return; // unreadable: readIndex listed what it could; nothing to keep that would read better
  }
  const kb = dirname(dir);
  const backup = basename(dir) === CHAT_DIR && existsSync(join(kb, KB_CONFIG_PATH)) ? join(kb, KB_BACKUPS_DIR, "chat-index-v4", "index.json") : `${f}.before-v4`;
  if (existsSync(backup)) return;
  mkdirSync(dirname(backup), { recursive: true });
  writeFileSync(backup, text);
}

export function writeIndex(dir: string, idx: ChatIndex): void {
  mkdirSync(dir, { recursive: true });
  // Only an index this module read as older (every write here reads first) is checked, so a v4 write reads nothing.
  if (upgraded.has(join(dir, "index.json"))) keepOlderIndex(dir);
  writeFileSync(join(dir, "index.json"), `${JSON.stringify(idx, null, 2)}\n`);
  upgraded.delete(join(dir, "index.json"));
}

/** A new chat's id: when it started, plus a few letters so two windows starting at once don't collide. */
export function newChatId(at: string): string {
  return `${at.replace(/[:.]/g, "-").replace(/Z$/, "")}-${Math.random().toString(36).slice(2, 6)}`;
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;
export const isChatId = (id: string) => SAFE_ID.test(id);

/**
 * The person's chats in a folder that aren't in the trash, newest first. A chat from before D0315 is listed for every
 * owner; for anyone else (`strict`) only for the person who wrote it: nobody a server lets in reads another's chat.
 */
export function listChats(dir: string, person?: Whose, cell?: CellFilter, strict = false): ChatMeta[] {
  return readIndex(dir).chats.filter((c) => !c.trashed && inCell(c, cell) && (!person || theirs(c, person) || (!strict && (c.id === LEGACY_CHAT_ID || c.legacy)))).sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0));
}

export function findChat(dir: string, id: string): ChatMeta | undefined {
  return readIndex(dir).chats.find((c) => c.id === id && !c.trashed);
}

export function readChat(dir: string, id: string): ChatExchange[] {
  const c = findChat(dir, id);
  return c ? readExchanges(join(dir, c.file)) : [];
}

/** Every exchange in a person's chats in the folder (trash left out), oldest first: what D0291's `chat.recent` reads. Nobody else's file is opened. */
export function readAll(dir: string, person: Whose | undefined, cell?: CellFilter): ChatExchange[] {
  // A chat from before D0315 may have several people's lines: theirs only.
  return listChats(dir, person, cell).flatMap((c) => readExchanges(join(dir, c.file)).filter((x) => !person || theirs({ by: x.by, person: c.person }, person))).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/**
 * Add one exchange to chat `id` (made on its first exchange), and keep the index up to date. A new chat is filed under
 * no cell (Q0019), and kept as `person`'s (AccessStore's id, where people sign in); the cell the exchange was asked on joins the chat's `cells` (`cell`: its folder name, if known).
 */
export const appendExchange = (dir: string, id: string, x: ChatExchange, cell?: CellFilter, person?: string): ChatMeta => appendExchanges(dir, id, [x], cell, person);
/** Several that belong together (Q0510) go into the file in one write: all of them, or none. */
export function appendExchanges(dir: string, id: string, xs: readonly ChatExchange[], cell?: CellFilter, person?: string): ChatMeta {
  const x = xs[0];
  if (!x) throw new Error("Nothing to keep");
  if (!isChatId(id)) throw new Error(`Not a chat id: ${id}`);
  const idx = readIndex(dir);
  let c = idx.chats.find((m) => m.id === id);
  if (c?.trashed) throw new Error("That chat is in the trash");
  if (!c) {
    c = { id, title: titleOf([x]), titleBy: "question", created: x.at, last: x.at, model: x.model, by: x.by, ...(person ? { person } : {}), exchanges: 0, file: `chats/${id}.jsonl`, ...(x.app ? { app: x.app } : {}) };
    idx.chats.push(c);
  }
  // Only notes so far: named after what is asked now.
  else if (x.note === undefined && c.titleBy === "question" && !c.model && readExchanges(join(dir, c.file)).every((y) => y.note !== undefined)) c.title = titleOf([x]);
  mkdirSync(join(dir, "chats"), { recursive: true });
  appendFileSync(join(dir, c.file), xs.map((y) => `${JSON.stringify(y)}\n`).join(""));
  c.last = x.at;
  if (x.note === undefined) c.model = x.model;
  c.exchanges += xs.length;
  const cells = addCell(c.cells, cellOfLine(x, typeof cell === "string" ? cell : undefined));
  if (cells.length) c.cells = cells;
  writeIndex(dir, idx);
  return c;
}

/** Puts what `now` makes of an exchange in its place; undefined: nothing to change. */
export function changeExchange(dir: string, id: string, now: (x: ChatExchange) => ChatExchange | undefined): boolean {
  const c = findChat(dir, id), file = c && join(dir, c.file);
  if (!file || !existsSync(file)) return false;
  let changed = false;
  // By the line, so one that can't be read stays as it is.
  const text = readFileSync(file, "utf8").split("\n").map((l) => {
    try {
      const x = l && now(JSON.parse(l) as ChatExchange);
      return x ? ((changed = true), JSON.stringify(x)) : l;
    } catch {
      return l;
    }
  }).join("\n");
  if (changed) writeFileSync(`${file}.new`, text), renameSync(`${file}.new`, file);
  return changed;
}

export function renameChat(dir: string, id: string, title: string, by: "person" | "agent"): ChatMeta {
  const t = title.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
  if (!t) throw new Error("Give the chat a title");
  const idx = readIndex(dir);
  const c = idx.chats.find((m) => m.id === id && !m.trashed);
  if (!c) throw new Error(`No chat ${id}`);
  // The agent names a chat once, as Claude Desktop does; a title the person gave stays theirs.
  if (by === "agent" && c.titleBy === "person") return c;
  c.title = t;
  c.titleBy = by;
  writeIndex(dir, idx);
  return c;
}

/** Delete to the folder's trash/: the file moves there and the index keeps the entry, marked, so it can come back. */
export function trashChat(dir: string, id: string, by: string, at: string): void {
  const idx = readIndex(dir);
  const c = idx.chats.find((m) => m.id === id && !m.trashed);
  if (!c) throw new Error(`No chat ${id}`);
  mkdirSync(join(dir, "trash"), { recursive: true });
  const to = `trash/${id}.jsonl`;
  if (existsSync(join(dir, c.file))) renameSync(join(dir, c.file), join(dir, to));
  c.file = to;
  c.trashed = { at, by };
  writeIndex(dir, idx);
}

/** Whether a chat matches a search: its title, or any question or answer in it (case ignored). */
export function chatMatches(dir: string, c: ChatMeta, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (c.title.toLowerCase().includes(q)) return true;
  // A cell's name finds the chats that touched it (Q0019).
  if (c.cells?.some((x) => x.name.toLowerCase().includes(q) || x.folder?.toLowerCase().includes(q))) return true;
  return readExchanges(join(dir, c.file)).some((x) => x.question.toLowerCase().includes(q) || (x.note ?? x.answer).toLowerCase().includes(q));
}

export const summaryOf = (c: ChatMeta): ChatSummary => ({ id: c.id, title: c.title, titleBy: c.titleBy, created: c.created, last: c.last, model: c.model, by: c.by, exchanges: c.exchanges, ...(c.app ? { app: c.app } : {}), ...(c.cells?.length ? { cells: c.cells.map((x) => ({ ...(x.id ? { id: x.id } : {}), name: x.name, ...(x.folder ? { folder: x.folder } : {}) })) } : {}) });

// ── Already mixed chats (D0316): Niulang exchanges saved in a Zhinü design's chat before D0316 ───────────────────

/** An exchange that was Niulang's: asked in Niulang (D0316 on), or (before, when the app wasn't kept) every tool it used was a niulang_ one. */
export const wasNiulang = (x: ChatExchange) => x.app === "niulang" || (!x.app && x.tools.length > 0 && x.tools.every((t) => t.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, "").startsWith("niulang_")));

/** The Niulang exchanges in a chat folder, with the chat each is in. Read only. */
export function findMixed(dir: string, pick: (x: ChatExchange) => boolean = wasNiulang, cell?: CellFilter): { chat: ChatMeta; exchange: ChatExchange }[] {
  return readIndex(dir).chats.filter((c) => !c.trashed && inCell(c, cell)).flatMap((c) => readExchanges(join(dir, c.file)).filter(pick).map((exchange) => ({ chat: c, exchange })));
}

/**
 * Move the Niulang exchanges of `from` (a chat folder) into a new chat in `to` (the item's chat folder): their images
 * are copied, each changed file is first kept (in a knowledge base's chat/: `_kb/local/backups/untangle-<date>/chat/<file>`;
 * a folder of its own: `<file>.before-untangle-<date>`), and chats left empty leave the
 * index (their backup stays). Returns the new chat's id and how many moved. Run only by the person (`zhinu chat
 * untangle … --apply`), never by the server on its own (batch 14 item 6: nothing in Ben's workspace moves unasked).
 */
export function moveMixed(from: string, to: string, at: string, title: string, pick: (x: ChatExchange) => boolean = wasNiulang, cells: { from?: CellFilter; to?: CellFilter } = {}): { id: string; moved: number } {
  const found = findMixed(from, pick, cells.from);
  if (!found.length) return { id: "", moved: 0 };
  const id = newChatId(at);
  const sorted = [...found].sort((a, b) => (a.exchange.at < b.exchange.at ? -1 : 1));
  for (const { exchange } of sorted) {
    for (const a of shownIn(exchange)) {
      if (!a.image || !existsSync(join(from, a.image)) || join(from, a.image) === join(to, a.image)) continue;
      mkdirSync(join(to, "attachments"), { recursive: true });
      writeFileSync(join(to, a.image), readFileSync(join(from, a.image)));
    }
    appendExchange(to, id, exchange, cells.to, sorted[0]!.chat.person);
  }
  renameChat(to, id, title, "person");
  const stamp = at.replace(/[:.]/g, "-");
  const idx = readIndex(from);
  for (const c of idx.chats.filter((m) => !m.trashed && m.id !== id && inCell(m, cells.from))) {
    const file = join(from, c.file);
    const all = readExchanges(file);
    const keep = all.filter((x) => !pick(x));
    if (keep.length === all.length) continue;
    // In a knowledge base's chat/ the old copy goes with the backups, not beside the live file (Qixi Q0005).
    const kb = dirname(from);
    const backup = basename(from) === CHAT_DIR && existsSync(join(kb, KB_CONFIG_PATH)) ? join(kb, KB_BACKUPS_DIR, `untangle-${stamp}`, CHAT_DIR, `${c.file}`) : `${file}.before-untangle-${stamp}`;
    mkdirSync(dirname(backup), { recursive: true });
    writeFileSync(backup, readFileSync(file));
    writeFileSync(file, keep.map((x) => `${JSON.stringify(x)}\n`).join(""));
    c.exchanges = keep.length;
    if (keep.length) c.last = keep.at(-1)!.at;
  }
  idx.chats = idx.chats.filter((c) => c.trashed || c.exchanges > 0);
  writeIndex(from, idx);
  return { id, moved: sorted.length };
}
