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
 * The one exception to "no children" (Q0067; Ben, 2026-12-25: "I was thinking breadboard wouldn't that just be an
 * assembly?"): a cell with a breadboard has it under its Assembly row, beside the assembly made by hand, if there is one.
 * A click on that Assembly row opens the one made by hand, else the breadboard. Pure: both apps and their unit tests use it.
 */
import type { TreeMenuItem, TreeRow } from "./ItemsTree.tsx";

export type CellViewKey = "schematic" | "code" | "symbol" | "layout" | "breadboard" | "config" | "datasheet" | "models" | "3d" | "assembly" | "drawing" | "whiteboard";
export type QixiApp = "zhinu" | "niulang";

/** The order of the rows, the same in both apps (Q0029). The folder names are `views/<key>/` (kb cell-paths VIEW_NAMES). */
export const CELL_VIEW_ORDER: readonly CellViewKey[] = ["schematic", "code", "symbol", "layout", "config", "datasheet", "models", "3d", "assembly", "breadboard", "drawing", "whiteboard"];
export const CELL_VIEW_WORD: Record<CellViewKey, string> = { schematic: "Schematic", code: "Code", symbol: "Symbol", layout: "Layout", breadboard: "Breadboard", config: "BOM & configs", datasheet: "Datasheet", models: "Models", "3d": "3D", assembly: "Assembly", drawing: "Drawing", whiteboard: "Whiteboard" };
/** Emoji only in trees (Q0003): the mockup's icons. */
export const CELL_VIEW_ICON: Record<CellViewKey, string> = { schematic: "📄", code: "📜", symbol: "🔣", layout: "▦", breadboard: "🍞", config: "🧩", datasheet: "📑", models: "📈", "3d": "🧊", assembly: "⚙️", drawing: "📐", whiteboard: "🖍" };
/**
 * Which app opens a view (Zhinü D0347 rule 1: one library, each tool shows the views it can use). The whiteboard view
 * (Qixi Q0031: a 2D sketch of the cell, each board a page) opens in whichever app the person is in: `both`.
 */
export const CELL_VIEW_APP: Record<CellViewKey, QixiApp | "both"> = { schematic: "zhinu", code: "zhinu", symbol: "zhinu", layout: "zhinu", breadboard: "niulang", config: "zhinu", datasheet: "zhinu", models: "zhinu", "3d": "niulang", assembly: "niulang", drawing: "niulang", whiteboard: "both" };
/** Whether `app` opens view `k` itself (else it says "in …" and opens the other app). */
export const opensIn = (k: CellViewKey, app: QixiApp) => CELL_VIEW_APP[k] === app || CELL_VIEW_APP[k] === "both";
export const APP_WORD: Record<QixiApp, string> = { zhinu: "Zhinü", niulang: "Niulang" };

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
}

/**
 * The view folder names of a cell (`views/<name>/`, anything inside) → the views the tree lists, in its order. Names
 * the tree doesn't list (simulation, firmware, software, a view of another name) are left out: their windows are
 * elsewhere (simulation runs in the Plot window, Q0029).
 */
export function listedViews(folders: readonly string[]): CellViewKey[] {
  const have = new Set(folders);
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
    const other = at !== app && at !== "both" ? `in ${APP_WORD[at]}` : undefined;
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
  const board = byKey.has("breadboard"), made = byKey.has("assembly");
  const rows: TreeRow[] = CELL_VIEW_ORDER.filter((k) => byKey.has(k) && !(k === "breadboard" && made)).map((k) => {
    if (!board || (k !== "assembly" && k !== "breadboard")) return row(k);
    const kids: TreeRow[] = [...(made ? [{ ...row("assembly"), label: cellLabel, hint: `${cellLabel}: the parts placed and joined` }] : []), { ...row("breadboard"), hint: `Breadboard · ${cellLabel}: its schematic laid out as parts and wires` }];
    return { ...row(k), label: CELL_VIEW_WORD.assembly, icon: CELL_VIEW_ICON.assembly, hint: made ? row("assembly").hint! : `Assembly · ${cellLabel}: a breadboard, laid out from the schematic`, children: kids };
  });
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
  return rows.filter((r) => !r.link && r.key !== KNOWLEDGE_ROW).map((r) => `${r.label}${r.badge ? ` [${r.badge}]` : ""}${r.note ? ` (${r.note})` : ""}${r.children ? `: ${r.children.map((c) => c.label).join(" and ")}` : ""}`).join(", ");
}
