/** Making a project's file (Qixi Q0063): what goes along, what stays behind and is said. Changes nothing in the knowledge base. */
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  BUYING_FILE, parseCellInk, PROJECT_COPY_EXT, PROJECT_COPY_FORMAT, PROJECT_COPY_LIMITS, PROJECT_COPY_MANIFEST, PROJECT_COPY_SCHEMA_VERSION, type ProjectCopyManifest, SCHEMA_VERSION,
  GENERIC_LIBRARY, KICAD_LIBRARY, LIBRARY_LINKS_FILE, PUBLIC_LIBRARIES, publicLibrary, STANDARD_HARDWARE_LIBRARY,
} from "@zhinu/core";
import { bareCellPath, cellKeyOf, CELL_PRODUCTION_DIR, CHAT_DIR, type ChatCellRef, CHAT_INK_DIR, KB_CONFIG_PATH, libraryCellFolder, readKbConfig, TECHNOLOGIES_DIR } from "@zhinu/kb";
import { type CellEntry, cellIndex, findCellByRef, listProjects } from "@zhinu/kb-host";
import { readExchanges, readIndex, shownIn } from "../chat-folder.ts";
import { isOf, type Named } from "../access/store.ts";
import { ArchiveWriter, doubled, nameProblem, sameName, sha256 } from "./archive.ts";
import { tooMuchText, type Walked, walk } from "./files.ts";
import { withoutOwn, withoutPlaces } from "./places.ts";
import { collectLinks, homesOf, listedCells, noLinks } from "./links.ts";
import { keptFolder, keptVersions } from "../shared-library/versions.ts";

/** What is never in a file, whatever is in the project's folder. */
export const NEVER = "AI keys, sign-in data, invites, settings and other projects: never part of a project file";

/** Libraries every Qixi has. */
const BUILT_IN = new Set([GENERIC_LIBRARY, KICAD_LIBRARY, STANDARD_HARDWARE_LIBRARY]);

const some = (names: string[], n = 5) => `${names.slice(0, n).join(", ")}${names.length > n ? ` and ${names.length - n} more` : ""}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The day by this computer's clock, for the file's name: in UTC an evening's file would carry tomorrow's date. */
const localDay = (at: string) => {
  const d = new Date(at), two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

export interface Packed {
  name: string;
  bytes: number;
  files: number;
  cells: number;
  libraryParts: number;
  leftOut: string[];
}

export interface PackAsk {
  kb: string;
  project: string;
  chats: boolean;
  /** Only this person's chats are theirs to send (undefined: a Qixi without sign-in). */
  chatsOf?: Named | undefined;
  by: string;
  at: string;
  /** The file to write; it must not be there. */
  out: string;
}

/** Whether a cell a chat touched is one of `mine` (ids and folder names; a chat's line has `my/<folder>` or a cell id). */
const isMine = (x: ChatCellRef, mine: ReadonlySet<string>) => [x.folder, x.id, x.id?.replace(/^my\//, "")].some((n) => n !== undefined && mine.has(n));

export async function packProject(ask: PackAsk): Promise<Packed> {
  const { kb } = ask;
  const project = listProjects(kb).find((p) => p.folder === ask.project);
  if (!project) throw new Error(`No project ${ask.project} here`);
  const top = `projects/${project.folder}`;
  const index = cellIndex(kb);
  const mine = index.filter((c) => c.top === "projects" && c.home === project.folder);
  const leftOut: string[] = [];

  const roots = [top];
  const seen: Walked[] = [await walk(kb, top)];
  const links = noLinks();

  // Library parts, and the parts those use, until nothing new is named.
  const parts = new Map<string, CellEntry>(), others = new Map<string, CellEntry>(), technologies = new Set<string>();
  /** Files that go along under another path than they have here. */
  const from = new Map<string, string>();
  const dirs = new Set(index.map((c) => c.dir));
  await collectLinks(kb, seen[0]!.files, links, dirs);
  const libraryCells = new Map(index.filter((c) => c.top === "libraries").map((c) => [sameName(bareCellPath(c.dir)), c]));
  /** What each library lists from another, and which of those this project uses; the parts bound to that aren't here. */
  const lists = listedCells(kb), listedHere = new Map<string, Set<string>>(), gone = new Set<string>();
  for (let again = true; again; ) {
    again = false;
    const named = [...links.ids, ...links.paths].map((ref) => findCellByRef(kb, ref, index));
    for (const b of links.bound.values()) {
      const at = homesOf(b, lists).map((l) => libraryCells.get(sameName(`libraries/${l}/${libraryCellFolder(b.cell)}`))).find((c) => c);
      named.push(at);
      // Listed there from another library: that line of its list goes along, or the part isn't found under this name.
      if (at && at.home !== b.library && lists.get(`${b.library}/${b.cell}`) === at.home) listedHere.set(b.library, (listedHere.get(b.library) ?? new Set()).add(b.cell));
      if (!at && !BUILT_IN.has(b.library) && (publicLibrary(b.library) || existsSync(join(kb, "libraries", b.library)))) gone.add(`${b.cell} (${b.library})`);
    }
    for (const c of named) {
      if (!c || parts.has(c.dir)) continue;
      if (c.top !== "libraries") {
        if (c.home !== project.folder) others.set(c.dir, c);
        continue;
      }
      parts.set(c.dir, c);
      // A shared part goes along in the version this project was made with (Q0573), in the part's usual place.
      // One that moved between the public libraries may be bound under either name.
      const all = (publicLibrary(c.home) ? PUBLIC_LIBRARIES.map((l) => l.name) : [c.home]).flatMap((l) => [...(links.versions.get(`${l}/${c.folder}`) ?? [])]), used = all.length ? new Set(all) : undefined, version = publicLibrary(c.home) && used ? Math.max(...used) : undefined;
      const kept = version !== undefined && keptVersions(kb, c.folder).includes(version) ? `${keptFolder(c.folder, version)}/${c.folder}` : undefined;
      if (used && used.size > 1) leftOut.push(`${c.title} in version ${[...used].filter((v) => v !== version).sort((a, b) => a - b).join(", ")}: a file holds one version of a part, here ${version}`);
      const w = await walk(kb, kept ?? c.dir);
      if (kept) w.files = w.files.map((f) => {
        const path = `${c.dir}${f.path.slice(kept.length)}`;
        from.set(path, f.path);
        return { ...f, path };
      });
      seen.push(w);
      roots.push(c.dir);
      await collectLinks(kb, kept ? w.files.map((f) => ({ ...f, path: from.get(f.path)! })) : w.files, links);
      again = true;
    }
  }
  for (const id of links.technologies) if (/^[^/\\.][^/\\]*$/.test(id) && existsSync(join(kb, TECHNOLOGIES_DIR, id)) && !technologies.has(id)) {
    technologies.add(id);
    seen.push(await walk(kb, `${TECHNOLOGIES_DIR}/${id}`));
  }

  const files = new Map<string, number>(seen.flatMap((w) => w.files.map((f) => [f.path, f.size] as const)));
  // Each library's page, and the 3D files a part keeps in its library's own folder.
  for (const lib of new Set([...[...parts.values()].map((c) => c.home), ...listedHere.keys()])) {
    const all = (await walk(kb, `libraries/${lib}`)).files;
    for (const f of all) if (f.path === `libraries/${lib}/README.md` || links.stored.has(f.path.slice(`libraries/${lib}/`.length))) files.set(f.path, f.size);
  }

  const made = new Map([...listedHere].map(([lib, names]) => {
    const path = `libraries/${lib}/${LIBRARY_LINKS_FILE}`, d = JSON.parse(readFileSync(join(kb, path), "utf8")) as { cells: { name: string }[] };
    return [path, Buffer.from(`${JSON.stringify({ ...d, cells: d.cells.filter((c) => names.has(c.name)) }, null, 2)}\n`)] as const;
  }));
  for (const [path, data] of made) files.set(path, data.length);
  if (gone.size) leftOut.push(`Library parts this project names that aren't here: ${some([...gone])}`);

  // Chats and drawings: asked for, and about nothing but this project.
  const mineIds = new Set(mine.flatMap((c) => [c.id, c.folder]));
  const chatDir = join(kb, CHAT_DIR);
  const chats = existsSync(join(chatDir, "index.json")) ? readIndex(chatDir).chats.filter((c) => !c.trashed) : [];
  const about = chats.filter((c) => c.cells?.some((x) => isMine(x, mineIds)));
  const taken = about.filter((c) => (ask.chatsOf === undefined || isOf(c, ask.chatsOf)) && c.file === `chats/${c.id}.jsonl` && c.cells!.every((x) => isMine(x, mineIds)));
  const ink = (await walk(kb, CHAT_INK_DIR)).files.filter((f) => {
    if (!f.path.endsWith(".json")) return false;
    const item = parseCellInk(readFileSync(join(kb, f.path), "utf8"))?.item;
    return typeof item === "string" && mine.some((c) => item === cellKeyOf(c.dir));
  });
  let chatIndex: string | undefined;
  if (ask.chats) {
    const all = new Map((await walk(kb, CHAT_DIR)).files.map((f) => [f.path, f.size]));
    for (const f of ink) files.set(f.path, f.size);
    for (const c of taken) {
      const wanted = [c.file, ...readExchanges(join(chatDir, c.file)).flatMap((x) => shownIn(x).flatMap((a) => (a.image ? [a.image] : [])))];
      for (const w of wanted) {
        const size = all.get(`${CHAT_DIR}/${w}`);
        if (size !== undefined) files.set(`${CHAT_DIR}/${w}`, size);
      }
    }
    if (taken.length) chatIndex = `${JSON.stringify({ schemaVersion: readIndex(chatDir).schemaVersion, chats: taken.map(({ person: _here, ...c }) => c) }, null, 2)}\n`;
    const others = ask.chatsOf === undefined ? 0 : about.filter((c) => !isOf(c, ask.chatsOf!)).length;
    if (others) leftOut.push(`${plural(others, "chat")} of other people`);
    const mixed = about.length - taken.length - others;
    if (mixed) leftOut.push(`${plural(mixed, "chat")} that ${mixed === 1 ? "is" : "are"} also about other cells, or from before chats had files of their own`);
  } else if (about.length || ink.length) leftOut.push(`${[about.length ? plural(about.length, "chat") : "", ink.length ? `the drawings on ${plural(new Set(ink.map((f) => basename(f.path).split("--")[0])).size, "cell")}` : ""].filter(Boolean).join(" and ")}: tick them to send them too`);

  // Names another system can't hold, and what a file may not hold at all.
  const odd = [...files.keys()].filter((p) => nameProblem(p));
  for (const p of odd) files.delete(p);
  for (let twice = doubled(files.keys()); twice; twice = doubled(files.keys())) {
    odd.push(twice);
    const key = [...files.keys()].reverse().find((p) => sameName(p) === sameName(twice!)) ?? twice;
    files.delete(key);
  }
  if (odd.length) leftOut.push(`Files whose names don't work on every computer: ${some(odd.map((p) => p.replace(`${top}/`, "")))}`);

  const all = seen.reduce((a, w) => ({ derived: a.derived + w.derived, hidden: [...a.hidden, ...w.hidden], links: [...a.links, ...w.links], agentText: [...a.agentText, ...w.agentText] }), { derived: 0, hidden: [] as string[], links: [] as string[], agentText: [] as string[] });
  if (others.size) leftOut.push(`Cells of other projects this one uses, by link only: ${some([...others.values()].map((c) => `${c.title} (${c.home})`))}`);
  if (all.links.length) leftOut.push(`Links to other places on the disk: ${some(all.links.map((p) => p.replace(`${top}/`, "")))}`);
  if (all.hidden.length) leftOut.push(`${plural(all.hidden.length, "hidden file or folder", "hidden files or folders")}`);
  if (all.agentText.length) leftOut.push(`Instructions for AI agents (${some([...new Set(all.agentText.map((p) => basename(p)))])}): they belong to this knowledge base`);
  if (all.derived) leftOut.push("What Qixi can make again: netlists, previews, exports");
  if ([...files.keys()].some((p) => p.endsWith(`/${CELL_PRODUCTION_DIR}/${BUYING_FILE}`))) leftOut.push("What you have, ordered and chose to buy: how many are built and how boards are ordered go along");
  leftOut.push("The name of this computer's folders in what simulation runs left");
  leftOut.push(NEVER);

  const L = PROJECT_COPY_LIMITS;
  const total = [...files.values()].reduce((a, b) => a + b, 0);
  const largest = [...files].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([p, n]) => `${p} (${Math.round(n / 1024 / 1024)} MB)`).join(", ");
  if (files.size > L.files) throw new Error(`The project has ${files.size} files; a project file can hold ${L.files}. Delete old simulation runs you don't need, then make it again`);
  if (total > L.unpackedBytes || [...files.values()].some((n) => n > L.fileBytes)) throw new Error(`The project is too large for a project file (${Math.round(total / 1024 / 1024)} MB; at most ${L.unpackedBytes / 1024 / 1024} MB, and ${L.fileBytes / 1024 / 1024} MB for one file). The largest: ${largest}`);

  const config = JSON.parse(readFileSync(join(kb, KB_CONFIG_PATH), "utf8")) as Record<string, unknown>;
  const steps = Object.fromEntries(Object.entries(config).filter((e): e is [string, string[]] => /^kbV\d+Steps$/.test(e[0]) && Array.isArray(e[1]) && e[1].every((s) => typeof s === "string")));
  const manifest: ProjectCopyManifest = {
    format: PROJECT_COPY_FORMAT, schemaVersion: PROJECT_COPY_SCHEMA_VERSION, kbSchemaVersion: readKbConfig(JSON.stringify(config)).kbSchemaVersion, kbSteps: steps, designSchemaVersion: SCHEMA_VERSION,
    project: { folder: project.folder, id: project.id, title: project.title }, sentBy: ask.by, sentAt: ask.at, leftOut, files: {},
  };
  const w = await ArchiveWriter.create(ask.out), spent = { parts: 0, heads: 0 };
  try {
    // Each file is read once, so what is hashed is what is sent, even when someone saves meanwhile.
    for (const p of [...files.keys()].sort()) {
      const own = withoutOwn(p, made.get(p) ?? (await readFile(join(kb, from.get(p) ?? p))));
      if (!own) continue; // a buying file that can't be read could hold what somebody has: it stays here
      const data = withoutPlaces(p, own, kb);
      if (data.length > L.fileBytes) throw new Error(`${p} grew past ${L.fileBytes / 1024 / 1024} MB while it was read`);
      const much = tooMuchText(p, data, spent);
      if (much) throw new Error(`${p} can't go in a project file: ${much}, so no other Qixi would take it in. Move it out of the project, then make the file again`);
      manifest.files[p] = { sha256: await sha256(data), size: data.length };
      await w.add(`kb/${p}`, data);
    }
    if (chatIndex !== undefined) {
      const data = Buffer.from(chatIndex), p = `${CHAT_DIR}/index.json`;
      manifest.files[p] = { sha256: await sha256(data), size: data.length };
      await w.add(`kb/${p}`, data);
    }
    await w.add(PROJECT_COPY_MANIFEST, Buffer.from(`${JSON.stringify(manifest, null, 1)}\n`));
    await w.close();
  } catch (e) {
    await w.abort();
    throw e;
  }
  return { name: `${project.folder.replace(/[^A-Za-z0-9._-]+/g, "-") || "project"}-${localDay(ask.at)}${PROJECT_COPY_EXT}`, bytes: w.bytes, files: Object.keys(manifest.files).length, cells: mine.length, libraryParts: parts.size, leftOut };
}
