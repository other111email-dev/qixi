/**
 * The drawing check for porting (batch 32 g11, D0509): does a ported page look like the original,
 * with the same proportions, part by part and wire by wire? Plain code, no model, the same answer
 * every time, so "looks the same" is measured (Ben, 2026-12-10: "it could ensure the schematic the
 * agent makes looks pretty much the same, with same proportions, etc not just looks 'similar
 * enough'").
 *
 * The host rasterises the original page (a PDF page or a picture) into an ink bitmap; this module
 * draws the ported page's scene into a bitmap of the same size through the page mapping the agent
 * used (sheet mm = offset + k × original page unit), and compares the two with distance transforms:
 *  - the **score** is the F1 of "port ink near original ink" and "original ink near port ink",
 *    within a small tolerance (0.5 % of the page's width by default);
 *  - each part, label and wire stretch is **off** when less than 60 % of it lies within the larger
 *    tolerance (2 % of the page's width, Ben's "about 2 %"), with the shift that would fit it best;
 *  - original ink with no port ink near it is grouped into **missing** places;
 *  - the **proportions** compare the two drawings' extents and aspect;
 *  - a **difference picture** (palette indices; the host encodes it): both, only in the original,
 *    only in the port.
 * Text is "don't care" both ways: the port's text boxes (references, values, pin names, labels' words)
 * and, for a PDF, the original's text boxes (pdf.js positions) are left out of the score, since
 * fonts never match; where the words are is checked by the parts and labels they belong to.
 *
 * Portable (D0019): no Node, no DOM; plain arrays.
 */
import type { Point } from "@zhinu/core";
import type { Prim } from "./scene.ts";

/** An ink bitmap: 1 = ink, 0 = paper. Row-major, `w × h`. */
export interface Ink {
  w: number;
  h: number;
  data: Uint8Array;
}

/** Where the original's page units (PDF points, picture pixels) land on the sheet: sheet mm = (x, y) + k × page unit. */
export interface PageMapping {
  k: number;
  x: number;
  y: number;
}

/** A box in original page units. */
export interface PageBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CompareOptions {
  /** Bitmap pixels per original page unit (the host rendered the original at this resolution). */
  px: number;
  /** The original's page size, in page units. */
  page: { w: number; h: number };
  /** Off-by tolerance, as a fraction of the page's width (default 0.02). */
  tolerance?: number;
  /** The score's tolerance, as a fraction of the page's width (default 0.005). */
  scoreTolerance?: number;
  /** Text on the original (page units): left out of the score. */
  originalText?: PageBox[];
  /** Places to leave out (page units): a title block, notes the port doesn't carry. */
  ignore?: PageBox[];
  /** What a scene object is called in the report: symbol uuid → "R3", label uuid → "label VIN". */
  names?: Record<string, string>;
  /** Leave out isolated marks no bigger than this (bitmap pixels) on both drawings: letters a picture has no word boxes for. */
  specks?: number;
  /**
   * Parts placed from a library (Zhinü's generic library, KiCad's libraries; D0512, batch 33 g2): their symbol's
   * shape may differ from the drawing's, so each is on when its pins (connection points, sheet mm) and its box
   * land on the drawn ones; the ink inside its box counts as matched when it's on, as missed when it's off. Other parts
   * (traced symbols) are scored by ink.
   */
  library?: { uuid: string; pins: Point[] }[];
  /**
   * The port's notes sketched on the sheet (sheet mm boxes; ported notes, D0512): text, so not scored by shape;
   * the original's ink under them is covered (not missing), and a note with no ink of the original under it is off.
   */
  notes?: { box: { x0: number; y0: number; x1: number; y1: number }; text: string }[];
}

export interface OffItem {
  /** "R3", "label VIN", "wire (50.8, 30.48)–(76.2, 30.48)". */
  what: string;
  kind: "part" | "label" | "wire" | "other" | "note";
  /** Library parts (D0512): checked by pins and box, not by ink. */
  library?: { pinsOn: number; pins: number; boxOn: boolean };
  /** Share of it that lies on the original's ink, within the tolerance (0..1). */
  match: number;
  /** Where it is on the sheet (mm): its centre. */
  at: Point;
  /** The move (sheet mm) that would fit it best, if one within 15 % of the page's width does clearly better. */
  move?: Point;
}

export interface MissingPlace {
  /** Sheet mm (through the mapping): the box of original ink with nothing of the port near it. */
  box: { x: number; y: number; w: number; h: number };
  /** Also as fractions of the original page (0..1), for looking at it there. */
  page: { x: number; y: number; w: number; h: number };
  /** Pixels of ink in it (how much is missing). */
  ink: number;
}

export interface CompareResult {
  /** 0..1: the F1 of the two coverages, within the score tolerance. */
  score: number;
  /** Share of the port's ink that lies on the original's. */
  portOnOriginal: number;
  /** Share of the original's ink that the port covers. */
  originalCovered: number;
  /** The tolerances used, in sheet mm. */
  toleranceMm: number;
  scoreToleranceMm: number;
  /** Parts, labels and wire stretches checked, and those off. */
  checked: number;
  /** Of those, library parts checked by their pins and box (D0512), and ported notes checked by place. */
  libraryParts: number;
  notes: number;
  off: OffItem[];
  missing: MissingPlace[];
  proportions: {
    agree: boolean;
    /** Width and height of each drawing's ink, in sheet mm. */
    original: { w: number; h: number };
    port: { w: number; h: number };
    /** port / original, for width and height. */
    ratio: { w: number; h: number };
    /** A move of the whole port (sheet mm) that fits better, if any. */
    shift?: Point;
  };
  /** The difference picture, palette indices (DIFF_PALETTE), w × h. */
  diff: { w: number; h: number; data: Uint8Array };
}

/** Palette of the difference picture: paper, both, only the original (missing), only the port (off), don't care. */
export const DIFF_PALETTE: [number, number, number][] = [
  [255, 255, 255],
  [70, 70, 70],
  [220, 40, 40],
  [40, 90, 230],
  [225, 225, 225],
];

const OFF_SHARE = 0.6;

// ---------- drawing the port ----------

interface Sampled {
  /** Pixel positions (x, y pairs) along it. */
  pts: number[];
  what: string;
  kind: OffItem["kind"];
  at: Point;
}

/** Points along a polyline every ~1 px. */
function sampleLine(pts: Point[], closed: boolean, out: number[]) {
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
    for (let s = 0; s <= steps; s++) out.push(a.x + ((b.x - a.x) * s) / steps, a.y + ((b.y - a.y) * s) / steps);
  }
}

function sampleArc(c: Point, r: number, a0: number, a1: number, out: number[]) {
  let span = a1 - a0;
  if (span <= 0) span += Math.PI * 2;
  const steps = Math.max(4, Math.ceil(r * span));
  for (let s = 0; s <= steps; s++) {
    const a = a0 + (span * s) / steps;
    out.push(c.x + r * Math.cos(a), c.y + r * Math.sin(a));
  }
}

function bezier(p: Point[], t: number): Point {
  const [a, b, c, d] = [p[0]!, p[1] ?? p[0]!, p[2] ?? p[1] ?? p[0]!, p[3] ?? p[2] ?? p[0]!];
  const u = 1 - t;
  return { x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x, y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y };
}

const TEXT_ROLES = new Set(["reference", "value", "field", "pinName", "pinNumber", "sheetName", "sheetFile"]);

/** A text primitive's box, in sheet mm (the scene's rough text width). */
function textBox(p: Extract<Prim, { t: "text" }>): { x0: number; y0: number; x1: number; y1: number } {
  const w = p.text.length * p.size * 0.72, h = p.size * 1.2;
  const along = p.angle === 90;
  const [bw, bh] = along ? [h, w] : [w, h];
  // Anchor: h left/center/right along the reading direction, v top/center/bottom across it.
  let x0 = p.at.x, y0 = p.at.y;
  const hOff = p.h === "left" ? 0 : p.h === "right" ? -1 : -0.5;
  const vOff = p.v === "top" ? 0 : p.v === "bottom" ? -1 : -0.5;
  if (!along) (x0 += hOff * bw), (y0 += vOff * bh);
  else (y0 -= (1 + hOff) * bh), (x0 += vOff * bw);
  return { x0, y0, x1: x0 + bw, y1: y0 + bh };
}

function objectOf(p: Prim, names: Record<string, string>): { key: string; what: string; kind: OffItem["kind"] } | undefined {
  const r = p.inner?.ref ?? p.ref;
  if (!r) return undefined;
  if (r.kind === "symbol" || r.kind === "pin") return { key: `s:${r.id}`, what: names[r.id] ?? "a part", kind: "part" };
  if (r.kind === "label") return { key: `l:${r.id}`, what: names[r.id] ?? "a label", kind: "label" };
  if (r.kind === "sheet" || r.kind === "sheetPin") return { key: `h:${r.id}`, what: names[r.id] ?? "a sheet box", kind: "other" };
  return undefined;
}

// ---------- distance transform (two-pass chamfer 3-4, in pixels) ----------

function distance(mask: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e9;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = mask[i] ? 0 : INF;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let v = d[i]!;
      if (v === 0) continue;
      if (x > 0) v = Math.min(v, d[i - 1]! + 3);
      if (y > 0) {
        v = Math.min(v, d[i - w]! + 3);
        if (x > 0) v = Math.min(v, d[i - w - 1]! + 4);
        if (x < w - 1) v = Math.min(v, d[i - w + 1]! + 4);
      }
      d[i] = v;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      let v = d[i]!;
      if (v === 0) continue;
      if (x < w - 1) v = Math.min(v, d[i + 1]! + 3);
      if (y < h - 1) {
        v = Math.min(v, d[i + w]! + 3);
        if (x < w - 1) v = Math.min(v, d[i + w + 1]! + 4);
        if (x > 0) v = Math.min(v, d[i + w - 1]! + 4);
      }
      d[i] = v;
    }
  }
  for (let i = 0; i < d.length; i++) d[i] = d[i]! / 3;
  return d;
}

// ---------- the comparison ----------

/**
 * Compare a ported page (its scene's primitives, sheet mm) with the original's ink bitmap.
 * `map` is the agent's page mapping; `opts.px` how many bitmap pixels one page unit is.
 */
export function compareToOriginal(prims: Prim[], ink: Ink, map: PageMapping, opts: CompareOptions): CompareResult {
  const { w, h } = ink;
  const names = opts.names ?? {};
  const pxPerMm = opts.px / map.k;
  /** Sheet mm → bitmap px. */
  const toPx = (q: Point): Point => ({ x: ((q.x - map.x) / map.k) * opts.px, y: ((q.y - map.y) / map.k) * opts.px });
  const toMm = (x: number, y: number): Point => ({ x: map.x + (x / opts.px) * map.k, y: map.y + (y / opts.px) * map.k });
  const pageWpx = opts.page.w * opts.px;
  const tolPx = Math.max(1.5, (opts.tolerance ?? 0.02) * pageWpx);
  const scoreTolPx = Math.max(1.5, (opts.scoreTolerance ?? 0.005) * pageWpx);

  // Don't-care: text both ways, and places the agent left out.
  const care = new Uint8Array(w * h).fill(1);
  const clear = (x0: number, y0: number, x1: number, y1: number) => {
    const a = Math.max(0, Math.floor(Math.min(x0, x1))), b = Math.min(w - 1, Math.ceil(Math.max(x0, x1)));
    const c = Math.max(0, Math.floor(Math.min(y0, y1))), e = Math.min(h - 1, Math.ceil(Math.max(y0, y1)));
    for (let y = c; y <= e; y++) care.fill(0, y * w + a, y * w + b + 1);
  };
  for (const b of [...(opts.originalText ?? []), ...(opts.ignore ?? [])]) clear(b.x * opts.px, b.y * opts.px, (b.x + b.w) * opts.px, (b.y + b.h) * opts.px);
  // Ported notes (D0512) are words: like text, they cover the original's ink where they stand.
  const noteBoxes = (opts.notes ?? []).map((n) => {
    const a = toPx({ x: n.box.x0, y: n.box.y0 }), c = toPx({ x: n.box.x1, y: n.box.y1 });
    return { text: n.text, x0: Math.min(a.x, c.x), y0: Math.min(a.y, c.y), x1: Math.max(a.x, c.x), y1: Math.max(a.y, c.y) };
  });

  // The port: every non-text primitive sampled into pixels, grouped by the object it draws.
  const port = new Uint8Array(w * h);
  const objects = new Map<string, Sampled>();
  const wires: Sampled[] = [];
  for (const p of prims) {
    if (p.role === "paper") continue;
    if (p.t === "text") {
      if (TEXT_ROLES.has(p.role) || p.role === "label" || p.role === "globalLabel" || p.role === "hierLabel" || p.role === "note" || p.role === "sheetPin") {
        const b = textBox(p), a = toPx({ x: b.x0, y: b.y0 }), c = toPx({ x: b.x1, y: b.y1 });
        clear(a.x - 1, a.y - 1, c.x + 1, c.y + 1);
      }
      continue;
    }
    const pts: number[] = [];
    if (p.t === "line") sampleLine(p.pts.map(toPx), !!p.closed, pts);
    else if (p.t === "bezier") sampleLine(Array.from({ length: 17 }, (_, i) => toPx(bezier(p.pts, i / 16))), false, pts);
    else if (p.t === "circle") {
      const c = toPx(p.c), r = p.r * pxPerMm;
      sampleArc(c, r, 0, Math.PI * 2, pts);
      if (p.fill) for (let rr = r - 1; rr > 0; rr -= 1) sampleArc(c, rr, 0, Math.PI * 2, pts);
    } else if (p.t === "arc") {
      // Arc angles are in sheet coordinates; the mapping only scales and moves, so they stay.
      sampleArc(toPx(p.c), p.r * pxPerMm, p.ccw ? p.a1 : p.a0, p.ccw ? p.a0 : p.a1, pts);
    }
    // A plus three pixels wide, as a plotted line is: a one-pixel line breaks into specks at its joins.
    for (let i = 0; i < pts.length; i += 2) {
      const x = Math.round(pts[i]!), y = Math.round(pts[i + 1]!);
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const X = x + dx, Y = y + dy;
        if (X >= 0 && Y >= 0 && X < w && Y < h) port[Y * w + X] = 1;
      }
    }
    if ((p.role === "wire" || p.role === "bus") && p.t === "line" && !p.inner) {
      const a = p.pts[0]!, b = p.pts[p.pts.length - 1]!;
      const f = (n: number) => Math.round(n * 100) / 100;
      wires.push({ pts, what: `${p.role} (${f(a.x)}, ${f(a.y)})–(${f(b.x)}, ${f(b.y)})`, kind: "wire", at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } });
      continue;
    }
    const o = objectOf(p, names);
    if (!o) continue;
    const s = objects.get(o.key) ?? { pts: [], what: o.what, kind: o.kind, at: { x: 0, y: 0 } };
    for (const v of pts) s.pts.push(v);
    objects.set(o.key, s);
  }
  for (const s of objects.values()) {
    let sx = 0, sy = 0;
    for (let i = 0; i < s.pts.length; i += 2) (sx += s.pts[i]!), (sy += s.pts[i + 1]!);
    const n = Math.max(1, s.pts.length / 2);
    s.at = toMm(sx / n, sy / n);
  }

  const orig = new Uint8Array(w * h);
  for (let i = 0; i < orig.length; i++) orig[i] = ink.data[i]! && care[i]! ? 1 : 0;
  const portCare = new Uint8Array(w * h);
  for (let i = 0; i < port.length; i++) portCare[i] = port[i]! && care[i]! ? 1 : 0;
  // Letters a picture has no word boxes for, and other specks, are left out of both alike.
  if (opts.specks) for (const m of [orig, portCare]) for (const i of specks(m, w, h, opts.specks)) (m[i] = 0), (care[i] = 0);

  // Notes: is there any of the original's ink under each (grown by the tolerance)? Then leave it out of both.
  const notesOff: OffItem[] = [];
  const inkIn = (x0: number, y0: number, x1: number, y1: number, m: Uint8Array) => {
    const a = Math.max(0, Math.floor(x0)), b = Math.min(w - 1, Math.ceil(x1)), c = Math.max(0, Math.floor(y0)), e = Math.min(h - 1, Math.ceil(y1));
    let n = 0, bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (let y = c; y <= e; y++) for (let x = a; x <= b; x++) if (m[y * w + x]) (n++, (bx0 = Math.min(bx0, x)), (by0 = Math.min(by0, y)), (bx1 = Math.max(bx1, x)), (by1 = Math.max(by1, y)));
    return { n, box: n ? { x0: bx0, y0: by0, x1: bx1, y1: by1 } : undefined };
  };
  const rr = (n: number) => Math.round(n * 100) / 100;
  for (const nb of noteBoxes) {
    // Under the note itself: the original's own words there are covered (unless they are a PDF's word boxes, already left out).
    const under = inkIn(nb.x0 - tolPx, nb.y0 - tolPx, nb.x1 + tolPx, nb.y1 + tolPx, ink.data);
    if (!under.n) {
      const at = toMm((nb.x0 + nb.x1) / 2, (nb.y0 + nb.y1) / 2);
      notesOff.push({ what: `note "${nb.text.length > 30 ? `${nb.text.slice(0, 30)}…` : nb.text}"`, kind: "note", match: 0, at: { x: rr(at.x), y: rr(at.y) } });
    }
    // Words never match letter for letter: the note covers the original's ink within the tolerance around it.
    clear(nb.x0 - tolPx, nb.y0 - tolPx, nb.x1 + tolPx, nb.y1 + tolPx);
  }
  for (let i = 0; i < orig.length; i++) if (!care[i]) (orig[i] = 0), (portCare[i] = 0);

  // The proportions look at the whole drawing, library parts included.
  const origAll = orig.slice(), portAll = portCare.slice();

  // Library parts (D0512): pins on the drawn ones and the box on the drawn part's; then their box isn't scored.
  const libraryOff: OffItem[] = [];
  const libraryKeys = new Set<string>();
  /** Library parts' boxes in the score: 1 = the part is on, its ink there counts as matched both ways; 2 = off, as missed. */
  const forced = new Uint8Array(w * h);
  if (opts.library?.length) {
    const dRaw = distance(orig, w, h);
    for (const lp of opts.library) {
      const key = `s:${lp.uuid}`;
      const obj = objects.get(key);
      if (!obj || !obj.pts.length) continue;
      libraryKeys.add(key);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < obj.pts.length; i += 2) (x0 = Math.min(x0, obj.pts[i]!)), (x1 = Math.max(x1, obj.pts[i]!)), (y0 = Math.min(y0, obj.pts[i + 1]!)), (y1 = Math.max(y1, obj.pts[i + 1]!));
      const pins = lp.pins.map(toPx);
      const near = (p: Point, dx: number, dy: number, tol: number) => {
        const x = Math.round(p.x + dx), y = Math.round(p.y + dy);
        return x >= 0 && y >= 0 && x < w && y < h && dRaw[y * w + x]! <= tol;
      };
      const pinsOn = pins.filter((p) => near(p, 0, 0, tolPx)).length;
      const drawn = inkIn(x0 - tolPx, y0 - tolPx, x1 + tolPx, y1 + tolPx, orig).box;
      const slack = 1.5 * tolPx;
      const boxOn = !!drawn && Math.abs(drawn.x0 - x0) <= slack && Math.abs(drawn.x1 - x1) <= slack && Math.abs(drawn.y0 - y0) <= slack && Math.abs(drawn.y1 - y1) <= slack;
      if (pinsOn < pins.length || !boxOn) {
        // The move that puts most pins on the drawing (within 15 % of the page's width), if one does better.
        let best = pinsOn, at: Point | undefined;
        const reach = 0.15 * pageWpx, step = Math.max(1, scoreTolPx);
        for (let dy = -reach; dy <= reach; dy += step) for (let dx = -reach; dx <= reach; dx += step) {
          const n = pins.filter((p) => near(p, dx, dy, scoreTolPx)).length;
          if (n > best || (n === best && at && Math.hypot(dx, dy) < Math.hypot(at.x, at.y))) (best = n), (at = { x: dx, y: dy });
        }
        const what = `${obj.what} (library part: ${pinsOn} of ${pins.length} pins on the drawn ones${boxOn ? "" : drawn ? ", its box isn't the drawn part's" : ", nothing drawn there"})`;
        const r = (n: number) => Math.round(((n / opts.px) * map.k) * 100) / 100;
        libraryOff.push({ what, kind: "part", match: Math.round((pins.length ? pinsOn / pins.length : 0) * (boxOn ? 1 : 0.5) * 100) / 100, at: { x: rr(obj.at.x), y: rr(obj.at.y) }, library: { pinsOn, pins: pins.length, boxOn }, ...(at && best > pinsOn ? { move: { x: r(at.x), y: r(at.y) } } : {}) });
      }
      // Its shape isn't scored: its box counts as matched when the part is on, as missed when it's off, and it
      // is left out of the distances so it doesn't help or hurt its neighbours.
      const on = pinsOn === pins.length && boxOn;
      {
        const a = Math.max(0, Math.floor(x0 - scoreTolPx)), b = Math.min(w - 1, Math.ceil(x1 + scoreTolPx));
        const c = Math.max(0, Math.floor(y0 - scoreTolPx)), e = Math.min(h - 1, Math.ceil(y1 + scoreTolPx));
        for (let y = c; y <= e; y++) for (let x = a; x <= b; x++) if (care[y * w + x]) forced[y * w + x] = on ? 1 : 2;
      }
      clear(x0 - scoreTolPx, y0 - scoreTolPx, x1 + scoreTolPx, y1 + scoreTolPx);
    }
    for (let i = 0; i < orig.length; i++) if (!care[i]) (orig[i] = 0), (portCare[i] = 0);
  }
  const dO = distance(orig, w, h);
  const dP = distance(portCare, w, h);

  let pN = 0, pHit = 0, oN = 0, oHit = 0;
  const diff = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (forced[i]) {
      const hit = forced[i] === 1;
      if (portAll[i]) (pN++, hit && pHit++);
      if (origAll[i]) (oN++, hit && oHit++);
      diff[i] = origAll[i] || portAll[i] ? (hit ? 1 : origAll[i] ? 2 : 3) : 0;
      continue;
    }
    if (portCare[i]) {
      pN++;
      if (dO[i]! <= scoreTolPx) pHit++;
    }
    if (orig[i]) {
      oN++;
      if (dP[i]! <= scoreTolPx) oHit++;
    }
    diff[i] = !care[i] ? (port[i] || ink.data[i] ? 4 : 0) : orig[i] && portCare[i] ? 1 : orig[i] ? (dP[i]! <= scoreTolPx ? 1 : 2) : portCare[i] ? (dO[i]! <= scoreTolPx ? 1 : 3) : 0;
  }
  const precision = pN ? pHit / pN : 0, recall = oN ? oHit / oN : 0;
  const score = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  // Each object: share of its pixels within the tolerance; if off, the move that fits it best.
  const share = (pts: number[], dx: number, dy: number, tol: number) => {
    let n = 0, hit = 0;
    for (let i = 0; i < pts.length; i += 2) {
      const x = Math.round(pts[i]! + dx), y = Math.round(pts[i + 1]! + dy);
      if (x < 0 || y < 0 || x >= w || y >= h || !care[y * w + x]) continue;
      n++;
      if (dO[y * w + x]! <= tol) hit++;
    }
    return n ? hit / n : 1;
  };
  /** The move (within 15 % of the page's width) that puts most of it on the original: coarse, then fine. */
  const bestMove = (pts: number[]): Point | undefined => {
    // A thin sample keeps this cheap for big parts.
    const thin: number[] = [];
    const every = Math.max(1, Math.floor(pts.length / 2 / 400));
    for (let i = 0; i < pts.length; i += 2 * every) thin.push(pts[i]!, pts[i + 1]!);
    /** How well it fits moved by (dx, dy): its share on the original, less a little for how far its pixels are from it (so the closest fit wins among equal shares). */
    const fit = (dx: number, dy: number) => {
      let n = 0, hit = 0, dist = 0;
      for (let i = 0; i < thin.length; i += 2) {
        const x = Math.round(thin[i]! + dx), y = Math.round(thin[i + 1]! + dy);
        if (x < 0 || y < 0 || x >= w || y >= h || !care[y * w + x]) continue;
        const d = dO[y * w + x]!;
        n++;
        if (d <= scoreTolPx) hit++;
        dist += Math.min(d, 3 * scoreTolPx);
      }
      return n ? hit / n - (0.05 * dist) / n / (3 * scoreTolPx) : 0;
    };
    let best = fit(0, 0), at: Point | undefined;
    const start = best;
    const search = (cx: number, cy: number, reach: number, step: number) => {
      for (let dy = cy - reach; dy <= cy + reach + 1e-9; dy += step) {
        for (let dx = cx - reach; dx <= cx + reach + 1e-9; dx += step) {
          const s = fit(dx, dy);
          if (s > best + 1e-9) (best = s), (at = { x: dx, y: dy });
        }
      }
    };
    const reach = 0.15 * pageWpx, coarse = Math.max(1, scoreTolPx);
    search(0, 0, reach, coarse);
    if (at) search(at.x, at.y, coarse, Math.max(0.5, coarse / 4));
    if (!at || best < start + 0.15) return undefined;
    const r = (n: number) => Math.round(((n / opts.px) * map.k) * 100) / 100;
    return { x: r(at.x), y: r(at.y) };
  };
  const traced = [...objects.entries()].filter(([k]) => !libraryKeys.has(k)).map(([, v]) => v);
  const checkedItems = [...traced, ...wires].filter((s) => s.pts.length);
  const off: OffItem[] = [...libraryOff, ...notesOff];
  for (const s of checkedItems) {
    const m = share(s.pts, 0, 0, tolPx);
    if (m >= OFF_SHARE) continue;
    const r = (n: number) => Math.round(n * 100) / 100;
    const move = bestMove(s.pts);
    off.push({ what: s.what, kind: s.kind, match: Math.round(m * 100) / 100, at: { x: r(s.at.x), y: r(s.at.y) }, ...(move ? { move } : {}) });
  }
  off.sort((a, b) => a.match - b.match);

  // Missing: original ink far from any port ink, grouped on a coarse grid.
  const cell = Math.max(2, Math.round(tolPx));
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
  const grid = new Uint32Array(gw * gh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (orig[i] && dP[i]! > tolPx) grid[Math.floor(y / cell) * gw + Math.floor(x / cell)]!++;
  }
  const seen = new Uint8Array(gw * gh);
  const missing: MissingPlace[] = [];
  const minInk = Math.max(4, cell); // a speck isn't a missing thing
  for (let g = 0; g < grid.length; g++) {
    if (!grid[g] || seen[g]) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, total = 0;
    const stack = [g];
    seen[g] = 1;
    while (stack.length) {
      const c = stack.pop()!, cx = c % gw, cy = (c - cx) / gw;
      total += grid[c]!;
      (x0 = Math.min(x0, cx)), (y0 = Math.min(y0, cy)), (x1 = Math.max(x1, cx)), (y1 = Math.max(y1, cy));
      for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]] as const) {
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
        const n = ny * gw + nx;
        if (grid[n] && !seen[n]) (seen[n] = 1), stack.push(n);
      }
    }
    if (total < minInk) continue;
    const a = toMm(x0 * cell, y0 * cell), b = toMm((x1 + 1) * cell, (y1 + 1) * cell);
    const r = (n: number) => Math.round(n * 100) / 100;
    const pw = opts.page.w * opts.px, ph = opts.page.h * opts.px;
    missing.push({
      box: { x: r(a.x), y: r(a.y), w: r(b.x - a.x), h: r(b.y - a.y) },
      page: { x: r((x0 * cell) / pw), y: r((y0 * cell) / ph), w: r(((x1 - x0 + 1) * cell) / pw), h: r(((y1 - y0 + 1) * cell) / ph) },
      ink: total,
    });
  }
  missing.sort((a, b) => b.ink - a.ink);

  // Proportions: each drawing's ink extent (robust: 1st..99th percentile of ink columns and rows).
  const extent = (m: Uint8Array) => {
    const cols = new Uint32Array(w), rows = new Uint32Array(h);
    let n = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) (cols[x]!++, rows[y]!++, n++);
    const pct = (a: Uint32Array, q: number) => {
      let acc = 0;
      for (let i = 0; i < a.length; i++) if ((acc += a[i]!) >= q * n) return i;
      return a.length - 1;
    };
    return n ? { x0: pct(cols, 0.01), x1: pct(cols, 0.99), y0: pct(rows, 0.01), y1: pct(rows, 0.99) } : undefined;
  };
  const eo = extent(origAll), ep = extent(portAll);
  const mm = (n: number) => Math.round(((n / opts.px) * map.k) * 10) / 10;
  const ow = eo ? mm(eo.x1 - eo.x0) : 0, oh = eo ? mm(eo.y1 - eo.y0) : 0;
  const qw = ep ? mm(ep.x1 - ep.x0) : 0, qh = ep ? mm(ep.y1 - ep.y0) : 0;
  const ratio = { w: ow ? Math.round((qw / ow) * 1000) / 1000 : 0, h: oh ? Math.round((qh / oh) * 1000) / 1000 : 0 };
  const agree = Math.abs(ratio.w - 1) <= 0.05 && Math.abs(ratio.h - 1) <= 0.05;
  // The whole port moved: compare the extents' centres.
  let shift: Point | undefined;
  if (eo && ep) {
    const dx = mm((eo.x0 + eo.x1) / 2 - (ep.x0 + ep.x1) / 2), dy = mm((eo.y0 + eo.y1) / 2 - (ep.y0 + ep.y1) / 2);
    const tolMm = (tolPx / opts.px) * map.k;
    if (Math.hypot(dx, dy) > tolMm / 2) shift = { x: dx, y: dy };
  }

  return {
    score: Math.round(score * 1000) / 1000,
    portOnOriginal: Math.round(precision * 1000) / 1000,
    originalCovered: Math.round(recall * 1000) / 1000,
    toleranceMm: Math.round((tolPx / opts.px) * map.k * 100) / 100,
    scoreToleranceMm: Math.round((scoreTolPx / opts.px) * map.k * 100) / 100,
    checked: checkedItems.length + libraryKeys.size + noteBoxes.length,
    libraryParts: libraryKeys.size,
    notes: noteBoxes.length,
    off,
    missing,
    proportions: { agree, original: { w: ow, h: oh }, port: { w: qw, h: qh }, ratio, ...(shift ? { shift } : {}) },
    diff: { w, h, data: diff },
  };
}

// ---------- ink from pixels, straightening ----------

/**
 * Ink from RGBA pixels. A rendered PDF (`clean`): dark enough is ink (light fills, such as KiCad's
 * pale yellow part bodies, aren't). A photo or scan: darker than its neighbourhood (uneven light).
 */
export function inkFromRgba(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number, clean: boolean): Ink {
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = rgba[i * 4 + 3]! / 255;
    // Transparent is paper (white).
    lum[i] = 255 * (1 - a) + a * (0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!);
  }
  const data = new Uint8Array(w * h);
  if (clean) {
    // Clearly not paper: a hairline (OrCAD, Altium plots) comes out light pink or pale blue once anti-aliased,
    // and must stay one unbroken line. KiCad's pale yellow body fill (255, 255, 194, luminance 248) and its
    // off-white paper aren't ink.
    for (let i = 0; i < w * h; i++) {
      const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!, a = rgba[i * 4 + 3]!;
      const chroma = a > 128 ? Math.max(r, g, b) - Math.min(r, g, b) : 0;
      data[i] = lum[i]! < 225 || (chroma > 40 && lum[i]! < 240) ? 1 : 0;
    }
    return { w, h, data };
  }
  // Mean over a window (integral image), ink when clearly darker than it.
  const r = Math.max(7, Math.round(Math.min(w, h) / 60));
  const sum = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += lum[y * w + x]!;
      sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1]! + row;
    }
  }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const s = sum[y1 * (w + 1) + x1]! - sum[y0 * (w + 1) + x1]! - sum[y1 * (w + 1) + x0]! + sum[y0 * (w + 1) + x0]!;
      const mean = s / ((x1 - x0) * (y1 - y0));
      const v = lum[y * w + x]!;
      data[y * w + x] = v < mean * 0.8 && v < 200 ? 1 : 0;
    }
  }
  return { w, h, data };
}

/**
 * How far a photo or scan is turned (degrees, within ±8): the angle at which the ink's rows are
 * most uneven (lines line up with rows), found on a thinned sample. 0 for a straight page.
 */
export function skewAngle(ink: Ink): number {
  const pts: number[] = [];
  const step = Math.max(1, Math.floor(Math.sqrt((ink.w * ink.h) / 250_000)));
  for (let y = 0; y < ink.h; y += step) for (let x = 0; x < ink.w; x += step) if (ink.data[y * ink.w + x]) pts.push(x, y);
  if (pts.length < 200) return 0;
  const score = (deg: number) => {
    const a = (deg * Math.PI) / 180, s = Math.sin(a), c = Math.cos(a);
    const bins = new Map<number, number>();
    for (let i = 0; i < pts.length; i += 2) {
      const b = Math.round((pts[i + 1]! * c - pts[i]! * s) / step);
      bins.set(b, (bins.get(b) ?? 0) + 1);
    }
    let v = 0;
    for (const n of bins.values()) v += n * n;
    return v;
  };
  let best = 0, bestScore = score(0);
  for (let d = -8; d <= 8; d += 0.5) {
    const s = score(d);
    if (s > bestScore * 1.0001) (best = d), (bestScore = s);
  }
  for (let d = best - 0.5; d <= best + 0.5; d += 0.1) {
    const s = score(d);
    if (s > bestScore * 1.0001) (best = d), (bestScore = s);
  }
  const r = Math.round(best * 10) / 10;
  return Math.abs(r) < 0.2 ? 0 : r;
}

/**
 * Leave out a drawing frame: ink that joins into one piece spanning most of the page both ways and runs
 * along all four sides (a border with its zone ticks), near those sides, and what of it is left in the
 * bottom-right corner (a title block joined to the border, as KiCad draws it). A circuit's own long lines
 * (a ground rail) span one way only, and a circuit touching the border elsewhere keeps its inside. A title
 * block apart from the border stays: leave it out with `ignore`. Returns a new bitmap and whether a frame was found.
 */
export function dropFrame(ink: Ink): { ink: Ink; frame: boolean } {
  const { w, h, data } = ink;
  const label = new Int32Array(w * h).fill(-1);
  const out = new Uint8Array(data);
  let frame = false;
  const stack: number[] = [];
  for (let s = 0; s < w * h; s++) {
    if (!data[s] || label[s]! >= 0) continue;
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    const members: number[] = [];
    stack.push(s);
    label[s] = s;
    while (stack.length) {
      const i = stack.pop()!, x = i % w, y = (i - x) / w;
      members.push(i);
      (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const n = ny * w + nx;
        if (data[n] && label[n]! < 0) (label[n] = s), stack.push(n);
      }
    }
    if (x1 - x0 > 0.8 * w && y1 - y0 > 0.8 * h && hugsItsBox(members, w, x0, y0, x1, y1)) {
      frame = true;
      // Along its edges; and what is left of it in the bottom-right corner, a title block joined to the border.
      // The rest stays: a circuit drawn touching the border (Altium's connector block on it) isn't the frame.
      const band = Math.max(2, Math.round(0.02 * Math.max(x1 - x0, y1 - y0)));
      const inner: number[] = [];
      for (const i of members) {
        const x = i % w, y = (i - x) / w;
        if (x - x0 <= band || x1 - x <= band || y - y0 <= band || y1 - y <= band) out[i] = 0;
        else inner.push(i);
      }
      for (const piece of pieces(inner, w)) {
        let px0 = w, py0 = h;
        for (const i of piece) (px0 = Math.min(px0, i % w)), (py0 = Math.min(py0, Math.floor(i / w)));
        if (px0 >= x0 + 0.45 * (x1 - x0) && py0 >= y0 + 0.6 * (y1 - y0)) for (const i of piece) out[i] = 0;
      }
    }
  }
  return { ink: { w, h, data: out }, frame };
}

/** A rectangle's outline: ink along at least 90 % of each side of its box, within a thin band. */
function hugsItsBox(members: number[], w: number, x0: number, y0: number, x1: number, y1: number): boolean {
  const band = Math.max(2, Math.round(0.02 * Math.max(x1 - x0, y1 - y0)));
  const top = new Uint8Array(x1 - x0 + 1), bottom = new Uint8Array(x1 - x0 + 1);
  const left = new Uint8Array(y1 - y0 + 1), right = new Uint8Array(y1 - y0 + 1);
  for (const i of members) {
    const x = i % w, y = (i - x) / w;
    if (y - y0 <= band) top[x - x0] = 1;
    if (y1 - y <= band) bottom[x - x0] = 1;
    if (x - x0 <= band) left[y - y0] = 1;
    if (x1 - x <= band) right[y - y0] = 1;
  }
  const full = (a: Uint8Array) => a.reduce((n, v) => n + v, 0) >= 0.9 * a.length;
  return full(top) && full(bottom) && full(left) && full(right);
}

/** A straight stroke found on a page, in bitmap pixels: horizontal or vertical, from (x0, y0) to (x1, y1). */
export interface Stroke {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * The straight horizontal and vertical strokes on an ink bitmap, and the filled dots (junctions), for porting
 * exactly as drawn (D0509): wires and box edges come out with their ends, to the pixel, so the agent places
 * them from numbers rather than by eye. A stroke is a band of runs at least `minLen` long, no thicker than
 * `maxThick`; a dot is a filled blob about `dot` across (a junction), not a filled body.
 */
export function findStrokes(ink: Ink, opts: { minLen: number; maxThick: number; dot: number }): { strokes: Stroke[]; dots: { x: number; y: number }[] } {
  const { w, h, data } = ink;
  const at = (x: number, y: number) => data[y * w + x]!;
  const strokes: Stroke[] = [];
  // One direction at a time: `along` runs, bands across consecutive lines.
  const scan = (horizontal: boolean) => {
    const L = horizontal ? h : w, A = horizontal ? w : h;
    let open: { a0: number; a1: number; first: number; last: number }[] = [];
    const close = (b: { a0: number; a1: number; first: number; last: number }) => {
      if (b.last - b.first + 1 > opts.maxThick) return;
      const mid = (b.first + b.last) / 2;
      strokes.push(horizontal ? { x0: b.a0, y0: mid, x1: b.a1, y1: mid } : { x0: mid, y0: b.a0, x1: mid, y1: b.a1 });
    };
    for (let l = 0; l <= L; l++) {
      const runs: [number, number][] = [];
      if (l < L) {
        let s = -1;
        for (let a = 0; a <= A; a++) {
          const v = a < A && (horizontal ? at(a, l) : at(l, a));
          if (v && s < 0) s = a;
          else if (!v && s >= 0) {
            if (a - s >= opts.minLen) runs.push([s, a - 1]);
            s = -1;
          }
        }
      }
      const next: typeof open = [];
      const used = new Set<number>();
      for (const b of open) {
        // The run on this line that continues the band: about the same stretch (a junction dot's short run
        // under a long wire doesn't continue it, or the wire would come out too thick and be dropped).
        const i = runs.findIndex(([s, e], k) => !used.has(k) && Math.min(e, b.a1) - Math.max(s, b.a0) >= 0.7 * Math.max(e - s, b.a1 - b.a0));
        if (i < 0) {
          close(b);
          continue;
        }
        used.add(i);
        const [s, e] = runs[i]!;
        next.push({ a0: Math.min(b.a0, s), a1: Math.max(b.a1, e), first: b.first, last: l });
      }
      runs.forEach(([s, e], k) => used.has(k) || next.push({ a0: s, a1: e, first: l, last: l }));
      open = next;
    }
  };
  scan(true);
  scan(false);
  // Dots: pixels whose square of side `dot` is all ink, grouped; a group no bigger than ~2 dots across is a junction.
  const side = Math.max(2, Math.round(opts.dot * 0.6));
  const core = new Uint8Array(w * h);
  // Summed-area table of ink for the square test.
  const sum = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += data[y * w + x]!;
      sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1]! + row;
    }
  }
  for (let y = 0; y + side <= h; y++) for (let x = 0; x + side <= w; x++) {
    const s = sum[(y + side) * (w + 1) + x + side]! - sum[y * (w + 1) + x + side]! - sum[(y + side) * (w + 1) + x]! + sum[y * (w + 1) + x]!;
    if (s === side * side) core[(y + (side >> 1)) * w + x + (side >> 1)] = 1;
  }
  const dots: { x: number; y: number }[] = [];
  const seen = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (!core[i] || seen[i]) continue;
    let sx = 0, sy = 0, n = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop()!, x = j % w, y = (j - x) / w;
      (sx += x), (sy += y), n++;
      (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
      for (const k of [j - 1, j + 1, j - w, j + w]) if (k >= 0 && k < w * h && core[k] && !seen[k]) (seen[k] = 1), stack.push(k);
    }
    if (x1 - x0 <= opts.dot * 1.5 && y1 - y0 <= opts.dot * 1.5) dots.push({ x: sx / n, y: sy / n });
  }
  // A junction sits on a stroke (a blob of text doesn't).
  const near = opts.dot;
  const onStroke = (d: { x: number; y: number }) => strokes.some((q) => d.x >= Math.min(q.x0, q.x1) - near && d.x <= Math.max(q.x0, q.x1) + near && d.y >= Math.min(q.y0, q.y1) - near && d.y <= Math.max(q.y0, q.y1) + near);
  return { strokes, dots: dots.filter(onStroke) };
}

/** Pixels of isolated marks (8-connected pieces of ink) no bigger than `max` pixels either way. */
function specks(m: Uint8Array, w: number, h: number, max: number): number[] {
  const seen = new Uint8Array(w * h);
  const out: number[] = [];
  const stack: number[] = [];
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || seen[s]) continue;
    const members: number[] = [];
    let x0 = w, y0 = h, x1 = 0, y1 = 0, big = false;
    stack.push(s);
    seen[s] = 1;
    while (stack.length) {
      const i = stack.pop()!, x = i % w, y = (i - x) / w;
      if (!big) members.push(i);
      (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
      if (x1 - x0 > max || y1 - y0 > max) big = true;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const n = ny * w + nx;
        if (m[n] && !seen[n]) (seen[n] = 1), stack.push(n);
      }
    }
    if (!big) for (const i of members) out.push(i);
  }
  return out;
}

/** The 8-connected pieces of a set of pixels. */
function pieces(pixels: number[], w: number): number[][] {
  const set = new Set(pixels), seen = new Set<number>(), out: number[][] = [];
  for (const s of pixels) {
    if (seen.has(s)) continue;
    const piece: number[] = [], stack = [s];
    seen.add(s);
    while (stack.length) {
      const i = stack.pop()!;
      piece.push(i);
      const x = i % w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if ((dx < 0 && x === 0) || (dx > 0 && x === w - 1)) continue;
        const n = i + dy * w + dx;
        if (set.has(n) && !seen.has(n)) (seen.add(n), stack.push(n));
      }
    }
    out.push(piece);
  }
  return out;
}
