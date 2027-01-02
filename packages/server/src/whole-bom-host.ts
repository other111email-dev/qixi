/**
 * The whole BOM and the buying file (Qixi Q0115, batch 54): `bom.whole`, `bom.plan`, `bom.setPlan`; and what no view of a cell
 * holds, kept in its config view: `bom.setLines` (bom-lines.ts). The adding up is the
 * core's (whole-bom.ts, buy-list.ts); here each cell's facts are read from its files, or from the open copy.
 *
 * The buying file is `<cell>/production/buying.json`: shared with everybody who has the cell, no part of the design.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  type Actor, AS_DRAWN, type ApprovedPart, type BomLinesChange, type BomLines, BUYING_FILE, type BomCell, type BomCells, type BomInstance, type BomProgram, type BuyPlan, cellPoint, cellTableText, changeBomLines, changePlan, CODE_DIR, CODE_TARGETS, emptyPlan, emptyTable, GENERIC_LIBRARY, type Library, type LibraryCell, libraryCellId, type Methods, parseCellTable, parsePlan, PLACE_FILE, planText, type Project, sheetInstances, type WholeBom, wholeBomSteps, WIRING_FILE,
} from "@zhinu/core";
import { headerHasLayout, type LayoutHeader } from "@zhinu/board";
import { cellNameOf, ASSEMBLY_VIEW_SCHEMA_VERSION, BREADBOARD_VIEW, CELL_PRODUCTION_DIR, cellPaths, CONFIG_VIEW, readCellReadme, THREE_D_VIEW_SCHEMA_VERSION } from "@zhinu/kb";
import { appendHistoryFile, type CellEntry, cellIndexOnce, cellToWrite, findCellByRef, writeCellTableText } from "@zhinu/kb-host";
import { loadDesignAt, resolveDesignDir } from "@zhinu/kb-zhinu";
import { readTable } from "./cell-table-host.ts";
import { codeDir, notLinked, programDir, programNames, readCode, readPlain, writeFileWhole } from "./code/programs.ts";
import { inTurns } from "./in-turns.ts";
import type { PartLibraries } from "./part-libraries.ts";
import { madeBy } from "./whose.ts";
import { cellFor } from "./shared-library/versions.ts";

type BomMethod = "bom.whole" | "bom.plan" | "bom.setPlan" | "bom.setLines";
type Handlers = { [M in BomMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => M extends "bom.whole" ? Promise<Methods[M]["result"]> : Methods[M]["result"] };

export interface WholeBomHost {
  workspace(): string | undefined;
  /** The open cell's folder in the knowledge base (relative), its id and its live state. */
  openCell(): { dir?: string; id: string; state: Project; board: boolean } | undefined;
  /** The live state of every cell somebody has open, by its folder (relative); the others are read from their files. */
  live(): ReadonlyMap<string, Project>;
  libraries(): PartLibraries;
  /** The buying file of a cell changed: everybody who looks at it. */
  changed(cell: string, plan: BuyPlan): void;
  /** A cell's config view changed (its path in the knowledge base). */
  linesChanged(path: string): void;
}

const VIEW_MAX = 64 * 1024 * 1024;
const SMALL = 1024 * 1024;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** What a file says, kept while its time and size are the same: a product's cells are read again at every look. */
const kept = new Map<string, { stamp: string; value: unknown }>();
function readKept<T>(cell: string, folder: string[], file: string, max: number, read: (text: string) => T): T | undefined {
  const path = join(cell, ...folder, file), st = statSync(path, { throwIfNoEntry: false });
  if (!st) return undefined;
  const stamp = `${st.mtimeMs}:${st.ctimeMs}:${st.ino}:${st.size}`, had = kept.get(path);
  if (had?.stamp === stamp) return had.value as T;
  const text = readPlain(cell, folder, file, max);
  if (text === undefined) return undefined;
  const value = read(text);
  if (kept.size > 5000) kept.clear();
  // An edit of the same size within one tick of the clock would look unchanged.
  if (Date.now() - st.mtimeMs > 2000) kept.set(path, { stamp, value });
  return value;
}

/** An assembly view's parts and the cell's own bodies in it; lines that can't be read are counted, never passed over. */
interface AssemblyRead { instances: BomInstance[]; own: { id: string; name: string }[]; problems: string[] }
const tooNew = (what: string, version: unknown, known: number) => {
  if (typeof version === "number" && version > known) throw new Error(`it was written by a newer Qixi (format ${version}; this one reads up to ${known})`);
  if (version !== undefined && typeof version !== "number") throw new Error(`${what} doesn't say its format`);
};
function assemblyOf(text: string): AssemblyRead {
  const lines: Record<string, unknown>[] = [];
  let bad = 0, conflict = false;
  for (const l of text.split(/\r?\n/)) {
    if (!l.trim()) continue;
    if (/^(<{7}|={7}|>{7}|\|{7})( |$)/.test(l)) {
      conflict = true;
      continue;
    }
    try {
      const v = JSON.parse(l) as unknown;
      if (!isObj(v)) throw new Error("no object");
      lines.push(v);
    } catch {
      bad++;
    }
  }
  if (conflict) throw new Error("two versions of it were merged and not settled (conflict marks)");
  const h = lines.find((x) => x.kind === "assembly");
  if (!h) throw new Error("its first line isn't there or can't be read");
  tooNew("it", h.schemaVersion, ASSEMBLY_VIEW_SCHEMA_VERSION);
  const front = typeof h.assembly === "string" ? `${h.assembly}.` : "", at = (x: Record<string, unknown>) => String(x.id).startsWith(front) ? String(x.id).slice(front.length) : String(x.id);
  const seen = new Set<string>(), instances: BomInstance[] = [], own: AssemblyRead["own"] = [];
  const settled = lines.filter((x) => x.kind === "conflict").length;
  for (const x of lines.filter((l) => l.kind === "instance").sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0) || (String(a.id) < String(b.id) ? -1 : 1))) {
    if (typeof x.id !== "string" || (typeof x.cell !== "string" && !x.body) || seen.has(x.id)) {
      bad++;
      continue;
    }
    seen.add(x.id);
    if (x.body) own.push({ id: at(x), name: String(x.name ?? x.body) });
    else instances.push({ id: at(x), name: String(x.name ?? x.cell), cell: x.cell as string, ...(x.supplied ? { supplied: true } : {}) });
  }
  return {
    instances, own,
    problems: [...(bad ? [`${bad} ${bad === 1 ? "line" : "lines"} can't be read: what ${bad === 1 ? "it places isn't" : "they place isn't"} counted`] : []), ...(settled ? [`${settled} ${settled === 1 ? "change" : "changes"} two people made at once ${settled === 1 ? "isn't" : "aren't"} settled yet`] : [])],
  };
}

/** Whether a 3D view has shapes of its own, how the part is made when that is set (Niulang 0250), and whether a frame is among them. */
interface Shapes { modelled: boolean; how?: string; frame?: true }
function shapesOf(text: string): Shapes {
  const end = text.indexOf("\n"), h = JSON.parse(end < 0 ? text : text.slice(0, end)) as unknown;
  if (!isObj(h)) throw new Error("its first line isn't a view");
  tooNew("it", h.schemaVersion, THREE_D_VIEW_SCHEMA_VERSION);
  const bodies = isObj(h.bodies) ? Object.values(h.bodies) : [];
  const making = isObj(h.parameters) && isObj(h.parameters.making) ? h.parameters.making.process : undefined;
  return { modelled: bodies.some((b) => isObj(b) && Array.isArray(b.features) && b.features.length > 0), ...(making === "fdm" ? { how: "3D print" } : making === "milling" ? { how: "CNC milling" } : {}), ...(/"feature": ?"frame"/.test(text) ? { frame: true } : {}) };
}

const approvedOf = (sourcing: unknown, first?: ApprovedPart): ApprovedPart[] => {
  const s = isObj(sourcing) ? sourcing : {}, str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const own = first ?? (str(s.mpn) ? { maker: str(s.manufacturer), mpn: str(s.mpn) } : undefined);
  const others = (Array.isArray(s.alternates) ? s.alternates : []).filter(isObj).map((a) => ({ maker: str(a.manufacturer), mpn: str(a.mpn), ...(str(a.note) ? { note: str(a.note) } : {}) })).filter((a) => a.mpn);
  return own ? [own, ...others] : others;
};

/** A placed library part: its approved makers, the preferred one first (the order `candidatesFor` in masks.ts has). */
function boundPart(lib: Library, cell: LibraryCell, inputs: Record<string, string>): { id: string; params?: string; approved: ApprovedPart[] } {
  // A source of the generic library feeds a simulation: nothing to buy.
  if (lib.name === GENERIC_LIBRARY && cell.kind === "source") return { id: "", approved: [] };
  const id = cell.id ?? libraryCellId(lib.name, cell.name), params = Object.keys(inputs).length ? { params: JSON.stringify(Object.entries(inputs).sort(([a], [b]) => (a < b ? -1 : 1))) } : {};
  if (cell.role === "spec" || lib.name === GENERIC_LIBRARY) return { id, ...params, approved: [] };
  const p = cellPoint(cell, inputs), maker = cell.sourcing?.manufacturer ?? "", row = p.row?.identity;
  const first = row?.mpn ? { mpn: row.mpn, maker: row.manufacturer ?? maker } : p.mpn?.mpn ? { mpn: p.mpn.mpn, maker } : undefined;
  return { id, ...params, approved: approvedOf(cell.sourcing, first) };
}

/** The cells of one look at the knowledge base, each read once. */
export function bomCells(h: WholeBomHost): BomCells {
  const kb = h.workspace(), libraries = h.libraries(), open = h.openCell(), live = h.live();
  const index = kb ? cellIndexOnce(kb) : () => [] as CellEntry[];
  const read = new Map<string, BomCell>();
  // One closure for the call: two looks are the same when the libraries are (sameCell).
  let library: Map<string, { lib: Library; cell: LibraryCell }> | undefined;
  const bound = (project: Project, uuid: string) => {
    const b = project.libraries?.bindings?.[uuid];
    if (!b) return undefined;
    try {
      const { lib, cell } = cellFor(libraries, project, b.library, b.cell);
      return cell ? boundPart(lib, cell, { ...b.parameters, ...(b.package ? { package: b.package } : {}) }) : undefined;
    } catch {
      return undefined; // a library that isn't here: the part as drawn
    }
  };
  const programs = (cellDir: string, designDir: string, project: Project | undefined, problems: string[]): BomProgram[] => {
    const code = codeDir(designDir);
    if (!existsSync(code)) return [];
    const refs = new Map(project ? sheetInstances(project).flatMap((i) => (project.sheets[i.file]?.symbols ?? []).map((s) => [s.uuid, s.annotations.find((a) => a.path === i.path)?.reference ?? ""] as const)) : []);
    return programNames(code).flatMap((name) => {
      try {
        const dir = programDir(code, name), c = readCode(dir);
        if (!c) return [];
        const runsOn = c.part ? refs.get(c.part) : undefined, built = c.build?.ok ? c.build.at : undefined;
        return [{ name, title: c.title || name, target: CODE_TARGETS[c.target], ...(runsOn ? { runsOn } : {}), ...(built ? { builtAt: built } : {}) }];
      } catch (e) {
        problems.push(`The program ${name} of ${cellNameOf(cellDir)} can't be read: ${(e as Error).message}`);
        return [];
      }
    });
  };
  const fromFiles = (c: CellEntry): BomCell => {
    const full = join(kb!, c.dir), paths = cellPaths(full), problems: string[] = [];
    const attempt = <T>(what: string, f: () => T): T | undefined => {
      try {
        return f();
      } catch (e) {
        problems.push(`${what} of ${c.title} can't be read: ${(e as Error).message}`);
        return undefined;
      }
    };
    const meta = attempt("The README", () => readKept(full, [], "README.md", SMALL, (t) => readCellReadme(t)?.meta ?? {})) ?? {};
    const isLibrary = c.top === "libraries";
    let unread = false;
    const designDir = resolveDesignDir(kb!, c.dir, index);
    const drawing = isLibrary ? undefined : (live.get(c.dir) ?? attempt("The schematic", () => loadDesignAt(kb!, designDir)));
    if (!isLibrary && !drawing && existsSync(join(full, "views/schematic/schematic.jsonl"))) {
      unread = true;
      if (!problems.some((x) => x.startsWith("The schematic"))) problems.push(`The schematic of ${c.title} can't be read: what is drawn in it isn't counted.`);
    }
    // As `readCellTableText`: a library cell's table.jsonl is its ordering codes, never configs.
    const configs = attempt("The variants", () => readKept(full, ["views", "config"], "config.jsonl", SMALL, (t) => parseCellTable(t)) ?? (isLibrary ? undefined : readKept(full, [], "table.jsonl", SMALL, (t) => parseCellTable(t))));
    if (!configs && problems.some((x) => x.startsWith("The variants"))) problems.push(`Which variants ${c.title} has isn't known, so it is counted as drawn.`);
    const assembly = attempt("The assembly", () => readKept(full, ["views", "assembly"], "assembly.jsonl", VIEW_MAX, assemblyOf));
    if (!assembly && problems.some((x) => x.startsWith("The assembly"))) unread = true;
    for (const x of assembly?.problems ?? []) problems.push(`The assembly of ${c.title}: ${x}.`);
    const { instances, own } = assembly ?? {};
    const shapes = attempt("The 3D view", () => readKept(full, ["views", "3d"], "3d.jsonl", VIEW_MAX, shapesOf));
    if (shapes?.frame) problems.push(`${c.title} has a frame. The profiles to saw for it aren't on this list: its cut list is in Niulang, and in Files for a workshop.`);
    const ties = attempt("Where the breadboard stands", () => readKept(full, ["views", BREADBOARD_VIEW], PLACE_FILE, SMALL, (t) => {
      const v = JSON.parse(t) as unknown;
      return isObj(v) && isObj(v.parts) ? Object.fromEntries(Object.entries(v.parts).flatMap(([ref, p]) => (isObj(p) && typeof p.instance === "string" ? [[ref, p.instance] as const] : []))) : {};
    }));
    const breadboard = ties !== undefined || existsSync(join(full, "views", BREADBOARD_VIEW, WIRING_FILE));
    const has = attempt("The programs", () => programs(c.dir, join(kb!, c.dir, "views/schematic"), drawing, problems)) ?? [];
    const approved = approvedOf((meta as Record<string, unknown>).sourcing);
    const partNumber = (meta as Record<string, unknown>).partNumber;
    return {
      id: c.id, title: c.title, ...(typeof partNumber === "string" && partNumber ? { partNumber } : {}), ...(isLibrary ? { library: true } : {}), ...(hasLayout(paths.view("layout").dir) ? { board: true } : {}),
      ...(shapes?.modelled ? { modelled: true } : {}), ...(shapes?.how ? { how: shapes.how } : {}), ...(approved.length ? { sourcing: { approved } } : {}), ...(configs ? { configs } : {}), ...(drawing ? { drawing } : {}), bound,
      ...(instances?.length ? { instances } : {}), ...(own?.length ? { own } : {}), ...(unread ? { unread: true } : {}), ...(ties ? { ties } : {}), ...(breadboard ? { breadboard: true } : {}), ...(has.length ? { programs: has } : {}), ...(problems.length ? { problems } : {}),
    };
  };
  const find = (ref: string): BomCell | undefined => {
    // A KiCad demo or a test design is open: it has no folder, and its blocks name no cells.
    if (open && !open.dir && ref === open.id) return { id: open.id, title: open.state.name, drawing: open.state, bound, ...(open.board ? { board: true } : {}) };
    const c = kb ? findCellByRef(kb, ref, index()) : undefined;
    if (c) {
      if (!read.has(c.dir)) read.set(c.dir, fromFiles(c));
      return read.get(c.dir);
    }
    library ??= new Map([...libraries.all()].flatMap(([name, lib]) => Object.values(lib.cells).map((cell) => [cell.id ?? libraryCellId(name, cell.name), { lib, cell }] as const)));
    const l = library.get(ref);
    return l && { id: ref, title: l.cell.name, library: true, sourcing: { approved: boundPart(l.lib, l.cell, {}).approved } };
  };
  return Object.assign(find, { named: (name: string) => {
    const all = index().filter((c) => c.title === name);
    return all.length > 1 ? { why: `${all.length} cells are named ${name}: put its id in the part's Design field` } : all[0]?.id;
  } });
}

function hasLayout(dir: string): boolean {
  const h = readKept(dirname(dirname(dir)), ["views", "layout"], "layout.jsonl", VIEW_MAX, (t) => {
    const end = t.indexOf("\n");
    try {
      const v = JSON.parse(end < 0 ? t : t.slice(0, end)) as LayoutHeader;
      return headerHasLayout(v);
    } catch {
      return true; // there is one, and its own window says what is wrong with it
    }
  });
  if (h !== undefined) return h;
  if (existsSync(join(dir, "layout.json"))) return true;
  try {
    return readdirSync(join(dir, "board")).some((n) => n.endsWith(".kicad_pcb"));
  } catch {
    return false;
  }
}

/** A cell's buying file; none yet: an empty plan. */
export function readPlan(kb: string, cellDir: string): BuyPlan {
  const text = readPlain(join(kb, cellDir), [CELL_PRODUCTION_DIR], BUYING_FILE, SMALL);
  return text === undefined ? emptyPlan() : parsePlan(text);
}

/**
 * Whether a cell read again is the one read before. What is large is compared by identity: `readKept`, a design's own
 * cache and an open cell's state hand back the same object while nothing changed.
 */
function sameCell(a: BomCell | undefined, b: BomCell | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.drawing !== b.drawing || a.configs !== b.configs || a.instances !== b.instances || a.own !== b.own || a.ties !== b.ties) return false;
  const rest = (c: BomCell) => JSON.stringify({ ...c, drawing: 0, configs: 0, instances: 0, own: 0, ties: 0, bound: 0 });
  return rest(a) === rest(b);
}
const sameList = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** An answer, with every cell it was made from and what each library was. */
interface Answer { w: WholeBom; read: Map<string, BomCell | undefined>; libraries: Library[]; named: Map<string, string> }
/** The answer that is kept while every cell of it is as it was; else the walk, a cell at a time (Q0054). */
function* walk(top: string, h: WholeBomHost, had: Answer | undefined): Generator<void, Answer> {
  const cells = bomCells(h), libraries = [...h.libraries().all().values()];
  yield;
  if (had && sameList(had.libraries, libraries)) {
    let same = true;
    for (const [ref, c] of had.read) {
      yield;
      if (!(same = sameCell(c, cells(ref)))) break;
    }
    for (const [name, was] of had.named) same &&= JSON.stringify(cells.named!(name) ?? null) === was;
    if (same) return had;
  }
  const read: Answer["read"] = new Map(), named: Answer["named"] = new Map();
  const w = yield* wholeBomSteps(top, Object.assign((ref: string) => {
    if (!read.has(ref)) read.set(ref, cells(ref));
    return read.get(ref);
  }, { named: (name: string) => {
    const is = cells.named!(name);
    named.set(name, JSON.stringify(is ?? null));
    return is;
  } }));
  return { w, read, libraries, named };
}

/** A change of the lines in words, for the history. */
function linesInWords(had: BomLines, change: BomLinesChange, ids: readonly string[], now: BomLines): string {
  const name = (t: BomLines, id: string) => t.lines?.find((l) => l.id === id)?.name ?? id, was = new Set((had.lines ?? []).map((l) => l.id));
  const list = (word: string, names: string[]) => (names.length ? [`${word} ${names.slice(0, 5).join(", ")}${names.length > 5 ? ` and ${names.length - 5} more` : ""}`] : []);
  return [
    ...list("added", ids.filter((i) => !was.has(i)).map((i) => name(now, i))), ...list("changed", ids.filter((i) => was.has(i)).map((i) => name(now, i))), ...list("removed", (change.remove ?? []).map((i) => name(had, i))),
    ...(change.got === undefined ? [] : [change.got ? `said it is ${change.got === "buy" ? "bought" : "made"}` : "took back whether it is bought or made"]),
    ...(change.power === undefined ? [] : [change.power ? "said that nothing need be bought to power it" : "took back that nothing need be bought to power it"]),
  ].join("; ");
}

export function wholeBomHandlers(h: WholeBomHost): Handlers {
  /** The cell asked for, or the open one; `dir` undefined: it has no folder, so nothing can be kept. */
  const cellOf = (cell: string | undefined): { id: string; dir?: string } => {
    const kb = h.workspace(), open = h.openCell();
    if (!cell || (open && !open.dir && cell === open.id)) {
      if (!open) throw new Error("No cell is open: name one with `cell`");
      if (!open.dir || !kb) return { id: open.id };
      return { id: cellToWrite(kb, open.dir).id, dir: open.dir };
    }
    if (!kb) throw new Error("This server has no knowledge base");
    const c = findCellByRef(kb, cell);
    if (!c) throw new Error(`There is no cell ${cell} in this knowledge base`);
    return { id: c.id, dir: c.dir };
  };
  const answers = new Map<string, Answer>();
  return {
    "bom.whole": ({ cell }) => {
      const { id, dir } = cellOf(cell), key = dir ? `${h.workspace()}\0${dir}` : undefined;
      // Two who ask at once share one walk only when nothing changed between: each checks, the second against what is kept by then.
      return inTurns(walk(id, h, key === undefined ? undefined : answers.get(key))).then((a) => {
        if (key !== undefined) {
          answers.delete(key);
          answers.set(key, a);
          if (answers.size > 8) answers.delete(answers.keys().next().value!);
        }
        return a.w;
      });
    },
    "bom.plan": ({ cell }) => {
      const c = cellOf(cell), kb = h.workspace();
      return { cell: c.id, kept: !!c.dir, plan: c.dir && kb ? readPlan(kb, c.dir) : emptyPlan() };
    },
    "bom.setPlan": ({ cell, change }) => {
      const c = cellOf(cell), kb = h.workspace();
      if (!c.dir || !kb) throw new Error("This cell isn't in your knowledge base, so what you have and order can't be kept with it");
      const plan = changePlan(readPlan(kb, c.dir), change), dir = join(kb, c.dir);
      notLinked(dir, join(dir, CELL_PRODUCTION_DIR), join(dir, CELL_PRODUCTION_DIR, BUYING_FILE));
      writeFileWhole(join(dir, CELL_PRODUCTION_DIR, BUYING_FILE), planText(plan));
      h.changed(c.id, plan);
      return { cell: c.id, kept: true, plan };
    },
    // Read, changed and written in one go: two people who add lines at once both keep theirs.
    "bom.setLines": ({ cell, change }, client) => {
      const at = cellOf(cell), kb = h.workspace();
      if (!at.dir || !kb) throw new Error("This cell isn't in your knowledge base, so nothing can be added to its BOM");
      const c = cellToWrite(kb, at.id);
      if (c.top === "libraries") throw new Error(`${c.title} is a library part: add the line to the cell that uses it`);
      if (!isObj(change)) throw new Error("Say what changes");
      const had = readTable(kb, c.dir) ?? emptyTable(), a = client.actor, { by } = madeBy(a), now = new Date().toISOString();
      const r = changeBomLines(had, change, { by: a.kind === "human" ? by : (a.onBehalfOf ?? by), ...(a.kind === "human" ? {} : { model: a.model }), at: now }, [AS_DRAWN, ...had.rows.map((x) => x.row)]);
      const dir = join(kb, c.dir), folder = cellPaths(dir).view(CONFIG_VIEW).dir;
      notLinked(dir, folder, join(folder, "history"));
      const path = writeCellTableText(kb, c.dir, cellTableText(r.now));
      const { was: _was, ...did } = change;
      appendHistoryFile(join(folder, "history"), { by: a, why: linesInWords(had, change, r.ids, r.now), op: "bom.lines", at: now, changes: [did], undo: r.undo }, now);
      h.linesChanged(path);
      return { cell: c.id, undo: r.undo, ids: r.ids };
    },
  };
}
