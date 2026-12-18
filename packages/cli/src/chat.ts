/**
 * zhinu chat …: a workspace's folders of chats (Zhinü D0315) from the command line, and untangling a design's chat
 * that has Niulang exchanges in it from before D0316 (batch 14 item 6: the demo cube in test LED's chat).
 *
 *   zhinu chat list <folder>                               the chats in a design's, item's or knowledge base's folder
 *   zhinu chat untangle <kb> <cell-folder> --cell <id>     which exchanges were Niulang's (dry run)
 *        … --apply                                         move them into a new chat of the item's
 * From kbSchemaVersion 5 (D0468) every cell's chats are in the knowledge base's chat/, each naming its cell: `list`
 * of a cell's folder lists that cell's, and untangle re-files the exchanges under the item in the same folder.
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { findMixed, listChats, moveMixed, type CellFilter } from "@zhinu/server/chat-folder";
import { findItemDir } from "@zhinu/kb-host";
import { CHAT_DIR, CHAT_LAYOUT_KB_VERSION, KB_CONFIG_PATH, readCellReadme } from "@zhinu/kb";

export const chatUsage = `zhinu chat list <folder>
zhinu chat untangle <kb> <cell-folder> --cell <cell-id> [--apply]
  <folder>: a design's folder (projects/<project>/<cell>/views/schematic; .../hardware before kbSchemaVersion 6), a cell's (projects/<project>/<cell>), the knowledge base, or a chat/ folder.
  untangle: Niulang exchanges saved in a Zhinü design's chat before D0316 (asked in Niulang, or only niulang_* tools)
  are listed; with --apply they move into a new chat of the item (in the knowledge base's chat/, or before
  kbSchemaVersion 5 in <item folder>/mechanical/chat/), each changed file kept first as <file>.before-untangle-<time>.`;

/** The knowledge base a folder is in (it or one of the four folders above it), when it keeps every chat in chat/ (D0468). */
function chatLayoutKb(d: string): string | undefined {
  for (let k = d, i = 0; i < 5; k = dirname(k), i++) {
    try {
      const v = Number((JSON.parse(readFileSync(join(k, KB_CONFIG_PATH), "utf8")) as { kbSchemaVersion?: number }).kbSchemaVersion ?? 1);
      return v >= CHAT_LAYOUT_KB_VERSION ? k : undefined;
    } catch {
      /* not this one */
    }
  }
  return undefined;
}

/** The cell a folder is (projects/<p>/<cell>, or a folder in it: views/<view>/, or hardware/ or mechanical/ before v6), by its folder name. */
const cellOf = (d: string): string | undefined =>
  basename(dirname(d)) === "views" ? cellOf(dirname(dirname(d))) : ["hardware", "mechanical", "chat", "views"].includes(basename(d)) ? cellOf(dirname(d)) : basename(dirname(dirname(d))) === "projects" ? basename(d) : undefined;
/** A cell folder: its README says `kind: cell` (Qixi Q0008), or a cell.json / item.json from before. */
const isCellDir = (d: string) => existsSync(join(d, "cell.json")) || existsSync(join(d, "item.json")) || (existsSync(join(d, "README.md")) && !!readCellReadme(readFileSync(join(d, "README.md"), "utf8")));

/** A chat folder from what the person gave, and which of its chats (D0468): the folder itself, a cell's folder, or the knowledge base. */
function chatPlace(p: string): { dir: string; cell?: CellFilter } {
  const d = resolve(p);
  const kb = chatLayoutKb(d);
  if (kb) return { dir: join(kb, CHAT_DIR), cell: resolve(kb) === d || d === join(kb, CHAT_DIR) ? null : cellOf(d) ?? null };
  return { dir: chatDir(d) };
}

/** Before kbSchemaVersion 5: a chat folder from the folder itself, a design's or item's folder, or the knowledge base. */
function chatDir(p: string): string {
  const d = resolve(p);
  if (basename(d) === "chat") return d;
  if (isCellDir(d) && !existsSync(join(d, "chat"))) return join(d, "mechanical", "chat");
  return join(d, "chat");
}

const cut = (s: string, n = 90) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export async function runChat(args: string[], values: { item?: string; apply?: boolean }): Promise<number> {
  const [sub, a, b] = args;
  if (sub === "list" && a) {
    const { dir, cell } = chatPlace(a);
    const all = listChats(dir, undefined, cell);
    if (!all.length) console.log(`No chats in ${dir}`);
    for (const c of all) console.log(`${c.last}  ${c.title}  (${c.exchanges} exchange${c.exchanges === 1 ? "" : "s"}, ${c.model}, by ${c.by}; ${c.id})`);
    return 0;
  }
  if (sub === "untangle" && a && b) {
    if (!values.item) throw new Error("Give the item the exchanges are about: --cell <id> (e.g. --cell demo-cube)");
    const kb = resolve(a);
    const src = chatPlace(existsSync(join(kb, b)) ? join(kb, b) : b);
    const from = src.dir;
    const item = findItemDir(kb, values.item) ?? join(kb, "projects", values.item, values.item);
    if (!isCellDir(item)) throw new Error(`No cell ${values.item} in ${kb} (no cell README in a project's ${values.item}/ folder)`);
    const inChat = chatLayoutKb(kb) !== undefined;
    const to = inChat ? join(kb, CHAT_DIR) : join(item, "mechanical", "chat");
    const cells = inChat ? { from: src.cell, to: basename(item) } : {};
    const found = findMixed(from, undefined, cells.from);
    if (!found.length) {
      console.log(`No Niulang exchanges in ${from}.`);
      return 0;
    }
    console.log(`${found.length} Niulang exchange${found.length === 1 ? "" : "s"} in ${from}:`);
    for (const f of found) console.log(`  ${f.exchange.at}  ${cut(f.exchange.question)}  [${f.exchange.tools.join(", ") || f.exchange.app}]`);
    if (!values.apply) {
      console.log(`\nDry run: nothing moved. Check they are all about ${values.item}, then add --apply to move them to ${to}.`);
      return 0;
    }
    const parts = resolve(from, "..").split("/");
    const design = parts.at(-1) === "hardware" ? parts.at(-2) : parts.at(-2) === "views" ? parts.at(-3) : parts.at(-1);
    const r = moveMixed(from, to, new Date().toISOString(), `Moved from ${inChat && typeof src.cell === "string" ? src.cell : design}`, undefined, cells);
    console.log(`\nMoved ${r.moved} into chat ${r.id} in ${to}; the old files are kept as *.before-untangle-*.`);
    return 0;
  }
  console.log(chatUsage);
  return sub ? 2 : 0;
}
