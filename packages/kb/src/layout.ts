/**
 * The knowledge base's top folders (Zhinü D0459, kbSchemaVersion 3; words from D0452):
 *
 *   projects/        each project's cells (Zhinü designs, Niulang items) and their knowledge (D0364)
 *   libraries/       library cells: parts, standards, PDK devices (a PDK is a stub here + a pinned technology)
 *   technologies/    fab and PDK rules as data (D0410–D0413, D0449)
 *   production/      what is built: units/<serial>/ today; ATE, test programs and fixtures later
 *   chat/            raw conversation, per person (D0460): chats/, ink/, whiteboards/
 *   _kb/             the engine's own: kb.json, ownership, index, migrations, backups/
 *
 * Portable (D0019): names and the text rewrite; the host moves the files (packages/kb-host/src/root-layout.ts).
 */

/** The kbSchemaVersion that brought this layout. */
import { LIBRARIES_README_TESTBENCHES_PART } from "./testbench.ts";
export const ROOT_LAYOUT_KB_VERSION = 3;

export const LIBRARIES_DIR = "libraries";
export const TECHNOLOGIES_DIR = "technologies";
export const PRODUCTION_DIR = "production";
/** Unit records (D0115): `production/units/<serial>/`. */
export const UNITS_DIR = `${PRODUCTION_DIR}/units`;
/** Where unit records were before kbSchemaVersion 3. */
export const LEGACY_UNITS_DIR = "units";
/** Raw conversation (D0460). */
export const CHAT_DIR = "chat";
export const CHAT_CHATS_DIR = `${CHAT_DIR}/chats`;
export const CHAT_INK_DIR = `${CHAT_DIR}/ink`;
export const CHAT_WHITEBOARDS_DIR = `${CHAT_DIR}/whiteboards`;
/** Deleted chats (D0315), images the chats hold (D0074), and the derived index of every chat (D0468). */
export const CHAT_TRASH_DIR = `${CHAT_DIR}/trash`;
export const CHAT_ATTACHMENTS_DIR = `${CHAT_DIR}/attachments`;
/** Pending agent proposals on a cell's layout (batch 27 e17, D0483): personal drafts, `<cell id>.json`; accepted, they are edits to `layout.jsonl`. */
export const CHAT_LAYOUT_PROPOSALS_DIR = `${CHAT_DIR}/proposals/layout`;
export const CHAT_INDEX_PATH = `${CHAT_DIR}/index.json`;
/**
 * The chat index's version (D0315: 2; D0468: 3, an entry may name the cell the chat is about, `item`, and mark a chat
 * from before D0315, `legacy`; Qixi Q0019: 4, a chat belongs to no cell, an entry lists the cells it touched, `cells`,
 * chat-index.ts). The server reads every older one (packages/server/src/chat-folder.ts).
 */
export const CHAT_INDEX_VERSION = 4;
/** The version D0468's chat layout migration writes (kbSchemaVersion 5); v4's migration follows it (Q0019). */
export const CHAT_INDEX_V3 = 3;
/** The kbSchemaVersion that brought each cell's chats and whiteboards into chat/ (D0468). */
export const CHAT_LAYOUT_KB_VERSION = 5;
/**
 * Where the early layout migrations (chat layout D0468, chat index v4, root layout, projects) keep their backups:
 * under `_kb/`, never at the knowledge base's top (D0459). Later migrations back up into the git-ignored
 * `_kb/local/backups/` instead (`KB_BACKUPS_DIR` in cell-paths.ts, Q0005); this one stays for the migrations that use it.
 */
export const BACKUPS_DIR = "_kb/backups";

/** The name a new knowledge base folder gets (D0459): "Qixi", default `~/Documents/Qixi`. */
export const DEFAULT_KB_NAME = "Qixi";

/**
 * `units/<serial>…` → `production/units/<serial>…` in a file's text: paths at the start of a word, in quotes, in
 * markdown links or after `](`, never inside another path (`lab/units/…`, `projects/x/units/…` stay).
 *
 * With `names` (the entries that were in `units/`: serials, README.md), only `units/<one of them>` followed by `/`,
 * a quote, a bracket, a space or the end is rewritten, so prose like "10 units/div" or "units/LSB" is left alone.
 * Without, every `units/` at the start of a word is (for `_kb/ownership.md`, whose homes are `units/*`, `units/**`).
 */
export function rewriteUnitsPaths(text: string, names?: Iterable<string>): string {
  if (!names) return text.replace(/(^|[\s"'`(\[{=,:])units\//gm, (_m, pre: string) => `${pre}${UNITS_DIR}/`);
  const list = [...new Set(names)].filter(Boolean).sort((a, b) => b.length - a.length);
  if (!list.length) return text;
  const esc = list.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const re = new RegExp(`(^|[\\s"'\`(\\[{=,:])units\\/(?=(?:${esc})(?:[/\\s"'\`)\\]},#?:]|$))`, "gm");
  return text.replace(re, (_m, pre: string) => `${pre}${UNITS_DIR}/`);
}

export const PRODUCTION_README = `# Production

What is built from the projects (Zhinü D0459): \`units/\` has one folder per board, assembly or tracked part by
serial number (D0115). Test programs, ATE and fixtures will go here too, when they are built.
`;

export const LIBRARIES_README = `# Libraries

One folder per library (Qixi Q0009): what is owned, updated or pinned as a whole (the knowledge base's own approved
parts in \`parts/\`, a vendor's download, a PDK's devices at a version and hash). Each library has a README.md (front
matter: id, kind: library, title, owner, version, pin) and a folder per cell, its name ending in \`.cell\` (Q0578); a library cell is an ordinary cell
(README.md, \`views/symbol/\`, \`views/layout/\` for its footprint, \`views/3d/\`, \`views/models/\`, \`knowledge/\`,
\`views/datasheet/\`: the datasheet as records, \`datasheet.jsonl\` with \`data/*.csv\` (a family's table, its ordering codes)
and the makers' PDFs in \`source/\`, Qixi Q0036). Categories are search tags, not folders. Zhinü's built-in generic library and
libraries installed on the machine (KiCad's, a PDK's files) aren't here: the Library view shows them read-only.
${LIBRARIES_README_TESTBENCHES_PART}`;

/** `libraries/README.md` as it was before kbSchemaVersion 22, with what a cell's folder is called; a text without that sentence stays. */
export const withCellWords = (text: string): string => text.replace(/and a folder per cell; a library cell/, "and a folder per cell, its name ending in `.cell` (Q0578); a library cell");

export const CHAT_README = `# Chat: raw conversation

Chats, ink and whiteboards (Zhinü D0460): per person, not shared by default, side by side:

- \`chats/\`: one file per chat (a unique id, so they merge cleanly); \`index.json\` lists them, each with the cells
  it touched (a chat belongs to no cell); \`trash/\` holds deleted chats and \`attachments/\` the images.
- \`ink/\`: ink drawn over views and pages, one file per place.
- \`whiteboards/\`: whiteboards, one file each, a cell's own included (D0468).

Each records the cells it touched, so a cell's lists of chats and whiteboards are filters on these. What is worth
keeping becomes knowledge with the cell ("keep this" in the chat), so the raw conversation can go.
`;

/** Kept items (D0460, "keep this") live with a cell's knowledge: add their kinds to that ownership rule, once. */
export function addKeptKinds(ownership: string): string {
  return ownership.replace(/(kinds: \[fact, expected, role, behaviour, failure, equation, group, sim-result, fault)(\])/, (m, a: string, b: string) => (/\bkept\b/.test(m) ? m : `${a}, kept, kept-snapshot${b}`));
}
