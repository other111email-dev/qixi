/**
 * How the BOM & configs window is set up (Qixi Q0115, batch 54): what a person's columns and shops are (their
 * preferences), and what the agent's one tool may set: view, variant, how many, columns, what is open, the search.
 * Ben, 2026-12-27: "make sure the AI agent can configure it, so for beginners, ai agent can open up bom and config with
 * most columns hidden". The window says who set it up, and Undo puts back what was there.
 *
 * Portable (D0019): no DOM, no Node.
 */
import { BUY_GROUPS, type BuyGroup } from "./buy-list.ts";
import type { WholeBom } from "./whole-bom.ts";

/** In the order they are shown. The price is only on To buy; it is never looked up on its own. */
export const BOM_COLUMNS = ["refs", "partNumber", "maker", "makerNumber", "price"] as const;
export type BomColumn = (typeof BOM_COLUMNS)[number];
export const BOM_COLUMN_WORD: Record<BomColumn, string> = { refs: "Refs", partNumber: "Part number", maker: "Maker", makerNumber: "Maker's number", price: "Price" };
export const BOM_COLUMNS_DEFAULT: readonly BomColumn[] = ["refs", "partNumber"];

/** A shop or a board maker a person uses: its name, and where to go. Qixi names none itself. */
export interface BomShop {
  name: string;
  url?: string;
}
export interface BomPrefs {
  columns?: BomColumn[];
  shops?: BomShop[];
  boardMakers?: BomShop[];
}

const isColumn = (v: unknown): v is BomColumn => (BOM_COLUMNS as readonly unknown[]).includes(v);
const columnsOf = (v: unknown): BomColumn[] => {
  if (!Array.isArray(v) || !v.every(isColumn)) throw new Error(`columns are any of ${BOM_COLUMNS.join(", ")}`);
  return BOM_COLUMNS.filter((c) => v.includes(c));
};

/** One shop as typed; throws in words. Only web addresses: the window opens them. */
export function checkShop(v: unknown): BomShop {
  const s = v as Partial<BomShop> | null;
  const name = typeof s?.name === "string" ? s.name.trim() : "", url = typeof s?.url === "string" ? s.url.trim() : "";
  if (!name || name.length > 60) throw new Error("A shop needs a name (up to 60 letters)");
  if (url && (url.length > 500 || !/^https?:\/\/[^\s/?#@]+(?:[/?#]\S*)?$/i.test(url))) throw new Error("The address must start with https:// or http://");
  return { name, ...(url ? { url } : {}) };
}

/** A patch of a person's BOM preferences, over what they have. Throws in words. */
export function checkBomPrefs(patch: unknown, cur: BomPrefs = {}): BomPrefs {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) throw new Error("bom is { columns?, shops?, boardMakers? }");
  const out: BomPrefs = { ...cur };
  for (const [k, v] of Object.entries(patch)) {
    if (k === "columns") out.columns = columnsOf(v);
    else if (k === "shops" || k === "boardMakers") {
      if (!Array.isArray(v) || v.length > 30) throw new Error(`bom.${k} is a list of up to 30`);
      const list = v.map(checkShop);
      if (new Set(list.map((s) => s.name.toLowerCase())).size < list.length) throw new Error("Two of them have the same name");
      out[k] = list;
    } else throw new Error(`bom has no setting "${k}"`);
  }
  return out;
}

/** What to set in the window; what isn't named goes to its plain state (nothing searched, only the top level open). */
export interface BomViewRequest {
  /** The cell; none: the open one. */
  cell?: string;
  view: "tree" | "list";
  /** The variant shown in the tree, or "all" side by side. */
  variant?: string;
  onlyDifferences?: boolean;
  /** To buy: how many of each variant. Only in the window until the person presses Keep. */
  build?: Record<string, number>;
  columns?: BomColumn[];
  open?: "top" | "all";
  find?: string;
  /** To buy: groups folded away. */
  closed?: BuyGroup[];
  /** What the window shows now, in a sentence: said after "Set up by the AI." */
  note: string;
}

/** Check a request from an agent; throws a plain message. `w`: also that it has these variants. */
export function checkBomView(raw: unknown, w?: WholeBom): BomViewRequest {
  const r = raw as Partial<BomViewRequest> | null;
  if (!r || typeof r !== "object" || (r.view !== "tree" && r.view !== "list")) throw new Error('view must be "tree" (what\'s in it) or "list" (to buy)');
  const note = String(r.note ?? "").trim();
  if (!note) throw new Error("note must say in a sentence what the window shows");
  const variants = w?.variants.map((v) => v.name);
  const known = (name: string) => {
    if (variants && !variants.includes(name)) throw new Error(`There is no variant "${name}": ${variants.join(", ")}`);
    return name;
  };
  const out: BomViewRequest = { view: r.view, note: note.slice(0, 300) };
  if (r.cell) out.cell = String(r.cell).slice(0, 200);
  if (r.variant !== undefined) out.variant = r.variant === "all" && !variants?.includes("all") ? "all" : known(String(r.variant));
  if (r.onlyDifferences) out.onlyDifferences = true;
  if (r.build !== undefined) {
    if (typeof r.build !== "object" || r.build === null) throw new Error("build says how many of each variant, as { variant: number }");
    out.build = {};
    for (const [v, n] of Object.entries(r.build)) {
      if (!Number.isInteger(n) || n < 0 || n > 1e6) throw new Error(`How many ${v} must be a whole number from 0`);
      out.build[known(v)] = n;
    }
  }
  if (r.columns !== undefined) out.columns = columnsOf(r.columns);
  if (r.open !== undefined) out.open = r.open === "all" ? "all" : "top";
  if (r.find) out.find = String(r.find).slice(0, 200);
  if (r.closed !== undefined) {
    if (!Array.isArray(r.closed) || !r.closed.every((g) => BUY_GROUPS.includes(g))) throw new Error(`closed names groups: ${BUY_GROUPS.join(", ")}`);
    out.closed = [...r.closed];
  }
  return out;
}
