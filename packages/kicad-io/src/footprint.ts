/**
 * KiCad footprints (`.kicad_mod`) read for the footprint chooser (D0176):
 * pads for the pad ↔ pin check, graphics for the preview, and the quick
 * index entry (name, description, tags, pad count) the search runs over.
 *
 * Pad counting follows KiCad 9.0.8 pcbnew/footprint.cpp,
 * FOOTPRINT::GetUniquePadNumbers / GetUniquePadCount (as FOOTPRINT_INFO_IMPL::load
 * in pcbnew/footprint_info_impl.cpp calls them, NPTH excluded): a pad counts when
 * it is on a copper layer, has a number, and isn't a non-plated hole; equal
 * numbers count once (exact, case-sensitive). Reimplemented from reading the
 * source, not copied (D0023).
 *
 * Portable (D0019): text in, data out; the host reads the files.
 */
import { type Footprint, type FootprintGraphic, type FootprintModel, type FootprintPad, footprintPadNumbers } from "@zhinu/core";
import { atom, child, children, head, isList, parseSExpr, type SList } from "./sexpr.ts";

export type { Footprint, FootprintGraphic, FootprintModel, FootprintPad };

const isCopper = (layers: string[]) => layers.some((l) => /(^|\.)Cu$/.test(l) || l === "*.Cu" || l === "F&B.Cu");

/** Numbers of the pads KiCad counts as pins (core footprintPadNumbers). */
export const uniquePadNumbers = footprintPadNumbers;

const pt = (l: SList | undefined) => ({ x: Number(atom(l, 1) ?? 0), y: Number(atom(l, 2) ?? 0) });
const width = (e: SList) => Number(atom(child(child(e, "stroke") ?? e, "width")) ?? atom(child(e, "width")) ?? 0.12);
const filled = (e: SList) => {
  const f = atom(child(e, "fill"));
  return f === "yes" || f === "solid";
};

/**
 * A `(model …)` entry (D0303), as KiCad 9.0.8 reads it:
 * pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr_parser.cpp, PCB_IO_KICAD_SEXPR_PARSER::parse3DModel.
 * `(offset (xyz …))` is mm; the pre-v5 `(at (xyz …))` is inches (× 25.4 there); `(scale …)` defaults to 1,
 * `(rotate …)` to 0 (FP_3DMODEL's constructor, pcbnew/footprint.h). A hidden model (`hide`, `(hide yes)`)
 * is left out, as the 3D viewer skips `!m_Show` (render_3d_opengl.cpp, get3dModelsFromFootprint).
 * Reimplemented from reading the source (D0023).
 */
export function parseFootprintModel(l: SList): FootprintModel | undefined {
  const h = child(l, "hide");
  if (h ? atom(h) !== "no" : l.items.some((e) => !isList(e) && !e.quoted && e.value === "hide")) return undefined;
  const xyz = (name: string, dflt: number, k = 1) => {
    const c = child(child(l, name) ?? { type: "list", items: [] }, "xyz");
    const v = (i: number) => {
      const t = Number(atom(c, i));
      return Number.isFinite(t) && c ? t * k : dflt;
    };
    return c ? { x: v(1), y: v(2), z: v(3) } : undefined;
  };
  return {
    path: atom(l) ?? "",
    offset: xyz("offset", 0) ?? xyz("at", 0, 25.4) ?? { x: 0, y: 0, z: 0 },
    scale: xyz("scale", 1) ?? { x: 1, y: 1, z: 1 },
    rotate: xyz("rotate", 0) ?? { x: 0, y: 0, z: 0 },
  };
}

/** A footprint from `.kicad_mod` text; undefined when the text isn't one. */
export function parseFootprint(text: string): Footprint | undefined {
  let fp: SList;
  try {
    fp = parseSExpr(text);
  } catch {
    return undefined;
  }
  if (head(fp) !== "footprint" && head(fp) !== "module") return undefined;
  const pads: FootprintPad[] = children(fp, "pad").map((p) => {
    const at = child(p, "at"), size = child(p, "size");
    const layers = (child(p, "layers")?.items.slice(1) ?? []).flatMap((x) => (isList(x) ? [] : [x.value]));
    return {
      number: atom(p, 1) ?? "", type: atom(p, 2) ?? "", shape: atom(p, 3) ?? "",
      x: Number(atom(at, 1) ?? 0), y: Number(atom(at, 2) ?? 0), angle: Number(atom(at, 3) ?? 0),
      w: Number(atom(size, 1) ?? 0), h: Number(atom(size, 2) ?? atom(size, 1) ?? 0),
      layers, drill: Number(child(p, "drill") ? (child(p, "drill")!.items.slice(1).find((x) => !isList(x) && x.value !== "oval") as { value: string } | undefined)?.value ?? 0 : 0),
      copper: isCopper(layers),
    };
  });
  const graphics: FootprintGraphic[] = [];
  for (const e of fp.items) {
    if (!isList(e)) continue;
    const h = head(e), layer = atom(child(e, "layer")) ?? "";
    if (h === "fp_line") graphics.push({ kind: "line", layer, width: width(e), a: pt(child(e, "start")), b: pt(child(e, "end")) });
    else if (h === "fp_rect") graphics.push({ kind: "rect", layer, width: width(e), a: pt(child(e, "start")), b: pt(child(e, "end")), fill: filled(e) });
    else if (h === "fp_circle") {
      const c = pt(child(e, "center")), end = pt(child(e, "end"));
      graphics.push({ kind: "circle", layer, width: width(e), c, r: Math.hypot(end.x - c.x, end.y - c.y), fill: filled(e) });
    } else if (h === "fp_arc") graphics.push({ kind: "arc", layer, width: width(e), start: pt(child(e, "start")), mid: pt(child(e, "mid")), end: pt(child(e, "end")) });
    else if (h === "fp_poly") graphics.push({ kind: "poly", layer, width: width(e), pts: children(child(e, "pts") ?? fp, "xy").map(pt), fill: filled(e) });
  }
  const box = (keep: (g: FootprintGraphic) => boolean, withPads: boolean) => {
    const xs: number[] = [], ys: number[] = [];
    const add = (p: { x: number; y: number }) => (xs.push(p.x), ys.push(p.y));
    for (const g of graphics.filter(keep)) {
      if (g.kind === "line" || g.kind === "rect") (add(g.a), add(g.b));
      else if (g.kind === "circle") (add({ x: g.c.x - g.r, y: g.c.y - g.r }), add({ x: g.c.x + g.r, y: g.c.y + g.r }));
      else if (g.kind === "arc") (add(g.start), add(g.mid), add(g.end));
      else g.pts.forEach(add);
    }
    if (withPads) for (const p of pads) {
      const r = Math.max(p.w, p.h) / 2;
      add({ x: p.x - r, y: p.y - r });
      add({ x: p.x + r, y: p.y + r });
    }
    return xs.length ? { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) } : undefined;
  };
  const bounds = box((g) => g.layer === "F.CrtYd", false) ?? box(() => true, true) ?? { x0: -1, y0: -1, x1: 1, y1: 1 };
  return {
    name: atom(fp, 1) ?? "",
    description: atom(child(fp, "descr")) ?? "",
    tags: atom(child(fp, "tags")) ?? "",
    attr: (child(fp, "attr")?.items.slice(1) ?? []).flatMap((x) => (isList(x) ? [] : [x.value])),
    pads, graphics, bounds,
    models: children(fp, "model").flatMap((m) => parseFootprintModel(m) ?? []).filter((m) => m.path),
  };
}

/** What the footprint search needs from one file, read without parsing it all (large libraries load in seconds). */
export interface FootprintIndexEntry {
  description: string;
  tags: string;
  /** Unique pad count, as KiCad's pin-count filter compares it. */
  padCount: number;
  /** Those pads' numbers. */
  padNumbers: string[];
}

const unquote = (s: string) => s.replace(/\\(.)/g, "$1");

/**
 * The index entry of a `.kicad_mod`: descr, tags and pad numbers by pattern,
 * not a full parse (FITTED to the files KiCad 6–9 write: one `(pad "N" type`
 * per pad, its `(layers …)` before the next pad).
 */
export function footprintIndexEntry(text: string): FootprintIndexEntry {
  const descr = text.match(/\(descr "((?:[^"\\]|\\.)*)"/)?.[1] ?? "";
  const tags = text.match(/\(tags "((?:[^"\\]|\\.)*)"/)?.[1] ?? "";
  const starts = [...text.matchAll(/\(pad "((?:[^"\\]|\\.)*)" (\w+)/g)];
  const pads = starts.map((m, i) => {
    const block = text.slice(m.index, starts[i + 1]?.index ?? text.length);
    const layers = [...(block.match(/\(layers ([^)]*)\)/)?.[1] ?? "").matchAll(/"([^"]*)"|(\S+)/g)].map((x) => x[1] ?? x[2]!);
    return { number: unquote(m[1]!), type: m[2]!, copper: isCopper(layers) };
  });
  const padNumbers = uniquePadNumbers(pads);
  return { description: unquote(descr), tags: unquote(tags), padCount: padNumbers.length, padNumbers };
}
