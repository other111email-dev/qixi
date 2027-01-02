/**
 * Can a person read this board? (D0596.) The names printed on the silkscreen, checked by plain code: does each
 * reference designator stand closest to its own part, is anything covering it, and does every fitted part have one.
 * And, as hints only, parts of one kind that are almost in line, or almost evenly spaced.
 * Made for agents: `review_layout` lists the findings, and each has a free place that solves it, so the fix is one
 * `move_text` (or `place_texts` with `only_unclear` for all of them).
 *
 * What the design check already says isn't said again: a name over a pad (`silk_over_copper`) or over another text or
 * line (`silk_overlap`). The free places offered here keep clear of those too.
 *
 * Distances are between outlines: from the text's box (`textCorners`, FITTED metrics) to the part's outline, which is
 * the convex hull of its pads and its body on the fabrication layer, and its lines on the silkscreen. Never from a centre.
 */
import { layoutStrokeText } from "../stroke-font.ts";
import { expandBlocks } from "./blocks.ts";
import { collectDrcItems, type DrcItem } from "./drc.ts";
import type { Instance, Layout, LayoutShape, NmPoint } from "./model.ts";
import { topCell } from "./model.ts";
import { Near } from "./near.ts";
import { textCorners } from "./placement.ts";
import { bbox, type Box, boxesTouch, type Feature, featureBox, featureDistance, type Polys, pointInPolys, type Pt, type Ring } from "./poly.ts";
import { boardOutline } from "./pour.ts";

type TextGeom = Extract<LayoutShape["geom"], { type: "text" }>;
/** Limits, nm: FITTED, from counts and drawings of KiCad's demo boards and ours (D0596). */
export const READ_LIMITS = {
  /** A name reads as another part's: it is nearer to that part than to its own, and than that part's own name, by more than this. */
  closer: 100_000,
  /** The same when only one of the two holds: then the difference must be plain to see. */
  plain: 1_000_000,
  /** A part this many times larger, with a name of its own, isn't taken for a small one beside it (a capacitor's name by an IC): only `plain` counts there. */
  larger: 8,
  /** Nothing farther from a part than this is taken for its name. */
  reach: 2_000_000,
  /** Gap a free place keeps from texts, lines, pads, holes and the board's edge. */
  gap: 200_000,
  /** How far from its part a free place may be. */
  farthest: 2_000_000,
  /** Neighbours of one kind within this of each other's line, or a row's spacings within this of each other, were meant to be the same. */
  almost: 300_000,
  /** Nearer to the same than this is the same (rounding between inch and mm). */
  same: 5_000,
  /** Parts of one kind this close (edge to edge) are neighbours. */
  neighbours: 3_000_000,
};

export type ReadProblem = "wrong_part" | "far_name" | "under_part" | "on_hole" | "off_board" | "directions" | "no_name" | "off_line" | "uneven_row";

export interface NameSpot {
  x: number;
  y: number;
  rotation: number;
}

export interface ReadFinding {
  /** Stable for the same board: problem + the part or text it is about. */
  id: string;
  problem: ReadProblem;
  /** `hint`: nicer if changed; the board can be read as it is. */
  severity: "warn" | "hint";
  /** The parts it is about; the one whose name it is first. */
  parts: string[];
  side: "top" | "bottom";
  /** Where it is, nm. */
  at: NmPoint;
  /** In one sentence, with the distances. */
  text: string;
  /** The name is a text drawn on the board with this id, not the part's own: an agent moves or deletes it by it (D0597). */
  drawnId?: string;
  /** What solves it: this part's reference to this place (nm; the text's own anchor). */
  fix?: { part: string; index: number; to: NameSpot };
}

export interface ReadReport {
  findings: ReadFinding[];
  /** Names looked at. */
  names: number;
  /** Set when vias have no solder mask on either side (stitching vias aside): perhaps meant, so the person is asked (D0597). */
  bareVias?: { bare: number; of: number };
}

type Side = ReadFinding["side"];
interface Part {
  name: string;
  inst: Instance;
  side: Side;
  /** Pads, body and printed lines: what a person sees of it. */
  shape: Feature[];
  lines: Feature[];
  near?: Near<{ box: Box; feature: Feature }>;
  box: Box;
  /** The convex hull of pads and body. */
  ring: Ring;
  area: number;
  /** What covers the board once it is soldered: pads and fabrication body. */
  body?: Ring;
}
interface Name {
  /** Whose reference it is. */
  part: Part;
  /** In `pcb.labels`; none: a text drawn on the board that says the part's name. */
  index?: number;
  /** That text's id, for `edit_drawn` (D0597). */
  drawnId?: string;
  geom: TextGeom;
  side: Side;
  feature: Feature;
  box: Box;
}
interface Printed {
  side: Side;
  feature: Feature;
  box: Box;
  /** "R1 0": the instance and the text's index. */
  key?: string;
}

const mm = (nm: number) => `${+(nm / 1e6).toFixed(1)} mm`;

/** Andrew's monotone chain. */
function hull(points: Pt[]): Ring {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Pt[]) => {
    const out: Pt[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2]!, out[out.length - 1]!, p) <= 0) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(pts), ...half([...pts].reverse())];
}
const boxPts = (b: Box): Pt[] => [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }];
/** Every point of a feature's outline (round ones as the box round each point). */
const outlinePts = (f: Feature): Pt[] => [...(f.rings ?? []).flat(), ...(f.segs ?? []).flat()].flatMap((p) => (f.r > 0 ? boxPts({ x0: p.x - f.r, y0: p.y - f.r, x1: p.x + f.r, y1: p.y + f.r }) : [p]));
const area = (r: Ring) => Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;
const withBox = <T extends { feature: Feature }>(x: T): T & { box: Box } => ({ ...x, box: featureBox(x.feature) });
const ringFeature = (ring: Ring): Feature => ({ rings: [ring], r: 0 });
const centre = (b: Box): Pt => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
const boxGap = (a: Box, b: Box) => Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1));
/** From a text's outline to what is seen of a part; `limit` when nothing is nearer. */
const gapTo = (a: Feature, p: Part, limit: number): number => {
  const box = featureBox(a);
  let d = limit;
  if (boxGap(box, p.box) >= limit) return limit;
  // A part with a picture printed in it has thousands of lines: only those near by, where that is enough.
  for (const f of p.shape.length > 40 && limit < FAR ? (p.near ??= new Near(p.shape.map((feature) => ({ feature, box: featureBox(feature) })))).touching(box, limit) : p.shape) {
    const g = "feature" in f ? f.feature : f;
    if (boxGap(box, featureBox(g)) < d) d = Math.min(d, Math.max(0, featureDistance(a, g, d).d));
  }
  return d;
};
/** Any distance that matters is below this. */
const FAR = 1e9;
/** The text without its stroke and side bearings, as the design check takes it (drc.ts, silk texts): a box that only just touches isn't on it. */
const core = (g: TextGeom): Feature => ringFeature(textCorners({ ...g, thickness: -Math.round(g.size * 0.15) }));
/** The lines a text is printed with. */
const strokes = (g: TextGeom): Feature => {
  const { strokes: lines, pen } = layoutStrokeText({ text: g.text, at: { x: g.at.x / 1e6, y: g.at.y / 1e6 }, size: g.size / 1e6, rotation: g.rotation ?? 0, mirrored: g.mirrored, keepUpright: !g.unlocked, ...(g.width ? { width: g.width / 1e6 } : {}), ...(g.thickness ? { thickness: g.thickness / 1e6 } : {}), ...(g.justify ? { justify: g.justify } : {}) });
  const nm = (p: { x: number; y: number }) => ({ x: Math.round(p.x * 1e6), y: Math.round(p.y * 1e6) });
  return { segs: lines.flatMap((l) => l.slice(1).map((p, i) => [nm(l[i]!), nm(p)] as [Pt, Pt])), r: (pen * 1e6) / 2 };
};
/** KiCad draws a footprint's text upright (stroke-font.ts `textDrawRotation`): within (-90, 90]. */
const drawn = (g: TextGeom) => {
  let a = Math.round(g.rotation ?? 0) % 360;
  if (g.unlocked) return (a + 360) % 360;
  while (a > 90) a -= 180;
  while (a <= -90) a += 180;
  return a;
};

/** Outlines cut into their edges, so a board's artwork (thousands of edges in one shape) is asked only for those beside a place. */
class Blocked {
  private edges: Near<{ box: Box; feature: Feature }>;
  private areas: Near<{ box: Box; rings: Polys }>;
  constructor(features: Feature[]) {
    const edges: { feature: Feature }[] = [], areas: { box: Box; rings: Polys }[] = [];
    for (const f of features) {
      for (const seg of f.segs ?? []) edges.push({ feature: { segs: [seg], r: f.r } });
      for (const ring of f.rings ?? []) ring.forEach((a, k) => edges.push({ feature: { segs: [[a, ring[(k + 1) % ring.length]!]], r: f.r } }));
      if (f.rings?.length) areas.push({ box: bbox(f.rings.flat()), rings: f.rings });
    }
    this.edges = new Near(edges.map(withBox), 1_000_000);
    this.areas = new Near(areas);
  }
  /** Nothing within `gap` of a text's outline. */
  clear(text: Feature, gap: number): boolean {
    for (const e of this.edges.touching(featureBox(text), gap)) if (featureDistance(text, e.feature, gap).d < gap) return false;
    const p = text.rings![0]![0]!;
    for (const a of this.areas.at(p, 0)) if (pointInPolys(a.rings, p)) return false;
    return true;
  }
}

/** The board's outline, and its edge as one feature (made once: it keeps its own index). */
interface Edge {
  rings: Polys;
  edge: Feature;
}
const edgeOf = (rings: Polys | undefined): Edge | undefined => rings && { rings, edge: { segs: rings.flatMap((o) => o.map((p, i) => [p, o[(i + 1) % o.length]!] as [Pt, Pt])), r: 0 } };

/** What the check looks at, once per layout. */
function look(db0: Layout) {
  const db = expandBlocks(db0);
  const layer = new Map(db.technology.layers.map((l) => [l.id, l]));
  const sideOf = (id: string): Side | undefined => (id.startsWith("B.") || layer.get(id)?.side === "bottom" ? "bottom" : id.startsWith("F.") || layer.get(id)?.side === "top" ? "top" : undefined);
  const silkSide = (id: string) => (layer.get(id)?.role === "silk" ? sideOf(id) : undefined);
  // Several footprints may share a name (every "REF**" and "G***"): each is asked for under a name of its own.
  const unique = (name: string, k: number) => `${name}\u0000${k}`;
  const items = collectDrcItems({ ...db, cells: db.cells.map((c) => (c.name === db.top ? { ...c, instances: c.instances.map((i, k) => ({ ...i, name: unique(i.name, k) })) } : c)) });
  const own = new Map<string, DrcItem[]>();
  for (const i of items) if (i.owner) (own.get(i.owner) ?? own.set(i.owner, []).get(i.owner)!).push(i);
  const parts: Part[] = [], names: Name[] = [], texts: Printed[] = [];
  const top = topCell(db);
  const nameOf = (part: Part, geom: TextGeom, side: Side, feature: Feature, index?: number): Name => ({ part, geom, side, feature, box: featureBox(feature), ...(index !== undefined ? { index } : {}) });
  const many = new Map<string, number>();
  for (const i of top.instances) many.set(i.name, (many.get(i.name) ?? 0) + 1);
  for (const [k, inst] of top.instances.entries()) {
    if (!inst.pcb) continue;
    const { side } = inst.pcb, mine = own.get(unique(inst.name, k)) ?? [];
    const pads = mine.filter((i) => i.kind === "pad" || i.kind === "hole"), fab = mine.filter((i) => /\.Fab$/.test(i.layer));
    const lines = mine.filter((i) => silkSide(i.layer) === side).map((i) => i.feature);
    // No pads and no holes: a drawing (a logo, a frame). A name that several share (stitching pads): names none of them. Nobody looks for either.
    const ring = pads.length && many.get(inst.name) === 1 ? hull([...pads, ...fab].flatMap((i) => outlinePts(i.feature))) : [];
    let part: Part | undefined;
    if (ring.length > 2) {
      const body = fab.length ? hull([...pads, ...fab].flatMap((i) => outlinePts(i.feature))) : [];
      parts.push((part = { name: inst.name, inst, side, shape: [...pads, ...fab].map((i) => i.feature).concat(lines), lines, ring, area: area(ring), box: bbox([...ring, ...lines.flatMap(outlinePts)]), ...(body.length > 2 ? { body } : {}) }));
    }
    const short = inst.name.slice(inst.name.lastIndexOf("/") + 1);
    inst.pcb.labels.forEach((s, index) => {
      const on = silkSide(s.layer);
      if (!on || s.geom.type !== "text" || !s.geom.text.trim()) return;
      const feature = ringFeature(textCorners(s.geom));
      texts.push(withBox({ side: on, feature, key: `${inst.name} ${index}` }));
      if (part && on === side && (s.geom.template === "${REFERENCE}" || s.geom.text === inst.name || s.geom.text === short)) names.push(nameOf(part, s.geom, on, feature, index));
    });
  }
  // A part whose outline holds another one whole (a shield, a frame, a panel's graphics) is its lines and pads, not all that lies between them.
  const near = new Near(parts);
  for (const p of parts) if (![...near.touching(p.box)].some((q) => q !== p && q.side === p.side && q.ring.every((v) => pointInPolys([p.ring], v)))) p.shape = [ringFeature(p.ring), ...p.lines];
    else delete p.body;
  const byName = new Map(parts.map((p) => [p.name, p]));
  for (const s of top.shapes) {
    const on = silkSide(s.layer);
    if (!on || s.geom.type !== "text" || !s.geom.text.trim()) continue;
    const feature = ringFeature(textCorners(s.geom));
    texts.push(withBox({ side: on, feature }));
    // A text drawn on the board counts where it says a part's name; "GND" by a connector's pin is the pin's.
    const part = byName.get(s.geom.text.trim());
    if (part?.side === on) names.push({ ...nameOf(part, s.geom, on, feature), ...(s.id ? { drawnId: s.id } : {}) });
  }
  return {
    db, db0, parts, names, texts, sideOf, silkSide,
    holes: items.filter((i) => i.kind === "hole").map(withBox),
    silkLines: items.filter((i) => i.kind === "silk").map(withBox),
    /** What a name can't be printed on: pads, and vias whose copper is bare. */
    copper: items.filter((i) => (i.kind === "pad" || (i.kind === "via" && i.maskOpen)) && sideOf(i.layer)).map(withBox),
    outline: edgeOf(boardOutline(items)),
  };
}
type Look = ReturnType<typeof look>;

/** The names on a board's silkscreen: what makes it hard to read, each with a free place that solves it (D0596). */
export function reviewReading(db: Layout): ReadReport {
  return review(look(db));
}
/** For drawings and tests: what was looked at too. */
export function reviewReadingLook(db: Layout): ReadReport & { look: Look } {
  const l = look(db);
  return { ...review(l), look: l };
}

function review(l: Look): ReadReport {
  const near = { top: new Near(l.parts.filter((p) => p.side === "top")), bottom: new Near(l.parts.filter((p) => p.side === "bottom")) };
  const copper = { top: new Near(l.copper.filter((i) => l.sideOf(i.layer) === "top")), bottom: new Near(l.copper.filter((i) => l.sideOf(i.layer) === "bottom")) }, holes = new Near(l.holes);
  // What a free place keeps clear of, made when the first is looked for.
  const blocked = new Map<Side, Blocked>();
  const blockedOn = (side: Side) => blocked.get(side) ?? blocked.set(side, new Blocked([...l.copper.filter((i) => l.sideOf(i.layer) === side), ...l.silkLines.filter((i) => l.silkSide(i.layer) === side), ...l.holes].map((i) => i.feature))).get(side)!;
  const findings: ReadFinding[] = [];
  const { closer, plain, larger, reach, gap, farthest } = READ_LIMITS;

  // How far each part's own name is from it; kept up to date as places are given out.
  const own = new Map<string, number>();
  const measure = (names: Name[]) => {
    for (const n of names) own.set(n.part.name, Infinity);
    for (const n of names) own.set(n.part.name, Math.min(own.get(n.part.name)!, gapTo(n.feature, n.part, FAR)));
  };
  measure(l.names);

  /** Whose name this outline would be taken for, other than `part`'s: the nearest such part. */
  const readsAs = (f: Feature, part: Part, mine: number): { p: Part; d: number; theirs: number } | undefined => {
    let worst: { p: Part; d: number; theirs: number } | undefined;
    for (const p of near[part.side].touching(featureBox(f), reach)) {
      if (p === part) continue;
      const d = gapTo(f, p, reach), theirs = own.get(p.name) ?? Infinity;
      if (d >= reach) continue;
      const a = mine - d, b = theirs - d;
      if (((a > closer && b > closer && p.area < larger * part.area) || a > plain) && (!worst || d < worst.d)) worst = { p, d, theirs };
    }
    return worst;
  };

  /** A free place for a part's name, near it, that nobody would read as another part's. */
  const spotFor = (n: Name): { spot: NameSpot; geom: TextGeom } | undefined => {
    if (n.index === undefined) return undefined;
    const key = `${n.part.name} ${n.index}`, b = n.part.box, c = centre(b), side = n.side;
    const texts = l.texts.filter((t) => t.side === side && t.key !== key && boxesTouch(t.box, b, farthest + 20_000_000));
    // Every place round the part, the best first: close by and above it; turned, or slid aside, costs a little.
    const places: { cost: number; at: Pt; g0: TextGeom }[] = [];
    for (const rotation of [0, 90]) {
      const g0: TextGeom = { ...n.geom, rotation, at: { x: 0, y: 0 } }, t0 = bbox(textCorners(g0)), tc = centre(t0);
      const w = (t0.x1 - t0.x0) / 2, h = (t0.y1 - t0.y0) / 2, pw = (b.x1 - b.x0) / 2, ph = (b.y1 - b.y0) / 2;
      for (let out = gap; out <= farthest; out += 200_000) {
        for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) {
          const slide = dx ? ph + h : pw + w, step = Math.max(300_000, slide / 12);
          for (let k = -Math.floor(slide / step); k * step <= slide; k++) {
            const x = dx ? c.x + dx * (pw + out + w) : c.x + k * step, y = dy ? c.y + dy * (ph + out + h) : c.y + k * step;
            places.push({ cost: out + Math.abs(k * step) * 0.5 + (rotation ? 600_000 : 0) + (dy === -1 ? 0 : dy === 1 ? 100_000 : 200_000), at: { x: Math.round(x - tc.x), y: Math.round(y - tc.y) }, g0 });
          }
        }
      }
    }
    places.sort((p, q) => p.cost - q.cost);
    let best: { cost: number; spot: NameSpot; geom: TextGeom } | undefined;
    for (const { cost, at, g0 } of places) {
      if (best && cost >= best.cost) break;
      const geom: TextGeom = { ...g0, at }, f = ringFeature(textCorners(geom)), fb = featureBox(f);
      if (texts.some((t) => boxesTouch(t.box, fb, gap))) continue;
      const mine = gapTo(f, n.part, FAR);
      let extra = 0, ok = true;
      const least = Math.max(gap, mine + closer);
      for (const p of near[side].touching(fb, least)) {
        // Nearer to its own part than to any other.
        if (p !== n.part && gapTo(f, p, least) < least) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      // Better not nearer to another part than that part's own name is.
      for (const p of near[side].touching(fb, reach)) {
        const theirs = Math.min(reach, own.get(p.name) ?? 0);
        if (p !== n.part && gapTo(f, p, theirs) < theirs) extra = 800_000;
      }
      if (best && cost + extra >= best.cost) continue;
      if (!blockedOn(side).clear(f, gap)) continue;
      if (l.outline && !insideBoard(l.outline, fb, gap)) continue;
      best = { cost: cost + extra, spot: { ...at, rotation: g0.rotation ?? 0 }, geom };
    }
    return best;
  };
  const given = new Map<string, NonNullable<ReadFinding["fix"]>>();
  const fixFor = (n: Name | undefined): ReadFinding["fix"] => {
    // A part inside a placed cell layout is moved in its own cell.
    if (!n || n.index === undefined || topCell(l.db0).instances.every((i) => i.name !== n.part.name)) return undefined;
    const have = given.get(n.part.name);
    if (have) return have;
    const s = spotFor(n);
    if (!s) return undefined;
    // The next place is looked for with this one taken, so all of them fit together.
    n.geom = s.geom;
    n.feature = ringFeature(textCorners(s.geom));
    const t = l.texts.find((x) => x.key === `${n.part.name} ${n.index}`);
    if (t) Object.assign(t, withBox({ feature: n.feature }));
    measure([n]);
    const fix = { part: n.part.name, index: n.index, to: s.spot };
    given.set(n.part.name, fix);
    return fix;
  };

  const about = new Map<ReadFinding, Name>();
  const add = (problem: ReadProblem, severity: ReadFinding["severity"], n: Name, parts: string[], text: string) => {
    const f: ReadFinding = { id: `${problem}:${n.part.name}`, problem, severity, parts, side: n.side, at: round(centre(n.box)), text, ...(n.drawnId ? { drawnId: n.drawnId } : {}) };
    findings.push(f);
    about.set(f, n);
  };
  const firstName = new Map<Part, Name>();
  for (const n of l.names) if (!firstName.has(n.part)) firstName.set(n.part, n);

  for (const n of l.names) {
    const name = n.part.name;
    const cb = featureBox(core(n.geom));
    const offPart = l.outline && !boxPts(n.part.box).some((p) => pointInPolys(l.outline!.rings, p));
    if (l.outline && !offPart && !insideBoard(l.outline, cb, 0)) {
      add("off_board", "warn", n, [name], `${name}'s name runs off the board`);
      continue;
    }
    const middle = centre(n.box);
    const cover = [...near[n.side].touching(cb)].find((p) => p.body && !p.inst.pcb!.dnp && pointInPolys([p.body], middle));
    if (cover) {
      add("under_part", cover === n.part ? "hint" : "warn", n, cover === n.part ? [name] : [name, cover.name], `${name}'s name is under ${cover === n.part ? "its own body" : cover.name}: nobody can read it once ${cover.name} is soldered`);
      continue;
    }
    // A hole with bare copper round it is the design check's (silk over a mask opening); a tented via's and a plain hole are not.
    const bare = (h: DrcItem) => [...copper[n.side].touching(cb)].some((i) => i.node === h.node);
    const near0 = [...holes.touching(n.box)].filter((h) => !bare(h));
    if (near0.length) {
      const ink = strokes(n.geom), hole = near0.find((h) => featureDistance(ink, h.feature, 1).d <= 0);
      if (hole) add("on_hole", "hint", n, [name], `${name}'s name is printed over a ${hole.label.replace(/\u0000\d+/, "")}`);
    }
    const mineNow = gapTo(n.feature, n.part, FAR);
    const r = readsAs(n.feature, n.part, mineNow);
    if (r) add("wrong_part", "warn", n, [name, r.p.name], `${name}'s name reads as ${r.p.name}'s: it is ${mm(r.d)} from ${r.p.name} and ${mm(mineNow)} from ${name}${Number.isFinite(r.theirs) ? `; ${r.p.name}'s own name is ${mm(r.theirs)} away` : `; ${r.p.name} has no name of its own`}`);
  }
  // A part whose own name is far off while another name stands right by it.
  for (const [p, n] of firstName) {
    const d0 = own.get(p.name)!;
    if (findings.some((f) => f.parts.includes(p.name) && f.problem !== "on_hole")) continue;
    let by: { n: Name; d: number } | undefined;
    for (const o of l.names) {
      if (o.part === p || o.side !== p.side || !boxesTouch(o.box, p.box, reach)) continue;
      const d = gapTo(o.feature, p, reach);
      if (d < reach && d + plain < d0 && (!by || d < by.d)) by = { n: o, d };
    }
    if (by) add("far_name", "warn", n, [p.name, by.n.part.name], `${p.name}'s name is ${mm(d0)} from it, and ${by.n.part.name}'s is ${mm(by.d)} from it`);
  }

  for (const side of ["top", "bottom"] as const) {
    const turns = new Map<number, Name[]>();
    for (const n of l.names) if (n.side === side) (turns.get(drawn(n.geom)) ?? turns.set(drawn(n.geom), []).get(drawn(n.geom))!).push(n);
    if (turns.size > 2) {
      const by = [...turns].sort((a, b) => b[1].length - a[1].length);
      const odd = by.filter(([a]) => a !== 0 && a !== 90).flatMap(([, ns]) => ns);
      const list = odd.length ? odd : by.slice(2).flatMap(([, ns]) => ns);
      findings.push({ id: `directions:${side}`, problem: "directions", severity: "hint", parts: list.map((n) => n.part.name), side, at: round(centre(list[0]!.box)), text: `Names on the ${side} run in ${by.length} directions (${by.map(([a, ns]) => `${a}\u00b0: ${ns.length}`).join(", ")}); two are enough, 0\u00b0 and 90\u00b0. Turn ${some(list.map((n) => n.part.name))}` });
    }
    const bare = l.parts.filter((p) => p.side === side && !firstName.has(p) && fitted(p));
    if (bare.length) findings.push({ id: `no_name:${side}`, problem: "no_name", severity: "hint", parts: bare.map((p) => p.name), side, at: round(centre(bare[0]!.box)), text: `${bare.length} fitted part${bare.length > 1 ? "s" : ""} on the ${side} ha${bare.length > 1 ? "ve" : "s"} no name on the silkscreen: ${some(bare.map((p) => p.name))}` });
  }

  // Places last, when every finding has been measured as the board is.
  for (const f of [...findings].sort((a, b) => Number(b.severity === "warn") - Number(a.severity === "warn"))) {
    const fix = fixFor(about.get(f));
    if (fix) f.fix = fix;
  }
  findings.push(...rows(l));
  // What keeps the board from being read first.
  findings.sort((a, b) => Number(b.severity === "warn") - Number(a.severity === "warn"));
  const vias = (topCell(l.db0).vias ?? []).filter((v) => !v.stitch), bare = vias.filter((v) => !v.tented.length).length;
  return { findings, names: l.names.length, ...(bare ? { bareVias: { bare, of: vias.length } } : {}) };
}

/** Neighbours of one kind, turned alike, on one side: almost in line, or a row almost evenly spaced. */
function rows(l: Look): ReadFinding[] {
  const out: ReadFinding[] = [], { almost, same, neighbours } = READ_LIMITS;
  const kinds = new Map<string, Part[]>();
  for (const p of l.parts) {
    const key = `${p.side} ${p.inst.cell} ${((Math.round(p.inst.rotation ?? 0) % 180) + 180) % 180}`;
    (kinds.get(key) ?? kinds.set(key, []).get(key)!).push(p);
  }
  for (const list of kinds.values()) {
    for (const along of ["x", "y"] as const) {
      const across = along === "x" ? "y" : "x", lo = `${along}0` as "x0" | "y0", hi = `${along}1` as "x1" | "y1";
      const box = (p: Part) => bbox(p.ring);
      const sorted = [...list].sort((a, b) => a.inst.at[along] - b.inst.at[along]);
      const next = new Map<Part, { p: Part; off: number }>();
      sorted.forEach((a, k) => {
        const ba = box(a);
        for (const b of sorted.slice(k + 1)) {
          const gap = box(b)[lo] - ba[hi], off = b.inst.at[across] - a.inst.at[across];
          if (gap > neighbours) break;
          if (gap < 0 || Math.abs(off) > almost) continue;
          next.set(a, { p: b, off });
          break;
        }
      });
      const where = (p: Part) => ({ side: p.side, at: { ...p.inst.at } });
      const words = along === "x" ? "centre-y" : "centre-x";
      for (const [a, { p: b, off }] of next) {
        if (Math.abs(off) > same) out.push({ id: `off_line:${a.name}-${b.name}`, problem: "off_line", severity: "hint", parts: [a.name, b.name], ...where(b), text: `${a.name} and ${b.name} (the same kind, side by side) are ${+(Math.abs(off) / 1e6).toFixed(3)} mm out of line: align them (to ${words})` });
      }
      const later = new Set([...next.values()].map((n) => n.p));
      for (const a of next.keys()) {
        if (later.has(a)) continue;
        const row = [a];
        for (let n = next.get(a); n && Math.abs(n.off) <= same; n = next.get(n.p)) row.push(n.p);
        if (row.length < 3) continue;
        const steps = row.slice(1).map((p, k) => p.inst.at[along] - row[k]!.inst.at[along]), spread = Math.max(...steps) - Math.min(...steps);
        if (spread > same && spread <= almost) out.push({ id: `uneven_row:${a.name}`, problem: "uneven_row", severity: "hint", parts: row.map((p) => p.name), ...where(a), text: `${row.map((p) => p.name).join(", ")} stand in a row ${steps.map((s) => +(s / 1e6).toFixed(2)).join(", ")} mm apart: distribute them along ${along}` });
      }
    }
  }
  return out;
}

const TITLES: Record<ReadProblem, string> = {
  wrong_part: "Read as another part's name", far_name: "Name far from its part", under_part: "Name under a part", on_hole: "Name over a hole", off_board: "Name off the board",
  directions: "Names in many directions", no_name: "No name", off_line: "Almost in line", uneven_row: "Almost evenly spaced",
};
const SHOWN = 12;

/** The findings in words, with the free places and the one call that uses them all. */
export function describeReading(r: ReadReport): string {
  const vias = r.bareVias && `${2 * r.bareVias.bare > r.bareVias.of ? "Most vias are bare" : "Some vias are bare"}: ${r.bareVias.bare} of ${r.bareVias.of} have no solder mask over them${2 * r.bareVias.bare > r.bareVias.of ? ", and a new one is made as they are (tented: \"both\" covers it)" : ""}. It may be meant, to probe or solder there: ask the person, and change none by yourself. On their yes, place_parts covers them (cover_vias).`;
  if (!r.findings.length) return [`Reading the board: ${r.names} names, every one by its own part.`, ...(vias ? [vias] : [])].join("\n");
  const warn = r.findings.filter((f) => f.severity === "warn").length, hints = r.findings.length - warn;
  const lines = [`Reading the board: ${r.names} names, ${[warn ? `${warn} that mislead${warn === 1 ? "s" : ""} or can't be read` : "", hints ? `${hints} hint${hints === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ")}.`];
  const place = (f: ReadFinding) => (f.fix ? `. Free place: move_text ${f.fix.part} to x ${f.fix.to.x / 1e6}, y ${f.fix.to.y / 1e6}, rotation ${f.fix.to.rotation}` : BY_HAND.has(f.problem) ? "" : f.drawnId ? `. It is a text drawn on the board (${f.drawnId}), not the part's own name: place_parts moves it (edit_drawn) or takes it off (delete_drawn)` : `. No free place within ${mm(READ_LIMITS.farthest)} of ${f.parts[0]}: make room (move a part, or a text beside it)`);
  for (const [problem, title] of Object.entries(TITLES)) {
    const list = r.findings.filter((f) => f.problem === problem);
    if (!list.length) continue;
    lines.push(`${title}:`, ...list.slice(0, SHOWN).map((f) => `- [${f.severity}] ${f.text}${place(f)}.`));
    if (list.length > SHOWN) lines.push(`- and ${list.length - SHOWN} more: ${list.slice(SHOWN).map((f) => f.parts[0]).join(", ")}`);
  }
  const fixed = [...new Set(r.findings.flatMap((f) => (f.fix ? [f.fix.part] : [])))];
  if (fixed.length) lines.push(`To use all the free places at once: place_parts with {"action": "place_texts", "parts": ${JSON.stringify(fixed)}, "only_unclear": true}.`);
  lines.push("Names over pads, or over other texts and lines, are run_drc's (silk_over_copper, silk_overlap).");
  if (vias) lines.push(vias);
  return lines.join("\n");
}
/** Findings with no place to offer: what to do is in their text. */
const BY_HAND = new Set<ReadProblem>(["directions", "no_name", "off_line", "uneven_row"]);

const round = (p: Pt): NmPoint => ({ x: Math.round(p.x), y: Math.round(p.y) });
const some = (names: string[]) => `${names.slice(0, 12).join(", ")}${names.length > 12 ? ` and ${names.length - 12} more` : ""}`;
/** A part somebody solders and looks up: numbered pads, in the parts list, not left off. */
const fitted = (p: Part) => !p.inst.pcb!.dnp && !p.inst.pcb!.excludeFromBom && !p.inst.pcb!.testPoint && p.inst.pcb!.nets.some((n) => n);
/** A box wholly on the board, `g` from its edge. */
const insideBoard = (o: Edge, b: Box, g: number) => {
  const r = boxPts({ x0: b.x0 - g, y0: b.y0 - g, x1: b.x1 + g, y1: b.y1 + g });
  return r.every((p) => pointInPolys(o.rings, p)) && featureDistance(ringFeature(r), o.edge, 1).d > 0;
};
