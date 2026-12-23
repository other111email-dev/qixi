/**
 * A drawing's sheet out as SVG, DXF and PDF (Niulang D0178, batch 20 item E), from drawing.ts's primitives, with
 * no dependencies: each format is plain text that a small writer makes exactly. Portable (Zhinü D0019).
 *
 * - **SVG**: millimetres (`width="297mm"`, the viewBox in mm), y flipped (the sheet's y is up). Each view line
 *   carries `data-view` / `data-line`, so the app can hit-test the same picture it shows.
 * - **DXF**: AutoCAD R12 ASCII (AC1009), the version every reader takes (FreeCAD, LibreCAD, laser cutters):
 *   layers VISIBLE, HIDDEN (linetype DASHED), THIN, FRAME, TEXT, and for sections (Niulang 0245) SECTION_LINE (linetype
 *   CHAIN), SECTION_ENDS and HATCH (plain lines: R12 has no hatch entity); LINE, CIRCLE, POLYLINE, SOLID (arrow heads),
 *   TEXT; "Ø" as AutoCAD's `%%c`, other non-ASCII as `\U+XXXX`. Units mm (1 drawing unit = 1 sheet mm). The
 *   group codes are from Autodesk's DXF Reference (R12); written, not copied from any writer.
 * - **PDF**: PDF 1.4, one page the sheet's size, vector paths in mm (one `cm` from points), Helvetica (a
 *   standard 14 font, so nothing is embedded) in WinAnsiEncoding. Characters outside it (Chinese, …) are set in a
 *   CJK font when the caller gives one, embedded as a subset of the glyphs used (D0201); else left out. Helvetica's
 *   widths for centring are a FITTED average (0.55 em), close enough for dimension values.
 *
 * `readDxf` reads back what `writeDxf` writes (and plain R12 entity sections), for the tests and for anyone
 * who wants the numbers out of a DXF.
 */
import type { Pen, Prim, RenderedDrawing, SheetLine } from "./drawing.ts";
import type { Font } from "./font.ts";
import { subsetFont } from "./font-subset.ts";

type Pt = [number, number];

const WIDTH: Record<Pen, number> = { visible: 0.5, hidden: 0.25, thin: 0.18, frame: 0.7, chain: 0.18, cut: 0.7, hatch: 0.13 };
/** Dashes and gaps, sheet mm: hidden lines, and a section's chain line (long, short). */
const DASH: Partial<Record<Pen, number[]>> = { hidden: [2.5, 1.2], chain: [8, 1.2, 1, 1.2] };
/** Drawn from the view lines (`r.lines`), not from the primitives. */
const ofLines = (p: Pen) => p === "visible" || p === "hidden";
const penOf = (l: SheetLine): Pen => l.pen ?? (l.visible ? "visible" : "hidden");
const r3 = (v: number) => (Math.round(v * 1000) / 1000 || 0).toString();
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface SvgOptions {
  /** Stroke and fill colour (default black; the app passes `currentColor`). */
  color?: string;
  /** Paper colour behind the sheet (default white; "none" for none). */
  paper?: string;
  /** Keep `data-view` / `data-line` on view lines and a `data-dim` on dimension texts (the app's picking). */
  ids?: boolean;
}

/** The sheet as an SVG document. */
export function drawingSvg(r: RenderedDrawing, o: SvgOptions = {}): string {
  const [W, H] = r.sheet;
  const col = o.color ?? "#000";
  const Y = (y: number) => r3(H - y);
  const P = (p: Pt) => `${r3(p[0])},${Y(p[1])}`;
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, 'Droid Sans Fallback', 'Noto Sans CJK SC', sans-serif">`);
  if ((o.paper ?? "#fff") !== "none") out.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="${o.paper ?? "#fff"}"/>`);
  out.push(`<g fill="none" stroke="${col}" stroke-linecap="round" stroke-linejoin="round">`);
  // View lines first (in index order per view, for data-line), then the rest.
  const pen = (p: Pen) => `stroke-width="${WIDTH[p]}"${DASH[p] ? ` stroke-dasharray="${DASH[p]!.join(" ")}"` : ""}`;
  for (const l of r.lines) {
    const pn = penOf(l);
    const id = o.ids ? ` data-view="${esc(l.view)}" data-line="${l.index}"${l.broken ? ` data-broken="${esc(l.broken)}"` : ""}` : "";
    if (l.circle && l.pts.length > 2 && Math.hypot(l.pts[0]![0] - l.pts[l.pts.length - 1]![0], l.pts[0]![1] - l.pts[l.pts.length - 1]![1]) < 1e-6) out.push(`<circle cx="${r3(l.circle.c[0])}" cy="${Y(l.circle.c[1])}" r="${r3(l.circle.r)}" ${pen(pn)}${id}/>`);
    else if (l.pts.length === 2) out.push(`<line x1="${r3(l.pts[0]![0])}" y1="${Y(l.pts[0]![1])}" x2="${r3(l.pts[1]![0])}" y2="${Y(l.pts[1]![1])}" ${pen(pn)}${id}/>`);
    else out.push(`<polyline points="${l.pts.map(P).join(" ")}" ${pen(pn)}${id}/>`);
  }
  let dimText = 0;
  for (const p of r.prims) {
    switch (p.t) {
      case "line":
        if (ofLines(p.pen)) break; // drawn above from r.lines
        out.push(`<line x1="${r3(p.a[0])}" y1="${Y(p.a[1])}" x2="${r3(p.b[0])}" y2="${Y(p.b[1])}" ${pen(p.pen)}/>`);
        break;
      case "path":
        if (ofLines(p.pen)) break;
        out.push(`<${p.closed ? "polygon" : "polyline"} points="${p.pts.map(P).join(" ")}" ${pen(p.pen)}/>`);
        break;
      case "circle":
        if (ofLines(p.pen)) break;
        out.push(`<circle cx="${r3(p.c[0])}" cy="${Y(p.c[1])}" r="${r3(p.r)}" ${pen(p.pen)}/>`);
        break;
      case "arrow":
        out.push(`<polygon points="${p.pts.map(P).join(" ")}" fill="${col}" stroke="none"/>`);
        break;
      case "text": {
        const anchor = p.anchor && p.anchor !== "start" ? ` text-anchor="${p.anchor}"` : "";
        const rot = p.angle ? ` transform="rotate(${r3(-p.angle)} ${r3(p.at[0])} ${Y(p.at[1])})"` : "";
        const dim = o.ids && p.size === 3.5 ? ` data-dim="${dimText++}"` : "";
        out.push(`<text x="${r3(p.at[0])}" y="${Y(p.at[1])}" font-size="${p.size}"${p.bold ? ' font-weight="bold"' : ""}${anchor}${rot} fill="${col}" stroke="none"${dim}${o.ids && p.view ? ` data-name="${esc(p.view)}"` : ""}>${esc(p.text)}</text>`);
        break;
      }
    }
  }
  out.push("</g></svg>");
  return out.join("\n");
}

// ── DXF ──────────────────────────────────────────────────────────────────────

const LAYER: Record<Pen | "text", string> = { visible: "VISIBLE", hidden: "HIDDEN", thin: "THIN", frame: "FRAME", chain: "SECTION_LINE", cut: "SECTION_ENDS", hatch: "HATCH", text: "TEXT" };

function dxfText(s: string): string {
  let o = "";
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch === "Ø" || ch === "⌀") o += "%%c";
    else if (c < 128) o += ch;
    else o += `\\U+${c.toString(16).toUpperCase().padStart(4, "0")}`;
  }
  return o;
}

/** The sheet as a DXF R12 (ASCII) drawing. */
export function writeDxf(r: RenderedDrawing): string {
  const g: string[] = [];
  const put = (code: number, v: string | number) => g.push(String(code), typeof v === "number" ? r3(v) : v);
  put(0, "SECTION"); put(2, "HEADER");
  put(9, "$ACADVER"); put(1, "AC1009");
  put(9, "$EXTMIN"); put(10, 0); put(20, 0);
  put(9, "$EXTMAX"); put(10, r.sheet[0]); put(20, r.sheet[1]);
  put(0, "ENDSEC");
  put(0, "SECTION"); put(2, "TABLES");
  put(0, "TABLE"); put(2, "LTYPE"); put(70, 3);
  put(0, "LTYPE"); put(2, "CONTINUOUS"); put(70, 0); put(3, "Solid line"); put(72, 65); put(73, 0); put(40, 0);
  put(0, "LTYPE"); put(2, "DASHED"); put(70, 0); put(3, "__ __ __"); put(72, 65); put(73, 2); put(40, 3.7); put(49, 2.5); put(49, -1.2);
  put(0, "LTYPE"); put(2, "CHAIN"); put(70, 0); put(3, "____ _ ____ _"); put(72, 65); put(73, 4); put(40, 11.4); put(49, 8); put(49, -1.2); put(49, 1); put(49, -1.2);
  put(0, "ENDTAB");
  const layers = Object.values(LAYER);
  put(0, "TABLE"); put(2, "LAYER"); put(70, layers.length);
  for (const l of layers) { put(0, "LAYER"); put(2, l); put(70, 0); put(62, 7); put(6, l === LAYER.hidden ? "DASHED" : l === LAYER.chain ? "CHAIN" : "CONTINUOUS"); }
  put(0, "ENDTAB");
  put(0, "ENDSEC");
  put(0, "SECTION"); put(2, "ENTITIES");
  const line = (a: Pt, b: Pt, layer: string) => { put(0, "LINE"); put(8, layer); put(10, a[0]); put(20, a[1]); put(30, 0); put(11, b[0]); put(21, b[1]); put(31, 0); };
  const poly = (pts: Pt[], layer: string, closed = false) => {
    put(0, "POLYLINE"); put(8, layer); put(66, 1); put(10, 0); put(20, 0); put(30, 0); put(70, closed ? 1 : 0);
    for (const p of pts) { put(0, "VERTEX"); put(8, layer); put(10, p[0]); put(20, p[1]); put(30, 0); }
    put(0, "SEQEND"); put(8, layer);
  };
  for (const l of r.lines) {
    const layer = LAYER[penOf(l)];
    const closed = l.pts.length > 2 && Math.hypot(l.pts[0]![0] - l.pts[l.pts.length - 1]![0], l.pts[0]![1] - l.pts[l.pts.length - 1]![1]) < 1e-6;
    if (l.circle && closed) { put(0, "CIRCLE"); put(8, layer); put(10, l.circle.c[0]); put(20, l.circle.c[1]); put(30, 0); put(40, l.circle.r); }
    else if (l.circle && l.pts.length > 2) {
      // An arc: from its end points' angles, counter-clockwise from the first to the last as sampled.
      const ang = (p: Pt) => (Math.atan2(p[1] - l.circle!.c[1], p[0] - l.circle!.c[0]) * 180) / Math.PI;
      const a0 = ang(l.pts[0]!), a1 = ang(l.pts[l.pts.length - 1]!), am = ang(l.pts[Math.floor(l.pts.length / 2)]!);
      const ccw = ((am - a0 + 360) % 360) < ((a1 - a0 + 360) % 360);
      put(0, "ARC"); put(8, layer); put(10, l.circle.c[0]); put(20, l.circle.c[1]); put(30, 0); put(40, l.circle.r); put(50, ccw ? a0 : a1); put(51, ccw ? a1 : a0);
    } else if (l.pts.length === 2) line(l.pts[0]!, l.pts[1]!, layer);
    else poly(l.pts, layer);
  }
  for (const p of r.prims) {
    if (p.t === "line" && !ofLines(p.pen)) line(p.a, p.b, LAYER[p.pen]);
    else if (p.t === "path" && !ofLines(p.pen)) poly(p.pts, LAYER[p.pen], p.closed);
    else if (p.t === "circle" && !ofLines(p.pen)) { put(0, "CIRCLE"); put(8, LAYER[p.pen]); put(10, p.c[0]); put(20, p.c[1]); put(30, 0); put(40, p.r); }
    else if (p.t === "arrow") {
      // SOLID's corners go 1, 2, 4, 3; a triangle repeats its last corner.
      const [a, b, c] = p.pts;
      put(0, "SOLID"); put(8, LAYER.thin); put(10, a[0]); put(20, a[1]); put(30, 0); put(11, b[0]); put(21, b[1]); put(31, 0); put(12, c[0]); put(22, c[1]); put(32, 0); put(13, c[0]); put(23, c[1]); put(33, 0);
    } else if (p.t === "text") {
      const h = { start: 0, middle: 1, end: 2 }[p.anchor ?? "start"];
      put(0, "TEXT"); put(8, LAYER.text); put(10, p.at[0]); put(20, p.at[1]); put(30, 0); put(40, p.size); put(1, dxfText(p.text));
      if (p.angle) put(50, p.angle);
      if (h) { put(72, h); put(11, p.at[0]); put(21, p.at[1]); put(31, 0); }
    }
  }
  put(0, "ENDSEC");
  put(0, "EOF");
  return `${g.join("\n")}\n`;
}

export interface DxfEntity { type: string; layer: string; codes: Record<number, string[]> }

/** Read a DXF's entities (ASCII): each with its layer and group codes; polylines with their vertices folded in. */
export function readDxf(text: string): { version?: string; layers: string[]; entities: DxfEntity[] } {
  const ln = text.split(/\r?\n/);
  const pairs: [number, string][] = [];
  for (let i = 0; i + 1 < ln.length; i += 2) pairs.push([Number(ln[i]!.trim()), ln[i + 1]!.trim()]);
  let version: string | undefined;
  const layers: string[] = [];
  const entities: DxfEntity[] = [];
  let section = "", table = "", cur: DxfEntity | undefined, poly: DxfEntity | undefined;
  for (let i = 0; i < pairs.length; i++) {
    const [c, v] = pairs[i]!;
    if (c === 9 && v === "$ACADVER") version = pairs[i + 1]?.[1];
    if (c === 0 && v === "SECTION") { section = pairs[i + 1]?.[1] ?? ""; continue; }
    if (c === 0 && v === "TABLE") { table = pairs[i + 1]?.[1] ?? ""; continue; }
    if (section === "TABLES" && table === "LAYER" && c === 0 && v === "LAYER") { const n = pairs.slice(i + 1).find(([k]) => k === 2); if (n) layers.push(n[1]); continue; }
    if (section !== "ENTITIES") continue;
    if (c === 0) {
      if (cur && cur !== poly) entities.push(cur);
      if (v === "VERTEX" && poly) { cur = { type: "VERTEX", layer: poly.layer, codes: {} }; continue; }
      if (v === "SEQEND") { if (poly) entities.push(poly); poly = undefined; cur = undefined; continue; }
      if (v === "ENDSEC" || v === "EOF") { cur = undefined; continue; }
      cur = { type: v, layer: "", codes: {} };
      if (v === "POLYLINE") poly = cur;
      continue;
    }
    if (!cur) continue;
    if (cur.type === "VERTEX" && poly) {
      if (c === 10 || c === 20) (poly.codes[c === 10 ? 1010 : 1020] ??= []).push(v);
      continue;
    }
    if (c === 8) cur.layer = v;
    (cur.codes[c] ??= []).push(v);
  }
  return { ...(version ? { version } : {}), layers, entities };
}

// ── PDF ──────────────────────────────────────────────────────────────────────

/** Can Helvetica (WinAnsiEncoding, as used here) show this character? */
const winAnsi = (ch: string) => {
  const c = ch.codePointAt(0)!;
  return ch === "⌀" || (c >= 32 && c < 127) || (c >= 0xa0 && c <= 0xff);
};

/** WinAnsi bytes for Helvetica, as a PDF string literal's body; characters it lacks are left out. */
function pdfStr(s: string): string {
  let o = "";
  for (const ch of s) {
    const c = ch === "⌀" ? 0xd8 : ch.codePointAt(0)!;
    if (c === 0x28 || c === 0x29 || c === 0x5c) o += `\\${ch}`;
    else if (c >= 32 && c < 127) o += ch;
    else if (c >= 0xa0 && c <= 0xff) o += `\\${c.toString(8).padStart(3, "0")}`;
  }
  return o;
}

export interface PdfOptions {
  /**
   * A font for the characters Helvetica hasn't got (Chinese, Japanese, Korean, …; Niulang D0201): its TrueType bytes
   * and the font read from them. The glyphs used are embedded as a subset (CIDFontType2, Identity-H) with a ToUnicode
   * map, so the text reads back. Without it those characters are left out, as before.
   */
  cjk?: { bytes: Uint8Array; font: Font; name?: string };
}

/** A text cut into runs: Helvetica's characters, the CJK font's (as glyph ids), and those neither has (dropped). */
type Run = { f: "latin"; s: string } | { f: "cjk"; glyphs: number[]; chars: string[] };
function runsOf(text: string, cjk: Font | undefined): Run[] {
  const out: Run[] = [];
  for (const ch of text) {
    if (winAnsi(ch)) {
      const last = out[out.length - 1];
      if (last?.f === "latin") last.s += ch;
      else out.push({ f: "latin", s: ch });
      continue;
    }
    const g = cjk?.glyphIndex(ch.codePointAt(0)!) ?? 0;
    if (!g) continue;
    const last = out[out.length - 1];
    if (last?.f === "cjk") { last.glyphs.push(g); last.chars.push(ch); }
    else out.push({ f: "cjk", glyphs: [g], chars: [ch] });
  }
  // Trim the ends (as the Helvetica-only writer did).
  if (out[0]?.f === "latin") out[0].s = out[0].s.replace(/^\s+/, "");
  const end = out[out.length - 1];
  if (end?.f === "latin") end.s = end.s.replace(/\s+$/, "");
  return out.filter((r) => (r.f === "latin" ? r.s.length > 0 : r.glyphs.length > 0));
}

const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, "0");
/** A character as UTF-16 hex (a surrogate pair beyond the BMP), for the ToUnicode map. */
const utf16 = (ch: string) => {
  const c = ch.codePointAt(0)!;
  if (c < 0x10000) return hex4(c);
  const d = c - 0x10000;
  return hex4(0xd800 + (d >> 10)) + hex4(0xdc00 + (d & 0x3ff));
};

/** The sheet as a one-page PDF (bytes, latin1 text). */
export function writePdf(r: RenderedDrawing, title = "Drawing", o: PdfOptions = {}): Uint8Array {
  const [W, H] = r.sheet;
  const k = 72 / 25.4;
  const c: string[] = [`${r3(k)} 0 0 ${r3(k)} 0 0 cm`, "1 J 1 j 0 0 0 RG 0 0 0 rg"];
  let pen: Pen | undefined;
  const setPen = (p: Pen) => {
    if (p === pen) return;
    pen = p;
    c.push(`${WIDTH[p]} w ${DASH[p] ? `[${DASH[p]!.join(" ")}] 0 d` : "[] 0 d"}`);
  };
  const path = (pts: Pt[], closed?: boolean) => c.push(`${pts.map((p, i) => `${r3(p[0])} ${r3(p[1])} ${i ? "l" : "m"}`).join(" ")} ${closed ? "s" : "S"}`);
  const circle = (cc: Pt, rr: number) => {
    // Four Bézier quarters (κ = 0.5523).
    const K = 0.5523 * rr, [x, y] = cc;
    c.push(`${r3(x + rr)} ${r3(y)} m ${r3(x + rr)} ${r3(y + K)} ${r3(x + K)} ${r3(y + rr)} ${r3(x)} ${r3(y + rr)} c ${r3(x - K)} ${r3(y + rr)} ${r3(x - rr)} ${r3(y + K)} ${r3(x - rr)} ${r3(y)} c ${r3(x - rr)} ${r3(y - K)} ${r3(x - K)} ${r3(y - rr)} ${r3(x)} ${r3(y - rr)} c ${r3(x + K)} ${r3(y - rr)} ${r3(x + rr)} ${r3(y - K)} ${r3(x + rr)} ${r3(y)} c S`);
  };
  for (const l of r.lines) {
    setPen(penOf(l));
    const closed = l.pts.length > 2 && Math.hypot(l.pts[0]![0] - l.pts[l.pts.length - 1]![0], l.pts[0]![1] - l.pts[l.pts.length - 1]![1]) < 1e-6;
    if (l.circle && closed) circle(l.circle.c, l.circle.r);
    else path(l.pts);
  }
  // The CJK glyphs used, first pass: the subset numbers them in this order.
  const cjkFont = o.cjk?.font;
  const texts = r.prims.filter((p): p is Extract<Prim, { t: "text" }> => p.t === "text").map((p) => ({ p, runs: runsOf(p.text, cjkFont) }));
  const used: number[] = [];
  const toChar = new Map<number, string>();
  for (const t of texts) for (const run of t.runs) if (run.f === "cjk") run.glyphs.forEach((g, i) => { if (!toChar.has(g)) { toChar.set(g, run.chars[i]!); used.push(g); } });
  const sub = used.length && o.cjk ? subsetFont(o.cjk.bytes, used, toChar) : undefined;
  const em = (g: number) => (sub ? sub.advances[sub.gid.get(g)!]! / sub.unitsPerEm : 1);
  let ti = 0;
  for (const p of r.prims) {
    if (p.t === "line" && !ofLines(p.pen)) { setPen(p.pen); path([p.a, p.b]); }
    else if (p.t === "path" && !ofLines(p.pen)) { setPen(p.pen); path(p.pts, p.closed); }
    else if (p.t === "circle" && !ofLines(p.pen)) { setPen(p.pen); circle(p.c, p.r); }
    else if (p.t === "arrow") c.push(`${p.pts.map((q, i) => `${r3(q[0])} ${r3(q[1])} ${i ? "l" : "m"}`).join(" ")} f`);
    else if (p.t === "text") {
      const runs = texts[ti++]!.runs;
      if (!runs.length) continue;
      // Helvetica's widths are a FITTED average (0.55 em); the CJK font's are its own advances.
      const w = runs.reduce((s, run) => s + (run.f === "latin" ? run.s.length * 0.55 : run.glyphs.reduce((x, g) => x + em(g), 0)), 0) * p.size;
      const shift = p.anchor === "middle" ? -w / 2 : p.anchor === "end" ? -w : 0;
      const a = ((p.angle ?? 0) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
      const x = p.at[0] + shift * ca, y = p.at[1] + shift * sa;
      const parts: string[] = [];
      for (const run of runs) {
        if (run.f === "latin") parts.push(`/${p.bold ? "F2" : "F1"} ${r3(p.size)} Tf (${pdfStr(run.s)}) Tj`);
        // The CJK font has no bold: drawn filled and stroked (render mode 2) for a bold text.
        else parts.push(`/F3 ${r3(p.size)} Tf${p.bold ? ` 2 Tr ${r3(p.size * 0.035)} w` : ""} <${run.glyphs.map((g) => hex4(sub!.gid.get(g)!)).join("")}> Tj${p.bold ? " 0 Tr" : ""}`);
      }
      if (p.bold && runs.some((x) => x.f === "cjk")) pen = undefined; // the line width changed
      c.push(`BT ${r3(ca)} ${r3(sa)} ${r3(-sa)} ${r3(ca)} ${r3(x)} ${r3(y)} Tm ${parts.join(" ")} ET`);
    }
  }
  const content = c.join("\n");
  const fonts = ["<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"];
  // Objects: 1 catalog, 2 pages, 3 page, 4 content, 5–6 Helvetica, then the CJK font's five, then the info.
  const objs: string[] = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "", `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, ...fonts];
  let fontRes = "/F1 5 0 R /F2 6 0 R";
  if (sub) {
    const n = objs.length + 1; // Type0 n, CIDFont n+1, descriptor n+2, file n+3, ToUnicode n+4
    const s = 1000 / sub.unitsPerEm;
    // A subset's name: six capitals from the glyphs it holds (PDF 1.7 §9.6.4), then the font's.
    let h = 0;
    for (const g of used) h = (h * 31 + g) >>> 0;
    const tagName = Array.from({ length: 6 }, (_, i) => String.fromCharCode(65 + (Math.floor(h / 26 ** i) % 26))).join("");
    const base = `${tagName}+${(o.cjk!.name ?? o.cjk!.font.family ?? "CJK").replace(/[^A-Za-z0-9-]/g, "")}`;
    const widths = sub.advances.map((a) => Math.round(a * s)).join(" ");
    const bfchar = used.map((g) => `<${hex4(sub.gid.get(g)!)}> <${utf16(toChar.get(g)!)}>`);
    const blocks: string[] = [];
    for (let i = 0; i < bfchar.length; i += 100) blocks.push(`${Math.min(100, bfchar.length - i)} beginbfchar\n${bfchar.slice(i, i + 100).join("\n")}\nendbfchar`);
    const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${blocks.join("\n")}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
    let file = "";
    for (let i = 0; i < sub.bytes.length; i += 8192) file += String.fromCharCode(...sub.bytes.subarray(i, i + 8192));
    objs.push(
      `<< /Type /Font /Subtype /Type0 /BaseFont /${base} /Encoding /Identity-H /DescendantFonts [${n + 1} 0 R] /ToUnicode ${n + 4} 0 R >>`,
      `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${base} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${n + 2} 0 R /DW 1000 /W [0 [${widths}]] /CIDToGIDMap /Identity >>`,
      `<< /Type /FontDescriptor /FontName /${base} /Flags 4 /FontBBox [${sub.bbox.map((v) => Math.round(v * s)).join(" ")}] /ItalicAngle 0 /Ascent ${Math.round(sub.ascender * s)} /Descent ${Math.round(sub.descender * s)} /CapHeight ${Math.round(sub.ascender * s)} /StemV 80 /FontFile2 ${n + 3} 0 R >>`,
      `<< /Length ${file.length} /Length1 ${file.length} >>\nstream\n${file}\nendstream`,
      `<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`,
    );
    fontRes += ` /F3 ${n} 0 R`;
  }
  objs[2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${r3(W * k)} ${r3(H * k)}] /Resources << /Font << ${fontRes} >> >> /Contents 4 0 R >>`;
  objs.push(`<< /Title ${pdfTitle(title)} /Producer (Niulang) >>`);
  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offs: number[] = [];
  objs.forEach((ob, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${ob}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((x) => `${String(x).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${objs.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

/** The document title: plain when Helvetica's characters do, else UTF-16BE with its byte order mark (PDF text string). */
function pdfTitle(t: string): string {
  if ([...t].every(winAnsi)) return `(${pdfStr(t).trim()})`;
  return `<FEFF${[...t].map(utf16).join("")}>`;
}

export type { Prim };
