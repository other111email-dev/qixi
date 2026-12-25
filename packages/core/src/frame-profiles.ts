/**
 * Bars a frame is made of (batch 44 n4, Niulang 0254): square, rectangular and round tube, equal angle and T-slot
 * aluminium, their sizes as data and their cross-sections as outlines. The standard hardware library offers each kind as
 * a cell whose table is the table here (machine-parts.ts makes a single bar of it); Niulang's frame feature takes the
 * same cell and size.
 *
 * **Where the numbers come from** (every page read 2026-12-23; nothing is taken from a maker's CAD file):
 *  - Square and rectangular tube: hot finished hollow sections, EN 10210-2, sizes and areas from
 *    https://amesweb.info/Profiles/Square-Hollow-Section-Dimensions-Table.aspx and
 *    https://amesweb.info/Profiles/Rectangular-Hollow-Section-Dimensions-Table.aspx. Corners 1.5 T outside and 1.0 T
 *    inside, the radii EN 10210-2 works its areas out with: the outlines here give the published areas back.
 *  - Round tube: circular hollow sections, EN 10210-2, https://amesweb.info/Profiles/Circular-Hollow-Section-Sizes-Table.aspx.
 *  - Equal angle: EN 10056-1. 50 × 50 × 5 from a copy of its 2017 table (https://www.scribd.com/document/545813235/BS-EN-10056-1-2017-2018,
 *    read in a search result), 40 × 40 × 4 from ISO 657-1's table (https://www.scribd.com/document/692929622/ISO657-1-1989, the same way),
 *    90 and 100 mm from Corus' sections book to BS EN 10056-1:1999. The toe radius is half the root radius, as the standard has it.
 *  - T-slot: Bosch Rexroth's catalogue MGE 13.2, 3 842 540 392 (2017-08): p. 2-16 (30 mm, 8 mm slot) and p. 2-24 (40 and
 *    45 mm, 10 mm slot): slot opening, width inside, lip, depth, bore, corner radius. Areas p. 2-17 and R999000269 (2016-04).
 *    FITTED: the catalogue doesn't dimension the webs between core and corners nor the hollows in the corners. The webs are
 *    drawn 2 mm thick at 45° and the corners solid. No number people read comes from that shape: mass is from `area`, the
 *    maker's, or not given, and a strength simulation doesn't run (kb-niulang's tslot.ts).
 *
 * Coordinates: mm, the section centred on its box, u to the right and v up. An angle's corner is at the top left.
 * Portable (D0019).
 */
import type { Path, PathSeg, Pt } from "./gear-teeth.ts";

export type FrameKind = "square-tube" | "rect-tube" | "round-tube" | "angle" | "t-slot";
export type FrameSection =
  /** Width along u, height along v, wall, outer and inner corner radius. */
  | { kind: "square-tube" | "rect-tube"; w: number; h: number; t: number; ro: number; ri: number }
  | { kind: "round-tube"; d: number; t: number }
  /** Leg, thickness, root radius, toe radius. */
  | { kind: "angle"; a: number; t: number; r1: number; r2: number }
  /** Side, slot opening, width inside the slot, lip, slot depth, bore, corner radius, the drawn web (FITTED). */
  | { kind: "t-slot"; w: number; slot: number; inner: number; lip: number; depth: number; bore: number; r: number; web: number };

export interface FrameSize { size: string; section: FrameSection; /** The published cross-section, cm²; absent: none found. */ area?: number; /** What isn't sure about the row, in words. */ note?: string }
export interface FrameProfileKind { kind: FrameKind; cell: string; title: string; standard: string; description: string; keywords: string[]; dflt: string; sizes: FrameSize[] }

const tube = (w: number, h: number, rows: [number, number][]): FrameSize[] => rows.map(([t, area]) => ({
  size: `${w}x${h}x${t}`, section: { kind: w === h ? "square-tube" : "rect-tube", w, h, t, ro: 1.5 * t, ri: t }, area,
}));
const round = (d: number, rows: [number, number][]): FrameSize[] => rows.map(([t, area]) => ({ size: `${d}x${t}`, section: { kind: "round-tube", d, t }, area }));
const angle = (a: number, t: number, r1: number, area: number, note?: string): FrameSize => ({ size: `${a}x${a}x${t}`, section: { kind: "angle", a, t, r1, r2: r1 / 2 }, area, ...(note ? { note } : {}) });
/** Batch 44 review: read only in search results' excerpts of the standard; no page or catalogue with the whole row could be opened. */
const EXCERPT = "Size read in an excerpt of the standard, not confirmed in the standard itself";
const WEB = 2; // FITTED, see the head

export const FRAME_PROFILES: FrameProfileKind[] = [
  {
    kind: "square-tube", cell: "SquareTube", title: "Square tube", standard: "EN 10210-2", dflt: "40x40x2.6", keywords: ["tube", "square", "hollow section", "SHS", "box section"],
    description: "Square hollow section (EN 10210-2), corners 1.5 × and 1 × the wall",
    sizes: [
      ...tube(40, 40, [[2.6, 3.82], [3.2, 4.6], [4, 5.59], [5, 6.73]]), ...tube(50, 50, [[2.6, 4.86], [3.2, 5.88], [4, 7.19], [5, 8.73], [6.3, 10.6]]),
      ...tube(60, 60, [[2.6, 5.9], [3.2, 7.16], [4, 8.79], [5, 10.7], [6.3, 13.1], [8, 16]]), ...tube(80, 80, [[3.2, 9.72], [4, 12], [5, 14.7], [6.3, 18.1], [8, 22.4]]),
    ],
  },
  {
    kind: "rect-tube", cell: "RectangularTube", title: "Rectangular tube", standard: "EN 10210-2", dflt: "60x40x3.2", keywords: ["tube", "rectangular", "hollow section", "RHS", "box section"],
    description: "Rectangular hollow section (EN 10210-2), corners 1.5 × and 1 × the wall",
    sizes: [
      ...tube(50, 30, [[2.6, 3.82], [3.2, 4.6], [4, 5.59], [5, 6.73]]), ...tube(60, 40, [[2.6, 4.86], [3.2, 5.88], [4, 7.19], [5, 8.73], [6.3, 10.6]]),
      ...tube(80, 40, [[3.2, 7.16], [4, 8.79], [5, 10.7], [6.3, 13.1], [8, 16]]), ...tube(90, 50, [[3.2, 8.44], [4, 10.4], [5, 12.7]]),
    ],
  },
  {
    kind: "round-tube", cell: "RoundTube", title: "Round tube", standard: "EN 10210-2", dflt: "33.7x2.6", keywords: ["tube", "pipe", "round", "hollow section", "CHS"],
    description: "Circular hollow section (EN 10210-2)",
    sizes: [
      ...round(21.3, [[2.3, 1.37], [2.6, 1.53], [3.2, 1.82]]), ...round(26.9, [[2.3, 1.78], [2.6, 1.98], [3.2, 2.38]]), ...round(33.7, [[2.6, 2.54], [3.2, 3.07], [4, 3.73]]),
      ...round(42.4, [[2.6, 3.25], [3.2, 3.94], [4, 4.83]]), ...round(48.3, [[2.6, 3.73], [3.2, 4.53], [4, 5.57], [5, 6.8]]), ...round(60.3, [[2.6, 4.71], [3.2, 5.74], [4, 7.07], [5, 8.69]]),
    ],
  },
  {
    kind: "angle", cell: "AngleBar", title: "Equal angle", standard: "EN 10056-1", dflt: "40x40x4", keywords: ["angle", "L", "angle iron", "equal leg"],
    description: "Equal-leg angle (EN 10056-1)",
    sizes: [angle(40, 4, 6, 3.08, EXCERPT), angle(50, 5, 7, 4.8, EXCERPT), angle(90, 8, 11, 13.9), angle(90, 10, 11, 17.1), angle(100, 8, 12, 15.5), angle(100, 10, 12, 19.2)],
  },
  {
    kind: "t-slot", cell: "TSlotProfile", title: "T-slot aluminium", standard: "Bosch Rexroth MGE 13.2", dflt: "40x40", keywords: ["t-slot", "aluminium", "aluminum", "extrusion", "strut profile", "item", "8020"],
    description: "T-slot aluminium strut profile (Bosch Rexroth 30×30, 40×40L, 45×45L): slots and bore to the maker's catalogue; webs and corners are drawn simplified, mass comes from the published cross-section",
    sizes: [
      { size: "30x30", section: { kind: "t-slot", w: 30, slot: 8, inner: 16.5, lip: 2.2, depth: 9, bore: 7.3, r: 2, web: WEB }, area: 3.1 },
      { size: "40x40", section: { kind: "t-slot", w: 40, slot: 10, inner: 20.1, lip: 6, depth: 12.5, bore: 10, r: 3, web: WEB }, area: 5.6 },
      { size: "45x45", section: { kind: "t-slot", w: 45, slot: 10, inner: 20.1, lip: 6, depth: 14.5, bore: 10, r: 3, web: WEB } },
    ],
  },
];

/** A profile by its cell ("SquareTube", or its kind "square-tube") and size ("40x40x2.6", × or x), in words when there is none. */
export function frameProfile(cell: string, size?: string): FrameProfileKind & { row: FrameSize } {
  const k = FRAME_PROFILES.find((p) => p.cell.toLowerCase() === cell.trim().toLowerCase() || p.kind === cell.trim().toLowerCase());
  if (!k) throw new Error(`no frame profile "${cell}" (${FRAME_PROFILES.map((p) => p.cell).join(", ")})`);
  const want = (size ?? k.dflt).toLowerCase().replace(/[×*]/g, "x").replace(/\s|mm/g, "");
  const row = k.sizes.find((s) => s.size === want);
  if (!row) throw new Error(`no ${k.title.toLowerCase()} ${size} in the table (${k.sizes.map((s) => s.size).join(", ")})`);
  return { ...k, row };
}

const line = (id: string, to: Pt): PathSeg => ({ id, to, line: true });
const arc = (id: string, to: Pt, center: Pt, ccw = true): PathSeg => ({ id, to, center, ccw });

/** A rounded rectangle, counterclockwise from the lower right corner's end. */
function box(w: number, h: number, r: number, p = ""): Path {
  const x = w / 2, y = h / 2, n = (s: string) => p + s;
  return { from: [x, -y + r], segs: [
    line(n("right"), [x, y - r]), arc(n("corner1"), [x - r, y], [x - r, y - r]), line(n("top"), [-x + r, y]), arc(n("corner2"), [-x, y - r], [-x + r, y - r]),
    line(n("left"), [-x, -y + r]), arc(n("corner3"), [-x + r, -y], [-x + r, -y + r]), line(n("bottom"), [x - r, -y]), arc(n("corner4"), [x, -y + r], [x - r, -y + r]),
  ] };
}
/** A circle as two half turns. */
const circle = (d: number, id: string): Path => ({ from: [d / 2, 0], segs: [arc(id, [-d / 2, 0], [0, 0]), arc(id, [d / 2, 0], [0, 0])] });

/** The section's outline and its holes: closed, counterclockwise; each edge has an id of its own, which names the face it makes along the bar. */
export function sectionOutline(s: FrameSection): { outer: Path; holes: Path[] } {
  const o = outline(s);
  return { outer: numbered(o.outer), holes: o.holes.map(numbered) };
}
/** Edges that came with the same id (a T-slot's inside, a circle's halves) told apart: slot-right-1, slot-right-2, … */
function numbered(p: Path): Path {
  const n = new Map<string, number>(), many = new Set(p.segs.map((s) => s.id).filter((id, i, all) => all.indexOf(id) !== i));
  return { ...p, segs: p.segs.map((s) => { if (!many.has(s.id)) return s; const k = (n.get(s.id) ?? 0) + 1; n.set(s.id, k); return { ...s, id: `${s.id}-${k}` }; }) };
}
function outline(s: FrameSection): { outer: Path; holes: Path[] } {
  if (s.kind === "round-tube") return { outer: circle(s.d, "outside"), holes: [circle(s.d - 2 * s.t, "inside")] };
  if (s.kind === "angle") {
    const { a, t, r1, r2 } = s, L = -a / 2, T = a / 2; // the corner at (L, T), legs right along the top and down the left side
    return { outer: { from: [L, T], segs: [
      line("left", [L, T - a]), line("edge1", [L + t - r2, T - a]), arc("toe1", [L + t, T - a + r2], [L + t - r2, T - a + r2]),
      line("inside-right", [L + t, T - t - r1]), arc("root", [L + t + r1, T - t], [L + t + r1, T - t - r1], false),
      line("inside-bottom", [L + a - r2, T - t]), arc("toe2", [L + a, T - t + r2], [L + a - r2, T - t + r2]), line("edge2", [L + a, T]), line("top", [L, T]),
    ] }, holes: [] };
  }
  if (s.kind === "t-slot") {
    const x = s.w / 2, o = s.slot / 2, i = s.inner / 2, lip = x - s.lip, floor = x - s.depth, off = s.web / Math.SQRT2;
    const quarter: { id: string; p: Pt; arc?: Pt }[] = [
      { id: "", p: [x, -x + s.r] }, { id: "right", p: [x, -o] }, { id: "slot", p: [lip, -o] }, { id: "slot", p: [lip, -i] }, { id: "slot", p: [i + off, -i] },
      { id: "slot", p: [floor, -(floor - off)] }, { id: "slot", p: [floor, floor - off] }, { id: "slot", p: [i + off, i] }, { id: "slot", p: [lip, i] }, { id: "slot", p: [lip, o] }, { id: "slot", p: [x, o] },
      { id: "right", p: [x, x - s.r] }, { id: "corner", p: [x - s.r, x], arc: [x - s.r, x - s.r] },
    ];
    const names = ["right", "top", "left", "bottom"], segs: PathSeg[] = [];
    const turn = ([a, b]: Pt, k: number): Pt => (k === 0 ? [a, b] : k === 1 ? [-b, a] : k === 2 ? [-a, -b] : [b, -a]);
    for (let k = 0; k < 4; k++) for (const q of quarter.slice(1)) {
      const id = q.id === "right" ? names[k]! : q.id === "slot" ? `slot-${names[k]!}` : `corner${k + 1}`;
      segs.push(q.arc ? arc(id, turn(q.p, k), turn(q.arc, k)) : line(id, turn(q.p, k)));
    }
    return { outer: { from: quarter[0]!.p, segs }, holes: [circle(s.bore, "bore")] };
  }
  return { outer: box(s.w, s.h, s.ro), holes: [box(s.w - 2 * s.t, s.h - 2 * s.t, s.ri, "inside-")] };
}

/** The area inside a closed path of lines and arcs, mm². */
function pathArea(p: Path): number {
  let a = 0, from = p.from;
  for (const s of p.segs) {
    a += (from[0] * s.to[1] - s.to[0] * from[1]) / 2;
    if ("center" in s) {
      const r = Math.hypot(from[0] - s.center[0], from[1] - s.center[1]);
      let turn = Math.atan2(s.to[1] - s.center[1], s.to[0] - s.center[0]) - Math.atan2(from[1] - s.center[1], from[0] - s.center[0]);
      if (s.ccw && turn <= 1e-12) turn += 2 * Math.PI;
      if (!s.ccw && turn >= -1e-12) turn -= 2 * Math.PI;
      a += (r * r * (turn - Math.sin(turn))) / 2;
    }
    from = s.to;
  }
  return a;
}
/** The drawn section's area, mm². */
export const sectionArea = (s: FrameSection): number => {
  const o = sectionOutline(s);
  return pathArea(o.outer) - o.holes.reduce((n, h) => n + pathArea(h), 0);
};
/** The box a section is in: [along u, along v], mm. */
export const sectionBox = (s: FrameSection): [number, number] => (s.kind === "round-tube" ? [s.d, s.d] : s.kind === "angle" ? [s.a, s.a] : s.kind === "t-slot" ? [s.w, s.w] : [s.w, s.h]);
/** A size as people write it ("40 × 40 × 2.6"). */
export const sizeWords = (size: string): string => size.replace(/x/g, " × ");
