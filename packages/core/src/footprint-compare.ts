/**
 * Cross-checking a footprint against others of the same package (D0238 §2,
 * D0244): KiCad's library footprint, JLC's (what their assembly uses), or any
 * `.kicad_mod` a person brings. Pads, pitch, pin 1, origin and rotation are
 * compared; differences are listed with how big they are; a person decides.
 * Nothing here replaces the datasheet's footprint.
 *
 * Pad angles: a pad at 90° or 270° has its width and height swapped (KiCad
 * stores size in the pad's own frame, pcbnew/pad.cpp; FITTED to how
 * parseFootprint reads `(at x y angle)`).
 *
 * Portable (D0019).
 */
export interface ComparePad { number: string; x: number; y: number; w: number; h: number; angle?: number }

export interface CrossDiff {
  what: "pad-missing" | "pad-extra" | "position" | "size" | "pitch" | "pin1" | "origin" | "rotation" | "count";
  pad?: string;
  ours?: string;
  theirs?: string;
  /** mm (or degrees for rotation). */
  delta?: number;
  level: "info" | "warning" | "error";
  message: string;
}

export interface CrossSide {
  /** "kicad", "jlc", "easyeda", "digikey", "file". */
  source: string;
  name: string;
  available: boolean;
  /** Why it isn't available (not installed, not fetched: terms, no network). */
  why?: string;
  /** Rotation (degrees, anticlockwise) that best lines theirs up with ours; differences are after it. */
  rotation?: number;
  differences: CrossDiff[];
  /** In words: "matches within 0.1 mm", "3 differences". */
  summary: string;
  /** Their pads (after rotation), for drawing side by side. */
  pads?: ComparePad[];
}

export interface CrossCheck { at: string; tolerance: number; ours: ComparePad[]; sides: CrossSide[] }

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const norm = (p: ComparePad): ComparePad => {
  const a = (((p.angle ?? 0) % 360) + 360) % 360;
  const swap = Math.abs(a - 90) < 1 || Math.abs(a - 270) < 1;
  return { number: p.number, x: p.x, y: p.y, w: swap ? p.h : p.w, h: swap ? p.w : p.h };
};
/** KiCad's footprint frame is y down; anticlockwise on screen by deg. */
const rot = (p: ComparePad, deg: number): ComparePad => {
  const k = ((deg / 90) % 4 + 4) % 4;
  let { x, y, w, h } = p;
  for (let i = 0; i < k; i++) [x, y, w, h] = [y, -x, h, w];
  return { number: p.number, x: r3(x), y: r3(y), w, h };
};
const numbered = (ps: ComparePad[]) => ps.filter((p) => p.number !== "");
const byNum = (ps: ComparePad[]) => {
  const m = new Map<string, ComparePad>();
  for (const p of numbered(ps)) if (!m.has(p.number)) m.set(p.number, p);
  return m;
};
const centre = (ps: ComparePad[]) => {
  const xs = ps.flatMap((p) => [p.x - p.w / 2, p.x + p.w / 2]), ys = ps.flatMap((p) => [p.y - p.h / 2, p.y + p.h / 2]);
  return { x: r3((Math.min(...xs) + Math.max(...xs)) / 2), y: r3((Math.min(...ys) + Math.max(...ys)) / 2) };
};
const pitchOf = (m: Map<string, ComparePad>) => {
  const a = m.get("1"), b = m.get("2");
  return a && b ? r3(Math.hypot(a.x - b.x, a.y - b.y)) : undefined;
};
const quadrant = (p: ComparePad | undefined) => (p ? `${p.y < -1e-6 ? "top" : p.y > 1e-6 ? "bottom" : "middle"} ${p.x < -1e-6 ? "left" : p.x > 1e-6 ? "right" : "centre"}` : "none");

/** Compare one other footprint's pads with ours. */
export function compareFootprints(oursIn: ComparePad[], theirsIn: ComparePad[], side: { source: string; name: string }, tolerance = 0.1): CrossSide {
  const ours = oursIn.map(norm), theirs0 = theirsIn.map(norm);
  const om = byNum(ours);
  // The rotation that lines their numbered pads up best with ours.
  let best = { deg: 0, err: Infinity };
  for (const deg of [0, 90, 180, 270]) {
    const tm = byNum(theirs0.map((p) => rot(p, deg)));
    let err = 0, n = 0;
    for (const [k, p] of om) {
      const q = tm.get(k);
      if (q) (err += Math.hypot(p.x - q.x, p.y - q.y), n++);
    }
    const e = n ? err / n : Infinity;
    if (e < best.err - 1e-9) best = { deg, err: e };
  }
  const theirs = theirs0.map((p) => rot(p, best.deg));
  const tm = byNum(theirs);
  const diffs: CrossDiff[] = [];
  if (best.deg) diffs.push({ what: "rotation", delta: best.deg, ours: "0°", theirs: `${best.deg}°`, level: "warning", message: `Theirs is turned ${best.deg}° from ours (a placement file made with one would put the part turned on the other)` });
  if (om.size !== tm.size) diffs.push({ what: "count", ours: String(om.size), theirs: String(tm.size), level: "error", message: `${om.size} numbered pads in ours, ${tm.size} in theirs` });
  for (const [k] of om) if (!tm.has(k)) diffs.push({ what: "pad-missing", pad: k, level: "error", message: `Pad ${k} is ours only` });
  for (const [k] of tm) if (!om.has(k)) diffs.push({ what: "pad-extra", pad: k, level: "error", message: `Pad ${k} is theirs only` });
  for (const [k, p] of om) {
    const q = tm.get(k);
    if (!q) continue;
    const d = r3(Math.hypot(p.x - q.x, p.y - q.y));
    if (d > tolerance) diffs.push({ what: "position", pad: k, ours: `${r3(p.x)}, ${r3(p.y)}`, theirs: `${r3(q.x)}, ${r3(q.y)}`, delta: d, level: d > 3 * tolerance ? "error" : "warning", message: `Pad ${k} sits ${d} mm from theirs` });
    const ds = r3(Math.max(Math.abs(p.w - q.w), Math.abs(p.h - q.h)));
    if (ds > tolerance) diffs.push({ what: "size", pad: k, ours: `${r3(p.w)} × ${r3(p.h)}`, theirs: `${r3(q.w)} × ${r3(q.h)}`, delta: ds, level: ds > 3 * tolerance ? "error" : "warning", message: `Pad ${k} is ${r3(p.w)} × ${r3(p.h)} mm, theirs ${r3(q.w)} × ${r3(q.h)}` });
  }
  const po = pitchOf(om), pt = pitchOf(tm);
  if (po !== undefined && pt !== undefined && Math.abs(po - pt) > 0.01) diffs.push({ what: "pitch", ours: String(po), theirs: String(pt), delta: r3(Math.abs(po - pt)), level: "error", message: `Pitch ${po} mm in ours, ${pt} in theirs` });
  const q1o = quadrant(om.get("1")), q1t = quadrant(tm.get("1"));
  if (q1o !== q1t) diffs.push({ what: "pin1", ours: q1o, theirs: q1t, level: "error", message: `Pin 1 is ${q1o} in ours, ${q1t} in theirs` });
  const co = centre(numbered(ours)), ct = centre(numbered(theirs.length ? theirs : ours));
  const dc = r3(Math.hypot(co.x - ct.x, co.y - ct.y));
  if (theirs.length && dc > tolerance) diffs.push({ what: "origin", ours: `${co.x}, ${co.y}`, theirs: `${ct.x}, ${ct.y}`, delta: dc, level: "warning", message: `The origin is ${dc} mm off the pads' centre compared with theirs (pick-and-place offsets differ)` });
  const worst = diffs.filter((d) => d.what === "position" || d.what === "size").reduce((m, d) => Math.max(m, d.delta ?? 0), 0);
  const summary = !diffs.length ? `matches within ${tolerance} mm` : `${diffs.length} difference${diffs.length > 1 ? "s" : ""}${worst ? `, up to ${worst} mm` : ""}`;
  return { ...side, available: true, rotation: best.deg, differences: diffs, summary, pads: theirs };
}

/** A source that wasn't available, said so. */
export const unavailable = (source: string, name: string, why: string): CrossSide => ({ source, name, available: false, why, differences: [], summary: why });

/** How much nearer, mm, a pad must be to its own number's pad than to any other for the two drawings to stand alike. */
const CLEARLY = 0.05;

/**
 * Two footprints stand the same way: the same pad numbers, and each pad lies nearest to the other's pad of its number.
 * A quarter or half turn, a mirror image or another numbering doesn't. Pads of other sizes, or a little further out, do.
 * Two contacts on one pad (a USB-C's A1 and B12, drawn as two pads in one place) are each that pad.
 */
export function standAlike(a: readonly Pick<ComparePad, "number" | "x" | "y">[], b: readonly Pick<ComparePad, "number" | "x" | "y">[]): boolean {
  const ours = a.filter((p) => p.number), theirs = b.filter((p) => p.number), numbers = (l: typeof ours) => [...new Set(l.map((p) => p.number))].sort().join("\u0000");
  if (!ours.length || numbers(ours) !== numbers(theirs)) return false;
  return ours.every((p) => {
    const mine = theirs.filter((q) => q.number === p.number), shared = (q: (typeof theirs)[number]) => mine.some((m) => Math.hypot(m.x - q.x, m.y - q.y) < 1e-3);
    const to = (own: boolean) => Math.min(...(own ? mine : theirs.filter((q) => !shared(q))).map((q) => Math.hypot(q.x - p.x, q.y - p.y)));
    return to(true) + CLEARLY < to(false);
  });
}
