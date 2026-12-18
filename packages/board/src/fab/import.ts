/**
 * Fab package import (D0065): Gerber X2 + Excellon + IPC-D-356 +
 * pick-and-place → one Board (D0063). This is the route for boards from any
 * tool (Altium, Allegro, PADS, KiCad…), since they all write these files.
 *
 * How the files are joined:
 * - Pads are copper flashes (and copper regions carrying a pin attribute).
 *   X2 `.P` (refdes, pin, function) and `.N` (net) on the flash name them.
 *   The same pad flashed on several copper layers is merged.
 * - Drill hits at a pad's centre make it THT (plated) or NPTH; via drills and
 *   ViaPad flashes become vias.
 * - IPC-D-356 records fill what X2 didn't say (Gerbers without attributes):
 *   they are aligned to the Gerber frame by voting on the translation, then
 *   matched by position. With X2 present they are only cross-checked.
 * - Pick-and-place (or an X3 component layer) gives each footprint its
 *   position, rotation, side, value and footprint name.
 * - Copper draws become tracks, copper regions zones, other layers drawings,
 *   the Profile layer the outline. Whatever can't be matched goes to warnings.
 */
import { Board, BOARD_SCHEMA_VERSION, type Footprint, type Layer, type LayerShape, type Pad, type Point, type Shape, type Side, type Track, type Via, type Zone } from "../model.ts";
import { type DrillHit, isExcellon, parseExcellon } from "./excellon.ts";
import { type Aperture, apertureGeometry, type Attributes, type GerberImage, type GerberObject, parseGerber } from "./gerber.ts";
import { isIpcD356, parseIpcD356, type TestRecord } from "./ipc356.ts";
import { parsePlacements, type Placement } from "./pnp.ts";

export interface FabFile {
  name: string;
  data: Uint8Array | string;
}

/** What a file in the package is, from its content first and its name second. */
export type FabRole =
  | { kind: "gerber" }
  | { kind: "drill" }
  | { kind: "ipc356" }
  | { kind: "placement" }
  | { kind: "step" }
  | { kind: "job" }
  | { kind: "unknown" };

/** UTF-8 bytes → text (no TextDecoder in the portable packages, D0019); invalid bytes read as Latin-1. */
export function decodeText(data: Uint8Array | string): string {
  if (typeof data === "string") return data;
  const units: number[] = [];
  const parts: string[] = [];
  for (let i = 0; i < data.length; ) {
    const b = data[i]!;
    let cp = b;
    let n = 1;
    if (b >= 0xc0 && b < 0xe0 && (data[i + 1]! & 0xc0) === 0x80) {
      cp = ((b & 0x1f) << 6) | (data[i + 1]! & 0x3f);
      n = 2;
    } else if (b >= 0xe0 && b < 0xf0 && (data[i + 1]! & 0xc0) === 0x80 && (data[i + 2]! & 0xc0) === 0x80) {
      cp = ((b & 0x0f) << 12) | ((data[i + 1]! & 0x3f) << 6) | (data[i + 2]! & 0x3f);
      n = 3;
    } else if (b >= 0xf0 && (data[i + 1]! & 0xc0) === 0x80 && (data[i + 2]! & 0xc0) === 0x80 && (data[i + 3]! & 0xc0) === 0x80) {
      cp = ((b & 0x07) << 18) | ((data[i + 1]! & 0x3f) << 12) | ((data[i + 2]! & 0x3f) << 6) | (data[i + 3]! & 0x3f);
      n = 4;
    }
    i += n;
    if (cp > 0xffff) {
      cp -= 0x10000;
      units.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else units.push(cp);
    if (units.length > 8000) parts.push(String.fromCharCode(...units.splice(0)));
  }
  parts.push(String.fromCharCode(...units));
  return parts.join("");
}

const ext = (name: string) => /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";

export function detectRole(name: string, text: string): FabRole {
  const head = text.slice(0, 4000);
  if (/^ISO-10303-21/.test(head.trimStart())) return { kind: "step" };
  if (ext(name) === "gbrjob" || /^\s*\{\s*"Header"/.test(head)) return { kind: "job" };
  if (isExcellon(head)) return { kind: "drill" };
  if (/%FS[LTD]?[AI]X\d\dY\d\d/.test(head) || /%TF\.FileFunction/.test(head) || (/^G04 /m.test(head) && /%AD/.test(text.slice(0, 40000)))) return { kind: "gerber" };
  if (isIpcD356(text)) return { kind: "ipc356" };
  if (parsePlacements(head.split(/\r?\n/).slice(0, 40).join("\n"), name)) return { kind: "placement" };
  const e = ext(name);
  if (["drl", "xln", "exc", "drd", "nc", "tap"].includes(e)) return { kind: "drill" };
  if (["ipc", "d356", "356"].includes(e)) return { kind: "ipc356" };
  if (["step", "stp"].includes(e)) return { kind: "step" };
  if (/^(gtl|gbl|g\d+|gp\d+|gts|gbs|gto|gbo|gtp|gbp|gko|gm\d*|gml|gbr|ger|pho|art)$/.test(e)) return { kind: "gerber" };
  return { kind: "unknown" };
}

// ---------- layers ----------

interface LayerFile {
  file: string;
  image: GerberImage;
  /** X2 file function, or one derived from the name. */
  fn: string[];
  layer: Layer;
  copperIndex?: number;
}

/** File function from the name when the file has no X2 (Protel/Altium extensions, KiCad names). */
function functionFromName(name: string): string[] | undefined {
  const n = name.toLowerCase();
  const e = ext(n);
  const byExt: Record<string, string[]> = {
    gtl: ["Copper", "L1", "Top"],
    gbl: ["Copper", "Ln", "Bot"],
    gts: ["Soldermask", "Top"],
    gbs: ["Soldermask", "Bot"],
    gto: ["Legend", "Top"],
    gbo: ["Legend", "Bot"],
    gtp: ["Paste", "Top"],
    gbp: ["Paste", "Bot"],
    gko: ["Profile", "NP"],
    gm1: ["Profile", "NP"],
    gml: ["Profile", "NP"],
  };
  if (byExt[e]) return byExt[e];
  const inner = /^g(?:p)?(\d+)$/.exec(e) ?? /in(\d+)[._]cu/.exec(n);
  if (inner) return ["Copper", `L${Number(inner[1]) + 1}`, "Inr"];
  if (/f[._]cu/.test(n)) return ["Copper", "L1", "Top"];
  if (/b[._]cu/.test(n)) return ["Copper", "Ln", "Bot"];
  if (/f[._]mask/.test(n)) return ["Soldermask", "Top"];
  if (/b[._]mask/.test(n)) return ["Soldermask", "Bot"];
  if (/f[._]silk/.test(n)) return ["Legend", "Top"];
  if (/b[._]silk/.test(n)) return ["Legend", "Bot"];
  if (/f[._]paste/.test(n)) return ["Paste", "Top"];
  if (/b[._]paste/.test(n)) return ["Paste", "Bot"];
  if (/edge|outline|profile/.test(n)) return ["Profile", "NP"];
  return undefined;
}

function makeLayer(fn: string[], file: string, copperCount: number): { layer: Layer; copperIndex?: number } {
  const [kind = "Other", a = "", b = ""] = fn;
  const sideOf = (s: string): Side | undefined => (/^top$/i.test(s) ? "top" : /^bot/i.test(s) ? "bottom" : undefined);
  const outerOrder = (side: Side | undefined, depth: number) => (side === "bottom" ? 2 * copperCount + 1 + depth : 2 - depth);
  switch (kind) {
    case "Copper": {
      let index = Number(a.slice(1));
      if (!Number.isFinite(index) || a === "Ln") index = copperCount;
      const side = index === 1 ? "top" : index === copperCount || sideOf(b) === "bottom" ? "bottom" : undefined;
      const id = side === "top" ? "F.Cu" : side === "bottom" ? "B.Cu" : `In${index - 1}.Cu`;
      return { layer: { id, name: file, kind: "copper", side, order: 2 * index + 1 }, copperIndex: index };
    }
    case "Soldermask": {
      const side = sideOf(a);
      return { layer: { id: side === "bottom" ? "B.Mask" : "F.Mask", name: file, kind: "soldermask", side, order: outerOrder(side, 0) } };
    }
    case "Paste": {
      const side = sideOf(a);
      return { layer: { id: side === "bottom" ? "B.Paste" : "F.Paste", name: file, kind: "paste", side, order: outerOrder(side, 1) } };
    }
    case "Legend": {
      const side = sideOf(a);
      return { layer: { id: side === "bottom" ? "B.Silkscreen" : "F.Silkscreen", name: file, kind: "silkscreen", side, order: outerOrder(side, 2) } };
    }
    case "AssemblyDrawing": {
      const side = sideOf(a);
      return { layer: { id: side === "bottom" ? "B.Fab" : "F.Fab", name: file, kind: "fab", side, order: 1000 } };
    }
    case "Profile":
      return { layer: { id: "Edge.Cuts", name: file, kind: "edge", order: 1000 } };
    case "Component": {
      const side = sideOf(b);
      return { layer: { id: side === "bottom" ? "B.Component" : "F.Component", name: file, kind: "fab", side, order: 1000 } };
    }
    default: {
      const courtyard = /courtyard/i.test(file) || /courtyard/i.test(a);
      const side = sideOf(a) ?? (/(^|[-_])b[._]/i.test(file) ? "bottom" : /(^|[-_])f[._]/i.test(file) ? "top" : undefined);
      if (courtyard) return { layer: { id: side === "bottom" ? "B.Courtyard" : "F.Courtyard", name: file, kind: "courtyard", side, order: 1000 } };
      return { layer: { id: fn.join(","), name: file, kind: kind === "Glue" ? "other" : "drawing", side, order: 1000 } };
    }
  }
}

// ---------- geometry helpers ----------

const key2 = (p: Point, grid: number) => `${Math.round(p.x / grid)},${Math.round(p.y / grid)}`;

/** Spatial hash for "which item is at this point" with a tolerance. */
class PointIndex<T> {
  private cells = new Map<string, { at: Point; item: T }[]>();
  private readonly cell: number;
  constructor(cell = 0.5) {
    this.cell = cell;
  }
  add(at: Point, item: T) {
    const k = key2(at, this.cell);
    const list = this.cells.get(k);
    if (list) list.push({ at, item });
    else this.cells.set(k, [{ at, item }]);
  }
  near(at: Point, tol: number): { at: Point; item: T; d: number }[] {
    const out: { at: Point; item: T; d: number }[] = [];
    const cx = Math.round(at.x / this.cell);
    const cy = Math.round(at.y / this.cell);
    const r = Math.ceil(tol / this.cell);
    for (let dx = -r; dx <= r; dx++)
      for (let dy = -r; dy <= r; dy++)
        for (const e of this.cells.get(`${cx + dx},${cy + dy}`) ?? []) {
          const d = Math.hypot(e.at.x - at.x, e.at.y - at.y);
          if (d <= tol) out.push({ ...e, d });
        }
    return out.sort((p, q) => p.d - q.d);
  }
}

const apFunction = (ap: Aperture) => ap.attrs[".AperFunction"] ?? [];
const isViaAperture = (ap: Aperture) => apFunction(ap)[0] === "ViaPad";
const isPadAperture = (ap: Aperture) => {
  const f = apFunction(ap)[0];
  return f === undefined || /Pad$/.test(f) || f === "ComponentPad" || f === "SMDPad" || f === "BGAPad" || f === "ConnectorPad" || f === "TestPad" || f === "HeatsinkPad" || f === "WasherPad" || f === "FiducialPad" || f === "CastellatedPad";
};
const netOf = (attrs: Attributes): string | null | undefined => {
  const n = attrs[".N"];
  if (!n) return undefined;
  const name = n.join(",");
  return name === "" || name === "N/C" ? null : name;
};

function bboxCenter(points: Point[]): Point {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
}

/** Flash outline in board coordinates (aperture outlines are in the Gerber frame, y up). */
const flashOutline = (at: Point, ap: Aperture, rotation: number): Point[][] =>
  ap.outlines.map((o) =>
    o.map((p) => {
      const r = (rotation * Math.PI) / 180;
      const q = rotation ? { x: p.x * Math.cos(r) - p.y * Math.sin(r), y: p.x * Math.sin(r) + p.y * Math.cos(r) } : p;
      return { x: at.x + q.x, y: at.y - q.y };
    }),
  );

function objectShapes(o: GerberObject): Shape[] {
  if (o.kind === "draw") {
    const g = apertureGeometry(o.aperture);
    const width = Math.min(g.w, g.h) || g.w;
    if (o.mid) {
      if (Math.hypot(o.a.x - o.b.x, o.a.y - o.b.y) < 1e-9) {
        const c = { x: (o.a.x + o.mid.x) / 2, y: (o.a.y + o.mid.y) / 2 };
        return [{ type: "circle", center: c, radius: Math.hypot(o.a.x - c.x, o.a.y - c.y), width, filled: false }];
      }
      return [{ type: "arc", start: o.a, mid: o.mid, end: o.b, width }];
    }
    return [{ type: "segment", a: o.a, b: o.b, width }];
  }
  if (o.kind === "region") return o.contours.map((points) => ({ type: "polygon", points, width: 0, filled: true }));
  const ap = o.aperture;
  if (ap.template === "C") return [{ type: "circle", center: o.at, radius: (ap.params[0] ?? 0) / 2, width: 0, filled: true }];
  return flashOutline(o.at, ap, o.rotation).map((points) => ({ type: "polygon", points, width: 0, filled: true }));
}

/** Most common translation between two point sets, by voting on a 0.01 mm grid. */
function voteOffsets(pairs: Iterable<[Point, Point]>, keep = 10): { offset: Point; votes: number }[] {
  const votes = new Map<string, { n: number; sum: Point }>();
  for (const [from, to] of pairs) {
    const d = { x: to.x - from.x, y: to.y - from.y };
    const k = key2(d, 0.02);
    const v = votes.get(k) ?? { n: 0, sum: { x: 0, y: 0 } };
    v.n++;
    v.sum.x += d.x;
    v.sum.y += d.y;
    votes.set(k, v);
  }
  return [...votes.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, keep)
    .map((v) => ({ offset: { x: v.sum.x / v.n, y: v.sum.y / v.n }, votes: v.n }));
}

// ---------- the import ----------

interface PadDraft {
  refdes: string | undefined;
  pin: string | undefined;
  pinFunction?: string;
  net: string | null | undefined;
  at: Point;
  size: { w: number; h: number };
  rotation: number;
  shape: Pad["shape"];
  outline?: Point[];
  layers: string[];
  copperIndex: number[];
  drill?: { w: number; h: number; plated: boolean };
  connector: boolean;
  testPad: boolean;
}

const TOL = 0.005;

export function importFabPackage(files: FabFile[]): Board {
  const warnings: string[] = [];
  const gerbers: { file: string; image: GerberImage }[] = [];
  const drills: DrillHit[] = [];
  const tests: TestRecord[] = [];
  const placements: Placement[] = [];
  let generator: string | undefined;
  let step: string | undefined;
  let thickness: number | undefined;

  for (const f of files) {
    const text = decodeText(f.data);
    const role = detectRole(f.name, text);
    switch (role.kind) {
      case "gerber": {
        const image = parseGerber(text, f.name);
        warnings.push(...image.warnings);
        gerbers.push({ file: f.name, image });
        const gen = image.fileAttrs["GenerationSoftware"];
        if (gen && !generator) generator = gen.join(" ");
        break;
      }
      case "drill": {
        const d = parseExcellon(text, f.name);
        warnings.push(...d.warnings);
        drills.push(...d.hits);
        if (d.generator && !generator) generator = d.generator;
        break;
      }
      case "ipc356": {
        const t = parseIpcD356(text, f.name);
        warnings.push(...t.warnings);
        tests.push(...t.records);
        break;
      }
      case "placement": {
        const p = parsePlacements(text, f.name)!;
        warnings.push(...p.warnings);
        placements.push(...p.placements);
        break;
      }
      case "step":
        step = f.name;
        break;
      case "job": {
        // Gerber job file (Ucamco "Gerber Job Format"): board thickness only.
        try {
          const job = JSON.parse(text) as { GeneralSpecs?: { BoardThickness?: number } };
          if (typeof job.GeneralSpecs?.BoardThickness === "number") thickness = job.GeneralSpecs.BoardThickness;
        } catch {
          warnings.push(`${f.name}: job file is not valid JSON`);
        }
        break;
      }
      default:
        warnings.push(`${f.name}: not recognised as Gerber, drill, IPC-D-356, pick-and-place or STEP; ignored`);
    }
  }

  // Layers. Copper count from the highest copper index or the number of copper files.
  const fns = gerbers.map((g) => g.image.fileAttrs["FileFunction"] ?? functionFromName(g.file));
  let copperCount = 0;
  fns.forEach((fn) => {
    if (fn?.[0] === "Copper") {
      const i = Number(fn[1]?.slice(1));
      copperCount = Math.max(copperCount + (Number.isFinite(i) ? 0 : 0), Number.isFinite(i) ? i : 0);
    }
  });
  copperCount = Math.max(copperCount, fns.filter((f) => f?.[0] === "Copper").length);
  const layerFiles: LayerFile[] = [];
  const layerIds = new Set<string>();
  gerbers.forEach((g, k) => {
    const fn = fns[k];
    if (!fn) {
      warnings.push(`${g.file}: Gerber without X2 file function and an unknown name; read as a drawing layer`);
    }
    const { layer, copperIndex } = makeLayer(fn ?? ["Other", g.file], g.file, copperCount);
    if (layerIds.has(layer.id)) layer.id = `${layer.id}:${g.file}`;
    layerIds.add(layer.id);
    layerFiles.push({ file: g.file, image: g.image, fn: fn ?? [], layer, copperIndex });
  });
  const copper = layerFiles.filter((l) => l.layer.kind === "copper").sort((a, b) => a.copperIndex! - b.copperIndex!);
  if (copper.length === 0) warnings.push("No copper layers in the package: no pads, tracks or nets");

  // Drill hits by position.
  const holes = new PointIndex<DrillHit>();
  for (const h of drills) holes.add(h.end ? { x: (h.at.x + h.end.x) / 2, y: (h.at.y + h.end.y) / 2 } : h.at, h);
  const usedHoles = new Set<DrillHit>();
  const holeAt = (at: Point, tol = 0.02) => holes.near(at, tol)[0]?.item;
  const viaDrill = (h: DrillHit) => h.function?.[2] === "ViaDrill" || h.function?.includes("ViaDrill");

  // Pads and vias from copper flashes.
  const pads: PadDraft[] = [];
  let padIndexByPos = new PointIndex<PadDraft>(0.5);
  const vias = new Map<string, { via: Via; layers: number[] }>();
  const tracks: Track[] = [];
  const zones = new Map<string, Zone>();
  const boardGraphics: LayerShape[] = [];
  const fpGraphics = new Map<string, LayerShape[]>();
  const hasX2Pins = copper.some((l) => l.image.objects.some((o) => o.attrs[".P"]));

  const addPad = (l: LayerFile, at: Point, ap: Aperture | undefined, attrs: Attributes, outline?: Point[], flashRot = 0) => {
    const p = attrs[".P"];
    const refdes = p?.[0];
    const pin = p?.[1];
    const g = ap ? apertureGeometry(ap) : undefined;
    // The same pad on another copper layer. Inner layers often carry only .C (component) and .N, not .P.
    const comp = attrs[".C"]?.[0];
    // Without a pin name, only a hole (within the copper: drills can be offset) joins flashes on
    // different layers; SMD pads on opposite faces can share a position (card-edge connectors).
    const sameRef = (p || holes.near(at, g ? Math.max(g.w, g.h) / 2 : TOL).length > 0) && padIndexByPos
      .near(at, TOL)
      .find((e) => (p ? e.item.refdes === refdes && e.item.pin === pin : !comp || e.item.refdes === comp) && !e.item.copperIndex.includes(l.copperIndex!));
    if (sameRef) {
      const d = sameRef.item;
      d.layers.push(l.layer.id);
      d.copperIndex.push(l.copperIndex!);
      if (d.net === undefined) d.net = netOf(attrs);
      return;
    }
    const fn = ap ? apFunction(ap)[0] : undefined;
    const draft: PadDraft = {
      refdes,
      pin,
      pinFunction: p?.[2] || undefined,
      net: netOf(attrs),
      at,
      size: g ? { w: g.w, h: g.h } : { w: 0, h: 0 },
      rotation: (g?.rotation ?? 0) + flashRot,
      shape: outline ? "custom" : g?.shape ?? "custom",
      outline,
      layers: [l.layer.id],
      copperIndex: [l.copperIndex!],
      connector: fn === "ConnectorPad",
      testPad: fn === "TestPad",
    };
    if (outline) {
      const xs = outline.map((q) => q.x);
      const ys = outline.map((q) => q.y);
      draft.size = { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }
    pads.push(draft);
    padIndexByPos.add(at, draft);
  };

  const deferred: { l: LayerFile; o: Extract<GerberObject, { kind: "flash" }> }[] = [];
  for (const l of copper) {
    for (const o of l.image.objects) {
      if (!o.dark) continue;
      if (o.kind === "flash") {
        const ap = o.aperture;
        const hole = holeAt(o.at);
        if (isViaAperture(ap) || (!o.attrs[".P"] && !hasX2Pins && hole && viaDrill(hole))) {
          const k = key2(o.at, 0.001);
          const v = vias.get(k);
          if (v) v.layers.push(l.copperIndex!);
          else {
            if (hole) usedHoles.add(hole);
            const net = netOf(o.attrs) ?? null;
            vias.set(k, { via: { at: o.at, net, diameter: apertureGeometry(ap).w, drill: hole?.diameter ?? 0, from: "", to: "", tented: [] }, layers: [l.copperIndex!] });
          }
        } else if (isPadAperture(ap)) {
          if (hasX2Pins && !o.attrs[".P"]) deferred.push({ l, o });
          else addPad(l, o.at, ap, o.attrs, undefined, o.rotation);
        }
        else boardGraphics.push(...objectShapes(o).map((shape) => ({ layer: l.layer.id, shape })));
      } else if (o.kind === "region") {
        if (o.attrs[".P"]) {
          // Custom-shaped pad drawn as a region: KiCad and others flash these as regions with pin attributes.
          const outline = o.contours[0]!;
          addPad(l, bboxCenter(outline), undefined, o.attrs, outline);
          continue;
        }
        const net = netOf(o.attrs) ?? null;
        const zk = `${l.layer.id}\u0000${net}`;
        const z = zones.get(zk) ?? { layer: l.layer.id, net, polygons: [] };
        z.polygons.push(...o.contours);
        zones.set(zk, z);
      } else {
        const fn = apFunction(o.aperture)[0];
        if (fn === "NonConductor" || fn === "Profile" || fn === "Material") {
          boardGraphics.push(...objectShapes(o).map((shape) => ({ layer: l.layer.id, shape })));
          continue;
        }
        const g = apertureGeometry(o.aperture);
        tracks.push({ layer: l.layer.id, net: netOf(o.attrs) ?? null, width: Math.min(g.w, g.h) || g.w, a: o.a, b: o.b, mid: o.mid });
      }
    }
  }

  // Pad flashes without a pin attribute, after every named pad is known (they join one at the same place).
  for (const { l, o } of deferred) addPad(l, o.at, o.aperture, o.attrs, undefined, o.rotation);

  // Layer ids of copper indices, for vias.
  const copperId = new Map(copper.map((l) => [l.copperIndex!, l.layer.id]));
  for (const { via, layers } of vias.values()) {
    via.from = copperId.get(Math.min(...layers)) ?? "F.Cu";
    via.to = copperId.get(Math.max(...layers)) ?? "B.Cu";
    if (layers.length === 1 && copper.length > 1) {
      // Seen on one layer only: assume a through via (KiCad and most tools flash vias on outer layers).
      via.from = copper[0]!.layer.id;
      via.to = copper.at(-1)!.layer.id;
    }
  }
  // Vias the Gerbers didn't flash (no ViaPad function): unused via drills.
  for (const h of drills) {
    if (!viaDrill(h) || usedHoles.has(h)) continue;
    if (padIndexByPos.near(h.at, 0.02).length) continue;
    const k = key2(h.at, 0.001);
    if (vias.has(k)) continue;
    usedHoles.add(h);
    vias.set(k, { via: { at: h.at, net: null, diameter: h.diameter, drill: h.diameter, from: copper[0]?.layer.id ?? "F.Cu", to: copper.at(-1)?.layer.id ?? "B.Cu", tented: [] }, layers: [] });
  }

  // Holes at pads → THT / NPTH. A hole inside the pad but off its centre is an offset drill:
  // the pad's position becomes the hole (where the pad's anchor is, and where a probe goes);
  // FITTED to KiCad, whose Gerbers flash the copper's centre (PAD::ShapePos) while the
  // board file and IPC-D-356 place the pad at the hole.
  const drillOf = (hole: DrillHit) => {
    const len = hole.end ? Math.hypot(hole.end.x - hole.at.x, hole.end.y - hole.at.y) : 0;
    const alongX = hole.end ? Math.abs(hole.end.x - hole.at.x) >= Math.abs(hole.end.y - hole.at.y) : true;
    const plated = hole.plated !== false;
    return len ? (alongX ? { w: hole.diameter + len, h: hole.diameter, plated } : { w: hole.diameter, h: hole.diameter + len, plated }) : { w: hole.diameter, h: hole.diameter, plated };
  };
  const holeCentre = (h: DrillHit) => (h.end ? { x: (h.at.x + h.end.x) / 2, y: (h.at.y + h.end.y) / 2 } : h.at);
  const unholed: PadDraft[] = [];
  for (const pad of pads) {
    const hole = holes.near(pad.at, 0.02).find((e) => !usedHoles.has(e.item) && (!viaDrill(e.item) || hasX2Pins))?.item;
    if (!hole) {
      if (pad.copperIndex.length > 1) unholed.push(pad);
      continue;
    }
    usedHoles.add(hole);
    pad.drill = drillOf(hole);
  }
  let moved = 0;
  for (const pad of unholed) {
    const reach = Math.max(pad.size.w, pad.size.h) / 2;
    const hole = holes.near(pad.at, reach).find((e) => !usedHoles.has(e.item) && !viaDrill(e.item))?.item;
    if (!hole) continue;
    usedHoles.add(hole);
    pad.drill = drillOf(hole);
    pad.at = holeCentre(hole);
    moved++;
  }
  if (moved) {
    padIndexByPos = new PointIndex<PadDraft>(0.5);
    for (const p of pads) padIndexByPos.add(p.at, p);
  }

  // IPC-D-356: align to the Gerber frame, then fill what X2 didn't say.
  if (tests.length) {
    const testPads = tests.filter((t) => t.refdes !== "VIA");
    let offset: { offset: Point; votes: number };
    const byKey = new Map(pads.filter((p) => p.refdes && p.pin).map((p) => [`${p.refdes}.${p.pin}`, p]));
    if (hasX2Pins) {
      offset = voteOffsets((function* () {
        for (const t of testPads) {
          const p = byKey.get(`${t.refdes}.${t.pin}`);
          if (p) yield [t.at, p.at] as [Point, Point];
        }
      })(), 1)[0] ?? { offset: { x: 0, y: 0 }, votes: 0 };
    } else {
      // No names to pair by: vote over pads of the same size (sampled, to stay fast on big boards),
      // then keep the candidate translation that lands the most records on a pad. Regular pitches
      // make wrong offsets (one pitch off) score nearly as well in the vote alone.
      const step = (n: number) => Math.max(1, Math.floor(testPads.length / n));
      const sample = testPads.filter((_, k) => k % step(60) === 0);
      const check = testPads.filter((_, k) => k % step(500) === 0);
      const candidates = voteOffsets((function* () {
        for (const t of sample)
          for (const p of pads) if (Math.abs(p.size.w - t.size.w) < 0.03 || Math.abs(p.size.h - t.size.w) < 0.03) yield [t.at, p.at] as [Point, Point];
      })(), 40);
      offset = { offset: { x: 0, y: 0 }, votes: 0 };
      for (const c of candidates) {
        const hits = check.filter((t) => padIndexByPos.near({ x: t.at.x + c.offset.x, y: t.at.y + c.offset.y }, 0.02).length > 0).length;
        if (hits > offset.votes) offset = { offset: c.offset, votes: hits };
      }
      // Refine: the vote averages within a grid cell; take the mean residual of the records that land.
      let sx = 0;
      let sy = 0;
      let n = 0;
      for (const t of check) {
        const at = { x: t.at.x + offset.offset.x, y: t.at.y + offset.offset.y };
        const hit = padIndexByPos.near(at, 0.05)[0];
        if (!hit) continue;
        sx += hit.at.x - at.x;
        sy += hit.at.y - at.y;
        n++;
      }
      if (n) offset.offset = { x: offset.offset.x + sx / n, y: offset.offset.y + sy / n };
    }
    if (offset.votes < Math.min(3, testPads.length)) {
      warnings.push(`IPC-D-356: could not align its coordinates to the Gerbers (best offset had ${offset.votes} matches); not used`);
    } else {
      const o = offset.offset;
      let unmatched = 0;
      const unmatchedSamples: string[] = [];
      let netDisagreements = 0;
      const disagreeSamples: string[] = [];
      for (const t of tests) {
        const at = { x: t.at.x + o.x, y: t.at.y + o.y };
        if (t.refdes === "VIA") continue;
        // The refdes field holds 6 characters and the pin 4: longer names are cut.
        // Access 01 is the top, the highest layer the bottom, 00 both (through).
        const onSide = (p: PadDraft) => t.access === 0 || p.drill !== undefined || p.copperIndex.includes(t.access === 1 ? 1 : copperCount);
        const sameRef = (r: string | undefined) => !r || !t.refdes || r === t.refdes || (t.refdes.length >= 6 && r.startsWith(t.refdes));
        // By name first (pads on both faces at the same place, e.g. edge connectors), then by position.
        const named = t.pin ? byKey.get(`${t.refdes}.${t.pin}`) : undefined;
        const hit = named && Math.hypot(named.at.x - at.x, named.at.y - at.y) < 0.05 ? named : padIndexByPos.near(at, 0.02).find((e) => sameRef(e.item.refdes) && onSide(e.item))?.item;
        if (!hit) {
          if (t.type === "367" && !t.pin) {
            // Non-plated tooling/mounting hole without copper: a mechanical pad of its footprint.
            const hole = holeAt(at);
            if (hole) usedHoles.add(hole);
            const d = t.hole?.diameter ?? hole?.diameter ?? t.size.w;
            const draft: PadDraft = { refdes: t.refdes || undefined, pin: "", net: null, at, size: { w: d, h: d }, rotation: 0, shape: "circle", layers: [], copperIndex: [], drill: { w: d, h: d, plated: false }, connector: false, testPad: false };
            pads.push(draft);
            padIndexByPos.add(at, draft);
            continue;
          }
          unmatched++;
          if (unmatchedSamples.length < 5) unmatchedSamples.push(`${t.refdes}-${t.pin}`);
          continue;
        }
        if (!hit.refdes) hit.refdes = t.refdes;
        if (hit.pin === undefined) hit.pin = t.pin;
        if (hit.net === undefined) hit.net = t.net;
        else if (hit.net !== null && t.net !== null && !hit.net.toUpperCase().endsWith(t.net.toUpperCase().replace(/#\d+$/, ""))) {
          netDisagreements++;
          if (disagreeSamples.length < 3) disagreeSamples.push(`${t.refdes}-${t.pin}: ${hit.net} vs ${t.net}`);
        }
      }
      if (unmatched) warnings.push(`IPC-D-356: ${unmatched} test point(s) match no copper pad (e.g. ${unmatchedSamples.join(", ")})`);
      if (netDisagreements) warnings.push(`IPC-D-356: ${netDisagreements} pad(s) where its net name disagrees with the Gerber X2 net (e.g. ${disagreeSamples.join("; ")})`);
      if (!hasX2Pins) warnings.push("IPC-D-356 net names are limited to 14 characters (longer ones are cut); prefer Gerbers with X2 net attributes");
    }
  }

  const unusedNpth = drills.filter((h) => !usedHoles.has(h) && h.plated === false).length;
  const unusedPth = drills.filter((h) => !usedHoles.has(h) && h.plated !== false).length;
  if (unusedPth) warnings.push(`${unusedPth} plated hole(s) match no pad or via`);
  if (unusedNpth) warnings.push(`${unusedNpth} non-plated hole(s) belong to no footprint (board-level mounting or tooling holes)`);

  // Via tenting: open on a side when that side's mask has an opening at the via.
  for (const mask of layerFiles.filter((l) => l.layer.kind === "soldermask" && l.layer.side)) {
    const openings = new PointIndex<true>(0.5);
    for (const o of mask.image.objects) if (o.kind === "flash" && o.dark) openings.add(o.at, true);
    for (const { via } of vias.values()) if (!openings.near(via.at, 0.01).length) via.tented.push(mask.layer.side!);
  }

  // Non-copper layers: footprint drawings (X2 .C) and board drawings; the outline.
  const outline: Shape[] = [];
  const components = new Map<string, { at: Point; attrs: Attributes; side: Side }>();
  for (const l of layerFiles) {
    if (l.layer.kind === "copper") continue;
    for (const o of l.image.objects) {
      if (!o.dark) continue;
      if (l.fn[0] === "Component") {
        // X3 component layer (§6.2): the flash with .C is the component's reference point.
        const ref = o.attrs[".C"]?.[0];
        if (o.kind === "flash" && ref && apFunction(o.aperture)[0] === "ComponentMain") components.set(ref, { at: o.at, attrs: o.attrs, side: l.layer.side ?? "top" });
        continue;
      }
      const shapes = objectShapes(o);
      if (l.layer.kind === "edge") {
        outline.push(...shapes);
        continue;
      }
      const ref = o.attrs[".C"]?.[0];
      const target = ref ? (fpGraphics.get(ref) ?? (fpGraphics.set(ref, []), fpGraphics.get(ref)!)) : boardGraphics;
      for (const shape of shapes) target.push({ layer: l.layer.id, shape });
    }
  }
  if (outline.length === 0) warnings.push("No board outline (Profile / edge layer) in the package");

  // Footprints.
  const byRef = new Map<string, PadDraft[]>();
  const orphanPads: PadDraft[] = [];
  for (const p of pads) {
    if (p.refdes) {
      const list = byRef.get(p.refdes) ?? [];
      list.push(p);
      byRef.set(p.refdes, list);
    } else orphanPads.push(p);
  }
  const placementByRef = new Map(placements.map((p) => [p.refdes, p]));
  const refs = new Set([...byRef.keys(), ...placementByRef.keys(), ...components.keys()]);
  const footprints: Footprint[] = [];
  const noPlacement: string[] = [];
  const toPad = (d: PadDraft): Pad => {
    const kind: Pad["kind"] = d.drill ? (d.drill.plated ? "tht" : "npth") : d.connector ? "connector" : "smd";
    return {
      number: d.pin ?? "",
      net: d.net ?? null,
      kind,
      shape: d.shape,
      at: d.at,
      rotation: d.rotation,
      size: d.size,
      outline: d.outline,
      drill: d.drill && { w: d.drill.w, h: d.drill.h },
      layers: d.layers,
      pinFunction: d.pinFunction,
    };
  };
  for (const refdes of [...refs].sort((a, b) => a.localeCompare(b, "en", { numeric: true }))) {
    const drafts = byRef.get(refdes) ?? [];
    const place = placementByRef.get(refdes);
    const comp = components.get(refdes);
    const padSide: Side | undefined = drafts.length && drafts.every((d) => !d.drill && d.copperIndex.every((i) => i === copperCount && copperCount > 1)) ? "bottom" : drafts.length ? "top" : undefined;
    const compRot = comp?.attrs[".CRot"]?.[0];
    let at = place?.at ?? comp?.at;
    if (!at) {
      at = drafts.length ? bboxCenter(drafts.map((d) => d.at)) : { x: 0, y: 0 };
      noPlacement.push(refdes);
    }
    footprints.push({
      id: `fab:${refdes}`,
      refdes,
      value: place?.value || comp?.attrs[".CVal"]?.join(",") || "",
      libId: place?.footprint || comp?.attrs[".CFtp"]?.join(",") || undefined,
      at,
      rotation: place?.rotation ?? (compRot !== undefined ? Number(compRot) : 0),
      side: place?.side ?? comp?.side ?? padSide ?? "top",
      pads: drafts.map(toPad),
      graphics: fpGraphics.get(refdes) ?? [],
      models: [],
      dnp: false,
      testPoint: /^TP\d/i.test(refdes) || drafts.some((d) => d.testPad),
      height: comp?.attrs[".CHgt"] ? Number(comp.attrs[".CHgt"][0]) : undefined,
    });
  }
  if (noPlacement.length && (placements.length || components.size))
    warnings.push(`${noPlacement.length} footprint(s) have pads but no pick-and-place entry; placed at their pads' centre (${noPlacement.slice(0, 8).join(", ")}${noPlacement.length > 8 ? ", …" : ""})`);
  else if (noPlacement.length) warnings.push("No pick-and-place file: footprint positions are their pads' centre and rotations are unknown");
  if (orphanPads.length) {
    warnings.push(`${orphanPads.length} copper pad(s) not attributed to any component (no X2 pin attribute or IPC-D-356 match)`);
    footprints.push({ id: "fab:unassigned", refdes: "", value: "", at: { x: 0, y: 0 }, rotation: 0, side: "top", pads: orphanPads.map(toPad), graphics: [], models: [], dnp: false, testPoint: false });
  }
  const noNet = pads.filter((p) => p.refdes && p.pin && p.net === undefined).length;
  if (noNet) warnings.push(`${noNet} pad(s) have no net information (no X2 .N attribute or IPC-D-356 record)`);

  const layers = layerFiles.map((l) => l.layer);
  return Board.parse({
    boardSchemaVersion: BOARD_SCHEMA_VERSION,
    source: { format: "fab", files: files.map((f) => f.name), generator },
    outline,
    thickness,
    layers,
    footprints,
    tracks,
    vias: [...vias.values()].map((v) => v.via),
    zones: [...zones.values()],
    graphics: boardGraphics,
    step,
    warnings,
  });
}
