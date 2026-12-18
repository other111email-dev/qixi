/**
 * Draws a board on a 2D canvas (D0066). Two looks:
 * - "layers": one colour per layer, like a PCB editor (the 2D view);
 * - "real": solder mask, copper under mask, exposed pads, silkscreen, holes,
 *   of one side (the 3D view's board textures).
 * Board millimetres in, with a transform: screen = (±x)·scale + ox, y·scale + oy.
 */
import type { Board, Footprint, Layer, LayerShape, Pad, Point, Shape, Side } from "@zhinu/board";
import { LOD, textAlpha } from "@zhinu/render";
import { arcPoints, drawOrder, layerColor, outlineLoops, padCorners, padLayers, padSides, footprintPolygon } from "./geometry.ts";

export interface View2D {
  scale: number;
  ox: number;
  oy: number;
  /** Seen from below: mirrored in x. */
  flip: boolean;
}

export interface DrawOptions {
  look: "layers" | "real";
  /** The side looked at. */
  side: Side;
  visible: (layerId: string) => boolean;
  /** How strongly each layer is drawn, 0–1 (the layout editor dims all but the active layer, D0260); default 1. */
  dim?: (layerId: string) => number;
  /** Drawn last, over the others (the layout editor's active layer). */
  onTop?: string;
  highlightPads?: Set<Pad>;
  highlightFootprints?: Set<Footprint>;
  hoverPad?: Pad;
  hoverFootprint?: Footprint;
  highlightColor?: string;
  background?: string;
  /**
   * The canvas size in CSS px (D0149): only what is on screen and big enough to see is drawn
   * (text below the readable size, silkscreen of footprints that are a few pixels, anything off
   * screen). Without it everything is drawn (the 3D view's textures, exports).
   */
  viewport?: { w: number; h: number; dpr?: number };
}

type Box = { min: Point; max: Point };
const boxCache = new WeakMap<object, Box>();
function boxOf(key: object, pts: () => Point[], grow = 0): Box {
  let b = boxCache.get(key);
  if (!b) {
    b = { min: { x: Infinity, y: Infinity }, max: { x: -Infinity, y: -Infinity } };
    for (const q of pts()) (b.min.x = Math.min(b.min.x, q.x - grow), b.min.y = Math.min(b.min.y, q.y - grow), b.max.x = Math.max(b.max.x, q.x + grow), b.max.y = Math.max(b.max.y, q.y + grow));
    boxCache.set(key, b);
  }
  return b;
}
function shapePts(s: Shape): Point[] {
  switch (s.type) {
    case "segment": return [s.a, s.b];
    case "arc": return [s.start, s.mid, s.end];
    case "circle": return [{ x: s.center.x - s.radius, y: s.center.y - s.radius }, { x: s.center.x + s.radius, y: s.center.y + s.radius }];
    case "polygon": return s.points;
    case "text": return [{ x: s.at.x - s.size * s.text.length * 0.4, y: s.at.y - s.size }, { x: s.at.x + s.size * s.text.length * 0.4, y: s.at.y + s.size }];
  }
}
const padBox = (pad: Pad) => boxOf(pad, () => [pad.at], Math.max(pad.size.w, pad.size.h) / 2);
const fpBox = (f: Footprint) => boxOf(f, () => f.pads.flatMap((p) => [padBox(p).min, padBox(p).max]).concat(f.graphics.flatMap((g) => shapePts(g.shape))));

/** What a view can see, in board mm, and how big a mm is (null: draw everything). */
function visibility(view: View2D, o: DrawOptions) {
  if (!o.viewport) return null;
  const { w, h } = o.viewport, k = view.scale, slack = 4 / k;
  const xa = (view.flip ? view.ox - w : -view.ox) / k, xb = (view.flip ? view.ox : w - view.ox) / k;
  const vp: Box = { min: { x: Math.min(xa, xb) - slack, y: -view.oy / k - slack }, max: { x: Math.max(xa, xb) + slack, y: (h - view.oy) / k + slack } };
  return {
    scale: k,
    dpr: o.viewport.dpr ?? 1,
    on: (b: Box) => b.max.x >= vp.min.x && b.min.x <= vp.max.x && b.max.y >= vp.min.y && b.min.y <= vp.max.y,
  };
}

export const REAL = { mask: "#1d5a2c", copperUnderMask: "#2d7d3c", pad: "#c9a34a", silk: "#f4f4f0", substrate: "#6b6043" };

function pathOf(ctx: CanvasRenderingContext2D, pts: Point[], closed: boolean) {
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  if (closed) ctx.closePath();
}

function drawShape(ctx: CanvasRenderingContext2D, s: Shape, color: string, vis?: ReturnType<typeof visibility>) {
  if (vis) {
    if (!vis.on(boxOf(s, () => shapePts(s)))) return;
    if (s.type === "text") {
      const a = textAlpha(s.size * vis.scale, undefined, vis.dpr);
      if (a <= 0) return;
      const was = ctx.globalAlpha;
      ctx.globalAlpha = was * a;
      drawShape(ctx, s, color);
      ctx.globalAlpha = was;
      return;
    }
  }
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  switch (s.type) {
    case "segment":
    case "arc": {
      ctx.lineWidth = Math.max(s.width, 0.02);
      ctx.beginPath();
      pathOf(ctx, s.type === "segment" ? [s.a, s.b] : arcPoints(s.start, s.mid, s.end), false);
      ctx.stroke();
      break;
    }
    case "circle":
      ctx.lineWidth = Math.max(s.width, 0.02);
      ctx.beginPath();
      ctx.arc(s.center.x, s.center.y, s.radius, 0, 2 * Math.PI);
      if (s.filled) ctx.fill();
      else ctx.stroke();
      break;
    case "polygon":
      ctx.beginPath();
      pathOf(ctx, s.points, true);
      if (s.filled) ctx.fill();
      if (s.width > 0 || !s.filled) {
        ctx.lineWidth = Math.max(s.width, 0.02);
        ctx.stroke();
      }
      break;
    case "text": {
      ctx.save();
      ctx.translate(s.at.x, s.at.y);
      ctx.rotate((-s.rotation * Math.PI) / 180);
      if (s.mirrored) ctx.scale(-1, 1);
      // Canvas fonts are tiny in mm units; draw at 10× and scale down (some engines round small sizes).
      ctx.scale(0.1, 0.1);
      ctx.font = `${s.size * 10}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(s.text, 0, 0);
      ctx.restore();
      break;
    }
  }
}

function padPath(ctx: CanvasRenderingContext2D, pad: Pad, grow = 0) {
  const w = pad.size.w + 2 * grow, h = pad.size.h + 2 * grow;
  if (pad.shape === "custom" && pad.outline && pad.outline.length > 2 && !grow) return pathOf(ctx, pad.outline, true);
  if (pad.shape === "trapezoid" || pad.shape === "custom") return pathOf(ctx, padCorners({ ...pad, size: { w, h } }), true);
  ctx.save();
  ctx.translate(pad.at.x, pad.at.y);
  ctx.rotate((-pad.rotation * Math.PI) / 180);
  if (pad.shape === "circle") {
    ctx.moveTo(Math.max(w, h) / 2, 0);
    ctx.arc(0, 0, Math.max(w, h) / 2, 0, 2 * Math.PI);
  } else if (pad.shape === "oval" || pad.shape === "roundrect") {
    // roundrect: KiCad's default ratio is 0.25 of the smaller side (FITTED: the model doesn't carry the ratio).
    const r = pad.shape === "oval" ? Math.min(w, h) / 2 : Math.min(w, h) * 0.25;
    ctx.roundRect(-w / 2, -h / 2, w, h, r);
  } else ctx.rect(-w / 2, -h / 2, w, h);
  ctx.restore();
}

function holePath(ctx: CanvasRenderingContext2D, at: Point, rotation: number, w: number, h: number) {
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.rotate((-rotation * Math.PI) / 180);
  ctx.moveTo(w / 2, 0);
  if (Math.abs(w - h) < 1e-6) ctx.arc(0, 0, w / 2, 0, 2 * Math.PI);
  else ctx.roundRect(-w / 2, -h / 2, w, h, Math.min(w, h) / 2);
  ctx.restore();
}

/** Footprint and board drawings per layer, in one pass. */
function shapesByLayer(board: Board): Map<string, LayerShape[]> {
  const m = new Map<string, LayerShape[]>();
  const add = (g: LayerShape) => {
    const l = m.get(g.layer);
    if (l) l.push(g);
    else m.set(g.layer, [g]);
  };
  board.graphics.forEach(add);
  for (const f of board.footprints) f.graphics.forEach(add);
  return m;
}

/** Outline loops as one even-odd path (cut-outs inside the board become holes). */
function outlinePath(ctx: CanvasRenderingContext2D, board: Board) {
  ctx.beginPath();
  for (const loop of outlineLoops(board.outline)) pathOf(ctx, loop, true);
}

export function drawBoard(ctx: CanvasRenderingContext2D, board: Board, view: View2D, o: DrawOptions) {
  ctx.save();
  ctx.translate(view.ox, view.oy);
  ctx.scale(view.flip ? -view.scale : view.scale, view.scale);
  if (o.look === "real") drawReal(ctx, board, o.side);
  else drawLayers(ctx, board, view, o);
  ctx.restore();
}

function drawLayers(ctx: CanvasRenderingContext2D, board: Board, view: View2D, o: DrawOptions) {
  const byLayer = shapesByLayer(board);
  const vis = visibility(view, o);
  // Footprints too small to see in detail: their pads stay (copper is the board), their drawings go.
  const tiny = new Set<LayerShape>();
  if (vis) for (const f of board.footprints) {
    const b = fpBox(f);
    if (!vis.on(b) || Math.max(b.max.x - b.min.x, b.max.y - b.min.y) * vis.scale < LOD.partBoxPx) for (const g of f.graphics) tiny.add(g);
  }
  const copperIndex = new Map(board.layers.filter((l) => l.kind === "copper").sort((a, b) => a.order - b.order).map((l, i) => [l.id, i]));
  const color = (l: Layer) => layerColor(l, copperIndex.get(l.id) ?? 0);
  // Board area, faintly, so the board reads as an object.
  if (o.visible(board.layers.find((l) => l.kind === "edge")?.id ?? "")) {
    outlinePath(ctx, board);
    ctx.fillStyle = "rgba(128,128,128,0.08)";
    ctx.fill("evenodd");
  }
  const order0 = drawOrder(board.layers, o.side);
  const order = o.onTop ? [...order0.filter((l) => l.id !== o.onTop), ...order0.filter((l) => l.id === o.onTop)] : order0;
  const hl = o.highlightColor ?? "#ffffff";
  for (const layer of order) {
    if (!o.visible(layer.id)) continue;
    const c = color(layer);
    // The far side is dimmed, so the side looked at reads first.
    const far = !!layer.side && layer.side !== o.side;
    ctx.globalAlpha = (far ? (layer.kind === "copper" ? 0.55 : 0.4) : layer.kind === "copper" ? 0.85 : 1) * (o.dim?.(layer.id) ?? 1);
    if (layer.kind === "copper") {
      for (const z of board.zones) {
        if (z.layer !== layer.id) continue;
        ctx.fillStyle = c;
        ctx.globalAlpha *= 0.45;
        ctx.beginPath();
        for (const poly of z.polygons) pathOf(ctx, poly, true);
        ctx.fill("evenodd");
        ctx.globalAlpha /= 0.45;
      }
      for (const t of board.tracks) {
        if (t.layer !== layer.id) continue;
        if (vis && !vis.on(boxOf(t, () => (t.mid ? [t.a, t.mid, t.b] : [t.a, t.b]), t.width / 2))) continue;
        ctx.strokeStyle = c;
        ctx.lineWidth = t.width;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        pathOf(ctx, t.mid ? arcPoints(t.a, t.mid, t.b) : [t.a, t.b], false);
        ctx.stroke();
      }
      for (const f of board.footprints) {
        if (vis && !vis.on(fpBox(f))) continue;
        for (const pad of f.pads) {
          if (!padLayers(pad, board).includes(layer.id)) continue;
          const lit = o.highlightPads?.has(pad);
          ctx.fillStyle = lit ? hl : o.hoverPad === pad ? lighten(c) : c;
          ctx.beginPath();
          padPath(ctx, pad);
          ctx.fill();
        }
      }
      for (const v of board.vias) {
        if (v.from !== layer.id && v.to !== layer.id && !isBetween(board, layer, v.from, v.to)) continue;
        if (vis && !vis.on(boxOf(v, () => [v.at], v.diameter / 2))) continue;
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.arc(v.at.x, v.at.y, v.diameter / 2, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    for (const g of byLayer.get(layer.id) ?? []) if (!tiny.has(g)) drawShape(ctx, g.shape, c, vis);
    if (layer.kind === "edge") for (const s of board.outline) drawShape(ctx, s, c);
    ctx.globalAlpha = 1;
  }
  // Holes on top of copper.
  ctx.fillStyle = o.background ?? "#111";
  ctx.beginPath();
  for (const f of board.footprints) for (const pad of f.pads) if (pad.drill) holePath(ctx, pad.at, pad.rotation, pad.drill.w, pad.drill.h);
  for (const v of board.vias) holePath(ctx, v.at, 0, v.drill, v.drill);
  ctx.fill();
  // Highlighted pads stay visible even when their layer is hidden; highlighted parts get an outline.
  const px = 1 / view.scale;
  ctx.lineWidth = 2 * px;
  ctx.strokeStyle = hl;
  for (const f of board.footprints) {
    for (const pad of f.pads) {
      if (!o.highlightPads?.has(pad)) continue;
      ctx.beginPath();
      padPath(ctx, pad, 2 * px);
      ctx.stroke();
    }
    if (o.highlightFootprints?.has(f) || o.hoverFootprint === f) {
      ctx.globalAlpha = o.highlightFootprints?.has(f) ? 1 : 0.6;
      ctx.lineWidth = (o.highlightFootprints?.has(f) ? 2 : 1) * px;
      ctx.setLineDash(o.highlightFootprints?.has(f) ? [] : [4 * px, 3 * px]);
      ctx.beginPath();
      pathOf(ctx, footprintPolygon(f, board), true);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
  }
  // Not fitted (DNP; a cell table row's unfitted parts, Qixi Q0007): the footprint stays, crossed out.
  ctx.save();
  ctx.strokeStyle = "rgba(200,200,200,0.7)";
  ctx.lineWidth = 1.5 * px;
  for (const f of board.footprints) {
    if (!f.dnp || f.side !== o.side) continue;
    const b = fpBox(f);
    ctx.beginPath();
    ctx.moveTo(b.min.x, b.min.y);
    ctx.lineTo(b.max.x, b.max.y);
    ctx.moveTo(b.min.x, b.max.y);
    ctx.lineTo(b.max.x, b.min.y);
    ctx.stroke();
  }
  ctx.restore();
}

function isBetween(board: Board, layer: Layer, from: string, to: string): boolean {
  const ord = (id: string) => board.layers.find((l) => l.id === id)?.order;
  const a = ord(from), b = ord(to);
  return a !== undefined && b !== undefined && layer.order > Math.min(a, b) && layer.order < Math.max(a, b);
}

function lighten(c: string): string {
  const n = parseInt(c.slice(1), 16);
  const f = (v: number) => Math.min(255, Math.round(v + (255 - v) * 0.45));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

/** One face as manufactured: mask, copper under it, exposed pads, silkscreen, holes cut through. */
function drawReal(ctx: CanvasRenderingContext2D, board: Board, side: Side) {
  const onSide = (id: string) => board.layers.find((l) => l.id === id)?.side === side;
  const copper = board.layers.find((l) => l.kind === "copper" && l.side === side)?.id;
  outlinePath(ctx, board);
  ctx.fillStyle = REAL.mask;
  ctx.fill("evenodd");
  ctx.save();
  outlinePath(ctx, board);
  ctx.clip("evenodd");
  ctx.fillStyle = REAL.copperUnderMask;
  ctx.strokeStyle = REAL.copperUnderMask;
  ctx.lineCap = "round";
  for (const z of board.zones) {
    if (z.layer !== copper) continue;
    ctx.beginPath();
    for (const poly of z.polygons) pathOf(ctx, poly, true);
    ctx.fill("evenodd");
  }
  for (const t of board.tracks) {
    if (t.layer !== copper) continue;
    ctx.lineWidth = t.width;
    ctx.beginPath();
    pathOf(ctx, t.mid ? arcPoints(t.a, t.mid, t.b) : [t.a, t.b], false);
    ctx.stroke();
  }
  // Pads are mask openings (exposed, finished copper).
  ctx.fillStyle = REAL.pad;
  ctx.beginPath();
  for (const f of board.footprints) for (const pad of f.pads) if (pad.kind !== "npth" && padSides(pad, board).includes(side)) padPath(ctx, pad);
  ctx.fill();
  for (const v of board.vias) {
    ctx.fillStyle = v.tented.includes(side) ? REAL.copperUnderMask : REAL.pad;
    ctx.beginPath();
    ctx.arc(v.at.x, v.at.y, v.diameter / 2, 0, 2 * Math.PI);
    ctx.fill();
  }
  // Silkscreen of this side (not over pads: fabs clip silk at mask openings).
  for (const g of [...board.graphics, ...board.footprints.flatMap((f) => f.graphics)]) {
    const l = board.layers.find((x) => x.id === g.layer);
    if (l?.kind === "silkscreen" && onSide(g.layer)) drawShape(ctx, g.shape, REAL.silk);
  }
  ctx.restore();
  // Holes go right through.
  ctx.globalCompositeOperation = "destination-out";
  ctx.beginPath();
  for (const f of board.footprints) for (const pad of f.pads) if (pad.drill) holePath(ctx, pad.at, pad.rotation, pad.drill.w, pad.drill.h);
  for (const v of board.vias) holePath(ctx, v.at, 0, v.drill, v.drill);
  ctx.fill();
  ctx.globalCompositeOperation = "source-over";
}

