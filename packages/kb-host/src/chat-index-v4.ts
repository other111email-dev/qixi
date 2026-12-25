/**
 * The chat index v3 → v4 migration (Qixi Q0019, batch 32 g4), once per knowledge base: a chat stops being filed
 * under a cell. Each entry of `chat/index.json` loses `item` and gets `cells`, the cells the chat touched, read from
 * its lines (`design` / `item` / `place`, D0447) with the v3 `item` among them (chat-index.ts in @zhinu/kb).
 *
 * No file moves: only `chat/index.json` is rewritten. The index as it was goes first to
 * `_kb/backups/chat-index-v4/index.json` (" (2)" if one with other text is there), then the new text is written to a
 * temporary file and renamed over, so a crash leaves either the old index or the new one, and the next start finishes
 * it. Idempotent: an index already in v4 with no `item` left is not touched. A newer index is left alone (reported).
 * The record goes to `_kb/local/migrations/` and the backup to `_kb/local/backups/` (Q0005). `dryRun`: what would change, nothing written.
 */
import { existsSync, inFolder, mkdirSync, readFileSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { dirname, join } from "node:path";
import { KB_BACKUPS_DIR as BACKUPS_DIR, KB_MIGRATIONS_DIR, CHAT_DIR, CHAT_INDEX_PATH, CHAT_INDEX_VERSION, KB_CONFIG_PATH, entryToV4, type CellFolderOf, type ChatCellRef, type ChatLineWhere } from "@zhinu/kb";

export interface ChatIndexV4Migration {
  already: boolean;
  from?: number;
  to: number;
  /** How many entries got their cells. */
  entries: number;
  backup?: string;
  record?: string;
  /** Why nothing was done although the index isn't v4 (newer, unreadable). */
  note?: string;
}

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

function writeAtomic(p: string, text: string): void {
  mkdirSync(dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  writeFileSync(tmp, text);
  renameSync(tmp, p);
}

/** The lines of one chat file, only where each was asked (a broken line is skipped). */
export function chatLinesWhere(file: string): ChatLineWhere[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  return text.split("\n").filter(Boolean).flatMap((l) => {
    try {
      const x = JSON.parse(l) as ChatLineWhere;
      return [{ ...(typeof x.design === "string" ? { design: x.design } : {}), ...(typeof x.item === "string" ? { item: x.item } : {}), ...(typeof x.place === "string" ? { place: x.place } : {}) }];
    } catch {
      return [];
    }
  });
}

type Entry = { id: string; file: string; item?: string; cells?: ChatCellRef[] } & Record<string, unknown>;

/**
 * `folderOf`: a cell id's folder name (the server's resolver: `demo/ecc83` is the copy in `ecc83-pp`), so a chat's lines
 * on its v3 cell join that cell rather than listing it twice (batch 32 review fix); default `folderOfCellId`.
 */
function migrateChatIndexV4In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; folderOf?: CellFolderOf } = {}): ChatIndexV4Migration {
  const path = join(kb, CHAT_INDEX_PATH);
  const base = { to: CHAT_INDEX_VERSION, entries: 0 };
  // Only a knowledge base's (a folder of designs keeps its chats as they are; the server reads them as v4 in memory).
  if (!existsSync(path) || !existsSync(join(kb, KB_CONFIG_PATH))) return { already: true, ...base };
  const raw = readFileSync(path, "utf8");
  let idx: { schemaVersion?: number; chats?: Entry[] } & Record<string, unknown>;
  try {
    idx = JSON.parse(raw) as typeof idx;
  } catch {
    // The server lists what it can read from an unreadable index (chat-folder.ts); this leaves the file alone.
    return { already: false, ...base, note: "chat/index.json can't be read: left as it is" };
  }
  const from = Number(idx.schemaVersion ?? 1);
  if (from > CHAT_INDEX_VERSION) return { already: false, from, ...base, note: `chat/index.json is version ${from}, newer than this Qixi: left as it is` };
  const chats = Array.isArray(idx.chats) ? idx.chats : [];
  const todo = chats.filter((c) => c && typeof c === "object" && ("item" in c || from < CHAT_INDEX_VERSION));
  if (from >= CHAT_INDEX_VERSION && !todo.length) return { already: true, from, ...base };
  const chatDir = join(kb, CHAT_DIR);
  const next = chats.map((c) => (todo.includes(c) ? entryToV4(c, () => (typeof c.file === "string" && !c.file.includes("..") ? chatLinesWhere(join(chatDir, c.file)) : []), opts.folderOf) : c));
  const text = json({ ...idx, schemaVersion: CHAT_INDEX_VERSION, chats: next });
  if (opts.dryRun) return { already: false, from, ...base, entries: todo.length };
  // The index as it was, first (a second run after a crash finds the same text there and keeps one copy).
  const bdir = join(kb, BACKUPS_DIR, "chat-index-v4");
  let bname = "index.json";
  for (let k = 2; existsSync(join(bdir, bname)) && readFileSync(join(bdir, bname), "utf8") !== raw; k++) bname = `index (${k}).json`;
  if (!existsSync(join(bdir, bname))) writeAtomic(join(bdir, bname), raw);
  writeAtomic(path, text);
  const at = opts.now ?? new Date().toISOString();
  const record = `${KB_MIGRATIONS_DIR}/chat-index-v4-${at.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "chat-index-v4", decisions: ["Q0019"], from, to: CHAT_INDEX_VERSION, at, by: opts.by ?? "Qixi", entries: todo.length, backup: `${BACKUPS_DIR}/chat-index-v4/${bname}` }));
  return { already: false, from, ...base, entries: todo.length, backup: `${BACKUPS_DIR}/chat-index-v4/${bname}`, record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateChatIndexV4(...a: Parameters<typeof migrateChatIndexV4In>): ReturnType<typeof migrateChatIndexV4In> {
  return inFolder(a[0], () => migrateChatIndexV4In(...a));
}
