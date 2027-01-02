/**
 * Export the open design as a KiCad project (D0039), for PCB layout in KiCad
 * (D0002), and check it: if kicad-cli is installed, KiCad's own netlist of the
 * exported files must equal Zhinü's (D0014).
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { type PlacedModel, shapesForKicad } from "./board-models.ts";
import { adaptPages, adaptSymbolViews, boardSketches, cellPackages, checkFootprints, computeNetlist, footprintLandInput, genericLibrary, IPC_FOOTPRINT_GENERATOR, type LandInput, runGenerator, type SymbolViewChange, type SymbolViewExport, DATASHEET_LIB, type FootprintLookup, type Project, symLibTableWith } from "@zhinu/core";
import { diffNets, exportKicadSchematic, footprintInfo, layoutRuleFiles, parseKicadNetlist, parseKicadNetlistFootprints, starterBoardFromSketch, toSimpleNets, writeFootprint, writeStarterPcb } from "@zhinu/kicad-io";
import { isInside } from "@zhinu/kb-host";
import { kicadLibraryFolder } from "./kicad-libraries.ts";
import { generatorCache } from "./generator-cache.ts";
import { runKicadCliSync } from "./kicad-cli.ts";
import { fpLibTableWith } from "./datasheet-footprint.ts";
import { findPartFootprint, type PartFootprintFinder, partFootprintText, partFootprintsUsed, writePartFootprints } from "./part-footprints.ts";

/** KiCad project files kept alongside the schematic (layout, libraries, settings). */
const KICAD_PROJECT_FILES = /\.(kicad_pro|kicad_sym|kicad_pcb|kicad_prl|kicad_dru)$|^(sym-lib-table|fp-lib-table)$/;

function copyProjectFiles(from: string, to: string) {
  for (const name of readdirSync(from)) {
    const src = join(from, name);
    if (statSync(src).isDirectory()) {
      if (name.endsWith(".pretty")) copyProjectFiles(src, join(to, name));
      continue;
    }
    if (!KICAD_PROJECT_FILES.test(name) && !from.endsWith(".pretty")) continue;
    mkdirSync(to, { recursive: true });
    copyFileSync(src, join(to, name));
  }
}

export interface ExportResult {
  dir: string;
  files: string[];
  /** KiCad's view of the exported files vs Zhinü's (absent without kicad-cli). */
  check?: { ok: boolean; nets: number; footprints?: number; message: string };
  /** The starter board from a board sketch (D0085): written, or why not. Absent when the design has no board sketch. */
  board?: StarterBoardResult;
  /** Layout rules from knowledge written as net classes and custom rules (D0093). */
  rules?: { netclasses: number; dru: number; message: string };
  /** Symbols with a schematic behind them, and what the export made of each (D0166): KiCad has no such thing. */
  changed?: SymbolViewChange[];
  /** Multi-page cells, and how their pages became KiCad sub-sheets (D0461): one message per cell. */
  pages?: string[];
  /** Footprints of library parts (`Qixi_Parts:…`, D0556) that neither the design nor a library here has: KiCad won't find them. */
  footprintsMissing?: string[];
}

export interface StarterBoardResult {
  file: string;
  written: boolean;
  message: string;
  warnings: string[];
}

/** KiCad 9's footprint folder (kicad-libraries.ts): named, else a KiCad install, else the copy shipped with Qixi (D0523). */
export function kicadFootprintDir(): string | undefined {
  return kicadLibraryFolder("footprints")?.dir;
}

/** A footprint's `.kicad_mod` text from the installed library, by library id ("Lib:Name"). */
export function kicadFootprintReader(dir = kicadFootprintDir()): ((libId: string) => string | undefined) | undefined {
  if (!dir) return undefined;
  return (libId) => {
    const i = libId.indexOf(":");
    if (i <= 0 || /[/\\]/.test(libId)) return undefined; // names, never a path
    const file = join(dir, `${libId.slice(0, i)}.pretty`, `${libId.slice(i + 1)}.kicad_mod`);
    return existsSync(file) ? readFileSync(file, "utf8") : undefined;
  };
}

let chipInputs: Map<string, LandInput> | undefined;
/**
 * A generic chip footprint (R, C, L in 0402–1206: the footprint ids the generic library names, e.g.
 * Resistor_SMD:R_0603_1608Metric) made by Zhinü's IPC-7351B generator (D0242, D0386) from the EIA chip sizes,
 * for when KiCad's footprint library isn't here (batch 38 b1, Q0041: Qixi stands alone). The pads are the
 * generator's, not KiCad's own file of that name (FITTED: a preview size for any maker, cell-output.ts);
 * KiCad's Update PCB from Schematic swaps in its own where KiCad is installed. Undefined for any other id.
 */
export function generatedFootprintText(libId: string): string | undefined {
  chipInputs ??= new Map(Object.values(genericLibrary().cells).flatMap((c) => Object.entries(cellPackages(c)).flatMap(([pkg, p]) => {
    const input = p.footprint ? footprintLandInput(c, pkg) : undefined;
    return input ? [[p.footprint!, input] as [string, LandInput]] : [];
  })));
  const input = chipInputs.get(libId);
  if (!input) return undefined;
  try {
    return writeFootprint(runGenerator(IPC_FOOTPRINT_GENERATOR, input, { cache: generatorCache() }).output);
  } catch {
    return undefined;
  }
}

/** A footprint's `.kicad_mod` text: KiCad's library first, else a generated generic chip footprint (b1). */
export function footprintText(libId: string): string | undefined {
  return kicadFootprintReader()?.(libId) ?? generatedFootprintText(libId);
}

/** Footprint sizes and pads from KiCad's library, for placement (D0094); without it, only the generated generic chips (b1). */
export function kicadFootprintLookup(dir = kicadFootprintDir()): FootprintLookup | undefined {
  const installed = kicadFootprintReader(dir);
  const read = (libId: string) => installed?.(libId) ?? generatedFootprintText(libId);
  const cache = new Map<string, ReturnType<FootprintLookup>>();
  return (libId) => {
    if (!cache.has(libId)) {
      const text = read(libId);
      cache.set(libId, text ? footprintInfo(text) : undefined);
    }
    return cache.get(libId);
  };
}

/**
 * Write `<name>.kicad_pcb` from the design's board sketch (D0085) into a
 * KiCad project folder, unless a board is already there or the design has
 * one (never overwritten). Undefined when there's no board sketch.
 */
export function writeStarterBoard(project: Project, outDir: string, opts: { hasBoard?: boolean; partFootprint?: PartFootprintFinder; /** Parts' own 3D shapes by their footprint's id (Q0593). */ partModels?: ReadonlyMap<string, readonly PlacedModel[]> } = {}): StarterBoardResult | undefined {
  const sketch = boardSketches(project)[0];
  if (!sketch) return undefined;
  const file = `${project.rootFile.replace(/\.kicad_sch$/, "")}.kicad_pcb`;
  const no = (message: string): StarterBoardResult => ({ file, written: false, message, warnings: [] });
  if (existsSync(join(outDir, file)) || readdirSync(outDir).some((n) => n.endsWith(".kicad_pcb"))) return no(`The KiCad project already has a board, so the board sketch "${sketch.name}" wasn't written (Zhinü never overwrites a board)`);
  if (opts.hasBoard) return no(`The design already has a board, so the board sketch "${sketch.name}" wasn't written as a starter board`);
  const joined = starterBoardFromSketch(project, sketch);
  if (!joined) return no(`Board sketch "${sketch.name}" needs an outline and a scale (type one real dimension) before it can become a starter board`);
  const read = kicadFootprintReader(), find = opts.partFootprint ?? ((id: string) => findPartFootprint(id, project));
  const { text, warnings } = writeStarterPcb(joined.board, read || partFootprintsUsed(project).length ? { footprint: (id) => partFootprintText(find(id)) ?? read?.(id) } : {});
  writeFileSync(join(outDir, file), text);
  const all = [...joined.warnings, ...warnings, ...(read ? [] : ["KiCad's footprint library wasn't found, so connectors are outlines that Update PCB from Schematic replaces"])];
  return { file, written: true, message: `Starter board ${file} from the board sketch "${sketch.name}": open it in KiCad and run Update PCB from Schematic (F8)`, warnings: all };
}

/** Write the `.kicad_pro` (and `.kicad_dru`) with the design's layout rules into a KiCad project folder, keeping what's there (D0093). */
export function writeLayoutRules(project: Project, outDir: string) {
  const base = project.rootFile.replace(/\.kicad_sch$/, "");
  const at = (ext: string) => join(outDir, `${base}.${ext}`);
  const read = (f: string) => (existsSync(f) ? readFileSync(f, "utf8") : undefined);
  const r = layoutRuleFiles(project, { ...(read(at("kicad_pro")) !== undefined ? { pro: read(at("kicad_pro"))! } : {}), ...(read(at("kicad_dru")) !== undefined ? { dru: read(at("kicad_dru"))! } : {}) });
  writeFileSync(at("kicad_pro"), r.pro);
  if (r.dru !== undefined) writeFileSync(at("kicad_dru"), r.dru);
  const active = r.set.rules.filter((x) => x.active);
  return { files: r.files, dru: r.dru !== undefined, active: active.length, netclasses: new Set(active.map((x) => x.netclass).filter(Boolean)).size, druRules: (r.dru?.match(/^\(rule /gm) ?? []).length, set: r.set };
}

export function exportDesign(project: Project, outDir: string, sourceDir?: string, opts: { hasBoard?: boolean; designFolder?: string; symbolViews?: SymbolViewExport; /** Notes to write (Qixi Q0026); default the cell's KiCad pick. */ notes?: readonly string[]; /** Finds a library part's own footprint (D0556); default the design's. */ /** Each library footprint's own 3D shape (Q0593). */ partModels?: ReadonlyMap<string, PlacedModel[]>; partFootprint?: PartFootprintFinder } = {}): ExportResult {
  // Generated folder: start clean so no stale sheets remain.
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  // Layout, libraries and settings from the original KiCad project, if it came from one.
  if (sourceDir && existsSync(sourceDir)) copyProjectFiles(sourceDir, outDir);
  // Zhinü's own model first, KiCad's after (D0166): symbols with a schematic behind them become
  // KiCad sheet boxes (or are flattened); the report says which and how.
  // Multi-page cells first (D0461): each extra page becomes a KiCad sub-sheet on its cell's first page.
  const paged = adaptPages(project);
  const adapted = adaptSymbolViews(paged.project, opts.symbolViews ?? "sheet");
  const files = exportKicadSchematic(adapted.project, opts.notes ? { notes: opts.notes } : {});
  // A KiCad project's sheet may sit beside its folder (`../shared.kicad_sch`); further out nothing is written.
  const far = Object.keys(files).find((rel) => isAbsolute(rel) || !isInside(join(outDir, rel), dirname(outDir)));
  if (far) throw new Error(`Not exported: the sheet file ${far} lies outside the export's folder. Rename that sheet's file first`);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(outDir, rel)), { recursive: true });
    writeFileSync(join(outDir, rel), text);
  }
  // Symbols kept from datasheets (D0135): the project library and its sym-lib-table entry, so KiCad can place and update them.
  const dsLib = opts.designFolder ? join(opts.designFolder, `${DATASHEET_LIB}.kicad_sym`) : undefined;
  if (dsLib && existsSync(dsLib)) {
    copyFileSync(dsLib, join(outDir, `${DATASHEET_LIB}.kicad_sym`));
    const table = join(outDir, "sym-lib-table");
    writeFileSync(table, symLibTableWith(existsSync(table) ? readFileSync(table, "utf8") : undefined));
  }
  // Footprints kept from datasheets (D0242): the project's footprint library and its fp-lib-table entry.
  const dsFp = opts.designFolder ? join(opts.designFolder, `${DATASHEET_LIB}.pretty`) : undefined;
  if (dsFp && existsSync(dsFp)) {
    cpSync(dsFp, join(outDir, `${DATASHEET_LIB}.pretty`), { recursive: true });
    const table = join(outDir, "fp-lib-table");
    writeFileSync(table, fpLibTableWith(existsSync(table) ? readFileSync(table, "utf8") : undefined));
  }
  // Library parts' own footprints (D0556): the project's Qixi_Parts library and its fp-lib-table entry.
  const partFps = partFootprintsUsed(adapted.project);
  const shaped = [...(opts.partModels ?? [])], lines = partFps.length && shaped.length ? shapesForKicad(outDir, shaped.map(([, m]) => m)) : [];
  const missing = partFps.length ? writePartFootprints(outDir, partFps, opts.partFootprint ?? ((id) => findPartFootprint(id, project)), (id) => lines[shaped.findIndex(([f]) => f === id)]).filter((id) => !existsSync(join(outDir, `${id.replace(":", ".pretty/")}.kicad_mod`))) : [];
  // The project file, with the layout rules from the design's knowledge (D0093); the person's own net classes and rules stay.
  const rules = writeLayoutRules(project, outDir);
  const pro = rules.files.pro;
  const result: ExportResult = { dir: outDir, files: [pro, ...(rules.dru ? [rules.files.dru] : []), ...Object.keys(files)] };
  if (adapted.changes.length) result.changed = adapted.changes;
  if (missing.length) result.footprintsMissing = missing;
  if (paged.changes.length) result.pages = paged.changes.map((c) => c.message);
  if (rules.active) result.rules = { netclasses: rules.netclasses, dru: rules.druRules, message: `${rules.active} layout rule${rules.active > 1 ? "s" : ""} from the cell's knowledge: ${rules.netclasses} net class${rules.netclasses === 1 ? "" : "es"} in ${pro}${rules.druRules ? `, ${rules.druRules} custom rule${rules.druRules > 1 ? "s" : ""} in ${rules.files.dru}` : ""}` };
  // No board yet: a starter board from the board sketch (D0085).
  const board = writeStarterBoard(project, outDir, opts);
  if (board) {
    result.board = board;
    if (board.written) result.files.push(board.file);
  }

  // Check with KiCad itself, when it's installed.
  const tmp = mkdtempSync(join(tmpdir(), "zhinu-check-"));
  try {
    // A throwaway KiCad config, so the person's ~/.config/kicad isn't rewritten (batch 41 f1).
    runKicadCliSync(["sch", "export", "netlist", "--format", "kicadsexpr", "-o", join(tmp, "ref.net"), join(outDir, project.rootFile)], { stdio: "pipe", timeout: 60_000 });
    const ref = parseKicadNetlist(readFileSync(join(tmp, "ref.net"), "utf8"));
    const d = diffNets(ref, toSimpleNets(computeNetlist(project).nets));
    // Footprints (D0176): every part KiCad lists carries the footprint Zhinü assigned.
    const theirs = parseKicadNetlistFootprints(readFileSync(join(tmp, "ref.net"), "utf8"));
    const ours = checkFootprints(project);
    const fpDiff = ours.filter((p) => p.ref in theirs && theirs[p.ref] !== p.footprint).map((p) => p.ref);
    const withFp = ours.filter((p) => p.footprint && theirs[p.ref] === p.footprint).length;
    const fpText = fpDiff.length ? `; footprints differ for ${fpDiff.slice(0, 8).join(", ")}${fpDiff.length > 8 ? ` and ${fpDiff.length - 8} more` : ""}` : withFp ? ` and the same ${withFp} footprint${withFp === 1 ? "" : "s"}` : "";
    result.check = d.equal && !fpDiff.length
      ? { ok: true, nets: ref.length, footprints: withFp, message: `KiCad reads the same ${ref.length} nets as Zhinü${fpText}` }
      : { ok: false, nets: ref.length, footprints: withFp, message: d.equal ? `KiCad reads the same ${ref.length} nets as Zhinü${fpText}` : `KiCad's netlist differs from Zhinü's (${d.missing.length} nets only in KiCad, ${d.extra.length} only in Zhinü)${fpText}` };
  } catch (e) {
    const notInstalled = (e as NodeJS.ErrnoException).code === "ENOENT";
    if (!notInstalled) result.check = { ok: false, nets: 0, message: `kicad-cli couldn't read the export: ${String((e as { stderr?: Buffer }).stderr ?? (e as Error).message).trim().slice(0, 300)}` };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return result;
}
