/**
 * Tooth outlines for the generated machine parts (batch 43 n2, Niulang 0244; machine-parts.ts makes the parts): the
 * space between two teeth of a spur gear, of a rack and of a timing pulley, as lines, arcs and B-splines in mm.
 *
 * **Gears and racks** have ISO 53:1998's standard basic rack tooth profile, type A (read 2026-12-23 in IS 2535-1:2004,
 * "identical to ISO 53:1998", https://archive.org/stream/gov.in.is.2535.1.2004/is.2535.1.2004_djvu.txt): pressure angle
 * 20°, addendum 1 m, dedendum 1.25 m, root fillet radius 0.38 m; at the pitch line a tooth is as wide as a space. The
 * gear's space is what that rack cuts when the gear rolls along it: the flank is the involute of the base circle, the
 * root the envelope of the rack's rounded tip. So a gear with few teeth (under 2 / sin² 20° = 17.1) comes out undercut,
 * as a hobbed one is, and any two of the same module run together. The equations are our own, from rolling; FreeCAD's
 * gear (PartDesign `fcgear/involute.py`) has no undercut and an approximate root, and is the reference for the area of a
 * gear above 17 teeth only (niulang-engine machine-parts-freecad.test.ts).
 *
 * **Pulley grooves** are ISO 5294:1989's straight-sided form (table 2), read the same day in IS 11507:2009, "identical
 * to ISO 5294:1989" (https://archive.org/stream/gov.in.is.11507.2009/is.11507.2009_djvu.txt, a poor scan)
 * and checked in clear prints of three editions of ISO 5294 (machine-parts.ts).
 *
 * Portable (D0019), pure.
 */
export type Pt = [number, number];
/** One piece of an outline from where the last ended: a line, an arc about `center`, or a clamped uniform cubic B-spline with these inner control points. */
export type PathSeg = { id: string; to: Pt } & ({ line: true } | { center: Pt; ccw: boolean } | { poles: Pt[] });
export interface Path {
  from: Pt;
  segs: PathSeg[];
}

const RAD = Math.PI / 180;
export const BASIC_RACK = { angle: 20, addendum: 1, dedendum: 1.25, fillet: 0.38 } as const;

export const polar = (r: number, a: number): Pt => [r * Math.cos(a), r * Math.sin(a)];
export const turn = ([x, y]: Pt, a: number): Pt => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
const inv = (a: number) => Math.tan(a) - a;

// ---------- B-splines ----------

/** The clamped uniform cubic basis for `n` control points at t in [0, 1] (as Niulang's sketch splines are: sketch.ts `splineKnots`). */
function basis(n: number, t: number): number[] {
  const p = 3, spans = n - p;
  const knot = (i: number) => Math.min(Math.max(i - p, 0), spans) / spans;
  const span = Math.min(Math.floor(t * spans), spans - 1) + p;
  const N = new Array<number>(n + p).fill(0);
  N[span] = 1;
  for (let d = 1; d <= p; d++) {
    for (let i = span - d; i <= span; i++) {
      const l = knot(i + d) - knot(i), r = knot(i + d + 1) - knot(i + 1);
      N[i] = (l > 0 ? ((t - knot(i)) / l) * N[i]! : 0) + (r > 0 ? ((knot(i + d + 1) - t) / r) * N[i + 1]! : 0);
    }
  }
  return N.slice(0, n);
}

/** A point on the spline from `from` through `poles` to `to`. */
export function onSpline(from: Pt, poles: readonly Pt[], to: Pt, t: number): Pt {
  const P = [from, ...poles, to], N = basis(P.length, t);
  return [P.reduce((s, q, i) => s + q[0] * N[i]!, 0), P.reduce((s, q, i) => s + q[1] * N[i]!, 0)];
}

function solve(A: number[][], b: number[]): number[] {
  const n = b.length, M = A.map((r, i) => [...r, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    [M[c], M[p]] = [M[p]!, M[c]!];
    for (let r = 0; r < n; r++) if (r !== c) {
      const f = M[r]![c]! / M[c]![c]!;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  return M.map((r, i) => r[n]! / r[i]!);
}

/** The inner control points of the spline nearest (least squares) to a curve given by a function of t, its ends kept. */
export function fitSpline(at: (t: number) => Pt, inner: number): Pt[] {
  const n = inner + 2, K = 60, from = at(0), to = at(1);
  const A = Array.from({ length: inner }, () => new Array<number>(inner).fill(0));
  const bx = new Array<number>(inner).fill(0), by = new Array<number>(inner).fill(0);
  for (let k = 1; k < K; k++) {
    const t = k / K, N = basis(n, t), q = at(t);
    const x = q[0] - N[0]! * from[0] - N[n - 1]! * to[0], y = q[1] - N[0]! * from[1] - N[n - 1]! * to[1];
    for (let i = 0; i < inner; i++) {
      bx[i]! += N[i + 1]! * x;
      by[i]! += N[i + 1]! * y;
      for (let j = 0; j < inner; j++) A[i]![j]! += N[i + 1]! * N[j + 1]!;
    }
  }
  const px = solve(A, bx), py = solve(A, by);
  return px.map((x, i) => [x, py[i]!]);
}

// ---------- The gear's space ----------

/** Half of the space between two teeth of a spur gear, on the +y side of a space centred on +x. */
export interface GearSpace {
  /** Pitch, base, tip and root radius. */
  r: number;
  rb: number;
  ra: number;
  rf: number;
  /** Where the root curve meets the involute: the smallest radius that runs on another gear. */
  form: number;
  undercut: boolean;
  /** Half the angle of the flat (round) bottom. */
  bottom: number;
  /** The root curve from the bottom to the involute, and the involute from there to radius `end`; t in [0, 1]. */
  root(t: number): Pt;
  flank(t: number): Pt;
  /** Half the space's angle on the involute at a radius. */
  halfAngle(radius: number): number;
}

/**
 * The space a rack-shaped cutter leaves, the gear rolling on its pitch circle. `thinning`: how much thinner each tooth
 * is than half the pitch, mm along the pitch circle (backlash; both flanks take half). `end`: the flank's outer radius
 * (past the tip, so the space cuts it cleanly).
 */
export function gearSpace(module: number, teeth: number, thinning = 0, end?: number): GearSpace {
  const a = BASIC_RACK.angle * RAD, m = module;
  const r = (m * teeth) / 2, rb = r * Math.cos(a), ra = r + BASIC_RACK.addendum * m, rf = r - BASIC_RACK.dedendum * m;
  const rho = BASIC_RACK.fillet * m;
  // The cutter's rounded corner: its centre `deep` below the pitch line and `wide` off the cutter tooth's middle.
  const deep = BASIC_RACK.dedendum * m - rho;
  const wide = (Math.PI * m) / 4 - BASIC_RACK.dedendum * m * Math.tan(a) - (rho * (1 - Math.sin(a))) / Math.cos(a);
  const thin = thinning / 2 / r;
  const open = Math.PI / (2 * teeth) - inv(a) + thin;
  const halfAngle = (R: number) => open + inv(Math.acos(Math.min(1, rb / R)));
  // Where the corner's circle touches the space when the cutter has moved `s` along the pitch line: on the line from the
  // pitch point through the circle's centre (the common normal runs through the point they roll on).
  const touch = (s: number): Pt => {
    const cy = wide + s, l = Math.hypot(deep, cy);
    return turn([r - deep - (rho * deep) / l, cy + (rho * cy) / l], -s / r + thin);
  };
  const s0 = -wide, s1 = deep / Math.tan(a) - wide; // from the cutter's flat tip to its straight flank
  const undercut = r * Math.sin(a) ** 2 < deep + rho * Math.sin(a);
  let sEnd = s1;
  if (undercut) {
    // The root curve cuts into the involute: the outermost place where they cross.
    const over = (s: number) => {
      const p = touch(s), R = Math.hypot(...p);
      return R < rb ? 1 : Math.atan2(p[1], p[0]) - halfAngle(R);
    };
    const K = 400;
    let k = K;
    while (k > 0 && !(over(s0 + ((s1 - s0) * k) / K) > 0)) k--;
    let lo = s0 + ((s1 - s0) * k) / K, hi = Math.min(s1, lo + (s1 - s0) / K);
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2;
      if (over(mid) > 0) lo = mid;
      else hi = mid;
    }
    sEnd = (lo + hi) / 2;
  }
  const form = Math.hypot(...touch(sEnd)), out = end ?? ra;
  // Even steps of the roll angle, so the points spread along the flank as its curvature asks.
  const roll = (R: number) => Math.tan(Math.acos(Math.min(1, rb / R)));
  const t0 = roll(form), t1 = roll(out);
  return {
    r, rb, ra, rf, form, undercut, bottom: wide / r + thin, halfAngle,
    root: (t) => touch(s0 + (sEnd - s0) * t),
    flank: (t) => {
      const R = rb * Math.hypot(1, t0 + (t1 - t0) * t);
      return polar(R, halfAngle(R));
    },
  };
}

/** The tooth's width at the tip, mm along the tip circle; 0 or less: pointed, the gear can't be made. */
export const tipWidth = (g: GearSpace, teeth: number): number => 2 * g.ra * (Math.PI / teeth - g.halfAngle(g.ra));

/** How many teeth of two of these gears touch at once on average (the contact ratio): under 1 they don't run. */
export function contactRatio(module: number, a: GearSpace, b: GearSpace | "rack"): number {
  const al = BASIC_RACK.angle * RAD, sin = Math.sin(al), pb = Math.PI * module * Math.cos(al);
  const len = (R: number, g: GearSpace) => Math.sqrt(Math.max(0, R * R - g.rb * g.rb));
  // The line of action from the pitch point: outward each tip reaches so far, cut short where the other's flank starts.
  const tipA = len(a.ra, a) - a.r * sin, formA = a.r * sin - len(a.form, a);
  const tipB = b === "rack" ? (BASIC_RACK.addendum * module) / sin : len(b.ra, b) - b.r * sin;
  const formB = b === "rack" ? Infinity : b.r * sin - len(b.form, b);
  return (Math.min(tipA, formB) + Math.min(tipB, formA)) / pb;
}

const mirror = ([x, y]: Pt): Pt => [x, -y];
const spline = (id: string, at: (t: number) => Pt, inner: number): PathSeg => ({ id, to: at(1), poles: fitSpline(at, inner) });
const back = (at: (t: number) => Pt) => (t: number) => mirror(at(1 - t));

/** The space of a gear as an open outline, turned so its middle is at `at` (rad): in along the −y flank, round the root, out along the other. */
export function gearSpacePath(g: GearSpace, at = 0): Path {
  const tr = (p: Pt) => turn(p, at);
  const flank = (t: number) => tr(g.flank(t)), root = (t: number) => tr(g.root(t));
  const flankIn = (t: number) => tr(back(g.flank)(t)), rootIn = (t: number) => tr(back(g.root)(t));
  return {
    from: flankIn(0),
    segs: [
      spline("flank1", flankIn, 5), spline("root1", rootIn, 9),
      { id: "bottom", to: root(0), center: [0, 0], ccw: true },
      spline("root2", root, 9), spline("flank2", flank, 5),
    ],
  };
}

// ---------- Rack ----------

/** The space of a rack centred on x = 0, the pitch line at y = 0, teeth up to y = module; its sides run on to y = `top`. */
export function rackSpacePath(module: number, thinning = 0, top = module): Path {
  const a = BASIC_RACK.angle * RAD, m = module, h = BASIC_RACK.dedendum * m, rho = BASIC_RACK.fillet * m;
  const half = (y: number) => (Math.PI * m) / 4 + thinning / 2 + y * Math.tan(a);
  const w = half(-h) - (rho * (1 - Math.sin(a))) / Math.cos(a); // the flat bottom's half
  const c: Pt = [w, -h + rho];
  const p: Pt = [c[0] + rho * Math.cos(a), c[1] - rho * Math.sin(a)];
  const L = ([x, y]: Pt): Pt => [-x, y];
  return {
    from: L([half(top), top]),
    segs: [
      { id: "flank1", to: L(p), line: true }, { id: "root1", to: [-w, -h], center: L(c), ccw: true },
      { id: "bottom", to: [w, -h], line: true },
      { id: "root2", to: p, center: c, ccw: true }, { id: "flank2", to: [half(top), top], line: true },
    ],
  };
}

// ---------- Timing pulley groove ----------

/** A straight-sided groove (ISO 5294): width at the bottom's sharp corners, depth below the outside, the side's angle from the middle, corner radii at the bottom and the outside. */
export interface Groove { width: number; depth: number; angle: number; bottomRadius: number; tipRadius: number }

/** A pulley's groove centred on +x, from outside radius `R`, its two rounded outer corners included: it starts and ends on the outside circle. */
export function groovePath(g: Groove, R: number): Path {
  const a = g.angle * RAD, x0 = R - g.depth, w = g.width / 2;
  // The side: from (x0, w) along (cos a, sin a). Bottom corner: rounded inside the groove; outer corner: a circle inside
  // the tooth that touches the side and the outside circle.
  const cut = g.bottomRadius * Math.tan((90 - g.angle) / 2 * RAD);
  const b0: Pt = [x0, w - cut], bc: Pt = [x0 + g.bottomRadius, w - cut], b1: Pt = [x0 + cut * Math.cos(a), w + cut * Math.sin(a)];
  const rt = g.tipRadius, n: Pt = [-Math.sin(a), Math.cos(a)];
  // The centre lies rt off the side (into the tooth) and rt inside the outside circle.
  const o: Pt = [x0 + rt * n[0], w + rt * n[1]], dot = o[0] * Math.cos(a) + o[1] * Math.sin(a);
  const s = -dot + Math.sqrt(dot * dot - (o[0] ** 2 + o[1] ** 2) + (R - rt) ** 2);
  const tc: Pt = [o[0] + s * Math.cos(a), o[1] + s * Math.sin(a)], t0: Pt = [tc[0] - rt * n[0], tc[1] - rt * n[1]];
  const k = R / Math.hypot(...tc), t1: Pt = [tc[0] * k, tc[1] * k];
  return {
    from: mirror(t1),
    segs: [
      { id: "edge1", to: mirror(t0), center: mirror(tc), ccw: true }, { id: "side1", to: mirror(b1), line: true },
      { id: "corner1", to: mirror(b0), center: mirror(bc), ccw: false },
      { id: "bottom", to: b0, line: true },
      { id: "corner2", to: b1, center: bc, ccw: false }, { id: "side2", to: t0, line: true },
      { id: "edge2", to: t1, center: tc, ccw: true },
    ],
  };
}

// ---------- Whole outlines ----------

const numbered = (p: Path, n: number): PathSeg[] => p.segs.map((s) => ({ ...s, id: `${s.id}-${n}` }));

/** A wheel's closed outline from its space (or groove) centred on +x: a tooth is centred on +x, the spaces half a tooth on. */
function wheelOutline(space: Path, teeth: number): Path {
  const step = (2 * Math.PI) / teeth;
  const from = movePath(space, step / 2).from;
  const segs: PathSeg[] = [];
  for (let i = 0; i < teeth; i++) {
    segs.push(...numbered(movePath(space, step * (i + 0.5)), i + 1));
    segs.push({ id: `tip-${i + 1}`, to: i === teeth - 1 ? from : movePath(space, step * (i + 1.5)).from, center: [0, 0], ccw: true });
  }
  return { from, segs };
}

/** A spur gear's outline, tip circle and all; the first tooth is centred on +x. */
export const gearOutline = (g: GearSpace, teeth: number): Path => wheelOutline(gearSpacePath(g), teeth);
/** A timing pulley's outline; the first tooth is centred on +x. */
export const pulleyOutline = (g: Groove, teeth: number, outsideRadius: number): Path => wheelOutline(groovePath(g, outsideRadius), teeth);

/**
 * A rack's outline: `teeth` whole teeth up +y along +x, the pitch line at y = 0, the back at y = -`height`. It starts and
 * ends in the middle of a space, so racks set end to end carry on; the first tooth is centred half a pitch from x = 0.
 */
export function rackOutline(module: number, teeth: number, height: number, thinning = 0): Path {
  const p = Math.PI * module, L = teeth * p, floor = -BASIC_RACK.dedendum * module;
  const space = rackSpacePath(module, thinning);
  const segs: PathSeg[] = [];
  for (let i = 0; i <= teeth; i++) {
    const here = movePath(space, 0, [i * p, 0]);
    if (i > 0) segs.push({ id: `tip-${i}`, to: here.from, line: true });
    const all = numbered(here, i + 1); // flank1, root1, bottom, root2, flank2
    if (i === 0) segs.push({ id: "bottom-1", to: [-space.segs[1]!.to[0], floor], line: true }, ...all.slice(3));
    else if (i === teeth) segs.push(...all.slice(0, 2), { id: `bottom-${i + 1}`, to: [L, floor], line: true });
    else segs.push(...all);
  }
  segs.push({ id: "end2", to: [L, -height], line: true }, { id: "back", to: [0, -height], line: true }, { id: "end1", to: [0, floor], line: true });
  return { from: [0, floor], segs };
}

// ---------- Paths ----------

/** A path turned about the origin (rad), then moved. */
export function movePath(p: Path, angle: number, by: Pt = [0, 0]): Path {
  const f = (q: Pt): Pt => { const t = turn(q, angle); return [t[0] + by[0], t[1] + by[1]]; };
  return { from: f(p.from), segs: p.segs.map((s) => ("poles" in s ? { ...s, to: f(s.to), poles: s.poles.map(f) } : "center" in s ? { ...s, to: f(s.to), center: f(s.center) } : { ...s, to: f(s.to) })) };
}

/** A path as points (its start included), curves in steps fine enough to draw. */
export function pathPoints(p: Path, steps = 6): Pt[] {
  const out: Pt[] = [p.from];
  for (const s of p.segs) {
    const a = out.at(-1)!;
    if ("poles" in s) for (let i = 1; i < steps; i++) out.push(onSpline(a, s.poles, s.to, i / steps));
    else if ("center" in s) {
      const r = Math.hypot(a[0] - s.center[0], a[1] - s.center[1]);
      const u = Math.atan2(a[1] - s.center[1], a[0] - s.center[0]);
      let d = Math.atan2(s.to[1] - s.center[1], s.to[0] - s.center[0]) - u;
      while (s.ccw && d <= 0) d += 2 * Math.PI;
      while (!s.ccw && d >= 0) d -= 2 * Math.PI;
      const n = Math.max(1, Math.ceil(Math.abs(d) / (Math.PI / 2) * steps));
      for (let i = 1; i < n; i++) out.push([s.center[0] + r * Math.cos(u + (d * i) / n), s.center[1] + r * Math.sin(u + (d * i) / n)]);
    }
    out.push(s.to);
  }
  return out;
}
