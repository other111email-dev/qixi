/**
 * Text in a sketch as outlines (Niulang D0162): a string laid out in a TrueType font (font.ts) and turned into the
 * sketch's own lines and quadratic splines, closed loops that pad and pocket like any profile (D0028's even/odd
 * nesting finds the holes in "o" and "A", as FreeCAD's ShapeString hands its wires to FaceMakerBullseye). Portable.
 *
 * Layout follows FreeCAD 1.1.4's ShapeString (src/Mod/Part/App/FT2FC.cpp `FT2FC`, `getGlyphContours`;
 * src/Mod/Draft/draftobjects/shapestring.py `ShapeString.execute`, `justification_vector`), read for behaviour:
 *  - each glyph's contours at the pen position; the pen moves by the glyph's advance plus the `kern` pair kerning;
 *  - quadratic Béziers stay curves (FreeCAD makes B-spline edges of them; here a spline of 3 control points, which is
 *    exactly the same quadratic Bézier, D0153);
 *  - ScaleToSize: everything scaled so the top of a capital "M" is `size` above the baseline;
 *  - Bottom-left justification, "Cap Height" reference, no left margin: the baseline at `at`, the leftmost ink at
 *    `at`'s x.
 * Ours: `spacing` (FreeCAD's Tracking) is added after scaling, in mm; `angle` turns the text about `at`.
 */
import type { Font, GlyphSegment } from "./font.ts";
import type { SketchElement, SketchText, Vec2 } from "./sketch.ts";

const r12 = (v: number) => +v.toFixed(12);

/**
 * The outline elements of a text: lines and quadratic splines with `text` set, ids `<text id>-1`, `-2`, … A letter the
 * font hasn't got comes from `fallback` when that has it (the CJK font, D0200; named in `fallback`), its em scaled to
 * the font's em and no kerning across the two fonts (FreeCAD's ShapeString has one font file and no fallback: ours).
 * Letters neither has are left out (not drawn as an empty box) and named in `missing`; their advance still counts.
 */
export function textElements(font: Font, t: SketchText, fallback?: Font): { elements: SketchElement[]; missing: string[]; fallback: string[] } {
  const missing: string[] = [];
  const fromFallback: string[] = [];
  const chars = [...t.text];
  const mi = font.glyphIndex(77);
  const m = mi ? font.glyph(mi) : { contours: [] };
  // A font with no "M" (a CJK-only font chosen on its own): its capital height is taken as Liberation Sans's share
  // of the em (1409 / 2048), so 10 mm text is the same size whichever way the CJK font is reached (FITTED).
  const mTop = m.contours.length ? Math.max(...m.contours.flat().map((s) => Math.max(s.from.y, s.to.y))) : (font.unitsPerEm * 1409) / 2048;
  const scale = t.size / mTop;
  // Lay out in the font's units: each glyph's contours moved to the pen. A fallback glyph is scaled so its em is the
  // font's em (k), as a browser sets a Chinese character in a Latin line.
  const placed: { contour: GlyphSegment[]; dx: number; extra: number; k: number }[] = [];
  let pen = 0, prev: number | undefined, xMin = Infinity;
  chars.forEach((ch, i) => {
    const cp = ch.codePointAt(0)!;
    let gi = font.glyphIndex(cp);
    let f = font, k = 1;
    if (!gi && fallback && fallback !== font) {
      const fg = fallback.glyphIndex(cp);
      if (fg) { gi = fg; f = fallback; k = font.unitsPerEm / fallback.unitsPerEm; if (!fromFallback.includes(ch)) fromFallback.push(ch); }
    }
    if (!gi && !missing.includes(ch)) missing.push(ch);
    if (prev !== undefined && f === font) pen += font.kerning(prev, gi);
    const g = gi ? f.glyph(gi) : { ...font.glyph(0), contours: [] };
    const extra = (t.spacing ?? 0) * i;
    for (const c of g.contours) {
      placed.push({ contour: c, dx: pen / k, extra, k });
      for (const s of c) xMin = Math.min(xMin, (s.from.x * k + pen) * scale + extra, ...(s.ctrl ? [(s.ctrl.x * k + pen) * scale + extra] : []));
    }
    pen += g.advance * k;
    prev = f === font ? gi : undefined;
  });
  if (!placed.length) throw new Error(`"${t.text}" has nothing to draw in ${font.family || "this font"} (only spaces${missing.length ? `, or letters it hasn't got: ${missing.join(" ")}` : ""})`);
  const a = (t.angle * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  const to = (p: { x: number; y: number }, dx: number, extra: number, k: number): Vec2 => {
    const u = (p.x + dx) * k * scale + extra - xMin, v = p.y * k * scale;
    return [r12(t.at[0] + u * ca - v * sa), r12(t.at[1] + u * sa + v * ca)];
  };
  const out: SketchElement[] = [];
  let k = 0;
  for (const { contour, dx, extra, k: kk } of placed) {
    // A contour that encloses (almost) nothing would stop the profile: leave it out.
    let area = 0;
    for (const s of contour) area += s.from.x * s.to.y - s.to.x * s.from.y;
    if (Math.abs(area / 2) * scale * scale * kk * kk < 1e-9) continue;
    for (const s of contour) {
      const id = `${t.id}-${++k}`;
      out.push(s.ctrl
        ? { id, type: "spline", from: to(s.from, dx, extra, kk), poles: [to(s.ctrl, dx, extra, kk)], to: to(s.to, dx, extra, kk), text: t.id }
        : { id, type: "line", from: to(s.from, dx, extra, kk), to: to(s.to, dx, extra, kk), text: t.id });
    }
  }
  return { elements: out, missing, fallback: fromFallback };
}

/** The bundled fonts by family name (the files are in packages/niulang-core/fonts; the knowledge base reads them). */
export const BUNDLED_FONTS: Record<string, string> = { "Liberation Sans": "LiberationSans-Regular.ttf", "Droid Sans Fallback": "DroidSansFallbackFull.ttf" };

/**
 * The font for letters the chosen one hasn't got (Niulang D0200): Chinese, Japanese and Korean in a sketch's text and
 * a drawing's notes. Droid Sans Fallback (Apache-2.0, TrueType outlines, which font.ts reads).
 */
export const CJK_FONT = "Droid Sans Fallback";
