/**
 * A library footprint on a small piece of board (D0305), so its 3D view is drawn by the board's own
 * 3D scene (scene3d.ts): the footprint at the origin on the top side, its pads and drawings as they
 * are (footprint frame = board frame), the board 1.6 mm thick and the courtyard plus a margin wide.
 * With no model the scene's part box (from the courtyard) stands in, as on a board.
 */
import { BOARD_SCHEMA_VERSION, type Board, type LayerShape, type Pad } from "@zhinu/board";
import type { Footprint } from "@zhinu/core";

const LAYERS: Board["layers"] = [
  { id: "F.SilkS", name: "F.Silkscreen", kind: "silkscreen", side: "top", order: 0 },
  { id: "F.Mask", name: "F.Mask", kind: "soldermask", side: "top", order: 1 },
  { id: "F.Cu", name: "F.Cu", kind: "copper", side: "top", order: 2, thickness: 0.035 },
  { id: "B.Cu", name: "B.Cu", kind: "copper", side: "bottom", order: 4, thickness: 0.035 },
  { id: "B.Mask", name: "B.Mask", kind: "soldermask", side: "bottom", order: 5 },
  { id: "B.SilkS", name: "B.Silkscreen", kind: "silkscreen", side: "bottom", order: 6 },
  { id: "F.Fab", name: "F.Fab", kind: "fab", side: "top", order: 0 },
  { id: "B.Fab", name: "B.Fab", kind: "fab", side: "bottom", order: 6 },
  { id: "F.CrtYd", name: "F.Courtyard", kind: "courtyard", side: "top", order: 0 },
  { id: "B.CrtYd", name: "B.Courtyard", kind: "courtyard", side: "bottom", order: 6 },
  { id: "Edge.Cuts", name: "Edge.Cuts", kind: "edge", order: 0 },
];

const KIND: Record<string, Pad["kind"]> = { thru_hole: "tht", smd: "smd", np_thru_hole: "npth", connect: "connector" };
const SHAPES = new Set(["circle", "rect", "roundrect", "oval", "trapezoid", "custom"]);

/** The piece of board's margin around the footprint, mm. */
export const FOOTPRINT_BOARD_MARGIN = 1.5;

export function footprintBoard(fp: Footprint): Board {
  const pads: Pad[] = fp.pads.map((p) => {
    const copper = p.layers.flatMap((l) => (l === "*.Cu" || l === "F&B.Cu" ? ["F.Cu", "B.Cu"] : /(^|\.)Cu$/.test(l) ? [l] : []));
    return {
      number: p.number,
      net: null,
      kind: KIND[p.type] ?? "smd",
      shape: (SHAPES.has(p.shape) ? p.shape : "rect") as Pad["shape"],
      at: { x: p.x, y: p.y },
      rotation: p.angle,
      size: { w: p.w, h: p.h },
      ...(p.drill > 0 ? { drill: { w: p.drill, h: p.drill } } : {}),
      layers: copper,
    };
  });
  const graphics: LayerShape[] = fp.graphics.flatMap((g): LayerShape[] => {
    const layer = g.layer, width = g.width;
    if (g.kind === "line") return [{ layer, shape: { type: "segment", a: g.a, b: g.b, width } }];
    if (g.kind === "rect") {
      const pts = [g.a, { x: g.b.x, y: g.a.y }, g.b, { x: g.a.x, y: g.b.y }];
      return [{ layer, shape: { type: "polygon", points: pts, width, filled: g.fill } }];
    }
    if (g.kind === "circle") return [{ layer, shape: { type: "circle", center: g.c, radius: g.r, width, filled: g.fill } }];
    if (g.kind === "arc") return [{ layer, shape: { type: "arc", start: g.start, mid: g.mid, end: g.end, width } }];
    return [{ layer, shape: { type: "polygon", points: g.pts, width, filled: g.fill } }];
  });
  const b = fp.bounds, m = FOOTPRINT_BOARD_MARGIN;
  const xs = [b.x0, b.x1, ...fp.pads.flatMap((p) => [p.x - Math.max(p.w, p.h) / 2, p.x + Math.max(p.w, p.h) / 2])];
  const ys = [b.y0, b.y1, ...fp.pads.flatMap((p) => [p.y - Math.max(p.w, p.h) / 2, p.y + Math.max(p.w, p.h) / 2])];
  const x0 = Math.min(...xs) - m, x1 = Math.max(...xs) + m, y0 = Math.min(...ys) - m, y1 = Math.max(...ys) + m;
  const corners = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  return {
    boardSchemaVersion: BOARD_SCHEMA_VERSION,
    source: { format: "other", files: [] },
    outline: corners.map((a, i) => ({ type: "segment" as const, a, b: corners[(i + 1) % 4]!, width: 0.05 })),
    thickness: 1.6,
    layers: LAYERS,
    footprints: [{
      id: fp.name, refdes: fp.name, value: "", libId: fp.name, at: { x: 0, y: 0 }, rotation: 0, side: "top",
      pads, graphics, models: [], dnp: false, testPoint: false,
      ...(fp.attr.includes("smd") ? { mount: "smd" as const } : fp.attr.includes("through_hole") ? { mount: "tht" as const } : {}),
    }],
    tracks: [], vias: [], zones: [], graphics: [], warnings: [],
  };
}
