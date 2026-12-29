/**
 * How each cell's BOM & configs window stands (Qixi Q0115): kept for this page, so closing and opening the window, or
 * an agent setting it up before it is open, loses nothing. Apart from the window's code, which loads when it opens.
 */
import { useSyncExternalStore } from "react";
import type { BomColumn, BomViewRequest, BuyGroup, BuyPlan } from "@zhinu/core";

export interface BomView {
  view: "tree" | "list" | "edit";
  /** The variant picked here; none: the config the cell is shown as. */
  variant?: string;
  all: boolean;
  diff: boolean;
  find: string;
  /** Every row open but the toggled ones, or closed but them. */
  openAll: boolean;
  toggled: ReadonlySet<string>;
  shut: ReadonlySet<BuyGroup>;
  /** Only in this window until Keep: an agent's columns and numbers to build. */
  columns?: BomColumn[];
  build?: Record<string, number>;
  /** The buying plan where none can be kept: no folder, or a person who may only look. */
  plan?: BuyPlan;
  /** An agent set it up: what it says about it, and what to go back to. */
  ai?: { note: string; by: string; before: BomView };
}

const PLAIN: BomView = { view: "tree", all: false, diff: false, find: "", openAll: false, toggled: new Set(), shut: new Set() };
const views = new Map<string, BomView>();
const subs = new Set<() => void>();
const viewOf = (cell: string) => views.get(cell) ?? PLAIN;
const put = (cell: string, v: BomView) => {
  views.set(cell, v);
  for (const f of subs) f();
};

export const bomViews = {
  get: viewOf,
  set: (cell: string, patch: Partial<BomView>) => put(cell, { ...viewOf(cell), ...patch }),
  /** The variant is the cell's shown config again. */
  unpick(cell: string) {
    const { variant, ...rest } = viewOf(cell);
    if (variant !== undefined) put(cell, rest);
  },
  /** What an agent asks for, over the plain window; Undo goes back to what was there before its first. */
  setUp(cell: string, r: BomViewRequest, by: string) {
    const now = viewOf(cell);
    put(cell, {
      ...PLAIN, view: r.view, ...(now.plan ? { plan: now.plan } : {}),
      ...(r.variant && r.variant !== "all" ? { variant: r.variant } : {}), all: r.variant === "all" || !!r.onlyDifferences, diff: !!r.onlyDifferences,
      find: r.find ?? "", openAll: r.open === "all", shut: new Set(r.closed ?? []), ...(r.columns ? { columns: r.columns } : {}), ...(r.build ? { build: r.build } : {}),
      ai: { note: r.note, by, before: now.ai?.before ?? now },
    });
  },
  undo(cell: string) {
    const v = viewOf(cell);
    if (v.ai) put(cell, { ...v.ai.before, ...(v.plan ? { plan: v.plan } : {}) });
  },
  /** The view stays; what it had of its own is handed over to be kept. */
  keep(cell: string): Pick<BomView, "columns" | "build"> {
    const { ai: _a, columns, build, ...rest } = viewOf(cell);
    put(cell, rest);
    return { ...(columns ? { columns } : {}), ...(build ? { build } : {}) };
  },
};
export const useBomView = (cell: string): BomView => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => viewOf(cell));
