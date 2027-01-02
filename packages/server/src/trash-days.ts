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
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { LIBRARY_LINKS_FILE, TRASH_DAYS, type TrashEntry } from "@zhinu/core";
import { bareCellPath, cellNameOf, CHAT_DIR, LIBRARIES_DIR, libraryCellFolder, readCellReadme, TECHNOLOGIES_DIR } from "@zhinu/kb";
import { type CellEntry, cellIndex, findCellByRef, invalidateCellIndex } from "@zhinu/kb-host";
import { openZhinuKb } from "@zhinu/kb-zhinu";
import { readIndex, writeIndex } from "./chat-folder.ts";
import { namedIn } from "./named-in.ts";
import { attachmentsIn, hasLines } from "./leave-for-good.ts";
import { isPastInKb, walk, type Walked } from "./project-copy/files.ts";
import { collectLinks, homesOf, listedCells, noLinks } from "./project-copy/links.ts";
import { SHARED_VERSIONS } from "./shared-library/versions.ts";
import { inside, TRASH_DIR, TRASH_FORMAT } from "./trash.ts";

const DAY_MS = 86_400_000;
/** When something that is still in use is looked at again. Chosen. */
const AGAIN_MS = 7 * DAY_MS;
/** When it is tried again after somebody changed something while it was looked at. Chosen. */
const SOON_MS = 3_600_000;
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
/** Compared without the ending of a cell's folder: a path, or a deletion, may be from before kbSchemaVersion 22 (Qixi Q0578). */
const low = (s: string) => bareCellPath(s.toLowerCase());
/** The ids a page gives itself, read as plain text: two of them where a merge conflict is in it. */
const idsSaid = (text: string): string[] => [...text.matchAll(/^id: *["']?([^\s"'#]+)/gm)].map((m) => m[1]!);
/** The ids a cell in the trash has. Undefined: its README can't be read, so nobody knows what it was called. */
function idsOf(root: string, c: Pick<CellEntry, "dir" | "id">): string[] | undefined {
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
    return undefined;
  }
}
/** Files that Qixi calls so in every project, library or cell: the name alone says nothing about which one is meant. */
const COMMON = new Set(["readme.md", "agents.md", "claude.md", "schematic.jsonl", "layout.jsonl", "3d.jsonl", "assembly.jsonl", "breadboard.jsonl", "config.jsonl", "datasheet.jsonl", "drawing.jsonl", "model3d.json", "setup.json", "run.json", "circuit.cir", "ordering.csv", "buying.json", "knowledge.jsonl", "library.json", "technology.json", "index.json", LIBRARY_LINKS_FILE]);
/** The ids that a record gives itself, in a file of its own or a line each. */
function idsIn(file: string): string[] {
  return readFileSync(file, "utf8").split(/\.jsonl$/i.test(file) ? "\n" : "\0").flatMap((t) => {
    try {
      const id = (JSON.parse(t) as { id?: unknown } | null)?.id;
      return typeof id === "string" ? [id] : [];
    } catch {
      return [];
    }
  });
}
/** What a cell may be called where it is used, in lower case; `ids` of one in the trash, when its page is broken. */
const namesOf = (c: CellEntry, ids: string[] = [c.id]): string[] => [...ids, c.folder, c.title, c.name ?? ""].filter(Boolean).map((n) => n.toLowerCase());

const isView = (p: string) => /^(projects|libraries)\/.+\/views\/[^/]+$/.test(p), viewOf = (p: string) => p.split("/").slice(-2).join("/").toLowerCase();
/** One entry, and what in it may be named. */
interface Inside {
  /** The cells that are whole in it, and their ids; none: one's own page doesn't say. */
  cells: { cell: CellEntry; ids: string[] | undefined }[];
  /** A page of a cell, a project or a library in it can't be read. */
  broken: boolean;
  /** Files that aren't at their place again, relative to the knowledge base. */
  missing: string[];
  /** Those of them in no cell of the entry: a file, a view or a folder out of something that stayed. */
  loose: string[];
  /** The ids of its loose pages and records and the names of what was deleted that holds no cell (a run that a plot shows). */
  called: string[];
  /** Whole views in it, as a cell's files name them: `views/spice`. "schematic" alone says nothing about which one is meant. */
  views: string[];
  /** The cells here that the entry was taken out of. */
  from: CellEntry[];
  /** What a library in it listed from another. */
  listed: Map<string, string>;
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
  const ids = loose.flatMap((f) => {
    const name = basename(f);
    if (/\.md$/i.test(f)) return idsSaid(readFileSync(join(old, f), "utf8"));
    return /\.jsonl?$/i.test(f) && !isPastInKb(f) && !COMMON.has(name.toLowerCase()) ? [name.replace(/\.jsonl?$/i, ""), ...idsIn(join(old, f))] : [];
  });
  const broken = loose.some((f) => /^(projects|libraries)\/.*\/README\.md$/i.test(f) && !idsOf(old, { dir: f.slice(0, -"/README.md".length), id: "" }));
  const called = [...(missing.length ? e.paths.filter((p) => !isView(p) && !cells.some(({ cell }) => inside(cell.dir, p))).map((p) => cellNameOf(p)) : []), ...ids].map((n) => n.toLowerCase());
  return { cells, broken, missing, loose, called, views: missing.length ? e.paths.filter(isView).map(viewOf) : [], from: here.filter((c) => e.paths.some((p) => low(p) !== low(c.dir) && inside(low(p), low(c.dir)))), listed: listedCells(old) };
}

/** Says of these entries whether something that is here now uses what is in it, or may. Made once for a look: it reads the whole knowledge base. */
async function usesIn(kb: string, entries: readonly TrashEntry[]): Promise<{ used: (e: TrashEntry) => boolean; stamp: string }> {
  const links = noLinks(), here = cellIndex(kb), dirs = new Set(here.map((c) => c.dir)), { files, whole, stamp } = await textsOf(kb, dirs);
  await collectLinks(kb, files, links, dirs);
  const { index } = await openZhinuKb(kb);
  const nodes = Object.values(index.nodes), refs = [...new Set([...links.ids, ...links.paths, ...nodes.flatMap((n) => n.links.flatMap((l) => l.to ?? []))])];
  const place = (library: string, cell: string) => low(`${LIBRARIES_DIR}/${library}/${libraryCellFolder(cell)}`);
  const places = new Set(here.map((c) => low(c.dir))), lists = listedCells(kb);
  const homes = (b: { library: string; cell: string }, by: Map<string, string>) => homesOf(b, by).map((l) => place(l, b.cell));
  // A library's cells that parts are bound to, or that another library lists, and that aren't here.
  const bound = [...links.bound.values(), ...[...lists].map(([k, library]) => ({ library, cell: k.slice(k.indexOf("/") + 1) }))];
  const nowhere = bound.filter((b) => !homes(b, lists).some((p) => places.has(p)));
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
    names: new Set(all.flatMap((x) => [...x.called, ...x.views, ...x.cells.flatMap(({ cell, ids }) => namesOf(cell, ids)), ...x.from.flatMap((c) => namesOf(c))])),
    files: new Set(all.flatMap((x) => x.loose.map((f) => low(basename(f))).filter((n) => !COMMON.has(n)))),
  });
  // Its own project's page names a cell as its main one, and is often called like it: that is no use of it. Any other field, a path or a link there is.
  const saysMore = (f: string, n: string) => {
    const rest = readFileSync(join(kb, f), "utf8").toLowerCase().replace(/^(main|title|id):.*$/gm, ""), name = low(n).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:[:/(\\["'\`,]\\s*|^\\s*- )${name}(?![\\w-])`, "m").test(rest);
  };
  const isNamed = (n: string, c: CellEntry) => !!named.get(n.toLowerCase())?.some((f) => !inside(f, c.dir) && (c.top !== "projects" || f !== `projects/${c.home}/README.md` || saysMore(f, n)));
  const ids = new Set(here.map((c) => c.id)), names = new Set(here.flatMap((c) => namesOf(c)));

  const uses = (e: TrashEntry): boolean => {
    const it = looked.get(e.id);
    if (!it) return looked.has(e.id) ? false : true; // no files: nothing is left to keep
    if (!whole || it.broken) return true;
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
    // Said in a cell: a page about all cells names them too.
    if (it.views.some((v) => named.get(v)?.some((f) => here.some((c) => inside(f, c.dir))))) return true;
    if (it.loose.some((f) => !isPastInKb(f, dirs)) && it.from.some((c) => namesOf(c).some((n) => isNamed(n, c)))) return true;
    const old = join(kb, TRASH_DIR, e.id, "files"), cells = it.cells.map((c) => c.cell);
    for (const { cell, ids: own } of it.cells) {
      if (!own) return true;
      // By its id: unless a cell here has that id. By another name: unless the same library's cell is here again, or for a project's, one of that name.
      if (own.some((id) => isNamed(id, cell) && !ids.has(id))) return true;
      if (namesOf(cell, []).some((n) => isNamed(n, cell) && (cell.top === "libraries" ? !homes({ library: cell.home, cell: cell.folder }, lists).some((p) => places.has(p)) : !names.has(n)))) return true;
    }
    const went = new Set(cells.map((c) => low(c.dir)));
    if (nowhere.some((b) => it.listed.has(`${b.library}/${b.cell}`) || homes(b, new Map([...it.listed, ...lists])).some((p) => went.has(p)))) return true;
    return refs.some((r) => findCellByRef(old, r, cells) && !findCellByRef(kb, r, here));
  };
  const used = (e: TrashEntry) => {
    try {
      return uses(e);
    } catch {
      return true; // it couldn't be looked at: it stays
    }
  };
  return { used, stamp };
}
const cellDirs = (kb: string): ReadonlySet<string> => new Set(cellIndex(kb).map((c) => c.dir));
/** The files in which something may be used: not the past, the chats, nor what Qixi keeps for itself, but for the kept versions of shared parts. `whole`: every folder could be listed. `stamp`: another one when a file came, went or changed. */
async function textsOf(kb: string, cells: ReadonlySet<string>): Promise<{ files: Walked["files"]; whole: boolean; stamp: string }> {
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
  const stamp = createHash("sha256");
  for (const f of files) stamp.update(`${f.path}|${f.size}|${lstatSync(join(kb, f.path), { throwIfNoEntry: false })?.mtimeMs}\n`);
  return { files, whole, stamp: stamp.digest("hex") };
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
    const look = due.length ? await usesIn(kb, due.flatMap((n) => entryIn(trash, n) ?? [])) : undefined;
    // Reading takes a while: what somebody saved meanwhile may use one of these.
    const still = !!look && look.stamp === (await textsOf(kb, cellDirs(kb))).stamp;
    if (look && !still) next = Math.min(next, ms + SOON_MS);
    for (const n of still ? due : []) {
      // Read again: it may have been restored meanwhile. From here to the new name nothing waits.
      const e = entryIn(trash, n);
      if (!e || e.restored || dates(e.at) !== "due") continue;
      if (look!.used(e)) {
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
    if (typeof alone === "number") next = Math.min(next, ms + alone);
    else attempt(() => void (erased += chats(dir, isDue, alone)));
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
/** Their pictures whose names are written nowhere else: on no page, and in no other chat, also where a line of it can't be read. A number: it couldn't be told, try again after so long (ms). */
async function picturesAlone(kb: string, dir: string, due: (at: unknown) => boolean): Promise<ReadonlySet<string> | number> {
  const d = dueChats(dir, due);
  if (!d?.pictures.size) return new Set();
  const { files, whole, stamp } = await textsOf(kb, cellDirs(kb));
  if (!whole) return AGAIN_MS;
  const gone = new Set(d.files.map((n) => `${CHAT_DIR}/trash/${n}`));
  const paths = [...files, ...(await walk(kb, CHAT_DIR)).files].map((f) => f.path).filter((p) => !gone.has(p) && !p.startsWith(`${CHAT_DIR}/attachments/`));
  const named = await namedIn(kb, paths, { names: new Set(), files: new Set([...d.pictures].map((p) => basename(p).toLowerCase())) });
  if (stamp !== (await textsOf(kb, cellDirs(kb))).stamp) return SOON_MS;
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
