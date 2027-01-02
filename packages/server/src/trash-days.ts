/**
 * Erasing what was deleted 30 days ago (Qixi Q0590), in a private knowledge base of a server with sign-in and nowhere else. The server's front says
 * when and in which one (apps/qixi/src/front/trash-days.ts); that knowledge base's own process does it. On a person's own computer, and wherever
 * somebody else is or was in it, nothing calls this.
 *
 * Two places hold what was deleted: the Qixi trash (trash.ts) and the chats' own (chat-folder.ts). When in doubt a thing stays:
 *  - It goes by the date written down at the deletion. Without one that can be read, or with one that is still to come, it stays.
 *  - What something here still uses stays: a design that places the cell or part, a page that links to it. It is looked at again every week.
 *  - What may be used stays too: what is still named here in any field of any file (named-in.ts), and everything while a folder can't be listed.
 *  - Nothing outside the two folders is touched, and no link is followed: a folder of theirs that is a link is left alone.
 *  - Entries that were restored hold no files; they stay, as the record of the restore.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { TRASH_DAYS, type TrashEntry } from "@zhinu/core";
import { CHAT_DIR, LIBRARIES_DIR, libraryCellFolder, readCellReadme, TECHNOLOGIES_DIR } from "@zhinu/kb";
import { type CellEntry, cellIndex, findCellByRef, invalidateCellIndex } from "@zhinu/kb-host";
import { openZhinuKb } from "@zhinu/kb-zhinu";
import { readIndex, writeIndex } from "./chat-folder.ts";
import { namedIn } from "./named-in.ts";
import { attachmentsIn, hasLines } from "./leave-for-good.ts";
import { isPastInKb, walk, type Walked } from "./project-copy/files.ts";
import { collectLinks, noLinks } from "./project-copy/links.ts";
import { SHARED_VERSIONS } from "./shared-library/versions.ts";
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

/** The files below a folder, relative to it; a link counts as a file. Throws when a folder can't be listed. */
function filesBelow(root: string, rel = ""): string[] {
  return readdirSync(join(root, rel), { withFileTypes: true }).flatMap((e) => {
    const p = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? filesBelow(root, p) : [p];
  });
}
/** The ids a page gives itself, read as plain text: two of them where a merge conflict is in it. */
const idsSaid = (text: string): string[] => [...text.matchAll(/^id: *["']?([^\s"'#]+)/gm)].map((m) => m[1]!);
/** The ids a cell in the trash may have. Undefined: its README can't be read and says none that could be made out. */
function idsOf(root: string, c: CellEntry): string[] | undefined {
  let text: string;
  try {
    text = readFileSync(join(root, c.dir, "README.md"), "utf8");
  } catch {
    return [c.id];
  }
  try {
    readCellReadme(text);
    return [c.id];
  } catch {
    const said = idsSaid(text);
    return said.length ? [...said, c.id] : undefined;
  }
}
/** What a cell may be called where it is used, in lower case; `ids` of one in the trash, when its page is broken. */
const namesOf = (c: CellEntry, ids: string[] = [c.id]): string[] => [...ids, c.folder, c.title, c.name ?? ""].filter(Boolean).map((n) => n.toLowerCase());

/** One entry, and what in it may be named. */
interface Inside {
  /** The cells that are whole in it, and their ids; none: one's own page doesn't say. */
  cells: { cell: CellEntry; ids: string[] | undefined }[];
  /** Files that aren't at their place again, relative to the knowledge base. */
  missing: string[];
  /** Those of them in no cell of the entry: a file, a view or a folder out of something that stayed. */
  loose: string[];
  /** The ids of its loose pages and, with no cell in it, what was deleted by its own name (a run that a plot shows). */
  called: string[];
  /** The cells here that the entry was taken out of. */
  from: CellEntry[];
}
function lookInto(kb: string, e: TrashEntry, here: readonly CellEntry[]): Inside | undefined {
  const old = join(kb, TRASH_DIR, e.id, "files");
  if (!existsSync(old)) return undefined;
  // A newer file took the place of an old one: that one isn't missed. A folder of the same name says nothing about what was in the old one.
  const missing = filesBelow(old).filter((f) => !existsSync(join(kb, f)));
  // The rest of a cell (one view of it) looks like a cell of that folder: it is one only when it went whole.
  const cells = cellIndex(old).filter((c) => e.paths.some((p) => inside(c.dir, p))).map((cell) => ({ cell, ids: idsOf(old, cell) }));
  invalidateCellIndex(old);
  const loose = missing.filter((f) => !cells.some(({ cell }) => inside(f, cell.dir)));
  // A page's id, also of a cell whose page is broken: it isn't among the cells then.
  const ids = loose.filter((f) => /\.md$/i.test(f)).flatMap((f) => idsSaid(readFileSync(join(old, f), "utf8")));
  const called = [...(cells.length || !missing.length ? [] : e.paths.map((p) => basename(p))), ...ids].map((n) => n.toLowerCase());
  return { cells, missing, loose, called, from: here.filter((c) => e.paths.some((p) => p !== c.dir && inside(p, c.dir))) };
}

/** Says of these entries whether something that is here now uses what is in it, or may. Made once for a look: it reads the whole knowledge base. */
async function usesIn(kb: string, entries: readonly TrashEntry[]): Promise<(e: TrashEntry) => boolean> {
  const links = noLinks(), here = cellIndex(kb), dirs = new Set(here.map((c) => c.dir)), { files, whole } = await textsOf(kb, dirs);
  await collectLinks(kb, files, links, dirs);
  const { index } = await openZhinuKb(kb);
  const nodes = Object.values(index.nodes), refs = [...new Set([...links.ids, ...links.paths, ...nodes.flatMap((n) => n.links.flatMap((l) => l.to ?? []))])];
  const low = (s: string) => s.toLowerCase();
  const places = new Set(here.map((c) => low(c.dir)));
  // A library's cells that parts are bound to and that aren't here.
  const nowhere = [...links.bound.values()].map((b) => low(`${LIBRARIES_DIR}/${b.library}/${libraryCellFolder(b.cell)}`)).filter((p) => !places.has(p));
  // What pages and records link to, as they write it; and which files have a link that leads nowhere.
  const pages = nodes.flatMap((n) => n.links.flatMap((l) => l.path ?? []));
  const broken = new Set(index.edges.flatMap((e) => (e.via === "link" && e.status === "broken" ? [low(index.nodes[e.from]?.sidecar ?? index.nodes[e.from]?.path ?? "")] : [])));

  const looked = new Map<string, Inside | undefined>();
  for (const e of entries) {
    try {
      looked.set(e.id, lookInto(kb, e, here));
    } catch {
      // it couldn't be looked at: not in the map, so it stays
    }
  }
  const all = [...looked.values()].filter((x) => x !== undefined);
  const named = await namedIn(kb, files.map((f) => f.path), {
    names: new Set(all.flatMap((x) => [...x.called, ...x.cells.flatMap(({ cell, ids }) => namesOf(cell, ids)), ...x.from.flatMap((c) => namesOf(c))])),
    files: new Set(all.flatMap((x) => x.loose.map((f) => low(basename(f))))),
  });
  const ids = new Set(here.map((c) => low(c.id))), names = new Set(here.flatMap((c) => namesOf(c)));

  const uses = (e: TrashEntry): boolean => {
    const it = looked.get(e.id);
    if (!it) return looked.has(e.id) ? false : true; // no files: nothing is left to keep
    if (!whole) return true;
    const was = (p: string) => e.paths.some((g) => inside(low(p), low(g))) && !existsSync(join(kb, p));
    if (pages.some(was)) return true;
    // The cell it was in may have been moved to another folder, and says so: that one is what is meant.
    const moved = (p: string) => here.some((c) => c.formerPaths?.some((f) => inside(low(p), low(f))));
    if ([...links.paths].some((p) => was(p) && !moved(p))) return true;
    if (it.missing.length && e.links?.some((l) => l.via === "link" && broken.has(low(l.from)))) return true;
    if (it.missing.some((f) => f.startsWith(`${TECHNOLOGIES_DIR}/`) && links.technologies.has(f.split("/")[1]!))) return true;
    // A library names its own files from its own folder.
    const stored = new Set([...links.stored].map(low));
    if (it.missing.some((f) => f.startsWith(`${LIBRARIES_DIR}/`) && stored.has(low(f.split("/").slice(2).join("/"))))) return true;
    // A file, or a view, out of something that stayed: while a file here has its name, or something else uses the cell it was in.
    if (it.loose.some((f) => named.has(low(basename(f)))) || it.called.some((n) => named.has(n))) return true;
    if (it.loose.some((f) => !isPastInKb(f, dirs)) && it.from.some((c) => namesOf(c).some((n) => named.get(n)?.some((f) => !inside(f, c.dir))))) return true;
    const old = join(kb, TRASH_DIR, e.id, "files"), cells = it.cells.map((c) => c.cell);
    for (const { cell, ids: own } of it.cells) {
      if (!own) return true;
      // By its id: unless a cell here has that id. By another name: unless the same library's cell is here again, or for a project's, one of that name.
      if (own.some((id) => named.has(low(id)) && !ids.has(low(id)))) return true;
      if (namesOf(cell, []).some((n) => named.has(n) && !ids.has(n) && (cell.top === "libraries" ? !places.has(low(cell.dir)) : !names.has(n)))) return true;
      if (nowhere.includes(low(cell.dir))) return true;
    }
    return refs.some((r) => findCellByRef(old, r, cells) && !findCellByRef(kb, r, here));
  };
  return (e) => {
    try {
      return uses(e);
    } catch {
      return true; // it couldn't be looked at: it stays
    }
  };
}
/** The files in which something may be used: not the past, the chats, nor what Qixi keeps for itself, but for the kept versions of shared parts. `whole`: every folder could be listed. */
async function textsOf(kb: string, cells: ReadonlySet<string>): Promise<{ files: Walked["files"]; whole: boolean }> {
  const files: Walked["files"] = [];
  let whole = true;
  const add = async (rel: string) => {
    const w = await walk(kb, rel, cells);
    if (w.unread.length) whole = false;
    files.push(...w.files.filter((f) => !isPastInKb(f.path, cells)));
  };
  for (const d of readdirSync(kb, { withFileTypes: true })) {
    if (d.isFile()) files.push({ path: d.name, size: lstatSync(join(kb, d.name)).size });
    else if (d.isDirectory() && !d.name.startsWith(".") && d.name !== "_kb" && d.name !== CHAT_DIR && d.name !== "node_modules") await add(d.name);
  }
  if (existsSync(join(kb, SHARED_VERSIONS))) await add(SHARED_VERSIONS);
  return { files, whole };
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
    const used = due.length ? await usesIn(kb, due.flatMap((n) => entryIn(trash, n) ?? [])) : () => false;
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
  if (plainDir(kb, CHAT_DIR)) {
    const dir = join(kb, CHAT_DIR), isDue = (at: unknown) => dates(at) === "due";
    const alone = await picturesAlone(kb, dir, isDue);
    attempt(() => void (erased += chats(dir, isDue, alone)));
  }
  if (failed) throw failed;
  return { erased, ...(Number.isFinite(next) ? { next: new Date(next).toISOString() } : {}) };
}

/** The deleted chats that are due, and their files: each one's own, and copies of it beside it (`<chat>.jsonl.before-…`). */
function dueChats(dir: string, due: (at: unknown) => boolean) {
  if (!existsSync(join(dir, "index.json"))) return undefined;
  const idx = readIndex(dir), go = idx.chats.filter((c) => c.trashed && /^trash\/[\w-]+\.jsonl$/.test(c.file) && due(c.trashed.at));
  const trash = plainDir(dir, "trash");
  if (!go.length || !trash) return undefined;
  const names = new Set(go.map((c) => c.file.slice("trash/".length))), files = readdirSync(trash).filter((n) => names.has(n.replace(/\.jsonl\..*$/, ".jsonl")) && lstatSync(join(trash, n)).isFile());
  return { idx, go, trash, files, pictures: new Set(files.flatMap((n) => attachmentsIn(join(trash, n)))) };
}
/** Their pictures whose names are written nowhere else: on no page, and in no other chat, also where a line of it can't be read. */
async function picturesAlone(kb: string, dir: string, due: (at: unknown) => boolean): Promise<ReadonlySet<string>> {
  const d = dueChats(dir, due);
  if (!d?.pictures.size) return new Set();
  const { files, whole } = await textsOf(kb, new Set(cellIndex(kb).map((c) => c.dir)));
  if (!whole) return new Set();
  const gone = new Set(d.files.map((n) => `${CHAT_DIR}/trash/${n}`));
  const paths = [...files, ...(await walk(kb, CHAT_DIR)).files].map((f) => f.path).filter((p) => !gone.has(p) && !p.startsWith(`${CHAT_DIR}/attachments/`));
  const named = await namedIn(kb, paths, { names: new Set(), files: new Set([...d.pictures].map((p) => basename(p).toLowerCase())) });
  return new Set([...d.pictures].filter((p) => !named.has(basename(p).toLowerCase())));
}
/** Deleted chats, with the pictures and videos that nothing else shows (`alone`). */
function chats(dir: string, due: (at: unknown) => boolean, alone: ReadonlySet<string>): number {
  const d = dueChats(dir, due);
  if (!d) return 0;
  const { idx, go, trash, files } = d, pictures = new Set([...d.pictures].filter((p) => alone.has(p)));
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
