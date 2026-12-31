/**
 * Routing (D0236 step 4, D0281–D0283): tracks that follow their net at the width and clearance the rules
 * give (rules.ts, D0266), round everything of other nets. Two users, one engine:
 *
 * - **Interactive** (`planRoute`): the board view's Path tool (W) asks for a walkaround path from where the
 *   route is to the mouse on one layer; the person clicks to place it (layout.edit add_shape, purpose "track").
 *   Walkaround only, no shove (KiCad's router has walkaround and shove modes, pcbnew/router/pns_walkaround.cpp
 *   and pns_shove.cpp; ours is a grid search, not KiCad's line-walking, so nothing of it is reimplemented).
 * - **Automatic** (`autoroute`): a grid maze router (A* on a grid, Lee's search with a distance estimate),
 *   any number of conductor layers with through vias, a via cost, and rip-up-and-retry rounds (nets that
 *   failed go first next round, and cells the blocking nets used cost more: a small negotiated-congestion
 *   step as in PathFinder). Its result is a list of placement ops (add_shape tracks, add_via vias) that the
 *   session keeps as a proposal (D0041).
 *
 * Why a grid and why it's clearance-safe: a cell is open for a net when its centre is at least
 * `clearance + width/2 + slack` from all other nets' copper, the board edge (edge clearance) and keep-outs,
 * with `slack` = 0.75 × the pitch. Any point of a segment between two neighbouring cell centres (diagonals
 * included: half a diagonal is 0.707 × pitch) is within the slack of one of them, so by the triangle
 * inequality the whole track keeps its clearance: what the router draws passes the DRC by construction.
 * The ends are the exception: they leave the grid to join their copper, and each join is checked.
 *
 * Ends join at **pad anchors** (D0311, batch 13 item 8): a track that ends on a pad goes on from its last
 * grid cell to one of the pad's anchors (joins.ts `padAnchors`: the centre, and on an oblong pad the two
 * points on its long axis, as KiCad's router snaps and exits pads: TOOL_BASE::snapToItem,
 * OPTIMIZER::rectBreakouts). The join is a 45° posture (one bend, DIRECTION_45::BuildInitialTrace) or a
 * straight line, preferring one that doesn't turn back acutely, and every segment of it is checked for
 * clearance against other nets' copper, the edge, unplated holes and keep-outs (`joinAt`). A cell from
 * which no join is clear is not an end: the search goes on, and a net whose pads can't be joined is
 * reported unrouted, never left grazing a pad's edge. Ends on a track join the nearest point of its centre
 * line, on a via its centre; on a zone they stay where they are (inside the fill).
 *
 * General (PCB, package and IC): the grid, the search and the walkaround work on any conductor layers with
 * the rules of the technology (PCB: track_width / clearance, IC: width / spacing). Vias are PCB and package
 * only for now (through vias, `LayoutVia`); IC vias are cut shapes, a later step.
 *
 * Portable (D0019): no Node, no DOM; `autoroute` yields between nets (an async generator's caller can stop it).
 */
import { collectDrcItems, copperPieces, type DrcItem } from "./drc.ts";
import type { Layout, LayoutVia, NmPoint } from "./model.ts";
import { topCell } from "./model.ts";
import { expandBlocks } from "./blocks.ts";
import { applyPlaceOps, type PlaceOp } from "./placement.ts";
import { planeFanout, planeNets, planeOnlyLayers } from "./planes.ts";
import { acuteAt, padAnchors, postures } from "./joins.ts";
import { closestOnSeg, type Feature, featureBox, featureDistance, pointInPolys, pointSegDist2, type Pt } from "./poly.ts";
import { constraint, type RuleSet } from "./rules.ts";

const mm = (nm: number) => `${+(nm / 1e6).toFixed(4)}`;

// ------------------------------------------------------------------------------------------------- rules

export interface ViaSize {
  diameter: number;
  drill: number;
}

/** The numbers a route of one net uses, each with where it came from (D0016: why is part of provenance). */
export interface NetRouteRules {
  net: string | null;
  width: number;
  /** Clearance to copper of another net (nm). */
  clearanceTo: (other: string | null) => number;
  /** The board's minimum clearance (a pad's own override never goes below it). */
  boardMin: number;
  /** The default (to a net of the Default class) for words. */
  clearance: number;
  via: ViaSize;
  /** The via passes the board's rules (routerVia); false on IC cells and when no via can. */
  viaOk: boolean;
  edge: number;
  holeClearance: number;
  holeToHole: number;
  /** In words: "width 0.25 mm (netclass Default, ecc83-pp.kicad_pro), clearance 0.2 mm (…)". */
  text: string;
}

const KICAD_VIA = { diameter: 600_000, drill: 300_000 }; // KiCad 9 Default net class (netclass.cpp DEFAULT_VIA_DIAMETER / DRILL, FITTED: from new projects' .kicad_pro)

/**
 * The route numbers for a net on a layer, from the rule set: the net class's track width (KiCad routes at
 * the class's width, `BOARD_DESIGN_SETTINGS::GetCurrentTrackWidth` uses the netclass width when "use net
 * class values" is on, the default), floored at the track_width minimum; clearance is the rule engine's
 * clearance between the two nets (largest matching, `constraint`). IC technologies: width / spacing.
 */
export function netRouteRules(rs: RuleSet, net: string | null, layer?: string): NetRouteRules {
  const ic = rs.kind === "ic";
  const cls = rs.classes.find((c) => c.name === rs.netClassOf(net));
  const ctx = { net, kind: "track" as const, ...(layer ? { layer } : {}) };
  const wMin = constraint(rs, ic ? "width" : "track_width", ctx);
  const width = Math.max(ic ? (wMin?.min ?? 0) : (cls?.trackWidth ?? 250_000), wMin?.min ?? 0) || 250_000;
  const cache = new Map<string, number>();
  const clearanceTo = (other: string | null) => {
    const k = other ?? "\0";
    let v = cache.get(k);
    if (v === undefined) {
      v = constraint(rs, ic ? "spacing" : "clearance", ctx, { net: other, kind: "track", ...(layer ? { layer } : {}) })?.min ?? (ic ? 0 : 200_000);
      if (!ic && cls?.clearance && (rs.classes.find((c) => c.name === rs.netClassOf(other))?.clearance ?? 0) < cls.clearance) v = Math.max(v, cls.clearance);
      cache.set(k, v);
    }
    return v;
  };
  const clr = constraint(rs, ic ? "spacing" : "clearance", ctx, { net: null, kind: "track" });
  const rv = routerVia(rs, net);
  const via = rv.via;
  const edge = constraint(rs, "edge_clearance", ctx)?.min ?? 500_000;
  const holeClearance = constraint(rs, "hole_clearance", ctx)?.min ?? 250_000;
  const holeToHole = constraint(rs, "hole_to_hole", { net, kind: "via" })?.min ?? 250_000;
  const clearance = clearanceTo(null);
  const src = (r?: { rule: { name: string; source: { text: string } } }) => (r ? ` (${r.rule.name}, ${r.rule.source.text})` : "");
  const text = `width ${mm(width)} mm${cls?.trackWidth && !ic ? ` (net class ${cls.name})` : src(wMin)}, clearance ${mm(clearance)} mm${src(clr)}${ic ? "" : `, via ${mm(via.diameter)}/${mm(via.drill)} mm (${rv.why})${rv.problems.length ? ` — no via passes: ${rv.problems.join("; ")}` : ""}, edge ${mm(edge)} mm`}`;
  const boardMin = rs.rules.find((r) => r.id === "setup:min_clearance")?.min ?? 0;
  return { net, width, clearanceTo, boardMin, clearance, via, viaOk: !ic && !rv.problems.length, edge, holeClearance, holeToHole, text };
}

/** The via the router puts on a net, why that size, and what (if anything) keeps every via from passing. */
export interface RouterVia {
  via: ViaSize;
  why: string;
  /** Rules no via can meet (a drill or diameter maximum below what the minimums need); empty when the via passes. */
  problems: string[];
}

/**
 * The router's via for a net, from the same rules the DRC checks (batch 14 item 14, D0320): the net class's
 * via (KiCad routes with the netclass via size when "use net class values" is on: BOARD_DESIGN_SETTINGS::
 * GetCurrentViaSize / GetCurrentViaDrill, pcbnew/board_design_settings.cpp), else KiCad's default 0.6 / 0.3 mm;
 * the drill raised to the smallest plated hole the rules allow (`hole_size` on a via's hole), the diameter
 * raised to the smallest via (`via_diameter`) and to drill + 2 × the annular ring (`annular_width`: drc.ts
 * measures a via's ring as (diameter − drill) / 2, as KiCad's annular-width test does). So the via is the
 * net class's when that passes, else the smallest that does with the class's drill. A maximum it can't
 * stay under is a problem (said in words; the router then routes without vias).
 */
export function routerVia(rs: RuleSet, net: string | null): RouterVia {
  if (rs.kind === "ic") return { via: { diameter: 0, drill: 0 }, why: "no through vias on an IC cell (cut shapes)", problems: ["IC cells have no through vias"] };
  const cls = rs.classes.find((c) => c.name === rs.netClassOf(net));
  const via: ViaSize = { diameter: cls?.viaDiameter ?? KICAD_VIA.diameter, drill: cls?.viaDrill ?? KICAD_VIA.drill };
  const from = cls?.viaDiameter || cls?.viaDrill ? `net class ${cls.name}` : "KiCad's default via";
  const raised: string[] = [];
  const hole = constraint(rs, "hole_size", { net, kind: "hole", plated: true, via: true });
  const dia = constraint(rs, "via_diameter", { net, kind: "via" });
  const ring = constraint(rs, "annular_width", { net, kind: "via" });
  const name = (r: { rule: { name: string } }) => r.rule.name;
  if (hole?.min !== undefined && via.drill < hole.min) (via.drill = hole.min), raised.push(`drill to ${mm(hole.min)} mm (${name(hole)})`);
  if (dia?.min !== undefined && via.diameter < dia.min) (via.diameter = dia.min), raised.push(`diameter to ${mm(dia.min)} mm (${name(dia)})`);
  if (ring?.min !== undefined && via.diameter < via.drill + 2 * ring.min) {
    via.diameter = via.drill + 2 * ring.min;
    raised.push(`diameter to ${mm(via.diameter)} mm for a ${mm(ring.min)} mm ring (${name(ring)})`);
  }
  const problems: string[] = [];
  if (hole?.max !== undefined && via.drill > hole.max) problems.push(`drill ${mm(via.drill)} mm is over the ${mm(hole.max)} mm maximum (${name(hole)})`);
  if (dia?.max !== undefined && via.diameter > dia.max) problems.push(`diameter ${mm(via.diameter)} mm is over the ${mm(dia.max)} mm maximum (${name(dia)})`);
  if (ring?.max !== undefined && (via.diameter - via.drill) / 2 > ring.max) problems.push(`ring ${mm((via.diameter - via.drill) / 2)} mm is over the ${mm(ring.max)} mm maximum (${name(ring)})`);
  return { via, why: `${from}${raised.length ? `, ${raised.join(", ")}` : ""}`, problems };
}

// ------------------------------------------------------------------------------------------------- grid

/** The routing grid over the top cell's outline (or its copper's extent): cells of `pitch` nm on each conductor layer. */
export interface RouteGrid {
  x0: number;
  y0: number;
  pitch: number;
  nx: number;
  ny: number;
  layers: string[];
}

export const cellCentre = (g: RouteGrid, ix: number, iy: number): Pt => ({ x: g.x0 + ix * g.pitch, y: g.y0 + iy * g.pitch });

/** Cells (ix, iy) whose centre is within `margin` of the feature (inside it, or near its edges/segments). */
export function rasterize(g: RouteGrid, f: Feature, margin: number, emit: (ix: number, iy: number) => void): void {
  const b = featureBox(f);
  const reach = margin + f.r;
  const ix0 = Math.max(0, Math.ceil((b.x0 - margin - g.x0) / g.pitch)), ix1 = Math.min(g.nx - 1, Math.floor((b.x1 + margin - g.x0) / g.pitch));
  const iy0 = Math.max(0, Math.ceil((b.y0 - margin - g.y0) / g.pitch)), iy1 = Math.min(g.ny - 1, Math.floor((b.y1 + margin - g.y0) / g.pitch));
  if (ix0 > ix1 || iy0 > iy1) return;
  const r2 = reach * reach;
  const near = (a: Pt, c: Pt) => {
    const sx0 = Math.max(ix0, Math.ceil((Math.min(a.x, c.x) - reach - g.x0) / g.pitch)), sx1 = Math.min(ix1, Math.floor((Math.max(a.x, c.x) + reach - g.x0) / g.pitch));
    const sy0 = Math.max(iy0, Math.ceil((Math.min(a.y, c.y) - reach - g.y0) / g.pitch)), sy1 = Math.min(iy1, Math.floor((Math.max(a.y, c.y) + reach - g.y0) / g.pitch));
    for (let iy = sy0; iy <= sy1; iy++) for (let ix = sx0; ix <= sx1; ix++) if (pointSegDist2(cellCentre(g, ix, iy), a, c) < r2) emit(ix, iy);
  };
  for (const [a, c] of f.segs ?? []) near(a, c);
  if (f.rings?.length) {
    for (const ring of f.rings) for (let i = 0; i < ring.length; i++) near(ring[i]!, ring[(i + 1) % ring.length]!);
    // Inside: a scanline per row (non-zero winding over every ring).
    for (let iy = iy0; iy <= iy1; iy++) {
      const y = g.y0 + iy * g.pitch;
      const xs: { x: number; w: number }[] = [];
      for (const ring of f.rings) {
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i]!, c = ring[(i + 1) % ring.length]!;
          if ((a.y <= y && c.y > y) || (c.y <= y && a.y > y)) xs.push({ x: a.x + ((y - a.y) / (c.y - a.y)) * (c.x - a.x), w: c.y > a.y ? 1 : -1 });
        }
      }
      if (!xs.length) continue;
      xs.sort((p, q) => p.x - q.x);
      let w = 0;
      for (let k = 0; k < xs.length - 1; k++) {
        w += xs[k]!.w;
        if (w === 0) continue;
        const sx0 = Math.max(ix0, Math.ceil((xs[k]!.x - g.x0) / g.pitch)), sx1 = Math.min(ix1, Math.floor((xs[k + 1]!.x - g.x0) / g.pitch));
        for (let ix = sx0; ix <= sx1; ix++) emit(ix, iy);
      }
    }
  }
}

/** Distance from a point to a feature's copper (negative inside). */
export function pointFeatureDistance(p: Pt, f: Feature): number {
  let d2 = Infinity;
  for (const [a, b] of f.segs ?? []) d2 = Math.min(d2, pointSegDist2(p, a, b));
  for (const r of f.rings ?? []) for (let i = 0; i < r.length; i++) d2 = Math.min(d2, pointSegDist2(p, r[i]!, r[(i + 1) % r.length]!));
  const d = Math.sqrt(d2);
  if (f.rings?.length && pointInPolys(f.rings, p)) return -d - f.r;
  return d - f.r;
}

/** What the router looks at: copper (pads, tracks, vias, zone fills, copper drawings), holes, the board edge, keep-outs. */
export interface RouteItem {
  id: string;
  kind: DrcItem["kind"] | "keepout";
  layer: string;
  net: string | null;
  feature: Feature;
  /** Connected piece (copperPieces), for copper. */
  piece?: string;
  /** Pads: their centre and the radius of the largest circle round it inside the pad (where a track may end at the centre). */
  anchor?: { at: Pt; inner: number };
  /** Pads: where a track may end (joins.ts padAnchors: centre first, then long-axis points). */
  anchors?: Pt[];
  label: string;
  /** Keep-outs: what they keep out. */
  keepout?: { tracks: boolean; vias: boolean };
  /** Holes: plated (a via's, a through-hole pad's) or not (NPTH). */
  plated?: boolean;
  /** As DrcItem: a pad's own clearance override, a zone's own clearance. */
  clearanceOverride?: number;
  localClearance?: number;
}

/** The layout's routing items: DRC's flattened copper + holes + edges, keep-out zones, connectivity pieces. */
export function routeItems(dbIn: Layout): RouteItem[] {
  const db = expandBlocks(dbIn); // its keep-outs too (D0541)
  const drc = collectDrcItems(db);
  const { pieceOf } = copperPieces(db, drc);
  const out: RouteItem[] = [];
  for (const it of drc) {
    if (it.kind === "courtyard" || it.kind === "silk") continue;
    const r: RouteItem = { id: it.id, kind: it.kind, layer: it.layer, net: it.net, feature: it.feature, label: it.label };
    if (it.plated !== undefined) r.plated = it.plated;
    if (it.clearanceOverride !== undefined) r.clearanceOverride = it.clearanceOverride;
    if (it.localClearance !== undefined) r.localClearance = it.localClearance;
    const piece = pieceOf.get(it.id);
    if (piece) r.piece = piece;
    if (it.kind === "pad" && it.pad) {
      r.anchors = padAnchors(it);
      r.anchor = { at: r.anchors[0]!, inner: Math.min(it.pad.size.w, it.pad.size.h) / 2 };
    }
    out.push(r);
  }
  const top = topCell(db);
  (top.zones ?? []).forEach((z, i) => {
    if (!z.keepout || !z.outline?.length) return;
    const ko = z.keepout as { tracks?: boolean; vias?: boolean };
    for (const layer of z.layers) out.push({ id: `keepout ${i + 1}@${layer}`, kind: "keepout", layer, net: null, feature: { rings: [z.outline], r: 0 }, label: `keep-out${z.name ? ` "${z.name}"` : ""} on ${layer}`, keepout: { tracks: ko.tracks !== false, vias: ko.vias !== false } });
  });
  return out;
}

/** The grid for a layout: over the outline's box (else the copper's), at a pitch that keeps it under `maxCells` per layer. */
export function makeGrid(db: Layout, items: RouteItem[], pitch: number, layers: string[], maxCells = 1_200_000): RouteGrid {
  const edges = items.filter((i) => i.kind === "edge");
  const src = edges.length ? edges : items;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const i of src) {
    const b = featureBox(i.feature);
    x0 = Math.min(x0, b.x0), y0 = Math.min(y0, b.y0), x1 = Math.max(x1, b.x1), y1 = Math.max(y1, b.y1);
  }
  if (!Number.isFinite(x0)) (x0 = 0), (y0 = 0), (x1 = 1e7), (y1 = 1e7);
  let p = Math.max(1, Math.round(pitch));
  while (((x1 - x0) / p + 1) * ((y1 - y0) / p + 1) > maxCells) p = Math.round(p * 1.25);
  // Aligned to the pitch so grids of nearby areas agree (the interactive tool asks often).
  const gx0 = Math.floor(x0 / p) * p, gy0 = Math.floor(y0 / p) * p;
  void db;
  return { x0: gx0, y0: gy0, pitch: p, nx: Math.floor((x1 - gx0) / p) + 1, ny: Math.floor((y1 - gy0) / p) + 1, layers };
}

/** Open cells for one net on each grid layer, and where it may put a via. */
export interface NetMap {
  grid: RouteGrid;
  rules: NetRouteRules;
  /** 1 = blocked, per layer: layer * nx * ny + iy * nx + ix. */
  blocked: Uint8Array;
  /** 1 = no via here. */
  noVia: Uint8Array;
  /** Own-net copper the track may end on: piece index + 1 per cell (0: none). */
  own: Int32Array;
  pieces: string[];
  /** Pad anchors by cell, for joining at a pad's centre. */
  anchors: Map<number, { at: Pt; inner: number }>;
  /** Own pads, tracks and vias by node (the cells where `own` is set because of them): what an end there joins. */
  ownAt: Map<number, RouteItem[]>;
  /** Everything a join segment must keep clear of, per grid layer, with the distance it needs. */
  obstacles: { f: Feature; need: number }[][];
  /** `joinAt`'s cache: the clear ways from a node to its copper ("free": no join needed; []: none clear). */
  joins: Map<number, Pt[][] | "free">;
  /** Own-net copper per grid layer with its piece (index + 1, as `own`): the clean-up pass mustn't touch pieces a path doesn't join. */
  ownItems: { f: Feature; piece: number }[][];
}

export function netMap(grid: RouteGrid, items: RouteItem[], rules: NetRouteRules, opts: { vias?: boolean } = {}): NetMap {
  const n = grid.nx * grid.ny;
  const L = grid.layers.length;
  const blocked = new Uint8Array(n * L);
  const noVia = new Uint8Array(n);
  const own = new Int32Array(n * L);
  const anchors = new Map<number, { at: Pt; inner: number }>();
  const ownAt = new Map<number, RouteItem[]>();
  const obstacles: { f: Feature; need: number }[][] = grid.layers.map(() => []);
  const ownItems: { f: Feature; piece: number }[][] = grid.layers.map(() => []);
  const pieces: string[] = [];
  const pieceIdx = new Map<string, number>();
  const slack = 0.75 * grid.pitch;
  const half = rules.width / 2;
  const viaR = rules.via.diameter / 2, drillR = rules.via.drill / 2;
  const li = new Map(grid.layers.map((l, i) => [l, i]));
  const allLayers = (layer: string) => (layer === "*" || layer === "Edge.Cuts" ? grid.layers.map((_, i) => i) : li.has(layer) ? [li.get(layer)!] : []);
  for (const it of items) {
    const ls = allLayers(it.layer);
    if (it.kind === "edge") {
      for (const l of ls) obstacles[l]!.push({ f: it.feature, need: rules.edge });
      for (const l of ls) rasterize(grid, it.feature, rules.edge + half + slack, (x, y) => (blocked[l * n + y * grid.nx + x] = 1));
      if (opts.vias) rasterize(grid, it.feature, rules.edge + viaR, (x, y) => (noVia[y * grid.nx + x] = 1));
      continue;
    }
    if (it.kind === "keepout") {
      if (it.keepout?.tracks) for (const l of ls) obstacles[l]!.push({ f: it.feature, need: 0 });
      if (it.keepout?.tracks) for (const l of ls) rasterize(grid, it.feature, half + slack, (x, y) => (blocked[l * n + y * grid.nx + x] = 1));
      if (opts.vias && it.keepout?.vias) rasterize(grid, it.feature, viaR, (x, y) => (noVia[y * grid.nx + x] = 1));
      continue;
    }
    if (it.kind === "hole") {
      // Unplated holes (NPTH) keep copper away on every layer; every hole keeps a new via's hole away.
      if (it.plated === false) for (const l of grid.layers.map((_, i) => i)) obstacles[l]!.push({ f: it.feature, need: rules.holeClearance });
      if (it.plated === false) for (const l of grid.layers.map((_, i) => i)) rasterize(grid, it.feature, rules.holeClearance + half + slack, (x, y) => (blocked[l * n + y * grid.nx + x] = 1));
      if (opts.vias) rasterize(grid, it.feature, Math.max(rules.holeToHole + drillR, it.net === rules.net ? 0 : rules.holeClearance + viaR), (x, y) => (noVia[y * grid.nx + x] = 1));
      continue;
    }
    if (it.kind !== "pad" && it.kind !== "track" && it.kind !== "via" && it.kind !== "zone" && it.kind !== "shape") continue;
    const mine = rules.net !== null && it.net === rules.net;
    if (mine) {
      const key = it.piece ?? it.id;
      let k = pieceIdx.get(key);
      if (k === undefined) (k = pieces.length), pieces.push(key), pieceIdx.set(key, k);
      // A track end at a cell centre within half its width of the copper overlaps it (90 %: really overlaps).
      const joinable = it.kind === "pad" || it.kind === "track" || it.kind === "via";
      for (const l of ls) ownItems[l]!.push({ f: it.feature, piece: k + 1 });
      // No via on (or touching) a pad of its own net: a via in a pad's edge wicks solder, and the stub to it
      // would end on the pad off its anchors (D0311). The track leaves the pad first.
      if (opts.vias && it.kind === "pad") rasterize(grid, it.feature, viaR + 1, (x, y) => (noVia[y * grid.nx + x] = 1));
      for (const l of ls) rasterize(grid, it.feature, half * 0.9, (x, y) => {
        const id = l * n + y * grid.nx + x;
        own[id] = k + 1;
        if (joinable) (ownAt.get(id) ?? ownAt.set(id, []).get(id)!).push(it);
      });
      if (it.anchor) for (const l of ls) {
        const ix = Math.round((it.anchor.at.x - grid.x0) / grid.pitch), iy = Math.round((it.anchor.at.y - grid.y0) / grid.pitch);
        if (ix >= 0 && iy >= 0 && ix < grid.nx && iy < grid.ny) anchors.set(l * n + iy * grid.nx + ix, it.anchor);
      }
      continue;
    }
    // As the DRC's clearanceFor (drc.ts, after EvalRules' CLEARANCE block): a pad's own override wins (floored
    // at the board minimum), else the rule, raised to a zone's own clearance. Zone fills aren't refilled round a
    // new track (no refill here yet), so the fill keeps its clearance as drawn.
    const c = it.clearanceOverride !== undefined ? Math.max(it.clearanceOverride, rules.boardMin) : Math.max(rules.clearanceTo(it.net), it.localClearance ?? 0);
    for (const l of ls) obstacles[l]!.push({ f: it.feature, need: c });
    for (const l of ls) rasterize(grid, it.feature, c + half + slack, (x, y) => (blocked[l * n + y * grid.nx + x] = 1));
    if (opts.vias) rasterize(grid, it.feature, c + viaR, (x, y) => (noVia[y * grid.nx + x] = 1));
  }
  // A via needs every layer open for its copper: a cell blocked for a track on some layer near another net's copper
  // is checked through noVia above (copper by copper); own cells are fine.
  // No via can pass the rules (routerVia), or vias aren't wanted: none anywhere.
  if (!opts.vias) noVia.fill(1);
  return { grid, rules, blocked, noVia, own, pieces, anchors, ownAt, obstacles, joins: new Map(), ownItems };
}

/** A segment of the net's track (its width) keeps every obstacle's clearance on grid layer `l`. */
export function segmentClear(m: NetMap, l: number, a: Pt, b: Pt): boolean {
  const f: Feature = { segs: [[a, b]], r: m.rules.width / 2 };
  const bf = featureBox(f);
  for (const o of m.obstacles[l] ?? []) {
    const bo = featureBox(o.f);
    if (bo.x0 - o.need > bf.x1 || bf.x0 > bo.x1 + o.need || bo.y0 - o.need > bf.y1 || bf.y0 > bo.y1 + o.need) continue;
    // DRC's epsilon (0.0005 mm) of slack, as the check that will look at it.
    if (featureDistance(f, o.f, o.need).d < o.need - 1) return false;
  }
  return true;
}

/**
 * The clear ways from node `id` (an end of a path) to the copper it ends on, each a point list from the
 * node's cell centre to the anchor: to a pad's anchors (nearest first; 45° postures, then straight), a
 * track's centre line, a via's centre. "free" when the node needs no join (a zone, or nothing of its net);
 * an empty list when none is clear (the node can't be an end). Cached per node.
 */
export function joinAt(m: NetMap, id: number): Pt[][] | "free" {
  const hit = m.joins.get(id);
  if (hit) return hit;
  const n = m.grid.nx * m.grid.ny;
  const l = Math.floor(id / n), c0 = id - l * n, ix = c0 % m.grid.nx, iy = (c0 - ix) / m.grid.nx;
  const c = { x: Math.round(m.grid.x0 + ix * m.grid.pitch), y: Math.round(m.grid.y0 + iy * m.grid.pitch) };
  const at = m.ownAt.get(id);
  let res: Pt[][] | "free" = "free";
  if (at?.length) {
    const clear = (pts: Pt[]) => pts.every((p, i) => i === 0 || segmentClear(m, l, pts[i - 1]!, p));
    const ways: Pt[][] = [];
    // Pads first (their anchors), then vias, then tracks.
    const pads = at.filter((i) => i.kind === "pad"), vias = at.filter((i) => i.kind === "via"), tracks = at.filter((i) => i.kind === "track");
    const anchors = [...pads.flatMap((p) => p.anchors ?? (p.anchor ? [p.anchor.at] : [])), ...vias.map((v) => v.feature.segs![0]![0])];
    anchors.sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y));
    for (const a of anchors) {
      for (const p of postures(c, a)) if (clear(p)) ways.push(p);
      if (ways.length) break;
    }
    if (!ways.length) {
      for (const t of tracks) {
        let best: Pt | undefined, bd = Infinity;
        for (const [a, b] of t.feature.segs ?? []) {
          const q = closestOnSeg(c, a, b);
          const d = Math.hypot(q.x - c.x, q.y - c.y);
          if (d < bd) (bd = d), (best = q);
        }
        if (!best) continue;
        const q = { x: Math.round(best.x), y: Math.round(best.y) };
        const p = q.x === c.x && q.y === c.y ? [c] : [c, q];
        if (clear(p)) {
          ways.push(p);
          break;
        }
      }
    }
    res = ways;
  }
  m.joins.set(id, res);
  return res;
}

/** The node can end a path: it needs no join, or one of its joins is clear. */
export const canEnd = (m: NetMap, id: number): boolean => {
  const j = joinAt(m, id);
  return j === "free" || j.length > 0;
};

/** The join to use at an end: one that doesn't turn back acutely from `prev` when there is one. */
function pickJoin(m: NetMap, id: number, prev?: Pt): Pt[] | undefined {
  const j = joinAt(m, id);
  if (j === "free" || !j.length) return undefined;
  if (prev) for (const w of j) if (w.length < 2 || !acuteAt(prev, w[0]!, w[1]!)) return w;
  return j[0];
}

// ------------------------------------------------------------------------------------------------- search

/** A small binary heap of node ids by priority. */
class Heap {
  private ids: number[] = [];
  private pr: number[] = [];
  get size() {
    return this.ids.length;
  }
  push(id: number, p: number) {
    const ids = this.ids, pr = this.pr;
    let i = ids.length;
    ids.push(id), pr.push(p);
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (pr[j]! <= p) break;
      ids[i] = ids[j]!, pr[i] = pr[j]!;
      i = j;
    }
    ids[i] = id, pr[i] = p;
  }
  pop(): number {
    const ids = this.ids, pr = this.pr;
    const top = ids[0]!;
    const lid = ids.pop()!, lp = pr.pop()!;
    if (ids.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= ids.length) break;
        if (c + 1 < ids.length && pr[c + 1]! < pr[c]!) c++;
        if (pr[c]! >= lp) break;
        ids[i] = ids[c]!, pr[i] = pr[c]!;
        i = c;
      }
      ids[i] = lid, pr[i] = lp;
    }
    return top;
  }
}

export interface SearchOptions {
  /** Cost of a via in pitches (default 12). */
  viaCost?: number;
  /** Prefer horizontal on even layers, vertical on odd (2-layer boards route better): factor for the other direction (default 1: none). */
  preferDirections?: number;
  /** Extra cost per cell (rip-up rounds). */
  history?: Float32Array;
  /** Give up after this many expanded nodes. */
  maxExpand?: number;
}

const DIRS: [number, number, number][] = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];

/**
 * A* from any of `sources` to any of `isTarget` (node ids: layer * nx * ny + iy * nx + ix). Returns the
 * node path from a source to a target, or the path to the node closest to `goal` when none is reached
 * (`reached: false`).
 */
export function search(m: NetMap, sources: number[], isTarget: (id: number) => boolean, goal: { boxes: { x0: number; y0: number; x1: number; y1: number }[] }, opts: SearchOptions = {}): { path: number[]; reached: boolean; expanded: number } {
  const { nx, ny } = m.grid;
  const n = nx * ny;
  const L = m.grid.layers.length;
  const g = new Float32Array(n * L).fill(Infinity);
  const parent = new Int32Array(n * L).fill(-1);
  const closed = new Uint8Array(n * L);
  const heap = new Heap();
  const viaCost = opts.viaCost ?? 12;
  const pref = opts.preferDirections ?? 1;
  const hist = opts.history;
  const h = (id: number) => {
    const c = id % n, x = c % nx, y = (c - x) / nx;
    let best = Infinity;
    for (const b of goal.boxes) {
      const dx = x < b.x0 ? b.x0 - x : x > b.x1 ? x - b.x1 : 0, dy = y < b.y0 ? b.y0 - y : y > b.y1 ? y - b.y1 : 0;
      const d = Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
      if (d < best) best = d;
    }
    return best === Infinity ? 0 : best;
  };
  for (const s of sources) {
    if (m.blocked[s]) continue;
    g[s] = 0;
    heap.push(s, h(s));
  }
  let best = -1, bestH = Infinity, expanded = 0;
  const max = opts.maxExpand ?? n * L * 2;
  while (heap.size) {
    const id = heap.pop();
    if (closed[id]) continue;
    closed[id] = 1;
    expanded++;
    if (isTarget(id)) return { path: unwind(parent, id), reached: true, expanded };
    const hh = h(id);
    if (hh < bestH) (bestH = hh), (best = id);
    if (expanded > max) break;
    const l = Math.floor(id / n), c = id - l * n, x = c % nx, y = (c - x) / nx;
    const gid = g[id]!;
    for (const [dx, dy, len] of DIRS) {
      const X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= nx || Y >= ny) continue;
      const nid = l * n + Y * nx + X;
      if (closed[nid] || m.blocked[nid]) continue;
      let cost = len;
      if (pref !== 1 && dx !== 0 && dy !== 0) cost *= (1 + pref) / 2;
      else if (pref !== 1 && (l % 2 === 0 ? dy !== 0 : dx !== 0)) cost *= pref;
      if (hist) cost += hist[nid]!;
      const ng = gid + cost;
      if (ng < g[nid]!) {
        g[nid] = ng;
        parent[nid] = id;
        heap.push(nid, ng + h(nid));
      }
    }
    if (L > 1 && !m.noVia[c]) {
      for (let k = 0; k < L; k++) {
        if (k === l) continue;
        const nid = k * n + c;
        if (closed[nid] || m.blocked[nid]) continue;
        // Through vias: every layer must be open at the cell.
        let open = true;
        for (let q = 0; q < L && open; q++) if (m.blocked[q * n + c] && !m.own[q * n + c]) open = false;
        if (!open) continue;
        const ng = gid + viaCost;
        if (ng < g[nid]!) {
          g[nid] = ng;
          parent[nid] = id;
          heap.push(nid, ng + h(nid));
        }
      }
    }
  }
  return { path: best >= 0 ? unwind(parent, best) : [], reached: false, expanded };
}

function unwind(parent: Int32Array, id: number): number[] {
  const out: number[] = [];
  for (let k = id; k >= 0; k = parent[k]!) out.push(k);
  return out.reverse();
}

// ------------------------------------------------------------------------------------------------- clean-up

/**
 * The clean-up pass after the grid search (batch 14 item 13, D0319): a grid path is a run of one-cell steps,
 * so a diagonal that isn't exactly 45° comes out as a staircase. This turns each track into the fewest
 * 0° / 45° / 90° segments that keep clearance, the way KiCad's router optimizer does (reimplemented from
 * reading pcbnew/router/pns_optimizer.cpp, KiCad 9.0.8; nothing copied):
 *
 * - **Merge** (OPTIMIZER::mergeFull / mergeStep): for a span of `step` segments, from the longest span down,
 *   replace the span by the two-segment 45° posture between its ends (DIRECTION_45::BuildInitialTrace,
 *   libs/kimath/src/geometry/direction_45.cpp: straight then diagonal, or diagonal then straight; one
 *   segment when the ends are on a 0° / 45° / 90° line), when the bypass collides with nothing and the line's
 *   corner cost goes down. Corner costs are KiCad's COST_ESTIMATOR::CornerCost table (straight 5, obtuse 10,
 *   right 30, acute 50, half-full 60): fewer and gentler corners win.
 * - **Colinear** (OPTIMIZER::mergeColinear): a vertex between two segments on one line goes.
 * - **No acute corners**: a bypass that makes one is never taken (batch 13's join checks: acute same-net
 *   corners are acid traps), and **no short steps**: a segment shorter than 2 × the track width between two
 *   corners is merged away when any clear bypass does it, even at the same corner cost.
 * - **Ends stay put** (D0311): the first and last points are pad anchors, vias or the person's click.
 *
 * "Collides" is the same test the ends' joins use (`segmentClear`: other nets' copper at their clearance,
 * the edge, NPTH holes, keep-outs), plus: no touching own-net copper of a piece the path doesn't join (a
 * short-cut across another pad of the net would join it unseen, and the router would then route it again).
 */
const KICAD_CORNER = { straight: 5, obtuse: 10, right: 30, acute: 50, half: 60 };

/** KiCad's corner cost between two segments a→b→c (COST_ESTIMATOR::CornerCost), from the turn angle. */
export function cornerCost(a: Pt, b: Pt, c: Pt): number {
  const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
  const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
  if (!lu || !lv) return 0;
  const cos = (ux * vx + uy * vy) / (lu * lv);
  if (cos > 0.9999) return KICAD_CORNER.straight;
  if (cos > 0.7) return KICAD_CORNER.obtuse; // turns of up to 45°
  if (cos > -1e-6) return KICAD_CORNER.right; // up to 90°
  if (cos > -0.9999) return KICAD_CORNER.acute;
  return KICAD_CORNER.half;
}

const pathCost = (pts: Pt[]) => {
  let c = 0;
  for (let i = 1; i < pts.length - 1; i++) c += cornerCost(pts[i - 1]!, pts[i]!, pts[i + 1]!);
  return c;
};

/** Drop zero-length steps and vertices on a straight line (mergeColinear); keep the ends. */
export function simplifyPath(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) if (!out.length || out.at(-1)!.x !== p.x || out.at(-1)!.y !== p.y) out.push(p);
  for (let i = 1; i < out.length - 1; ) {
    const a = out[i - 1]!, b = out[i]!, c = out[i + 1]!;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
    if (cross === 0 && dot > 0) out.splice(i, 1);
    else i++;
  }
  return out;
}

/** The 0° / 45° / 90° ways from a to b with at most one bend (BuildInitialTrace's two postures). */
function bypasses(a: Pt, b: Pt): Pt[][] {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (!dx && !dy) return [[a]];
  if (!dx || !dy || Math.abs(dx) === Math.abs(dy)) return [[a, b]];
  return postures(a, b).filter((p) => p.length === 3);
}

/** Segments shorter than `min` between two corners (not touching the ends: those may be forced by pads). */
const shortSteps = (pts: Pt[], min: number) => {
  let n = 0;
  for (let i = 2; i < pts.length - 1; i++) if (Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y) < min) n++;
  return n;
};
const hasAcute = (pts: Pt[]) => {
  for (let i = 1; i < pts.length - 1; i++) if (acuteAt(pts[i - 1]!, pts[i]!, pts[i + 1]!)) return true;
  return false;
};

/**
 * Clean one polyline (mergeFull + mergeColinear, above). `clear(a, b)`: the segment a–b collides with
 * nothing. `minStep`: segments shorter than this between corners are merged away when they can be.
 */
export function cleanPath(pts0: Pt[], clear: (a: Pt, b: Pt) => boolean, minStep = 0): Pt[] {
  let pts = simplifyPath(pts0);
  if (pts.length < 3) return pts;
  const ok = new Map<string, boolean>();
  const segOk = (a: Pt, b: Pt) => {
    const k = `${a.x},${a.y},${b.x},${b.y}`;
    let v = ok.get(k);
    if (v === undefined) ok.set(k, (v = clear(a, b)));
    return v;
  };
  let step = pts.length - 2;
  // Each accepted bypass lowers the cost or the short steps, so this ends; the cap is a guard.
  for (let guard = 0; step >= 1 && guard < 20_000; guard++) {
    const nSegs = pts.length - 1;
    if (step > nSegs - 1) step = nSegs - 1;
    if (step < 1) break;
    const cost0 = pathCost(pts), short0 = shortSteps(pts, minStep), acute0 = hasAcute(pts);
    let found: Pt[] | undefined;
    // Replace segments n .. n+step (points n .. n+step+1) by a bypass from point n to point n+step+1.
    for (let n = 0; n + step + 1 < pts.length && !found; n++) {
      const a = pts[n]!, b = pts[n + step + 1]!;
      let best: { pts: Pt[]; cost: number; short: number } | undefined;
      for (const by of bypasses(a, b)) {
        if (!by.every((p, i) => i === 0 || segOk(by[i - 1]!, p))) continue;
        const cand = simplifyPath([...pts.slice(0, n), ...by, ...pts.slice(n + step + 2)]);
        if (!acute0 && hasAcute(cand)) continue;
        const cost = pathCost(cand), short = shortSteps(cand, minStep);
        const better = cost < cost0 || (cost <= cost0 && (short < short0 || cand.length < pts.length));
        if (better && (!best || cost < best.cost || (cost === best.cost && short < best.short))) best = { pts: cand, cost, short };
      }
      if (best) found = best.pts;
    }
    if (found) pts = found;
    else step--;
  }
  return simplifyPath(pts);
}

/** The clearance test for cleaning a track of `m`'s net on grid layer `l`: `segmentClear`, and no touching own pieces outside `allowed`. */
export function cleanClear(m: NetMap, l: number, allowed?: Set<number>): (a: Pt, b: Pt) => boolean {
  const others = allowed ? (m.ownItems[l] ?? []).filter((o) => !allowed.has(o.piece)) : [];
  return (a, b) => {
    if (!segmentClear(m, l, a, b)) return false;
    if (!others.length) return true;
    const f: Feature = { segs: [[a, b]], r: m.rules.width / 2 };
    const bf = featureBox(f);
    for (const o of others) {
      const bo = featureBox(o.f);
      if (bo.x0 > bf.x1 || bf.x0 > bo.x1 || bo.y0 > bf.y1 || bf.y0 > bo.y1) continue;
      if (featureDistance(f, o.f, 1).d <= 0) return false;
    }
    return true;
  };
}

// ------------------------------------------------------------------------------------------------- geometry

export interface RoutedPiece {
  /** Tracks: one polyline per layer run. */
  tracks: { layer: string; points: NmPoint[] }[];
  vias: NmPoint[];
}

/** A node path as tracks and vias: straight runs merged, a via at each layer change, ends joined to their copper (`joinAt`). */
export function pathGeometry(m: NetMap, path: number[], ends: { start?: Pt; end?: Pt } = {}, clean?: { allowed?: Set<number> }): RoutedPiece {
  const { nx } = m.grid;
  const n = nx * m.grid.ny;
  const out: RoutedPiece = { tracks: [], vias: [] };
  if (!path.length) return out;
  const node = (id: number) => {
    const l = Math.floor(id / n), c = id - l * n, x = c % nx;
    return { l, x, y: (c - x) / nx, c };
  };
  const pt = (id: number): NmPoint => {
    const v = node(id);
    return { x: Math.round(m.grid.x0 + v.x * m.grid.pitch), y: Math.round(m.grid.y0 + v.y * m.grid.pitch) };
  };
  let run: number[] = [path[0]!];
  const flush = () => {
    if (run.length < 2) return;
    const pts = run.map(pt);
    const simple: NmPoint[] = [pts[0]!];
    for (let i = 1; i < pts.length - 1; i++) {
      const a = simple[simple.length - 1]!, b = pts[i]!, c = pts[i + 1]!;
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (cross !== 0) simple.push(b);
    }
    simple.push(pts[pts.length - 1]!);
    out.tracks.push({ layer: m.grid.layers[node(run[0]!).l]!, points: simple });
  };
  for (let i = 1; i < path.length; i++) {
    const a = node(path[i - 1]!), b = node(path[i]!);
    if (a.l !== b.l) {
      flush();
      out.vias.push(pt(path[i]!));
      run = [path[i]!];
    } else run.push(path[i]!);
  }
  flush();
  // Join the ends to their copper (pad anchors, D0311): `joinAt`'s clear ways, or a given start point.
  const joinEnd = (id: number, which: "start" | "end", given?: Pt) => {
    const c = pt(id);
    const nb = path.length > 1 ? (which === "start" ? path[1]! : path[path.length - 2]!) : undefined;
    const prev = nb !== undefined && node(nb).l === node(id).l ? pt(nb) : undefined;
    const way = given ? (given.x === c.x && given.y === c.y ? undefined : [c, { x: Math.round(given.x), y: Math.round(given.y) }]) : pickJoin(m, id, prev);
    if (!way || way.length < 2) return;
    const layer = m.grid.layers[node(id).l]!;
    let t = which === "start" ? out.tracks[0] : out.tracks[out.tracks.length - 1];
    if (!t || t.layer !== layer || (which === "start" ? t.points[0]!.x !== c.x || t.points[0]!.y !== c.y : t.points.at(-1)!.x !== c.x || t.points.at(-1)!.y !== c.y)) {
      t = { layer, points: [c] };
      if (which === "start") out.tracks.unshift(t);
      else out.tracks.push(t);
    }
    const extra = way.slice(1);
    if (which === "start") t.points.unshift(...extra.reverse());
    else t.points.push(...extra);
    // Straighten: drop a point the join made collinear with its neighbours.
    t.points = t.points.filter((p, i, a) => i === 0 || i === a.length - 1 || (p.x - a[i - 1]!.x) * (a[i + 1]!.y - p.y) - (p.y - a[i - 1]!.y) * (a[i + 1]!.x - p.x) !== 0 || ((p.x - a[i - 1]!.x) * (a[i + 1]!.x - p.x) + (p.y - a[i - 1]!.y) * (a[i + 1]!.y - p.y)) < 0);
  };
  joinEnd(path[0]!, "start", ends.start);
  if (path.length > 1 || !ends.start) joinEnd(path[path.length - 1]!, "end", ends.end);
  else if (ends.end) joinEnd(path[0]!, "end", ends.end);
  else joinEnd(path[0]!, "end");
  out.tracks = out.tracks.filter((t) => t.points.length >= 2);
  // The clean-up pass (cleanPath): straight 0° / 45° / 90° runs instead of the grid's staircase.
  if (clean) {
    for (const t of out.tracks) {
      const l = m.grid.layers.indexOf(t.layer);
      t.points = cleanPath(t.points, cleanClear(m, l, clean.allowed), 2 * m.rules.width);
    }
    out.tracks = out.tracks.filter((t) => t.points.length >= 2);
  }
  return out;
}

/** Own pieces (index + 1) the routed copper touches: its tracks' segments, and the own cells under its vias. */
export function touchedPieces(m: NetMap, geo: RoutedPiece, n = m.grid.nx * m.grid.ny): Set<number> {
  const out = new Set<number>();
  for (const t of geo.tracks) {
    const l = m.grid.layers.indexOf(t.layer);
    for (let i = 1; i < t.points.length; i++) {
      const f: Feature = { segs: [[t.points[i - 1]!, t.points[i]!]], r: m.rules.width / 2 };
      const bf = featureBox(f);
      for (const o of m.ownItems[l] ?? []) {
        if (out.has(o.piece)) continue;
        const bo = featureBox(o.f);
        if (bo.x0 > bf.x1 || bf.x0 > bo.x1 || bo.y0 > bf.y1 || bf.y0 > bo.y1) continue;
        if (featureDistance(f, o.f, 1).d <= 0) out.add(o.piece);
      }
    }
  }
  for (const v of geo.vias) {
    const ix = Math.round((v.x - m.grid.x0) / m.grid.pitch), iy = Math.round((v.y - m.grid.y0) / m.grid.pitch);
    for (let l = 0; l < m.grid.layers.length; l++) {
      const p = m.own[l * n + iy * m.grid.nx + ix];
      if (p) out.add(p);
    }
  }
  return out;
}

/**
 * The grid nodes a cleaned track runs through (its segments whose ends are grid points, along 0° / 45° / 90°):
 * where the next connection of the net may start (the autorouter's tree growth).
 */
export function trackNodes(m: NetMap, t: { layer: string; points: NmPoint[] }): number[] {
  const g = m.grid, n = g.nx * g.ny, l = g.layers.indexOf(t.layer);
  if (l < 0) return [];
  const out: number[] = [];
  const onGrid = (p: Pt) => (p.x - g.x0) % g.pitch === 0 && (p.y - g.y0) % g.pitch === 0;
  for (let i = 1; i < t.points.length; i++) {
    const a = t.points[i - 1]!, b = t.points[i]!;
    if (!onGrid(a) || !onGrid(b)) continue;
    const ax = (a.x - g.x0) / g.pitch, ay = (a.y - g.y0) / g.pitch, bx = (b.x - g.x0) / g.pitch, by = (b.y - g.y0) / g.pitch;
    const dx = Math.sign(bx - ax), dy = Math.sign(by - ay), k = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
    if (dx && dy && Math.abs(bx - ax) !== Math.abs(by - ay)) continue;
    for (let j = 0; j <= k; j++) {
      const x = ax + dx * j, y = ay + dy * j;
      if (x >= 0 && y >= 0 && x < g.nx && y < g.ny) out.push(l * n + y * g.nx + x);
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------- interactive

export interface PlanRouteRequest {
  /** The net the route belongs to (null: no net, avoids all copper). */
  net: string | null;
  layer: string;
  from: NmPoint;
  to: NmPoint;
  /** Override the rule's width (nm), e.g. the person's choice; never below the rule's minimum. */
  width?: number;
}

export interface PlannedRoute {
  net: string | null;
  layer: string;
  width: number;
  clearance: number;
  points: NmPoint[];
  /** The route reaches `to` (else it stops at the nearest point it could get to). */
  reached: boolean;
  /** It ends on copper of its own net (a pad or track): the connection is made. */
  joined: boolean;
  rules: string;
  text: string;
}

/**
 * Walkaround on one layer: the path from `from` to `to` that keeps the net's clearance (the Path tool's
 * preview). Cheap enough per mouse move on a board (one grid per net and layer; callers cache `items`).
 */
export function planRoute(db: Layout, rs: RuleSet, req: PlanRouteRequest, cache?: { items?: RouteItem[]; maps?: Map<string, NetMap> }): PlannedRoute {
  const items = cache?.items ?? routeItems(db);
  const rules0 = netRouteRules(rs, req.net, req.layer);
  const rules = req.width && req.width > rules0.width ? { ...rules0, width: req.width } : rules0;
  const key = `${req.net}|${req.layer}|${rules.width}`;
  let m = cache?.maps?.get(key);
  if (!m) {
    const pitch = Math.max(db.technology.grid, Math.round((rules.width + rules.clearance) / 4));
    const grid = makeGrid(db, items, pitch, [req.layer], 2_000_000);
    m = netMap(grid, items, rules);
    cache?.maps?.set(key, m);
  }
  const { grid } = m;
  const cellOf = (p: Pt) => Math.max(0, Math.min(grid.ny - 1, Math.round((p.y - grid.y0) / grid.pitch))) * grid.nx + Math.max(0, Math.min(grid.nx - 1, Math.round((p.x - grid.x0) / grid.pitch)));
  // Start: the cell under `from`, else the nearest open cell within a few pitches (a click on a pad's edge).
  const nearestOpen = (c: number, rmax: number) => {
    if (!m!.blocked[c]) return c;
    const sx = c % grid.nx, sy = (c - sx) / grid.nx;
    let best = c, bestD = Infinity;
    for (let r = 1; r <= rmax && bestD === Infinity; r++)
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const X = sx + dx, Y = sy + dy;
        if (X < 0 || Y < 0 || X >= grid.nx || Y >= grid.ny || m!.blocked[Y * grid.nx + X]) continue;
        const d = dx * dx + dy * dy;
        if (d < bestD) (bestD = d), (best = Y * grid.nx + X);
      }
    return best;
  };
  const start = nearestOpen(cellOf(req.from), 6);
  // A cursor inside other copper's clearance: aim for the nearest open cell instead (and say it isn't there),
  // so the preview stops short rather than wandering off to some other pad of the net.
  const cursor = cellOf(req.to);
  const goal = nearestOpen(cursor, 60);
  const gx = goal % grid.nx, gy = (goal - gx) / grid.nx;
  const startPiece = m.own[start];
  // Done at the cursor's cell, or on own-net copper other than where it started (joined).
  const r = search(m, [start], (id) => (m!.own[id]! > 0 && m!.own[id] !== startPiece ? !m!.blocked[id] && canEnd(m!, id) : id === goal), { boxes: [{ x0: gx, y0: gy, x1: gx, y1: gy }] }, { maxExpand: 400_000 });
  const last = r.path.at(-1);
  const joined = last !== undefined && m.own[last]! > 0 && m.own[last] !== startPiece;
  const allowed = new Set<number>();
  for (const id of r.path) if (m.own[id]) allowed.add(m.own[id]!);
  const geo = pathGeometry(m, r.path, { start: req.from }, { allowed });
  const points = geo.tracks.flatMap((t, i) => (i === 0 ? t.points : t.points.slice(1)));
  const pts = points.length ? points : [req.from];
  const reached = r.reached && ((last === goal && goal === cursor) || joined);
  const text = `${req.net ? `Net ${req.net}` : "No net"} on ${req.layer}: ${pts.length - 1} segment${pts.length === 2 ? "" : "s"}, ${mm(Math.round(length(pts)))} mm at ${rules.text}${reached ? joined ? "; ends on its net's copper (connected)" : "" : "; can't get closer to the cursor without breaking clearance"}.`;
  return { net: req.net, layer: req.layer, width: rules.width, clearance: rules.clearance, points: pts, reached, joined, rules: rules.text, text };
}

const length = (pts: NmPoint[]) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pts[i]!.x, p.y - pts[i]!.y), 0);

// ------------------------------------------------------------------------------------------------- autoroute

export interface AutorouteOptions {
  /** Only these nets (default: every net with unconnected pads). */
  nets?: string[];
  /** Grid pitch (nm); default from the rules: (width + clearance) / 3, on the technology's grid. */
  pitch?: number;
  /** Rip-up-and-retry rounds (default 4). */
  rounds?: number;
  viaCost?: number;
  /** Layers to route on (default: every conductor layer; a 1-layer route when only one). */
  layers?: string[];
  /** Called between nets; return true to stop (the job's Stop). */
  shouldStop?: () => boolean;
  onProgress?: (p: { fraction: number; text: string }) => void;
  maxCells?: number;
  /**
   * Track widths (nm) per net, for more current (batch 14 item 13): one wider track, never a second one.
   * Never below the rules' width (the net class's, the minimum); wider than the rules ask is said in the result.
   */
  widths?: Record<string, number>;
  /** Called between nets so a host can let messages in (a worker's Stop): e.g. `() => new Promise((r) => setImmediate(r))`. Portable code has no timers. */
  pause?: () => Promise<void>;
}

export interface NetRouteResult {
  net: string;
  /** Connections made / needed (pieces − 1). */
  made: number;
  needed: number;
  length: number;
  vias: number;
  rules: string;
  failed?: string;
}

export interface AutorouteResult {
  ops: PlaceOp[];
  nets: NetRouteResult[];
  routed: number;
  failed: string[];
  /** Connections left unrouted (sum over nets). */
  unrouted: number;
  rounds: number;
  pitch: number;
  stopped: boolean;
  ms: number;
  text: string;
}

/** Nets with copper in more than one piece: what's left to route (the ratsnest's nets). */
export function unroutedNets(items: RouteItem[]): Map<string, Set<string>> {
  const by = new Map<string, Set<string>>();
  for (const i of items) {
    if (!i.net || !i.piece || (i.kind !== "pad" && i.kind !== "track" && i.kind !== "via" && i.kind !== "zone" && i.kind !== "shape")) continue;
    (by.get(i.net) ?? by.set(i.net, new Set()).get(i.net)!).add(i.piece);
  }
  for (const [n, s] of by) if (s.size < 2) by.delete(n);
  return by;
}

/**
 * Route every unconnected net (or `nets`) on the conductor layers. Pure: the database isn't changed; the result's
 * `ops` add the tracks and vias (the session makes them a proposal). Async so a job runner can stop it between nets.
 */
export async function autoroute(db0: Layout, rs: RuleSet, opts: AutorouteOptions = {}): Promise<AutorouteResult> {
  const t0 = Date.now();
  let db = db0;
  const tech = db.technology;
  if (tech.kind === "ic") throw new Error("The autorouter works on boards and package substrates for now (through vias); on an IC cell, route with the Path tool (W) layer by layer");
  const conductors = tech.layers.filter((l) => l.role === "conductor").sort((a, b) => a.order - b.order).map((l) => l.id);
  // Planes (D0323): a net with a plane is joined to it by a stub and via per pad (planeFanout), not routed as a
  // signal; a layer that holds only planes isn't routed on (signals stay off it, as on a KiCad board whose inner
  // layers are power planes). Vias still span every conductor (from the first to the last).
  const planes = planeNets(db);
  const onlyPlanes = planeOnlyLayers(db);
  const layers0 = opts.layers?.length ? opts.layers.filter((l) => conductors.includes(l)) : conductors.filter((l) => !onlyPlanes.has(l));
  const layers = layers0.length ? layers0 : conductors;
  if (!layers.length) throw new Error("No conductor layers to route on");
  const fan = planes.size && tech.kind === "pcb" ? planeFanout(db, (net) => netRouteRules(rs, net), { nets: opts.nets?.filter((n) => planes.has(n)) }) : undefined;
  if (fan?.ops.length) db = applyPlaceOps(db, fan.ops, { by: "autoroute", origin: "ai", at: "", why: "plane fan-out" }).db;
  const base = routeItems(db);
  const todo0 = unroutedNets(base);
  for (const n of planes.keys()) todo0.delete(n);
  const wanted = opts.nets ? opts.nets.filter((n) => todo0.has(n)) : [...todo0.keys()];
  const defaults = netRouteRules(rs, null);
  // The rules per net, with a wider track where asked (opts.widths).
  const ruleCache = new Map<string, NetRouteRules>();
  const ruleFor = (net: string): NetRouteRules => {
    let r = ruleCache.get(net);
    if (!r) {
      r = netRouteRules(rs, net);
      const w = opts.widths?.[net];
      if (w && w > r.width) r = { ...r, width: Math.round(w), text: `width ${mm(Math.round(w))} mm (asked for; the rules' is ${mm(r.width)} mm), ${r.text.replace(/^width [^,]*, /, "")}` };
      ruleCache.set(net, r);
    }
    return r;
  };
  // Vias: the board's own rules must allow one (routerVia), else every net stays on one layer.
  const viaNote = layers.length > 1 && !defaults.viaOk ? `No via passes this board's rules (${routerVia(rs, null).problems.join("; ")}): routed without vias, each connection on one layer.` : "";
  const pitch = Math.max(tech.grid, opts.pitch ?? (Math.round((defaults.width + defaults.clearance) / 3 / 10_000) * 10_000 || 50_000));
  const grid = makeGrid(db, base, pitch, layers, opts.maxCells ?? 1_200_000);
  const n = grid.nx * grid.ny;
  const history = new Float32Array(n * layers.length);
  // Shortest nets first (their pads' box), as most routers do: short connections have the fewest ways round.
  const span = (net: string) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const i of base) if (i.net === net && i.kind === "pad") {
      const b = featureBox(i.feature);
      x0 = Math.min(x0, b.x0), y0 = Math.min(y0, b.y0), x1 = Math.max(x1, b.x1), y1 = Math.max(y1, b.y1);
    }
    return { x0, y0, x1, y1, size: x1 - x0 + y1 - y0 };
  };
  let order = wanted.slice().sort((a, b) => span(a).size - span(b).size || a.localeCompare(b));
  const rounds = Math.max(1, opts.rounds ?? 4);
  let best: { routes: Map<string, RoutedPiece[]>; results: NetRouteResult[]; unrouted: number } | undefined;
  let stopped = false;
  let round = 0;
  for (round = 1; round <= rounds && !stopped; round++) {
    const items = base.slice();
    const routes = new Map<string, RoutedPiece[]>();
    const results: NetRouteResult[] = [];
    const usedBy = new Map<string, number[]>();
    let k = 0;
    for (const net of order) {
      if (opts.shouldStop?.()) {
        stopped = true;
        break;
      }
      opts.onProgress?.({ fraction: ((round - 1) + k / order.length) / rounds, text: `round ${round}: net ${net} (${k + 1} of ${order.length})` });
      k++;
      await (opts.pause ? opts.pause() : Promise.resolve());
      const rules = ruleFor(net);
      const m = netMap(grid, items, rules, { vias: layers.length > 1 && rules.viaOk });
      const res: NetRouteResult = { net, made: 0, needed: Math.max(0, m.pieces.length - 1), length: 0, vias: 0, rules: rules.text };
      const pieces: RoutedPiece[] = [];
      const cells: number[] = [];
      // Tree growth: start from the first piece; join the nearest other piece until all are one.
      const joined = new Set<number>([1]);
      const trackCells: number[] = [];
      while (joined.size < m.pieces.length) {
        const sources: number[] = [...trackCells];
        for (let id = 0; id < m.own.length; id++) if (m.own[id] && joined.has(m.own[id]!) && !m.blocked[id] && canEnd(m, id)) sources.push(id);
        const boxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
        const pieceBox = new Map<number, { x0: number; y0: number; x1: number; y1: number }>();
        for (let id = 0; id < m.own.length; id++) {
          const p = m.own[id]!;
          if (!p || joined.has(p)) continue;
          const c = id % n, x = c % grid.nx, y = (c - x) / grid.nx;
          const b = pieceBox.get(p) ?? { x0: x, y0: y, x1: x, y1: y };
          b.x0 = Math.min(b.x0, x), b.y0 = Math.min(b.y0, y), b.x1 = Math.max(b.x1, x), b.y1 = Math.max(b.y1, y);
          pieceBox.set(p, b);
        }
        boxes.push(...pieceBox.values());
        if (!sources.length || !boxes.length) {
          res.failed = !sources.length ? "no open cell on its pads (the grid is too coarse here, or the pads sit inside another net's clearance)" : "no open cell on the other pads";
          break;
        }
        const r = search(m, sources, (id) => m.own[id]! > 0 && !joined.has(m.own[id]!) && canEnd(m, id), { boxes }, { viaCost: opts.viaCost ?? 12, preferDirections: layers.length > 1 ? 1.6 : 1, history });
        if (!r.reached) {
          res.failed = `no way through at width ${mm(rules.width)} mm and clearance ${mm(rules.clearance)} mm`;
          break;
        }
        const target = m.own[r.path.at(-1)!]!;
        // The clean-up pass may touch the pieces this connection joins (and those the grid path crossed), no others.
        const allowed = new Set<number>([...joined, target]);
        for (const id of r.path) if (m.own[id]) allowed.add(m.own[id]!);
        const geo = pathGeometry(m, r.path, {}, { allowed });
        // Joined: what the cleaned copper touches (a crossed piece the clean path no longer touches is routed later).
        for (const p of touchedPieces(m, geo, n)) if (allowed.has(p)) joined.add(p);
        joined.add(target);
        pieces.push(geo);
        res.made++;
        res.vias += geo.vias.length;
        for (const t of geo.tracks) res.length += length(t.points);
        // The next connections of this net start from the cleaned copper (and the vias), not the raw grid path.
        // Not over own copper (a start on a pad is a join to its anchor, D0311: canEnd sources cover those).
        for (const t of geo.tracks) {
          const l = layers.indexOf(t.layer);
          const near = m.ownItems[l] ?? [];
          for (const id of trackNodes(m, t)) {
            const c = id - l * n, x = c % grid.nx, y = (c - x) / grid.nx;
            const at = cellCentre(grid, x, y);
            if (near.some((o) => pointFeatureDistance(at, o.f) < rules.width / 2 + 1)) continue;
            trackCells.push(id), cells.push(id);
          }
        }
        for (const v of geo.vias) {
          const ix = Math.round((v.x - grid.x0) / grid.pitch), iy = Math.round((v.y - grid.y0) / grid.pitch);
          for (let l = 0; l < layers.length; l++) trackCells.push(l * n + iy * grid.nx + ix);
        }
        // The new copper: own (for the next connections of this net), and obstacles for later nets.
        for (const t of geo.tracks) for (let i = 1; i < t.points.length; i++) items.push({ id: `route ${net} ${items.length}`, kind: "track", layer: t.layer, net, feature: { segs: [[t.points[i - 1]!, t.points[i]!]], r: rules.width / 2 }, label: `new track (${net})` });
        for (const v of geo.vias) {
          for (const layer of layers) items.push({ id: `route via ${items.length}@${layer}`, kind: "via", layer, net, feature: { segs: [[v, v]], r: rules.via.diameter / 2 }, label: `new via (${net})` });
          items.push({ id: `route via ${items.length} hole`, kind: "hole", layer: "*", net, feature: { segs: [[v, v]], r: rules.via.drill / 2 }, label: `new via hole (${net})` });
        }
      }
      usedBy.set(net, cells);
      routes.set(net, pieces);
      results.push(res);
    }
    const unrouted = results.reduce((s, r) => s + (r.needed - r.made), 0) + (stopped ? order.slice(results.length).reduce((s, net) => s + todo0.get(net)!.size - 1, 0) : 0);
    if (!best || unrouted < best.unrouted) best = { routes, results, unrouted };
    if (unrouted === 0 || stopped) break;
    // Rip up and retry: failed nets first; cells of nets whose copper lies across a failed net's span cost more.
    const failed = results.filter((r) => r.failed).map((r) => r.net);
    for (const f of failed) {
      const s = span(f);
      const gx0 = (s.x0 - grid.x0) / grid.pitch, gx1 = (s.x1 - grid.x0) / grid.pitch, gy0 = (s.y0 - grid.y0) / grid.pitch, gy1 = (s.y1 - grid.y0) / grid.pitch;
      for (const [net, cells] of usedBy) {
        if (net === f) continue;
        for (const id of cells) {
          const c = id % n, x = c % grid.nx, y = (c - x) / grid.nx;
          if (x >= gx0 - 4 && x <= gx1 + 4 && y >= gy0 - 4 && y <= gy1 + 4) history[id] = history[id]! + 0.5;
        }
      }
    }
    order = [...failed, ...order.filter((x) => !failed.includes(x))];
  }
  const ops: PlaceOp[] = [...(fan?.ops ?? [])];
  const conductorLayers = conductors;
  for (const r of best?.results ?? []) {
    const rules = ruleFor(r.net);
    for (const p of best!.routes.get(r.net) ?? []) {
      for (const t of p.tracks) ops.push({ op: "add_shape", shape: { layer: t.layer, net: r.net, purpose: "track", geom: { type: "path", points: t.points, width: rules.width, ends: "round" } } });
      for (const v of p.vias) {
        const via: LayoutVia = { at: v, net: r.net, diameter: rules.via.diameter, drill: rules.via.drill, from: conductorLayers[0]!, to: conductorLayers[conductorLayers.length - 1]!, tented: ["top", "bottom"] }; // tented, KiCad's default (board_design_settings.cpp m_TentViasFront / Back); D0408
        ops.push({ op: "add_via", via });
      }
    }
  }
  const results = best?.results ?? [];
  const failedNets = results.filter((r) => r.failed).map((r) => r.net);
  const notReached = stopped ? order.filter((x) => !results.some((r) => r.net === x)) : [];
  const unrouted = best?.unrouted ?? 0;
  const fanN = fan?.ops.length ?? 0;
  const tracks = ops.slice(fanN).filter((o) => o.op === "add_shape").length, vias = ops.slice(fanN).filter((o) => o.op === "add_via").length;
  const total = results.reduce((s, r) => s + r.length, 0);
  const text = [
    `Autorouted ${results.length - failedNets.length} of ${wanted.length} nets${wanted.length < todo0.size ? ` (asked for ${wanted.length})` : ""} on ${layers.join(", ")}: ${tracks} track${tracks === 1 ? "" : "s"}, ${vias} via${vias === 1 ? "" : "s"}, ${mm(Math.round(total))} mm, grid ${mm(grid.pitch)} mm, ${Math.min(round, rounds)} round${round === 1 ? "" : "s"}${stopped ? ", stopped" : ""}, ${Date.now() - t0} ms.`,
    ...(viaNote ? [viaNote] : []),
    ...(fan && (fan.made.length || fan.failed.length || fan.already) ? [fan.text] : []),
    unrouted ? `${unrouted} connection${unrouted === 1 ? "" : "s"} left: ${[...failedNets.map((nn) => `${nn} (${results.find((r) => r.net === nn)!.failed})`), ...notReached.map((x) => `${x} (not tried: stopped)`)].join("; ")}.` : "Every connection made.",
  ].join("\n");
  return { ops, nets: results, routed: results.length - failedNets.length, failed: [...failedNets, ...notReached], unrouted, rounds: Math.min(round, rounds), pitch: grid.pitch, stopped, ms: Date.now() - t0, text };
}

/**
 * Track ends that touch a pad of their net but aren't at one of its anchors (D0311): what the router must
 * never leave. In words, one per end ("track on F.Cu (VIN) end at 3.675, 5.305 mm on J1 pad 1 (VIN)").
 */
export function trackEndsOffAnchors(db: Layout, tolerance = 2): string[] {
  const items = collectDrcItems(db);
  const pads = items.filter((i) => i.kind === "pad");
  const out: string[] = [];
  for (const t of items) {
    const sg = t.kind === "track" ? t.feature.segs : undefined;
    if (!sg?.length || !t.net) continue;
    for (const e of [sg[0]![0], sg[sg.length - 1]![1]]) {
      const on = pads.filter((p) => p.net === t.net && p.layer === t.layer && pointFeatureDistance(e, p.feature) < t.feature.r);
      if (!on.length || on.some((p) => padAnchors(p).some((a) => Math.hypot(a.x - e.x, a.y - e.y) <= tolerance))) continue;
      out.push(`${t.label} end at ${mm(e.x)}, ${mm(e.y)} mm on ${on.map((p) => p.label).join(", ")}`);
    }
  }
  return out;
}

/**
 * Take every track (purpose "track") and via off the given nets (or all): "unroute", so the autorouter can
 * start from the placement alone; stitching vias stay (D0551: they join pours, they are no route). Ops for layout.edit, last first (via indices stay valid).
 */
export function unrouteOps(db: Layout, nets?: string[]): PlaceOp[] {
  const top = topCell(db);
  const on = (net: string | null | undefined) => !!net && (!nets || nets.includes(net));
  const ops: PlaceOp[] = [];
  // By index, last first (imported tracks have no ids): remove_shape_at.
  top.shapes.map((s, i) => ({ s, i })).filter(({ s }) => s.purpose === "track" && on(s.net)).reverse().forEach(({ i }) => ops.push({ op: "command", command: { op: "remove_shape_at", cell: top.name, index: i } }));
  (top.vias ?? []).map((v, i) => ({ v, i })).filter(({ v }) => on(v.net) && !v.stitch).reverse().forEach(({ i }) => ops.push({ op: "remove_via", index: i }));
  return ops;
}
