/**
 * Gerber RS-274X reader with X2/X3 attributes (D0065).
 *
 * Written from the Ucamco "Gerber Layer Format Specification" (revision
 * 2024.05; public), not from any GPL code. Section numbers below refer to it.
 * KiCad's gerbview (9.0.8, gerbview/rs274x.cpp, gerbview/rs274d.cpp) was
 * only read to confirm how KiCad's own writer (pcbnew/plotters/GERBER_plotter.cpp,
 * GERBER_PLOTTER) uses the format; nothing is copied.
 *
 * Output is in millimetres in **board coordinates (y down)**: Gerber's y
 * grows upward, so every y is negated on the way out (D0063 conventions).
 * The reader keeps what the board import needs: flashes, draws and arcs,
 * regions, the attribute dictionaries attached to each object, and the
 * aperture shapes. Rendering details that don't affect a viewer model
 * (clear polarity, step-and-repeat, block apertures) are reported as warnings.
 */
import type { Point } from "../model.ts";

/** Attribute dictionary: name (".N", ".AperFunction", …) → fields. */
export type Attributes = Record<string, string[]>;

export interface Aperture {
  code: number;
  /** "C", "R", "O", "P" or a macro name. */
  template: string;
  params: number[];
  /** Aperture attributes (%TA) in force when it was defined (§5.2). */
  attrs: Attributes;
  /** Dark outline(s) of the flashed shape, centred on the flash point, mm, y up (Gerber frame). */
  outlines: Point[][];
}

export type GerberObject =
  | { kind: "flash"; at: Point; aperture: Aperture; attrs: Attributes; rotation: number; dark: boolean }
  | { kind: "draw"; a: Point; b: Point; mid?: Point; aperture: Aperture; attrs: Attributes; dark: boolean }
  | { kind: "region"; contours: Point[][]; attrs: Attributes; dark: boolean };

export interface GerberImage {
  /** File attributes (%TF, §5.6), e.g. FileFunction → ["Copper","L1","Top"]. */
  fileAttrs: Attributes;
  objects: GerberObject[];
  warnings: string[];
}

const INCH = 25.4;

/** Split into commands: extended `%…%` blocks and `*`-terminated words (§3.3). */
function* commands(text: string): Generator<{ extended: boolean; body: string }> {
  let i = 0;
  const n = text.length;
  let nextPct = -1; // cached position of the next '%' at or after i
  while (i < n) {
    const c = text[i]!;
    if (c === "%") {
      const end = text.indexOf("%", i + 1);
      if (end < 0) return;
      yield { extended: true, body: text.slice(i + 1, end).replace(/[\r\n]/g, "") };
      i = end + 1;
    } else if (c === "\n" || c === "\r" || c === " " || c === "\t") {
      i++;
    } else {
      let end = text.indexOf("*", i);
      if (end < 0) end = n;
      // A word can't contain '%': a missing '*' before an extended block.
      if (nextPct < i) {
        nextPct = text.indexOf("%", i);
        if (nextPct < 0) nextPct = n;
      }
      const pct = nextPct < n ? nextPct : -1;
      if (pct >= 0 && pct < end) end = pct;
      yield { extended: false, body: text.slice(i, end).replace(/[\r\n]/g, "") };
      i = end === pct ? end : end + 1;
    }
  }
}

/** Attribute values: comma separated, with \uXXXX escapes (§5.1). */
function attrFields(s: string): [string, string[]] {
  const parts = s.split(",").map((p) => p.replace(/\\u([0-9a-fA-F]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))));
  return [parts[0]!, parts.slice(1)];
}

// ---------- aperture macros (§4.5) ----------

type Expr = (vars: Map<number, number>) => number;

/** Macro arithmetic: + - x / ( ), $n variables, unary minus (§4.5.4.2). */
function parseExpr(src: string): Expr {
  const s = src.replace(/\s+/g, "");
  let i = 0;
  const primary = (): Expr => {
    const c = s[i];
    if (c === "(") {
      i++;
      const e = sum();
      i++; // ')'
      return e;
    }
    if (c === "-") {
      i++;
      const e = primary();
      return (v) => -e(v);
    }
    if (c === "+") {
      i++;
      return primary();
    }
    if (c === "$") {
      const m = /^\$(\d+)/.exec(s.slice(i))!;
      i += m[0].length;
      const k = Number(m[1]);
      return (v) => v.get(k) ?? 0;
    }
    const m = /^(\d*\.?\d+(?:[eE][-+]?\d+)?|\d+\.)/.exec(s.slice(i));
    if (!m) {
      i = s.length;
      return () => 0;
    }
    i += m[0].length;
    const value = Number(m[0]);
    return () => value;
  };
  const product = (): Expr => {
    let left = primary();
    while (s[i] === "x" || s[i] === "X" || s[i] === "/") {
      const op = s[i++];
      const l = left;
      const r = primary();
      left = op === "/" ? (v) => l(v) / r(v) : (v) => l(v) * r(v);
    }
    return left;
  };
  const sum = (): Expr => {
    let left = product();
    while (s[i] === "+" || s[i] === "-") {
      const op = s[i++];
      const l = left;
      const r = product();
      left = op === "+" ? (v) => l(v) + r(v) : (v) => l(v) - r(v);
    }
    return left;
  };
  return sum();
}

type MacroStatement =
  | { kind: "assign"; index: number; expr: Expr }
  | { kind: "primitive"; code: number; args: Expr[] };

interface Macro {
  name: string;
  statements: MacroStatement[];
}

function parseMacro(body: string): Macro {
  const blocks = body.split("*");
  const name = blocks[0]!.slice(2);
  const statements: MacroStatement[] = [];
  for (const raw of blocks.slice(1)) {
    const b = raw.trim();
    if (!b) continue;
    const assign = /^\$(\d+)=(.*)$/.exec(b);
    if (assign) {
      statements.push({ kind: "assign", index: Number(assign[1]), expr: parseExpr(assign[2]!) });
      continue;
    }
    const fields = b.split(",");
    const code = Number(fields[0]);
    if (code === 0 || Number.isNaN(code)) continue; // comment (§4.5.1.2)
    statements.push({ kind: "primitive", code, args: fields.slice(1).map(parseExpr) });
  }
  return { name, statements };
}

const rot = (p: Point, deg: number): Point => {
  if (!deg) return p;
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
};

function circlePoints(cx: number, cy: number, r: number, n = 24): Point[] {
  const pts: Point[] = [];
  for (let k = 0; k < n; k++) {
    const a = (2 * Math.PI * k) / n;
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return pts;
}

/** Evaluate a macro into dark outlines, in the aperture's units (§4.5.1). Clear primitives are skipped. */
function evalMacro(macro: Macro, params: number[]): Point[][] {
  const vars = new Map<number, number>();
  params.forEach((p, k) => vars.set(k + 1, p));
  const out: Point[][] = [];
  for (const st of macro.statements) {
    if (st.kind === "assign") {
      vars.set(st.index, st.expr(vars));
      continue;
    }
    const a = st.args.map((e) => e(vars));
    const exposure = a[0] ?? 1;
    switch (st.code) {
      case 1: {
        // circle: exposure, diameter, cx, cy[, rotation]
        if (!exposure) break;
        const c = rot({ x: a[2] ?? 0, y: a[3] ?? 0 }, a[4] ?? 0);
        out.push(circlePoints(c.x, c.y, (a[1] ?? 0) / 2));
        break;
      }
      case 20: {
        // vector line: exposure, width, x1, y1, x2, y2, rotation
        if (!exposure) break;
        const [w = 0, x1 = 0, y1 = 0, x2 = 0, y2 = 0, r = 0] = a.slice(1);
        const len = Math.hypot(x2 - x1, y2 - y1) || 1;
        const nx = (-(y2 - y1) / len) * (w / 2);
        const ny = ((x2 - x1) / len) * (w / 2);
        out.push([{ x: x1 + nx, y: y1 + ny }, { x: x2 + nx, y: y2 + ny }, { x: x2 - nx, y: y2 - ny }, { x: x1 - nx, y: y1 - ny }].map((p) => rot(p, r)));
        break;
      }
      case 21: {
        // centre line: exposure, width, height, cx, cy, rotation
        if (!exposure) break;
        const [w = 0, h = 0, cx = 0, cy = 0, r = 0] = a.slice(1);
        out.push([{ x: cx - w / 2, y: cy - h / 2 }, { x: cx + w / 2, y: cy - h / 2 }, { x: cx + w / 2, y: cy + h / 2 }, { x: cx - w / 2, y: cy + h / 2 }].map((p) => rot(p, r)));
        break;
      }
      case 4: {
        // outline: exposure, n, x0, y0, …, xn, yn, rotation
        if (!exposure) break;
        const n = a[1] ?? 0;
        const pts: Point[] = [];
        for (let k = 0; k <= n; k++) pts.push({ x: a[2 + 2 * k] ?? 0, y: a[3 + 2 * k] ?? 0 });
        const r = a[4 + 2 * n] ?? 0;
        if (pts.length > 1 && pts[0]!.x === pts.at(-1)!.x && pts[0]!.y === pts.at(-1)!.y) pts.pop();
        out.push(pts.map((p) => rot(p, r)));
        break;
      }
      case 5: {
        // polygon: exposure, vertices, cx, cy, diameter, rotation
        if (!exposure) break;
        const [n = 3, cx = 0, cy = 0, d = 0, r = 0] = a.slice(1);
        const pts: Point[] = [];
        for (let k = 0; k < n; k++) {
          const ang = (2 * Math.PI * k) / n;
          pts.push(rot({ x: cx + (d / 2) * Math.cos(ang), y: cy + (d / 2) * Math.sin(ang) }, r));
        }
        out.push(pts);
        break;
      }
      case 7: {
        // thermal: cx, cy, outer, inner, gap, rotation (no exposure field); outer circle as an approximation
        const [cx = 0, cy = 0, od = 0, , , r = 0] = a;
        const c = rot({ x: cx, y: cy }, r);
        out.push(circlePoints(c.x, c.y, od / 2));
        break;
      }
      default:
        break;
    }
  }
  return out;
}

/** Outlines of a standard aperture (§4.4), in its units. Holes are ignored. */
function standardOutlines(template: string, p: number[]): Point[][] {
  switch (template) {
    case "C":
      return [circlePoints(0, 0, (p[0] ?? 0) / 2)];
    case "R": {
      const w = (p[0] ?? 0) / 2;
      const h = (p[1] ?? p[0] ?? 0) / 2;
      return [[{ x: -w, y: -h }, { x: w, y: -h }, { x: w, y: h }, { x: -w, y: h }]];
    }
    case "O": {
      const w = p[0] ?? 0;
      const h = p[1] ?? w;
      const r = Math.min(w, h) / 2;
      const dx = w / 2 - r;
      const dy = h / 2 - r;
      const pts: Point[] = [];
      const arc = (cx: number, cy: number, a0: number) => {
        for (let k = 0; k <= 8; k++) {
          const a = a0 + (Math.PI / 2) * (k / 8);
          pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
        }
      };
      arc(dx, dy, 0);
      arc(-dx, dy, Math.PI / 2);
      arc(-dx, -dy, Math.PI);
      arc(dx, -dy, (3 * Math.PI) / 2);
      return [pts];
    }
    case "P": {
      const [d = 0, n = 3, r = 0] = p;
      const pts: Point[] = [];
      for (let k = 0; k < n; k++) {
        const a = (2 * Math.PI * k) / n + (r * Math.PI) / 180;
        pts.push({ x: (d / 2) * Math.cos(a), y: (d / 2) * Math.sin(a) });
      }
      return [pts];
    }
    default:
      return [];
  }
}

// ---------- arcs ----------

/** Normalise to (0, 2π]. */
const pos2pi = (a: number) => {
  let r = a % (2 * Math.PI);
  if (r <= 1e-12) r += 2 * Math.PI;
  return r;
};

/**
 * Circular interpolation (§4.7.2): start, end and centre in the Gerber frame
 * (y up, so counter-clockwise is the positive angle). Returns the point
 * halfway along the arc and the sweep (signed radians).
 */
function arcGeometry(s: Point, e: Point, c: Point, ccw: boolean): { mid: Point; sweep: number; radius: number } {
  const radius = Math.hypot(s.x - c.x, s.y - c.y);
  const a0 = Math.atan2(s.y - c.y, s.x - c.x);
  const a1 = Math.atan2(e.y - c.y, e.x - c.x);
  const sweep = ccw ? pos2pi(a1 - a0) : -pos2pi(a0 - a1);
  const am = a0 + sweep / 2;
  return { mid: { x: c.x + radius * Math.cos(am), y: c.y + radius * Math.sin(am) }, sweep, radius };
}

function flattenArc(s: Point, c: Point, sweep: number, radius: number): Point[] {
  const a0 = Math.atan2(s.y - c.y, s.x - c.x);
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 18)));
  const pts: Point[] = [];
  for (let k = 1; k <= n; k++) {
    const a = a0 + (sweep * k) / n;
    pts.push({ x: c.x + radius * Math.cos(a), y: c.y + radius * Math.sin(a) });
  }
  return pts;
}

// ---------- the reader ----------

const flip = (p: Point): Point => ({ x: p.x, y: p.y === 0 ? 0 : -p.y });

export function parseGerber(text: string, fileName = "gerber"): GerberImage {
  const fileAttrs: Attributes = {};
  const objects: GerberObject[] = [];
  const warnings = new Set<string>();
  const macros = new Map<string, Macro>();
  const apertures = new Map<number, Aperture>();
  let apAttrs: Attributes = {};
  let objAttrs: Attributes = {};

  // Coordinate format (§4.2): integer/decimal digits, zero omission.
  let xInt = 2;
  let xDec = 6;
  let yInt = 2;
  let yDec = 6;
  let trailingZeros = false;
  let incremental = false;
  let scale = 1; // to mm
  let current: Aperture | undefined;
  let interp: "G01" | "G02" | "G03" = "G01";
  let multiQuadrant = true; // G75 is the only mode in the current spec; G74 is deprecated
  let inRegion = false;
  let contour: Point[] = [];
  let regionContours: Point[][] = [];
  let dark = true;
  let flashRotation = 0;
  let lastOp = "D02";
  let x = 0;
  let y = 0;

  const coord = (raw: string, intDigits: number, decDigits: number): number => {
    if (raw.includes(".")) return Number(raw) * scale;
    let sign = 1;
    let digits = raw;
    if (digits[0] === "-" || digits[0] === "+") {
      if (digits[0] === "-") sign = -1;
      digits = digits.slice(1);
    }
    if (trailingZeros) digits = digits.padEnd(intDigits + decDigits, "0");
    return (sign * Number(digits)) / 10 ** decDigits * scale;
  };

  const snapshot = (attrs: Attributes): Attributes => ({ ...attrs });
  const closeContour = () => {
    if (contour.length > 2) regionContours.push(contour.map(flip));
    contour = [];
  };

  const defineAperture = (body: string) => {
    // ADD<code><template>[,<p>X<p>…]
    const m = /^ADD(\d+)([^,]+)(?:,(.*))?$/.exec(body);
    if (!m) return;
    const code = Number(m[1]);
    const template = m[2]!;
    const params = m[3] ? m[3].split("X").map(Number) : [];
    let outlines: Point[][];
    const macro = macros.get(template);
    if (["C", "R", "O", "P"].includes(template)) outlines = standardOutlines(template, params);
    else if (macro) outlines = evalMacro(macro, params);
    else {
      warnings.add(`${fileName}: aperture D${code} uses unknown macro ${template}`);
      outlines = [];
    }
    const sc = (pts: Point[]) => pts.map((p) => ({ x: p.x * scale, y: p.y * scale }));
    // Lengths are in file units; the polygon's vertex count and rotation and macro parameters are not scaled.
    const scaledParams = template === "P" ? [(params[0] ?? 0) * scale, ...params.slice(1)] : macro ? params : params.map((v) => v * scale);
    apertures.set(code, { code, template, params: scaledParams, attrs: snapshot(apAttrs), outlines: outlines.map(sc) });
  };

  const operate = (op: string, nx: number, ny: number, i: number, j: number) => {
    if (op === "D03") {
      if (!current) {
        warnings.add(`${fileName}: flash before any aperture was selected`);
        return;
      }
      objects.push({ kind: "flash", at: flip({ x: nx, y: ny }), aperture: current, attrs: snapshot(objAttrs), rotation: flashRotation, dark });
    } else if (op === "D02") {
      if (inRegion) {
        closeContour();
        contour = [{ x: nx, y: ny }];
      }
    } else if (op === "D01") {
      const s = { x, y };
      const e = { x: nx, y: ny };
      if (interp === "G01") {
        if (inRegion) {
          if (contour.length === 0) contour.push(s);
          contour.push(e);
        } else if (current) {
          objects.push({ kind: "draw", a: flip(s), b: flip(e), aperture: current, attrs: snapshot(objAttrs), dark });
        }
      } else {
        const ccw = interp === "G03";
        let c: Point;
        if (multiQuadrant) c = { x: s.x + i, y: s.y + j };
        else {
          // Single quadrant (G74, deprecated): I/J unsigned; pick the centre giving a sweep ≤ 90° (§8.2.4).
          let best: Point = { x: s.x + i, y: s.y + j };
          let bestErr = Infinity;
          for (const [si, sj] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
            const cand = { x: s.x + si * Math.abs(i), y: s.y + sj * Math.abs(j) };
            const g = arcGeometry(s, e, cand, ccw);
            const err = Math.abs(Math.hypot(e.x - cand.x, e.y - cand.y) - g.radius) + (Math.abs(g.sweep) > Math.PI / 2 + 1e-6 ? 1e6 : 0);
            if (err < bestErr) {
              bestErr = err;
              best = cand;
            }
          }
          c = best;
        }
        const g = arcGeometry(s, e, c, ccw);
        if (inRegion) {
          if (contour.length === 0) contour.push(s);
          contour.push(...flattenArc(s, c, g.sweep, g.radius));
        } else if (current) {
          objects.push({ kind: "draw", a: flip(s), b: flip(e), mid: flip(g.mid), aperture: current, attrs: snapshot(objAttrs), dark });
        }
      }
    }
  };

  const handleExtended = (part: string) => {
    const h = part.slice(0, 2);
    if (h === "FS") {
      const m = /^FS([LTD]?)([AI])X(\d)(\d)Y(\d)(\d)/.exec(part);
      if (m) {
        trailingZeros = m[1] === "T";
        incremental = m[2] === "I";
        xInt = Number(m[3]);
        xDec = Number(m[4]);
        yInt = Number(m[5]);
        yDec = Number(m[6]);
        if (incremental) warnings.add(`${fileName}: incremental coordinates (deprecated) are read but untested`);
      }
    } else if (h === "MO") scale = part.startsWith("MOIN") ? INCH : 1;
    else if (h === "AD") defineAperture(part);
    else if (h === "LP") dark = part[2] !== "C";
    else if (h === "LR") flashRotation = Number(part.slice(2)) || 0;
    else if (h === "LM" || h === "LS") {
      if (part !== "LMN" && part !== "LS1") warnings.add(`${fileName}: aperture mirroring/scaling (%${h}) is ignored`);
    } else if (h === "SR") {
      if (!/^SR(X1Y1)?(I[\d.]+J[\d.]+)?$/.test(part) || /X(?!1Y1)/.test(part)) warnings.add(`${fileName}: step and repeat (%SR) is not expanded`);
    } else if (h === "AB") warnings.add(`${fileName}: block apertures (%AB) are not expanded`);
    else if (h === "TF") {
      const [name, fields] = attrFields(part.slice(2));
      fileAttrs[name.replace(/^\./, "")] = fields;
    } else if (h === "TA") {
      const [name, fields] = attrFields(part.slice(2));
      apAttrs[name] = fields;
    } else if (h === "TO") {
      const [name, fields] = attrFields(part.slice(2));
      objAttrs[name] = fields;
    } else if (h === "TD") {
      const name = part.slice(2);
      if (!name) {
        apAttrs = {};
        objAttrs = {};
      } else {
        delete apAttrs[name];
        delete objAttrs[name];
      }
    } else if (h === "IP" || h === "IN" || h === "OF" || h === "IR" || h === "MI" || h === "SF" || h === "AS" || h === "LN") {
      if (h === "OF" && !/^OFA0*\.?0*B0*\.?0*$/.test(part)) warnings.add(`${fileName}: image offset (%OF, deprecated) is ignored`);
      if ((h === "IR" && part !== "IR0") || (h === "MI" && !/^MI(A0)?(B0)?$/.test(part)) || (h === "IP" && part !== "IPPOS"))
        warnings.add(`${fileName}: deprecated image transform %${part} is ignored`);
    }
  };

  for (const cmd of commands(text)) {
    const body = cmd.body;
    if (!body) continue;
    if (cmd.extended) {
      const head = body.slice(0, 2);
      if (head === "AM") {
        const macro = parseMacro(body);
        macros.set(macro.name, macro);
        continue;
      }
      // An extended block may hold several commands (e.g. %FSLAX46Y46*MOMM*%).
      for (const part of body.split("*")) if (part) handleExtended(part);
      continue;
    }
    // Word command.
    let w = body;
    if (w.startsWith("G04") || w.startsWith("G4 ")) {
      // Attributes written as comments for X1 readers: "G04 #@! TF.FileFunction,…" (§5.1).
      const a = /^G0?4\s*#@!\s*(T[FAOD])(.*)$/.exec(w);
      if (a) handleExtended(`${a[1]}${a[2]!.trim()}`);
      continue;
    }
    if (w === "M02" || w === "M00" || w === "M01" || w === "M2") break;
    const g = /^G0*(\d+)/.exec(w);
    if (g) {
      const code = Number(g[1]);
      w = w.slice(g[0].length);
      if (code === 1) interp = "G01";
      else if (code === 2) interp = "G02";
      else if (code === 3) interp = "G03";
      else if (code === 74) multiQuadrant = false;
      else if (code === 75) multiQuadrant = true;
      else if (code === 36) {
        inRegion = true;
        regionContours = [];
        contour = [];
      } else if (code === 37) {
        closeContour();
        if (regionContours.length) objects.push({ kind: "region", contours: regionContours, attrs: snapshot(objAttrs), dark });
        inRegion = false;
        regionContours = [];
      } else if (code === 70) scale = INCH;
      else if (code === 71) scale = 1;
      else if (code === 90) incremental = false;
      else if (code === 91) incremental = true;
      // G54/G55 (deprecated prefixes before Dnn) need nothing.
      if (!w) continue;
    }
    const sel = /^D0*(\d+)$/.exec(w);
    if (sel && Number(sel[1]) >= 10) {
      current = apertures.get(Number(sel[1]));
      if (!current) warnings.add(`${fileName}: D${sel[1]} selected but never defined`);
      continue;
    }
    const m = /^(?:X([-+]?[\d.]+))?(?:Y([-+]?[\d.]+))?(?:I([-+]?[\d.]+))?(?:J([-+]?[\d.]+))?(?:D0*([123]))?$/.exec(w);
    if (!m || (m[1] === undefined && m[2] === undefined && m[5] === undefined)) continue;
    let nx = m[1] !== undefined ? coord(m[1], xInt, xDec) : x;
    let ny = m[2] !== undefined ? coord(m[2], yInt, yDec) : y;
    if (incremental) {
      if (m[1] !== undefined) nx = x + nx;
      if (m[2] !== undefined) ny = y + ny;
    }
    const i = m[3] !== undefined ? coord(m[3], xInt, xDec) : 0;
    const j = m[4] !== undefined ? coord(m[4], yInt, yDec) : 0;
    const op = m[5] ? `D0${m[5]}` : lastOp; // coordinates without an operation repeat the last one (deprecated)
    lastOp = op;
    operate(op, nx, ny, i, j);
    x = nx;
    y = ny;
  }
  return { fileAttrs, objects, warnings: [...warnings] };
}

/** Aperture size and shape as a pad sees it: bounding box, plus rotation when the outline is a rotated rectangle. */
export function apertureGeometry(ap: Aperture): { shape: "circle" | "rect" | "roundrect" | "oval" | "custom"; w: number; h: number; rotation: number } {
  const p = ap.params;
  if (ap.template === "C") return { shape: "circle", w: p[0] ?? 0, h: p[0] ?? 0, rotation: 0 };
  if (ap.template === "R") return { shape: "rect", w: p[0] ?? 0, h: p[1] ?? p[0] ?? 0, rotation: 0 };
  if (ap.template === "O") return { shape: "oval", w: p[0] ?? 0, h: p[1] ?? p[0] ?? 0, rotation: 0 };
  const pts = ap.outlines.flat();
  if (pts.length === 0) return { shape: "custom", w: 0, h: 0, rotation: 0 };
  // Rounded / rotated rectangles written as macros (KiCad's "RoundRect" and "RotRect"):
  // the first four-corner outline gives the body's orientation.
  const quad = ap.outlines.find((o) => o.length === 4);
  if (quad && (ap.outlines.length === 1 || /round/i.test(ap.template))) {
    const [a, b, c] = quad as [Point, Point, Point, Point];
    const e1 = Math.hypot(b.x - a.x, b.y - a.y);
    const e2 = Math.hypot(c.x - b.x, c.y - b.y);
    let rotation = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    rotation = ((Math.round(rotation * 1000) / 1000) % 180 + 180) % 180;
    const round = ap.outlines.length > 1;
    // Rounded corners are circles centred on the body's corners: add their diameter.
    const circle = ap.outlines.find((o) => o.length > 8);
    let extra = 0;
    if (round && circle) {
      const cx = circle.reduce((t, q) => t + q.x, 0) / circle.length;
      const cy = circle.reduce((t, q) => t + q.y, 0) / circle.length;
      extra = 2 * Math.hypot(circle[0]!.x - cx, circle[0]!.y - cy);
    }
    if (Math.abs(rotation % 90) < 1e-3) {
      const xs = pts.map((q) => q.x);
      const ys = pts.map((q) => q.y);
      return { shape: round ? "roundrect" : "rect", w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), rotation: 0 };
    }
    return { shape: round ? "roundrect" : "rect", w: e1 + extra, h: e2 + extra, rotation };
  }
  const xs = pts.map((q) => q.x);
  const ys = pts.map((q) => q.y);
  return { shape: "custom", w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), rotation: 0 };
}
