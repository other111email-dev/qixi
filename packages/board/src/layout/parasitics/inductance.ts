/**
 * Inductance of a net between its pins, its current coming back in the plane beside its tracks (D0535), for fasterhenry.
 *
 * A track alone has no inductance a circuit sees: the loop with the way back does. So a net gets one only where its
 * tracks run beside a pour, taken as a perfect, unbroken plane: the return current is then the track's mirror image, and
 * the loop's inductance is the track's own less what the image adds (checked against Hammerstad & Jensen in
 * published-cases.ts). Tracks on different layers are taken as not acting on each other, and what a via itself adds
 * isn't counted. Where that isn't so the answer is a reason in words, not a number. Portable (D0019).
 */
import type { DrcItem } from "../drc.ts";
import { featurePolys, type Polys, unionAll, watchJoins } from "../poly.ts";
import { insideParts, type NetCopper } from "./copper.ts";
import { barResistance, type PinResistance } from "./resistance.ts";
import type { BarProblem, BarResult, P3 } from "./solver-io.ts";
import { type BoardStack, COPPER_SIGMA } from "./stack.ts";

/** The frequency it is worked out at: the return current stays under the track from about 1 MHz on a board. */
export const INDUCTANCE_HZ = 1e8;
/** How much of a net's track must have a plane beside it. */
const COVERED = 0.85;
/** The most filaments in one run (fasterhenry's time grows with the square and more). */
const MOST_FILAMENTS = 2_400;

export interface InductanceSetup {
  problem: BarProblem;
  /** The net's pins on the problem: the first is where the current goes in, one port for each other. */
  pins: string[];
  /** Which plane each layer's tracks return in, and its distance in nm. */
  planes: { layer: string; plane: string; gap: number; nets: string[]; /** How much of the track, and of a strip beside it two heights wide, has the plane beside it (1: all). */ covered: number }[];
}

/** Pours of a layer, joined. `unjoined`: that didn't come out whole, so where they are isn't known for sure. */
export interface PlaneArea {
  polys: Polys;
  nets: string[];
  unjoined?: true;
}

/** The pours of each copper layer, joined (what a return current can run in), without a net's own. */
export function planeAreas(items: readonly DrcItem[], not: string): Map<string, PlaneArea> {
  const by = new Map<string, { list: DrcItem[]; nets: Set<string> }>();
  for (const i of items) if (i.kind === "zone" && i.net && i.net !== not) {
    const e = by.get(i.layer) ?? by.set(i.layer, { list: [], nets: new Set() }).get(i.layer)!;
    e.list.push(i);
    e.nets.add(i.net);
  }
  return new Map([...by].map(([k, v]) => {
    const { value, trouble } = watchJoins(() => unionAll(v.list.map((i) => featurePolys(i.feature, 5_000))));
    return [k, { polys: value, nets: [...v.nets].sort(), ...(trouble ? { unjoined: true as const } : {}) }];
  }));
}

/** How far the centre lines' resistance may lie from the shapes' before they are taken not to describe the copper. */
const ALIKE = 0.25;

/** What to run for the net's inductance, or why there is none to give. `shapes`: its resistance from the shapes (resistance.ts). */
export function inductanceSetup(c: NetCopper, stack: BoardStack, planes: Map<string, PlaneArea>, shapes: PinResistance | { why: string }): InductanceSetup | { why: string } {
  if (c.pins.length < 2) return { why: "it has fewer than two pins on the layout" };
  if (c.areas) return { why: "it is a pour, not tracks" };
  const tracks = c.bars.filter((b) => b.kind === "track");
  if (!tracks.length) return { why: "it has no tracks" };
  // The centre lines stand for the copper only where they have its resistance: not where tracks lie side by side, or are
  // about as wide as they are long.
  if ("why" in shapes) return { why: `its tracks couldn't be checked against the copper's shape: ${shapes.why}` };
  const lines = barResistance(c);
  for (let i = 0; i < shapes.pins.length; i++) for (let j = i + 1; j < shapes.pins.length; j++) {
    const a = shapes.ohms[i]![j]!, b = lines.ohms[i]![j]!;
    if (a === null !== (b === null) || (a !== null && Math.abs(a - b) > ALIKE * Math.max(a, b) && Math.max(a, b) > 1e-4)) return { why: `its copper between ${shapes.pins[i]} and ${shapes.pins[j]} isn't well described by lines (wide, short or overlapping tracks), which this is worked out from` };
  }
  const at = new Map(stack.copper.map((l, i) => [l.id, i]));
  const used: InductanceSetup["planes"] = [];
  const height = new Map<string, number>(); // the track's middle over its plane, nm
  for (const layer of new Set(tracks.map((b) => b.layer))) {
    const mine = tracks.filter((b) => b.layer === layer), total = mine.reduce((s, b) => s + b.length, 0);
    const me = stack.copper[at.get(layer)!]!;
    const beside: InductanceSetup["planes"] = [];
    let best = 0;
    for (const dir of [1, -1]) for (let k = at.get(layer)! + dir; stack.copper[k]; k += dir) {
      const other = stack.copper[k]!, area = planes.get(other.id);
      if (!area) continue;
      if (area.unjoined) return { why: `the pours on ${other.id}, beside its track on ${layer}, couldn't be joined into one outline` };
      const covered = mine.reduce((s, b) => s + b.length * insideParts(c.nodes[b.a]!, c.nodes[b.b]!, area.polys).reduce((t, [u, v]) => t + v - u, 0), 0) / total;
      best = Math.max(best, covered);
      if (covered >= COVERED) {
        const gap = dir > 0 ? me.bottom - other.top : other.bottom - me.top;
        // The current coming back spreads to both sides: a slot or an edge there matters too.
        const strip = [-1, 1].map((side) => mine.reduce((s, b) => {
          const p = c.nodes[b.a]!, q = c.nodes[b.b]!, off = side * (b.width / 2 + 2 * gap), nx = (-(q.y - p.y) / b.length) * off, ny = ((q.x - p.x) / b.length) * off;
          return s + b.length * insideParts({ x: p.x + nx, y: p.y + ny }, { x: q.x + nx, y: q.y + ny }, area.polys).reduce((t, [u, v]) => t + v - u, 0);
        }, 0) / total);
        beside.push({ layer, plane: other.id, gap, nets: area.nets, covered: Math.min(covered, ...strip) });
        break;
      }
    }
    if (!beside.length) return { why: best > 0 ? `only ${Math.floor(best * 100)} % of its track on ${layer} runs beside a pour, so there is no way back to work it out with` : `no pour runs beside its track on ${layer}, so there is no way back to work it out with` };
    beside.sort((p, q) => p.gap - q.gap);
    if (beside[1] && beside[1].gap < 3 * beside[0]!.gap) return { why: `its track on ${layer} lies between two planes, ${beside[0]!.plane} and ${beside[1].plane}; that isn't worked out yet` };
    used.push(beside[0]!);
    height.set(layer, beside[0]!.gap + (me.top - me.bottom) / 2);
  }

  // Each layer at its height over its own plane at 0, and its image below; a via joins what lies over one another.
  const same = c.nodes.map((_, i) => i);
  const root = (i: number): number => {
    while (same[i] !== i) i = same[i] = same[same[i]!]!;
    return i;
  };
  const z = (layer: string) => height.get(layer) ?? [...height.values()][0]!;
  const bars: { a: number; b: number; w: number; h: number; layer: string; link?: true }[] = tracks.map((b) => ({ a: b.a, b: b.b, w: b.width, h: b.thickness, layer: b.layer }));
  const width = Math.min(...tracks.map((b) => b.width));
  const thick = tracks[0]!.thickness;
  for (const [a, b] of [...c.links, ...c.bars.filter((x) => x.kind === "via").map((x): [number, number] => [x.a, x.b])]) {
    const p = c.nodes[a]!, q = c.nodes[b]!;
    if (Math.hypot(p.x - q.x, p.y - q.y, z(p.layer) - z(q.layer)) < 2_000) same[root(a)] = root(b);
    else bars.push({ a, b, w: width, h: thick, layer: height.has(p.layer) ? p.layer : q.layer, link: true });
  }
  const id = new Map<number, number>(), nodes: P3[] = [];
  const node = (i: number) => {
    const r = root(i);
    let n = id.get(r);
    if (n === undefined) {
      const p = c.nodes[r]!;
      id.set(r, (n = nodes.length));
      nodes.push([p.x * 1e-9, p.y * 1e-9, z(p.layer) * 1e-9]);
    }
    return n;
  };
  const kept = new Set<string>(); // two links between the same points would be two bars in one place
  const real = bars.flatMap((b) => {
    const p = node(b.a), q = node(b.b);
    const key = `${Math.min(p, q)},${Math.max(p, q)}`;
    if (p === q || (b.link && kept.has(key))) return [];
    kept.add(key);
    return [{ ...b, a: p, b: q }];
  });
  const count = nodes.length;
  const pins = [...new Map(c.pins.map((p) => [p.pin, p.node] as const).reverse())].reverse().filter(([, n]) => id.has(root(n)));
  // Only pins joined to the first by copper.
  const piece = nodes.map((_, i) => i);
  const top = (i: number): number => {
    while (piece[i] !== i) i = piece[i] = piece[piece[i]!]!;
    return i;
  };
  for (const b of real) piece[top(b.a)] = top(b.b);
  const start = pins[0] && id.get(root(pins[0][1]))!;
  const joined = pins.filter(([, n]) => start !== undefined && top(id.get(root(n))!) === top(start));
  const ports = joined.slice(1).map(([, n]) => id.get(root(n))!).map((n) => ({ plus: n, minus: start! }));
  if (!ports.length || ports.some((p) => p.plus === p.minus)) return { why: "its pins aren't joined by tracks yet" };
  let nw = 6, nh = 3;
  while (real.length * 2 * nw * nh > MOST_FILAMENTS && nw * nh > 1) nw > 2 ? (nw -= 2) : nh > 1 ? (nh -= 1) : (nw -= 1);
  if (real.length * 2 > MOST_FILAMENTS) return { why: `it has ${real.length} pieces of track, more than Zhinü works out at once` };
  for (const [x, y, h] of nodes.slice()) nodes.push([x, y, -h]);
  const bar = (b: (typeof real)[number], off: number) => ({
    a: b.a + off, b: b.b + off, w: b.w * 1e-9, h: b.h * 1e-9, group: b.layer.replace(/[^A-Za-z0-9]/g, "_"),
    ...(b.link ? { sigma: COPPER_SIGMA * 1e4 } : { nw, nh, ratio: 2 }),
  });
  const segments = [...real.map((b) => bar(b, 0)), ...real.map((b) => bar(b, count))];
  const groups = [...new Set(segments.map((s) => s.group))];
  return {
    problem: { nodes, segments, sigma: COPPER_SIGMA, ports: [...ports, ...ports.map((p) => ({ plus: p.plus + count, minus: p.minus + count }))], ...(groups.length > 1 ? { couples: [] } : {}) },
    pins: joined.map(([p]) => p),
    planes: used,
  };
}

/** Pin to pin, henries, from fasterhenry's answer: the net's ports less the image's. */
export function inductanceBetween(r: BarResult, pins: readonly string[]): number[][] {
  const n = pins.length - 1, l = r.l;
  if (!l || l.length !== 2 * n) throw new Error("fasterhenry's answer doesn't match the net");
  const m = (i: number, j: number) => (i && j ? l[i - 1]![j - 1]! - l[i - 1]![j - 1 + n]! : 0);
  return pins.map((_, i) => pins.map((_, j) => (i === j ? 0 : m(i, i) + m(j, j) - m(i, j) - m(j, i))));
}
