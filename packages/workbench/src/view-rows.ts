/**
 * The Workspace tree's rows under a cell: its views, the same in both apps (batch 34 w1, Qixi Q0029; mockup
 * docs/mockups/workspace-tree-batch-34.html, revision 2).
 *
 * Ben, 2026-12-12: "workspace becomes just quick way to open up windows for each view, then in those windows, you see
 * more what you need / dont want workspace tab becoming cluttered". So under a cell: one row per folder in its
 * `views/`, in one order in both apps (Schematic, Code (D0529), Symbol, Layout, BOM & configs, Datasheet, Models, 3D, Assembly,
 * Drawing, Whiteboard: Q0031), only the ones it has, no children (a click opens that view's window), then 📖 Knowledge (the
 * cell's wiki, Q0043: not a view, its own row), then Add a view… (what's missing that
 * this app can start). A view of the other app says "in Zhinü" / "in Niulang" and opens there. A view may carry one
 * badge (the check result, a count).
 *
 * A breadboard is no view (Q0072; Ben, 2026-12-25: "breadboard isn't a view. Assembly is the view and only view"): a cell
 * whose schematic is on a breadboard has an Assembly, one row like any other, whether parts were placed by hand too or not.
 * It is the same assembly in both: it opens in the 3D window, probed with its schematic (Q0099). Pure: both apps and their unit tests use it.
 */
import type { TreeMenuItem, TreeRow } from "./ItemsTree.tsx";

export type CellViewKey = "schematic" | "code" | "symbol" | "layout" | "config" | "datasheet" | "models" | "3d" | "assembly" | "drawing" | "whiteboard";
export type QixiApp = "zhinu" | "niulang";

/** The order of the rows, the same in both apps (Q0029). The folder names are `views/<key>/` (kb cell-paths VIEW_NAMES). */
export const CELL_VIEW_ORDER: readonly CellViewKey[] = ["schematic", "code", "symbol", "layout", "config", "datasheet", "models", "3d", "assembly", "drawing", "whiteboard"];
export const CELL_VIEW_WORD: Record<CellViewKey, string> = { schematic: "Schematic", code: "Code", symbol: "Symbol", layout: "Layout", config: "BOM & configs", datasheet: "Datasheet", models: "Models", "3d": "3D", assembly: "Assembly", drawing: "Drawing", whiteboard: "Whiteboard" };
/** Emoji only in trees (Q0003): the mockup's icons. */
export const CELL_VIEW_ICON: Record<CellViewKey, string> = { schematic: "📄", code: "📜", symbol: "🔣", layout: "🖼️", config: "🧩", datasheet: "📑", models: "📈", "3d": "🧊", assembly: "⚙️", drawing: "📐", whiteboard: "🖍" };
/**
 * Which app opens a view (Zhinü D0347 rule 1: one library, each tool shows the views it can use). The whiteboard view
 * (Qixi Q0031: a 2D sketch of the cell, each board a page) opens in whichever app the person is in: `both`.
 */
export const CELL_VIEW_APP: Record<CellViewKey, QixiApp | "both"> = { schematic: "zhinu", code: "zhinu", symbol: "zhinu", layout: "zhinu", config: "zhinu", datasheet: "zhinu", models: "zhinu", "3d": "niulang", assembly: "niulang", drawing: "niulang", whiteboard: "both" };
/** Whether `app` opens view `k` itself (else it says "in …" and opens the other app). */
export const opensIn = (k: CellViewKey, app: QixiApp) => CELL_VIEW_APP[k] === app || CELL_VIEW_APP[k] === "both";
/** Niulang's views that open in Zhinü's page: in its 3D window (batch 50, Q0090), an assembly with a breadboard too (Q0099), a drawing in its own window (Q0100). */
export const IN_ZHINU_TOO: ReadonlySet<CellViewKey> = new Set<CellViewKey>(["3d", "assembly", "drawing"]);
export const APP_WORD: Record<QixiApp, string> = { zhinu: "the main window", niulang: "3D" };

/** The row keys: `view:<key>`, and Add a view…. */
export const VIEW_ROW = "view:";
export const ADD_VIEW_ROW = "add-view";
/**
 * The cell's Knowledge row (Qixi Q0043, batch 38 b6): "📖 Knowledge" after its views and before Add a view…, in both
 * apps, for project and library cells; a click opens the Knowledge window (the wiki). Knowledge isn't a view (Q0037),
 * so it is its own row, not one of `views/`. Ben, 2026-12-15: "knowledge in workspace would be nice"; "lets have
 * knowledge stay 📖 for now" (📖 is used nowhere else; 📚 is a library cell).
 */
export const KNOWLEDGE_ROW = "knowledge";
export const KNOWLEDGE_ICON = "📖";
export const viewRowKey = (k: CellViewKey) => `${VIEW_ROW}${k}`;
/** The view a row key names (undefined: not a view row). */
export const viewOfRowKey = (key: string | undefined): CellViewKey | undefined => (key?.startsWith(VIEW_ROW) && (CELL_VIEW_ORDER as readonly string[]).includes(key.slice(VIEW_ROW.length)) ? (key.slice(VIEW_ROW.length) as CellViewKey) : undefined);

/** One view the cell has, with what its row shows (one badge at most, Q0029). */
export interface CellView {
  key: CellViewKey;
  /** The row's word when it isn't the view's ("Package layout"). */
  label?: string;
  badge?: string;
  tone?: TreeRow["tone"];
  /** Muted words after it ("footprint", "JLC 2-layer", "4 features"). */
  note?: string;
  hint?: string;
  /** This app opens it, though CELL_VIEW_APP says the other: in Zhinü, what has a window there (IN_ZHINU_TOO). */
  here?: boolean;
}

/** A project cell's folders for `listedViews`: an assembly has a BOM whether or not a variant was ever made (Qixi Q0115). A library cell is bought as one part: it has none. */
export const withBom = (folders: readonly string[]): readonly string[] => (folders.includes("assembly") ? [...folders, "config"] : folders);

/**
 * The view folder names of a cell (`views/<name>/`, anything inside) → the views the tree lists, in its order. Names
 * the tree doesn't list (simulation, firmware, software, a view of another name) are left out: their windows are
 * elsewhere (simulation runs in the Plot window, Q0029).
 */
export function listedViews(folders: readonly string[]): CellViewKey[] {
  // `views/breadboard/` holds the breadboard's part of the assembly (Niulang 0257, 0263): a folder, no view of its own.
  const have = new Set(folders.map((f) => (f === "breadboard" ? "assembly" : f)));
  return CELL_VIEW_ORDER.filter((k) => have.has(k));
}

/**
 * The rows under a cell in `app`'s Workspace: its views (no children), the other app's marked "in …", then 📖 Knowledge, then Add a view…
 * when `add` names views this app can start (a click on it offers them; no children either).
 */
export function cellViewRows(app: QixiApp, cellLabel: string, views: readonly CellView[], add: readonly { key: CellViewKey; run(): void; label?: string }[] = []): TreeRow[] {
  const byKey = new Map(views.map((v) => [v.key, v]));
  const row = (k: CellViewKey): TreeRow => {
    const v = byKey.get(k)!;
    const at = CELL_VIEW_APP[k];
    const other = at !== app && at !== "both" && !v.here ? `in ${APP_WORD[at]}` : undefined;
    const word = v.label ?? CELL_VIEW_WORD[k];
    return {
      key: viewRowKey(k),
      label: word,
      icon: CELL_VIEW_ICON[k],
      ...(v.badge ? { badge: v.badge } : {}),
      ...(v.tone ? { tone: v.tone } : {}),
      // The other app's view says so (its note), before any of its own words.
      ...(other || v.note ? { note: [other, v.note].filter(Boolean).join(" · ") } : {}),
      hint: v.hint ?? `${word} · ${cellLabel}${other ? ` · opens ${other}` : ""}`,
    };
  };
  const rows: TreeRow[] = CELL_VIEW_ORDER.filter((k) => byKey.has(k)).map(row);
  rows.push({ key: KNOWLEDGE_ROW, label: "Knowledge", icon: KNOWLEDGE_ICON, hint: `Knowledge · ${cellLabel}: its wiki (what it is for, how it works, parts, nets, groups, chains, probes, FMEA, notes)` });
  const missing = add.filter((a) => !byKey.has(a.key));
  if (missing.length) {
    const choices: TreeMenuItem[] = missing.map((a) => ({ label: a.label ?? CELL_VIEW_WORD[a.key], run: a.run }));
    rows.push({ key: ADD_VIEW_ROW, label: "＋ Add a view…", link: true, hint: `A new view of ${cellLabel}: ${missing.map((a) => a.label ?? CELL_VIEW_WORD[a.key]).join(", ")}`, choices });
  }
  return rows;
}

/** The views in words, for an agent or a test: "Schematic [ERC ✓], 3D (in Niulang)". */
export function cellViewsText(rows: readonly TreeRow[]): string {
  return rows.filter((r) => !r.link && r.key !== KNOWLEDGE_ROW).map((r) => `${r.label}${r.badge ? ` [${r.badge}]` : ""}${r.note ? ` (${r.note})` : ""}`).join(", ");
}
