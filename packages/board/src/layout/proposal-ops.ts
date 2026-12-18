/**
 * Layout proposals kept later than they were made (batch 14 item 2, D0318). A proposal's ops were made
 * against the board as it was then; by the time a person keeps it the board may have changed (another
 * proposal kept, a track drawn). Three things keep that safe:
 *
 * - **Targets by content**: an op that removes by index (`remove_shape_at`, `remove_via`: the unroute half
 *   of an autoroute; imported tracks have no ids) records a fingerprint of what it removes (`opTargets`), and
 *   `rebaseOps` finds that item again by content when the proposal is kept. Before this, a second autoroute
 *   with `unroute` kept after the first took off whatever sat at its old indices, or failed to draw at all
 *   (proposal-board.ts leaves out a proposal whose ops don't apply): how a route proposal could vanish.
 * - **Nets it routes** (`routedNets`): what a new route proposal replaces or stacks on, and what "keeping a
 *   route over copper that already routes these nets" means (`alreadyRouted`).
 * - **Shorts** (`newShorts`): a keep that would join copper of two nets is refused, with the place shown.
 *
 * Portable (D0019).
 */
import { copperPieces, collectDrcItems, runDrc } from "./drc.ts";
import type { Layout, NmPoint } from "./model.ts";
import { topCell } from "./model.ts";
import type { PlaceOp } from "./placement.ts";
import { resolveRules, type RuleSet } from "./rules.ts";

/** FNV-1a of a JSON text: a short, stable name for one shape or via. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${h.toString(16)}:${text.length}`;
}
const fingerprint = (x: unknown) => hash(JSON.stringify(x));

/** Walks the ops over the top cell's shape and via lists, as applyPlaceOps would change them. */
function walk(db: Layout, ops: PlaceOp[], at: (op: PlaceOp, k: number, shapes: unknown[], vias: unknown[]) => void): void {
  const top = topCell(db);
  const shapes: unknown[] = [...top.shapes], vias: unknown[] = [...(top.vias ?? [])];
  ops.forEach((o, k) => {
    at(o, k, shapes, vias);
    if (o.op === "add_shape") shapes.push(o.shape);
    else if (o.op === "add_via") vias.push(o.via);
    else if (o.op === "remove_via") vias.splice(o.index, 1);
    else if (o.op === "remove_shape") {
      const i = shapes.findIndex((s) => (s as { id?: string }).id === o.id);
      if (i >= 0) shapes.splice(i, 1);
    } else if (o.op === "command" && o.command.op === "remove_shape_at") shapes.splice((o.command as { index: number }).index, 1);
  });
}

/** For each op, the fingerprint of what it removes by index (else null): saved with the proposal. */
export function opTargets(db: Layout, ops: PlaceOp[]): (string | null)[] {
  const out: (string | null)[] = ops.map(() => null);
  walk(db, ops, (o, k, shapes, vias) => {
    if (o.op === "remove_via") out[k] = vias[o.index] === undefined ? null : fingerprint(vias[o.index]);
    else if (o.op === "command" && o.command.op === "remove_shape_at") {
      const s = shapes[(o.command as { index: number }).index];
      out[k] = s === undefined ? null : fingerprint(s);
    }
  });
  return out;
}

/**
 * The ops against the board as it is now: each index-based removal pointed at its target found by content
 * (the last match, as unroute removes last first). A target that's gone is left out and named in `missing`.
 */
export function rebaseOps(db: Layout, ops: PlaceOp[], targets?: (string | null)[]): { ops: PlaceOp[]; missing: number } {
  if (!targets?.some((t) => t)) return { ops, missing: 0 };
  const top = topCell(db);
  const shapes: unknown[] = [...top.shapes], vias: unknown[] = [...(top.vias ?? [])];
  const out: PlaceOp[] = [];
  let missing = 0;
  ops.forEach((o, k) => {
    const t = targets[k];
    const find = (list: unknown[]) => {
      for (let i = list.length - 1; i >= 0; i--) if (fingerprint(list[i]) === t) return i;
      return -1;
    };
    if (t && o.op === "remove_via") {
      const i = find(vias);
      if (i < 0) return void missing++;
      vias.splice(i, 1);
      out.push({ ...o, index: i });
      return;
    }
    if (t && o.op === "command" && o.command.op === "remove_shape_at") {
      const i = find(shapes);
      if (i < 0) return void missing++;
      shapes.splice(i, 1);
      out.push({ ...o, command: { ...o.command, index: i } } as PlaceOp);
      return;
    }
    if (o.op === "add_shape") shapes.push(o.shape);
    else if (o.op === "add_via") vias.push(o.via);
    else if (o.op === "remove_shape") {
      const i = shapes.findIndex((s) => (s as { id?: string }).id === o.id);
      if (i >= 0) shapes.splice(i, 1);
    }
    out.push(o);
  });
  return { ops: out, missing };
}

/** Nets the ops add tracks or vias to (a route proposal's nets), sorted. */
export function routedNets(ops: PlaceOp[]): string[] {
  const nets = new Set<string>();
  for (const o of ops) {
    if (o.op === "add_shape" && o.shape.purpose === "track" && o.shape.net) nets.add(o.shape.net);
    else if (o.op === "add_via" && o.via.net) nets.add(o.via.net);
  }
  return [...nets].sort();
}

/** Whether the ops take tracks or vias off `net` (an unroute in the same proposal). */
export function removesRoute(db: Layout, ops: PlaceOp[], net: string): boolean {
  const top = topCell(db);
  return ops.some((o) => (o.op === "remove_via" && top.vias?.[o.index]?.net === net) || (o.op === "command" && o.command.op === "remove_shape_at" && top.shapes[(o.command as { index: number }).index]?.net === net) || (o.op === "remove_shape" && top.shapes.find((s) => s.id === o.id)?.net === net));
}

/**
 * Of `nets`, those the board already routes: all their copper is one piece and some of it is tracks or vias
 * (copper the router or a person drew, not only a zone joining the pads). Keeping more route on one of
 * these is a second route of the same connections: asked first (batch 14 item 2).
 */
export function alreadyRouted(db: Layout, nets: string[]): string[] {
  if (!nets.length) return [];
  const items = collectDrcItems(db);
  const { pieceOf } = copperPieces(db, items);
  const want = new Set(nets);
  const pieces = new Map<string, Set<string>>(), routed = new Set<string>();
  for (const i of items) {
    if (!i.net || !want.has(i.net) || i.kind === "hole" || i.kind === "silk" || i.kind === "courtyard" || i.kind === "edge") continue;
    const p = pieceOf.get(i.id);
    if (p) (pieces.get(i.net) ?? pieces.set(i.net, new Set()).get(i.net)!).add(p);
    if (i.kind === "track" || i.kind === "via") routed.add(i.net);
  }
  return nets.filter((n) => routed.has(n) && (pieces.get(n)?.size ?? 0) === 1);
}

export interface LayoutShort {
  nets: [string, string];
  layer: string;
  at: NmPoint;
  text: string;
}

const shortKey = (s: LayoutShort) => `${[...s.nets].sort().join("|")}@${s.layer}`;

/** Copper of two nets touching (the DRC's shorting_items), one per pair of nets and layer. */
export function shortsOf(db: Layout, rules?: RuleSet): LayoutShort[] {
  const rs = rules ?? resolveRules(db);
  const out = new Map<string, LayoutShort>();
  for (const f of runDrc(db, rs, { checks: ["clearance"] }).findings) {
    if (f.check !== "shorting_items") continue;
    const nets = [...new Set(f.items.map((i) => i.net).filter((n): n is string => !!n))];
    if (nets.length < 2) continue;
    const s: LayoutShort = { nets: [nets[0]!, nets[1]!], layer: f.layer ?? "", at: { x: Math.round(f.at.x), y: Math.round(f.at.y) }, text: f.message };
    if (!out.has(shortKey(s))) out.set(shortKey(s), s);
  }
  return [...out.values()];
}

/** Shorts `after` has that `before` hadn't (a pair of nets newly touching on a layer). */
export function newShorts(before: Layout, after: Layout, rules?: RuleSet): LayoutShort[] {
  const had = new Set(shortsOf(before, rules).map(shortKey));
  return shortsOf(after, rules).filter((s) => !had.has(shortKey(s)));
}
