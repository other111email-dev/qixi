/**
 * Workbench tabs (PLAN §5.9, D0088): what a person, a file or an agent can
 * ask a view to open. `view.openTab` carries one of these to the person's
 * pages; the page opens it as its own window in the dock (D0079).
 * Portable (D0019).
 */
import { isLanguageChoice, type LanguageChoice } from "./words.ts";
import { checkPlot, type PlotData } from "./plot.ts";
import { type AgentTableData, checkAgentTable } from "./table-sources.ts";

/** "settings" (D0295): the Settings window at a section; "features" (its old name) is read as settings at Add-ons. */
export type TabKind = "pdf" | "browser" | "table" | "plot" | "whiteboard" | "settings" | "3d";
export const TAB_KINDS: TabKind[] = ["pdf", "browser", "table", "plot", "whiteboard", "settings", "3d"];
/** Settings' sections an agent may open (Zhinü D0295; a tool without one shows its first). */
/** "kb": the knowledge base section ("workspace" before D0467, still opens it). */
export const SETTINGS_SECTIONS = ["addons", "agents-ask", "chat", "parts-policy", "hotkeys", "display", "companion", "kb", "usage"] as const;

export interface TabRequest {
  tab: TabKind;
  /** A file in the open design's folder (relative path), e.g. "datasheets/opa1612.pdf" or "exports/bom.csv". */
  file?: string;
  /** A file in the knowledge base by its path from the top (D0505: a Plot's run file, whatever cell is open). */
  kbFile?: string;
  /** A web address (http/https): a datasheet PDF, or a page for the browser tab. */
  url?: string;
  /**
   * Table: "bom" (grouped by value and footprint) or "parts" (one row per part, every field); editing either edits the design.
   * "search": part search at distributors (D0101), with `query`, for the symbol `part` (Use this part).
   * "interconnect": the system's boards, connectors, cables and pins, derived from the system netlist (D0126).
   * D0141, every table in one viewer: "fmea" (the fault library, D0117), "readings" (lab readings, D0116),
   * "datasheet-pins" / "datasheet-chars" (a datasheet reading's tables, with `mpn`, D0135), "op" (a run's
   * operating point, `run` or the latest), "data" (an agent's own table in `rows`).
   */
  table?: TableName;
  /** table "bom": another cell than the open one (Qixi Q0115), by its id. */
  cell?: string;
  /** Datasheet tables: the part number of the reading. */
  mpn?: string;
  /** table "data": an agent's table (checked: ≤ 60 columns, ≤ 5000 rows). */
  rows?: AgentTableData;

  /** Part search: what to search for. */
  query?: string;
  /** Plot: the data itself (see plot.ts for the shape). */
  data?: PlotData;
  /** Plot: a simulation run's plot (its uuid, and which plot: AC 0 magnitude, 1 phase), shown live from the design with its stored view (D0123). */
  run?: string;
  plot?: number;
  /** PDF: page to show first (1-based) and text to find. */
  page?: number;
  /** PDF: a box on that page to outline (PDF points, top-left origin): where a datasheet claim came from (Q0036). */
  box?: { x: number; y: number; w: number; h: number };
  find?: string;
  /** PDF: the part whose datasheet this is (e.g. "U1"), so its pins can be looked up in it. */
  part?: string;
  title?: string;
  /** Whiteboard (D0161): which one to bring forward, by id or name (the Whiteboards window switches to it). */
  whiteboard?: string;
  /** Settings (D0295): the section to show (SETTINGS_SECTIONS). */
  section?: string;
}

export const TABLE_NAMES = ["bom", "parts", "nets", "search", "interconnect", "fmea", "readings", "datasheet-pins", "datasheet-chars", "op", "data"] as const;
export type TableName = (typeof TABLE_NAMES)[number];

/** An http(s) address with a host and no spaces (portable: no URL class in core, D0019). */
const httpUrl = (u: string) => {
  const t = u.trim();
  const scheme = t.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase();
  if (scheme && scheme !== "http" && scheme !== "https") throw new Error(`Only http and https addresses open (got ${scheme}:)`);
  if (!/^https?:\/\/[^\s/?#@]+(?:[/?#]\S*)?$/i.test(t)) throw new Error(`Not a web address: ${u}`);
  return t;
};

/** Check a request from an untrusted client (agent, script) and normalise it; throws a plain message. */
export function checkTabRequest(raw: unknown): TabRequest {
  let r = raw as Partial<TabRequest> | null;
  // The old Features window (D0127) is Settings now (D0295): its id still opens it, at Add-ons.
  if (r && typeof r === "object" && (r.tab as string) === "features") r = { ...r, tab: "settings", section: r.section ?? "addons" };
  if (!r || typeof r !== "object" || !TAB_KINDS.includes(r.tab as TabKind)) throw new Error(`tab must be one of ${TAB_KINDS.join(", ")}`);
  const out: TabRequest = { tab: r.tab! };
  if (r.kbFile !== undefined) {
    const f = String(r.kbFile).replace(/^\/+/, "");
    if (!f || f.split("/").includes("..")) throw new Error("kbFile must be a path inside the knowledge base");
    out.kbFile = f;
  }
  if (r.file !== undefined) {
    const f = String(r.file).replace(/^\/+/, "");
    if (!f || f.split("/").includes("..")) throw new Error("file must be a path inside the design's folder");
    out.file = f;
  }
  if (r.url !== undefined) out.url = httpUrl(String(r.url));
  if (r.table !== undefined) {
    if (!TABLE_NAMES.includes(r.table as TableName)) throw new Error(`table must be one of ${TABLE_NAMES.map((t) => `"${t}"`).join(", ")}`);
    out.table = r.table;
  }
  if (r.cell !== undefined) out.cell = String(r.cell).slice(0, 200);
  if (r.tab === "3d" && !out.cell) throw new Error("tab \"3d\" needs the cell to show (cell: its id)");
  if (r.mpn !== undefined) out.mpn = String(r.mpn).slice(0, 80);
  if (r.rows !== undefined) out.rows = checkAgentTable(r.rows);

  if (r.data !== undefined) out.data = checkPlot(r.data);
  if (r.run !== undefined) out.run = String(r.run).slice(0, 64);
  if (r.plot !== undefined) out.plot = Math.max(0, Math.floor(Number(r.plot)) || 0);
  if (r.page !== undefined) out.page = Math.max(1, Math.floor(Number(r.page)) || 1);
  if (r.find !== undefined) out.find = String(r.find).slice(0, 200);
  if (r.part !== undefined) out.part = String(r.part).slice(0, 50);
  if (r.query !== undefined) out.query = String(r.query).slice(0, 200);
  if (r.title !== undefined) out.title = String(r.title).slice(0, 80);
  if (r.whiteboard !== undefined) out.whiteboard = String(r.whiteboard).slice(0, 120);
  if (r.section !== undefined) {
    const section = String(r.section) === "workspace" ? "kb" : String(r.section); // its name before D0467
    if (!(SETTINGS_SECTIONS as readonly string[]).includes(section)) throw new Error(`section must be one of ${SETTINGS_SECTIONS.join(", ")}`);
    out.section = section;
  }
  switch (out.tab) {
    case "whiteboard":
      if (!out.whiteboard) throw new Error("A whiteboard tab needs whiteboard (its id or name)");
      break;
    case "pdf":
      if (!out.file && !out.url) throw new Error("A PDF tab needs a file or a url");
      break;
    case "table":
      if (!out.file && !out.table && !out.rows) throw new Error('A table tab needs a file (a .csv), a table ("bom", "parts", "search", "interconnect", …) or rows');
      if (out.rows && !out.table) out.table = "data";
      if (out.table === "data" && !out.rows) throw new Error('table "data" needs rows: {columns, rows}');
      if ((out.table === "datasheet-pins" || out.table === "datasheet-chars") && !out.mpn) throw new Error("A datasheet table needs mpn (the part number of the reading)");
      break;
    case "plot":
      if (!out.file && !out.kbFile && !out.data && !out.run) throw new Error("A plot tab needs a file (.csv, .raw or .json), data or a simulation run");
      break;
  }
  return out;
}

/**
 * Open a text file in the person's file viewer at a line, with lines highlighted (D0142, item 10):
 * a file in the design's folder (`root` "design", the default) or the knowledge base ("kb"; "workspace" before D0467, still accepted).
 * Lines are 1-based; `lines` is the range to highlight (default just `line`).
 */
export interface FileRequest {
  file: string;
  root?: "design" | "kb";
  line?: number;
  lines?: [number, number];
}

/** Check a file request from an untrusted client (agent, script); throws a plain message. */
export function checkFileRequest(raw: unknown): FileRequest {
  const r = raw as Partial<FileRequest> | null;
  const f = String(r?.file ?? "").replace(/^\/+/, "");
  if (!f || f.split("/").includes("..")) throw new Error("file must be a path inside the cell's folder or the knowledge base");
  const out: FileRequest = { file: f.slice(0, 400) };
  if (r!.root !== undefined) {
    const root = r!.root as string;
    if (root !== "design" && root !== "kb" && root !== "workspace") throw new Error('root must be "design" or "kb"');
    out.root = root === "design" ? "design" : "kb";
  }
  const n = (v: unknown) => Math.max(1, Math.floor(Number(v)) || 1);
  if (r!.lines !== undefined) {
    if (!Array.isArray(r!.lines) || r!.lines.length !== 2) throw new Error("lines is [first, last] (1-based)");
    const [a, b] = [n(r!.lines[0]), n(r!.lines[1])];
    out.lines = [Math.min(a, b), Math.max(a, b)];
  }
  if (r!.line !== undefined) out.line = n(r!.line);
  else if (out.lines) out.line = out.lines[0];
  return out;
}

/** Which tab a file opens in, by its name; undefined: as text. */
export function tabForFile(path: string): TabKind | undefined {
  const p = path.toLowerCase();
  if (p.endsWith(".pdf")) return "pdf";
  if (/\.(csv|tsv)$/.test(p)) return "table";
  if (/\.plot\.json$/.test(p) || /(^|\/)(sim|plots?)\/[^/]+\.json$/.test(p)) return "plot";
  // ngspice raw files: a run's out.raw (D0124, D0123).
  if (p.endsWith(".raw")) return "plot";
  return undefined;
}

/**
 * A datasheet field's value → what opens it: always the PDF tab (D0092), for
 * files of the design and web addresses alike. A web address that turns out
 * not to be a PDF (a product page) gets a card there with Open in browser and
 * the browser tile. Undefined when it's empty or "~".
 */
export function datasheetTarget(value: string): TabRequest | undefined {
  const v = value.trim();
  if (!v || v === "~") return undefined;
  if (/^https?:\/\//i.test(v)) return { tab: "pdf", url: v };
  if (/^www\./i.test(v)) return { tab: "pdf", url: `https://${v}` };
  if (/\.pdf$/i.test(v) && !v.startsWith("/") && !v.includes("${") && !v.split("/").includes("..")) return { tab: "pdf", file: v };
  return undefined;
}

/**
 * Ask the person's schematic view to explode sub-sheets in place (D0081, D0091, D0187):
 * a view setting, so it changes nothing in the design. Exploding is on/off and always every
 * level inside (D0187); `levels` stays for older callers.
 */
export interface ExplodeRequest {
  /** Which sub-sheet box on the sheet shown: its name (e.g. "Power"), its path or uuid. Omitted: every sub-sheet on the sheet shown. */
  sheet?: string;
  /** 0 collapses it; any number above 0, "all", or leaving it out explodes it, all levels (D0187). */
  levels?: number | "all";
}

/** Check an explode request from an untrusted client and normalise it; throws a plain message. */
export function checkExplodeRequest(raw: unknown): ExplodeRequest {
  const r = raw as Partial<ExplodeRequest> | null;
  if (!r || typeof r !== "object") throw new Error("expected { sheet?, levels? }");
  let levels: number | "all";
  if (r.levels === undefined || r.levels === "all") levels = "all";
  else if (typeof r.levels === "number" && Number.isFinite(r.levels) && r.levels >= 0 && r.levels <= 100) levels = Math.floor(r.levels);
  else throw new Error('levels must be 0 (collapse), a number above 0 or "all" (explode, all levels), or left out');
  const out: ExplodeRequest = { levels };
  if (r.sheet !== undefined && String(r.sheet).trim()) out.sheet = String(r.sheet).trim().slice(0, 200);
  return out;
}

/**
 * Settings kept in each browser, not by the server (batch 29 f3, Zhinü D0498): the theme, the key strip and the view cube. An agent
 * changes them with `view.setLocal`; every window of the person it acts for gets a `local` event, in Zhinü and Niulang,
 * and applies it as if the person had picked it on the Settings page. Additive in zhinu/v4 (an optional method and
 * event: an older page ignores the event, and the agent hears `delivered: 0`).
 */
export interface LocalSetting {
  /** Light, dark or follow the system. Each app keeps its own choice; an agent's choice goes to both. */
  theme?: "system" | "light" | "dark";
  /** Show (true) or hide (false) the key strip under the schematic, the layout and the 3D view. */
  keyStrip?: boolean;
  /** Show the 3D views' view cube, for each kind of screen (batch 50 item 16): each window applies both, and shows its own kind's. */
  viewCube?: { phone?: boolean; computer?: boolean };
  /** The interface's language (Qixi Q0560): each window loads again in it. */
  language?: LanguageChoice;
  /** Times of day with 12 or 24 hours, or as the browser's language has them. */
  clock?: "auto" | "12" | "24";
}

/** Check a `view.setLocal` request from an untrusted client; throws a plain message. */
export function checkLocalSetting(raw: unknown): LocalSetting {
  const r = raw as Partial<LocalSetting> | null;
  if (!r || typeof r !== "object") throw new Error("view.setLocal needs theme, keyStrip, clock, viewCube and/or language");
  const out: LocalSetting = {};
  if (r.theme !== undefined) {
    if (!["system", "light", "dark"].includes(r.theme as string)) throw new Error('theme is "system", "light" or "dark"');
    out.theme = r.theme;
  }
  if (r.keyStrip !== undefined) {
    if (typeof r.keyStrip !== "boolean") throw new Error("keyStrip is true (shown) or false (hidden)");
    out.keyStrip = r.keyStrip;
  }
  if (r.language !== undefined) {
    if (!isLanguageChoice(r.language)) throw new Error('language is "auto" (the browser\'s), "en" or "zh-CN"');
    out.language = r.language;
  }
  if (r.clock !== undefined) {
    if (!["auto", "12", "24"].includes(r.clock as string)) throw new Error('clock is "auto", "12" or "24"');
    out.clock = r.clock;
  }
  if (r.viewCube !== undefined) {
    const v = r.viewCube as Record<string, unknown> | null;
    if (!v || typeof v !== "object" || !Object.keys(v).length || Object.entries(v).some(([k, on]) => (k !== "phone" && k !== "computer") || typeof on !== "boolean")) throw new Error("viewCube is { phone and/or computer: true (shown) or false (hidden) }");
    out.viewCube = { ...(v.phone !== undefined ? { phone: v.phone as boolean } : {}), ...(v.computer !== undefined ? { computer: v.computer as boolean } : {}) };
  }
  if (!Object.keys(out).length) throw new Error("view.setLocal needs theme, keyStrip, clock, viewCube and/or language");
  return out;
}

/**
 * Pointing at a control of the page itself by the name it has there (Qixi Q0127): a button, a menu, a field. An agent asks with
 * `view.point`; each page of the person it acts for gets a `point` event, looks for it, rings it and answers what it found with
 * `view.pointed`. It only points: nothing is pressed. Additive in zhinu/v6: an older page doesn't answer, and the agent hears that.
 */
export interface PointRequest {
  /** The name on it, or the one a screen reader says: "Files", "Simulate". */
  control?: string;
  /** Which window it is in, by its title; "bar" for the bar. */
  window?: string;
  /** A few words shown beside it. */
  text?: string;
  /** Take the ring away. */
  clear?: true;
}
/** What one page found. */
export interface PointAnswer {
  /** The name of what is ringed now, and where it is. */
  found?: { name: string; where?: string; /** No room for the words beside it, which are never left out: so no ring. */ covered?: boolean };
  /** What was opened or brought forward to show it. */
  opened?: string;
  /** Others of that name, which aren't ringed: where. */
  others?: string[];
  /** Nothing fits: the names that are there, and the open windows. */
  there?: string[];
  windows?: string[];
  /** Of those, the ones that are tabs of one window (Zhinü D0595), each window's in one list, the tab in front first. */
  tabs?: string[][];
  /** A ring was there and is gone (`clear`). */
  cleared?: boolean;
  /** The page is in a tab behind another one, or its window is down. */
  hidden?: boolean;
  app: "zhinu" | "niulang";
  phone?: boolean;
}

/** Check a `view.point` request from an untrusted client; throws a plain message. */
export function checkPoint(raw: unknown): PointRequest {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (r["clear"] === true) return { clear: true };
  const say = (k: string, most: number) => (typeof r[k] === "string" ? (r[k] as string).trim().slice(0, most) : "");
  const control = say("control", 100), window = say("window", 100), text = say("text", 160);
  if (!control) throw new Error("view.point needs control: the name of a button, menu or field as the person sees it");
  return { control, ...(window ? { window } : {}), ...(text ? { text } : {}) };
}
const names = (v: unknown, most: number): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, most).map((x) => x.slice(0, 100)) : []);
/** A page's answer, held to its shape: it goes into an agent's words. */
export function checkPointAnswer(raw: unknown): PointAnswer {
  const r = (raw ?? {}) as Partial<Record<keyof PointAnswer, unknown>>, f = r.found as { name?: unknown; where?: unknown; covered?: unknown } | undefined;
  const [name, where, opened] = names([f?.name ?? "", f?.where ?? "", r.opened ?? ""], 3) as [string, string, string];
  return {
    app: r.app === "niulang" ? "niulang" : "zhinu",
    ...(name ? { found: { name, ...(where ? { where } : {}), ...(f?.covered === true ? { covered: true } : {}) } } : {}), ...(opened ? { opened } : {}),
    ...(r.others ? { others: names(r.others, 10) } : {}), ...(r.there ? { there: names(r.there, 80) } : {}), ...(r.windows ? { windows: names(r.windows, 30) } : {}),
    ...(Array.isArray(r.tabs) ? { tabs: r.tabs.slice(0, 15).map((t) => names(t, 15)).filter((t) => t.length > 1) } : {}),
    ...(r.cleared === true ? { cleared: true } : {}), ...(r.hidden === true ? { hidden: true } : {}), ...(r.phone === true ? { phone: true } : {}),
  };
}
