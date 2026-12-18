/**
 * Zhinü's stroke font (D0417): single-line glyphs for texts that are plotted as strokes (silkscreen reference
 * designators and board texts in the fab Gerbers). The glyphs are our own, drawn for this file on a 21-unit
 * grid (cap height 21 units = the text size) from straight lines and elliptic arcs; no font file is read and no
 * other font's outlines are copied. Covers printable ASCII plus ° ± µ Ω; anything else draws as "?" (KiCad's newstroke font covers far more; the Gerber writer warns per character).
 *
 * Where the glyphs go follows KiCad 9.0.8 (read, not copied, D0023), so a text plotted here lands where
 * `kicad-cli pcb export gerbers` puts it:
 * - common/font/stroke_font.cpp `STROKE_FONT::GetTextAsGlyphs`: glyph coordinates are units of size / 21 (the
 *   cap glyph spans 21 units, its top 20 units above the line's baseline); the cursor advances by each glyph's
 *   width × the text width; a space advances by the space glyph's width; the line's extent is the sum of the
 *   advances; italic tilts x by −y / 8 (font.h ITALIC_TILT); sub- and superscripts are 0.8 × the size, moved
 *   down 0.15 × / up 0.35 × their own size.
 * - common/font/font.cpp `FONT::getLinePositions` (one line): the baseline sits `size` below the line's
 *   position, moved by stroke width / 1.52 in x and −0.052 × stroke width in y (KiCad's "fudge factors to
 *   match 6.0"); a centred line moves up by half of 1.17 × size and a bottom one by all of it; a centred line
 *   moves left by half its extent, a right one by its extent plus the x fudge. `drawMarkup`: an overbar
 *   (~{…}) is a stroke 1.23 × size above the baseline (METRICS::m_OverbarHeight), 0.1 × width short at each
 *   end; markup is parsed as common/markup_parser (`~{`, `_{`, `^{` … `}`, nested).
 * - common/eda_text.cpp `EDA_TEXT::GetLinePositions` (several lines, PCB texts are multi-line,
 *   plot_brditems_plotter.cpp `PlotText`): lines (common/string_utils.cpp `wxStringSplit`: a last empty line
 *   is dropped) are 1.68 × 0.9583 × size apart (METRICS::m_InterlinePitch, STROKE_FONT::GetInterline's
 *   LEGACY_FACTOR); the first moves up by half (centre) or all (bottom) of the block, each line's position is
 *   turned about the text position, and each line is then drawn as a one-line text at its own position.
 * - common/font/glyph.cpp `STROKE_GLYPH::Transform`: each point is scaled, tilted, moved to the cursor, then
 *   mirrored about the line position's x and turned about it.
 * - common/eda_text.cpp `GetEffectiveTextPenWidth`, common/gr_text.cpp: with no thickness the pen is width / 8
 *   (bold: / 5), never more than a quarter of the smaller of height and width (`ClampTextPenSize`).
 * - pcbnew/pcb_text.cpp `PCB_TEXT::GetDrawRotation`: a footprint's text (keep-upright, the default; not when
 *   `unlocked`) draws at its angle brought into (−90°, 90°]; a board text at its angle. Knockout
 *   (`TransformTextToPolySet`, `buildBoundingHull`, include/gr_text.h `GetKnockoutTextMargin`): the box around
 *   the drawn strokes in the text's own frame, grown by max(pen / 2, height / 9), with the text cut out.
 * FITTED: the advance widths are this font's own (a glyph's ink plus 3 units each side, at least 8; digits all 20 units),
 * so a left- or right-justified text can end a little away from KiCad's (on KiCad's demo boards the box of a
 * text is within 0.12 × its size of KiCad's, its centre within 0.1 ×). Escape sequences ({slash} …) are
 * drawn as written.
 *
 * Portable (D0019): no Node or DOM.
 */

export interface FontPt { x: number; y: number }

/** A glyph: strokes (polylines) in font units, x from the glyph's left edge, y up from the baseline. */
interface Glyph { advance: number; strokes: FontPt[][] }

/** Units per text size: the cap height is 21 units (KiCad's STROKE_FONT_SCALE 1/21). */
export const STROKE_UNITS = 21;
/** Blank space each side of a glyph's ink, in units. */
const BEARING = 3;
/** The narrowest advance, in units. */
const MIN_ADVANCE = 8;

type Def = { w?: number; s: Stroke[] };
type Stroke = number[] | { arc: [cx: number, cy: number, rx: number, ry: number, from: number, to: number] };

const A = (cx: number, cy: number, rx: number, ry: number, from: number, to: number): Stroke => ({ arc: [cx, cy, rx, ry, from, to] });

/**
 * The glyphs, drawn for Zhinü. A stroke is a flat list of x, y pairs (a polyline) or an elliptic arc from one
 * angle to another (degrees, counter-clockwise with y up; a falling angle goes clockwise). Cap height 21,
 * x-height 14, descenders to −7. `w` overrides the advance (the ink is then centred in it).
 */
const DEFS: Record<string, Def> = {
  " ": { w: 14, s: [] },
  "!": { s: [[0, 21, 0, 6], [0, 0.5, 0, 0]] },
  '"': { s: [[0, 21, 0, 16], [4, 21, 4, 16]] },
  "#": { s: [[4, 0, 6, 21], [9, 0, 11, 21], [1, 7, 14, 7], [2, 14, 15, 14]] },
  $: { s: [A(7, 15.75, 6.5, 5.25, 30, 270), A(7, 5.25, 7, 5.25, 90, -150), [7, 24, 7, -3]] },
  "%": { s: [A(3, 17, 3, 4, 0, 360), A(13, 4, 3, 4, 0, 360), [15, 21, 1, 0]] },
  "&": { s: [[15, 0, 3.5, 14.2], A(6, 17, 3.5, 4, 225, -45), [8.5, 14.2, 1.5, 8], A(6, 5, 5, 5, 150, 330), [10.3, 2.5, 15, 9]] },
  "'": { s: [[0, 21, 0, 16]] },
  "(": { s: [A(9, 10.5, 9, 14, 125, 235)] },
  ")": { s: [A(-5, 10.5, 9, 14, 55, -55)] },
  "*": { s: [[5, 21, 5, 11], [1, 18.5, 9, 13.5], [1, 13.5, 9, 18.5]] },
  "+": { s: [[0, 7, 18, 7], [9, -2, 9, 16]] },
  ",": { s: [[1, 0.5, 1, 0, 0, -3]] },
  "-": { s: [[0, 7, 12, 7]] },
  ".": { s: [[0, 0.5, 0, 0]] },
  "/": { s: [[0, -2, 12, 22]] },
  "0": { s: [A(7, 10.5, 7, 10.5, 0, 360)] },
  "1": { s: [[2.5, 17, 7, 21, 7, 0], [3, 0, 11, 0]] },
  "2": { s: [A(7, 15, 7, 6, 150, -40), [12.36, 11.14, 0, 0, 14, 0]] },
  "3": { s: [A(7, 16, 6.5, 5, 150, -90), A(7, 5.5, 7, 5.5, 90, -150)] },
  "4": { s: [[10, 0, 10, 21, 0, 6, 14, 6]] },
  "5": { s: [[13, 21, 2, 21, 1, 11, 3.5, 12.1], A(7, 6.5, 7, 6.5, 120, -140)] },
  "6": { s: [A(7, 6.5, 7, 6.5, 0, 360), A(12, 7, 12, 14, 180, 100)] },
  "7": { s: [[0, 21, 14, 21, 5, 0]] },
  "8": { s: [A(7, 16, 6, 5, 0, 360), A(7, 5.5, 7, 5.5, 0, 360)] },
  "9": { s: [A(7, 14.5, 7, 6.5, 0, 360), A(2, 14, 12, 14, 0, -80)] },
  ":": { s: [[0, 14, 0, 13.5], [0, 0.5, 0, 0]] },
  ";": { s: [[1, 14, 1, 13.5], [1, 0.5, 1, 0, 0, -3]] },
  "<": { s: [[18, 15, 0, 7, 18, -1]] },
  "=": { s: [[0, 10, 18, 10], [0, 4, 18, 4]] },
  ">": { s: [[0, 15, 18, 7, 0, -1]] },
  "?": { s: [A(6, 16, 6, 5, 160, -60), [9, 11.67, 6, 9, 6, 6], [6, 0.5, 6, 0]] },
  "@": { s: [A(9, 9, 4, 4, 0, 360), [13, 13, 13, 6, 15, 4, 17, 5, 18, 9], A(9, 9, 9, 9, 0, 300)] },
  A: { s: [[0, 0, 7, 21, 14, 0], [2.5, 7, 11.5, 7]] },
  B: { s: [[8, 21, 0, 21, 0, 0, 8.5, 0], A(8, 16, 5, 5, 90, -90), [0, 11, 8.5, 11], A(8.5, 5.5, 5.5, 5.5, 90, -90)] },
  C: { s: [A(7.5, 10.5, 7.5, 10.5, 40, 320)] },
  D: { s: [[6, 21, 0, 21, 0, 0, 6, 0], A(6, 10.5, 8, 10.5, 90, -90)] },
  E: { s: [[13, 21, 0, 21, 0, 0, 13, 0], [0, 11, 9, 11]] },
  F: { s: [[13, 21, 0, 21, 0, 0], [0, 11, 9, 11]] },
  G: { s: [A(7.5, 10.5, 7.5, 10.5, 45, 330), [13.99, 6.75, 15, 9, 8, 9]] },
  H: { s: [[0, 0, 0, 21], [14, 0, 14, 21], [0, 11, 14, 11]] },
  I: { w: 8, s: [[0, 0, 0, 21]] },
  J: { s: [[11, 21, 11, 6], A(5.5, 6, 5.5, 6, 0, -160)] },
  K: { s: [[0, 0, 0, 21], [14, 21, 0, 7], [4.5, 11.5, 14, 0]] },
  L: { s: [[0, 21, 0, 0, 12, 0]] },
  M: { s: [[0, 0, 0, 21, 8, 0, 16, 21, 16, 0]] },
  N: { s: [[0, 0, 0, 21, 14, 0, 14, 21]] },
  O: { s: [A(7.5, 10.5, 7.5, 10.5, 0, 360)] },
  P: { s: [[0, 0, 0, 21, 8, 21], A(8, 15.5, 5.5, 5.5, 90, -90), [8, 10, 0, 10]] },
  Q: { s: [A(7.5, 10.5, 7.5, 10.5, 0, 360), [9, 5, 15, -1]] },
  R: { s: [[0, 0, 0, 21, 8, 21], A(8, 15.5, 5.5, 5.5, 90, -90), [8, 10, 0, 10], [7, 10, 14, 0]] },
  S: { s: [A(7, 15.75, 6.5, 5.25, 30, 270), A(7, 5.25, 7, 5.25, 90, -150)] },
  T: { s: [[0, 21, 14, 21], [7, 21, 7, 0]] },
  U: { s: [[0, 21, 0, 7], A(7, 7, 7, 7, 180, 360), [14, 7, 14, 21]] },
  V: { s: [[0, 21, 7, 0, 14, 21]] },
  W: { s: [[0, 21, 4.5, 0, 9, 15, 13.5, 0, 18, 21]] },
  X: { s: [[0, 21, 14, 0], [0, 0, 14, 21]] },
  Y: { s: [[0, 21, 7, 11, 14, 21], [7, 11, 7, 0]] },
  Z: { s: [[0, 21, 14, 21, 0, 0, 14, 0]] },
  "[": { s: [[4, 24, 0, 24, 0, -3, 4, -3]] },
  "\\": { s: [[0, 22, 12, -2]] },
  "]": { s: [[0, 24, 4, 24, 4, -3, 0, -3]] },
  "^": { s: [[0, 15, 5, 21, 10, 15]] },
  _: { s: [[0, -3, 14, -3]] },
  "`": { s: [[0, 21, 3, 18]] },
  a: { s: [A(6, 7, 6, 7, 0, 360), [12, 14, 12, 0]] },
  b: { s: [[0, 21, 0, 0], A(6, 7, 6, 7, 0, 360)] },
  c: { s: [A(6, 7, 6, 7, 45, 315)] },
  d: { s: [A(6, 7, 6, 7, 0, 360), [12, 21, 12, 0]] },
  e: { s: [[0, 7, 12, 7], A(6, 7, 6, 7, 0, 320)] },
  f: { s: [[4, 0, 4, 17], A(8, 17, 4, 4, 180, 45), [0, 14, 9, 14]] },
  g: { s: [A(6, 7, 6, 7, 0, 360), [12, 14, 12, -2], A(6, -2, 6, 5, 0, -150)] },
  h: { s: [[0, 21, 0, 0], A(6, 8, 6, 6, 180, 0), [12, 8, 12, 0]] },
  i: { s: [[0, 14, 0, 0], [0, 19.6, 0, 19]] },
  j: { s: [[3, 14, 3, -4], A(0, -4, 3, 3, 0, -135), [3, 19.6, 3, 19]] },
  k: { s: [[0, 21, 0, 0], [11, 14, 0, 5], [3.5, 7.5, 11, 0]] },
  l: { s: [[0, 21, 0, 0]] },
  m: { s: [[0, 14, 0, 0], A(4.5, 9.5, 4.5, 4.5, 180, 0), [9, 9.5, 9, 0], A(13.5, 9.5, 4.5, 4.5, 180, 0), [18, 9.5, 18, 0]] },
  n: { s: [[0, 14, 0, 0], A(6, 8, 6, 6, 180, 0), [12, 8, 12, 0]] },
  o: { s: [A(6, 7, 6, 7, 0, 360)] },
  p: { s: [[0, 14, 0, -7], A(6, 7, 6, 7, 0, 360)] },
  q: { s: [A(6, 7, 6, 7, 0, 360), [12, 14, 12, -7]] },
  r: { s: [[0, 14, 0, 0], A(6, 8, 6, 6, 180, 60)] },
  s: { s: [A(5.5, 10.5, 5, 3.5, 20, 270), A(5.5, 3.5, 5.5, 3.5, 90, -150)] },
  t: { s: [[3, 19, 3, 3], A(7, 3, 4, 3, 180, 270), [0, 14, 9, 14]] },
  u: { s: [[0, 14, 0, 6], A(6, 6, 6, 6, 180, 360), [12, 14, 12, 0]] },
  v: { s: [[0, 14, 6, 0, 12, 14]] },
  w: { s: [[0, 14, 4, 0, 8, 14, 12, 0, 16, 14]] },
  x: { s: [[0, 14, 12, 0], [0, 0, 12, 14]] },
  y: { s: [[0, 14, 6, 0], [12, 14, 4, -5, 1, -7]] },
  z: { s: [[0, 14, 12, 14, 0, 0, 12, 0]] },
  "{": { s: [[5, 24, 3, 23, 3, 12, 0, 10.5, 3, 9, 3, -2, 5, -3]] },
  "|": { s: [[0, 24, 0, -3]] },
  "}": { s: [[0, 24, 2, 23, 2, 12, 5, 10.5, 2, 9, 2, -2, 0, -3]] },
  "~": { s: [[0, 8, 3, 10, 7, 8, 10, 10]] },
  "°": { s: [A(3, 18, 3, 3, 0, 360)] },
  "±": { s: [[0, 9, 14, 9], [7, 2, 7, 16], [0, 0, 14, 0]] },
  "µ": { s: [[0, 14, 0, -7], A(6, 6, 6, 6, 180, 360), [12, 14, 12, 0]] },
  "Ω": { s: [[0, 0, 4.5, 0, 3.75, 4.2], A(7.5, 12, 7.5, 9, 240, -60), [11.25, 4.2, 10.5, 0, 15, 0]] },
};

/** An arc as a polyline, about one point per 10°. */
function arcPoints(cx: number, cy: number, rx: number, ry: number, from: number, to: number): FontPt[] {
  const n = Math.max(2, Math.ceil(Math.abs(to - from) / 10));
  const pts: FontPt[] = [];
  for (let i = 0; i <= n; i++) {
    const a = ((from + ((to - from) * i) / n) * Math.PI) / 180;
    pts.push({ x: Math.round((cx + rx * Math.cos(a)) * 1e4) / 1e4, y: Math.round((cy + ry * Math.sin(a)) * 1e4) / 1e4 });
  }
  return pts;
}

function build(def: Def): Glyph {
  const raw: FontPt[][] = def.s.map((s) => {
    if (Array.isArray(s)) {
      const pts: FontPt[] = [];
      for (let i = 0; i + 1 < s.length; i += 2) pts.push({ x: s[i]!, y: s[i + 1]! });
      return pts;
    }
    return arcPoints(...s.arc);
  });
  let x0 = Infinity, x1 = -Infinity;
  for (const st of raw) for (const p of st) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); }
  if (!raw.length) return { advance: def.w ?? 2 * BEARING, strokes: [] };
  const ink = x1 - x0;
  // A narrow glyph (i, l, !, .) gets at least MIN_ADVANCE, its stroke centred.
  const advance = def.w ?? Math.max(ink + 2 * BEARING, MIN_ADVANCE);
  const shift = (advance - ink) / 2 - x0;
  return { advance, strokes: raw.map((st) => st.map((p) => ({ x: p.x + shift, y: p.y }))) };
}

/** Digits are tabular (all one advance), so a column of designators lines up. */
const DIGIT_ADVANCE = 20;

const GLYPHS = new Map<string, Glyph>();
for (const [ch, def] of Object.entries(DEFS)) GLYPHS.set(ch, build(/[0-9]/.test(ch) ? { ...def, w: DIGIT_ADVANCE } : def));

/** Look-alikes drawn with the font's own glyph (review b22-review-zhinu): Greek mu as the micro sign, the Ohm sign as Omega. */
const ALIAS: Record<string, string> = { "\u03bc": "\u00b5", "\u2126": "\u03a9" };

/** The glyph drawn for a character: its own, else "?" (the Gerber writer warns about each such character). */
export function strokeGlyph(ch: string): { advance: number; strokes: FontPt[][] } {
  return GLYPHS.get(ALIAS[ch] ?? ch) ?? GLYPHS.get("?")!;
}

/** Characters the font draws. */
export function strokeFontCovers(ch: string): boolean {
  return GLYPHS.has(ALIAS[ch] ?? ch);
}

/** A text to lay out, mm, board coordinates (y down), as the board model has it. */
export interface StrokeText {
  text: string;
  at: FontPt;
  /** Height (mm). */
  size: number;
  /** Character width (mm); the height when absent. */
  width?: number;
  /** Stroke thickness (mm); KiCad's default from the size when absent or 0. */
  thickness?: number;
  /** Degrees, counter-clockwise as drawn. */
  rotation?: number;
  mirrored?: boolean;
  bold?: boolean;
  italic?: boolean;
  /** "left" / "right" / "top" / "bottom" (others ignored); centred when absent. */
  justify?: string[];
  /** A footprint's text: drawn at its angle brought into (−90°, 90°] (keep upright). */
  keepUpright?: boolean;
}

/** The pen width a text is plotted with (mm): its thickness, else width / 8 (bold / 5), at most ¼ of the smaller of height and width. */
export function textPenWidth(t: StrokeText): number {
  const w = t.width && t.width > 0 ? t.width : t.size;
  let pen = t.thickness && t.thickness > 0 ? t.thickness : t.bold ? w / 5 : w / 8;
  pen = Math.min(pen, Math.min(Math.abs(w), Math.abs(t.size)) * 0.25);
  return pen;
}

/** The angle a text is drawn at (degrees). */
export function textDrawRotation(t: StrokeText): number {
  let a = t.rotation ?? 0;
  if (t.keepUpright) {
    while (a > 90) a -= 180;
    while (a <= -90) a += 180;
  } else a = ((a % 360) + 360) % 360;
  return a;
}

/** Markup (common/markup_parser.h): plain text, or ~{overbar}, _{subscript}, ^{superscript} around more markup. */
type MarkupNode = { kind: "text"; text: string } | { kind: "bar" | "sub" | "sup"; children: MarkupNode[] };

function parseMarkup(s: string): MarkupNode[] {
  let i = 0;
  const parse = (inBraces: boolean): MarkupNode[] => {
    const out: MarkupNode[] = [];
    let text = "";
    const flush = () => { if (text) out.push({ kind: "text", text }), (text = ""); };
    while (i < s.length) {
      const c = s[i]!;
      if (inBraces && c === "}") return flush(), i++, out;
      if ((c === "~" || c === "_" || c === "^") && s[i + 1] === "{" && closes(i + 2)) {
        flush();
        i += 2;
        out.push({ kind: c === "~" ? "bar" : c === "_" ? "sub" : "sup", children: parse(true) });
        continue;
      }
      text += c;
      i++;
    }
    flush();
    return out;
  };
  // A markup opener counts only when its brace is closed (else it is plain text).
  const closes = (from: number) => {
    let depth = 1;
    for (let k = from; k < s.length; k++) {
      if (s[k] === "{") depth++;
      else if (s[k] === "}" && --depth === 0) return true;
    }
    return false;
  };
  return parse(false);
}

/** One line laid out from x = 0 on its baseline (y down, mm): strokes, and the extent (sum of advances). */
function layoutLine(line: string, w: number, h: number, italic: boolean): { strokes: FontPt[][]; extent: number } {
  const strokes: FontPt[][] = [];
  const tilt = italic ? 1 / 8 : 0;
  let cursor = 0;
  const walk = (nodes: MarkupNode[], style: { sub: boolean; sup: boolean }) => {
    for (const n of nodes) {
      if (n.kind === "text") {
        const k = style.sub || style.sup ? 0.8 : 1;
        const gx = (w * k) / STROKE_UNITS, gyk = (h * k) / STROKE_UNITS;
        const dy = style.sub ? h * k * 0.15 : style.sup ? -h * k * 0.35 : 0;
        for (const c of n.text) {
          const g = strokeGlyph(c);
          for (const st of g.strokes) {
            strokes.push(st.map((p) => {
              const gy = (1 - p.y) * gyk;
              return { x: p.x * gx - gy * tilt + cursor, y: gy + dy };
            }));
          }
          cursor += g.advance * gx;
        }
      } else {
        const start = cursor;
        walk(n.children, { sub: style.sub || n.kind === "sub", sup: style.sup || n.kind === "sup" });
        if (n.kind === "bar") strokes.push([{ x: start + w * 0.1, y: -h * 1.23 }, { x: cursor - w * 0.1, y: -h * 1.23 }]);
      }
    }
  };
  walk(parseMarkup(line), { sub: false, sup: false });
  return { strokes, extent: cursor };
}

/**
 * A text as strokes: polylines in board mm (y down), each to be drawn with `pen` round ends. Several lines
 * (split at "\n") are placed as KiCad places a PCB text's lines.
 */
export function layoutStrokeText(t: StrokeText, penOverride?: number): { strokes: FontPt[][]; pen: number } {
  const pen = penOverride ?? textPenWidth(t);
  const h = t.size, w = t.width && t.width > 0 ? t.width : t.size;
  const justify = new Set(t.justify ?? []);
  const hAlign = justify.has("left") ? "left" : justify.has("right") ? "right" : "center";
  const vAlign = justify.has("top") ? "top" : justify.has("bottom") ? "bottom" : "center";
  // wxStringSplit: a last empty line is dropped.
  const lines = t.text.split("\n");
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  const interline = h * 1.68 * 0.9583;
  const rot = (textDrawRotation(t) * Math.PI) / 180;
  const cos = Math.cos(rot), sin = Math.sin(rot);
  // RotatePoint with y down: counter-clockwise on screen for a positive angle.
  const turn = (o: FontPt, x: number, y: number): FontPt => {
    const dx = x - o.x, dy = y - o.y;
    return { x: o.x + dx * cos + dy * sin, y: o.y - dx * sin + dy * cos };
  };
  // EDA_TEXT::GetLinePositions: the first line's position, turned about the text's; each next one interline further.
  let firstY = t.at.y;
  if (lines.length > 1) firstY -= vAlign === "center" ? ((lines.length - 1) * interline) / 2 : vAlign === "bottom" ? (lines.length - 1) * interline : 0;
  // FONT::getLinePositions for one line: 1.17 × size high; the x / y fudges for a stroke font.
  const fudgeX = pen / 1.52;
  let offY = h - pen * 0.052;
  if (vAlign === "center") offY -= (h * 1.17) / 2;
  else if (vAlign === "bottom") offY -= h * 1.17;
  const out: FontPt[][] = [];
  lines.forEach((line, li) => {
    const o = turn(t.at, t.at.x, firstY + li * interline);
    const laid = layoutLine(line, w, h, !!t.italic);
    const offX = hAlign === "left" ? fudgeX : hAlign === "center" ? -laid.extent / 2 : -(laid.extent + fudgeX);
    for (const st of laid.strokes) {
      out.push(st.map((p) => {
        let x = o.x + offX + p.x;
        const y = o.y + offY + p.y;
        if (t.mirrored) x = o.x - (x - o.x);
        return turn(o, x, y);
      }));
    }
  });
  return { strokes: out, pen };
}

/**
 * A knockout text's box (PCB_TEXT::buildBoundingHull): the strokes' outline (pen / 2 around them) in the
 * text's own frame, grown by max(pen / 2, height / 9), turned back to the board. Four corners, mm.
 */
export function knockoutBox(t: StrokeText, laid: { strokes: FontPt[][]; pen: number }): FontPt[] {
  const rot = (textDrawRotation(t) * Math.PI) / 180;
  const cos = Math.cos(rot), sin = Math.sin(rot);
  const o = t.at;
  // Back into the text's frame (turn by −angle), the box there, then turned again.
  const back = (p: FontPt) => { const dx = p.x - o.x, dy = p.y - o.y; return { x: dx * cos - dy * sin, y: dx * sin + dy * cos }; };
  const fwd = (p: FontPt) => ({ x: o.x + p.x * cos + p.y * sin, y: o.y - p.x * sin + p.y * cos });
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const st of laid.strokes) for (const p of st) {
    const q = back(p);
    x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y);
  }
  if (!Number.isFinite(x0)) return [];
  const m = laid.pen / 2 + Math.max(laid.pen / 2, t.size / 9);
  return [{ x: x0 - m, y: y0 - m }, { x: x1 + m, y: y0 - m }, { x: x1 + m, y: y1 + m }, { x: x0 - m, y: y1 + m }].map(fwd);
}
