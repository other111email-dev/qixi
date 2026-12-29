/**
 * Gerber X2 writer (D0236 step 6, D0275): one file per copper, mask, paste, silk and outline layer of a
 * board in the layout database, with file, aperture and object attributes.
 *
 * Written from the Ucamco "Gerber Layer Format Specification" (revision 2024.05, the edition
 * `gerber.ts` reads); section numbers below refer to it. What goes on each layer follows KiCad 9.0.8, so a
 * board plotted here and by `kicad-cli pcb export gerbers` gives the same image (read, not copied, D0023):
 * - pcbnew/plot_board_layers.cpp `PlotStandardLayer`: board drawings, footprint drawings, pads (mask
 *   margin on mask layers, paste margin on paste layers; a rectangle with a positive mask margin becomes a
 *   rounded rectangle of that radius; NPTH pads whose hole is the pad are left off copper), then vias
 *   (on mask layers only where not tented, grown by the mask margin), tracks, zone fills.
 * - pcbnew/plot_brditems_plotter.cpp `BRDITEMS_PLOTTER::PlotPad` (aperture functions: ComponentPad,
 *   SMDPad,CuDef, ConnectorPad, WasherPad, ViaPad, Conductor; `.P` object attribute on outer copper only),
 *   `PlotShape` (a filled circle is a flash of 2r + width; a filled polygon is a region plus its outline
 *   drawn when the width is > 0).
 * - common/plotters/GERBER_plotter.cpp: a rectangle or oval at a multiple of 90° is a standard aperture
 *   (sizes swapped at 90° / 270°, `FlashPadRect`, `FlashPadOval`); other angles, rounded rectangles and
 *   trapezoids are aperture macros. The macros here are our own, made of the spec's primitives
 *   (§4.5.1: circle 1, vector line 20, centre line 21, outline 4).
 *
 * Coordinates: format 4.6 in mm (`%FSLAX46Y46*%`), so one file unit is exactly the database's 1 nm; y is
 * negated (the database has y down, Gerber y up, §4.2).
 *
 * Texts (D0417): drawn as strokes in Zhinü's own stroke font (`stroke-font.ts`), one draw per stroke segment
 * with the text's pen width, as KiCad plots a stroke-font text (common/plotters/plotter.cpp
 * `PLOTTER::PlotText` → `FONT::Draw` with a stroke callback that moves to one end and draws to the other);
 * on copper with the NonConductor aperture function (plot_brditems_plotter.cpp `PlotText`). A footprint's
 * text is kept upright (pcb_text.cpp `GetDrawRotation`) unless `unlocked`. On silk layers no stroke is thinner
 * than `silkMinPen` when it is given (the technology's silk minimum, D0409 / D0417). A knockout text (D0418;
 * KiCad plots the box minus the text as filled polygons, `PlotText` → `TransformTextToPolySet`) is its box as
 * a dark region, then its strokes in clear polarity (§4.9.2): the same image. Knockout texts go first on the
 * layer, so the clear strokes erase nothing but their own box.
 */
import type { Board, Footprint, Layer, Pad, Shape } from "../model.ts";
import { rotateExact } from "../layout/geometry.ts";
import { knockoutBox, layoutStrokeText, strokeFontCovers } from "../stroke-font.ts";

export interface GerberFile {
  /** File name, KiCad's Protel-style extension (F_Cu.gtl, B_Mask.gbs, Edge_Cuts.gm1, …). */
  name: string;
  /** Board layer id ("F.Cu"). */
  layer: string;
  /** X2 file function (`%TF.FileFunction`), e.g. ["Copper","L1","Top"]. */
  fileFunction: string[];
  text: string;
  counts: { flashes: number; draws: number; regions: number };
  /** Texts on this layer not written (always 0 since the stroke font, D0417; kept for callers). */
  textsSkipped: number;
  /** Texts drawn as strokes on this layer (D0417). */
  texts: number;
}

export interface GerberWriteOptions {
  /** Base of the file names (default "board"). */
  name?: string;
  /** `%TF.CreationDate` (ISO 8601); left out when absent, so the output is the same on every run. */
  date?: string;
  /** Layers to write (ids); default every copper, mask, paste, silk and edge layer. */
  layers?: string[];
  /** Software version in `%TF.GenerationSoftware`. */
  version?: string;
  /** Silk layers: no text stroke thinner than this (mm), the technology's silk minimum (D0417). */
  silkMinPen?: number;
}

const NM = (mm: number) => {
  const v = mm * 1e6;
  return (v < 0 ? -Math.round(-v) : Math.round(v)) + 0;
};
/** Aperture sizes and macro parameters: mm with six decimals (§4.4: decimal numbers, no exponent). */
const mmText = (nm: number) => {
  const s = (nm / 1e6).toFixed(6);
  return s === "-0.000000" ? "0.000000" : s;
};
const degText = (d: number) => {
  const r = Math.round(d * 1e6) / 1e6 + 0;
  return r.toFixed(6);
};
/** Escape an attribute field (§5.1: reserved characters `%*,\` as \uXXXX). */
const esc = (s: string) => s.replace(/[%*,\\\r\n]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0").toUpperCase()}`);

const norm360 = (d: number) => ((d % 360) + 360) % 360;
const isCardinal = (d: number) => Math.abs(norm360(d) / 90 - Math.round(norm360(d) / 90)) < 1e-9;
const isCardinal90 = (d: number) => isCardinal(d) && Math.round(norm360(d) / 90) % 2 === 1;

/** Our aperture macros (§4.5). Parameters are mm; rotation in degrees counter-clockwise (y up). */
const MACROS: Record<string, string> = {
  // $1 width, $2 height, $3 rotation.
  ZRotRect: "21,1,$1,$2,0,0,$3",
  // $1 width (the diameter), $2..$5 the two circle centres.
  ZOval: "1,1,$1,$2,$3,0*1,1,$1,$4,$5,0*20,1,$1,$2,$3,$4,$5,0",
  // $1 width, $2 height, $3 corner radius, $4 rotation: two crossing rectangles and four corner circles.
  ZRoundRect:
    "21,1,$1,$2-2x$3,0,0,$4*21,1,$1-2x$3,$2,0,0,$4*1,1,2x$3,$1/2-$3,$2/2-$3,$4*1,1,2x$3,-$1/2+$3,$2/2-$3,$4*1,1,2x$3,-$1/2+$3,-$2/2+$3,$4*1,1,2x$3,$1/2-$3,-$2/2+$3,$4",
  // $1..$8 four corners, $9 rotation.
  ZOutline4: "4,1,4,$1,$2,$3,$4,$5,$6,$7,$8,$1,$2,$9",
};

interface ApertureKey {
  template: string;
  params: string[];
  fn?: string;
}

/** One Gerber image being written. */
class GerberImageWriter {
  private apertures = new Map<string, { code: number; key: ApertureKey }>();
  private body: string[] = [];
  private macrosUsed = new Set<string>();
  private objAttrs = new Map<string, string>();
  private current = -1;
  private interp: "G01" | "G02" | "G03" | "" = "";
  counts = { flashes: 0, draws: 0, regions: 0 };

  private free = new Map<string, string>();
  /** A macro made for one custom shape (its primitives joined by '*'); returns its name. */
  freeMacro(prims: string[]): string {
    const body = prims.join("*");
    let name = this.free.get(body);
    if (!name) {
      name = `ZFree${this.free.size}`;
      this.free.set(body, name);
    }
    return name;
  }

  private aperture(key: ApertureKey): number {
    const id = `${key.fn ?? ""}|${key.template}|${key.params.join("X")}`;
    let a = this.apertures.get(id);
    if (!a) {
      a = { code: 10 + this.apertures.size, key };
      this.apertures.set(id, a);
      if (MACROS[key.template]) this.macrosUsed.add(key.template);
    }
    return a.code;
  }

  private select(code: number) {
    if (code !== this.current) {
      this.body.push(`D${code}*`);
      this.current = code;
    }
  }

  /** Object attributes (§5.4 `%TO`): set exactly these for the next objects. */
  attrs(next: Record<string, string[] | undefined>) {
    const want = new Map<string, string>();
    for (const [k, v] of Object.entries(next)) if (v) want.set(k, v.map(esc).join(","));
    const stale = [...this.objAttrs.keys()].some((k) => !want.has(k));
    if (stale) {
      this.body.push("%TD*%");
      this.objAttrs.clear();
    }
    for (const [k, v] of want) {
      if (this.objAttrs.get(k) === v) continue;
      this.body.push(`%TO${k},${v}*%`);
      this.objAttrs.set(k, v);
    }
  }

  private xy(x: number, y: number) {
    return `X${x}Y${-y + 0}`;
  }

  flash(at: { x: number; y: number }, key: ApertureKey) {
    this.select(this.aperture(key));
    this.body.push(`${this.xy(at.x, at.y)}D03*`);
    this.counts.flashes++;
  }

  private setInterp(i: "G01" | "G02" | "G03") {
    if (this.interp !== i) {
      this.body.push(`${i}*`);
      this.interp = i;
    }
  }

  /** A straight draw with a round aperture of `width` nm (§4.7.1). */
  line(a: { x: number; y: number }, b: { x: number; y: number }, width: number, fn?: string) {
    this.select(this.aperture({ template: "C", params: [mmText(width)], fn }));
    this.setInterp("G01");
    this.body.push(`${this.xy(a.x, a.y)}D02*`, `${this.xy(b.x, b.y)}D01*`);
    this.counts.draws++;
  }

  /** A polyline: consecutive draws from the first point. */
  polyline(pts: { x: number; y: number }[], width: number, fn?: string) {
    if (pts.length < 2) return;
    this.select(this.aperture({ template: "C", params: [mmText(width)], fn }));
    this.setInterp("G01");
    this.body.push(`${this.xy(pts[0]!.x, pts[0]!.y)}D02*`);
    for (const p of pts.slice(1)) {
      this.body.push(`${this.xy(p.x, p.y)}D01*`);
      this.counts.draws++;
    }
  }

  /**
   * A circular draw (§4.7.2, multi-quadrant G75) from `start` to `end` around `centre` (nm, y down);
   * `ccwDown` is the direction as drawn with y down. A full circle has start = end.
   */
  arc(start: { x: number; y: number }, end: { x: number; y: number }, centre: { x: number; y: number }, ccwDown: boolean, width: number, fn?: string) {
    // Very short arcs (under 0.1° or 100 nm) as straight steps of 5°, as GERBER_PLOTTER::Arc → PLOTTER::polyArc.
    const r = Math.hypot(start.x - centre.x, start.y - centre.y);
    const a0 = Math.atan2(start.y - centre.y, start.x - centre.x), a1 = Math.atan2(end.y - centre.y, end.x - centre.x);
    const full = start.x === end.x && start.y === end.y;
    // Sweep as drawn (y down): counter-clockwise on screen is a negative angle in raw coordinates.
    let sweep = full ? 2 * Math.PI : a1 - a0;
    if (!full) {
      if (ccwDown && sweep > 0) sweep -= 2 * Math.PI;
      if (!ccwDown && sweep < 0) sweep += 2 * Math.PI;
    }
    if (Math.abs(sweep) < (0.1 * Math.PI) / 180 || r * Math.abs(sweep) < 100) {
      const step = (5 * Math.PI) / 180;
      const pts = [start];
      for (let t = step; t < Math.abs(sweep); t += step) {
        const ang = a0 + Math.sign(sweep) * t;
        pts.push({ x: Math.round(centre.x + r * Math.cos(ang)), y: Math.round(centre.y + r * Math.sin(ang)) });
      }
      pts.push(end);
      this.polyline(pts, width, fn);
      return;
    }
    this.select(this.aperture({ template: "C", params: [mmText(width)], fn }));
    // Negating y keeps the picture as seen (screen y down, Gerber y up): counter-clockwise as drawn is G03.
    this.setInterp(ccwDown ? "G03" : "G02");
    const i = Math.round(centre.x - start.x) + 0;
    const j = -Math.round(centre.y - start.y) + 0;
    this.body.push(`${this.xy(start.x, start.y)}D02*`, `${this.xy(end.x, end.y)}I${i}J${j}D01*`);
    this.counts.draws++;
  }

  /** Load polarity (§4.9.2): dark draws, clear erases what is under it. */
  polarity(dark: boolean) {
    this.body.push(dark ? "%LPD*%" : "%LPC*%");
  }

  /** A region (§4.10): each ring is one contour, closed. */
  region(rings: { x: number; y: number }[][]) {
    const ok = rings.filter((r) => r.length >= 3);
    if (!ok.length) return;
    this.body.push("G36*");
    this.setInterp("G01");
    for (const r of ok) {
      this.body.push(`${this.xy(r[0]!.x, r[0]!.y)}D02*`);
      for (const p of r.slice(1)) this.body.push(`${this.xy(p.x, p.y)}D01*`);
      const l = r.at(-1)!;
      if (l.x !== r[0]!.x || l.y !== r[0]!.y) this.body.push(`${this.xy(r[0]!.x, r[0]!.y)}D01*`);
    }
    this.body.push("G37*");
    this.counts.regions++;
  }

  /** Region with an aperture function (§5.6.10: a region takes the function from %TA in force). */
  regionWithFunction(rings: { x: number; y: number }[][], fn: string | undefined) {
    if (fn) this.body.push(`%TA.AperFunction,${fn}*%`);
    this.region(rings);
    if (fn) this.body.push("%TD.AperFunction*%");
  }

  text(header: string[]): string {
    const out = [...header, "%FSLAX46Y46*%", "%MOMM*%"];
    for (const m of this.macrosUsed) out.push(`%AM${m}*`, ...MACROS[m]!.split("*").map((s) => `${s}*`), "%");
    for (const [body, m] of this.free) out.push(`%AM${m}*`, ...body.split("*").map((s) => `${s}*`), "%");
    out.push("%LPD*%", "G75*");
    for (const { code, key } of this.apertures.values()) {
      if (key.fn) out.push(`%TA.AperFunction,${key.fn}*%`);
      out.push(`%ADD${code}${key.template},${key.params.join("X")}*%`);
      if (key.fn) out.push("%TD*%");
    }
    // Joined in parts: a big board's body is millions of lines (too many to spread into push).
    const tail = [...(this.objAttrs.size ? ["%TD*%"] : []), "M02*"];
    return `${out.join("\n")}\n${this.body.join("\n")}${this.body.length ? "\n" : ""}${tail.join("\n")}\n`;
  }
}

// ---------- what goes where ----------

type Plane = "copper" | "mask" | "paste" | "silk" | "edge";

interface LayerPlan {
  layer: Layer;
  plane: Plane;
  fileFunction: string[];
  ext: string;
  outer: boolean;
  /** "top" / "bottom" for the faces. */
  side?: "top" | "bottom";
}

/** The layers a fab package has, from the layer roles (D0236 §2): copper, mask, paste, silk, outline. */
export function gerberLayerPlan(board: Board): LayerPlan[] {
  const copper = board.layers.filter((l) => l.kind === "copper").sort((a, b) => a.order - b.order);
  const n = copper.length;
  const plans: LayerPlan[] = [];
  copper.forEach((layer, i) => {
    const top = i === 0;
    const bot = i === n - 1 && n > 1;
    const pos = top ? "Top" : bot ? "Bot" : "Inr";
    // KiCad's extensions (pcbnew/pcbplot.cpp GetGerberProtelExtension): .gtl, .gbl, inner .g1, .g2, …
    plans.push({ layer, plane: "copper", fileFunction: ["Copper", `L${i + 1}`, pos], ext: top ? "gtl" : bot ? "gbl" : `g${i}`, outer: top || bot, ...(top ? { side: "top" as const } : bot ? { side: "bottom" as const } : {}) });
  });
  const face = (kind: Layer["kind"], fn: string, extTop: string, extBot: string, plane: Plane) => {
    for (const layer of board.layers.filter((l) => l.kind === kind)) {
      const side = layer.side ?? (/^B\./.test(layer.id) ? "bottom" : "top");
      plans.push({ layer, plane, fileFunction: [fn, side === "top" ? "Top" : "Bot"], ext: side === "top" ? extTop : extBot, outer: true, side });
    }
  };
  face("soldermask", "Soldermask", "gts", "gbs", "mask");
  face("paste", "Paste", "gtp", "gbp", "paste");
  face("silkscreen", "Legend", "gto", "gbo", "silk");
  for (const layer of board.layers.filter((l) => l.kind === "edge")) plans.push({ layer, plane: "edge", fileFunction: ["Profile", "NP"], ext: "gm1", outer: false });
  return plans;
}

/** Does a pad's non-copper layer list (as KiCad writes it) include this mask / paste face? */
function onFace(pad: Pad, kind: "Mask" | "Paste", side: "top" | "bottom"): boolean {
  const want = `${side === "top" ? "F" : "B"}.${kind}`;
  return (pad.otherLayers ?? []).some((l) => l === want || l === `*.${kind}` || l === `F&B.${kind}`);
}

/**
 * Pad mask margin, PAD::GetSolderMaskExpansion (pcbnew/pad.cpp): the pad's, else the footprint's, else the
 * board's; none for a pad with no copper layer (it is drawn as its settings say); a negative margin stops at
 * half the smaller side.
 */
function maskMargin(board: Board, fp: Footprint, pad: Pad): number {
  if (!pad.layers.length) return 0;
  const m = pad.details?.maskMargin ?? fp.settings?.maskMargin ?? board.setup?.padToMask ?? 0;
  return Math.max(m, -Math.min(pad.size.w, pad.size.h) / 2);
}

/** Pad paste margin per axis, PAD::GetSolderPasteMargin (pcbnew/pad.cpp): margin + ratio × size, pad → footprint → board. */
function pasteMargin(board: Board, fp: Footprint, pad: Pad): { x: number; y: number } {
  if (!pad.layers.length) return { x: 0, y: 0 };
  const margin = pad.details?.pasteMargin ?? fp.settings?.pasteMargin ?? board.setup?.padToPaste ?? 0;
  const ratio = pad.details?.pasteRatio ?? fp.settings?.pasteRatio ?? board.setup?.pasteRatio ?? 0;
  const mx = margin + ratio * pad.size.w;
  const my = margin + ratio * pad.size.h;
  // A negative margin may not shrink past the pad's half size (pad.cpp), except on custom pads.
  if (pad.shape === "custom") return { x: mx, y: my };
  return { x: Math.max(mx, -pad.size.w / 2), y: Math.max(my, -pad.size.h / 2) };
}

/** Aperture function of a pad on copper (BRDITEMS_PLOTTER::PlotPad). */
function padFunction(pad: Pad, outer: boolean): string {
  if (pad.kind === "npth") return "WasherPad";
  const prop = pad.details?.property;
  if (prop === "fiducial_glob") return "FiducialPad,Global";
  if (prop === "fiducial_loc") return "FiducialPad,Local";
  if (prop === "heatsink") return "HeatsinkPad";
  if (prop === "castellated") return "CastellatedPad";
  if (outer && prop === "bga") return "BGAPad,CuDef";
  if (outer && prop === "testpoint") return "TestPad";
  if (pad.kind === "tht") return "ComponentPad";
  if (pad.kind === "connector") return outer ? "ConnectorPad" : "Conductor";
  return outer ? "SMDPad,CuDef" : "Conductor";
}

/** Flash one pad shape grown by `grow` (nm per axis). Returns false when nothing was drawn. */
function flashPad(w: GerberImageWriter, pad: Pad, grow: { x: number; y: number }, fn: string | undefined, warn: (s: string) => void): boolean {
  const rot = pad.rotation ?? 0;
  const sx = NM(pad.size.w) + 2 * grow.x;
  const sy = NM(pad.size.h) + 2 * grow.y;
  // ShapePos: the copper shape's offset from the hole, rotated with the pad (PAD::ShapePos).
  let at = { x: NM(pad.at.x), y: NM(pad.at.y) };
  if (pad.details?.offset) {
    const o = rotateExact({ x: NM(pad.details.offset.x), y: NM(pad.details.offset.y) }, rot);
    at = { x: at.x + Math.round(o.x), y: at.y + Math.round(o.y) };
  }
  let shape = pad.shape;
  if (shape !== "custom" && (sx <= 0 || sy <= 0)) return false;
  let radius = 0;
  if (shape === "roundrect") radius = Math.round((pad.details?.roundRatio ?? 0.25) * Math.min(sx, sy));
  if (shape === "rect" && grow.x > 0 && grow.x === grow.y) {
    shape = "roundrect";
    radius = grow.x;
  }
  if (pad.details?.stack) warn("pads with a shape or size per layer are written with the one of the top layer on every layer (no padstacks yet)");
  if (pad.details?.chamfer) warn("chamfered pads are written as rounded rectangles (no chamfer yet)");
  switch (shape) {
    case "circle":
      w.flash(at, { template: "C", params: [mmText(sx)], fn });
      return true;
    case "rect":
    case "trapezoid": {
      if (shape === "trapezoid" && pad.details?.delta && (pad.details.delta.x || pad.details.delta.y)) {
        const hx = sx / 2, hy = sy / 2, dx = NM(pad.details.delta.x) / 2, dy = NM(pad.details.delta.y) / 2;
        // BRDITEMS_PLOTTER::PlotPad trapezoid corners (y down), then y negated for the macro.
        const c = [
          [-hx - dy, hy + dx],
          [hx + dy, hy - dx],
          [hx - dy, -hy + dx],
          [-hx + dy, -hy - dx],
        ];
        w.flash(at, { template: "ZOutline4", params: [...c.flatMap(([x, y]) => [mmText(x!), mmText(-y! + 0)]), degText(rot)], fn });
        return true;
      }
      if (isCardinal(rot)) {
        const [a, b] = isCardinal90(rot) ? [sy, sx] : [sx, sy];
        w.flash(at, { template: "R", params: [mmText(a), mmText(b)], fn });
      } else w.flash(at, { template: "ZRotRect", params: [mmText(sx), mmText(sy), degText(rot)], fn });
      return true;
    }
    case "oval": {
      if (isCardinal(rot)) {
        const [a, b] = isCardinal90(rot) ? [sy, sx] : [sx, sy];
        w.flash(at, { template: "O", params: [mmText(a), mmText(b)], fn });
        return true;
      }
      // Two circles joined by a line, along the long side.
      const long = Math.max(sx, sy), wid = Math.min(sx, sy);
      const half = (long - wid) / 2;
      const along = sx >= sy ? rot : rot + 90;
      const r = (along * Math.PI) / 180;
      const ex = half * Math.cos(r), ey = half * Math.sin(r); // y up
      w.flash(at, { template: "ZOval", params: [mmText(wid), mmText(ex), mmText(ey), mmText(-ex), mmText(-ey)], fn });
      return true;
    }
    case "roundrect": {
      radius = Math.min(radius, Math.floor(Math.min(sx, sy) / 2));
      if (radius <= 0) {
        if (isCardinal(rot)) {
          const [a, b] = isCardinal90(rot) ? [sy, sx] : [sx, sy];
          w.flash(at, { template: "R", params: [mmText(a), mmText(b)], fn });
        } else w.flash(at, { template: "ZRotRect", params: [mmText(sx), mmText(sy), degText(rot)], fn });
        return true;
      }
      w.flash(at, { template: "ZRoundRect", params: [mmText(sx), mmText(sy), mmText(radius), degText(rot)], fn });
      return true;
    }
    case "custom": {
      // One flash of a macro made for this shape, the anchor and every primitive together, as KiCad does
      // (GERBER_PLOTTER::FlashPadCustom, an AM_FREE_POLYGON per shape). Our macro: the anchor (circle 1 or
      // centre line 21), each polygon an outline 4, each segment a vector line 20, each circle a circle 1,
      // relative to the pad centre, already rotated. FITTED: KiCad merges them into one polygon and grows
      // it by the margin; a margin isn't applied to the primitives here yet.
      if (grow.x || grow.y) warn("custom pads: the mask / paste margin is applied to the anchor only, not to the primitives yet");
      const rel = (q: { x: number; y: number }) => ({ x: NM(q.x) - at.x, y: -(NM(q.y) - at.y) + 0 });
      const prims: string[] = [];
      if (sx > 0 && sy > 0) {
        if (pad.details?.anchor === "rect") prims.push(`21,1,${mmText(sx)},${mmText(sy)},0,0,${degText(rot)}`);
        else prims.push(`1,1,${mmText(Math.min(sx, sy))},0,0`);
      }
      const ring = (pts: { x: number; y: number }[]) => {
        const r = pts.map(rel);
        if (r.length < 3) return;
        prims.push(`4,1,${r.length},${[...r, r[0]!].map((q) => `${mmText(q.x)},${mmText(q.y)}`).join(",")},0`);
      };
      if (pad.primitives?.length) {
        for (const g of pad.primitives) {
          if (g.type === "polygon") ring(g.points);
          else if (g.type === "segment") {
            const a = rel(g.a), b = rel(g.b);
            prims.push(`20,1,${mmText(NM(g.width))},${mmText(a.x)},${mmText(a.y)},${mmText(b.x)},${mmText(b.y)},0`);
            prims.push(`1,1,${mmText(NM(g.width))},${mmText(a.x)},${mmText(a.y)}`, `1,1,${mmText(NM(g.width))},${mmText(b.x)},${mmText(b.y)}`);
          } else if (g.type === "circle") {
            const c = rel(g.center);
            prims.push(`1,1,${mmText(2 * NM(g.radius) + (g.filled ? NM(g.width) : NM(g.width)))},${mmText(c.x)},${mmText(c.y)}`);
          } else warn(`custom pads: ${g.type} primitives are left out`);
        }
      } else if (pad.outline?.length) ring(pad.outline);
      if (!prims.length) return false;
      w.flash(at, { template: w.freeMacro(prims), params: ["0"], fn });
      return true;
    }
  }
  return false;
}

/**
 * A drawing (board or footprint) on a layer (BRDITEMS_PLOTTER::PlotShape, PlotText). Returns 1 for a text
 * (drawn as strokes, D0417), 0 otherwise.
 */
function drawShape(w: GerberImageWriter, s: Shape, fn: string | undefined, defaultWidth: number, textOpts?: { keepUpright?: boolean; minPen?: number; fn?: string }): number {
  const P = (p: { x: number; y: number }) => ({ x: NM(p.x), y: NM(p.y) });
  const width = (mm: number) => (mm > 0 ? NM(mm) : defaultWidth);
  switch (s.type) {
    case "segment":
      w.line(P(s.a), P(s.b), width(s.width), fn);
      return 0;
    case "arc": {
      const a = P(s.start), m = P(s.mid), b = P(s.end);
      const c = circleThrough(a, m, b);
      if (!c) w.line(a, b, width(s.width), fn);
      else w.arc(a, b, c, ccwDown(a, m, b), width(s.width), fn);
      return 0;
    }
    case "circle": {
      const c = P(s.center), r = NM(s.radius);
      // Two half circles from angle 0, clockwise as drawn (GERBER_PLOTTER::Circle → Arc of 360° in two halves).
      const ring = (rad: number, wid: number) => {
        const a = { x: c.x + rad, y: c.y }, b = { x: c.x - rad, y: c.y };
        w.arc(a, b, c, false, wid, fn);
        w.arc(b, a, c, false, wid, fn);
      };
      // A filled circle of diameter d = 2r + width is drawn, not flashed: a circle of diameter d/2 with a line
      // d/2 wide (GERBER_PLOTTER::FilledCircle).
      if (s.filled) {
        const d = 2 * r + NM(s.width);
        if (d > 0) ring(Math.round(d / 4), Math.round(d / 2));
      } else ring(r, width(s.width));
      return 0;
    }
    case "polygon": {
      const pts = s.points.map(P);
      if (pts.length < 2) return 0;
      if (s.filled) w.regionWithFunction([pts], fn);
      // The outline, closed only if it isn't already (GERBER_PLOTTER::PlotPoly).
      const closed = pts[0]!.x === pts.at(-1)!.x && pts[0]!.y === pts.at(-1)!.y;
      if (s.width > 0 || !s.filled) w.polyline(closed ? pts : [...pts, pts[0]!], width(s.width), fn);
      return 0;
    }
    case "text": {
      // Stroke font (D0417): each stroke segment a draw with the pen width (PLOTTER::PlotText's stroke callback).
      const t = { ...s, keepUpright: !!textOpts?.keepUpright };
      const pen = textOpts?.minPen ? Math.max(textOpts.minPen, layoutStrokeText(t).pen) : undefined;
      const laid = layoutStrokeText(t, pen);
      const wid = NM(laid.pen);
      if (s.knockout) {
        const box = knockoutBox(t, laid);
        if (box.length) w.regionWithFunction([box.map(P)], textOpts?.fn);
        w.polarity(false);
      }
      for (const st of laid.strokes) for (let i = 1; i < st.length; i++) w.line(P(st[i - 1]!), P(st[i]!), wid, textOpts?.fn);
      if (s.knockout) w.polarity(true);
      return 1;
    }
  }
}

/** Centre of the circle through three nm points (undefined when they are on a line). */
function circleThrough(a: { x: number; y: number }, m: { x: number; y: number }, b: { x: number; y: number }) {
  // Relative to `a`: absolute nm squared (~10¹⁶) is past a double's exact integers.
  const mx = m.x - a.x, my = m.y - a.y, bx = b.x - a.x, by = b.y - a.y;
  const d = 2 * (mx * by - my * bx);
  if (Math.abs(d) < 1e-9) return undefined;
  const m2 = mx * mx + my * my, b2 = bx * bx + by * by;
  return { x: a.x + (by * m2 - my * b2) / d, y: a.y + (mx * b2 - bx * m2) / d };
}

/** Is start → mid → end counter-clockwise as drawn on a y-down screen? */
function ccwDown(a: { x: number; y: number }, m: { x: number; y: number }, b: { x: number; y: number }) {
  const cross = (m.x - a.x) * (b.y - m.y) - (m.y - a.y) * (b.x - m.x);
  // y down: a positive cross product turns clockwise on screen.
  return cross < 0;
}

/** Copper layers a via spans (by stack order, from → to). */
function viaLayers(board: Board, from: string, to: string): Set<string> {
  const copper = board.layers.filter((l) => l.kind === "copper").sort((a, b) => a.order - b.order).map((l) => l.id);
  let i = copper.indexOf(from), j = copper.indexOf(to);
  if (i < 0 || j < 0) return new Set(copper);
  if (i > j) [i, j] = [j, i];
  return new Set(copper.slice(i, j + 1));
}

/** Write one Gerber X2 file per fab layer of a board (the layout database's board projection, `boardFromLayout`). */
export function writeGerbers(board: Board, opts: GerberWriteOptions = {}): { files: GerberFile[]; warnings: string[] } {
  const warnings = new Set<string>();
  const warn = (s: string) => warnings.add(s);
  // Characters Zhinü's stroke font lacks print as "?" on the fab's silkscreen: say so (review b22-review-zhinu).
  {
    const lacking = new Map<string, Set<string>>();
    const look = (sh: Shape, layer: string) => {
      if (sh.type !== "text" || !/Silk|\.Cu$/.test(layer)) return; // what the fab prints or etches
      for (const ch of sh.text) if (!/\s/.test(ch) && !strokeFontCovers(ch)) lacking.set(ch, (lacking.get(ch) ?? new Set()).add(layer));
    };
    for (const g of board.graphics) look(g.shape, g.layer);
    for (const fp of board.footprints) for (const g of fp.graphics) look(g.shape, g.layer);
    for (const [ch, layers] of lacking) warn(`Text character "${ch}" (U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}) isn't in Zhinü's stroke font: it prints as "?" on ${[...layers].sort().join(", ")}`);
  }
  const base = opts.name ?? "board";
  // A layer is asked for by its id ("F.SilkS"), its user name ("top_cu") or KiCad 9's long name ("F.Silkscreen").
  const LONG: Record<string, string> = { "F.SilkS": "F.Silkscreen", "B.SilkS": "B.Silkscreen", "F.Adhes": "F.Adhesive", "B.Adhes": "B.Adhesive" };
  const wanted = (l: Layer) => !opts.layers || opts.layers.includes(l.id) || opts.layers.includes(l.name) || (LONG[l.id] !== undefined && opts.layers.includes(LONG[l.id]!));
  const plans = gerberLayerPlan(board).filter((p) => wanted(p.layer));
  const files: GerberFile[] = [];
  // KiCad's default line width for a drawing with none (BOARD_DESIGN_SETTINGS m_LineThickness, 0.1 mm): FITTED.
  const defaultWidth = 100_000;

  for (const plan of plans) {
    const w = new GerberImageWriter();
    const id = plan.layer.id;
    let texts = 0;
    const copper = plan.plane === "copper";
    // Texts: NonConductor on copper (PlotText), no function elsewhere; at least the silk minimum on silk (D0417).
    const textFn = copper ? "NonConductor" : undefined;
    const minPen = plan.plane === "silk" ? opts.silkMinPen : undefined;
    const boardText = { fn: textFn, ...(minPen ? { minPen } : {}) };
    const fpText = { ...boardText, keepUpright: true };
    const conductorFn = copper ? "Conductor" : plan.plane === "edge" ? "Profile" : undefined;
    const netAttr = (net: string | null | undefined) => (copper ? { ".N": [net ?? ""] } : {});

    // Knockout texts first (their clear strokes then erase only their own box, D0418).
    const knock = (g: { layer: string; shape: Shape }) => g.layer === id && g.shape.type === "text" && !!g.shape.knockout;
    for (const g of board.graphics) if (knock(g)) (w.attrs({}), (texts += drawShape(w, g.shape, conductorFn, defaultWidth, boardText)));
    for (const fp of board.footprints) for (const g of fp.graphics) if (knock(g)) (w.attrs({}), (texts += drawShape(w, g.shape, conductorFn, defaultWidth, g.shape.type === "text" && g.shape.unlocked ? boardText : fpText)));
    // Board drawings (PlotBoardGraphicItem), the outline on the edge layer.
    if (plan.plane === "edge") {
      w.attrs({});
      for (const s of board.outline) texts += drawShape(w, s, conductorFn, defaultWidth, boardText);
    }
    for (const g of board.graphics) {
      if (g.layer !== id || knock(g)) continue;
      w.attrs(copper && g.net !== undefined && g.shape.type !== "text" ? netAttr(g.net) : {});
      texts += drawShape(w, g.shape, conductorFn, defaultWidth, boardText);
    }
    // Footprint drawings (PlotFootprintGraphicItems: the texts first, then the other drawings).
    for (const fp of board.footprints) {
      for (const g of fp.graphics) {
        if (g.layer !== id || g.shape.type !== "text" || knock(g)) continue;
        w.attrs({});
        texts += drawShape(w, g.shape, conductorFn, defaultWidth, g.shape.unlocked ? boardText : fpText);
      }
      for (const g of fp.graphics) {
        if (g.layer !== id || g.shape.type === "text") continue;
        w.attrs(copper ? { ".C": [fp.refdes] } : {});
        drawShape(w, g.shape, conductorFn, defaultWidth);
      }
    }
    // Pads.
    if (plan.plane !== "silk" && plan.plane !== "edge") {
      for (const fp of board.footprints) {
        for (const pad of fp.pads) {
          let grow = { x: 0, y: 0 };
          let fn: string | undefined;
          if (copper) {
            if (!pad.layers.includes(id)) continue;
            // NPTH pads whose hole is the whole pad have no copper (PlotOneBoardLayer, SetSkipPlotNPTH_Pads).
            if (pad.kind === "npth" && (pad.shape === "circle" || pad.shape === "oval") && pad.drill && Math.abs(pad.drill.w - pad.size.w) < 1e-9 && Math.abs(pad.drill.h - pad.size.h) < 1e-9) continue;
            fn = padFunction(pad, plan.outer);
            const pinFn = pad.number ? pad.pinFunction : undefined;
            const attrs: Record<string, string[] | undefined> = {
              ".N": [pad.kind === "npth" || !pad.number ? "" : (pad.net ?? "")],
              ".C": [fp.refdes],
            };
            if (plan.outer && pad.number) attrs[".P"] = pinFn ? [fp.refdes, pad.number, pinFn] : [fp.refdes, pad.number];
            w.attrs(attrs);
          } else if (plan.plane === "mask") {
            if (!onFace(pad, "Mask", plan.side!)) continue;
            const m = NM(maskMargin(board, fp, pad));
            grow = { x: m, y: m };
            w.attrs({ ".C": [fp.refdes] });
          } else {
            if (!onFace(pad, "Paste", plan.side!)) continue;
            const m = pasteMargin(board, fp, pad);
            grow = { x: NM(m.x), y: NM(m.y) };
            w.attrs({ ".C": [fp.refdes] });
          }
          flashPad(w, pad, grow, fn, warn);
        }
      }
      // Vias: on copper layers they span; on mask faces where not tented, grown by the board's mask margin
      // (PCB_VIA::GetSolderMaskExpansion: the board setting).
      for (const v of board.vias) {
        let d = NM(v.diameter);
        if (copper) {
          if (!viaLayers(board, v.from, v.to).has(id)) continue;
          if (v.details?.stack) warn("vias with a size per layer are written with the one of the top layer on every layer (no padstacks yet)");
          w.attrs(netAttr(v.net));
          w.flash({ x: NM(v.at.x), y: NM(v.at.y) }, { template: "C", params: [mmText(d)], fn: "ViaPad" });
        } else if (plan.plane === "mask") {
          if (v.tented.includes(plan.side!)) continue;
          // A via reaching only inner layers has no mask opening.
          const span = viaLayers(board, v.from, v.to);
          const outer = board.layers.find((l) => l.kind === "copper" && l.side === plan.side)?.id;
          if (outer && !span.has(outer)) continue;
          d += 2 * NM(board.setup?.padToMask ?? 0);
          if (d <= 0) continue;
          w.attrs({});
          w.flash({ x: NM(v.at.x), y: NM(v.at.y) }, { template: "C", params: [mmText(d)] });
        }
      }
    }
    // Tracks (copper only in the board model).
    if (copper) {
      for (const t of board.tracks) {
        if (t.layer !== id) continue;
        w.attrs(netAttr(t.net));
        const a = { x: NM(t.a.x), y: NM(t.a.y) }, b = { x: NM(t.b.x), y: NM(t.b.y) };
        const width = NM(t.width);
        if (t.mid) {
          const m = { x: NM(t.mid.x), y: NM(t.mid.y) };
          const c = circleThrough(a, m, b);
          // A degenerate arc is a segment (plot_board_layers.cpp: !arc->IsDegenerated(10)); PCB_ARC::IsDegenerated
          // (pcb_track.cpp): radius ≥ INT_MAX / 2 nm, or the mid point within 10 nm of both ends.
          const degenerate = !c || Math.hypot(a.x - c.x, a.y - c.y) >= 2147483647 / 2 || (Math.hypot(m.x - a.x, m.y - a.y) < 10 && Math.hypot(m.x - b.x, m.y - b.y) < 10);
          if (degenerate) w.line(a, b, width, "Conductor");
          else w.arc(a, b, c, ccwDown(a, m, b), width, "Conductor");
        } else w.line(a, b, width, "Conductor");
      }
      // Zone fills: one region per filled polygon; rule areas (keep-outs) have none.
      for (const z of board.zones) {
        if (z.layer !== id || z.settings?.keepout) continue;
        for (const poly of z.polygons) {
          w.attrs(netAttr(z.net));
          w.regionWithFunction([poly.map((p) => ({ x: NM(p.x), y: NM(p.y) }))], "Conductor");
        }
      }
    }
    w.attrs({});
    const header = [
      `%TF.GenerationSoftware,Zhinu,Zhinu,${esc(opts.version ?? "dev")}*%`,
      ...(opts.date ? [`%TF.CreationDate,${opts.date}*%`] : []),
      `%TF.ProjectId,${esc(base)},00000000-0000-0000-0000-000000000000,rev?*%`,
      "%TF.SameCoordinates,Original*%",
      `%TF.FileFunction,${plan.fileFunction.join(",")}*%`,
      // Mask: the image is the openings (KiCad writes Negative too, GERBER_PLOTTER::StartPlot via the job).
      `%TF.FilePolarity,${plan.plane === "mask" ? "Negative" : "Positive"}*%`,
      `G04 Written by Zhinu from the layout database (D0275); layer ${id}*`,
    ];
    // KiCad names the file after the layer's user name (pcbnew/pcbplot.cpp BuildPlotFileName: '.' → '_').
    const fileLayer = (plan.layer.name || LONG[id] || id).replace(/[^\w-]+/g, "_");
    files.push({ name: `${base}-${fileLayer}.${plan.ext}`, layer: id, fileFunction: plan.fileFunction, text: w.text(header), counts: w.counts, textsSkipped: 0, texts });
  }
  return { files, warnings: [...warnings] };
}
