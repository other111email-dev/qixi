/**
 * Porting a schematic from a PDF or a picture (batch 32 g11, D0509): the original's pages for the
 * agent to look at (tiles, with a PDF's own words and where they land on the sheet) and the
 * deterministic drawing check (`compareToOriginal` in @zhinu/render) against the ported page.
 *
 * Originals are PDFs (pdf.js, D0088 / D0135, rendered with its optional @napi-rs/canvas) or PNG / JPEG
 * pictures (decoded by @napi-rs/canvas). A person names them by path, anywhere on this computer, as
 * datasheet_read does (D0386), or sends them in the chat. A folder lists the originals in it.
 * Big pages are rendered tile by tile at a bounded size, so memory stays small (D0509).
 */
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, isAbsolute, join, parse, resolve, sep } from "node:path";
import { deflateSync } from "node:zlib";
import { type CompareOptions, type CompareResult, compareToOriginal, DIFF_PALETTE, dropFrame, findStrokes, type Ink, inkFromRgba, type PageBox, type PageMapping, type Prim, skewAngle } from "@zhinu/render";

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
type Canvas = typeof import("@napi-rs/canvas");
let pdfjs: Promise<PdfJs> | undefined;
let canvasLib: Promise<Canvas> | undefined;
const pdfLib = () => (pdfjs ??= import("pdfjs-dist/legacy/build/pdf.mjs"));
const canvas = () => (canvasLib ??= import("@napi-rs/canvas"));

/** Biggest original read (a scan of an E-size sheet is well under this). */
const MAX_BYTES = 60_000_000;
/** Longest side of a picture shown to the model (what vision models take without shrinking). */
export const LOOK_PX = 1568;
/** Longest side of the bitmaps the drawing check compares. */
const COMPARE_PX = 2000;
/** Most pixels in a picture opened (batch 32 review, Y finding 3: a 30000×30000 PNG is 3.6 GB decoded). */
export const MAX_PICTURE_PIXELS = 100_000_000;
/** Most pixels in one rendered region (a tile or a whole page for the check: both stay far under this). */
export const MAX_RENDER_PIXELS = 25_000_000;
/** Longest a PDF may take to open, or to render or read one page (pdf.js runs on the server's thread). */
export const PDF_TIME_MS = 30_000;

/**
 * A PNG's or JPEG's size from its header, without decoding it: PNG's IHDR (width, height at bytes 16–23), a
 * JPEG's first SOFn frame header (height, width after the precision byte). Undefined when neither.
 */
export function pictureSize(b: Uint8Array): { w: number; h: number } | undefined {
  const u16 = (i: number) => (b[i]! << 8) | b[i + 1]!;
  const u32 = (i: number) => ((b[i]! << 24) >>> 0) + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && String.fromCharCode(...b.subarray(12, 16)) === "IHDR") return { w: u32(16), h: u32(20) };
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return undefined;
  let i = 2;
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) return undefined;
    const m = b[i + 1]!;
    if (m === 0xff) { i++; continue; } // fill byte
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; } // markers with no length
    if (m === 0xd9 || m === 0xda) return undefined; // end, or scan data before any frame header
    const len = u16(i + 2);
    if (len < 2) return undefined;
    // SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC).
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return i + 8 < b.length ? { w: u16(i + 7), h: u16(i + 5) } : undefined;
    i += 2 + len;
  }
  return undefined;
}

/** `p`, or an error after `ms` (and `onTimeout`, which cancels pdf.js's task, so it stops at its next chunk). */
export function withTimeout<T>(p: Promise<T>, ms: number, what: string, onTimeout?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      try {
        onTimeout?.();
      } catch {
        // cancelling is best effort
      }
      reject(new Error(`${what} took longer than ${Math.round(ms / 1000)} s, so it was stopped`));
    }, ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** The pixel size of a region at `px`, refused when too big to render. */
function renderSize(name: string, region: PageBox, px: number): { w: number; h: number } {
  const w = Math.max(1, Math.round(region.w * px)), h = Math.max(1, Math.round(region.h * px));
  if (!Number.isFinite(w * h) || w * h > MAX_RENDER_PIXELS) throw new Error(`${name}: a ${w}×${h} render is too big (at most ${MAX_RENDER_PIXELS / 1e6} MP); look at it in tiles`);
  return { w, h };
}

const PICTURE = /\.(png|jpe?g)$/i;
const ORIGINAL = /\.(pdf|png|jpe?g)$/i;

/**
 * A path the person names: absolute or ~ (D0386); a PDF, a picture or a folder. Porting widens D0386 (PDFs only)
 * to pictures and to listing a folder the person names (D0509, For Ben). A folder may not be the filesystem's
 * root, the home folder itself, or hidden (any part of the path starting with "."): batch 32 review, Y finding 4.
 */
export function originalPath(path: string): string {
  const p = resolve(path.trim().replace(/^~(?=$|[\\/])/, homedir()));
  if (!isAbsolute(path.trim().replace(/^~(?=$|[\\/])/, homedir()))) throw new Error(`Give the full path (like ~/Downloads/old-board.pdf), not ${path}`);
  if (!existsSync(p)) throw new Error(`No file or folder ${path}`);
  if (statSync(p).isDirectory()) {
    if (p === parse(p).root || p === resolve(homedir())) throw new Error(`${path} is too wide to list: name the folder the originals are in (like ~/Downloads/old-board)`);
    if (p.split(sep).some((part) => part.startsWith("."))) throw new Error(`${path} is a hidden folder: originals are listed only from ordinary folders`);
    return p;
  }
  if (!ORIGINAL.test(p)) throw new Error(`${path} isn't a PDF, PNG or JPEG`);
  return p;
}

/** Most originals listed, folders opened and names looked at in one listing. */
export const LIST_LIMITS = { files: 500, dirs: 200, names: 20_000 };

/**
 * The originals in a folder (and its folders, three levels down), sorted; at most 500. Hidden names are skipped,
 * symlinked folders aren't followed, and the walk stops after 200 folders or 20 000 names (`truncated`).
 */
export function listOriginals(dir: string): { path: string; bytes: number }[] & { truncated?: boolean } {
  const out: { path: string; bytes: number }[] & { truncated?: boolean } = [];
  let dirs = 0, names = 0;
  const walk = (d: string, depth: number) => {
    if (dirs >= LIST_LIMITS.dirs) return void (out.truncated = true);
    dirs++;
    let list: string[];
    try {
      list = readdirSync(d).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    } catch {
      return;
    }
    for (const n of list) {
      if (out.length >= LIST_LIMITS.files || names >= LIST_LIMITS.names) return void (out.truncated = true);
      names++;
      if (n.startsWith(".")) continue;
      const p = join(d, n);
      let st;
      try {
        st = lstatSync(p);
        // A symlink to a file is read through; a symlinked folder isn't walked (it could lead anywhere, or loop).
        if (st.isSymbolicLink()) {
          st = statSync(p);
          if (st.isDirectory()) continue;
        }
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (depth < 3) walk(p, depth + 1);
      } else if (ORIGINAL.test(n)) out.push({ path: p, bytes: st.size });
    }
  };
  walk(dir, 0);
  return out;
}

export interface Original {
  kind: "pdf" | "picture";
  name: string;
  pages: number;
  /** Page size in its own units: PDF points (1/72 in) or picture pixels (after straightening). */
  size(page: number): Promise<{ w: number; h: number }>;
  /** A region of a page (its units), `px` pixels per unit: RGBA. */
  render(page: number, region: PageBox, px: number): Promise<{ w: number; h: number; rgba: Uint8ClampedArray }>;
  /** A PDF's words with their boxes (page units); none for a picture. */
  words(page: number): Promise<(PageBox & { str: string })[]>;
  /** Degrees a picture was turned back by (0: straight, or a PDF). */
  straightened: number;
  close(): Promise<void>;
}

/** Open an original from its bytes. Pictures are straightened when they lie turned (a photo, a scan). */
export async function openOriginal(bytes: Uint8Array, name: string, opts: { straighten?: boolean } = {}): Promise<Original> {
  if (bytes.length > MAX_BYTES) throw new Error(`${name} is too big (${Math.round(bytes.length / 1e6)} MB; at most ${MAX_BYTES / 1e6} MB)`);
  const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
  const cv = await canvas();
  if (isPdf) {
    const lib = await pdfLib();
    // No scripting, no eval; glyphs drawn as paths (no system fonts), quiet.
    const task = lib.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, enableScripting: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 } as Parameters<PdfJs["getDocument"]>[0]);
    const pdf = await withTimeout(task.promise, PDF_TIME_MS, `Opening ${name}`, () => void task.destroy());
    const sizes = new Map<number, { w: number; h: number }>();
    const page = async (n: number) => {
      if (!Number.isInteger(n) || n < 1 || n > pdf.numPages) throw new Error(`${name} has ${pdf.numPages} page${pdf.numPages === 1 ? "" : "s"}; no page ${n}`);
      return pdf.getPage(n);
    };
    return {
      kind: "pdf", name, pages: pdf.numPages, straightened: 0,
      async size(n) {
        const s = sizes.get(n);
        if (s) return s;
        const vp = (await page(n)).getViewport({ scale: 1 });
        const r = { w: vp.width, h: vp.height };
        sizes.set(n, r);
        return r;
      },
      async render(n, region, px) {
        const p = await page(n);
        const vp = p.getViewport({ scale: px, offsetX: -region.x * px, offsetY: -region.y * px });
        const { w, h } = renderSize(name, region, px);
        const c = cv.createCanvas(w, h);
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        const job = p.render({ canvasContext: ctx as never, canvas: c as never, viewport: vp } as never);
        try {
          await withTimeout(job.promise, PDF_TIME_MS, `Rendering page ${n} of ${name}`, () => job.cancel());
        } finally {
          p.cleanup();
        }
        return { w, h, rgba: ctx.getImageData(0, 0, w, h).data };
      },
      async words(n) {
        const p = await page(n);
        const vp = p.getViewport({ scale: 1 });
        const tc = await withTimeout(p.getTextContent(), PDF_TIME_MS, `Reading the words of page ${n} of ${name}`);
        const out: (PageBox & { str: string })[] = [];
        for (const raw of tc.items) {
          const it = raw as { str?: string; transform?: number[]; width?: number; height?: number };
          if (!it.str?.trim() || !it.transform) continue;
          // Through the viewport: page units, y down, rotated text included (its box is the turned one).
          const [a, b, c, d, e, f] = it.transform as [number, number, number, number, number, number];
          const hgt = Math.hypot(c, d) || it.height || 1, len = it.width ?? 0;
          const ux = a / (Math.hypot(a, b) || 1), uy = b / (Math.hypot(a, b) || 1);
          const corners = [[e, f], [e + ux * len, f + uy * len], [e - uy * hgt, f + ux * hgt], [e + ux * len - uy * hgt, f + uy * len + ux * hgt]].map(([x, y]) => vp.convertToViewportPoint(x!, y!) as [number, number]);
          const xs = corners.map((q) => q[0]), ys = corners.map((q) => q[1]);
          const x0 = Math.min(...xs), y0 = Math.min(...ys);
          out.push({ str: it.str.trim(), x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 });
        }
        p.cleanup();
        return out;
      },
      close: () => task.destroy(),
    };
  }
  // The size from the header first: decoding is what takes the memory (W × H × 4 bytes).
  const dims = pictureSize(bytes);
  if (!dims || !dims.w || !dims.h) throw new Error(`${name}: not a PDF, PNG or JPEG`);
  if (dims.w * dims.h > MAX_PICTURE_PIXELS) throw new Error(`${name} is ${dims.w}×${dims.h} pixels, too big to open (at most ${MAX_PICTURE_PIXELS / 1e6} megapixels); scale it down first`);
  let img: Awaited<ReturnType<Canvas["loadImage"]>>;
  try {
    img = await cv.loadImage(Buffer.from(bytes));
  } catch {
    throw new Error(`${name}: not a PDF, PNG or JPEG`);
  }
  if (!img.width || !img.height) throw new Error(`${name}: not a PDF, PNG or JPEG`);
  const W = img.width, H = img.height;
  // Straighten: find the turn on a small copy, then draw every region turned back about the centre.
  let angle = 0;
  if (opts.straighten !== false) {
    const s = Math.min(1, 1000 / Math.max(W, H));
    const w = Math.max(1, Math.round(W * s)), h = Math.max(1, Math.round(H * s));
    const c = cv.createCanvas(w, h), ctx = c.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    angle = skewAngle(inkFromRgba(ctx.getImageData(0, 0, w, h).data, w, h, false));
  }
  return {
    kind: "picture", name, pages: 1, straightened: angle,
    async size(n) {
      if (n !== 1) throw new Error(`${name} is a picture: page 1 only`);
      return { w: W, h: H };
    },
    async render(n, region, px) {
      if (n !== 1) throw new Error(`${name} is a picture: page 1 only`);
      const { w, h } = renderSize(name, region, px);
      const c = cv.createCanvas(w, h), ctx = c.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.setTransform(px, 0, 0, px, -region.x * px, -region.y * px);
      if (angle) {
        // Turn back by the skew about the picture's centre (the page keeps its size).
        ctx.translate(W / 2, H / 2);
        ctx.rotate((-angle * Math.PI) / 180);
        ctx.translate(-W / 2, -H / 2);
      }
      ctx.drawImage(img, 0, 0);
      return { w, h, rgba: ctx.getImageData(0, 0, w, h).data };
    },
    async words() {
      return [];
    },
    close: async () => {},
  };
}

/** A paper size, in mm. */
export interface Paper {
  x: number;
  y: number;
}

/**
 * The page mapping when the agent gives none: a PDF at its true size (1 pt = 25.4/72 mm) when it fits
 * the paper, else the whole page scaled to fit; a picture scaled to fit. Centred, the corner on the
 * 1.27 mm grid.
 */
export function defaultMapping(kind: Original["kind"], page: { w: number; h: number }, paper: Paper): PageMapping {
  const ptMm = 25.4 / 72;
  const fit = Math.min(paper.x / page.w, paper.y / page.h);
  const k = kind === "pdf" && page.w * ptMm <= paper.x * 1.02 && page.h * ptMm <= paper.y * 1.02 ? ptMm : fit;
  const g = (n: number) => Math.round(n / 1.27) * 1.27;
  return { k, x: Math.max(0, g((paper.x - page.w * k) / 2)), y: Math.max(0, g((paper.y - page.h * k) / 2)) };
}

/** A region of a page from a tile: "2x2:3" (columns × rows : which, 1-based, row by row) or fractions. */
export function tileRegion(page: { w: number; h: number }, tile?: string | { x: number; y: number; w: number; h: number }): PageBox {
  if (!tile) return { x: 0, y: 0, w: page.w, h: page.h };
  if (typeof tile === "string") {
    const m = /^(\d+)x(\d+):(\d+)$/.exec(tile.trim());
    if (!m) throw new Error(`tile "${tile}": give it as columns x rows : which, e.g. "2x2:3" (row by row, from 1)`);
    const [cols, rows, n] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (cols < 1 || rows < 1 || cols > 8 || rows > 8 || n < 1 || n > cols * rows) throw new Error(`tile "${tile}": up to 8x8, which from 1 to ${cols * rows}`);
    const c = (n - 1) % cols, r = Math.floor((n - 1) / cols);
    // A little overlap so nothing on a tile edge is cut in two.
    const ox = 0.03 / cols, oy = 0.03 / rows;
    const x0 = Math.max(0, c / cols - ox), y0 = Math.max(0, r / rows - oy), x1 = Math.min(1, (c + 1) / cols + ox), y1 = Math.min(1, (r + 1) / rows + oy);
    return { x: x0 * page.w, y: y0 * page.h, w: (x1 - x0) * page.w, h: (y1 - y0) * page.h };
  }
  const f = (n: number) => Math.min(1, Math.max(0, n));
  const x = f(tile.x), y = f(tile.y), w = Math.min(1 - x, Math.max(0.01, tile.w)), h = Math.min(1 - y, Math.max(0.01, tile.h));
  return { x: x * page.w, y: y * page.h, w: w * page.w, h: h * page.h };
}

export interface LookResult {
  name: string;
  kind: Original["kind"];
  pages: number;
  page: number;
  size: { w: number; h: number };
  units: "pt" | "px";
  region: PageBox;
  mapping: PageMapping;
  straightened: number;
  png: { data: string; w: number; h: number; pxPerUnit: number };
  words: { str: string; x: number; y: number; w: number; h: number; sheet: { x: number; y: number } }[];
  moreWords: number;
  /** With `lines`: straight strokes and filled dots in the region, in sheet mm (through the mapping). */
  lines?: { x0: number; y0: number; x1: number; y1: number }[];
  dots?: { x: number; y: number }[];
  moreLines?: number;
}

/** One page (or a tile of it) of an original as a picture for the model, with a PDF's words and where they land. */
export async function lookAtOriginal(o: Original, page: number, opts: { tile?: string | { x: number; y: number; w: number; h: number }; paper: Paper; mapping?: PageMapping; maxWords?: number; lines?: boolean }): Promise<LookResult> {
  const size = await o.size(page);
  const region = tileRegion(size, opts.tile);
  const px = Math.min(LOOK_PX / Math.max(region.w, region.h), o.kind === "pdf" ? 8 : 4);
  const r = await o.render(page, region, px);
  const cv = await canvas();
  const c = cv.createCanvas(r.w, r.h);
  c.getContext("2d").putImageData(new cv.ImageData(r.rgba, r.w, r.h), 0, 0);
  const png = c.toBuffer("image/png").toString("base64");
  const mapping = opts.mapping ?? defaultMapping(o.kind, size, opts.paper);
  const round = (n: number) => Math.round(n * 100) / 100;
  const inside = (await o.words(page)).filter((t) => t.x + t.w / 2 >= region.x && t.x + t.w / 2 <= region.x + region.w && t.y + t.h / 2 >= region.y && t.y + t.h / 2 <= region.y + region.h);
  const max = opts.maxWords ?? 400;
  const words = inside.slice(0, max).map((t) => ({ str: t.str, x: round(t.x), y: round(t.y), w: round(t.w), h: round(t.h), sheet: { x: round(mapping.x + (t.x + t.w / 2) * mapping.k), y: round(mapping.y + (t.y + t.h / 2) * mapping.k) } }));
  let lines: LookResult["lines"], dots: LookResult["dots"], moreLines = 0;
  if (opts.lines) {
    // Strokes at least 1.8 mm long and at most 0.8 mm thick, dots about 0.9 mm across (a KiCad junction is 0.91 mm), in this tile's pixels.
    const pxPerMm = px / mapping.k;
    const ink = inkFromRgba(r.rgba, r.w, r.h, o.kind === "pdf");
    // A PDF's words aren't strokes: clear their boxes first.
    for (const t of inside) {
      const x0 = Math.max(0, Math.floor((t.x - region.x) * px)), x1 = Math.min(r.w - 1, Math.ceil((t.x + t.w - region.x) * px));
      const y0 = Math.max(0, Math.floor((t.y - region.y) * px)), y1 = Math.min(r.h - 1, Math.ceil((t.y + t.h - region.y) * px));
      for (let y = y0; y <= y1; y++) ink.data.fill(0, y * r.w + x0, y * r.w + x1 + 1);
    }
    const found = findStrokes(ink, { minLen: Math.max(4, 1.8 * pxPerMm), maxThick: Math.max(2, 0.8 * pxPerMm), dot: Math.max(3, 0.9 * pxPerMm) });
    const sx = (x: number) => round(mapping.x + (region.x + x / px) * mapping.k), sy = (y: number) => round(mapping.y + (region.y + y / px) * mapping.k);
    const all = found.strokes.map((q) => ({ x0: sx(q.x0), y0: sy(q.y0), x1: sx(q.x1), y1: sy(q.y1) }));
    lines = all.slice(0, 600);
    moreLines = Math.max(0, all.length - 600);
    dots = found.dots.map((d) => ({ x: sx(d.x), y: sy(d.y) }));
  }
  return { name: o.name, kind: o.kind, pages: o.pages, page, size: { w: round(size.w), h: round(size.h) }, units: o.kind === "pdf" ? "pt" : "px", region: { x: round(region.x), y: round(region.y), w: round(region.w), h: round(region.h) }, mapping, straightened: o.straightened, png: { data: png, w: r.w, h: r.h, pxPerUnit: round(px) }, words, moreWords: Math.max(0, inside.length - max), ...(lines ? { lines, dots, moreLines } : {}) };
}

export interface CompareAnswer extends Omit<CompareResult, "diff"> {
  mapping: PageMapping;
  frame: boolean;
  /** The difference picture as a PNG, at most LOOK_PX on its longest side. */
  png: { data: string; w: number; h: number };
}

/** The drawing check: the ported page's scene against the original's page, through the mapping. */
export async function compareWithOriginal(o: Original, page: number, prims: Prim[], opts: { paper: Paper; mapping?: PageMapping; names?: Record<string, string>; tolerance?: number; ignore?: { x: number; y: number; w: number; h: number }[]; keepFrame?: boolean; library?: CompareOptions["library"]; notes?: CompareOptions["notes"] }): Promise<CompareAnswer> {
  const size = await o.size(page);
  const px = COMPARE_PX / Math.max(size.w, size.h);
  const r = await o.render(page, { x: 0, y: 0, w: size.w, h: size.h }, px);
  let ink: Ink = inkFromRgba(r.rgba, r.w, r.h, o.kind === "pdf");
  let frame = false;
  if (!opts.keepFrame) ({ ink, frame } = dropFrame(ink));
  const mapping = opts.mapping ?? defaultMapping(o.kind, size, opts.paper);
  // A PDF's word boxes are the font's, a little smaller than the drawn letters (KiCad strokes them): padded by a quarter of their height.
  const text = (await o.words(page)).map((t) => {
    const pad = 0.25 * Math.min(t.w, t.h);
    return { x: t.x - pad, y: t.y - pad, w: t.w + 2 * pad, h: t.h + 2 * pad };
  });
  const ignore = (opts.ignore ?? []).map((b) => ({ x: b.x * size.w, y: b.y * size.h, w: b.w * size.w, h: b.h * size.h }));
  // A picture has no word boxes: its isolated marks up to 2.5 mm (through the mapping) are taken for letters and
  // left out of both drawings. A PDF's text has its boxes, and its small symbols (a test point) stay checked.
  const specks = o.kind === "picture" ? Math.round((2.5 / mapping.k) * px) : 0;
  const res = compareToOriginal(prims, ink, mapping, { px, page: size, ...(opts.tolerance ? { tolerance: opts.tolerance } : {}), originalText: text, ignore, ...(specks ? { specks } : {}), ...(opts.names ? { names: opts.names } : {}), ...(opts.library ? { library: opts.library } : {}), ...(opts.notes ? { notes: opts.notes } : {}) });
  const { diff, ...rest } = res;
  return { ...rest, mapping, frame, png: encodeDiff(diff) };
}

/** The difference picture, shrunk (colours win over paper) and encoded as a palette PNG. */
function encodeDiff(d: { w: number; h: number; data: Uint8Array }): { data: string; w: number; h: number } {
  const s = Math.max(1, Math.ceil(Math.max(d.w, d.h) / LOOK_PX));
  const w = Math.ceil(d.w / s), h = Math.ceil(d.h / s);
  const out = new Uint8Array(w * h);
  // Priority when several pixels fall in one: missing, off, both, don't care, paper.
  const rank = [0, 2, 4, 3, 1];
  for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) {
    const v = d.data[y * d.w + x]!, i = Math.floor(y / s) * w + Math.floor(x / s);
    if (rank[v]! > rank[out[i]!]!) out[i] = v;
  }
  return { data: palettePng(w, h, out, DIFF_PALETTE).toString("base64"), w, h };
}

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
function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4), crc = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), Buffer.from(data)]);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** An 8-bit palette PNG. */
export function palettePng(w: number, h: number, idx: Uint8Array, palette: [number, number, number][]): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 3;
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) raw.set(idx.subarray(y * w, (y + 1) * w), y * (w + 1) + 1);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("PLTE", Uint8Array.from(palette.flat())), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]);
}

/** Read an original named by path (a file), with its name. */
export function readOriginalFile(path: string): { bytes: Uint8Array; name: string } {
  const p = originalPath(path);
  if (statSync(p).isDirectory()) throw new Error(`${path} is a folder: pick one of its files (the tool lists them when given the folder)`);
  if (statSync(p).size > MAX_BYTES) throw new Error(`${path} is too big (at most ${MAX_BYTES / 1e6} MB)`);
  return { bytes: new Uint8Array(readFileSync(p)), name: basename(p) };
}

