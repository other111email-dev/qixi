/**
 * A Plot window's files (D0505, batch 31 f4, f5): a Plot stands on its own. Its sources are files named by their
 * path in the knowledge base ("disk:workspace:<path>"), never by the cell open elsewhere, so opening, closing or
 * switching cells never changes it. A file in a run folder is named against its own cell and deck (f5).
 *
 * Ben, 2026-12-09: "i want plot to be completely decoupled from whatever have open in workspace, schematic, layout,
 * or anything else. i should be able to use plot independently, look at any arbitrary raw or csv file."
 *
 * Run folders' shapes (where runs live) are M's (Q0016, `sim-setup.ts`: `parseSimPath`); this file only turns ids into paths and
 * back and says what a run folder is in words. Portable (D0019).
 */
import { cellNameOf, designFilePlace } from "@zhinu/kb";
import type { SignalTreeSheet } from "./plot-signals.ts";
import { OLD_SIM_VIEW, parseSimPath, runFolderTime, SIM_VIEW, simPaths, simViewOf } from "./sim-setup.ts";

/** The knowledge base file id of a path in it. */
export const kbFileId = (path: string) => `disk:workspace:${path.replace(/^\/+/, "")}`;

/** A knowledge base file id's path ("disk:workspace:x" or "disk:kb:x"), else undefined. */
export function kbPathOf(fileId: string | undefined): string | undefined {
  const m = fileId?.match(/^disk:(?:workspace|kb):(.+)$/);
  return m ? m[1] : undefined;
}

/** The cell folder a knowledge base path is in (Q0008: `<cell>/views/<view>/…`), or undefined outside any cell. */
export function cellDirOfPath(path: string): string | undefined {
  const i = path.indexOf("/views/");
  return i > 0 ? path.slice(0, i) : undefined;
}

/**
 * A source's ref as a knowledge base file id (D0505 §4): a `disk:design:` ref (a file of the cell that was open, as
 * views before version 6 kept it) is read against `cellDir`, the cell the view belongs to; other refs are kept.
 */
export function kbRefOf(ref: string, cellDir: string | undefined): string {
  const m = ref.match(/^disk:design:(.+)$/);
  if (!m || !cellDir) return ref;
  // A run's file (`sims/<sim>/runs/<time>/…`, D0124) is where Q0016's migration put it, through M's paths.
  const run = m[1]!.match(/^sims\/(.+)$/);
  const sp = run ? parseSimPath(`${cellDir}/views/${OLD_SIM_VIEW}/${run[1]}`) : undefined;
  if (sp?.old && sp.run && sp.file) {
    const rel = sp.kind === "scratch" ? `${simPaths.scratch(sp.run)}/${sp.file}` : sp.kind === "point" ? `${simPaths.point(sp.run, 1, 1, sp.test!)}/${sp.file}` : undefined;
    if (rel) return kbFileId(`${simViewOf(cellDir)}/${rel}`);
  }
  return kbFileId(`${cellDir}/${designFilePlace(m[1]!).replace(/\\/g, "/")}`);
}

/** What a file is, in words, from its path (D0505, the Open… mockup): a run as "tran · 04:31 · divider". */
export interface PlotFileWhat {
  /** "tran · 04:31 · divider", or the file's name. */
  label: string;
  /** The test ("tran"; "scratch": the agent's quick checks), when it is a run's. */
  sim?: string;
  /** The cell folder it belongs to, when it is in one. */
  cellDir?: string;
  /** The cell's name (its folder's). */
  cell?: string;
  /** The run folder (with run.json), when it is a run's file. */
  runDir?: string;
  /** The folder with the deck that made it (a point's test folder; the run folder of an old or scratch run). */
  deckDir?: string;
  /** The point (1-based) of a run with several. */
  point?: number;
  /** "04:31". */
  time?: string;
  /** The agent's quick check (a scratch run, f1): never "latest" for the person's plots. */
  scratch?: boolean;
}

/**
 * A file's place in words: a run's file as "tran · 04:31 · divider" (a point of a run with several: "tran · 04:31 ·
 * point 7 · preamp_tb"); anything else by its name. Run paths are read only through M's `parseSimPath` (Q0016), which
 * reads the old `views/spice/<sim>/runs/<time>/` too.
 */
export function plotFileWhat(path: string): PlotFileWhat {
  const p = path.replace(/\\/g, "/");
  const name = p.split("/").pop() ?? p;
  const cellDir = cellDirOfPath(p);
  const cell = cellDir && cellNameOf(cellDir);
  const sp = parseSimPath(p);
  if (sp && cellDir && sp.run && (sp.kind === "point" || sp.kind === "scratch" || sp.kind === "run")) {
    const iso = runFolderTime(sp.run);
    const time = iso ? iso.slice(11, 16) : sp.run;
    const scratch = sp.kind === "scratch";
    const sim = scratch ? "scratch" : (sp.test ?? "run");
    const dir = p.slice(0, p.lastIndexOf("/"));
    // The old place (`views/spice/<sim>/runs/<t>/`) and scratch runs keep run.json beside the deck.
    const runDir = sp.old || scratch ? dir : `${cellDir}/views/${SIM_VIEW}/${sp.runRel}`;
    const many = sp.kind === "point" && !sp.old && sp.pointDir !== "1";
    return { label: [sim, time, ...(many ? [`point ${sp.point}`] : []), cell].join(" · "), sim, cellDir, ...(cell ? { cell } : {}), runDir, deckDir: dir, ...(sp.point ? { point: sp.point } : {}), time, ...(scratch ? { scratch } : {}) };
  }
  return { label: name, ...(cellDir ? { cellDir } : {}), ...(cell ? { cell } : {}) };
}

/** What `plot.names` answers (D0505, f5): the cell a plot file belongs to, for naming its signals. */
export interface PlotNames {
  /** The cell the file is in: its folder (knowledge base path), name and id; none for a file outside any cell. */
  cell?: { dir: string; name: string; id?: string };
  /** Its sheets, parts and pins (cellSignalSheets), and every net. */
  sheets: SignalTreeSheet[];
  nets: string[];
  /** The run folder's record, when the file is a run's: its simulation, models (SPICE names), net → node map, save all. */
  run?: { sim?: string; models: { ref: string; name: string }[]; nodes?: Record<string, string>; saveAll?: boolean; scratch?: boolean };
}
