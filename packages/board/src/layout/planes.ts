/**
 * Planes (D0323): a net's copper filling a whole inner layer (GND on In1.Cu, +12V on In2.Cu), as KiCad does with
 * a zone on that layer. What a plane changes:
 *
 * - **Which zones are planes:** a zone marked `plane` (add_pour sets it for a whole-board pour on an inner layer),
 *   or, unmarked, any zone with a net on an inner copper layer (an imported 4-layer board's planes). A keep-out never.
 * - **The router** (route.ts autoroute) leaves plane nets out of signal routing and keeps signal tracks off plane
 *   layers (their through vias still pass: the filler clears round them, as a plane must). Each pad of a plane net
 *   that doesn't reach its plane gets a **fan-out**: a short stub from the pad's centre and a through via, here.
 *   Filled zones are no obstacle to a new via on a plane layer: KiCad's router doesn't treat filled copper zones as
 *   obstacles either, only rule areas (pcbnew/router/pns_kicad_iface.cpp, PNS_KICAD_IFACE_BASE::syncZone returns
 *   for anything but a keep-out; read through a fetched copy 2026-11-27, less certain than a local read) — the
 *   zone is refilled round the new copper afterwards.
 * - **The filler** (pour.ts) needs nothing new: other nets' vias and holes are cleared with the zone's clearance,
 *   pads of the net joined by thermal spokes, the net's own vias solid (zone_filler.cpp, as pour.ts cites).
 * - **DRC / LVS** count the plane's fill as copper of its net (copperPieces takes zone fills): a via into a filled
 *   plane connects.
 *
 * The fan-out, step by step, for each pad of a plane net on an outer layer (FITTED: the candidate set and costs are
 * ours, not KiCad's; KiCad has no automatic fan-out):
 * 1. Skip the pad if its copper already reaches the plane layer (a through-hole pad, or a track to a via).
 * 2. Try via positions along 8 directions from the pad's centre (45° steps), starting just clear of the pad
 *    (half its size along that direction + the via's radius + the net's clearance) and stepping out to 2 mm more;
 *    directions pointing away from the part's centre first (fan-out goes outward, KiCad's usual hand fan-out).
 * 3. A position is good when the via is inside the plane's outline, keeps the board-edge clearance, its copper
 *    keeps the net's clearance to every other net's copper on every layer it passes (except plane fills, refilled
 *    after), its hole the hole-to-hole distance to every hole; and the stub (the pad's layer, the net's width)
 *    keeps the clearance to other nets' copper on that layer.
 * 4. The nearest good position wins; its stub and via are obstacles for the next pads.
 *
 * Portable (D0019).
 */
import { collectDrcItems, copperPieces, type DrcItem } from "./drc.ts";
import type { Layout, LayoutVia, LayoutZone, NmPoint } from "./model.ts";
import { topCell } from "./model.ts";
import { expandBlocks } from "./blocks.ts";
import type { PlaceOp } from "./placement.ts";
import { fillZones, pourFailedText } from "./pour.ts";
import type { RuleSet } from "./rules.ts";
import { padAnchors } from "./joins.ts";
import { type Feature, featureBox, featureDistance, pointInPolys, type Pt } from "./poly.ts";

const fmt = (nm: number) => `${+(nm / 1e6).toFixed(3)}`;

/** The route numbers fan-out needs for a net (route.ts netRouteRules gives them). */
export interface FanoutRules {
  width: number;
  clearanceTo: (other: string | null) => number;
  via: { diameter: number; drill: number };
  edge: number;
  holeToHole: number;
  holeClearance: number;
}

/** Inner copper layers: conductors with no side (KiCad In1.Cu …). */
export function innerLayers(db: Layout): string[] {
  return db.technology.kind === "ic" ? [] : db.technology.layers.filter((l) => l.role === "conductor" && !l.side).map((l) => l.id);
}

/** Whether a top-cell zone is a plane (see the header). */
export function isPlane(db: Layout, z: LayoutZone): boolean {
  if (z.keepout || !z.net) return false;
  if (z.plane !== undefined) return z.plane;
  const inner = new Set(innerLayers(db));
  return z.layers.length > 0 && z.layers.every((l) => inner.has(l));
}

/** Plane nets and their layers (several zones of one net may share or split a layer). */
export function planeNets(db: Layout): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const z of topCell(db).zones ?? []) {
    if (!isPlane(db, z)) continue;
    const l = out.get(z.net!) ?? out.set(z.net!, []).get(z.net!)!;
    for (const x of z.layers) if (!l.includes(x)) l.push(x);
  }
  return out;
}

/**
 * Layers that hold planes and no other copper (no tracks, shapes or other zones; pads of through-hole parts don't
 * count): the router doesn't route signals on these. An inner layer with signals beside a plane stays routable.
 */
export function planeOnlyLayers(db: Layout): Set<string> {
  const top = topCell(db);
  const out = planeLayers(db);
  for (const s of top.shapes) if (s.purpose === "track" || (s.net && s.purpose !== "outline")) out.delete(s.layer);
  for (const z of top.zones ?? []) if (!z.keepout && !isPlane(db, z)) for (const l of z.layers) out.delete(l);
  return out;
}

/** Layers carrying a plane: no signal tracks there (vias pass). */
export function planeLayers(db: Layout): Set<string> {
  return new Set([...planeNets(db).values()].flat());
}

export interface FanoutResult {
  ops: PlaceOp[];
  /** Pads given a stub and via. */
  made: { pad: string; net: string; layer: string; at: NmPoint; stub: number }[];
  /** Pads that already reach their plane. */
  already: number;
  failed: { pad: string; net: string; why: string }[];
  text: string;
}

const DIRS: Pt[] = Array.from({ length: 8 }, (_, k) => ({ x: Math.cos((k * Math.PI) / 4), y: Math.sin((k * Math.PI) / 4) }));

/**
 * Stub + via for every pad of a plane net that doesn't reach its plane (or of `nets` only). Pure: returns ops for
 * layout.edit (the autorouter puts them in its proposal).
 */
export function planeFanout(db: Layout, rulesFor: (net: string) => FanoutRules, opts: { nets?: string[]; items?: DrcItem[] } = {}): FanoutResult {
  const planes = planeNets(db);
  const res: FanoutResult = { ops: [], made: [], already: 0, failed: [], text: "" };
  if (!planes.size) return { ...res, text: "No planes on the board." };
  const conductors = db.technology.layers.filter((l) => l.role === "conductor").sort((a, b) => a.order - b.order).map((l) => l.id);
  const from = conductors[0]!, to = conductors[conductors.length - 1]!;
  const items = opts.items ?? collectDrcItems(db);
  const { pieceOf } = copperPieces(db, items);
  const zones = topCell(db).zones ?? [];
  const planeZoneIds = new Set(zones.flatMap((z, i) => (isPlane(db, z) ? [i] : [])));
  // A plane's own fill is never an obstacle (other nets' planes aren't either: they are refilled round the via).
  const zoneIndex = (it: DrcItem) => {
    const m = /^zone (\d+)/.exec(it.id);
    return m ? Number(m[1]) - 1 : -1;
  };
  const obstacles: DrcItem[] = items.filter((i) => !(i.kind === "zone" && planeZoneIds.has(zoneIndex(i))) && i.kind !== "courtyard" && i.kind !== "silk");
  const reaches = new Set<string>(); // pieces with copper on a plane layer of their net
  for (const it of items) {
    if (!it.net || !(planes.get(it.net) ?? []).includes(it.layer)) continue;
    if (it.kind === "pad" || it.kind === "via" || it.kind === "track") reaches.add(pieceOf.get(it.id) ?? it.id);
  }
  const outlines = new Map<string, Pt[][]>();
  for (const z of zones) if (isPlane(db, z) && z.outline) for (const l of z.layers) outlines.set(`${z.net}|${l}`, [...(outlines.get(`${z.net}|${l}`) ?? []), z.outline, ...(z.holes ?? [])]);
  const insidePlane = (net: string, p: Pt) => (planes.get(net) ?? []).some((l) => {
    const o = outlines.get(`${net}|${l}`);
    return !o || pointInPolys(o, p);
  });
  // Pads on outer layers, one per pad (its node), of plane nets.
  const seen = new Set<string>();
  const pads = items.filter((i) => {
    if (i.kind !== "pad" || !i.net || !planes.has(i.net) || (opts.nets && !opts.nets.includes(i.net))) return false;
    if (!conductors.includes(i.layer) || (i.layer !== from && i.layer !== to)) return false;
    if (seen.has(i.node)) return false;
    seen.add(i.node);
    return true;
  });
  const centreOf = new Map<string, Pt>();
  for (const inst of topCell(expandBlocks(db)).instances) centreOf.set(inst.name, inst.at);
  const added: DrcItem[] = [];
  for (const pad of pads.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))) {
    const net = pad.net!;
    if (reaches.has(pieceOf.get(pad.id) ?? pad.id)) {
      res.already++;
      continue;
    }
    // A through-hole pad on every copper layer reaches the plane through the fill.
    if (items.some((i) => i.node === pad.node && (planes.get(net) ?? []).includes(i.layer))) {
      res.already++;
      continue;
    }
    const r = rulesFor(net);
    const viaR = r.via.diameter / 2, drillR = r.via.drill / 2, half = r.width / 2;
    const b = featureBox(pad.feature);
    const c: Pt = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
    // The stub starts at the pad's centre anchor (D0311: track ends sit on a pad's anchors).
    const at0 = pad.pad ? padAnchors(pad as Parameters<typeof padAnchors>[0])[0] ?? c : c;
    const owner = pad.owner ? centreOf.get(pad.owner) : undefined;
    const out = owner && (owner.x !== c.x || owner.y !== c.y) ? { x: c.x - owner.x, y: c.y - owner.y } : { x: 0, y: -1 };
    const ol = Math.hypot(out.x, out.y) || 1;
    const dirs = DIRS.map((d) => ({ d, away: (d.x * out.x + d.y * out.y) / ol })).sort((p, q) => q.away - p.away);
    const others = [...obstacles, ...added];
    const clearOf = (f: Feature, layerOk: (l: string) => boolean, gap: (it: DrcItem) => number) => others.every((it) => {
      if (it.kind === "hole" || it.kind === "edge") return true;
      if (it.net === net || !layerOk(it.layer)) return true;
      return featureDistance(f, it.feature, gap(it)).d >= gap(it);
    });
    let best: { v: Pt; len: number; cost: number } | undefined;
    for (const { d, away } of dirs) {
      // Half the pad along d (its box: exact for rectangles at 0/90°, a little generous on the diagonals).
      const ext = Math.abs(d.x) * (b.x1 - b.x0) / 2 + Math.abs(d.y) * (b.y1 - b.y0) / 2;
      const start = ext + viaR + r.clearanceTo(null) * 0.5;
      for (let s = start; s <= start + 2_000_000; s += 100_000) {
        const v = { x: Math.round(at0.x + d.x * s), y: Math.round(at0.y + d.y * s) };
        const cost = s - 0.25 * away * 1_000_000; // outward first, within a quarter mm
        if (best && cost >= best.cost) break;
        if (!insidePlane(net, v)) continue;
        const vf: Feature = { segs: [[v, v]], r: viaR };
        const hf: Feature = { segs: [[v, v]], r: drillR };
        // Board edge and holes.
        if (others.some((it) => it.kind === "edge" && featureDistance(vf, it.feature, r.edge).d < r.edge)) continue;
        if (others.some((it) => it.kind === "hole" && featureDistance(hf, it.feature, r.holeToHole).d < r.holeToHole)) continue;
        if (others.some((it) => it.kind === "hole" && it.net !== net && featureDistance(vf, it.feature, r.holeClearance).d < r.holeClearance)) continue;
        // Its copper on every layer; the stub on the pad's layer.
        if (!clearOf(vf, (l) => conductors.includes(l), (it) => r.clearanceTo(it.net))) continue;
        const sf: Feature = { segs: [[at0, v]], r: half };
        if (!clearOf(sf, (l) => l === pad.layer, (it) => r.clearanceTo(it.net))) continue;
        best = { v, len: s, cost };
        break;
      }
    }
    if (!best) {
      res.failed.push({ pad: pad.label, net, why: `no room for a ${fmt(r.via.diameter)} mm via within 2 mm of the pad at ${fmt(r.clearanceTo(null))} mm clearance` });
      continue;
    }
    const v = best.v;
    const start = { x: Math.round(at0.x), y: Math.round(at0.y) };
    res.ops.push({ op: "add_shape", shape: { layer: pad.layer, net, purpose: "track", geom: { type: "path", points: [start, v], width: r.width, ends: "round" } } });
    const via: LayoutVia = { at: v, net, diameter: r.via.diameter, drill: r.via.drill, from, to, tented: ["top", "bottom"] }; // tented, as KiCad's default (D0408)
    res.ops.push({ op: "add_via", via });
    res.made.push({ pad: pad.label, net, layer: pad.layer, at: v, stub: Math.round(Math.hypot(v.x - start.x, v.y - start.y)) });
    const vid = `fanout via ${res.made.length}`;
    for (const l of conductors) added.push({ id: `${vid}@${l}`, kind: "via", layer: l, net, feature: { segs: [[v, v]], r: viaR }, node: vid, label: `fan-out via (${net})` });
    added.push({ id: `${vid} hole`, kind: "hole", layer: "*", net, feature: { segs: [[v, v]], r: drillR }, node: vid, label: `fan-out via hole (${net})`, plated: true });
    added.push({ id: `${vid} stub`, kind: "track", layer: pad.layer, net, feature: { segs: [[start, v]], r: half }, node: `${vid} stub`, label: `fan-out stub (${net})` });
  }
  const byNet = [...planes].map(([n, ls]) => `${n} on ${ls.join(", ")}`).join("; ");
  res.text = [
    `Planes: ${byNet}. ${res.made.length} pad${res.made.length === 1 ? "" : "s"} joined to ${res.made.length === 1 ? "its plane" : "their planes"} by a stub and via${res.already ? `, ${res.already} reach ${res.already === 1 ? "it" : "them"} already` : ""}.`,
    ...(res.failed.length ? [`Not joined: ${res.failed.map((f) => `${f.pad} (${f.why})`).join("; ")}.`] : []),
  ].join(" ");
  return res;
}

/**
 * The refill a route proposal carries (D0323): after `ops`, every plane and every zone that was filled is filled
 * again round the new copper; the result is `set_zone` commands (one per zone whose fill changed) to append to
 * the proposal (teardrops are not among them: applyPlaceOps makes and fills those, D0551), so keeping it leaves the board filled, and undo takes the old fills back. `failed`: in words, the
 * zones that couldn't be filled and keep their old fill, which the new copper may then touch. `want`: which zones, when the caller knows that the others can't have changed.
 */
export function refillOps(db: Layout, ops: PlaceOp[], rules: RuleSet, apply: (db: Layout, ops: PlaceOp[]) => Layout, want: (z: LayoutZone, after: Layout) => boolean = (z, after) => !!z.net && (z.fills.length > 0 || isPlane(after, z))): { ops: PlaceOp[]; failed: string[]; /** The zones that were to be filled, and those that were, by id. */ asked: string[]; filled: string[] } {
  const after = apply(db, ops);
  const top = topCell(after);
  const zones = (top.zones ?? []).map((z, i) => ({ z, i })).filter(({ z }) => !z.keepout && !z.teardrop && want(z, after)).map(({ i }) => i);
  if (!zones.length) return { ops: [], failed: [], asked: [], filled: [] };
  const r = fillZones(after, rules, { zones }), filled = topCell(r.db).zones ?? [];
  const out: PlaceOp[] = [];
  for (const i of zones) {
    const z = filled[i]!;
    if (JSON.stringify(z.fills) === JSON.stringify(top.zones![i]!.fills)) continue;
    out.push({ op: "command", command: { op: "set_zone", cell: top.name, index: i, zone: z } });
  }
  const bad = new Set(r.failed.map((f) => f.index)), ids = (list: number[]) => list.flatMap((i) => top.zones![i]!.id ?? []);
  return { ops: out, failed: r.failed.map(pourFailedText), asked: ids(zones), filled: ids(zones.filter((i) => !bad.has(i))) };
}
