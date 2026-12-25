/**
 * Resistance at direct current between a net's pins (D0535), from the copper's own shapes.
 *
 * On each layer the net's tracks, pads, vias and pours are joined into one outline and cut into triangles that follow
 * it (mesh.ts). A pad on the outside of the board is one voltage, as solder covers it. Rings, a pin's pads on inner layers
 * and the copper on a hole's wall (holes.ts) are copper like the rest. Two pins are joined when the shapes are.
 *
 * It is solved twice on the same triangles, once always too low and once always too high:
 * - voltages at the corners, straight in between (Dirichlet's principle: any other voltages than the true ones lose
 *   more, so conductance comes out too high);
 * - currents that leave each triangle only into the next one (Thomson's principle: any other currents than the true ones
 *   lose more, so resistance comes out too high). Marini 1985 (SIAM J. Numer. Anal. 22, 493): those currents are the
 *   slopes of voltages set at the edges' middles, so they cost no more to work out than the first.
 * The true value lies between the two, whatever the triangles look like. Where they are far apart the triangles are
 * where the two disagree, so those are cut finer, until they agree. Where they can't be made to, there is no number.
 * Portable (D0019).
 */
import type { DrcItem } from "../drc.ts";
import { type Box, boxesTouch, featureBox, featureDistance, pointInPolys, type Polys, polysBox } from "../poly.ts";
import { barOhms, type NetCopper, netCopper, touching } from "./copper.ts";
import { type Hole, inShapes, netHoles, type Wall, wallBetween, wallLoss } from "./holes.ts";
import { joined, outline, UNJOINED } from "./joined.ts";
import { Mesh } from "./mesh.ts";
import { LATE, Net, UNSETTLED } from "./network.ts";
import { type BoardStack, COPPER_SIGMA } from "./stack.ts";

export interface PinResistance {
  /** The net's pins in order, and between each two the resistance in ohms; null where no copper joins them. */
  pins: string[];
  ohms: (number | null)[][];
  /** How far each can be from the exact value for these shapes, per cent (half the distance between the two answers). */
  within: number;
  /** Ohms from top to bottom of the longest hole wall under a pin that goes through the board: the solder and the lead in it, which aren't counted, take off up to that. */
  through?: number;
}
export interface ResistanceOptions {
  /** Finer until every value is known to within this, per cent. */
  goal?: number;
  /** Further apart than this, and there is no number. */
  worst?: number;
  /** The most triangles. */
  most?: number;
  /** The most time, ms; then the best answer so far if it is close enough, else none. */
  time?: number;
}

/** Up to so many rims get their currents worked out with the rest. */
const MANY = 24;
/** Corners of a round hole: more where the first don't get close enough. */
const CORNERS = [16, 32, 64];

/** How far a round outline's straight pieces may lie from it, nm. */
const ROUND = 2_000;

/** The pins' pads: one entry for each that isn't one with another of the same number ("U1.2, pad 1 of 2"). A pin through the board is its pad nearest the top. */
function padRows(pads: readonly DrcItem[], root: (i: number) => number, order: ReadonlyMap<string, number>): [string, number][] {
  const best = new Map<string, number>();
  pads.forEach((p, i) => {
    const b = best.get(p.node);
    if (b === undefined || order.get(p.layer)! < order.get(pads[b]!.layer)!) best.set(p.node, i);
  });
  const by = new Map<string, number[]>();
  for (const i of best.values()) {
    const p = pads[i]!;
    if (!p.owner || !p.pad?.number) continue;
    const l = by.get(`${p.owner}.${p.pad.number}`) ?? by.set(`${p.owner}.${p.pad.number}`, []).get(`${p.owner}.${p.pad.number}`)!;
    if (!l.some((n) => root(n) === root(i))) l.push(i);
  }
  return [...by].flatMap(([pin, l]) => l.map((n, i): [string, number] => [l.length > 1 ? `${pin}, pad ${i + 1} of ${l.length}` : pin, n]));
}

/** The net's resistance, or why there is none to give. */
export function netResistance(items: readonly DrcItem[], stack: BoardStack, net: string, opts: ResistanceOptions = {}): PinResistance | { why: string } {
  const time = opts.time ?? 180_000, until = Date.now() + time, worst = opts.worst ?? 5;
  let best: PinResistance | undefined, unsettled = false, whole = false;
  for (let i = 0; i < CORNERS.length; i++) {
    const r = solve(items, stack, net, opts, CORNERS[i]!, whole, until, (b) => { if (!best || b.within < best.within) best = b; });
    if (r === "lumped") {
      // A track over many vias: few triangles, but one voltage a hole says too little.
      whole = true;
      i--;
      continue;
    }
    if (r === "late") return best && best.within <= worst ? best : { why: `it takes too long to work out: over ${Math.round(time / 1000)} seconds` };
    if (r === "unsettled") unsettled = true;
    else if (r !== "coarse") return r;
  }
  if (!best && unsettled) return { why: UNSETTLED.message };
  return best && best.within <= worst ? best : { why: `it couldn't be worked out closely enough: up to ${Math.ceil(best?.within ?? 100)} % either way` };
}

/** Once with so many corners a hole; "coarse" when more of them could bring it closer, "unsettled" when rounding ate the answer, "late" when the time is over, "lumped" when many holes with one voltage each weren't close enough (`whole`: without that). */
function solve(items: readonly DrcItem[], stack: BoardStack, net: string, opts: ResistanceOptions, corners: number, whole: boolean, until: number, found: (r: PinResistance) => void): PinResistance | { why: string } | "coarse" | "late" | "unsettled" | "lumped" {
  // Finer curves too: other corners, other triangles.
  const curve = (ROUND * CORNERS[0]!) / corners;
  const goal = opts.goal ?? 1, most = opts.most ?? 80_000;
  const c = netCopper(items, stack, net), order = new Map(stack.copper.map((l, i) => [l.id, i]));
  const holes = netHoles(items, c.items, stack, corners);
  if ("why" in holes) return holes;
  const holeOf = new Map(holes.flatMap((h) => [...h.nodes].map((n) => [n, h] as const)));

  // Pads the solder covers: one voltage each, on their layer. A pin's pad on an inner layer isn't, nor is a pad whose hole
  // lies in another pad of its part: that is a via drawn in a footprint.
  const drawn = c.items.filter((i) => i.kind === "pad"), outer = new Set([stack.copper[0]?.id, stack.copper.at(-1)?.id]);
  let polysOf: Map<DrcItem, Polys>;
  try {
    polysOf = new Map(drawn.map((i) => [i, outline(i.feature, i.feature.r > 0 ? Math.min(curve, i.feature.r / 200) : curve)]));
  } catch (e) {
    if (e === UNJOINED) return { why: UNJOINED.message };
    throw e;
  }
  const asVia = new Set(drawn.filter((i) => {
    const h = holeOf.get(i.node);
    return h && drawn.some((o) => o.owner === i.owner && o.layer === i.layer && !holeOf.has(o.node) && inShapes(h, [polysOf.get(o)!]) === "in");
  }).map((i) => i.node));
  const pads = drawn.filter((i) => !asVia.has(i.node) && (!holeOf.has(i.node) || outer.has(i.layer))).map((item) => ({ item, polys: polysOf.get(item)! }));
  const up = pads.map((_, i) => i);
  const root = (i: number): number => {
    while (up[i] !== i) i = up[i] = up[up[i]!]!;
    return i;
  };
  pads.forEach((p, i) => pads.forEach((q, j) => {
    if (j > i && p.item.layer === q.item.layer && boxesTouch(featureBox(p.item.feature), featureBox(q.item.feature)) && featureDistance(p.item.feature, q.item.feature, 0).d <= 0) up[root(i)] = root(j);
  }));

  const pins = padRows(pads.map((p) => p.item), root, order);
  if (pins.length < 2) return { why: "it has fewer than two separate pads on the layout" };
  // Its place among the centre lines' points, for `touching`.
  const line = pins.map(([, k]) => c.spots.find((x) => x.layer === pads[k]!.item.layer && x.feature === pads[k]!.item.feature)!.node);

  // What the triangles of each layer meet: pads (`pad`), holes (`rim`: which of `rims`).
  const rims: { hole: Hole; at: number; pad?: number; open: boolean }[] = [], first = new Map<Hole, number>();
  const sheets: { mesh: Mesh; g: number; contacts: { pad?: number; rim?: number }[] }[] = [];
  for (const h of holes) first.set(h, rims.length), h.layers.forEach((_, at) => rims.push({ hole: h, at, open: false }));
  try {
    for (const l of stack.copper) {
      const mine = c.items.filter((i) => i.layer === l.id && i.kind !== "pad" && i.kind !== "via"), rings = c.items.filter((i) => i.layer === l.id && (i.kind === "pad" || i.kind === "via"));
      const by = new Map<number, Polys[]>();
      pads.forEach((p, k) => { if (p.item.layer === l.id) (by.get(root(k)) ?? by.set(root(k), []).get(root(k))!).push(p.polys); });
      const keep = new Set<DrcItem>(rings.filter((i) => !holeOf.has(i.node))), found: number[] = [];
      for (const h of holes) {
        const at = h.layers.indexOf(l.id);
        if (at < 0) continue;
        const rim = rims[first.get(h)! + at]!, own = rings.filter((i) => h.nodes.has(i.node));
        for (const i of own) if (!keep.has(i)) {
          const near = (o: DrcItem) => !h.nodes.has(o.node) && boxesTouch(featureBox(o.feature), featureBox(i.feature)) && featureDistance(o.feature, i.feature, 0).d <= 0;
          if (mine.some(near) || rings.some(near) || pads.some((p) => p.item === i)) keep.add(i);
        }
        // A ring nothing meets: the wall passes the layer; how much the ring helps lies between the two answers. Where that was too far apart it is cut up too.
        if (corners > CORNERS[0]!) own.forEach((i) => keep.add(i));
        if (!own.some((i) => keep.has(i))) continue;
        // The solder of a pin's pad covers its hole as well.
        const mineToo = pads.findIndex((p) => p.item.layer === l.id && h.nodes.has(p.item.node));
        if (mineToo >= 0) { rim.pad = root(mineToo); by.get(rim.pad)!.push(h.polys); continue; }
        for (const [k, polys] of by) {
          const where = inShapes(h, polys);
          if (where === "part" || (rim.pad !== undefined && where === "in")) return { why: "a hole lies partly on a pad, so its resistance can't be told" };
          if (where === "in") rim.pad = k;
        }
        if (rim.pad === undefined) (rim.open = true), found.push(first.get(h)! + at);
      }
      if (!mine.length && !keep.size) continue;
      const contacts = [...[...by.keys()].map((pad) => ({ pad })), ...found.map((rim) => ({ rim }))], shapes = [...[...by.values()].map((l) => joined(l)), ...found.map((k) => rims[k]!.hole.polys)];
      const copper = joined([...mine.map((i) => outline(i.feature, curve)), ...[...keep].map((i) => polysOf.get(i) ?? outline(i.feature, curve)), ...shapes]);
      const mesh = new Mesh([copper, ...shapes]);
      const boxes: Box[] = shapes.map(polysBox);
      mesh.classify((x, y) => {
        const p = { x, y };
        const k = shapes.findIndex((s, i) => boxesTouch(boxes[i]!, { x0: x, y0: y, x1: x, y1: y }) && pointInPolys(s, p));
        return k >= 0 ? k + 2 : pointInPolys(copper, p) ? 1 : 0;
      });
      // The wall shares these edges, so they stay as they are.
      mesh.hold((k) => (contacts[k - 2] as { rim?: number } | undefined)?.rim !== undefined);
      // Conductance of a square of this layer's copper.
      sheets.push({ mesh, g: COPPER_SIGMA * (l.top - l.bottom) * 1e-9, contacts });
    }
  } catch (e) {
    return { why: (e as Error).message };
  }

  // The walls: from each rim to the next, and how two points lie to each other there.
  const mid = (id: string) => (stack.copper[order.get(id)!]!.top + stack.copper[order.get(id)!]!.bottom) / 2, sizes = new Map<string, Wall>();
  const walls = holes.flatMap((h) => h.wall.flatMap((there, i) => {
    if (!there) return [];
    const height = mid(h.layers[i]!) - mid(h.layers[i + 1]!), key = `${height}|${h.widths.map(Math.round).join()}`;
    const wall = sizes.get(key) ?? sizes.set(key, wallBetween(h.widths, height)).get(key)!;
    return [{ from: first.get(h)! + i, to: first.get(h)! + i + 1, wall }];
  }));
  /** A contact's points: the pads' first, then each hole's corners (the low answer) or edges (the high one); a rim no copper meets is one voltage in the low answer. */
  // Many holes, each with its rims' currents free, would take far too long: they get one voltage a rim, and what their
  // walls lose beyond that is added to the high answer for the currents that then go in. Those currents are possible
  // ones, so that answer is still never too low.
  const lumped = !whole && rims.filter((r) => r.open).length > MANY;
  const count = pads.length, places = (high: boolean) => {
    let next = count;
    const at = rims.map((r) => {
      if (r.pad !== undefined) return () => r.pad!;
      const from = next, one = lumped || (!high && !r.open);
      next += one ? 1 : r.hole.widths.length;
      return (i: number) => (one ? from : from + i);
    });
    return { at, size: next };
  };
  const lowAt = places(false), highAt = places(true);
  const at = pins.map(([, k]) => root(k));
  const through = Math.max(0, ...walls.filter((w) => pins.some(([, k]) => rims[w.from]!.hole.nodes.has(pads[k]!.item.node))).map((w) => walls.filter((o) => rims[o.from]!.hole === rims[w.from]!.hole).reduce((r, o) => r + 1 / o.wall.bar, 0)));
  for (let round = 0, before = Infinity, still = 0; ; round++) {
    if (Date.now() > until) return "late";
    const size = sheets.reduce((s, x) => s + x.mesh.count, 0);
    // Only the triangles that hang together with a pin carry current.
    const start: number[] = [];
    let n = 0;
    for (const s of sheets) start.push(n), (n += s.mesh.count);
    const piece = Int32Array.from({ length: n + count + rims.length }, (_, i) => i);
    const top = (i: number): number => {
      while (piece[i] !== i) i = piece[i] = piece[piece[i]!]!;
      return i;
    };
    const spot = (k: number) => n + k, group = (k: { pad?: number; rim?: number }) => (k.pad ?? rims[k.rim!]!.pad ?? count + k.rim!);
    sheets.forEach(({ mesh, contacts }, s) => {
      for (let t = 0; t < mesh.count; t++) if (mesh.kind[t] === 1) for (let i = 0; i < 3; i++) {
        const u = mesh.near[3 * t + i]!, k = mesh.kind[u]!;
        if (k === 1) piece[top(start[s]! + t)] = top(start[s]! + u);
        else if (k > 1) piece[top(start[s]! + t)] = top(spot(group(contacts[k - 2]!)));
      }
    });
    for (const w of walls) piece[top(spot(group({ rim: w.from })))] = top(spot(group({ rim: w.to })));
    const own = at.map((k) => top(spot(k))), live = new Set(own);

    // The two sets of unknowns: contacts first, then corners (one for each side where copper only touches itself), or edges.
    const low = new Net(lowAt.size), high = new Net(highAt.size);
    let apart = true, ringed = true;
    const cornerAt = (k: { pad?: number; rim?: number }, mesh: Mesh, v: number): number | undefined => {
      if (k.pad !== undefined) return k.pad;
      const i = rims[k.rim!]!.hole.corner.get(`${mesh.px(v)},${mesh.py(v)}`);
      return i === undefined ? undefined : lowAt.at[k.rim!]!(i);
    };
    const edgeAt = (k: { pad?: number; rim?: number }, mesh: Mesh, v: number, w: number): number | undefined => {
      if (k.pad !== undefined) return k.pad;
      const i = edgeOf(k.rim!, mesh, v, w);
      return i === undefined ? undefined : highAt.at[k.rim!]!(i);
    };
    const edgeOf = (rim: number, mesh: Mesh, v: number, w: number): number | undefined => {
      const { corner } = rims[rim]!.hole, i = corner.get(`${mesh.px(v)},${mesh.py(v)}`), j = corner.get(`${mesh.px(w)},${mesh.py(w)}`), n = corner.size;
      if (i === undefined || j === undefined || ((i + 1) % n !== j && (j + 1) % n !== i)) return undefined;
      return (i + 1) % n === j ? i : j;
    };
    const entries: { q: number; i: number; rim: number; edge: number }[] = [];
    const elements: { s: number; t: number; v: number[]; e: number[] }[] = [];
    sheets.forEach(({ mesh, g, contacts }, s) => {
      const m = mesh.count, corner = Int32Array.from({ length: 3 * m }, (_, i) => i);
      const same = (i: number): number => {
        while (corner[i] !== i) i = corner[i] = corner[corner[i]!]!;
        return i;
      };
      const held = new Map<number, number>();
      const used = (t: number) => mesh.kind[t] === 1 && live.has(top(start[s]! + t));
      for (let t = 0; t < m; t++) if (used(t)) for (let i = 0; i < 3; i++) {
        const u = mesh.near[3 * t + i]!;
        if (mesh.kind[u] !== 1 || u < t) continue;
        for (const j of [(i + 1) % 3, (i + 2) % 3]) {
          const w = [0, 1, 2].find((q) => mesh.tri[3 * u + q] === mesh.tri[3 * t + j])!;
          corner[same(3 * t + j)] = same(3 * u + w);
        }
      }
      for (let t = 0; t < m; t++) if (used(t)) for (let i = 0; i < 3; i++) {
        const k = mesh.kind[mesh.near[3 * t + i]!]!;
        if (k > 1) for (const j of [(i + 1) % 3, (i + 2) % 3]) {
          const r = same(3 * t + j), now = held.get(r), next = cornerAt(contacts[k - 2]!, mesh, mesh.tri[3 * t + j]!);
          if (next === undefined) { ringed = false; continue; }
          // One corner at two contacts would make them one voltage, which they aren't.
          if (now !== undefined && now !== next) apart = false;
          held.set(r, next);
        }
      }
      const vid = new Map<number, number>(), eid = new Map<number, number>();
      for (let t = 0; t < m; t++) if (used(t)) {
        const v: number[] = [], e: number[] = [];
        for (let i = 0; i < 3; i++) {
          const r = same(3 * t + i);
          v.push(held.get(r) ?? vid.get(r) ?? (vid.set(r, low.size), low.size++));
          const u = mesh.near[3 * t + i]!, k = mesh.kind[u]!;
          const key = k === 1 && u < t ? 3 * u + [0, 1, 2].find((q) => mesh.near[3 * u + q] === t)! : 3 * t + i;
          e.push(k > 1 ? edgeAt(contacts[k - 2]!, mesh, mesh.tri[3 * t + ((i + 1) % 3)]!, mesh.tri[3 * t + ((i + 2) % 3)]!) ?? ((ringed = false), 0) : eid.get(key) ?? (eid.set(key, high.size), high.size++));
        }
        if (lumped) for (let i = 0; i < 3; i++) {
          const rim = contacts[mesh.kind[mesh.near[3 * t + i]!]! - 2]?.rim, edge = rim === undefined ? undefined : edgeOf(rim, mesh, mesh.tri[3 * t + ((i + 1) % 3)]!, mesh.tri[3 * t + ((i + 2) % 3)]!);
          if (rim !== undefined && edge !== undefined) entries.push({ q: elements.length, i, rim, edge });
        }
        elements.push({ s, t, v, e });
        const w = weights(mesh, t);
        for (let i = 0; i < 3; i++) {
          const p = (i + 1) % 3, q = (i + 2) % 3;
          low.join(v[p]!, v[q]!, g * w[i]!);
          high.join(e[p]!, e[q]!, 4 * g * w[i]!);
        }
      }
    });
    if (!ringed) return { why: "a hole has hardly any ring of copper, so its resistance can't be told" };
    if (!apart) return { why: "two of its pads or holes only just touch, so its resistance can't be told" };
    for (const { from, to, wall } of walls) if (live.has(top(spot(group({ rim: from }))))) {
      const n = rims[from]!.hole.widths.length;
      for (const [net, at, joins] of [[low, lowAt.at, wall.low], [high, highAt.at, wall.high]] as const) for (const [i, j, g] of joins) net.join(i < n ? at[from]!(i) : at[to]!(i - n), j < n ? at[from]!(j) : at[to]!(j - n), g);
    }
    /** What the walls lose beyond one voltage a rim, for one ampere into each point and out of the first: pairs of points. */
    const wallsMore = (points: number[], hi: Float64Array[]): Float64Array[] => {
      const more = points.map(() => new Float64Array(points.length)), lost = new Map<string, Float64Array[]>();
      const chains: { rims: number[]; steps: Wall[] }[] = [];
      for (const w of walls) {
        const c = chains.at(-1);
        if (c && c.rims.at(-1) === w.from) c.rims.push(w.to), c.steps.push(w.wall);
        else chains.push({ rims: [w.from, w.to], steps: [w.wall] });
      }
      const where = new Map(chains.flatMap((c, k) => c.rims.map((r, i) => [r, [k, i]] as const)));
      const sizes = chains.map((c) => c.rims.map((r) => (rims[r]!.pad !== undefined ? 1 : rims[r]!.hole.widths.length)));
      const from = sizes.map((s) => s.map((_, i) => s.slice(0, i).reduce((a, b) => a + b, 0)));
      // The currents into each chain of walls, a row for each point's ampere.
      const flows = chains.map((_, k) => points.map(() => new Float64Array(sizes[k]!.reduce((a, b) => a + b, 0))));
      points.forEach((p, d) => {
        if (p === points[0]) return;
        if (Date.now() > until) throw LATE;
        const v = high.everywhere(points.map((q, m): [number, number] => [q, hi[d]![m]!]), new Map([[p, 1], [points[0]!, -1]]));
        for (const { q, i, rim, edge } of entries) {
          const { s, t, e } = elements[q]!, w = weights(sheets[s]!.mesh, t), g = 4 * sheets[s]!.g, a = (i + 1) % 3, b = (i + 2) % 3, [k, l] = where.get(rim) ?? [-1, 0];
          if (k >= 0) flows[k]![d]![from[k]![l]! + edge]! += g * (w[b]! * (v[e[a]!]! - v[e[i]!]!) + w[a]! * (v[e[b]!]! - v[e[i]!]!));
        }
        chains.forEach((c, k) => c.rims.forEach((r, l) => {
          if (rims[r]!.pad === undefined) return;
          const u = v[highAt.at[r]!(0)]!, step = (o: number, w: Wall | undefined) => (w ? w.bar * (u - v[highAt.at[c.rims[o]!]!(0)]!) : 0);
          flows[k]![d]![from[k]![l]!] = step(l - 1, c.steps[l - 1]) + step(l + 1, c.steps[l]);
        }));
      });
      chains.forEach((c, k) => {
        const key = `${c.steps.map((w) => [...new Set(walls.map((x) => x.wall))].indexOf(w)).join()}|${sizes[k]!.join()}`;
        const m = lost.get(key) ?? lost.set(key, wallLoss(c.steps, sizes[k]!)).get(key)!;
        const half = flows[k]!.map((x) => m.map((row) => row.reduce((s, g, j) => s + g * x[j]!, 0)));
        for (let i = 0; i < points.length; i++) for (let j = 0; j < points.length; j++) more[i]![j]! += flows[k]![j]!.reduce((s, x, l) => s + x * half[i]![l]!, 0);
      });
      return more;
    };
    // One ampere into each pin and out of the first of its piece.
    const groups = new Map<number, number[]>();
    own.forEach((p, k) => (groups.get(p) ?? groups.set(p, []).get(p)!).push(k));
    const gap = new Float64Array(elements.length), ohms: (number | null)[][] = pins.map(() => pins.map(() => null));
    let within = 0;
    try {
      low.done(at, until);
      high.done(at, until);
      for (const g of groups.values()) {
        const points = g.map((k) => at[k]!), lo = low.between(points), hi = high.between(points);
        g.forEach((p, i) => g.forEach((q, j) => {
          const r = (z: Float64Array[]) => z[i]![i]! + z[j]![j]! - z[i]![j]! - z[j]![i]!;
          const a = points[i] === points[j] ? 0 : r(lo), b = points[i] === points[j] ? 0 : r(hi);
          if (b < a * (1 - 1e-6)) throw new Error("its two answers contradict each other");
          ohms[p]![q] = Math.max(0, (a + b) / 2);
          if (b > 0) within = Math.max(within, (100 * (b - a)) / (b + a));
        }));
        // Where the two disagree, for the pairs of pins known least well (six at most, each pin once).
        const n = g.length, loose: { i: number; j: number; by: number }[] = [];
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (points[i] !== points[j]) {
          const r = (z: Float64Array[]) => z[i]![i]! + z[j]![j]! - z[i]![j]! - z[j]![i]!, a = r(lo), b = r(hi);
          if (100 * (b - a) > 0.8 * goal * (b + a)) loose.push({ i, j, by: (b - a) / (b + a) });
        }
        loose.sort((p, q) => q.by - p.by);
        const drives: typeof loose = [], taken = new Set<number>();
        for (const d of loose) if (drives.length < 6 && !(taken.has(d.i) && taken.has(d.j))) drives.push(d), taken.add(d.i).add(d.j);
        for (const { i, j } of drives) {
          const into = new Map([[points[i]!, 1], [points[j]!, -1]]);
          const volts = (z: Float64Array[]) => points.map((p, k): [number, number] => [p, z[k]![i]! - z[k]![j]!]);
          const a = low.everywhere(volts(lo), into), b = high.everywhere(volts(hi), into);
          const all = [...into].reduce((s, [k, i]) => s + i * b[k]!, 0) || 1;
          elements.forEach(({ s, t, v, e }, q) => {
            // The two answers' slopes in this triangle, and what their difference loses.
            const { mesh, g: sq } = sheets[s]!, w = weights(mesh, t);
            const x = (i: number) => a[v[i]!]! + 2 * b[e[i]!]!; // corners' voltages are minus twice the edges' in slope
            let r = 0;
            for (let i = 0; i < 3; i++) r += sq * w[i]! * (x((i + 1) % 3) - x((i + 2) % 3)) ** 2;
            gap[q]! += r / all;
          });
        }
      }
    } catch (e) {
      if (e === LATE) return "late";
      if (e === UNSETTLED) return "unsettled";
      return { why: (e as Error).message };
    }
    const total = gap.reduce((s, v) => s + v, 0);
    // Hardly closer, twice running: what is left lies at the holes' edges, which stay as they are.
    still = within > 0.95 * before ? still + 1 : 0;
    before = within;
    const stuck = holes.length > 0 && still >= 2 && within < 10;
    const last = within <= goal || stuck || size >= 0.97 * most || round >= 60 || !(total > 0);
    if (last && lumped) try {
      within = 0;
      for (const g of groups.values()) {
        const points = g.map((k) => at[k]!), lo = low.between(points), hi = high.between(points), more = wallsMore(points, hi);
        g.forEach((p, i) => g.forEach((q, j) => {
          if (points[i] === points[j]) return;
          const r = (z: Float64Array[]) => z[i]![i]! + z[j]![j]! - z[i]![j]! - z[j]![i]!, a = r(lo), b = r(hi) + Math.max(0, r(more));
          ohms[p]![q] = (a + b) / 2;
          within = Math.max(within, (100 * (b - a)) / (b + a));
        }));
      }
    } catch (e) {
      if (e === LATE) return "late";
      if (e === UNSETTLED) return "unsettled";
      return { why: (e as Error).message };
    }
    if (last || within <= goal || stuck || size >= 0.97 * most || round >= 60 || !(total > 0)) {
      // Copper the triangles find apart, though the shapes touch: too thin a touch to say how well it conducts.
      for (let i = 0; i < pins.length; i++) for (let j = i + 1; j < pins.length; j++) if (ohms[i]![j] === null && touching(c, line[i]!, line[j]!)) {
        return { why: `the copper between ${pins[i]![0]} and ${pins[j]![0]} only just touches somewhere, so its resistance can't be told` };
      }
      const r = { pins: pins.map(([p]) => p), ohms, within, ...(through ? { through } : {}) };
      found(r);
      // Not for a net that has used up its triangles: it would only take the whole time.
      if (lumped && within > (opts.worst ?? 5) && size < 0.5 * most) return "lumped";
      return within > goal && stuck && !lumped ? "coarse" : within <= (opts.worst ?? 5) ? r : { why: `it couldn't be worked out closely enough: up to ${Math.ceil(within)} % either way` };
    }
    if (!lumped && !ohms.flat().includes(null)) found({ pins: pins.map(([p]) => p), ohms, within, ...(through ? { through } : {}) });
    // Cut finer where most of the difference is: the worst triangles that make up most of it, and a good part of them each time, or a large pour takes many rounds.
    const order = Array.from(gap.keys()).sort((p, q) => gap[q]! - gap[p]!);
    let got = 0, cut = 0;
    const left = most - size;
    const marked: typeof elements = [];
    for (const q of order) {
      if (gap[q]! <= 0 || (got >= 0.7 * total && marked.length > 0.12 * size) || marked.length * 2 >= left) break;
      got += gap[q]!;
      marked.push(elements[q]!);
    }
    const was = marked.map(({ s, t }) => sheets[s]!.mesh.tri.slice(3 * t, 3 * t + 3).join());
    marked.forEach(({ s, t }, i) => {
      // A triangle an earlier cut has already changed waits for the next round.
      if (sheets[s]!.mesh.tri.slice(3 * t, 3 * t + 3).join() === was[i] && sheets[s]!.mesh.refine(t)) cut++;
    });
    if (!cut && holes.length && !lumped) return "coarse";
    if (!cut) return lumped ? "lumped" : { why: "it couldn't be worked out closely enough" };
  }
}

/** The same between the pins from the centre lines alone (`bars` and `links`): only to check them against the shapes. */
export function barResistance(c: NetCopper): { pins: string[]; ohms: (number | null)[][] } {
  const up = c.nodes.map((_, i) => i);
  const root = (i: number): number => {
    while (up[i] !== i) i = up[i] = up[up[i]!]!;
    return i;
  };
  for (const [a, b] of c.links) up[root(a)] = root(b);
  const net = new Net(c.nodes.length), bars = c.bars.map((b) => ({ a: root(b.a), b: root(b.b), g: 1 / barOhms(b) }));
  for (const b of bars) net.join(b.a, b.b, b.g);
  const point = c.nodes.map((_, i) => root(i)); // before the bars join the pieces
  for (const b of bars) up[root(b.a)] = root(b.b);
  const pins = [...new Map(c.pins.map((p) => [p.pin, p.node] as const).reverse())].reverse();
  net.done(pins.map(([, n]) => point[n]!));
  return { pins: pins.map(([p]) => p), ohms: pins.map(([, a], i) => pins.map(([, b], j) => {
    if (root(a) !== root(b)) return null;
    const p = point[a]!, q = point[b]!;
    if (i === j || p === q) return 0;
    const own = [q, ...pins.map(([, n]) => n).filter((n) => root(n) === root(a)).map((n) => point[n]!)];
    const at = own.lastIndexOf(p);
    return net.between(own)[at]![at]!;
  })) };
}

/** For each corner, the conductance between the other two of a square's worth of copper: half the cotangent of its angle. */
function weights(m: Mesh, t: number): [number, number, number] {
  const a = m.tri[3 * t]!, b = m.tri[3 * t + 1]!, c = m.tri[3 * t + 2]!;
  const ux = m.x[b]! - m.x[a]!, uy = m.y[b]! - m.y[a]!, vx = m.x[c]! - m.x[a]!, vy = m.y[c]! - m.y[a]!;
  const two = ux * vy - uy * vx, uu = ux * ux + uy * uy, vv = vx * vx + vy * vy, uv = ux * vx + uy * vy;
  return [uv / two / 2, (uu - uv) / two / 2, (vv - uv) / two / 2];
}
