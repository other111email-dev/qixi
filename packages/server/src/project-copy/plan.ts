/** What a project file would write here (Qixi Q0063): each cell, library part and technology against what is here. Writes nothing here. */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { type CopyChoice, type CopyItem, type CopyPlan, type CopyState, LIBRARY_LINKS_FILE, parseCellInk, simFileRisks } from "@zhinu/core";
import { cellFolderOf, cellNameOf, CHAT_DIR, CHAT_INK_DIR, extractFile, isIgnored, libraryCellFolder, MODEL_FILE_RE, TECHNOLOGIES_DIR } from "@zhinu/kb";
import { type CellEntry, cellIndex, invalidateCellIndex, isInside, listProjects, rewritePaths } from "@zhinu/kb-host";
import { checkEditorParams } from "../access/methods.ts";
import { isChatId, readIndex } from "../chat-folder.ts";
import { nameTaken } from "../workspace.ts";
import { refuseFile, sameName } from "./archive.ts";
import { withoutOwn, withoutPlaces } from "./places.ts";
import { homesOf, listedCells } from "./links.ts";
import { lookOf, thereIs } from "./swap.ts";
import { mayHoldVerdicts, withoutMarks } from "./verdicts.ts";
import { isLines, isPage, isPast, isPastInKb, walk } from "./files.ts";
import { plainWords, type Unpacked } from "./unpack.ts";

export interface Staged {
  item: CopyItem;
  /** Its folder in the unpacked file, and the one here it is compared with. */
  from: string;
  here?: string;
  cell?: CellEntry;
  /** How it looked here, taken before it was read (swap.ts `lookOf`): what is replaced must still look so. */
  look?: string;
  /** Loose files of the project, or files beside a library's parts (relative to the knowledge base), and how those here looked. */
  files?: string[];
  looks?: Map<string, string>;
}
export interface Planned {
  plan: CopyPlan;
  staged: Staged[];
  /** The project's folder here (it is renamed to this in the unpacked file too). */
  folder: string;
}

const TEXT = /\.(json|jsonl|md|ya?ml|txt)$/i;
const VERILOG = /\.(v|sv|vh|svh)$/i;
const MAX_TEXT = 32 * 1024 * 1024;

/** Rename a folder in the unpacked file, and the paths its files say (never its history, `isPastInKb`: that stays as written). */
export async function renameStaged(kb: string, from: string, to: string): Promise<void> {
  if (from === to) return;
  await mkdir(dirname(join(kb, to)), { recursive: true });
  await rename(join(kb, from), join(kb, to));
  const w = await walk(kb);
  for (const f of w.files) {
    if (f.path.startsWith("_kb/") || !TEXT.test(f.path) || isPastInKb(f.path) || f.size > MAX_TEXT) continue;
    const text = await readFile(join(kb, f.path), "utf8"), next = rewritePaths(text, new Map([[from, to]]));
    if (next !== text) await writeFile(join(kb, f.path), next);
  }
  invalidateCellIndex(kb);
}

export const free = (base: string, taken: (name: string) => boolean): string => {
  if (!taken(base)) return base;
  for (let i = 2; ; i++) if (!taken(`${base}-${i}`)) return `${base}-${i}`;
};

/** A line this feature wrote in a cell's history when it came in. */
export const COPIED = "copiedIn";
const isRecord = (line: string) => {
  if (!line.includes(`"${COPIED}"`)) return false;
  try {
    return COPIED in (JSON.parse(line) as object);
  } catch {
    return false;
  }
};

/**
 * What a copy inside one server says on its project's page (Q0142, after Q0111 "No surprises"): that it is one, and of what. Between
 * these lines, so that the page still counts as the same as the original's, and a copy of a copy says both.
 */
const COPY_START = "<!-- qixi: a copy -->", COPY_END = "<!-- qixi: a copy, end -->";
const COPY_NOTE = new RegExp(`\\n*${COPY_START}[\\s\\S]*?${COPY_END}\\n*`, "g");
export const withoutCopyNote = (page: string): string => page.replace(COPY_NOTE, "\n\n");
/** The page with the note under its title. */
export function withCopyNote(page: string, line: string): string {
  const before = new RegExp(`${COPY_START}\\n([\\s\\S]*?)\\n${COPY_END}`).exec(page)?.[1], rest = withoutCopyNote(page).trimEnd();
  const block = `${COPY_START}\n${line}${before ? `\n${before}` : ""}\n${COPY_END}`, title = /^(?:---\n[\s\S]*?\n---\n+)?(?:# [^\n]*(?:\n|$))?/.exec(rest)![0];
  const under = rest.slice(title.length).trimStart();
  return `${title.trimEnd()}\n\n${block}\n${under ? `\n${under}\n` : ""}`.trimStart();
}

/** Digests of a cell's files. Left out: who may run its simulations (each Qixi's own), and the lines written when it was copied in. */
async function digests(root: string, dir: string, own?: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const f of (await walk(join(root, dir))).files) {
    if (f.path === "views/simulation/sims.json") continue;
    const h = createHash("sha256");
    if (/^history\/[^/]+\.jsonl$/.test(f.path)) {
      const rest = (await readFile(join(root, dir, f.path), "utf8")).split("\n").filter((l) => l.trim() && !isRecord(l));
      if (!rest.length) continue;
      h.update(rest.join("\n"));
    } else {
      const data = withoutOwn(`${dir}/${f.path}`, await readFile(join(root, dir, f.path)));
      if (!data) continue;
      // As the file going out has it: verdicts without where they came from, runs without this computer's folders.
      if (f.size <= MAX_TEXT && mayHoldVerdicts(f.path) && !isPast(f.path)) h.update(withoutMarks(f.path, data.toString("utf8")));
      else h.update(own !== undefined ? withoutPlaces(`${dir}/${f.path}`, data, own) : data);
    }
    out.set(f.path, h.digest("hex"));
  }
  return out;
}

interface Compared { state: "same" | "different"; counts: { added: number; changed: number; onlyHere: number }; names: string[]; digest: string }
function compare(theirs: Map<string, string>, mine: Map<string, string>): Compared {
  const added = [...theirs.keys()].filter((k) => !mine.has(k)), changed = [...theirs].filter(([k, v]) => mine.has(k) && mine.get(k) !== v).map(([k]) => k), onlyHere = [...mine.keys()].filter((k) => !theirs.has(k));
  const digest = createHash("sha256").update(JSON.stringify([...mine].sort())).digest("hex");
  return { state: added.length || changed.length || onlyHere.length ? "different" : "same", counts: { added: added.length, changed: changed.length, onlyHere: onlyHere.length }, names: [...changed, ...added, ...onlyHere].slice(0, 12), digest };
}

/** What the index calls an entry, or a file, that gives no kind of its own (kb extract.ts). */
const NO_KIND = new Set(["entry", "data"]);
/** Above this the index doesn't read a text's records (kb build.ts, maxTextBytes). */
const MAX_INDEXED = 4 * 1024 * 1024;
/**
 * The records in a cell whose ids must be the only ones in the knowledge base, by id, with the file each is in: a 3D
 * view's, an assembly's, knowledge, built units. Asked of the index's own reader, so a new kind of file is in it. Read as
 * if the cell were in `as`, since some ids carry their file's path. Not the cell's own id (Keep both gives a new one) nor
 * its past, which nobody writes to. Nor an entry without a kind (a simulation in sims.json has a uuid, and the index
 * lists it): only a record with a kind is written by the rule of one id (kb write.ts, planWrite), so it stops no edit.
 */
async function recordIds(root: string, dir: string, as: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const f of (await walk(join(root, dir))).files) {
    const path = `${as}/${f.path}`;
    if (f.path === "README.md" || isPast(f.path) || isIgnored(path) || f.size > MAX_INDEXED || !(isPage(f.path) || isLines(f.path) || /\.json$/i.test(f.path))) continue;
    for (const n of extractFile({ path, size: f.size, stamp: "" }, await readFile(join(root, dir, f.path), "utf8")).nodes) if (n.explicitId && !NO_KIND.has(n.kind)) out.set(n.id, f.path);
  }
  return out;
}
/** Why the file's cell can't stand beside the one here: both have records of the same id, and the index takes only the first, so one of the two could no longer be edited. */
async function notBeside(theirs: string, from: string, kb: string, here: string): Promise<string | undefined> {
  const mine = await recordIds(kb, here, "projects/a/mine"), same = [...await recordIds(theirs, from, "projects/a/theirs")].filter(([id]) => mine.has(id));
  if (!same.length) return undefined;
  const files = [...new Set(same.map(([, f]) => plainWords(f)))];
  return `Keeping both isn't possible yet: records inside (in ${files.slice(0, 3).join(", ")}${files.length > 3 ? ` and ${files.length - 3} more` : ""}) have the same ids as yours, and with both here one of the two could no longer be edited`;
}

/** The lines of a cell's histories, to say which side went on from the other. */
async function pastLines(root: string, dir: string): Promise<Set<string>> {
  const out = new Set<string>();
  for (const f of (await walk(join(root, dir))).files) {
    if (!/(^|\/)history\/[^/]+\.jsonl$/.test(f.path) || f.size > MAX_TEXT) continue;
    for (const l of (await readFile(join(root, dir, f.path), "utf8")).split("\n")) if (l.trim() && !isRecord(l)) out.add(createHash("sha256").update(l).digest("base64"));
  }
  return out;
}
function whichIsLater(theirs: Set<string>, mine: Set<string>): string {
  const theyHaveMore = [...theirs].some((l) => !mine.has(l)), iHaveMore = [...mine].some((l) => !theirs.has(l));
  if (theyHaveMore && !iHaveMore) return "The file's goes on from yours: its history has everything yours has, and more.";
  if (iHaveMore && !theyHaveMore) return "Yours goes on from the file's: its history has everything the file's has, and more.";
  if (theyHaveMore && iHaveMore) return "Both were changed since they were the same.";
  return "Their histories are the same, so something was changed outside Qixi, or by a part of Qixi that keeps no history.";
}

/** A run's frozen test file, which Restore puts back (the decks below points/ are made by Qixi and only read). */
const RUN_TEST = /^views\/simulation\/(?:runs|scratch)\/([^/]+)\/[^/]+\.cir$/;
/** What in a cell reaches outside it when it is simulated, for the owner to read before: nothing of it runs by being here. */
async function reach(root: string, dir: string, title: string, only?: readonly string[]): Promise<string[]> {
  const say: string[] = [];
  const runs = new Set<string>();
  for (const f of (await walk(join(root, dir))).files) {
    if (only && !only.includes(f.path)) continue;
    const at = join(root, dir, f.path), test = RUN_TEST.exec(f.path);
    if (test && f.size <= MAX_TEXT && simFileRisks(await readFile(at, "utf8")).length) runs.add(test[1]!);
    if (isPast(f.path) || f.size > MAX_TEXT) continue;
    if (MODEL_FILE_RE.test(f.path) && !f.path.endsWith(".txt")) {
      const risks = simFileRisks(await readFile(at, "utf8"));
      if (!risks.length) continue;
      say.push(`${title}: ${basename(f.path)} has lines that reach outside the simulation (line ${risks[0]!.line + 1}: ${risks[0]!.why})`);
    } else if (VERILOG.test(f.path)) say.push(`${title}: ${basename(f.path)} is Verilog, a program: it runs only after you allow it here`);
    else if (isLines(f.path) || /\.json$/i.test(f.path)) {
      const text = await readFile(at, "utf8");
      for (const part of isLines(f.path) ? text.split("\n") : [text]) {
        // A letter can be written as its number (\\u002e), so such a line is read too.
        if (!part.includes("Sim.Library") && !/\.(inc|lib)|\\u/i.test(part)) continue;
        try {
          checkEditorParams(JSON.parse(part));
        } catch (e) {
          if (e instanceof SyntaxError) continue;
          say.push(`${title}: ${basename(f.path)} names a file outside the cell's folder, which isn't in this file. Look at it before you simulate`);
          break;
        }
      }
    }
  }
  if (runs.size) say.push(`${title}: ${runs.size} simulation run${runs.size === 1 ? "" : "s"} (${[...runs].slice(0, 3).join(", ")}) kept test files with lines that reach outside the simulation`);
  return say.slice(0, 6);
}

/** Refuse when a folder here is a link that leads out of the knowledge base: what is written must stay in it. */
export function staysInside(kb: string, rel: string): void {
  let at = join(kb, rel);
  while (!existsSync(at)) at = dirname(at);
  const root = realpathSync(kb);
  if (!isInside(realpathSync(at), root, { orSame: true })) refuseFile(`${rel} here is a link to a folder outside the knowledge base`);
}

export async function planProject(kb: string, un: Unpacked, o: { id: string; stopped?: () => boolean }): Promise<Planned> {
  invalidateCellIndex(kb);
  const there = listProjects(un.kb), first = there.find((p) => p.id === un.manifest.project.id) ?? there.find((p) => p.folder === un.manifest.project.folder) ?? there[0];
  if (!first || there.length !== 1) return refuseFile("there is no single project in it");
  // The same project here (by its id, whatever its folder is called), else a free folder name.
  // A cell that stands by itself under projects/ (Qixi Q0577) is taken in as one: no folder is made for it.
  const mine = listProjects(kb), lone = !!first.lone, same = mine.find((p) => p.id === first.id && !!p.lone === lone);
  let folder = lone ? first.folder : same?.folder ?? free(first.folder, (n) => mine.some((p) => sameName(p.folder) === sameName(n)) || existsSync(join(kb, "projects", n)));
  await renameStaged(un.kb, `projects/${first.folder}`, `projects/${folder}`);
  const top = lone ? "projects" : `projects/${folder}`;
  staysInside(kb, top);

  const here = cellIndex(kb), staged: Staged[] = [], stamp: unknown[] = [], warnings = [...un.warnings];
  const goOn = () => (o.stopped?.() ? refuseFile("you stopped it") : undefined);
  const add = async (s: Omit<Staged, "item"> & { kind: CopyItem["kind"]; key: string; title: string; path: string; elsewhere?: string; taken?: boolean; otherName?: string; note?: string }) => {
    goOn();
    let state: CopyState = "new", compared: Compared | undefined, look: string | undefined, stays: string[] = [], choices: CopyChoice[] = ["add", "leave"], note = s.note;
    if (s.here !== undefined) {
      staysInside(kb, s.here);
      look = lookOf(join(kb, s.here));
      compared = compare(await digests(un.kb, s.from), await digests(kb, s.here, kb));
      const w = await walk(kb, s.here);
      stays = [...w.hidden, ...w.links, ...w.agentText].map((p) => plainWords(p.slice(s.here!.length + 1)));
      state = compared.state;
      choices = state === "same" ? [] : s.kind === "cell" ? ["mine", "theirs", "both"] : ["mine", "theirs"];
      if (state === "different" && s.kind === "cell") note = whichIsLater(await pastLines(un.kb, s.from), await pastLines(kb, s.here));
      if (state === "different" && stays.length) note = [note, `Not compared, and only in yours: ${stays.slice(0, 5).join(", ")}${stays.length > 5 ? ` and ${stays.length - 5} more` : ""}. Taking theirs moves ${stays.length === 1 ? "it" : "them"} to the trash with your version`].filter(Boolean).join(" ");
    } else if (s.elsewhere) {
      state = "elsewhere";
      choices = s.kind === "cell" ? ["mine", "both"] : [];
      note = `It is here already, as ${s.elsewhere}`;
    }
    if (choices.includes("both")) {
      const why = await notBeside(un.kb, s.from, kb, (s.here ?? s.elsewhere)!);
      if (why) {
        choices = choices.filter((c) => c !== "both"); // take.ts refuses what isn't among the choices
        note = [note, why].filter(Boolean).join(". ").replace(/\.\. /g, ". ");
      }
    }
    const item: CopyItem = {
      key: s.key, kind: s.kind, title: s.title, path: s.path, state, choices,
      ...(compared && state === "different" ? { counts: compared.counts, names: compared.names } : {}), ...(s.otherName && choices.includes("both") ? { otherName: s.otherName } : {}), ...(note ? { note } : {}),
    };
    staged.push({ item, from: s.from, ...(s.here !== undefined ? { here: s.here, look: look! } : {}), ...(s.cell ? { cell: s.cell } : {}) });
    stamp.push([item.key, item.state, item.path, item.choices, compared?.digest, stays]);
  };

  // The project's cells, by id.
  for (const c0 of cellIndex(un.kb).filter((c) => c.top === "projects")) {
    const have = here.find((h) => h.id === c0.id), inProject = have && have.top === "projects" && (lone ? have.dir === `projects/${have.home}` : have.home === folder);
    let c = c0;
    if (inProject && have.dir !== c0.dir && !existsSync(join(un.kb, have.dir))) {
      // The same cell under another folder name here: compared, and taken in, under the name here.
      await renameStaged(un.kb, c0.dir, have.dir);
      c = { ...c0, dir: have.dir, folder: have.folder };
    }
    const taken = (n: string) => nameTaken(kb, n) || here.some((h) => sameName(h.folder) === sameName(n)) || cellIndex(un.kb).some((x) => x.dir !== c.dir && sameName(x.folder) === sameName(n));
    const name = inProject ? c.folder : free(c.folder, (n) => (n === c.folder ? nameTaken(kb, n) || here.some((h) => sameName(h.folder) === sameName(n)) : taken(n)));
    const title = plainWords(c.title) || c.folder;
    warnings.push(...(await reach(un.kb, c.dir, title)));
    if (lone) folder = have ? have.home : name === c.folder ? c.home : cellFolderOf(name);
    await add({
      kind: "cell", key: `cell:${c.id}`, title, from: c.dir, cell: c, path: have ? have.dir : name === c.folder ? c.dir : `${dirname(c.dir)}/${cellFolderOf(name)}`,
      ...(inProject ? { here: have.dir } : have ? { elsewhere: have.dir } : {}),
      ...(have ? { otherName: free(`${c.folder}-2`, taken) } : name !== c.folder ? { note: `Another cell here is called ${c.folder}, so this one becomes ${name}` } : {}),
    });
  }

  // The project's own page and loose files.
  const cells = cellIndex(un.kb).filter((c) => c.top === "projects").map((c) => c.dir), cellsHere = here.filter((c) => c.home === folder && c.top === "projects").map((c) => sameName(c.dir));
  const loose = lone ? [] : (await walk(un.kb, top)).files.map((f) => f.path).filter((p) => !cells.some((d) => p.startsWith(`${d}/`)));
  // A loose folder with a cell's name here would add files to that cell without saying so.
  const ok = loose.filter((p) => !cellsHere.some((d) => sameName(p).startsWith(`${d}/`)));
  if (ok.length < loose.length) warnings.push(`${loose.length - ok.length} loose files are left out: their folder is a cell here`);
  const others = ok.filter((p) => p !== `${top}/README.md`).map((p) => plainWords(p.slice(top.length + 1)));
  const named = `${others.slice(0, 8).join(", ")}${others.length > 8 ? ` and ${others.length - 8} more` : ""}`;
  if (ok.length) {
    const loose1 = async (p: string) => { const raw = await readFile(p), b = p.endsWith(`${top}/README.md`) && raw.length <= MAX_TEXT ? Buffer.from(withoutCopyNote(raw.toString("utf8")).replace(/\n{3,}/g, "\n\n").trimEnd()) : raw; return mayHoldVerdicts(p) && b.length <= MAX_TEXT ? withoutMarks(p, b.toString("utf8")) : b; };
    const read = async (root: string) => new Map(await Promise.all(ok.filter((p) => existsSync(join(root, p))).map(async (p) => [p.slice(top.length + 1), createHash("sha256").update(await loose1(join(root, p))).digest("hex")] as const)));
    const looks = new Map(ok.filter((p) => existsSync(join(kb, p))).map((p) => [p, lookOf(join(kb, p))]));
    const cmp = same ? compare(await read(un.kb), await read(kb)) : undefined;
    const item: CopyItem = {
      key: "project", kind: "project", title: `${plainWords(first.title) || folder}: the project's page${ok.length > 1 ? ` and ${ok.length - 1} other file${ok.length > 2 ? "s" : ""}` : ""}`, path: top, state: cmp?.state ?? "new",
      choices: !cmp ? ["add"] : cmp.state === "same" ? [] : ["mine", "theirs"], ...(cmp?.state === "different" ? { counts: cmp.counts, names: cmp.names } : {}),
      ...(others.length ? { note: `Beside its page: ${named}` } : {}),
    };
    staged.unshift({ item, from: top, files: ok, looks });
    stamp.push([item.key, item.state, item.path, item.choices, ok, cmp?.digest]);
  }

  // Library parts.
  for (const c of cellIndex(un.kb).filter((x) => x.top === "libraries")) {
    const at = here.find((h) => sameName(h.dir) === sameName(c.dir)), byId = at ? undefined : here.find((h) => h.id === c.id);
    const title = plainWords(c.title) || c.folder;
    warnings.push(...(await reach(un.kb, c.dir, title)));
    await add({
      kind: "library", key: `library:${c.home}/${c.folder}`, title: `${title} (${c.home})`, from: c.dir, cell: c, path: at?.dir ?? byId?.dir ?? c.dir,
      ...(at ? { here: at.dir } : byId ? { elsewhere: byId.dir } : {}),
      ...(at && at.id !== c.id ? { note: "Another part here has this name" } : {}),
    });
  }
  // What stands beside a library's parts (its page, models, functions, anything): added when missing, never over what is here.
  const parts = cellIndex(un.kb).filter((c) => c.top === "libraries").map((c) => `${c.dir}/`), beside = new Map<string, string[]>();
  const partsHere = here.filter((c) => c.top === "libraries").map((c) => `${sameName(c.dir)}/`);
  let within = 0;
  for (const { path } of (await walk(un.kb, "libraries")).files) {
    if (parts.some((d) => path.startsWith(d))) continue;
    if (path.split("/").length < 3) continue; // the page over all libraries, made while bringing it up to date: every Qixi's own (a file can't have it)
    // Not into a part that is here, as with the project's loose files.
    if (partsHere.some((d) => `${sameName(path)}/`.startsWith(d))) within++;
    else if (beside.has(path.split("/")[1]!)) beside.get(path.split("/")[1]!)!.push(path);
    else beside.set(path.split("/")[1]!, [path]);
  }
  if (within) warnings.push(`${within} loose library file${within === 1 ? " is" : "s are"} left out: ${within === 1 ? "its" : "their"} folder is a part here`);
  const listsHere = listedCells(kb), listedThere = listedCells(un.kb);
  /** `<library>/<cell>` of every library part that is here, or comes with the file. */
  const libraryParts = new Set([...here, ...cellIndex(un.kb)].filter((c) => c.top === "libraries").map((c) => sameName(`${c.home}/${libraryCellFolder(cellNameOf(c.dir))}`)));
  for (const [lib, all] of beside) {
    goOn();
    const files = all.filter((f) => !thereIs(join(kb, f))), differ: string[] = [], short = (f: string) => plainWords(f.slice(`libraries/${lib}/`.length));
    for (const f of all) if (!files.includes(f) && f !== `libraries/${lib}/README.md` && !(lstatSync(join(kb, f)).isFile() && (await readFile(join(kb, f))).equals(await readFile(join(un.kb, f))))) differ.push(f);
    const list = (l: string[]) => `${l.slice(0, 8).map(short).join(", ")}${l.length > 8 ? ` and ${l.length - 8} more` : ""}`;
    // Its list of parts from other libraries is there already, and kept: what the project means by it must be what is found under this library's name.
    const list1 = `libraries/${lib}/${LIBRARY_LINKS_FILE}`, added = files.includes(list1);
    if (all.includes(list1)) {
      const other = [...listedThere].filter(([k]) => k.startsWith(`${lib}/`)).flatMap(([k, from]) => {
        const cell = k.slice(lib.length + 1), found = homesOf({ library: lib, cell }, added ? listedThere : listsHere).find((l) => libraryParts.has(sameName(`${l}/${libraryCellFolder(cell)}`)));
        return found === from ? [] : [`${plainWords(cell)} from ${plainWords(from)}${found ? `, and here it is the one from ${plainWords(found)}` : ", which isn't in its list here"}`];
      });
      if (other.length) warnings.push(`The project uses parts through the library ${plainWords(lib)}, ${added ? "which comes with it, but parts here have those names already" : "whose list here is kept"}: ${other.slice(0, 8).join("; ")}${other.length > 8 ? `; and ${other.length - 8} more` : ""}. ${added ? "Rename those parts here" : "Correct that library's list"}, or the project finds another part or none`);
    }
    if (files.length) warnings.push(...(await reach(un.kb, `libraries/${lib}`, plainWords(lib), files.map((f) => f.slice(`libraries/${lib}/`.length)))));
    const note = [files.length ? `Adds: ${list(files)}` : "", differ.length ? `Different here, and kept: ${list(differ)}` : ""].filter(Boolean).join(". ");
    const item: CopyItem = {
      key: `beside:${lib}`, kind: "library", title: `Files beside the parts of ${plainWords(lib)}`, path: `libraries/${lib}`, state: files.length ? "new" : differ.length ? "different" : "same",
      choices: files.length ? ["add", "leave"] : [], ...(note ? { note } : {}),
    };
    staged.push({ item, from: `libraries/${lib}`, files });
    stamp.push([item.key, item.state, item.choices, all, files, differ]);
  }
  for (const t of new Set((await walk(un.kb, TECHNOLOGIES_DIR)).files.flatMap((f) => (f.path.split("/").length > 2 ? [f.path.split("/")[1]!] : [])))) {
    const dir = `${TECHNOLOGIES_DIR}/${t}`;
    await add({ kind: "technology", key: `technology:${t}`, title: `${plainWords(t)} (technology)`, from: dir, path: dir, ...(existsSync(join(kb, dir)) ? { here: dir } : {}) });
  }

  // Chats and drawings: only if asked for here too. A chat someone goes on with is read by their AI.
  const chats = newChats(kb, un.kb), ink = (await walk(un.kb, CHAT_INK_DIR)).files.filter((f) => f.path.endsWith(".json") && parseCellInk(readFileSync(join(un.kb, f.path), "utf8")));
  if (chats.length || ink.length) {
    const item: CopyItem = {
      key: "chats", kind: "chats", title: [chats.length ? `${chats.length} chat${chats.length === 1 ? "" : "s"}` : "", ink.length ? "drawings on the cells" : ""].filter(Boolean).join(" and "), path: CHAT_DIR, state: "new",
      choices: ["leave", "add"], note: "An AI you go on a chat with reads all of it: take in only chats from someone you trust. A drawing never replaces one that is here",
    };
    staged.push({ item, from: CHAT_DIR });
    stamp.push([item.key, chats, ink.length]);
  }

  return {
    folder, staged,
    plan: {
      id: o.id, stamp: createHash("sha256").update(JSON.stringify(stamp)).digest("hex").slice(0, 32),
      project: { title: plainWords(first.title) || folder, folder, here: !!same }, sentBy: un.manifest.sentBy, sentAt: un.manifest.sentAt, files: un.files, bytes: un.bytes,
      items: staged.map((s) => s.item), leftOut: un.manifest.leftOut, warnings: [...new Set(warnings)].slice(0, 40),
    },
  };
}

/** Ids of the file's chats that aren't here. */
export function newChats(kb: string, from: string): string[] {
  if (!existsSync(join(from, CHAT_DIR, "index.json"))) return [];
  const have = new Set(existsSync(join(kb, CHAT_DIR, "index.json")) ? readIndex(join(kb, CHAT_DIR)).chats.map((c) => c.id) : []);
  return readIndex(join(from, CHAT_DIR)).chats.flatMap((c) => (typeof c.id === "string" && isChatId(c.id) && !have.has(c.id) && typeof c.file === "string" && existsSync(join(from, CHAT_DIR, "chats", `${c.id}.jsonl`)) ? [c.id] : []));
}
