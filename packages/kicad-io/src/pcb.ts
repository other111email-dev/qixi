/**
 * `.kicad_pcb` import into the board model (D0064, D0063).
 *
 * Reimplemented from KiCad 9.0.8's board reader (D0023), never copied:
 * pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr_parser.cpp. Each function
 * below cites the parser function it follows. Geometry conventions:
 *
 * - Footprint children (pads, fp_* drawings, fields) are stored relative to
 *   the footprint, already flipped for bottom-side footprints; the absolute
 *   position is `rotate(local, fp angle) + fp position`
 *   (board_item.cpp BOARD_ITEM::SetFPRelativePosition, with
 *   trigo.cpp RotatePoint: x' = x·cos + y·sin, y' = y·cos − x·sin).
 * - A pad's `(at x y angle)` angle is its absolute orientation
 *   (pcb_io_kicad_sexpr.cpp format(PAD) writes PAD::GetOrientation()).
 * - KiCad works in integer nanometres, so absolute coordinates are rounded
 *   to 1 nm like KiROUND in RotatePoint.
 */
import { atom, child, children, head, isList, parseSExpr, type SExpr, type SList } from "./sexpr.ts";
import {
  BOARD_SCHEMA_VERSION,
  type Board,
  type Footprint,
  type Layer,
  type LayerShape,
  type Model3d,
  type Pad,
  type Point,
  type Shape,
  type Side,
  type Track,
  type Via,
  type Zone,
  type BoardSetup,
  type FootprintSettings,
  type PadExtras,
  type ViaExtras,
  ZONE_CONNECT_CODES,
  type ZoneSettings,
} from "@zhinu/board";

const nm = (v: number): number => Math.round(v * 1e6) / 1e6;

const n = (l: SList | undefined, i = 1, dflt = 0): number => {
  const v = atom(l, i);
  const x = v === undefined ? NaN : Number(v);
  return Number.isFinite(x) ? x : dflt;
};

const xy = (l: SList | undefined): Point => ({ x: n(l, 1), y: n(l, 2) });

/** trigo.cpp RotatePoint(int*, int*, angle), in mm with nm rounding. */
function rotate(p: Point, deg: number): Point {
  const a = ((deg % 360) + 360) % 360;
  if (a === 0) return p;
  if (a === 90) return { x: p.y, y: -p.x };
  if (a === 180) return { x: -p.x, y: -p.y };
  if (a === 270) return { x: -p.y, y: p.x };
  const s = Math.sin((a * Math.PI) / 180), c = Math.cos((a * Math.PI) / 180);
  return { x: p.y * s + p.x * c, y: p.y * c - p.x * s };
}

/** A footprint's local → board transform (BOARD_ITEM::SetFPRelativePosition). */
type Xform = (p: Point) => Point;
const identity: Xform = (p) => p;
const placeXform = (at: Point, deg: number): Xform => (p) => {
  const r = rotate(p, deg);
  return { x: nm(r.x + at.x), y: nm(r.y + at.y) };
};

/** EDA_ANGLE::Normalize180, as footprints store their orientation. */
function normalize180(deg: number): number {
  let a = deg % 360;
  if (a <= -180) a += 360;
  if (a > 180) a -= 360;
  return a;
}

/** Layer kind from the canonical KiCad layer name (LSET::NameToLayer naming). */
function layerKind(id: string): Layer["kind"] {
  if (id.endsWith(".Cu")) return "copper";
  if (id.endsWith(".SilkS")) return "silkscreen";
  if (id.endsWith(".Mask")) return "soldermask";
  if (id.endsWith(".Paste")) return "paste";
  if (id.endsWith(".Fab")) return "fab";
  if (id.endsWith(".CrtYd")) return "courtyard";
  if (id === "Edge.Cuts") return "edge";
  if (/^(Dwgs|Cmts|Eco\d)\.User$|^User\.\d+$/.test(id)) return "drawing";
  return "other";
}
const layerSide = (id: string): Side | undefined => (id.startsWith("F.") ? "top" : id.startsWith("B.") ? "bottom" : undefined);

interface Ctx {
  warnings: string[];
  warned: Set<string>;
  nets: Map<number, string>;
  copper: string[];
  /** The file's (version …) (0: unknown): some settings mean something else in older files. */
  version?: number;
}

/** `(k yes)`, `(k no)` or a bare `(k)` / atom `k` (older files): KICAD_FORMAT::FormatBool and the parser's parseMaybeAbsentBool. */
function flag(l: SList, k: string): boolean | undefined {
  const c = child(l, k);
  if (c) return atom(c) !== "no";
  return l.items.some((e) => e.type === "atom" && !e.quoted && e.value === k) ? true : undefined;
}

/** In files up to 20240201, a margin or clearance of 0 meant "inherit" (parsePAD / parseFOOTPRINT_unchecked "In pre-9.0 files"). */
function margin(ctx: Ctx, l: SList, k: string): number | undefined {
  const c = child(l, k);
  if (!c) return undefined;
  const v = n(c);
  if ((ctx.version ?? 0) <= 20240201 && v === 0) return undefined;
  return v;
}

/** ZONE_CONNECTION from its file number (zones.h: INHERITED -1, NONE 0, THERMAL 1, FULL 2, THT_THERMAL 3). */
const zoneConnect = (l: SList | undefined) => (l ? ZONE_CONNECT_CODES[n(l, 1, -1)] : undefined);

/** A pad's (or padstack layer's) corner, offset and thermal settings (format(PAD) formatCornerProperties, formatPadLayer). */
function padLayerDetails(l: SList, offsetIn: SList | undefined): PadExtras {
  const d: PadExtras = {};
  const rr = child(l, "roundrect_rratio");
  if (rr) d.roundRatio = n(rr);
  const cr = child(l, "chamfer_ratio");
  if (cr && n(cr) > 0) {
    const corners = (child(l, "chamfer")?.items.slice(1) ?? []).flatMap((e) => (e.type === "atom" && ["top_left", "top_right", "bottom_left", "bottom_right"].includes(e.value) ? [e.value as "top_left"] : []));
    d.chamfer = { ratio: n(cr), corners };
  }
  const delta = child(l, "rect_delta");
  if (delta && (n(delta, 1) || n(delta, 2))) d.delta = xy(delta);
  const off = offsetIn ? child(offsetIn, "offset") : undefined;
  if (off) d.offset = xy(off);
  const anchor = atom(child(child(l, "options") ?? { type: "list", items: [] }, "anchor"));
  if (anchor === "rect" || anchor === "circle") d.anchor = anchor;
  const cl = child(l, "clearance");
  if (cl) d.clearance = n(cl);
  const zc = zoneConnect(child(l, "zone_connect"));
  if (zc) d.zoneConnect = zc;
  const tw = child(l, "thermal_bridge_width") ?? child(l, "thermal_width");
  if (tw) d.thermalWidth = n(tw);
  const tg = child(l, "thermal_gap");
  if (tg) d.thermalGap = n(tg);
  const ta = child(l, "thermal_bridge_angle");
  if (ta) d.thermalAngle = n(ta);
  return d;
}

/** Pad details (D0272): parsePAD's settings beyond shape and size, and parsePadstack's layers. */
function padDetails(ctx: Ctx, l: SList, shape: string): PadExtras | undefined {
  const d = padLayerDetails(l, child(l, "drill"));
  // In pre-9.0 files a pad clearance of 0 meant inherit (parsePAD T_clearance).
  if (d.clearance !== undefined && (ctx.version ?? 0) <= 20240201 && d.clearance === 0) delete d.clearance;
  const prop = atom(child(l, "property"));
  if (prop?.startsWith("pad_prop_")) d.property = prop.slice("pad_prop_".length);
  const mm = margin(ctx, l, "solder_mask_margin");
  if (mm !== undefined) d.maskMargin = mm;
  const pm = margin(ctx, l, "solder_paste_margin");
  if (pm !== undefined) d.pasteMargin = pm;
  const pr = margin(ctx, l, "solder_paste_margin_ratio");
  if (pr !== undefined) d.pasteRatio = pr;
  const die = child(l, "die_length");
  if (die && n(die)) d.dieLength = n(die);
  if (flag(l, "remove_unused_layers")) {
    const flashed = (child(l, "zone_layer_connections")?.items.slice(1) ?? []).flatMap((e) => (e.type === "atom" ? [e.value] : []));
    d.removeUnused = { keepEnds: flag(l, "keep_end_layers") ?? false, ...(flashed.length ? { flashed } : {}) };
  }
  const opt = child(l, "options");
  const cc = opt ? atom(child(opt, "clearance")) : undefined;
  if (cc === "convexhull" || cc === "outline") d.customClearance = cc;
  // parsePAD: no (thermal_bridge_angle): 45° for round pads, for custom pads with a round anchor (90° in 6.0 files), else 90°.
  if (d.thermalAngle === undefined && shape === "custom" && d.anchor !== "rect" && (ctx.version ?? 0) <= 20211014 && (ctx.version ?? 0) > 0) d.thermalAngle = 90;
  const stack = child(l, "padstack");
  if (stack) {
    const mode = atom(child(stack, "mode"));
    if (mode === "front_inner_back" || mode === "custom") {
      const layers = children(stack, "layer").map((ll) => {
        const size = child(ll, "size");
        const sh = atom(child(ll, "shape")) ?? shape;
        return {
          layer: atom(ll, 1) ?? "",
          shape: (["circle", "rect", "roundrect", "oval", "trapezoid", "custom"].includes(sh) ? sh : "rect") as "rect",
          size: { w: n(size, 1), h: n(size, 2, n(size, 1)) },
          ...padLayerDetails(ll, ll),
        };
      });
      d.stack = { mode, layers };
      if (stack && children(stack, "layer").some((ll) => child(ll, "primitives"))) warnOnce(ctx, "stackprims", "Custom pad shapes on padstack layers other than the front: only the front's primitives are kept");
    }
  }
  return Object.keys(d).length ? d : undefined;
}

/** Custom pad primitives (format(PAD) formatPrimitives), pad-relative, as board shapes through `t`. Bézier curves are flattened; proxy items skipped. */
function padPrimitives(ctx: Ctx, prims: SList, t: Xform): Shape[] {
  const out: Shape[] = [];
  for (const e of prims.items) {
    if (!isList(e)) continue;
    const h = head(e);
    const width = n(child(e, "width"));
    const fill = child(e, "fill");
    switch (h) {
      case "gr_poly":
        // No (fill): filled (KiCad 6–8 wrote primitives without it; they were always filled). FITTED.
        out.push({ type: "polygon", points: outlinePoints(child(e, "pts"), t), width, filled: fill ? atom(fill) !== "no" : true });
        break;
      case "gr_line":
        out.push({ type: "segment", a: t(xy(child(e, "start"))), b: t(xy(child(e, "end"))), width });
        break;
      case "gr_arc":
        if (child(e, "mid")) out.push({ type: "arc", start: t(xy(child(e, "start"))), mid: t(xy(child(e, "mid"))), end: t(xy(child(e, "end"))), width });
        break;
      case "gr_circle": {
        const c = xy(child(e, "center")), end = xy(child(e, "end"));
        out.push({ type: "circle", center: t(c), radius: nm(Math.hypot(end.x - c.x, end.y - c.y)), width, filled: fill ? atom(fill) !== "no" : width === 0 });
        break;
      }
      case "gr_rect": {
        const a = xy(child(e, "start")), b = xy(child(e, "end"));
        out.push({ type: "polygon", points: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }].map(t), width, filled: fill ? atom(fill) !== "no" : width === 0 });
        break;
      }
      case "gr_curve": {
        const p = (child(e, "pts")?.items ?? []).filter(isList).map((q) => xy(q as SList));
        if (p.length === 4) {
          const pts = bezier(p).map(t);
          pts.slice(1).forEach((b, i) => out.push({ type: "segment", a: pts[i]!, b, width }));
        }
        warnOnce(ctx, "padcurve", "Custom pad Bézier primitives flattened to segments");
        break;
      }
      default:
        warnOnce(ctx, `padprim:${h}`, `Custom pad primitive ${h} skipped`);
    }
  }
  return out;
}

function warnOnce(ctx: Ctx, key: string, message: string) {
  if (ctx.warned.has(key)) return;
  ctx.warned.add(key);
  ctx.warnings.push(message);
}

/**
 * `(net 3 "GND")` or `(net 3)` → net name, null for net 0 / unconnected
 * (parsePAD / parsePCB_TRACK T_net: the number is looked up in the board's
 * net table; the name, when written, must match it).
 */
function netOf(ctx: Ctx, l: SList): string | null {
  const c = child(l, "net");
  if (!c) return null;
  const first = atom(c, 1);
  if (first === undefined) return null;
  const a = c.items[1]!;
  if (a.type === "atom" && !a.quoted && Number.isInteger(Number(first))) {
    const code = Number(first);
    if (code === 0) return null;
    return ctx.nets.get(code) ?? atom(c, 2) ?? null;
  }
  // Net given by name only (later formats).
  return first === "" ? null : first;
}

/** Copper layer names from a `(layers …)` list, expanding wildcards (parseBoardItemLayersAsMask, LSET wildcards *.Cu, F&B.Cu). */
function copperLayers(ctx: Ctx, l: SList | undefined): string[] {
  if (!l) return [];
  const out = new Set<string>();
  for (let i = 1; i < l.items.length; i++) {
    const name = atom(l, i);
    if (!name) continue;
    if (name === "*.Cu") ctx.copper.forEach((c) => out.add(c));
    else if (name === "F&B.Cu") (["F.Cu", "B.Cu"] as const).forEach((c) => out.add(c));
    else if (name.endsWith(".Cu")) out.add(name);
  }
  return ctx.copper.filter((c) => out.has(c));
}

const strokeWidth = (l: SList): number => n(child(child(l, "stroke") ?? l, "width"), 1, n(child(l, "width")));
const isFilled = (l: SList): boolean => {
  const v = atom(child(l, "fill"));
  return v === "yes" || v === "solid";
};

/** Cubic Bézier flattened to points (viewer model has no curves). */
function bezier(p: Point[], steps = 16): Point[] {
  const [a, b, c, d] = p as [Point, Point, Point, Point];
  const out: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, u = 1 - t;
    out.push({
      x: nm(u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x),
      y: nm(u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y),
    });
  }
  return out;
}

/** Midpoint of an arc given its centre, start and swept angle (legacy arc format, PCB_SHAPE::SetArcAngleAndEnd). */
function legacyArc(center: Point, start: Point, angle: number) {
  const at = (deg: number) => {
    const r = rotate({ x: start.x - center.x, y: start.y - center.y }, -deg);
    return { x: nm(center.x + r.x), y: nm(center.y + r.y) };
  };
  return { mid: at(angle / 2), end: at(angle) };
}

/**
 * `(pts (xy …) (arc (start)(mid)(end)) …)` → points (parseOutlinePoints).
 * Arcs inside outlines are kept as start/mid/end points: enough for a viewer.
 */
function outlinePoints(pts: SList | undefined, t: Xform): Point[] {
  const out: Point[] = [];
  if (!pts) return out;
  for (const e of pts.items) {
    if (!isList(e)) continue;
    if (head(e) === "xy") out.push(t(xy(e)));
    else if (head(e) === "arc") {
      for (const k of ["start", "mid", "end"]) out.push(t(xy(child(e, k))));
    }
  }
  return out;
}

/** parsePCB_SHAPE: gr_* / fp_* drawings → model shapes. */
function parseShape(ctx: Ctx, l: SList, t: Xform): Shape[] {
  const kind = head(l)!.replace(/^(gr|fp)_/, "");
  const width = strokeWidth(l);
  switch (kind) {
    case "line":
      return [{ type: "segment", a: t(xy(child(l, "start"))), b: t(xy(child(l, "end"))), width }];
    case "arc": {
      if (child(l, "mid")) return [{ type: "arc", start: t(xy(child(l, "start"))), mid: t(xy(child(l, "mid"))), end: t(xy(child(l, "end"))), width }];
      // LEGACY_ARC_FORMATTING: (start centre) (end arc-start) (angle deg).
      const center = xy(child(l, "start")), start = xy(child(l, "end"));
      const { mid, end } = legacyArc(center, start, n(child(l, "angle")));
      return [{ type: "arc", start: t(start), mid: t(mid), end: t(end), width }];
    }
    case "circle": {
      const c = xy(child(l, "center")), e = xy(child(l, "end"));
      return [{ type: "circle", center: t(c), radius: nm(Math.hypot(e.x - c.x, e.y - c.y)), width, filled: isFilled(l) }];
    }
    case "rect": {
      const a = xy(child(l, "start")), b = xy(child(l, "end"));
      const points = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }].map(t);
      return [{ type: "polygon", points, width, filled: isFilled(l) }];
    }
    case "poly":
      return [{ type: "polygon", points: outlinePoints(child(l, "pts"), t), width, filled: isFilled(l) }];
    case "curve": {
      const p = outlinePoints(child(l, "pts"), identity);
      if (p.length !== 4) return [];
      const pts = bezier(p).map(t);
      return pts.slice(1).map((b, i) => ({ type: "segment" as const, a: pts[i]!, b, width }));
    }
    default:
      warnOnce(ctx, `shape:${kind}`, `Unsupported drawing (${head(l)}) skipped`);
      return [];
  }
}

const shapeLayer = (l: SList): string => atom(child(l, "layer")) ?? "";

/** `(hide yes)` (current format) or a bare `hide` atom (older). */
const isHidden = (l: SList): boolean => {
  const h = child(l, "hide");
  if (h) return atom(h) !== "no";
  return l.items.some((e) => e.type === "atom" && !e.quoted && e.value === "hide");
};

/**
 * parsePCB_TEXT / parsePCB_TEXT_effects: position, size (font height), angle,
 * mirror. The angle is kept as written.
 */
function parseText(l: SList, text: string, t: Xform): Shape | undefined {
  const effects = child(l, "effects");
  if (isHidden(l) || (effects && isHidden(effects))) return undefined;
  const at = child(l, "at");
  const size = child(child(effects ?? l, "font") ?? l, "size");
  const justify = effects ? child(effects, "justify") : undefined;
  const mirrored = !!justify && justify.items.some((e) => e.type === "atom" && e.value === "mirror");
  const shape: Shape = { type: "text", at: t(xy(at)), text, size: n(size, 1, 1), rotation: n(at, 3), mirrored };
  // EDA_TEXT font: (size h w) (thickness t), bold / italic as bare atoms (older) or (bold yes) (KiCad 9).
  const font = child(effects ?? l, "font");
  if (font && shape.type === "text") {
    if (size && atom(size, 2) !== undefined) shape.width = n(size, 2);
    const th = child(font, "thickness");
    if (th) shape.thickness = n(th);
    const flag = (k: string) => { const c = child(font, k); return c ? atom(c) !== "no" : font.items.some((e) => e.type === "atom" && !e.quoted && e.value === k); };
    if (flag("bold")) shape.bold = true;
    if (flag("italic")) shape.italic = true;
  }
  const words = justify ? justify.items.slice(1).flatMap((e) => (e.type === "atom" && e.value !== "mirror" ? [e.value] : [])) : [];
  if (words.length && shape.type === "text") shape.justify = words;
  // parsePCB_TEXT_effects: `(unlocked yes)` (KiCad 9) or a bare `unlocked` in (at …) (older) turns keep-upright off.
  const unl = child(l, "unlocked");
  const unlocked = unl ? atom(unl) !== "no" : !!at?.items.some((e) => e.type === "atom" && !e.quoted && e.value === "unlocked");
  if (unlocked && shape.type === "text") shape.unlocked = true;
  // (layer "F.SilkS" knockout): parsePCB_TEXT_effects T_layer.
  if (shape.type === "text" && child(l, "layer")?.items.some((e) => e.type === "atom" && !e.quoted && e.value === "knockout")) shape.knockout = true;
  return shape;
}

/** parse3DModel. Hidden models are left out. */
function parseModel(l: SList): Model3d | undefined {
  if (isHidden(l)) return undefined;
  const v = (name: string, alt: string | undefined, dflt: number) => {
    const c = child(child(l, name) ?? (alt ? child(l, alt) : undefined) ?? { type: "list", items: [] }, "xyz");
    return c ? { x: n(c, 1, dflt), y: n(c, 2, dflt), z: n(c, 3, dflt) } : { x: dflt, y: dflt, z: dflt };
  };
  return { path: atom(l) ?? "", offset: v("offset", "at", 0), rotation: v("rotate", undefined, 0), scale: v("scale", undefined, 1) };
}

/** parsePAD. */
function parsePad(ctx: Ctx, l: SList, t: Xform, fpRef: string): { pad: Pad; testPoint: boolean } | undefined {
  const number = atom(l, 1) ?? "";
  const attr = atom(l, 2);
  const kind = attr === "thru_hole" ? "tht" : attr === "smd" ? "smd" : attr === "connect" ? "connector" : attr === "np_thru_hole" ? "npth" : undefined;
  if (!kind) {
    warnOnce(ctx, `pad:${attr}`, `${fpRef}: pad type "${attr}" not understood, pad skipped`);
    return undefined;
  }
  let shape = atom(l, 3) as Pad["shape"] | "chamfered_rect" | undefined;
  if (!shape || !["circle", "rect", "roundrect", "oval", "trapezoid", "custom"].includes(shape)) {
    warnOnce(ctx, `padshape:${shape}`, `${fpRef}: pad shape "${shape}" drawn as a rectangle`);
    shape = "rect";
  }
  // T_chamfer_ratio / T_chamfer turn rect/roundrect into CHAMFERED_RECT; the model has no
  // chamfer, so those stay roundrect/rect (the outline differs only at the corners).
  const at = child(l, "at");
  const size = child(l, "size");
  const pad: Pad = {
    number,
    net: netOf(ctx, l),
    kind,
    shape: shape as Pad["shape"],
    at: t(xy(at)),
    rotation: n(at, 3),
    size: { w: n(size, 1), h: n(size, 2) },
    layers: copperLayers(ctx, child(l, "layers")),
  };
  // The pad's non-copper layers as written (parsePAD T_layers): mask and paste openings.
  const other = (child(l, "layers")?.items.slice(1) ?? []).flatMap((e) => (e.type === "atom" && !e.value.endsWith(".Cu") ? [e.value] : []));
  if (child(l, "layers")) pad.otherLayers = other; // empty too: a pad with copper only has no mask opening
  if (kind === "npth") pad.net = null;
  // T_drill: (drill d) | (drill oval w h) | (drill d (offset x y)); SMD/connect pads have no hole.
  const drill = child(l, "drill");
  if (drill && (kind === "tht" || kind === "npth")) {
    const nums = drill.items.slice(1).filter((e) => e.type === "atom" && e.value !== "oval").map((e) => Number((e as { value: string }).value));
    const w = nums[0] ?? 0, h = nums[1] ?? w;
    if (w > 0) pad.drill = { w, h };
  }
  const pf = atom(child(l, "pinfunction")), pt = atom(child(l, "pintype"));
  if (pf) pad.pinFunction = pf;
  if (pt) pad.pinType = pt;
  const details = padDetails(ctx, l, shape);
  if (details) pad.details = details;
  if (shape === "custom") {
    // T_primitives are in pad coordinates, rotated with the pad (PAD::AddPrimitive, pad orientation).
    const prims = child(l, "primitives");
    const toBoard: Xform = (p) => {
      const r = rotate(p, pad.rotation);
      return { x: nm(pad.at.x + r.x), y: nm(pad.at.y + r.y) };
    };
    const all = prims ? padPrimitives(ctx, prims, toBoard) : [];
    // More than the one filled polygon `outline` holds: keep them all (D0272).
    if (all.length > 1 || (all.length === 1 && (all[0]!.type !== "polygon" || all[0]!.width > 0 || !all[0]!.filled))) pad.primitives = all;
    const poly = prims ? children(prims, "gr_poly")[0] : undefined;
    if (poly) {
      const local = outlinePoints(child(poly, "pts"), identity);
      // Pad-relative → footprint-relative: rotate by the pad's orientation relative
      // to the board, then place at the pad centre (already absolute).
      pad.outline = local.map((p) => {
        const r = rotate(p, pad.rotation);
        return { x: nm(pad.at.x + r.x), y: nm(pad.at.y + r.y) };
      });
    }

  }
  const prop = atom(child(l, "property"));
  return { pad, testPoint: prop === "pad_prop_testpoint" };
}

/** parseFOOTPRINT_unchecked. */
function parseFootprint(ctx: Ctx, l: SList, index: number): Footprint {
  const at = child(l, "at");
  const pos = xy(at);
  const rotation = normalize180(n(at, 3));
  const t = placeXform(pos, rotation);
  const side: Side = atom(child(l, "layer")) === "B.Cu" ? "bottom" : "top";
  const libId = atom(l, 1);
  let refdes = "", value = "";
  // Fields: (property "Reference" "R1" …) from 20230620; (fp_text reference "R1" …) before.
  for (const p of children(l, "property")) {
    if (atom(p, 1) === "Reference") refdes = atom(p, 2) ?? "";
    if (atom(p, 1) === "Value") value = atom(p, 2) ?? "";
  }
  for (const p of children(l, "fp_text")) {
    if (atom(p, 1) === "reference" && !refdes) refdes = atom(p, 2) ?? "";
    if (atom(p, 1) === "value" && !value) value = atom(p, 2) ?? "";
  }
  const attr = child(l, "attr");
  const attrs = new Set(attr ? attr.items.slice(1).map((e) => (e.type === "atom" ? e.value : "")) : []);
  const fp: Footprint = {
    id: atom(child(l, "uuid")) ?? atom(child(l, "tstamp")) ?? `fp-${index}-${refdes}`,
    refdes,
    value,
    at: pos,
    rotation,
    side,
    pads: [],
    graphics: [],
    models: [],
    dnp: attrs.has("dnp"),
    testPoint: false,
  };
  if (libId) fp.libId = libId;
  // FOOTPRINT attributes (parseFOOTPRINT_unchecked T_attr): smd / through_hole, exclude_from_pos_files, exclude_from_bom.
  fp.mount = attrs.has("smd") ? "smd" : attrs.has("through_hole") ? "tht" : "other";
  if (attrs.has("exclude_from_pos_files")) fp.excludeFromPos = true;
  if (attrs.has("exclude_from_bom")) fp.excludeFromBom = true;
  const fields: Record<string, string> = {};
  for (const p of children(l, "property")) {
    const name = atom(p, 1);
    if (name && name !== "Reference" && name !== "Value") fields[name] = atom(p, 2) ?? "";
  }
  if (Object.keys(fields).length) fp.fields = fields;
  // parseFOOTPRINT_unchecked: the footprint's own pad defaults (0 meant inherit up to 20240201) and attribute flags.
  const st: FootprintSettings = {};
  const fm = margin(ctx, l, "solder_mask_margin");
  if (fm !== undefined) st.maskMargin = fm;
  const fpm = margin(ctx, l, "solder_paste_margin");
  if (fpm !== undefined) st.pasteMargin = fpm;
  const fpr = margin(ctx, l, "solder_paste_margin_ratio") ?? margin(ctx, l, "solder_paste_ratio");
  if (fpr !== undefined) st.pasteRatio = fpr;
  const fcl = margin(ctx, l, "clearance");
  if (fcl !== undefined) st.clearance = fcl;
  const fzc = zoneConnect(child(l, "zone_connect"));
  if (fzc) st.zoneConnect = fzc;
  if (attrs.has("board_only")) st.boardOnly = true;
  if (attrs.has("allow_missing_courtyard")) st.allowMissingCourtyard = true;
  if (attrs.has("allow_soldermask_bridges")) st.allowMaskBridges = true;
  const ties = child(l, "net_tie_pad_groups");
  if (ties) st.netTiePadGroups = ties.items.slice(1).flatMap((e) => (e.type === "atom" ? [e.value] : []));
  if (Object.keys(st).length) fp.settings = st;
  const subst = (s: string) => s.replace(/\$\{REFERENCE\}/g, refdes).replace(/\$\{VALUE\}/g, value);
  for (const e of l.items) {
    if (!isList(e)) continue;
    const h = head(e)!;
    if (h === "pad") {
      const r = parsePad(ctx, e, t, refdes);
      if (r) {
        fp.pads.push(r.pad);
        if (r.testPoint) fp.testPoint = true;
      }
    } else if (/^fp_(line|arc|circle|rect|poly|curve)$/.test(h)) {
      for (const shape of parseShape(ctx, e, t)) fp.graphics.push({ layer: shapeLayer(e), shape });
    } else if (h === "property" || h === "fp_text") {
      const text = atom(e, 2);
      const name = atom(e, 1);
      // Only fields drawn on a layer and not hidden; legacy properties without (at) are data only.
      if (!text || !child(e, "at") || !child(e, "layer")) continue;
      if (h === "property" && name !== "Reference" && name !== "Value" && !child(e, "effects")) continue;
      const shape = parseText(e, subst(text), t);
      // Keep "${REFERENCE}" as written, so the footprint still matches its library copy when written back.
      if (shape?.type === "text" && shape.text !== text) shape.template = text;
      if (shape) fp.graphics.push({ layer: shapeLayer(e), shape });
    } else if (h === "model") {
      const m = parseModel(e);
      if (m) fp.models.push(m);
    } else if (h === "zone") {
      // Footprint zones are written in board coordinates (format(ZONE) formatPolyPts without a parent footprint).
      (fp.zones ??= []).push(...parseZone(ctx, e));
    } else if (h === "fp_text_box" || h === "table" || h === "dimension" || h === "image") {
      warnOnce(ctx, `fp:${h}`, `Footprint ${h} items skipped`);
    }
  }
  return fp;
}

/** A zone's layers, wildcards expanded (parseBoardItemLayersAsMask: "*.Cu", "F&B.Cu"). */
function zoneLayers(ctx: Ctx, l: SList): string[] {
  const one = atom(child(l, "layer"));
  const names = one ? [one] : (child(l, "layers")?.items.slice(1) ?? []).flatMap((e) => (e.type === "atom" ? [e.value] : []));
  const out: string[] = [];
  for (const name of names) {
    const add = name === "*.Cu" ? ctx.copper : name === "F&B.Cu" ? ["F.Cu", "B.Cu"] : name === "*.Mask" ? ["F.Mask", "B.Mask"] : [name];
    for (const a of add) if (!out.includes(a)) out.push(a);
  }
  return out;
}

let zoneSeq = 0;
/**
 * parseZONE: the outline and settings (D0271) and the filled polygons per layer (T_filled_polygon), one
 * board-model entry per layer sharing the settings; a rule area (keep-out) has no fill but is kept.
 */
function parseZone(ctx: Ctx, l: SList): Zone[] {
  const rule = !!child(l, "keepout") || !!child(l, "placement");
  const layers = zoneLayers(ctx, l);
  // format(ZONE): rule areas and non-copper zones carry net 0.
  const net = rule ? null : netOf(ctx, l) ?? (atom(child(l, "net_name")) || null);
  const s: ZoneSettings = { id: atom(child(l, "uuid")) ?? atom(child(l, "tstamp")) ?? `zone-${zoneSeq++}`, layers };
  const name = atom(child(l, "name"));
  if (name) s.name = name;
  if (flag(l, "locked")) s.locked = true;
  const polys = children(l, "polygon").map((p) => outlinePoints(child(p, "pts"), identity));
  if (polys[0]) s.outline = polys[0];
  if (polys.length > 1) s.holes = polys.slice(1);
  if (children(l, "polygon").some((p) => child(child(p, "pts") ?? p, "arc"))) warnOnce(ctx, "zonearc", "Zone outlines with arcs: the arcs are kept as their start, middle and end points");
  const pr = child(l, "priority");
  if (pr) s.priority = n(pr);
  const hatch = child(l, "hatch");
  if (hatch) s.outlineHatch = { style: (["none", "edge", "full"].includes(atom(hatch) ?? "") ? atom(hatch) : "none") as "edge", pitch: n(hatch, 2) };
  const cp = child(l, "connect_pads");
  if (cp) {
    const how = cp.items[1]?.type === "atom" ? (cp.items[1] as { value: string }).value : undefined;
    if (how === "yes") s.connect = "full";
    else if (how === "no") s.connect = "none";
    else if (how === "thru_hole_only") s.connect = "tht-thermal";
    const c = child(cp, "clearance");
    if (c) s.clearance = n(c);
  }
  const mt = child(l, "min_thickness");
  if (mt) s.minWidth = n(mt);
  // parseZONE T_filled_areas_thickness: present and "no" in KiCad 6+ files; absent or yes: a KiCad 5 stroked fill.
  const fat = child(l, "filled_areas_thickness");
  if (!rule && (!fat || atom(fat) !== "no")) s.strokedFill = true;
  const fill = child(l, "fill");
  if (fill) {
    if (fill.items.some((e) => e.type === "atom" && e.value === "yes")) s.filled = true;
    if (atom(child(fill, "mode")) === "hatch") s.fillMode = "hatch";
    const tg = child(fill, "thermal_gap"), tw = child(fill, "thermal_bridge_width");
    if (tg) s.thermalGap = n(tg);
    if (tw) s.spokeWidth = n(tw);
    const sm = atom(child(fill, "smoothing"));
    if (!rule && (sm === "chamfer" || sm === "fillet")) s.smoothing = sm;
    const rad = child(fill, "radius");
    if (!rule && rad && n(rad)) s.cornerRadius = n(rad);
    const irm = child(fill, "island_removal_mode");
    if (irm) {
      const m = (["always", "never", "area"] as const)[n(irm)];
      if (m && m !== "always") s.islands = m;
    }
    // (island_area_min v): v in mm² (parseBoardUnits × IU_PER_MM).
    const iam = child(fill, "island_area_min");
    if (iam) s.islandMinArea = n(iam);
    if (s.fillMode === "hatch") {
      const hb = atom(child(fill, "hatch_border_algorithm"));
      s.hatch = {
        thickness: n(child(fill, "hatch_thickness")), gap: n(child(fill, "hatch_gap")), orientation: n(child(fill, "hatch_orientation")),
        ...(child(fill, "hatch_smoothing_level") ? { smoothingLevel: n(child(fill, "hatch_smoothing_level")) } : {}),
        ...(child(fill, "hatch_smoothing_value") ? { smoothingValue: n(child(fill, "hatch_smoothing_value")) } : {}),
        ...(hb === "hatch_thickness" || hb === "min_thickness" ? { border: hb } : {}),
        ...(child(fill, "hatch_min_hole_area") ? { minHoleArea: n(child(fill, "hatch_min_hole_area")) } : {}),
      };
    }
  }
  const ko = child(l, "keepout");
  if (ko || rule) {
    const no = (k: string) => (ko ? atom(child(ko, k)) === "not_allowed" : false);
    s.keepout = { tracks: no("tracks"), vias: no("vias"), pads: no("pads"), pour: no("copperpour"), footprints: no("footprints") };
  }
  const pl = child(l, "placement");
  if (pl) {
    s.placement = { enabled: flag(pl, "enabled") ?? false };
    const sheet = atom(child(pl, "sheetname")), cls = atom(child(pl, "component_class"));
    if (sheet !== undefined) s.placement.sheet = sheet;
    if (cls !== undefined) s.placement.componentClass = cls;
  }
  const attr = child(l, "attr");
  const tdType = attr ? child(attr, "teardrop") : undefined;
  if (tdType) s.teardrop = atom(child(tdType, "type")) === "padvia" ? "padvia" : "track_end";
  const byLayer = new Map<string, { polys: Point[][]; islands: number[] }>(layers.map((ly) => [ly, { polys: [], islands: [] }]));
  for (const fp of children(l, "filled_polygon")) {
    const layer = atom(child(fp, "layer")) ?? layers[0] ?? "";
    const pts = outlinePoints(child(fp, "pts"), identity);
    if (!byLayer.has(layer)) byLayer.set(layer, { polys: [], islands: [] });
    const b = byLayer.get(layer)!;
    if (child(fp, "island") || fp.items.some((e) => e.type === "atom" && e.value === "island")) b.islands.push(b.polys.length);
    b.polys.push(pts);
  }
  if (children(l, "fill_segments").length) warnOnce(ctx, "fillsegs", "Legacy segment zone fills left out");
  return [...byLayer].map(([layer, b]) => ({ layer, net, polygons: b.polys, settings: s, ...(b.islands.length ? { islands: b.islands } : {}) }));
}

/** parseLayers + parseBoardStackup: canonical names, user names, physical order and thickness. */
function parseLayersAndStackup(root: SList): { layers: Layer[]; copper: string[] } {
  const decl = child(root, "layers");
  const entries: { id: string; name: string; type: string }[] = [];
  if (decl) {
    for (const e of decl.items) {
      if (!isList(e)) continue;
      const id = atom(e, 1) ?? "";
      entries.push({ id, type: atom(e, 2) ?? "", name: e.items[3]?.type === "atom" && (e.items[3] as { quoted: boolean }).quoted ? atom(e, 3)! : id });
    }
  }
  // parseLayers: copper layers come first in the list, from top to bottom.
  const copper = entries.filter((e) => e.id.endsWith(".Cu")).map((e) => e.id);
  const stackup = child(child(root, "setup") ?? root, "stackup");
  const thickness = new Map<string, number>();
  const physical: string[] = [];
  if (stackup) {
    for (const s of children(stackup, "layer")) {
      const id = atom(s, 1) ?? "";
      physical.push(id);
      const th = child(s, "thickness");
      if (th) thickness.set(id, n(th));
    }
  } else {
    physical.push("F.SilkS", "F.Paste", "F.Mask", ...copper.flatMap((c, i) => (i ? [`dielectric ${i}`, c] : [c])), "B.Mask", "B.Paste", "B.SilkS");
  }
  const rest = entries.map((e) => e.id).filter((id) => !physical.includes(id));
  const order = [...rest.filter((id) => layerSide(id) === "top"), ...physical, ...rest.filter((id) => layerSide(id) === "bottom"), ...rest.filter((id) => !layerSide(id))];
  const layers: Layer[] = entries.map((e) => {
    const kind = layerKind(e.id);
    const layer: Layer = { id: e.id, name: e.name, kind, order: order.indexOf(e.id) };
    const side = layerSide(e.id);
    if (side && !(kind === "copper" && e.id !== "F.Cu" && e.id !== "B.Cu")) layer.side = side;
    const th = thickness.get(e.id);
    if (kind === "copper" && th !== undefined) layer.thickness = th;
    return layer;
  });
  layers.sort((a, b) => a.order - b.order);
  return { layers, copper };
}

const TOP_IGNORED = new Set(["version", "generator", "generator_version", "general", "paper", "page", "title_block", "layers", "setup", "property", "net", "net_class", "group", "embedded_fonts", "embedded_files", "generated", "generator_item"]);

/**
 * Some KiCad 8 boards contain `(teardrops … (curved_edges no)filter_ratio 0.9)`: an item
 * written without its "(". KiCad reads it because parseTEARDROP_PARAMETERS skips an optional
 * T_LEFT before each keyword; a grammar-free S-expression parser can't, so add the "(" back.
 */
function repairTeardrops(text: string): { text: string; repaired: number } {
  let repaired = 0;
  text = text.replace(/\)(filter_ratio|curve_points) /g, (_m, k: string) => (repaired++, `)(${k} `));
  return { text, repaired };
}

/** Zones, for their fills (`filled_polygon`): most of a big board's file (vme-wren: 29 of 41 MB imported). */
const FILLS = new Set(["zone"]);

/** Does this `.kicad_pcb` text have zone fills? (Cheap: a text search.) */
export const kicadPcbHasFills = (text: string): boolean => text.includes("(filled_polygon");

/**
 * Parse a `.kicad_pcb` file (parseBOARD_unchecked). `fills: false` leaves the zone fills out (`zones` is
 * empty) without building them while parsing, so a big board imports in a fraction of the memory; its
 * fills come from `importKicadPcbFills` (batch-6 B).
 */
export function importKicadPcb(text: string, fileName: string, opts: { fills?: boolean } = {}): Board {
  const fixed = repairTeardrops(text);
  text = fixed.text;
  const repaired = fixed.repaired;
  const root = parseSExpr(text, opts.fills === false ? { skip: FILLS } : {});
  if (head(root) !== "kicad_pcb") throw new Error(`${fileName}: not a KiCad board (expected (kicad_pcb …), found (${head(root)} …))`);
  const { layers, copper } = parseLayersAndStackup(root);
  const ctx: Ctx = { warnings: [], warned: new Set(), nets: new Map(), copper };
  if (repaired) ctx.warnings.push(`Repaired ${repaired} teardrop setting(s) written without "(" (KiCad 8 writer quirk)`);
  const version = Number(atom(child(root, "version")) ?? 0);
  ctx.version = version;
  if (version && version < 20211014) ctx.warnings.push(`Board file version ${version} predates KiCad 6; older details may be missed`);
  // parseNETINFO_ITEM: (net code "name").
  for (const e of children(root, "net")) ctx.nets.set(n(e, 1, -1), atom(e, 2) ?? "");

  const setup = child(root, "setup");
  // parseSetup T_tenting; BOARD_DESIGN_SETTINGS defaults both sides to tented.
  const tentDefault = child(setup ?? root, "tenting");
  const boardTent: Side[] = tentDefault
    ? tentDefault.items.slice(1).flatMap((e) => (e.type === "atom" ? (e.value === "front" ? ["top" as const] : e.value === "back" ? ["bottom" as const] : []) : []))
    : ["top", "bottom"];

  // parseSetup: board-wide mask and paste settings (BOARD_DESIGN_SETTINGS), D0272.
  const setupRec: BoardSetup = {};
  if (setup) {
    const num = (k: string) => { const c = child(setup, k); return c ? n(c) : undefined; };
    const ptm = num("pad_to_mask_clearance"), smw = num("solder_mask_min_width"), ptp = num("pad_to_paste_clearance"), ppr = num("pad_to_paste_clearance_ratio");
    if (ptm !== undefined) setupRec.padToMask = ptm;
    if (smw !== undefined) setupRec.maskMinWidth = smw;
    if (ptp !== undefined) setupRec.padToPaste = ptp;
    if (ppr !== undefined) setupRec.pasteRatio = ppr;
    const amb = flag(setup, "allow_soldermask_bridges_in_footprints");
    if (amb !== undefined) setupRec.allowMaskBridges = amb;
  }
  const board: Board = {
    boardSchemaVersion: BOARD_SCHEMA_VERSION,
    source: { format: "kicad_pcb", files: [fileName] },
    outline: [],
    thickness: n(child(child(root, "general") ?? root, "thickness"), 1, 1.6),
    layers,
    footprints: [],
    tracks: [],
    vias: [],
    zones: [],
    graphics: [],
    warnings: ctx.warnings,
  };
  if (Object.keys(setupRec).length) board.setup = setupRec;
  const generator = atom(child(root, "generator"));
  if (generator) board.source.generator = [generator, atom(child(root, "generator_version"))].filter(Boolean).join(" ");

  const addGraphic = (g: LayerShape) => (g.layer === "Edge.Cuts" ? board.outline.push(g.shape) : board.graphics.push(g));
  root.items.forEach((e: SExpr, i) => {
    if (!isList(e)) return;
    const h = head(e)!;
    if (h === "footprint" || h === "module") {
      const fp = parseFootprint(ctx, e, i);
      // Edge cuts drawn inside footprints are part of the board outline too.
      fp.graphics = fp.graphics.filter((g) => (g.layer === "Edge.Cuts" ? (board.outline.push(g.shape), false) : true));
      board.footprints.push(fp);
    } else if (h === "segment" || h === "arc") {
      // parsePCB_TRACK / parseARC.
      const track: Track = { layer: atom(child(e, "layer")) ?? "", net: netOf(ctx, e), width: n(child(e, "width")), a: xy(child(e, "start")), b: xy(child(e, "end")) };
      if (h === "arc") track.mid = xy(child(e, "mid"));
      board.tracks!.push(track);
    } else if (h === "via") {
      // parsePCB_VIA; (tenting …) on the via overrides the board default (parseTenting).
      const lay = child(e, "layers");
      const tent = child(e, "tenting");
      const via: Via = {
        at: xy(child(e, "at")),
        net: netOf(ctx, e),
        diameter: n(child(e, "size")),
        drill: n(child(e, "drill")),
        from: atom(lay, 1) ?? copper[0] ?? "F.Cu",
        to: atom(lay, 2) ?? copper[copper.length - 1] ?? "B.Cu",
        tented: tent ? tent.items.slice(1).flatMap((x) => (x.type === "atom" ? (x.value === "front" ? ["top" as const] : x.value === "back" ? ["bottom" as const] : []) : [])) : [...boardTent],
      };
      // parsePCB_VIA / parseViastack: type, locks, unused-layer removal, per-layer sizes (D0272).
      const vd: ViaExtras = {};
      if (e.items.some((x) => x.type === "atom" && x.value === "blind")) vd.type = "blind";
      if (e.items.some((x) => x.type === "atom" && x.value === "micro")) vd.type = "micro";
      if (flag(e, "locked")) vd.locked = true;
      if (flag(e, "free")) vd.free = true;
      if (flag(e, "remove_unused_layers")) {
        const flashed = (child(e, "zone_layer_connections")?.items.slice(1) ?? []).flatMap((x) => (x.type === "atom" ? [x.value] : []));
        vd.removeUnused = { keepEnds: flag(e, "keep_end_layers") ?? false, ...(flashed.length ? { flashed } : {}) };
      }
      const vs = child(e, "padstack");
      const vmode = vs ? atom(child(vs, "mode")) : undefined;
      if (vs && (vmode === "front_inner_back" || vmode === "custom")) vd.stack = { mode: vmode, layers: children(vs, "layer").map((ll) => ({ layer: atom(ll, 1) ?? "", size: n(child(ll, "size")) })) };
      if (Object.keys(vd).length) via.details = vd;
      board.vias!.push(via);
    } else if (h === "zone") {
      if (opts.fills !== false) board.zones!.push(...parseZone(ctx, e));
    } else if (/^gr_(line|arc|circle|rect|poly|curve)$/.test(h)) {
      // KiCad 9 copper drawings may carry a net (format(PCB_SHAPE) "(net n)" when GetNetCode() > 0).
      const net = netOf(ctx, e);
      for (const shape of parseShape(ctx, e, identity)) addGraphic({ layer: shapeLayer(e), shape, ...(net ? { net } : {}) });
    } else if (h === "gr_text") {
      const shape = parseText(e, atom(e, 1) ?? "", identity);
      if (shape) addGraphic({ layer: shapeLayer(e), shape });
    } else if (!TOP_IGNORED.has(h)) {
      warnOnce(ctx, `top:${h}`, `Board items (${h} …) not imported`);
    }
  });
  return board;
}

/** Everything at a board's top level but nets and zones: skipped by `importKicadPcbFills`. */
const NOT_FILLS = new Set(["footprint", "module", "segment", "arc", "via", "gr_line", "gr_arc", "gr_circle", "gr_rect", "gr_poly", "gr_curve", "gr_text", "gr_text_box", "dimension", "group", "image", "table", "generated", "setup", "title_block", "embedded_files", "embedded_fonts"]);

/** A `.kicad_pcb` file's zone fills, as `importKicadPcb(text).zones` has them, without building the rest of the board. */
export function importKicadPcbFills(text: string): Zone[] {
  const root = parseSExpr(repairTeardrops(text).text, { skip: NOT_FILLS });
  const ctx: Ctx = { warnings: [], warned: new Set(), nets: new Map(), copper: [] };
  for (const e of children(root, "net")) ctx.nets.set(n(e, 1, -1), atom(e, 2) ?? "");
  return children(root, "zone").flatMap((e) => parseZone(ctx, e));
}
