/**
 * The ratsnest and a first placement rule set on the layout database (D0236 step 2, D0261). Plain
 * code, no model (D0009): what `propose_placement` runs on Zhinü's own board, so an agent can
 * propose a placement (ghosts the person keeps or drops, D0041) and explain each part's spot.
 *
 * Rules, in order (each move says which one placed it and why):
 * 1. **Connectors to the edge**: parts the host names as connectors (a Board Edge field, or a
 *    connector footprint) go on that edge (or the nearest), inside the outline, spread along it.
 * 2. **Big parts first, near what they connect to**: the rest by size, each at the free spot nearest
 *    the centre of the pads it shares nets with among parts already placed (else the outline's centre).
 * 3. **Decoupling caps within their distance** of their IC's power pin: the cap's pad on the shared
 *    power net as close to the pin as fits, within `maxNm` (from a knowledge fact where there is one;
 *    else the review's FITTED 5 mm, layout-review.ts DECOUPLING_MAX_MM). A cap that can't get that
 *    close is still placed, and the move says by how much it misses.
 * 4. Short ratsnest is the score: the total minimum-spanning-tree length before and after.
 *
 * Free spot: courtyard boxes (cellBox) kept `GAP` apart, inside the outline's box, searched on square
 * rings of `STEP` outwards (as core placement.ts does on the board sketch, D0094). FITTED values.
 * Works on any technology: on an IC cell instances have no nets, so only rule 2's packing applies.
 *
 * Portable (D0019).
 */
import { blocksOf, expandBlocks } from "./blocks.ts";
import { copperPieces } from "./drc.ts";
import { instanceXform, kiround } from "./geometry.ts";
import { type Cell, type Instance, type Layout, type NmPoint, topCell } from "./model.ts";
import { type Box, cellBox, geomBox, instanceBox, normalize180 } from "./placement.ts";

/** One ratsnest line: two pads of a net not yet joined by copper (D0324). */
export interface RatLine {
  net: string;
  a: NmPoint;
  b: NmPoint;
  /** "R1.2" */
  from: string;
  to: string;
}

export interface PadAt {
  key: string;
  inst: string;
  pad: string;
  net: string | null;
  at: NmPoint;
}

/** Every pad of the cell's instances with its net and board position; `override` places some instances elsewhere (a drag in progress). */
export function padPositions(db: Layout, opts: { cell?: Cell; override?: ReadonlyMap<string, Instance> } = {}): PadAt[] {
  const top = opts.cell ?? topCell(db);
  const out: PadAt[] = [];
  for (const i0 of top.instances) {
    const i = opts.override?.get(i0.name) ?? i0;
    const cell = db.cells.find((c) => c.name === i.cell);
    if (!cell?.pads) continue;
    const t = instanceXform(i);
    cell.pads.forEach((p, k) => out.push({ key: `${i.name}.${p.number}`, inst: i.name, pad: p.number, net: i.pcb?.nets[k] ?? null, at: t(p.at) }));
  }
  // Blocks (D0541): the pads of the parts inside, as `inst` the block, which is what moves.
  const blocks = opts.cell ? [] : blocksOf(db);
  if (blocks.length) {
    const moved = blocks.some((b) => opts.override?.has(b.name)) ? { ...db, cells: db.cells.map((c) => (c === top ? { ...c, instances: c.instances.map((i) => (i.block && opts.override!.get(i.name)) || i) } : c)) } : db;
    const flat = expandBlocks(moved);
    for (const b of blocks) for (const i of topCell(flat).instances) {
      if (!i.pcb || !i.name.startsWith(`${b.name}/`)) continue;
      const t = instanceXform(i);
      (flat.cells.find((c) => c.name === i.cell)?.pads ?? []).forEach((p, k) => out.push({ key: `${i.name}.${p.number}`, inst: b.name, pad: p.number, net: i.pcb!.nets[k] ?? null, at: t(p.at) }));
    }
  }
  return out;
}

/** Each pad's copper piece ("R1.2" → piece id), once per layout object (the drag preview redraws often). */
const PIECES = new WeakMap<Layout, Map<string, string>>();
export function padPieces(db: Layout): Map<string, string> {
  const have = PIECES.get(db);
  if (have) return have;
  let out: Map<string, string>;
  try {
    out = padPiecesOrThrow(db);
  } catch {
    // A layout the DRC can't read (an IC cell, a broken shape): no copper counted, every pad its own piece.
    out = new Map();
  }
  PIECES.set(db, out);
  return out;
}
/** Each pad's copper piece, computed now (not cached); throws when the layout can't be read (the window's worker says so, D0496). */
export function padPiecesOrThrow(db: Layout): Map<string, string> {
  const out = new Map<string, string>();
  const { pieceOf, items } = copperPieces(db);
  for (const it of items) if (it.kind === "pad" && it.owner && it.pad?.number) out.set(`${it.owner}.${it.pad.number}`, pieceOf.get(it.id)!);
  return out;
}

/**
 * The ratsnest: what is left to connect (D0324). KiCad's model (pcbnew/ratsnest/ratsnest_data.cpp,
 * `RN_NET::compute` → `kruskalMST` over the net's connectivity clusters, built by
 * connectivity/connectivity_algo.cpp from the copper that touches): pads already joined by copper are one
 * cluster, and the lines join clusters by a minimum spanning tree on straight-line distance. Here: Prim's
 * algorithm over the net's pads, with distance 0 between pads on the same copper piece (`copperPieces`, the
 * same extraction LVS uses), so a line only appears between different pieces. Reimplemented, not copied.
 * Anchors are pad centres only (KiCad also anchors on track ends and vias): the length is the pads' MST, FITTED.
 * `override` places some instances elsewhere (a drag or a proposal): their pads count as off the copper, as a
 * moved part's pads leave their tracks. `copper: false` ignores copper (placement scoring before routing).
 */
export function ratsnest(db: Layout, opts: { override?: ReadonlyMap<string, Instance>; skip?: (net: string) => boolean; copper?: boolean; pieces?: ReadonlyMap<string, string> } = {}): RatLine[] {
  // `pieces`: each pad's copper piece worked out elsewhere (the layout window's worker, D0496), so nothing here waits on it.
  const pieces = opts.copper === false ? new Map<string, string>() : opts.pieces ?? padPieces(db);
  const byNet = new Map<string, PadAt[]>();
  for (const p of padPositions(db, opts)) {
    if (!p.net || opts.skip?.(p.net)) continue;
    const l = byNet.get(p.net) ?? [];
    l.push(p);
    byNet.set(p.net, l);
  }
  const top = topCell(db);
  const moved = new Set<string>();
  for (const [name, i] of opts.override ?? []) {
    const o = top.instances.find((x) => x.name === name);
    if (!o || o.at.x !== i.at.x || o.at.y !== i.at.y || (o.rotation ?? 0) !== (i.rotation ?? 0) || !!o.mirror !== !!i.mirror || o.cell !== i.cell) moved.add(name);
  }
  const pieceOfPad = (p: PadAt) => (moved.has(p.inst) ? undefined : pieces.get(p.key));
  const lines: RatLine[] = [];
  for (const [net, pads] of byNet) {
    if (pads.length < 2) continue;
    const piece = pads.map(pieceOfPad);
    const inTree = new Array<boolean>(pads.length).fill(false);
    const best = new Array<number>(pads.length).fill(Infinity);
    const from = new Array<number>(pads.length).fill(-1);
    best[0] = 0;
    for (let n = 0; n < pads.length; n++) {
      let u = -1;
      for (let k = 0; k < pads.length; k++) if (!inTree[k] && (u < 0 || best[k]! < best[u]!)) u = k;
      inTree[u] = true;
      const joined = from[u]! >= 0 && piece[u] !== undefined && piece[u] === piece[from[u]!];
      if (from[u]! >= 0 && !joined) lines.push({ net, a: pads[from[u]!]!.at, b: pads[u]!.at, from: pads[from[u]!]!.key, to: pads[u]!.key });
      for (let k = 0; k < pads.length; k++) {
        if (inTree[k]) continue;
        const d = piece[k] !== undefined && piece[k] === piece[u] ? 0 : Math.hypot(pads[k]!.at.x - pads[u]!.at.x, pads[k]!.at.y - pads[u]!.at.y);
        if (d < best[k]!) (best[k] = d, from[k] = u);
      }
    }
  }
  return lines;
}

/** The live ratsnest in numbers and words: the board summary, the layout window's status line (e6, D0492) and `get_layout_parts` all read this (D0324). */
export function ratsnestSummary(db: Layout, pieces?: ReadonlyMap<string, string>): { connections: number; lengthMm: number; text: string; nets: string[] } {
  const rats = ratsnest(db, pieces ? { pieces } : {});
  const lengthMm = ratsnestLength(rats) / 1e6;
  const text = rats.length ? `Ratsnest: ${rats.length} connection${rats.length === 1 ? "" : "s"} to make, ${lengthMm.toFixed(1)} mm in all (straight lines).` : "Ratsnest: 0 connections to make (every net joined by copper).";
  // The nets still unrouted (D0496: the layout window's status line says "N nets unrouted").
  return { connections: rats.length, lengthMm, text, nets: [...new Set(rats.map((r) => r.net))].sort() };
}

/** Each pad's piece, set from outside (the layout window's worker, D0496): later `padPieces(db)` calls use it. */
export function setPadPieces(db: Layout, pieces: Map<string, string>): void {
  PIECES.set(db, pieces);
}
/** Each pad's piece if already worked out for this layout object (never computes). */
export const padPiecesIfKnown = (db: Layout): Map<string, string> | undefined => PIECES.get(db);

export const ratsnestLength = (lines: RatLine[]): number => lines.reduce((s, l) => s + Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y), 0);

export type Edge = "left" | "right" | "top" | "bottom";

export interface AutoplaceHints {
  connectors?: { name: string; edge?: Edge; why: string }[];
  decoupling?: { cap: string; ic: string; maxNm: number; why: string; from?: string[] }[];
}

export interface AutoplaceMove {
  name: string;
  at: NmPoint;
  rotation: number;
  rule: "edge" | "decoupling" | "near" | "pack";
  why: string;
  from?: string[];
}

export interface AutoplaceResult {
  moves: AutoplaceMove[];
  unplaced: { name: string; why: string }[];
  /** Ratsnest length in nm, before and after. */
  before: number;
  after: number;
  text: string;
}

/** Gap between courtyards and search step (FITTED, as core placement.ts). */
const GAP = 250_000;
const STEP = 500_000;
const DEFAULT_DECOUPLING_NM = 5_000_000;
const mm = (nm: number) => `${+(nm / 1e6).toFixed(2)}`;
const EDGE_ROT: Record<Edge, number> = { top: 0, right: -90, bottom: 180, left: 90 };
const overlaps = (a: Box, b: Box, g = 0) => a.x0 < b.x1 + g && b.x0 < a.x1 + g && a.y0 < b.y1 + g && b.y0 < a.y1 + g;

/** The outline's box: the top cell's outline-role shapes, else everything placed (with a margin). */
export function outlineBox(db: Layout): Box | undefined {
  const top = topCell(db);
  const outline = top.shapes.filter((s) => db.technology.layers.find((l) => l.id === s.layer)?.role === "outline");
  const bs = outline.map((s) => geomBox(s.geom)).filter((b): b is Box => !!b);
  if (!bs.length) return undefined;
  return { x0: Math.min(...bs.map((b) => b.x0)), y0: Math.min(...bs.map((b) => b.y0)), x1: Math.max(...bs.map((b) => b.x1)), y1: Math.max(...bs.map((b) => b.y1)) };
}

/** Plan a placement of `names` (default: every unlocked instance) on the top cell. */
export function autoplace(db: Layout, hints: AutoplaceHints = {}, opts: { names?: string[] } = {}): AutoplaceResult {
  const top = topCell(db);
  const before = ratsnestLength(ratsnest(db));
  const movable = new Set((opts.names ?? top.instances.map((i) => i.name)).filter((n) => {
    const i = top.instances.find((x) => x.name === n);
    return i && !i.locked;
  }));
  const ob = outlineBox(db) ?? (() => {
    const all = top.instances.map((i) => instanceBox(db, i)).filter((b): b is Box => !!b);
    const area = all.reduce((s, b) => s + (b.x1 - b.x0) * (b.y1 - b.y0), 0);
    const side = Math.max(20_000_000, Math.sqrt(area * 3));
    return { x0: 0, y0: 0, x1: kiround(side), y1: kiround(side) };
  })();
  const inset = 500_000; // keep courtyards off the edge (FITTED; JLC's copper-to-edge is 0.2 mm)
  const bounds = { x0: ob.x0 + inset, y0: ob.y0 + inset, x1: ob.x1 - inset, y1: ob.y1 - inset };
  const cellOf = (i: Instance) => db.cells.find((c) => c.name === i.cell)!;
  const local = new Map(top.instances.map((i) => [i.name, cellOf(i) ? cellBox(db, cellOf(i)) : undefined]));
  const placed = new Map<string, Instance>();
  const taken: { name: string; b: Box }[] = [];
  for (const i of top.instances) if (!movable.has(i.name)) {
    placed.set(i.name, i);
    const b = instanceBox(db, i);
    if (b) taken.push({ name: i.name, b });
  }
  const boxAt = (i: Instance, at: NmPoint, rotation: number) => instanceBox(db, { ...i, at, rotation });
  const fits = (b: Box) => b.x0 >= bounds.x0 && b.y0 >= bounds.y0 && b.x1 <= bounds.x1 && b.y1 <= bounds.y1 && !taken.some((t) => overlaps(b, t.b, GAP));
  /** The free spot nearest `target` for the instance's anchor. `anchorOff`: the point that should land on target, relative to the anchor in board frame. */
  const spot = (i: Instance, target: NmPoint, rotation: number, anchorOff: NmPoint = { x: 0, y: 0 }, maxR = Infinity): NmPoint | undefined => {
    const span = Math.max(bounds.x1 - bounds.x0, bounds.y1 - bounds.y0);
    const maxK = Math.min(Math.ceil(span / STEP) + 1, Math.ceil(maxR / STEP) + 1);
    const t = { x: target.x - anchorOff.x, y: target.y - anchorOff.y };
    for (let k = 0; k <= maxK; k++) {
      const ring: NmPoint[] = [];
      if (k === 0) ring.push(t);
      else for (let s = -k; s <= k; s++) {
        ring.push({ x: t.x + s * STEP, y: t.y - k * STEP }, { x: t.x + s * STEP, y: t.y + k * STEP });
        if (s > -k && s < k) ring.push({ x: t.x - k * STEP, y: t.y + s * STEP }, { x: t.x + k * STEP, y: t.y + s * STEP });
      }
      ring.sort((a, b) => Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y));
      for (const c of ring) {
        const at = { x: kiround(c.x), y: kiround(c.y) };
        const b = boxAt(i, at, rotation);
        if (b && fits(b)) return at;
      }
    }
    return undefined;
  };
  const moves: AutoplaceMove[] = [];
  const unplaced: AutoplaceResult["unplaced"] = [];
  const put = (i: Instance, at: NmPoint, rotation: number, rule: AutoplaceMove["rule"], why: string, from?: string[]) => {
    const next = { ...i, at, rotation: normalize180(rotation) };
    placed.set(i.name, next);
    const b = instanceBox(db, next);
    if (b) taken.push({ name: i.name, b });
    moves.push({ name: i.name, at, rotation: normalize180(rotation), rule, why, ...(from?.length ? { from } : {}) });
  };
  const padsOf = (i: Instance) => {
    const cell = cellOf(i);
    const t = instanceXform(i);
    return (cell?.pads ?? []).map((p, k) => ({ number: p.number, net: i.pcb?.nets[k] ?? null, at: t(p.at), local: p.at }));
  };
  /** Centre of the placed pads sharing nets with this instance. */
  const pull = (i: Instance): NmPoint | undefined => {
    const nets = new Set(padsOf(i).map((p) => p.net).filter((n): n is string => !!n && !isPowerish(n)));
    const pts: NmPoint[] = [];
    for (const [name, o] of placed) if (name !== i.name) for (const p of padsOf(o)) if (p.net && nets.has(p.net)) pts.push(p.at);
    if (!pts.length) return undefined;
    return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  };
  const byName = (n: string) => top.instances.find((i) => i.name === n);
  const done = new Set<string>();

  // 1. Connectors.
  const conns = (hints.connectors ?? []).filter((c) => movable.has(c.name));
  const perEdge = new Map<Edge, typeof conns>();
  for (const c of conns) {
    const i = byName(c.name)!;
    const edge = c.edge ?? nearestEdge(i.at, ob);
    perEdge.set(edge, [...(perEdge.get(edge) ?? []), { ...c, edge }]);
  }
  for (const [edge, list] of perEdge) {
    list.forEach((c, k) => {
      const i = byName(c.name)!;
      const rot = EDGE_ROT[edge];
      const lb = boxAt({ ...i, at: { x: 0, y: 0 } }, { x: 0, y: 0 }, rot)!;
      const f = (k + 1) / (list.length + 1);
      const target = edge === "top" ? { x: ob.x0 + f * (ob.x1 - ob.x0), y: bounds.y0 - lb.y0 } : edge === "bottom" ? { x: ob.x0 + f * (ob.x1 - ob.x0), y: bounds.y1 - lb.y1 } : edge === "left" ? { x: bounds.x0 - lb.x0, y: ob.y0 + f * (ob.y1 - ob.y0) } : { x: bounds.x1 - lb.x1, y: ob.y0 + f * (ob.y1 - ob.y0) };
      const at = spot(i, target, rot);
      if (at) put(i, at, rot, "edge", `connector on the ${edge} edge${c.edge ? "" : " (nearest to where it was)"}: ${c.why}`);
      else unplaced.push({ name: c.name, why: `no room on the ${edge} edge` });
      done.add(c.name);
    });
  }

  // 3 (prepared): decoupling caps wait for their IC.
  const decap = new Map((hints.decoupling ?? []).filter((d) => movable.has(d.cap)).map((d) => [d.cap, d]));
  // 2. The rest, biggest first; each IC's caps right after it.
  const area = (n: string) => {
    const b = local.get(n);
    return b ? (b.x1 - b.x0) * (b.y1 - b.y0) : 0;
  };
  const rest = [...movable].filter((n) => !done.has(n) && !decap.has(n)).sort((a, b) => area(b) - area(a) || a.localeCompare(b, undefined, { numeric: true }));
  const centreOf = { x: (bounds.x0 + bounds.x1) / 2, y: (bounds.y0 + bounds.y1) / 2 };
  const placeCaps = (ic: string) => {
    for (const d of [...decap.values()].filter((x) => x.ic === ic)) {
      const cap = byName(d.cap)!, chip = placed.get(ic);
      decap.delete(d.cap);
      if (!chip) continue;
      const capPads = padsOf(cap), chipPads = padsOf(chip);
      // The shared power net and the chip's pad on it.
      const shared = capPads.find((p) => p.net && !isGround(p.net) && chipPads.some((q) => q.net === p.net)) ?? capPads.find((p) => p.net && chipPads.some((q) => q.net === p.net));
      const pin = shared && chipPads.find((q) => q.net === shared.net);
      if (!shared || !pin) {
        const at = spot(cap, chip.at, cap.rotation ?? 0);
        if (at) put(cap, at, cap.rotation ?? 0, "near", `decouples ${ic} (${d.why}), but shares no net with it on the board: placed near it`, d.from);
        continue;
      }
      let best: { at: NmPoint; rot: number; dist: number } | undefined;
      for (const rot of [0, 90, 180, -90]) {
        const off = instanceXform({ at: { x: 0, y: 0 }, rotation: rot, mirror: cap.mirror, mag: cap.mag })(shared.local);
        const at = spot(cap, pin.at, rot, off, d.maxNm * 3);
        if (!at) continue;
        const dist = Math.hypot(at.x + off.x - pin.at.x, at.y + off.y - pin.at.y);
        if (!best || dist < best.dist) best = { at, rot, dist };
      }
      if (!best) {
        unplaced.push({ name: d.cap, why: `no free spot within ${mm(d.maxNm * 3)} mm of ${ic}.${pin.number}` });
        continue;
      }
      const ok = best.dist <= d.maxNm;
      put(cap, best.at, best.rot, "decoupling", `decouples ${ic}: pad ${shared.number} (${shared.net}) ${mm(best.dist)} mm from ${ic}.${pin.number}, ${ok ? "within" : `MISSES by ${mm(best.dist - d.maxNm)} mm`} the ${mm(d.maxNm)} mm ${d.why}`, d.from);
    }
  };
  for (const n of rest) {
    const i = byName(n)!;
    const p = pull(i);
    const at = spot(i, p ?? centreOf, i.rotation ?? 0);
    if (at) put(i, at, i.rotation ?? 0, p ? "near" : "pack", p ? "near the parts it connects to (short ratsnest)" : "packed from the centre (nothing it connects to is placed yet)");
    else unplaced.push({ name: n, why: "no free spot inside the outline" });
    placeCaps(n);
  }
  // Caps whose IC wasn't moved.
  for (const ic of new Set([...decap.values()].map((d) => d.ic))) placeCaps(ic);

  const final = new Map(moves.map((m) => [m.name, { ...byName(m.name)!, at: m.at, rotation: m.rotation }]));
  const after = ratsnestLength(ratsnest(db, { override: final }));
  const text = [
    `Placement proposal: ${moves.length} part${moves.length === 1 ? "" : "s"}${unplaced.length ? `, ${unplaced.length} not placed` : ""}; ratsnest ${mm(before)} → ${mm(after)} mm.`,
    ...moves.map((m) => `${m.name} at (${mm(m.at.x)}, ${mm(m.at.y)}) mm, ${m.rotation}° [${m.rule}]: ${m.why}`),
    ...unplaced.map((u) => `${u.name} not placed: ${u.why}`),
  ].join("\n");
  return { moves, unplaced, before, after, text };
}

const GROUND = /^\/?(.*\/)?(GND|AGND|DGND|PGND|SGND|GNDA|GNDD|GNDPWR|VSS|VSSA|0V|EARTH|CHASSIS)\d*$/i;
export const isGround = (n: string) => GROUND.test(n);
/** Ground and supply nets: everything connects to them, so they don't pull parts together. */
const isPowerish = (n: string) => isGround(n) || /^\/?(\+|-)?\d+V\d*|^\/?(VCC|VDD|VBUS|VIN|B\+|HT)/i.test(n);

function nearestEdge(p: NmPoint, b: Box): Edge {
  const d: [Edge, number][] = [["left", p.x - b.x0], ["right", b.x1 - p.x], ["top", p.y - b.y0], ["bottom", b.y1 - p.y]];
  return d.sort((a, b) => a[1] - b[1])[0]![0];
}

export { DEFAULT_DECOUPLING_NM };
