/**
 * Erasing what was deleted 30 days ago (Qixi Q0590), in a private knowledge base of a server with sign-in and nowhere else. The server's front says
 * when and in which one (apps/qixi/src/front/trash-days.ts); that knowledge base's own process does it. On a person's own computer, and wherever
 * somebody else is or was in it, nothing calls this.
 *
 * Two places hold what was deleted: the Qixi trash (trash.ts) and the chats' own (chat-folder.ts). When in doubt a thing stays:
 *  - It goes by the date written down at the deletion. Without one that can be read, or with one that is still to come, it stays.
 *  - What something here still uses stays: a design that places the cell or part, a page that links to it. It is looked at again every week.
 *  - Nothing outside the two folders is touched, and no link is followed: a folder of theirs that is a link is left alone.
 *  - Entries that were restored hold no files; they stay, as the record of the restore.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { TRASH_DAYS, type TrashEntry } from "@zhinu/core";
import { CHAT_DIR, libraryCellFolder, TECHNOLOGIES_DIR } from "@zhinu/kb";
import { type CellEntry, cellIndex, findCellByRef, invalidateCellIndex } from "@zhinu/kb-host";
import { openZhinuKb } from "@zhinu/kb-zhinu";
import { readIndex, writeIndex } from "./chat-folder.ts";
import { attachmentsIn, hasLines } from "./leave-for-good.ts";
import { walk } from "./project-copy/files.ts";
import { collectLinks, noLinks } from "./project-copy/links.ts";
import { inside, TRASH_DIR, TRASH_FORMAT } from "./trash.ts";

const DAY_MS = 86_400_000;
/** When something that is still in use is looked at again. Chosen. */
const AGAIN_MS = 7 * DAY_MS;
const AT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
/** An entry on its way out: under this name nothing lists or restores it, and what was cut off in the middle is found again. */
const GOING = ".erasing-";

/** When what was deleted `at` may be erased, in ms; undefined: never, since nobody can say when it was deleted. */
export function goesAt(at: unknown): number | undefined {
  const ms = typeof at === "string" && AT.test(at) ? Date.parse(at) : NaN;
  return Number.isNaN(ms) ? undefined : ms + TRASH_DAYS * DAY_MS;
}

/** A folder below `root` with no link on the way to it. */
function plainDir(root: string, rel: string): string | undefined {
  let at = root;
  for (const s of rel.split("/")) {
    at = join(at, s);
    if (!lstatSync(at, { throwIfNoEntry: false })?.isDirectory()) return undefined;
  }
  return at;
}
function entryIn(trash: string, name: string): TrashEntry | undefined {
  if (!/^[\w-]+$/.test(name) || !plainDir(trash, name)) return undefined;
  const file = join(trash, name, "entry.json");
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return undefined;
  try {
    const e = JSON.parse(readFileSync(file, "utf8")) as Partial<TrashEntry> | null;
    return e && e.format === TRASH_FORMAT && e.id === name && Array.isArray(e.paths) && e.paths.every((p) => typeof p === "string") ? (e as TrashEntry) : undefined;
  } catch {
    return undefined;
  }
}

/** Says of an entry whether something that is here now uses what is in it. Made once for a look: it reads the whole knowledge base. */
async function usesIn(kb: string): Promise<(e: TrashEntry) => boolean> {
  const links = noLinks();
  for (const d of readdirSync(kb, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name.startsWith(".") || d.name === "_kb" || d.name === CHAT_DIR || d.name === "node_modules") continue;
    await collectLinks(kb, (await walk(kb, d.name)).files, links);
  }
  const { index } = await openZhinuKb(kb), here = cellIndex(kb);
  const nodes = Object.values(index.nodes), refs = [...new Set([...links.ids, ...links.paths, ...nodes.flatMap((n) => n.links.flatMap((l) => l.to ?? []))])];
  const bound = [...links.bound.values()].map((b) => `libraries/${b.library}/${libraryCellFolder(b.cell)}`);
  const low = (s: string) => s.toLowerCase();
  const libraryOf = (dir: string) => here.find((c) => low(c.dir) === low(dir));
  // What pages and records link to, as they write it; and which files have a link that leads nowhere.
  const pages = nodes.flatMap((n) => n.links.flatMap((l) => l.path ?? []));
  const broken = new Set(index.edges.flatMap((e) => (e.via === "link" && e.status === "broken" ? [index.nodes[e.from]?.sidecar ?? index.nodes[e.from]?.path ?? ""] : [])));
  return (e) => {
    // What is at its place again isn't missed: a newer file took the place of the old one.
    const gone = e.paths.filter((p) => !existsSync(join(kb, p)));
    if (!gone.length) return false;
    const was = (p: string) => gone.some((g) => inside(low(p), low(g)));
    if (pages.some((p) => was(p) && !existsSync(join(kb, p)))) return true;
    // The cell it was in may live in another folder now: that one is what is meant.
    const moved = (p: string) => ((c) => !!c && !inside(p, c.dir))(findCellByRef(kb, p, here));
    if ([...links.paths].some((p) => was(p) && !existsSync(join(kb, p)) && !moved(p))) return true;
    if (e.links?.some((l) => l.via === "link" && broken.has(l.from))) return true;
    if (gone.some((g) => g.startsWith(`${TECHNOLOGIES_DIR}/`) && links.technologies.has(g.split("/")[1]!))) return true;
    // A library names its own files from its own folder.
    if ([...links.stored].some((s) => gone.some((g) => low(g).startsWith("libraries/") && (low(g).endsWith(`/${low(s)}`) || low(`/${s}`).includes(`/${low(g).split("/").slice(2).join("/")}/`))))) return true;
    const old = join(kb, TRASH_DIR, e.id, "files"), cells: CellEntry[] = cellIndex(old);
    invalidateCellIndex(old);
    return refs.some((r) => findCellByRef(old, r, cells) && !findCellByRef(kb, r, here)) || bound.some((b) => cells.some((c) => low(c.dir) === low(b)) && !libraryOf(b));
  };
}

export interface Erased {
  /** How many things are gone, chats too. */
  erased: number;
  /** When there is something to do again; none: nothing that is in the trash now ever goes. */
  next?: string;
}

/** Erases what is due in one knowledge base. Throws when something couldn't be erased; what could is gone then, and the rest is tried again. */
export async function eraseOld(kb: string, now: Date): Promise<Erased> {
  const ms = now.getTime();
  let erased = 0, next = Infinity, failed: Error | undefined;
  const dates = (at: unknown): "due" | "stays" => {
    const goes = goesAt(at);
    if (goes === undefined) return "stays";
    if (goes <= ms) return "due";
    next = Math.min(next, goes);
    return "stays";
  };
  const attempt = (act: () => void) => {
    try {
      act();
      return true;
    } catch (e) {
      failed = e as Error;
      return false;
    }
  };

  const trash = plainDir(kb, TRASH_DIR);
  if (trash) {
    const names = readdirSync(trash);
    for (const n of names.filter((x) => x.startsWith(GOING))) if (plainDir(trash, n)) attempt(() => rmSync(join(trash, n), { recursive: true, force: true }));
    const due = names.filter((n) => {
      const e = entryIn(trash, n);
      return !!e && !e.restored && dates(e.at) === "due";
    });
    const used = due.length ? await usesIn(kb) : () => false;
    for (const n of due) {
      // Read again: it may have been restored meanwhile. From here to the new name nothing waits.
      const e = entryIn(trash, n);
      if (!e || e.restored || dates(e.at) !== "due") continue;
      if (used(e)) {
        next = Math.min(next, ms + AGAIN_MS);
        continue;
      }
      const going = join(trash, `${GOING}${n}`);
      if (attempt(() => (renameSync(join(trash, n), going), rmSync(going, { recursive: true, force: true })))) erased++;
    }
  }
  if (plainDir(kb, CHAT_DIR)) attempt(() => void (erased += chats(join(kb, CHAT_DIR), (at) => dates(at) === "due")));
  if (failed) throw failed;
  return { erased, ...(Number.isFinite(next) ? { next: new Date(next).toISOString() } : {}) };
}

/** Deleted chats, with the pictures and videos that no other chat shows. */
function chats(dir: string, due: (at: unknown) => boolean): number {
  if (!existsSync(join(dir, "index.json"))) return 0;
  const idx = readIndex(dir), go = idx.chats.filter((c) => c.trashed && /^trash\/[\w-]+\.jsonl$/.test(c.file) && due(c.trashed.at));
  const trash = plainDir(dir, "trash");
  if (!go.length || !trash) return 0;
  // Its file, and copies of it beside it (`<chat>.jsonl.before-…`).
  const names = new Set(go.map((c) => c.file.slice("trash/".length))), files = readdirSync(trash).filter((n) => names.has(n.replace(/\.jsonl\..*$/, ".jsonl")) && lstatSync(join(trash, n)).isFile());
  const pictures = new Set(files.flatMap((n) => attachmentsIn(join(trash, n))));
  for (const sub of ["", "chats", "trash"]) {
    const at = sub ? plainDir(dir, sub) : dir;
    for (const n of at ? readdirSync(at) : []) if (hasLines(n) && !(sub === "trash" && files.includes(n))) for (const a of attachmentsIn(join(at!, n))) pictures.delete(a);
  }
  // Pictures first: afterwards nothing says any more that they belonged to it. The list last, so that a stop in the middle is made up for.
  if (plainDir(dir, "attachments")) for (const a of pictures) rmSync(join(dir, a), { force: true });
  for (const n of files) rmSync(join(trash, n), { force: true });
  const ids = new Set(go.map((c) => c.id));
  writeIndex(dir, { ...idx, chats: idx.chats.filter((c) => !ids.has(c.id)) });
  return go.length;
}
