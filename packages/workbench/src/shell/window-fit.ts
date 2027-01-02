/**
 * Minimum widths and folding to a tab (batch 36 M, Q0034), shared by Zhinü and Niulang.
 * Ben (later.md M, batch 26's mockup check): "Lab + Plot opened beside Files, Schematic and Chat squeeze Files and Chat
 * to about 90 px". Every window has a minimum width; when the windows side by side can't all have theirs, the narrowest
 * folds into its neighbour as a tab (a click on the tab brings it to the front), until the rest fit.
 *
 * This file is the decision only, on a plain tree (no dockview), so it can be tested on its own; windows.tsx reads the
 * dock's layout into it and moves the windows.
 */

/** A window (a dock group): its id, its minimum and its width now. */
export interface FitLeaf {
  group: string;
  min: number;
  width: number;
}
/** Windows side by side (`row`) or stacked (a column). */
export interface FitBranch {
  row: boolean;
  kids: FitNode[];
}
export type FitNode = FitLeaf | FitBranch;

const isLeaf = (n: FitNode): n is FitLeaf => "group" in n;

/** The narrowest a node can be: side by side the minimums add up (with the gaps between), stacked the widest wins. */
export function minWidth(n: FitNode, gap: number): number {
  if (isLeaf(n)) return n.min;
  if (!n.kids.length) return 0;
  const each = n.kids.map((k) => minWidth(k, gap));
  return n.row ? each.reduce((a, b) => a + b, 0) + gap * (n.kids.length - 1) : Math.max(...each);
}

/** The windows that make the whole too wide: every one in a row, the widest of a column. */
function contributors(n: FitNode, gap: number): FitLeaf[] {
  if (isLeaf(n)) return [n];
  if (!n.kids.length) return [];
  if (n.row) return n.kids.flatMap((k) => contributors(k, gap));
  let best = n.kids[0]!;
  for (const k of n.kids) if (minWidth(k, gap) > minWidth(best, gap)) best = k;
  return contributors(best, gap);
}

/** The path from the root to a window (the nodes, root first), or undefined. */
function pathTo(n: FitNode, group: string): FitNode[] | undefined {
  if (isLeaf(n)) return n.group === group ? [n] : undefined;
  for (const k of n.kids) {
    const p = pathTo(k, group);
    if (p) return [n, ...p];
  }
  return undefined;
}

/** The window of a node nearest to one side: `last` the right edge, else the left; in a column the widest. */
function edgeLeaf(n: FitNode, last: boolean): FitLeaf {
  if (isLeaf(n)) return n;
  if (n.row) return edgeLeaf(last ? n.kids[n.kids.length - 1]! : n.kids[0]!, last);
  let best = n.kids[0]!;
  for (const k of n.kids) if (widthOf(k) > widthOf(best)) best = k;
  return edgeLeaf(best, last);
}
function widthOf(n: FitNode): number {
  return isLeaf(n) ? n.width : n.row ? n.kids.reduce((a, k) => a + widthOf(k), 0) : Math.max(0, ...n.kids.map(widthOf));
}

/** One fold: which window goes into which as a tab, or undefined when everything fits (or folding can't help). */
export interface Fold {
  group: string;
  into: string;
  /** The folded window sat after `into` along the measured direction (on its right; on a heights tree, below it). */
  after: boolean;
}

/**
 * The next fold when the windows can't all have their minimum in `available` px: the narrowest window of those that make
 * it too wide (ties: the smaller minimum, then the later one), into its neighbour in the nearest row (the one on its left,
 * else on its right). A window alone in its column folds sideways, never into the window above or below: that wouldn't
 * make the row any narrower.
 */
export function nextFold(root: FitNode, available: number, gap: number): Fold | undefined {
  if (minWidth(root, gap) <= available) return undefined;
  const leaves = contributors(root, gap);
  // Narrowest first; only those that have a neighbour in a row can fold.
  const order = leaves
    .map((l, i) => ({ l, i }))
    .sort((a, b) => a.l.width - b.l.width || a.l.min - b.l.min || b.i - a.i)
    .map((x) => x.l);
  for (const leaf of order) {
    const path = pathTo(root, leaf.group);
    if (!path) continue;
    for (let d = path.length - 2; d >= 0; d--) {
      const parent = path[d] as FitBranch;
      if (!parent.row || parent.kids.length < 2) continue;
      const at = parent.kids.indexOf(path[d + 1]!);
      const left = at > 0;
      const into = edgeLeaf(parent.kids[left ? at - 1 : at + 1]!, left);
      return { group: leaf.group, into: into.group, after: left };
    }
  }
  return undefined;
}

/** dockview's serialised grid, as much of it as the fit reads. */
export interface GridJson {
  root: GridJsonNode;
  orientation: string;
}
/** The same with each window's views and each node's size along the row or column it stands in. */
export type SizedNode = { size?: number } & ({ type: "leaf"; data: { id: string; views: string[] } } | { type: "branch"; data: SizedNode[] });
export type SizedLeaf = Extract<SizedNode, { type: "leaf" }>;
export interface SizedGrid {
  root: SizedNode;
  orientation: string;
}
export const sizedLeaves = (n: SizedNode): SizedLeaf[] => (n.type === "leaf" ? [n] : n.data.flatMap(sizedLeaves));
/** Which windows stand where, without their sizes. */
export const shapeOf = (n: SizedNode): string => (n.type === "leaf" ? [...n.data.views].sort().join("\n") : `[${n.data.map(shapeOf).join("|")}]`);
export type GridJsonNode = { type: "leaf"; data: { id: string } } | { type: "branch"; data: GridJsonNode[] };

/**
 * The dock's grid as a fit tree: the root's orientation from the grid, each level below turned the other way.
 * `axis` "height" (batch 37 s6) measures top to bottom: the tree's rows are then the windows stacked one above the
 * other, and a leaf's `width` is its height. The same rules then give minimum heights and folding in a column.
 */
export function fitTree(grid: GridJson, leaf: (group: string) => { min: number; width: number }, axis: Axis = "width"): FitNode {
  const walk = (n: GridJsonNode, row: boolean): FitNode => {
    if (n.type === "leaf") return { group: n.data.id, ...leaf(n.data.id) };
    return { row, kids: n.data.map((k) => walk(k, !row)) };
  };
  return walk(grid.root, (grid.orientation === "HORIZONTAL") === (axis === "width"));
}

// --- Unfolding (batch 37 s6, Q0034 amended) ---------------------------------------------------------------------------
// Ben, 2026-12-14: "agreed" to: a window the app folded into a tab unfolds back to where it was when room comes back (a
// window closed, the app window widened); a tab a person made stays a tab; minimum heights by the same rule for windows
// stacked top to bottom. The place is kept as a side of a window that still exists, in dockview's words.

/** Which way a fit tree measures. */
export type Axis = "width" | "height";
/** A side of a window, as dockview's drop positions name them. */
export type Side = "left" | "right" | "top" | "bottom";

/** A side as seen on one axis's tree: along its rows (`along`) or across them, and after (right / below) or before. */
function sideOn(side: Side, axis: Axis): { along: boolean; after: boolean } {
  const across = side === "left" || side === "right";
  return { along: across === (axis === "width"), after: side === "right" || side === "bottom" };
}
/** The side named by a direction on one axis's tree. */
export function sideOf(axis: Axis, along: boolean, after: boolean): Side {
  const across = along === (axis === "width");
  return across ? (after ? "right" : "left") : after ? "bottom" : "top";
}

/**
 * Where a window sits, as a side of a window next to it, so it can go back there: its neighbour in its own row or column
 * when that is a single window (before it, else after it), else undefined (the caller keeps the fold's own place, beside
 * the window it folded into).
 */
export function placeOf(root: FitNode, group: string, axis: Axis): { beside: string; side: Side } | undefined {
  const path = pathTo(root, group);
  if (!path || path.length < 2) return undefined;
  const parent = path[path.length - 2] as FitBranch;
  const at = parent.kids.indexOf(path[path.length - 1]!);
  const before = parent.kids[at - 1], next = parent.kids[at + 1];
  // A neighbour before it: the window is on its far side (after it); one after it: on its near side.
  if (before && isLeaf(before)) return { beside: before.group, side: sideOf(axis, parent.row, true) };
  if (next && isLeaf(next)) return { beside: next.group, side: sideOf(axis, parent.row, false) };
  return undefined;
}

/**
 * The tree with a window put back beside another, as dockview does it: into the neighbour's own row or column when that
 * runs the same way, else the neighbour splits in two. Undefined when the neighbour isn't in the tree.
 */
export function insertBeside(root: FitNode, beside: string, leaf: FitLeaf, side: Side, axis: Axis): FitNode | undefined {
  const { along, after } = sideOn(side, axis);
  const path = pathTo(root, beside);
  if (!path) return undefined;
  const target = path[path.length - 1]!;
  const parent = path[path.length - 2] as FitBranch | undefined;
  const rebuild = (n: FitNode): FitNode => {
    if (isLeaf(n)) return n === target ? { row: along, kids: after ? [n, leaf] : [leaf, n] } : n;
    if (n === parent && n.row === along) {
      const kids = [...n.kids];
      kids.splice(kids.indexOf(target) + (after ? 1 : 0), 0, leaf);
      return { row: n.row, kids };
    }
    return { row: n.row, kids: n.kids.map(rebuild) };
  };
  return rebuild(root);
}

/**
 * Whether a folded window has room to come back beside `beside` (on `side`): with it put back, every window still has
 * its minimum on both axes. `trees` and `available` per axis; `min` the folded window's minimum per axis.
 */
export function canUnfold(
  trees: Record<Axis, FitNode>,
  available: Record<Axis, number>,
  beside: string,
  side: Side,
  min: Record<Axis, number>,
  gap: number,
): boolean {
  for (const axis of ["width", "height"] as const) {
    const t = insertBeside(trees[axis], beside, { group: "\u0000unfold", min: min[axis], width: 0 }, side, axis);
    if (!t || minWidth(t, gap) > available[axis]) return false;
  }
  return true;
}

/** A window the app folded, kept so it can unfold: its views, the window holding them now, where it was. */
export interface Folded {
  panels: string[];
  /** The one that was in front there. */
  front?: string | undefined;
  /** The window they were, which others' places may name: it has another id once it is out again. */
  group?: string;
  /** The window the app put them into (followed when that window folds in turn). */
  host: string;
  /** Where it goes back, the first that still exists: its own old neighbour, then beside the window it folded into. */
  places: { beside: string; side: Side }[];
}

/**
 * The app's folds that still stand. Only these ever unfold, so a tab a person made never does. A fold is forgotten
 * when the person changed it: one of its views moved elsewhere (dragged out, into another window), its host window is
 * gone, or the views that were in the host before are all gone (the folded ones have the window to themselves). A
 * closed view just drops out of its fold. `hostViews` gives a window's views (undefined: not in the layout); `exists`
 * whether a view is still open anywhere.
 */
export function standingFolds(folds: Folded[], hostViews: (host: string) => string[] | undefined, exists: (panel: string) => boolean): Folded[] {
  return folds.flatMap((f) => {
    const views = hostViews(f.host);
    if (!views) return [];
    const here = new Set(views);
    if (f.panels.some((id) => !here.has(id) && exists(id))) return [];
    const theirs = new Set(folds.filter((x) => x.host === f.host).flatMap((x) => x.panels));
    if (views.every((id) => theirs.has(id))) return [];
    const panels = f.panels.filter((id) => here.has(id));
    return panels.length ? [{ ...f, panels }] : [];
  });
}
