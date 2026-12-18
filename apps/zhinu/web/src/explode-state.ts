/**
 * Which sub-sheet boxes are exploded in a schematic view (D0187): one on/off per box, inherited
 * when you descend. Keyed by sheet instance path ("/root/a/b"); a box explodes if it or any box
 * above it is on, unless a nearer entry turns it off. A view setting only, never saved in the design.
 *
 * Turning a box on always explodes every level inside it (Ben, 2026-11-22: "might as well always
 * explode all"), so toggling clears the entries below it; the zoom level of detail (D0149) is what
 * keeps a deep tree cheap to draw.
 */
import type { ExplodeSpec } from "@zhinu/render";

/** Instance path → exploded (true) or collapsed (false). Paths without an entry inherit. */
export type ExplodeState = Readonly<Record<string, boolean>>;

const under = (path: string, top: string) => path.startsWith(`${top}/`);

/** Is the box (or shown sheet) at `path` exploded: the entry for it or its nearest ancestor that has one. */
export function isExploded(state: ExplodeState, path: string): boolean {
  for (let p = path; p; p = p.slice(0, Math.max(0, p.lastIndexOf("/")))) {
    const v = state[p];
    if (v !== undefined) return v;
  }
  return false;
}

/** Set boxes on or off, each with everything inside it following (entries below them are dropped). */
export function setExploded(state: ExplodeState, paths: string[], on: boolean): ExplodeState {
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(state)) if (!paths.some((p) => under(k, p))) out[k] = v;
  for (const p of paths) out[p] = on;
  return out;
}

/** Flip one box: on if it is collapsed now (here or inherited), else off. */
export function toggleExploded(state: ExplodeState, path: string): ExplodeState {
  return setExploded(state, [path], !isExploded(state, path));
}

/** The render spec for the sheet shown at `shown`: everything inside explodes when it is on itself, plus the entries below it. */
export function explodeSpecFor(state: ExplodeState, shown: string): ExplodeSpec {
  const open: Record<string, number> = {};
  for (const [k, v] of Object.entries(state)) if (under(k, shown)) open[k] = v ? Infinity : 0;
  return { ...(isExploded(state, shown) ? { all: Infinity } : {}), ...(Object.keys(open).length ? { open } : {}) };
}

/** An agent's `levels` (D0187): any number above 0, "all", or none at all means on; 0 means off. */
export const levelsOn = (levels: number | "all" | undefined) => levels === undefined || levels === "all" || levels > 0;
