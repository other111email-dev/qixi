/**
 * Windows that follow a step card's step (batch 28 e9, D0493). Ben, 2026-12-07: "lets add the ability to open up
 * multiple schematics and boards if needed … clicking that step will open up another pair of schematic and layout
 * windows. and clicking to another step that only requires one pair of windows will automatically close out the
 * second pair that was just opened".
 *
 * A step needs one schematic window per (cell, page) its marks are on and one layout window per (cell, board side).
 * The windows already open are used first (W's rule, D0488); only what's missing opens, beside the window it pairs
 * with. Windows opened for a step close when another step doesn't need them, and when the steps end or new ones
 * start. Windows the person opened are never closed here, and a step's window the person clicks in becomes theirs.
 * Each window a step uses says what it shows for the step in its bar ("page 2 · black probe", "bottom side").
 * Plain code over the dock: no server state.
 */
import type { StepPlace } from "@zhinu/core";
import { useSyncExternalStore } from "react";

/** One window a step needs. */
export type StepNeed = { kind: "schematic"; cell: string; page?: string; note: string } | { kind: "layout"; cell: string; side: "top" | "bottom"; note: string };

/** The windows a step's places need: one schematic per (cell, page), one layout per (cell, side). */
export function needsOf(places: readonly StepPlace[]): StepNeed[] {
  const out: StepNeed[] = [];
  const add = (n: StepNeed) => {
    const same = out.find((x) => x.kind === n.kind && x.cell === n.cell && (x.kind === "schematic" ? x.page === (n as typeof x).page : x.side === (n as typeof x).side));
    if (same) same.note = [...new Set([...same.note.split(", "), ...n.note.split(", ")])].join(", ");
    else out.push(n);
  };
  for (const p of places) {
    add({ kind: "schematic", cell: p.cell, ...(p.page ? { page: p.page } : {}), note: p.what });
    if (p.side) add({ kind: "layout", cell: p.cell, side: p.side, note: p.what });
  }
  // A page named for one mark and none for another on the same cell: the unnamed one is shown in whichever window is there.
  return out.filter((n) => n.kind !== "schematic" || n.page || !out.some((x) => x !== n && x.kind === "schematic" && x.cell === n.cell));
}

/** A window as the planner sees it. */
export interface Win {
  id: string;
  kind: "schematic" | "layout";
  cell: string;
  /** The page it shows (schematic), when known. */
  page?: string;
  /** The board side it shows (layout). */
  side?: "top" | "bottom";
  /** Opened for a step (and not taken over by the person since). */
  step: boolean;
}

/** What to do for a step: windows to use (and what each shows for it), to open, to close. */
export interface StepWindowPlan {
  use: { id: string; need: StepNeed; navigate: boolean }[];
  open: { need: StepNeed; pairWith?: string }[];
  close: string[];
}

/**
 * Plan the windows for a step (pure, tested). The person's windows first, then the step's own; a schematic window on
 * the cell is moved to the needed page only when it's the cell's only need (the person's window keeps its place
 * otherwise and a second window opens); a layout window shows the top unless it's a step's bottom window.
 */
export function planStepWindows(needs: readonly StepNeed[], wins: readonly Win[]): StepWindowPlan {
  const taken = new Set<string>();
  const plan: StepWindowPlan = { use: [], open: [], close: [] };
  const pick = (ws: Win[]) => ws.sort((a, b) => Number(a.step) - Number(b.step)).find((w) => !taken.has(w.id));
  for (const n of needs) {
    let w: Win | undefined;
    let navigate = false;
    if (n.kind === "schematic") {
      const on = wins.filter((x) => x.kind === "schematic" && x.cell === n.cell);
      w = pick(on.filter((x) => !n.page || x.page === n.page));
      const only = needs.filter((x) => x.kind === "schematic" && x.cell === n.cell).length === 1;
      if (!w && only) (w = pick(on)), (navigate = !!w && !!n.page);
      // Another page of a cell the person already looks at: a step window there may move, the person's stays.
      if (!w) (w = pick(on.filter((x) => x.step))), (navigate = !!w && !!n.page);
    } else {
      const on = wins.filter((x) => x.kind === "layout" && x.cell === n.cell);
      w = pick(on.filter((x) => (x.side ?? "top") === n.side));
      if (!w && n.side === "top") w = pick(on.filter((x) => !x.step));
    }
    if (w) {
      taken.add(w.id);
      plan.use.push({ id: w.id, need: n, navigate });
    } else plan.open.push({ need: n });
  }
  // Each new window opens beside the one it pairs with: the same cell's other view, else the window in use first.
  for (const o of plan.open) {
    const pair = plan.use.find((u) => u.need.cell === o.need.cell && u.need.kind !== o.need.kind) ?? plan.use.find((u) => u.need.kind === o.need.kind) ?? plan.use[0];
    if (pair) o.pairWith = pair.id;
  }
  plan.close = wins.filter((w) => w.step && !taken.has(w.id)).map((w) => w.id);
  return plan;
}

/* ---------- which windows a step opened, and their notes ---------- */

const stepOpened = new Map<string, { side?: "top" | "bottom"; page?: string }>();
const notes = new Map<string, string>();
const fns = new Set<() => void>();
const ping = () => {
  for (const f of fns) f();
};

export const stepWindows = {
  /** Opened for a step (still the step's). */
  isStep: (id: string) => stepOpened.has(id),
  opened(id: string, at: { side?: "top" | "bottom"; page?: string }) {
    stepOpened.set(id, at);
  },
  /** The person used it: it's theirs now and a step never closes it. */
  release(id: string) {
    if (stepOpened.delete(id)) ping();
  },
  closed(id: string) {
    stepOpened.delete(id);
    if (notes.delete(id)) ping();
  },
  ids: () => [...stepOpened.keys()],
  at: (id: string) => stepOpened.get(id),
  setNotes(next: Map<string, string>) {
    notes.clear();
    for (const [k, v] of next) notes.set(k, v);
    ping();
  },
  note: (id: string) => notes.get(id),
  subscribe(f: () => void) {
    fns.add(f);
    return () => void fns.delete(f);
  },
};

/** What a window shows for the step being shown, for its bar ("page 2 · black probe"); none when no step uses it. */
export function useStepNote(panelId: string | undefined): string | undefined {
  return useSyncExternalStore(stepWindows.subscribe, () => (panelId ? stepWindows.note(panelId) : undefined));
}

/** The note for a need: what's on it, and the page or side when it differs from the default. */
export const noteOf = (n: StepNeed): string => (n.kind === "layout" && n.side === "bottom" ? `bottom side · ${n.note}` : n.note);

/** The open windows as the planner sees them (the main layout window, not in the list, shows the page's cell). */
export function windowsNow(open: readonly { id: string; kind: "schematic" | "layout"; cell: string; path?: string }[], pageCell: string | undefined, mainLayoutOpen: boolean): Win[] {
  const out: Win[] = open.map((w) => {
    const at = stepWindows.at(w.id);
    return { id: w.id, kind: w.kind, cell: w.cell, ...(w.path ? { page: w.path } : {}), ...(w.kind === "layout" ? { side: at?.side ?? "top" } : {}), step: stepWindows.isStep(w.id) };
  });
  if (mainLayoutOpen && pageCell && !out.some((w) => w.id === "board")) out.push({ id: "board", kind: "layout", cell: pageCell, side: "top", step: false });
  return out;
}
