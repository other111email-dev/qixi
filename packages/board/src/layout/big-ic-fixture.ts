/**
 * A large generated IC layout for the connectivity performance test (batch 29 f1, D0496): GDS-sized polygons, as an
 * IC layout reaches the same connectivity code as a board's zone fills. One Metal1 comb with `teeth` teeth (four
 * points each: a polygon of 4 × teeth + 2 edges) and `contacts` small Metal1 squares between the teeth, every other one
 * touching a tooth. Made up, deterministic. Portable (D0019).
 */
import { GF180MCU } from "./tech.ts";
import { LAYOUT_SCHEMA_VERSION, type Layout, type LayoutShape } from "./model.ts";

export function bigIcLayout(o: { teeth?: number; contacts?: number } = {}): Layout {
  const teeth = o.teeth ?? 5000, contacts = o.contacts ?? 20000;
  const pitch = 4000, tw = 1000, th = 200_000, base = 2000; // nm: 4 µm pitch, 1 µm teeth, 200 µm tall
  const pts: { x: number; y: number }[] = [{ x: 0, y: 0 }, { x: teeth * pitch, y: 0 }];
  for (let k = teeth - 1; k >= 0; k--) {
    const x0 = k * pitch;
    pts.push({ x: x0 + tw, y: base }, { x: x0 + tw, y: base + th }, { x: x0, y: base + th }, { x: x0, y: base });
  }
  pts.splice(2, 0, { x: teeth * pitch, y: base });
  const shapes: LayoutShape[] = [{ id: "comb", layer: "Metal1", purpose: "drawing", geom: { type: "polygon", points: pts, width: 0, filled: true } } as LayoutShape];
  // Contacts: 0.5 µm squares in the gaps; even ones touch the tooth on their left, odd ones float.
  for (let i = 0; i < contacts; i++) {
    const k = i % (teeth - 1), row = Math.floor(i / (teeth - 1));
    const x0 = k * pitch + tw + (i % 2 === 0 ? 0 : 1000), y0 = base + 5000 + row * 2000;
    shapes.push({ id: `c${i}`, layer: "Metal1", purpose: "drawing", geom: { type: "polygon", points: [{ x: x0, y: y0 }, { x: x0 + 500, y: y0 }, { x: x0 + 500, y: y0 + 500 }, { x: x0, y: y0 + 500 }], width: 0, filled: true } } as LayoutShape);
  }
  return {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: GF180MCU,
    top: "big_ic",
    cells: [{ name: "big_ic", shapes, instances: [] }],
    source: { format: "zhinu", files: [] },
    warnings: [],
  };
}
