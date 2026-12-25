/**
 * What the host knows for a design's Items (D0298): its layout's kind and technology from its board
 * files, the files in its folder, whether its outputs are out of date, and the workspace's other
 * designs with their kinds. Reads only what is there; writes nothing (no new format).
 */
import { readMeasureNodes } from "./layout-measure.ts";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { type DesignItemsHost, type DrcRunResult, type LayoutTechnology, type OtherDesign, parseCellTable } from "@zhinu/core";
import { relKey, readCellTableText, withBreadboard } from "@zhinu/kb-host";
import { BOARD_FOLDER } from "./board.ts";
import { LAYOUT_FOLDER } from "./drc-host.ts";
import { layoutTechnologyOf } from "./layout-store.ts";
import { itemDir, listFiles, placeOf, scanWorkspace } from "./workspace.ts";
import { boardDirOf, isSchematicView, layoutDirOf } from "./cell-views.ts";
import { cellSymbolPinCount } from "./cell-symbol.ts";

/**
 * A cell file (relative to the cell) → its name relative to the design (the keys `designItems` reads: `exports/…`,
 * `sims/<sim>/runs/…`, `board/…`), the inverse of `placeOf` including derived files and run folders (Qixi Q0008);
 * undefined for files of other views (3D, assembly, …) and the cell's own files.
 */
function designKeyOf(rel: string): string | undefined {
  const pairs: [string, string][] = [
    ["views/schematic/derived/exports/", "exports/"],
    ["views/layout/derived/exports/", "exports/"],
    ["views/schematic/derived/faults/", "sims/faults/"],
    ["views/schematic/derived/", ""],
    ["views/schematic/knowledge/sim/", "sim/"],
    ["views/schematic/", ""],
    ["views/simulation/", "sims/"], // Qixi Q0016
    ["views/spice/", "sims/"],
    ["views/layout/board/", "board/"],
    ["views/layout/", "layout/"],
  ];
  for (const [from, to] of pairs) if (rel.startsWith(from)) return rel === "views/schematic/knowledge/walkthroughs.json" ? "walkthroughs.json" : to + rel.slice(from.length);
  return undefined;
}

/** A design folder's files by their design-relative names: in v6 gathered from the cell's views (Qixi Q0008). */
function designFiles(folder: string): string[] {
  if (!isSchematicView(folder)) return listFiles(folder).map((f) => f.path);
  const cell = itemDir(folder);
  return listFiles(join(cell, "views")).flatMap((f) => designKeyOf(`views/${f.path}`) ?? []);
}

/** Kind and technology of a set of board files (D0248): a GDS is an IC layout (GF180MCU, the IC process we have); a KiCad board says its copper layers. */
export function layoutOf(dir: string, names: string[]): { kind: LayoutTechnology; technology: string; file: string } | undefined {
  const gds = names.find((n) => /\.gds$/i.test(n));
  if (gds) return { kind: "ic", technology: "GF180MCU", file: gds };
  const pcb = names.find((n) => /\.kicad_pcb$/i.test(n));
  if (pcb) {
    // The (layers …) block is near the top; copper layers are the ones named *.Cu.
    let head = "";
    try {
      head = readFileSync(join(dir, pcb), "utf8").slice(0, 64 * 1024);
    } catch {
      /* unreadable: still a board */
    }
    const block = head.match(/\(layers\b([\s\S]*?)\n\s*\)/)?.[1] ?? "";
    const copper = new Set([...block.matchAll(/"([^"]+\.Cu)"/g)].map((m) => m[1])).size;
    return { kind: "pcb", technology: copper ? `${copper}-layer` : "KiCad board", file: pcb };
  }
  const other = names.find((n) => !/\.(step|stp)$/i.test(n));
  return other ? { kind: "pcb", technology: "board", file: other } : undefined;
}

/** A design folder's own board files (board/), as a name list. */
const ownBoard = (folder: string): string[] => {
  const b = boardDirOf(folder);
  return existsSync(b) ? readdirSync(b).filter((n) => !n.startsWith(".")) : [];
};

const newest = (dir: string, rels: string[]): number => Math.max(0, ...rels.map((r) => {
  try {
    return statSync(join(dir, r)).mtimeMs;
  } catch {
    return 0;
  }
}));

/** The workspace's designs, each with its kind (an IC when its board is a GDS; a package when it carries an IC design's die). */
export function workspaceDesigns(workspace: string | undefined): (OtherDesign & { names: string[] })[] {
  const list = scanWorkspace(workspace).map((w) => {
    const lay = layoutOf(boardDirOf(w.dir), ownBoard(w.dir));
    const names = [...new Set([w.name, basename(itemDir(w.dir)), w.id.replace(/^my\//, "")])];
    return { id: w.id, label: w.name, kind: lay?.kind ?? ("pcb" as LayoutTechnology), ...(lay ? { technology: lay.technology } : {}), names, dir: w.dir };
  });
  // A package: a board whose saved sheets name an IC design (its die). Plain text search of the sheet files, capped.
  const ics = list.filter((d) => d.kind === "ic");
  for (const d of list) {
    if (d.kind === "ic" || !ics.length) continue;
    // The schematic's text: schematic.jsonl since v25 (D0482), sheets/*.json before.
    const sheets = join(d.dir, "sheets");
    const v25 = join(d.dir, "schematic.jsonl");
    let text = "";
    if (existsSync(v25)) text = readFileSync(v25, "utf8").slice(0, 4e6);
    else if (existsSync(sheets)) for (const f of listFiles(sheets, 50)) if (text.length < 4e6) text += readFileSync(join(sheets, f.path), "utf8");
    if (!text) continue;
    if (ics.some((ic) => ic.names.some((n) => text.includes(`"${n}"`)))) d.kind = "package";
  }
  return list.map(({ dir: _, ...d }) => d);
}

/**
 * The design's own board, the layout editor's database (`views/layout/layout.jsonl`, D0483; D0236 step 2): its technology's
 * kind and name ("JLC 2-layer"). Batch 14 item 15: Items used to look only at board files, so a board made in Zhinü
 * (test clock amp) had no Board row. Only the head of the file is read for the name when the whole is large.
 */
export function ownLayoutOf(folder: string): { kind: LayoutTechnology; technology: string; file: string } | undefined {
  // layout-store.ts (D0483): the header and technology.json of layout.jsonl, or an old layout.json's head.
  const t = layoutTechnologyOf(layoutDirOf(folder));
  if (!t) return undefined;
  const kind: LayoutTechnology = t.kind === "ic" ? "ic" : t.kind === "package" ? "package" : "pcb";
  return { kind, technology: t.name || "board", file: `${LAYOUT_FOLDER}/${t.file}` };
}

/** DRC and LVS counts of a check result (findings a person waived don't count); LVS findings are the `lvs_*` checks. */
export function checkCounts(r: DrcRunResult | undefined): { drc: number; lvs?: number } | undefined {
  if (!r) return undefined;
  const live = r.report.findings.filter((f) => !f.waived);
  const lvs = live.filter((f) => f.check.startsWith("lvs")).length;
  return { drc: live.length - lvs, ...(r.lvs ? { lvs } : {}) };
}

/**
 * Everything `designItems` needs from disk for the open design. `folder`: its folder in the workspace (if saved);
 * `board`: where its board files are; `drc`: the design's last DRC / LVS (absent: a board shows them as not run).
 */
export function designItemsHost(o: { id: string; label: string; workspace?: string; folder?: string; board?: { dir: string; names: string[] }; drc?: DrcRunResult }): DesignItemsHost {
  const files = o.folder && existsSync(o.folder) ? designFiles(o.folder) : [];
  // The design's own layout first (what DRC checks too, drc-host.ts drcLayout), else its board files.
  const own = o.folder ? ownLayoutOf(o.folder) : undefined;
  const layout = own ?? (o.board ? layoutOf(o.board.dir, o.board.names) : undefined);
  const counts = checkCounts(o.drc);
  // The BOM is written with every save (session.ts), and the plain netlist too (derived/, D0506), so they never go out of date: the rest is compared.
  const outputs = files.filter((f) => f.startsWith("exports/") && f !== "exports/bom.csv");
  const design = files.filter((f) => f.startsWith("sheets/") || f === "project.json" || f === "schematic.jsonl");
  const at = (rels: string[]) => rels.map((r) => placeOf(o.folder!, r));
  const outOfDate = !!o.folder && outputs.length > 0 && newest("", at(design)) > newest("", at(outputs)) + 1000;
  // The board's file by its design-relative name (`board/x.gds`; in v6 the folder is the layout view's, Qixi Q0008).
  const boardFile = own ? own.file : layout && o.board && o.folder && o.board.dir === boardDirOf(o.folder) ? `${BOARD_FOLDER}/${layout.file}` : layout && o.board && o.folder && o.board.dir.startsWith(o.folder) ? relKey(o.folder, join(o.board.dir, layout.file)) : undefined;
  return {
    id: o.id,
    label: o.label,
    ...(layout ? { layout: { kind: layout.kind, technology: layout.technology, ...(boardFile ? { file: boardFile } : {}) } } : {}),
    files,
    ...(outOfDate ? { outputsOutOfDate: true } : {}),
    // A board's checks: their counts when run, else "not run" (null); LVS only on a PCB.
    ...(layout ? { checks: { drc: counts?.drc ?? null, ...(layout.kind === "pcb" ? { lvs: counts ? counts.lvs ?? null : null } : {}) } } : {}),
    ...(own && o.folder ? { measurements: keptMeasurements(o.folder) } : {}),
    // The symbol view (D0507): only a cell with a folder of its own in the knowledge base has one.
    ...(o.folder && existsSync(o.folder) && o.workspace ? { symbol: cellSymbolPinCount(o.folder) } : {}),
    ...(o.folder ? { models: modelEntriesOfCell(itemDir(o.folder)) } : {}),
    // The cell's view folders (Q0029): what the person's Workspace tree lists under it.
    ...(o.folder && existsSync(o.folder) ? { views: viewFoldersOf(itemDir(o.folder)) } : {}),
    // BOM & configs (Qixi Q0022): how many configs the cell's config view has (its row's badge).
    ...(o.folder && o.workspace ? { configs: configCount(o.workspace, itemDir(o.folder)) } : {}),
    designs: workspaceDesigns(o.workspace),
  };
}

/**
 * A cell's view folders (batch 34 w1, Qixi Q0029): the names under `<cell>/views/` that hold a file or folder (an empty
 * folder left behind is no view). Reads names only; writes nothing.
 */
export function viewFoldersOf(cell: string): string[] {
  const views = join(cell, "views");
  try {
    return withBreadboard(cell, readdirSync(views, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".") && readdirSync(join(views, e.name)).some((n) => !n.startsWith("."))).map((e) => e.name).sort());
  } catch {
    return [];
  }
}

/** How many configs a cell has (0: none, or a config view that doesn't read: the window says why). */
function configCount(kb: string, cell: string): number {
  try {
    const text = readCellTableText(kb, cell);
    return text === undefined ? 0 : parseCellTable(text).rows.length;
  } catch {
    return 0;
  }
}

/** The cell's model entries (Qixi Q0020: views/models/<entry>/entry.json), read as they are; a broken one is skipped. */
function modelEntriesOfCell(cell: string): { entry: string; level?: string; source?: string; default?: boolean; link?: string }[] {
  const view = join(cell, "views", "models");
  if (!existsSync(view)) return [];
  const out: { entry: string; level?: string; source?: string; default?: boolean; link?: string }[] = [];
  for (const e of readdirSync(view).sort()) {
    try {
      const d = JSON.parse(readFileSync(join(view, e, "entry.json"), "utf8")) as { level?: string; source?: { kind?: string }; default?: boolean; link?: { cell: string; entry: string } };
      out.push({ entry: e, ...(d.level ? { level: d.level } : {}), ...(d.source?.kind ? { source: d.source.kind } : {}), ...(d.default ? { default: true } : {}), ...(d.link ? { link: `${d.link.cell}:${d.link.entry}` } : {}) });
    } catch {
      // not an entry (or broken): kb check says which
    }
  }
  return out;
}

/** The kept layout measurements' names (D0495); a file this version can't read lists none rather than failing Items. */
function keptMeasurements(folder: string): { id: string; name: string; ai?: boolean }[] {
  try {
    return readMeasureNodes(folder).map((n) => ({ id: n.id, name: n.name, ...(n.prov?.origin === "ai" ? { ai: true } : {}) }));
  } catch {
    return [];
  }
}
