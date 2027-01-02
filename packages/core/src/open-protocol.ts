/**
 * The shared Open… dialog's session methods (batch 31 f4 / f7, Qixi Q0017): the places on its left (Recent runs,
 * Cells, Knowledge base, This computer) and a folder listing for each. Additive in zhinu/v4 (optional methods: an
 * older server answers "unknown method" and the dialog says so).
 *
 * Paths in the knowledge base are relative to it, with forward slashes; on This computer they are absolute.
 * This computer is the person's only: an agent asking for it is refused (Ben, 2026-12-09: "This computer (home
 * folder, any path; the person only, never an agent)").
 */

/** One row of a folder listing. */
export interface BrowseEntry {
  /**
   * The name shown. A folder whose only child is a folder is shown with that child, and so on down (VS Code's
   * compact folders, f7): "2026-12-09_04-12-03/points/1/ac", one row, one click to the files.
   */
  name: string;
  dir: boolean;
  size?: number;
  /** Modified time, ms. */
  mtime?: number;
}

export interface BrowseListing {
  place: "kb" | "computer";
  /** The folder listed: relative to the knowledge base ("" is its top), or absolute on This computer. */
  dir: string;
  /** The folder above, in the same form; absent at the top. */
  parent?: string;
  /** Folders first, then files, each by name. */
  entries: BrowseEntry[];
  /** More entries than are listed. */
  truncated?: boolean;
}

/** A simulation run folder, shown by what it is ("tran · 04:31 · divider") with its path under it. */
export interface RecentRun {
  /** The run folder, relative to the knowledge base. */
  path: string;
  /** The cell the run belongs to: its folder name, and its folder relative to the knowledge base. */
  cell: string;
  cellPath: string;
  /** The project folder the cell is in, if any. */
  project?: string;
  /** What ran, in words: the simulation or tests ("tran", "ac + tran"), or "scratch" for the agent's quick checks. */
  what: string;
  /** "tran · 04:31 · divider": what, the time in the folder's name, the cell. */
  label: string;
  /** When it ran (ISO), and who ran it, when the run says. */
  at?: string;
  by?: string;
  /** The run's own name, if it was given one ("open loop"). */
  name?: string;
  /** Points in the run (one run shape, f7); 1 for a plain run. */
  points: number;
  /** The agent's quick checks (a scratch run, f1 / f7). */
  scratch: boolean;
  /** Its plottable files (out.raw, .csv), relative to the knowledge base; the first is the one a click opens. */
  files: string[];
  /** The run failed: its record's words, or its points' when every one of them failed (D0587). */
  error?: string;
  /** Why it isn't a plain finished run, in a few words for the list: "stopped after 60 s", "still running". Additive (D0587). */
  why?: string;
  /** Points with a failed test or spec (run.json format 2, Q0016). */
  failed?: number;
  /** The cell's config it ran (Qixi Q0022), when the run says; absent: As drawn. Additive (b16, D0513). */
  config?: string;
  /** It has a saved plot view (`plot-view.json`, D0123): it opens in it. Additive (b16). */
  savedView?: boolean;
  /**
   * A run with several points: each point, by its folder under points/, with what it ran at ("G = 1000") and its
   * plottable files. Open… lists them under the run (▸, b16); absent on a one-point run. Additive (b16, D0513).
   */
  pointList?: RunPoint[];
  /** What the points vary, short: "G 1000, 800, 600". Additive (b16). */
  varies?: string;
}

/** One point of a run, for Open… (b16, D0513). */
export interface RunPoint {
  /** Its folder under points/ ("1", "07"). */
  dir: string;
  /** What it ran at: "G = 1000", "corner ff · 85 °C"; else "point 2". */
  label: string;
  /** Its plottable files, relative to the knowledge base; the first is the one a click opens. */
  files: string[];
  /** Its first file has a saved plot view. */
  savedView?: boolean;
}

/**
 * A unit's capture (a scope or logger file under `<cell>/production/units/<serial>/captures/`), listed beside the
 * runs so Open… finds it without browsing (batch 31 P, D0505; what the Plot's "Runs and captures" menu listed, D0497).
 */
export interface RecentCapture {
  /** The file, relative to the knowledge base. */
  path: string;
  cell: string;
  cellPath: string;
  project?: string;
  /** The unit's serial (its folder under production/units/). */
  unit: string;
  /** "capture · 10:00 · RC-9 · divider". */
  label: string;
  /** When it was captured (ISO): from the file's name, else its time on disk. */
  at?: string;
}

/** A cell of the knowledge base, for the Cells place. */
export interface PlaceCell {
  name: string;
  /** Its folder, relative to the knowledge base. */
  path: string;
  project?: string;
  /** Its simulation folder, relative to the knowledge base, when it has one. */
  simulation?: string;
}

export interface OpenPlaces {
  /** The knowledge base's folder (absolute), for showing only. */
  kb: string;
  cells: PlaceCell[];
  /** Every cell's runs, newest first. */
  runs: RecentRun[];
  /** Every cell's units' captures, newest first (optional: servers before batch 31 P send none). */
  captures?: RecentCapture[];
  /** Where runs live, in words, for the Cells place. */
  runsRule: string;
  /** This computer is offered (people only). */
  computer: boolean;
  /** The home folder on This computer (people only). */
  home?: string;
}

export interface OpenDialogMethods {
  /** The Open… dialog's places: the cells and every run, newest first (f4). Reads only. */
  "files.openPlaces": { params: { limit?: number }; result: OpenPlaces };
  /**
   * A folder's folders and files for the Open… dialog (f4): in the knowledge base (`dir` relative, default its top)
   * or on This computer (`dir` absolute or `~/…`, default home; people only). Single-child folders come compacted (f7).
   */
  "files.browse": { params: { place: "kb" | "computer"; dir?: string }; result: BrowseListing };
}
