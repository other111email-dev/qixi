/**
 * The flattened harness drawing (batch 36 Y, Niulang 0235; later.md Y): a cable's routed tree (Qixi Q0025, route.ts)
 * laid flat at true lengths on a drawing sheet, the nail board a harness is built on. Portable (Zhinü D0019).
 *
 * Ben, 2026-12-11, on the cable plan's harness drawing: "later for 3"; later.md Y: "SolidWorks' 'Flatten Route' idea:
 * a cable's routed tree laid flat at true lengths as a nail-board drawing, with connector views and the wire list
 * from Zhinü's interconnect table (D0126), in Niulang's drawings."
 *
 * **Flattening** (`flattenRoute`): the tree is walked from its first end. Each branch is drawn at its centreline
 * length (route.ts `routeGeometry`: lines plus arcs), so a branch on the sheet is that long at the sheet's scale.
 *  - `straight` (default, the nail board's usual form): each branch a straight line. At a breakout the branches
 *    going on fan out round the way the branch coming in ran: one goes straight on; two at ±30°; more spread
 *    evenly over at most ±75° (FITTED: a readable fan, not a rule from any standard).
 *  - `kept`: each segment of the branch turned as it turns in the assembly, seen in the plane the route spreads most
 *    in (the two axes of its largest extents), each segment at its true length (an arc as two chords of half its
 *    length each). So the angles are the route's as seen in that plane, and every branch is still its true length.
 *    A segment seen end-on keeps the direction before it.
 * Nothing here is SolidWorks code; the idea is its "Flatten Route" (Manufacture: straight / Annotation: as routed),
 * the behaviour written down from what a nail board is, not from any source (FITTED).
 *
 * **The sheet** (`renderHarness`): the flat tree drawn to a standard scale (ISO 5455, the largest that fits), each
 * branch dimensioned with its length (an aligned dimension in `straight`, a length tag along it in `kept`), each end
 * a connector with its id, each breakout a dot with its id; the cut length (longest run + slack) in words; below,
 * the wire list (one row per conductor: its net, the contacts it joins, its own run) and each connector's face
 * (its contacts by number with their nets, from the cable cell's schematic). With the schematic not read (zhinu-link
 * off, or no cable cell), the wire list says so instead.
 */
import type { Vec3 } from "./format.ts";
import { type DimAnswer, dimArrow, type DrawingNode, fmtDim, type Prim, type RenderedDrawing, SCALES, scaleWords, sheetFrame, SHEETS, type SheetLine, BORDER, TITLE_H, textAngle, textWidth } from "./drawing.ts";
import type { Route, RouteGeometry, RouteSegment } from "./route.ts";

type Pt = [number, number];

/** One connector of the cable cell: its contacts and their nets (the Netlist window's Connector grouping, This cell). */
export interface HarnessConnector { id: string; contacts: { pin: string; net: string }[] }
/** One conductor: its net, the contacts it joins ("J1.1"), its own run in the route (mm). */
export interface HarnessWire { net: string; ends: string[]; length?: number }

/** What a harness drawing is drawn from: the route as route.get answers it, and the cable cell's wiring when read. */
export interface HarnessSource {
  route: Route;
  geometry: RouteGeometry;
  /** The assembly's title, for the sheet. */
  assemblyTitle: string;
  /** The cable cell's connectors and wires (read through Zhinü, zhinu-link on); absent with `wiresMissing` saying why. */
  wiring?: { connectors: HarnessConnector[]; wires: HarnessWire[]; source: string };
  wiresMissing?: string;
}

export interface FlatBranch { id: string; from: string; to: string; length: number; conductors: string[]; diameter: number; pts: Pt[] }
export interface FlatHarness {
  angles: "straight" | "kept";
  branches: FlatBranch[];
  /** Ends and breakouts on the flat (model mm), with the direction the cable leaves them in (for the connector symbol). */
  nodes: Record<string, { at: Pt; kind: "end" | "breakout"; dir: Pt }>;
  box: [Pt, Pt];
}

/** What a harness drawing answers (DrawingAnswer.harness). */
export interface HarnessAnswer {
  route: string;
  ref?: string;
  angles: "straight" | "kept";
  /** Each branch: its true length (route.get's) and the length drawn on the flat (model mm, the same within rounding). */
  branches: { id: string; from: string; to: string; length: number; drawn: number; conductors: number }[];
  cut: { longest: number; slack: number; length: number };
  connectors: HarnessConnector[];
  wires: HarnessWire[] | null;
  wiresMissing?: string;
}

const sub2 = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const len2 = (a: Pt) => Math.hypot(a[0], a[1]);
const unit2 = (a: Pt): Pt => {
  const l = len2(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l] : [1, 0];
};
const rot = (a: Pt, deg: number): Pt => {
  const r = (deg * Math.PI) / 180;
  return [a[0] * Math.cos(r) - a[1] * Math.sin(r), a[0] * Math.sin(r) + a[1] * Math.cos(r)];
};
export const polyLength = (pts: readonly Pt[]) => pts.slice(1).reduce((s, p, i) => s + len2(sub2(p, pts[i]!)), 0);

/** The fan at a breakout (degrees off the way in), for k branches going on: see the top of the file. */
export function fanAngles(k: number): number[] {
  if (k <= 1) return [0];
  if (k === 3) return [0, 45, -45];
  const a = Math.min(30 + 15 * (k - 2), 75);
  return Array.from({ length: k }, (_, i) => a - (2 * a * i) / (k - 1));
}

/** A segment's pieces as (3D direction, length): a line one, an arc two chords of half its length. */
function pieces(s: RouteSegment, reverse: boolean): { d: Vec3; l: number }[] {
  const dir = (a: Vec3, b: Vec3): Vec3 => [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const out = s.kind === "line" ? [{ d: dir(s.from, s.to), l: s.length }] : [{ d: dir(s.from, s.mid), l: s.length / 2 }, { d: dir(s.mid, s.to), l: s.length / 2 }];
  return reverse ? out.reverse().map((p) => ({ d: [-p.d[0], -p.d[1], -p.d[2]] as Vec3, l: p.l })) : out;
}

/** The tree laid flat (see the top of the file). Throws in words when the route isn't one tree. */
export function flattenRoute(route: Pick<Route, "ends" | "branches">, g: Pick<RouteGeometry, "branches">, angles: "straight" | "kept" = "straight"): FlatHarness {
  const byId = new Map(g.branches.map((b) => [b.id, b]));
  const at = new Map<string, string[]>(); // node → branch ids
  for (const b of g.branches) for (const n of [b.from, b.to]) at.set(n, [...(at.get(n) ?? []), b.id]);
  const endIds = new Set(route.ends.map((e) => e.id));
  const root = route.ends.find((e) => at.has(e.id))?.id ?? g.branches[0]?.from;
  if (!root) throw new Error("the route has no branches to lay flat");
  // The plane for `kept`: the two axes the route spreads most along.
  const all = g.branches.flatMap((b) => b.segments.flatMap((s) => [s.from, s.to]));
  const ext = [0, 1, 2].map((k) => Math.max(...all.map((p) => p[k]!)) - Math.min(...all.map((p) => p[k]!)));
  const drop = ext.indexOf(Math.min(...ext));
  const [ax, ay] = [0, 1, 2].filter((k) => k !== drop) as [number, number];
  const seen2 = (d: Vec3): Pt => [d[ax]!, d[ay]!];

  const nodes: FlatHarness["nodes"] = {};
  const branches: FlatBranch[] = [];
  const done = new Set<string>();
  const walk = (node: string, p: Pt, dirIn: Pt, came?: string) => {
    const out = (at.get(node) ?? []).filter((b) => b !== came && !done.has(b));
    const fan = fanAngles(out.length);
    out.forEach((bid, i) => {
      done.add(bid);
      const b = byId.get(bid)!;
      const reverse = b.to === node && b.from !== node;
      const next = reverse ? b.from : b.to;
      let pts: Pt[];
      if (angles === "straight") {
        const d = rot(dirIn, fan[i]!);
        pts = [p, [p[0] + d[0] * b.length, p[1] + d[1] * b.length]];
      } else {
        pts = [p];
        let d = dirIn;
        const segs = reverse ? [...b.segments].reverse() : b.segments;
        for (const s of segs)
          for (const q of pieces(s, reverse)) {
            const v = seen2(q.d);
            if (len2(v) > 1e-9 * Math.max(1, q.l)) d = unit2(v);
            const last = pts[pts.length - 1]!;
            pts.push([last[0] + d[0] * q.l, last[1] + d[1] * q.l]);
          }
      }
      const tail = pts[pts.length - 1]!;
      const dOut = unit2(sub2(tail, pts[pts.length - 2] ?? p));
      branches.push({ id: b.id, from: node, to: next, length: b.length, conductors: b.conductors, diameter: b.diameter, pts });
      if (!nodes[next]) nodes[next] = { at: tail, kind: endIds.has(next) ? "end" : "breakout", dir: dOut };
      walk(next, tail, dOut, bid);
    });
  };
  // The first end leaves to the right (straight) or along its first segment (kept).
  const first = g.branches.find((b) => b.from === root || b.to === root);
  let d0: Pt = [1, 0];
  if (angles === "kept" && first?.segments.length) {
    const rev = first.to === root && first.from !== root;
    const ps = pieces(first.segments[rev ? first.segments.length - 1 : 0]!, rev);
    if (len2(seen2(ps[0]!.d)) > 1e-9) d0 = unit2(seen2(ps[0]!.d));
  }
  nodes[root] = { at: [0, 0], kind: endIds.has(root) ? "end" : "breakout", dir: [-d0[0], -d0[1]] };
  walk(root, [0, 0], d0);
  if (done.size !== g.branches.length) throw new Error(`the route isn't one tree: ${g.branches.filter((b) => !done.has(b.id)).map((b) => b.id).join(", ")} can't be reached from ${root}`);
  const xs = Object.values(nodes).map((n) => n.at[0]).concat(branches.flatMap((b) => b.pts.map((q) => q[0])));
  const ys = Object.values(nodes).map((n) => n.at[1]).concat(branches.flatMap((b) => b.pts.map((q) => q[1])));
  return { angles, branches, nodes, box: [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]] };
}

/**
 * The wire list from a cable cell's connectors (each contact and its net): one wire per net, the contacts it joins in
 * connector-then-contact order, its run from route.get's conductor lengths when the route knows it.
 */
export function harnessWires(connectors: readonly HarnessConnector[], runs: readonly { name: string; length: number }[] = []): HarnessWire[] {
  const byNet = new Map<string, string[]>();
  for (const c of connectors) for (const k of c.contacts) byNet.set(k.net, [...(byNet.get(k.net) ?? []), `${c.id}.${k.pin}`]);
  const run = new Map(runs.map((r) => [r.name, r.length]));
  const first = (w: string[]) => w[0] ?? "";
  return [...byNet.entries()]
    .map(([net, ends]) => ({ net, ends, ...(run.has(net) ? { length: run.get(net)! } : {}) }))
    .sort((a, b) => first(a.ends).localeCompare(first(b.ends), undefined, { numeric: true }) || a.net.localeCompare(b.net));
}

const LABEL = 2.5;
const DIM = 3.5; // the dimension text height (drawing-out.ts tags 3.5 mm texts as dimensions: keep other texts off it)
const ROW = 4.5;

/** The sheet (see the top of the file). Branch lines are the drawing's `lines` (view "harness", index = branch). */
export function renderHarness(d: DrawingNode, src: HarnessSource): RenderedDrawing & { flat: FlatHarness; answer: HarnessAnswer } {
  const angles = d.harness?.angles ?? "straight";
  const flat = flattenRoute(src.route, src.geometry, angles);
  const sheet = [...SHEETS[d.sheet]] as [number, number];
  const [W, H] = sheet;
  const prims: Prim[] = [];
  const lines: SheetLine[] = [];
  const dims: DimAnswer[] = [];

  // ── the band above the title block: wire list (left), connector faces (right) ──
  const connectors = src.wiring?.connectors ?? src.route.ends.map((e) => ({ id: e.id, contacts: [] }));
  const wires = src.wiring?.wires ?? null;
  const bandY0 = BORDER + TITLE_H + 6;
  const maxRows = 14;
  const tableRows = wires ? Math.min(wires.length, maxRows) + (wires.length > maxRows ? 1 : 0) : 1;
  const faceH = (c: HarnessConnector) => 26 + Math.max(0, Math.ceil(c.contacts.length / 10) - 1) * 18;
  const tableH = 8 + ROW * (tableRows + 1);
  const facesH = Math.max(20, ...connectors.map(faceH));
  const bandH = Math.max(tableH, facesH);
  const bandTop = bandY0 + bandH;

  // ── the flat tree, scaled to fit the area above the band ──
  const area = { x0: BORDER + 14, y0: bandTop + 14, x1: W - BORDER - 14, y1: H - BORDER - 20 };
  const bw = Math.max(flat.box[1][0] - flat.box[0][0], 1e-6), bh = Math.max(flat.box[1][1] - flat.box[0][1], 1e-6);
  // Room for the connector symbols, labels and dimensions round the tree (sheet mm).
  const pad = 24;
  const fits = (s: number) => bw * s + 2 * pad <= area.x1 - area.x0 && bh * s + 2 * pad <= area.y1 - area.y0;
  const scale = d.scale ?? SCALES.find(fits) ?? SCALES[SCALES.length - 1]!;
  const cx = (flat.box[0][0] + flat.box[1][0]) / 2, cy = (flat.box[0][1] + flat.box[1][1]) / 2;
  const mid: Pt = [(area.x0 + area.x1) / 2, (area.y0 + area.y1) / 2];
  const S = (p: Pt): Pt => [mid[0] + (p[0] - cx) * scale, mid[1] + (p[1] - cy) * scale];

  const answerBranches: HarnessAnswer["branches"] = [];
  flat.branches.forEach((b, index) => {
    const pts = b.pts.map(S);
    prims.push(pts.length === 2 ? { t: "line", a: pts[0]!, b: pts[1]!, pen: "visible" } : { t: "path", pts, pen: "visible" });
    lines.push({ view: "harness", index, pts, visible: true });
    answerBranches.push({ id: b.id, from: b.from, to: b.to, length: b.length, drawn: polyLength(b.pts), conductors: b.conductors.length });
    // Its length: an aligned dimension beside a straight branch; a tag along the middle piece of a kept one.
    const a = pts[0]!, z = pts[pts.length - 1]!;
    const text = fmtDim(b.length);
    if (pts.length === 2) {
      const u = unit2(sub2(z, a));
      const n: Pt = [-u[1], u[0]];
      const off = 7;
      const d1: Pt = [a[0] + n[0] * off, a[1] + n[1] * off], d2: Pt = [z[0] + n[0] * off, z[1] + n[1] * off];
      const ext = (p: Pt, q: Pt): Prim => ({ t: "line", a: [p[0] + n[0] * 1.5, p[1] + n[1] * 1.5], b: [q[0] + n[0] * 2, q[1] + n[1] * 2], pen: "thin" });
      prims.push(ext(a, d1), ext(z, d2), { t: "line", a: d1, b: d2, pen: "thin" }, dimArrow(d1, d2), dimArrow(d2, d1));
      prims.push({ t: "text", at: [(d1[0] + d2[0]) / 2 + n[0] * 1.2, (d1[1] + d2[1]) / 2 + n[1] * 1.2], text, size: DIM, anchor: "middle", angle: textAngle(u) });
      // What runs in it, on the other side.
      if (b.conductors.length) prims.push({ t: "text", at: [(a[0] + z[0]) / 2 - n[0] * 4, (a[1] + z[1]) / 2 - n[1] * 4], text: `${b.id}: ${b.conductors.length} wire${b.conductors.length === 1 ? "" : "s"}`, size: LABEL, anchor: "middle", angle: textAngle(u) });
    } else {
      // The longest piece carries the tag.
      let k = 0;
      for (let i = 1; i < pts.length - 1; i++) if (len2(sub2(pts[i + 1]!, pts[i]!)) > len2(sub2(pts[k + 1]!, pts[k]!))) k = i;
      const p = pts[k]!, q = pts[k + 1]!;
      const u = unit2(sub2(q, p));
      const n: Pt = [-u[1], u[0]];
      prims.push({ t: "text", at: [(p[0] + q[0]) / 2 + n[0] * 2.5, (p[1] + q[1]) / 2 + n[1] * 2.5], text, size: DIM, anchor: "middle", angle: textAngle(u) });
      prims.push({ t: "text", at: [(p[0] + q[0]) / 2 - n[0] * 4.5, (p[1] + q[1]) / 2 - n[1] * 4.5], text: `${b.id} (along the cable)${b.conductors.length ? `: ${b.conductors.length} wire${b.conductors.length === 1 ? "" : "s"}` : ""}`, size: LABEL, anchor: "middle", angle: textAngle(u) });
    }
    dims.push({ id: `L-${b.id}`, view: "harness", type: "linear", value: b.length, text, state: "ok" });
  });

  // Ends (a connector: a small box across the cable, its id beyond) and breakouts (a dot, its id).
  for (const [id, n] of Object.entries(flat.nodes)) {
    const p = S(n.at);
    if (n.kind === "end") {
      const u = n.dir, w: Pt = [-u[1], u[0]];
      const c = (s: number, t: number): Pt => [p[0] + u[0] * s + w[0] * t, p[1] + u[1] * s + w[1] * t];
      prims.push({ t: "path", pts: [c(0, -3.5), c(6, -3.5), c(6, 3.5), c(0, 3.5)], pen: "frame", closed: true });
      const lab = c(11, 0);
      prims.push({ t: "text", at: [lab[0], lab[1] - 1.2], text: id, size: 4, anchor: "middle", bold: true });
    } else {
      prims.push({ t: "circle", c: p, r: 1.6, pen: "frame" });
      // Below and behind the dot: the dimensions sit on the branches' left, the fan goes on to the right.
      prims.push({ t: "text", at: [p[0] - 2.5, p[1] - 5], text: id, size: LABEL, anchor: "end" });
    }
  }

  // What it is, and the cut length, top left.
  const g = src.geometry.length;
  const name = src.route.ref ? `${src.route.ref} (${src.route.title})` : src.route.title;
  prims.push({ t: "text", at: [BORDER + 4, H - BORDER - 6], text: `Harness ${name}, flattened from ${src.assemblyTitle}; branches ${angles === "straight" ? "straightened" : "turned as routed"}, at true (centreline) length`, size: 3, bold: true });
  prims.push({ t: "text", at: [BORDER + 4, H - BORDER - 11], text: `Cut length ${fmtDim(g.length)} mm = longest run ${fmtDim(g.longest)} + slack ${fmtDim(g.slack)}`, size: LABEL });

  // ── wire list ──
  const tx = BORDER + 4;
  let ty = bandTop - 4;
  prims.push({ t: "text", at: [tx, ty], text: "WIRE LIST", size: LABEL, bold: true });
  const cols = [0, 12, 44, 82, 120, 140];
  const tw = 160;
  if (!wires) {
    ty -= 6;
    for (const l of wrapWords(`Not read: ${src.wiresMissing ?? "the cable cell's schematic wasn't read"}.`, 2.5, tw)) {
      prims.push({ t: "text", at: [tx, ty], text: l, size: LABEL });
      ty -= ROW;
    }
  } else {
    ty -= 6;
    const head = ["#", "Net", "From", "To", "Run mm"];
    head.forEach((h, i) => prims.push({ t: "text", at: [tx + cols[i]!, ty], text: h, size: 2.2, bold: true }));
    prims.push({ t: "line", a: [tx, ty - 1.5], b: [tx + tw, ty - 1.5], pen: "thin" });
    wires.slice(0, maxRows).forEach((w, i) => {
      ty -= ROW;
      const cells = [String(i + 1), w.net, w.ends[0] ?? "", w.ends.slice(1).join(", ") || "(one end only)", w.length !== undefined ? fmtDim(w.length) : ""];
      cells.forEach((c, k) => prims.push({ t: "text", at: [tx + cols[k]!, ty], text: clip(c, (cols[k + 1] ?? tw) - cols[k]! - 1.5, 2.2), size: 2.2 }));
    });
    if (wires.length > maxRows) {
      ty -= ROW;
      prims.push({ t: "text", at: [tx, ty], text: `… and ${wires.length - maxRows} more (the drawing's answer lists them all)`, size: 2.2 });
    }
  }

  // ── connector faces: the contacts by number, their nets under them ──
  let fx = tx + tw + 12;
  for (const c of connectors) {
    const per = 10;
    const n = c.contacts.length;
    const cols2 = Math.max(1, Math.min(per, n));
    const rows = Math.max(1, Math.ceil(n / per));
    const bw2 = cols2 * 5 + 4, bh2 = rows * 18 - 8 + 6;
    if (fx + bw2 > W - BORDER - 2) break;
    const top = bandTop - 8;
    prims.push({ t: "text", at: [fx, top + 2], text: `${c.id} face${n ? `, ${n} contact${n === 1 ? "" : "s"}` : ""}`, size: LABEL, bold: true });
    prims.push({ t: "path", pts: [[fx, top - bh2], [fx + bw2, top - bh2], [fx + bw2, top], [fx, top]], pen: "frame", closed: true });
    if (!n) prims.push({ t: "text", at: [fx + 2, top - 5], text: "contacts not read", size: 2 });
    c.contacts.forEach((k, i) => {
      const r = Math.floor(i / per), col = i % per;
      const cc: Pt = [fx + 4.5 + col * 5, top - 4 - r * 18];
      prims.push({ t: "circle", c: cc, r: 1.8, pen: "thin" });
      prims.push({ t: "text", at: [cc[0], cc[1] - 0.7], text: k.pin, size: 1.8, anchor: "middle" });
      prims.push({ t: "text", at: [cc[0] + 0.6, cc[1] - 3], text: clip(k.net, 10, 1.6), size: 1.6, anchor: "end", angle: 90 });
    });
    fx += Math.max(bw2, textWidth(`${c.id} face, ${n} contacts`, LABEL)) + 8;
  }

  sheetFrame(d, sheet, scale, prims);
  const answer: HarnessAnswer = {
    route: src.route.id,
    ...(src.route.ref ? { ref: src.route.ref } : {}),
    angles,
    branches: answerBranches,
    cut: { longest: g.longest, slack: g.slack, length: g.length },
    connectors,
    wires,
    ...(src.wiresMissing ? { wiresMissing: src.wiresMissing } : {}),
  };
  const views = [{ id: "harness", kind: "front" as const, title: "Harness", at: mid, centre: [cx, cy] as Pt, box: [[area.x0, area.y0], [area.x1, area.y1]] as [Pt, Pt], hidden: false }];
  return { sheet, scale, prims, lines, views, dims, fits: fits(scale), flat, answer };
}

const clip = (s: string, width: number, size: number) => {
  if (textWidth(s, size) <= width) return s;
  let t = s;
  while (t.length > 1 && textWidth(`${t}…`, size) > width) t = t.slice(0, -1);
  return `${t}…`;
};
function wrapWords(text: string, size: number, width: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(/\s+/)) {
    if (line && textWidth(`${line} ${w}`, size) > width) {
      out.push(line);
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  if (line) out.push(line);
  return out;
}

/** A harness drawing in words, for the agent and the CLI (Zhinü D0009: readable with no model). */
export function harnessWords(d: DrawingNode, r: { scale: number; fits: boolean; answer: HarnessAnswer }): string {
  const a = r.answer;
  const br = a.branches.map((b) => `${b.id} ${b.from}→${b.to} ${fmtDim(b.length)} mm`).join("; ");
  const wl = a.wires
    ? `wire list (${a.wires.length}): ${a.wires.map((w) => `${w.net} ${w.ends.join("–")}`).join(", ")}`
    : `no wire list (${a.wiresMissing ?? "not read"})`;
  return `${d.title} (${d.id}): flattened harness of ${a.ref ?? a.route}, ${d.sheet}, scale ${scaleWords(r.scale)}${r.fits ? "" : " (it doesn't fit at this scale: a bigger sheet)"}, branches ${a.angles === "straight" ? "straightened" : "turned as routed"}; ${br}; cut length ${fmtDim(a.cut.length)} mm (longest ${fmtDim(a.cut.longest)} + slack ${fmtDim(a.cut.slack)}); connectors ${a.connectors.map((c) => `${c.id} (${c.contacts.length})`).join(", ")}; ${wl}.`;
}
