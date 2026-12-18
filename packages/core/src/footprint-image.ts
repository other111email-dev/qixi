/**
 * A footprint as a picture the model can look at (D0308, batch 13 item 6): the library view's
 * footprint box (apps/zhinu/web/src/FootprintChooser.tsx FootprintPreview: courtyard dashed, fab
 * blue, silkscreen dark, pads filled with their numbers, drills as holes) rasterised by plain code
 * into a palette PNG, with a legend of pad → net under it. No canvas, no DOM, no dependency, so it
 * runs in the chat host, the MCP bridge and the browser alike (portable, D0019).
 *
 * Models that can't see images get `footprintShape` / geometry text instead (hard rule 1, D0009);
 * the tools always send both.
 */
import type { Footprint } from "./footprints.ts";

export interface FootprintPicture {
  mediaType: "image/png";
  /** base64, no data: prefix. */
  data: string;
  width: number;
  height: number;
  /** mm per pixel of the drawing. */
  scale: number;
}

// Palette: the light theme's look (fixed colours: the model has no theme).
const PALETTE: [number, number, number][] = [
  [255, 255, 255], // 0 background
  [150, 150, 150], // 1 courtyard
  [70, 120, 200], // 2 fab
  [40, 40, 40], // 3 silkscreen
  [200, 75, 95], // 4 pad
  [255, 255, 255], // 5 pad number / drill
  [205, 205, 205], // 6 non-copper pad (paste/mask only)
  [90, 90, 90], // 7 legend text
  [225, 130, 30], // 8 pad 1 ring
];

class Canvas {
  readonly px: Uint8Array;
  readonly w: number;
  readonly h: number;
  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.px = new Uint8Array(w * h);
  }
  set(x: number, y: number, c: number) {
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.px[y * this.w + x] = c;
  }
  /** Even-odd fill sampled at pixel centres. */
  fillPolygon(pts: { x: number; y: number }[], c: number) {
    if (pts.length < 3) return;
    let y0 = Infinity, y1 = -Infinity;
    for (const p of pts) (y0 = Math.min(y0, p.y)), (y1 = Math.max(y1, p.y));
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(this.h - 1, Math.ceil(y1)); y++) {
      const sy = y + 0.5, xs: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
        if ((a.y <= sy) !== (b.y <= sy)) xs.push(a.x + ((sy - a.y) / (b.y - a.y)) * (b.x - a.x));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(0, Math.ceil(xs[k]! - 0.5)); x <= Math.min(this.w - 1, Math.floor(xs[k + 1]! - 0.5)); x++) this.px[y * this.w + x] = c;
    }
  }
  fillCircle(cx: number, cy: number, r: number, c: number) {
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r) this.set(x, y, c);
  }
  /** A thick line with round ends. */
  line(a: { x: number; y: number }, b: { x: number; y: number }, width: number, c: number) {
    const hw = Math.max(width, 1) / 2;
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    if (len > 0) {
      const nx = (-dy / len) * hw, ny = (dx / len) * hw;
      this.fillPolygon([{ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny }], c);
    }
    if (hw > 0.8) (this.fillCircle(a.x, a.y, hw, c), this.fillCircle(b.x, b.y, hw, c));
  }
  polyline(pts: { x: number; y: number }[], width: number, c: number, dash?: number) {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!;
      if (!dash) this.line(a, b, width, c);
      else {
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        for (let t = 0; t < len; t += dash * 2) {
          const t1 = Math.min(len, t + dash);
          this.line({ x: a.x + ((b.x - a.x) * t) / len, y: a.y + ((b.y - a.y) * t) / len }, { x: a.x + ((b.x - a.x) * t1) / len, y: a.y + ((b.y - a.y) * t1) / len }, width, c);
        }
      }
    }
  }
}

// ---------- A 5 × 7 font (ours) ----------

const GLYPHS: Record<string, string> = {
  "0": "01110 10001 10011 10101 11001 10001 01110", "1": "00100 01100 00100 00100 00100 00100 01110", "2": "01110 10001 00001 00010 00100 01000 11111",
  "3": "11110 00001 00001 01110 00001 00001 11110", "4": "00010 00110 01010 10010 11111 00010 00010", "5": "11111 10000 11110 00001 00001 10001 01110",
  "6": "00110 01000 10000 11110 10001 10001 01110", "7": "11111 00001 00010 00100 01000 01000 01000", "8": "01110 10001 10001 01110 10001 10001 01110",
  "9": "01110 10001 10001 01111 00001 00010 01100", A: "01110 10001 10001 11111 10001 10001 10001", B: "11110 10001 10001 11110 10001 10001 11110",
  C: "01110 10001 10000 10000 10000 10001 01110", D: "11100 10010 10001 10001 10001 10010 11100", E: "11111 10000 10000 11110 10000 10000 11111",
  F: "11111 10000 10000 11110 10000 10000 10000", G: "01110 10001 10000 10111 10001 10001 01111", H: "10001 10001 10001 11111 10001 10001 10001",
  I: "01110 00100 00100 00100 00100 00100 01110", J: "00111 00010 00010 00010 00010 10010 01100", K: "10001 10010 10100 11000 10100 10010 10001",
  L: "10000 10000 10000 10000 10000 10000 11111", M: "10001 11011 10101 10101 10001 10001 10001", N: "10001 10001 11001 10101 10011 10001 10001",
  O: "01110 10001 10001 10001 10001 10001 01110", P: "11110 10001 10001 11110 10000 10000 10000", Q: "01110 10001 10001 10001 10101 10010 01101",
  R: "11110 10001 10001 11110 10100 10010 10001", S: "01111 10000 10000 01110 00001 00001 11110", T: "11111 00100 00100 00100 00100 00100 00100",
  U: "10001 10001 10001 10001 10001 10001 01110", V: "10001 10001 10001 10001 10001 01010 00100", W: "10001 10001 10001 10101 10101 10101 01010",
  X: "10001 10001 01010 00100 01010 10001 10001", Y: "10001 10001 01010 00100 00100 00100 00100", Z: "11111 00001 00010 00100 01000 10000 11111",
  "-": "00000 00000 00000 11111 00000 00000 00000", _: "00000 00000 00000 00000 00000 00000 11111", ".": "00000 00000 00000 00000 00000 01100 01100",
  ":": "00000 01100 01100 00000 01100 01100 00000", "/": "00001 00010 00010 00100 01000 01000 10000", "(": "00010 00100 01000 01000 01000 00100 00010",
  ")": "01000 00100 00010 00010 00010 00100 01000", "+": "00000 00100 00100 11111 00100 00100 00000", "~": "00000 00000 01000 10101 00010 00000 00000",
  "=": "00000 00000 11111 00000 11111 00000 00000", ",": "00000 00000 00000 00000 01100 00100 01000", "?": "01110 10001 00001 00010 00100 00000 00100",
  "*": "00000 10101 01110 11111 01110 10101 00000", "#": "01010 01010 11111 01010 11111 01010 01010", "'": "00100 00100 01000 00000 00000 00000 00000",
};
const glyph = (ch: string) => GLYPHS[ch.toUpperCase()] ?? GLYPHS["?"]!;

/** Text width in pixels at a scale (5 px per glyph + 1 between, times scale). */
const textWidth = (s: string, scale: number) => Math.max(0, s.length * 6 - 1) * scale;

function drawText(cv: Canvas, s: string, x: number, y: number, scale: number, c: number) {
  for (let i = 0; i < s.length; i++) {
    if (s[i] === " ") continue;
    const rows = glyph(s[i]!).split(" ");
    rows.forEach((row, ry) => {
      for (let rx = 0; rx < 5; rx++) if (row[rx] === "1") for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) cv.set(Math.round(x + (i * 6 + rx) * scale + dx), Math.round(y + ry * scale + dy), c);
    });
  }
}

// ---------- PNG (palette, stored deflate) ----------

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const v of b) c = CRC[(c ^ v) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];

function chunk(type: string, data: Uint8Array): number[] {
  const td = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) td[i] = type.charCodeAt(i);
  td.set(data, 4);
  return [...u32(data.length), ...td, ...u32(crc32(td))];
}

/** zlib stream of stored (uncompressed) deflate blocks, with a run-length pass first not needed: palette rows are small. */
function zlibStored(raw: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const out = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  out[0] = 0x78, out[1] = 0x01;
  let o = 2;
  for (let b = 0; b < blocks; b++) {
    const start = b * 65535, len = Math.min(65535, raw.length - start);
    out[o++] = b === blocks - 1 ? 1 : 0;
    out[o++] = len & 255, out[o++] = len >>> 8, out[o++] = ~len & 255, out[o++] = (~len >>> 8) & 255;
    out.set(raw.subarray(start, start + len), o);
    o += len;
  }
  let a = 1, s = 0;
  for (const v of raw) (a = (a + v) % 65521), (s = (s + a) % 65521);
  out.set(u32(((s << 16) | a) >>> 0), o);
  return out;
}

function encodePng(cv: Canvas): Uint8Array {
  const raw = new Uint8Array((cv.w + 1) * cv.h);
  for (let y = 0; y < cv.h; y++) raw.set(cv.px.subarray(y * cv.w, (y + 1) * cv.w), y * (cv.w + 1) + 1);
  const ihdr = new Uint8Array([...u32(cv.w), ...u32(cv.h), 8, 3, 0, 0, 0]);
  const plte = new Uint8Array(PALETTE.flat());
  return new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...chunk("IHDR", ihdr), ...chunk("PLTE", plte), ...chunk("IDAT", zlibStored(raw)), ...chunk("IEND", new Uint8Array())]);
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function base64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i]! << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    s += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + (i + 1 < b.length ? B64[(n >> 6) & 63]! : "=") + (i + 2 < b.length ? B64[n & 63]! : "=");
  }
  return s;
}

// ---------- The drawing ----------

/** RotatePoint, counter-clockwise as drawn (y down), as footprint-geometry.ts. */
function rot(p: { x: number; y: number }, deg: number) {
  const a = (deg * Math.PI) / 180, s = Math.sin(a), c = Math.cos(a);
  return { x: p.x * c + p.y * s, y: p.y * c - p.x * s };
}

/** A pad's outline in its own frame, mm (rounded rect / oval / circle as polygons). */
function padOutline(shape: string, w: number, h: number): { x: number; y: number }[] {
  const r = shape === "circle" || shape === "oval" ? Math.min(w, h) / 2 : shape === "roundrect" ? Math.min(w, h) * 0.25 : 0;
  if (r <= 0) return [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
  const out: { x: number; y: number }[] = [];
  const corners = [{ x: w / 2 - r, y: -h / 2 + r, a0: -90 }, { x: w / 2 - r, y: h / 2 - r, a0: 0 }, { x: -w / 2 + r, y: h / 2 - r, a0: 90 }, { x: -w / 2 + r, y: -h / 2 + r, a0: 180 }];
  for (const c of corners) for (let k = 0; k <= 8; k++) {
    const t = ((c.a0 + (k * 90) / 8) * Math.PI) / 180;
    out.push({ x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t) });
  }
  return out;
}

export interface FootprintPictureOptions {
  /** Net of each pad number (placed parts). */
  nets?: Record<string, string | null>;
  /** The line over the legend (e.g. "J1: Connector_PinHeader_2.54mm:…"). */
  title?: string;
  /** Longest side of the drawing in pixels (default 480). */
  size?: number;
}

/** Draw a footprint (its own frame, mm, y down) to a PNG. */
export function footprintPicture(fp: Footprint, opts: FootprintPictureOptions = {}): FootprintPicture {
  const margin = 0.6;
  const xs = [fp.bounds.x0, fp.bounds.x1, ...fp.pads.flatMap((p) => [p.x - Math.max(p.w, p.h) / 2, p.x + Math.max(p.w, p.h) / 2])];
  const ys = [fp.bounds.y0, fp.bounds.y1, ...fp.pads.flatMap((p) => [p.y - Math.max(p.w, p.h) / 2, p.y + Math.max(p.w, p.h) / 2])];
  const x0 = Math.min(...xs) - margin, y0 = Math.min(...ys) - margin;
  const wmm = Math.max(...xs) + margin - x0, hmm = Math.max(...ys) + margin - y0;
  const size = Math.min(1024, Math.max(160, opts.size ?? 480));
  const k = size / Math.max(wmm, hmm, 1); // px per mm
  const dw = Math.max(160, Math.ceil(wmm * k)), dh = Math.ceil(hmm * k);

  // Legend: title, then "pad: net" entries wrapped to the width.
  const ts = 2; // legend text scale
  const lines: string[] = [];
  if (opts.title) lines.push(...wrap(opts.title, Math.floor(dw / (6 * ts))));
  lines.push(`${fp.pads.filter((p) => p.copper).length} PADS, 1 MM = ${Math.round(k)} PX`);
  if (opts.nets) {
    const entries = [...new Set(fp.pads.filter((p) => p.number).map((p) => p.number))].map((n) => `${n}=${opts.nets![n] ?? "-"}`);
    lines.push(...wrap(entries.join("  "), Math.floor(dw / (6 * ts))));
  }
  const legendH = lines.length * 9 * ts + 8;
  const cv = new Canvas(dw, dh + legendH);
  const P = (p: { x: number; y: number }) => ({ x: (p.x - x0) * k, y: (p.y - y0) * k });

  // Drawings: the preview's three layers (courtyard dashed, fab, silkscreen), front side.
  const layerColour = (l: string) => (l === "F.CrtYd" ? 1 : l === "F.Fab" ? 2 : l === "F.SilkS" ? 3 : undefined);
  for (const g of fp.graphics) {
    const c = layerColour(g.layer);
    if (c === undefined) continue;
    const w = Math.max(g.width * k, 1);
    const dash = c === 1 ? Math.max(3, 0.2 * k) : undefined;
    if (g.kind === "line") cv.polyline([P(g.a), P(g.b)], w, c, dash);
    else if (g.kind === "rect") cv.polyline([P(g.a), P({ x: g.b.x, y: g.a.y }), P(g.b), P({ x: g.a.x, y: g.b.y }), P(g.a)], w, c, dash);
    else if (g.kind === "poly") cv.polyline([...g.pts, g.pts[0]!].map(P), w, c, dash);
    else if (g.kind === "circle") cv.polyline(Array.from({ length: 49 }, (_, i) => P({ x: g.c.x + g.r * Math.cos((i * Math.PI) / 24), y: g.c.y + g.r * Math.sin((i * Math.PI) / 24) })), w, c, dash);
    else {
      const pts = arcPolyline(g.start, g.mid, g.end);
      cv.polyline(pts.map(P), w, c, dash);
    }
  }
  // Pads, then drills, then numbers.
  const sorted = [...fp.pads].sort((a, b) => Number(a.copper) - Number(b.copper));
  for (const p of sorted) {
    const outline = padOutline(p.shape, p.w, p.h).map((q) => P({ x: p.x + rot(q, p.angle).x, y: p.y + rot(q, p.angle).y }));
    if (p.type === "np_thru_hole") cv.polyline([...outline, outline[0]!], 1.5, 1);
    else cv.fillPolygon(outline, p.copper ? 4 : 6);
    if (p.drill > 0) {
      const c = P(p);
      cv.fillCircle(c.x, c.y, (p.drill / 2) * k, 5);
    }
  }
  const pin1 = fp.pads.find((p) => p.copper && p.number === "1");
  if (pin1) {
    const outline = padOutline(pin1.shape, pin1.w, pin1.h).map((q) => P({ x: pin1.x + rot(q, pin1.angle).x, y: pin1.y + rot(q, pin1.angle).y }));
    cv.polyline([...outline, outline[0]!], 2, 8);
  }
  for (const p of fp.pads) {
    if (!p.copper || !p.number) continue;
    const c = P(p);
    const room = Math.min(p.w, p.h) * k * 0.6;
    const scale = Math.max(1, Math.min(4, Math.floor(room / 7)));
    const tw = textWidth(p.number, scale);
    const inside = Math.min(p.w, p.h) * k >= 7 * scale && Math.max(p.w, p.h) * k >= tw;
    drawText(cv, p.number, c.x - tw / 2, c.y - (7 * scale) / 2, scale, inside ? (p.drill > 0 && p.drill * k > tw ? 3 : 5) : 3);
  }
  // Legend.
  for (let y = dh; y < dh + 2; y++) for (let x = 0; x < dw; x++) cv.set(x, y, 6);
  lines.forEach((l, i) => drawText(cv, l, 6, dh + 6 + i * 9 * ts, ts, 7));
  return { mediaType: "image/png", data: base64(encodePng(cv)), width: cv.w, height: cv.h, scale: 1 / k };
}

function wrap(s: string, cols: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of s.split(/\s+/)) {
    if (!word) continue;
    if (line && (line.length + 1 + word.length) > cols) (out.push(line), (line = ""));
    line = line ? `${line} ${word}` : word;
    while (line.length > cols) (out.push(line.slice(0, cols)), (line = line.slice(cols)));
  }
  if (line) out.push(line);
  return out.length ? out : [""];
}

function arcPolyline(a: { x: number; y: number }, m: { x: number; y: number }, b: { x: number; y: number }) {
  const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y));
  if (!d) return [a, b];
  const ux = ((a.x ** 2 + a.y ** 2) * (m.y - b.y) + (m.x ** 2 + m.y ** 2) * (b.y - a.y) + (b.x ** 2 + b.y ** 2) * (a.y - m.y)) / d;
  const uy = ((a.x ** 2 + a.y ** 2) * (b.x - m.x) + (m.x ** 2 + m.y ** 2) * (a.x - b.x) + (b.x ** 2 + b.y ** 2) * (m.x - a.x)) / d;
  const r = Math.hypot(a.x - ux, a.y - uy);
  const ang = (p: { x: number; y: number }) => Math.atan2(p.y - uy, p.x - ux);
  const turn = (t: number) => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const toMid = turn(ang(m) - ang(a)), toEnd = turn(ang(b) - ang(a));
  const span = toMid < toEnd ? toEnd : toEnd - 2 * Math.PI;
  return Array.from({ length: 25 }, (_, i) => ({ x: ux + r * Math.cos(ang(a) + (span * i) / 24), y: uy + r * Math.sin(ang(a) + (span * i) / 24) }));
}
