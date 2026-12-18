/**
 * A small GF180MCU layout for tests and the GDS / KLayout oracle (D0249): built through the layout
 * commands (D0004), so it is also an example of using them.
 *
 * `nmos_demo`: a 3.3 V NMOS-like device (COMP, a poly gate across it, N+ implant, a row of contacts
 * on each side as an array, Metal1 straps), not a checked device. `gf180_demo` places it four times:
 * plain, rotated 90°, mirrored, and as a 2 × 1 array, plus a Metal1 path with an arc and a label, so
 * the round trip covers SREF, AREF, STRANS (reflection, angle), PATH and TEXT.
 */
import { applyLayoutCommand, type LayoutCommand, type LayoutProvenance } from "./commands.ts";
import type { Geom, Layout } from "./model.ts";
import { LAYOUT_SCHEMA_VERSION } from "./model.ts";
import { GF180MCU } from "./tech.ts";

const um = (v: number) => Math.round(v * 1000);
const rect = (x0: number, y0: number, x1: number, y1: number): Geom => ({
  type: "polygon",
  points: [{ x: um(x0), y: um(y0) }, { x: um(x1), y: um(y0) }, { x: um(x1), y: um(y1) }, { x: um(x0), y: um(y1) }],
  width: 0,
  filled: true,
});

export function gf180DemoLayout(prov: LayoutProvenance = { by: "claude-opus-5-5", origin: "ai", at: "2026-11-26T00:00:00Z", why: "Test cell for the GDS and KLayout oracle (D0249)" }): Layout {
  let db: Layout = {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: GF180MCU,
    top: "gf180_demo",
    cells: [{ name: "gf180_demo", shapes: [], instances: [] }],
    source: { format: "zhinu", files: [] },
    warnings: [],
  };
  const run = (c: LayoutCommand) => (db = applyLayoutCommand(db, c, prov).db);
  run({ op: "add_cell", cell: { name: "contact", shapes: [], instances: [] } });
  run({ op: "add_shape", cell: "contact", shape: { layer: "Contact", purpose: "drawing", geom: rect(0, 0, 0.22, 0.22) } });
  run({ op: "add_cell", cell: { name: "nmos_demo", shapes: [], instances: [] } });
  const shapes: [string, Geom][] = [
    ["COMP", rect(0, 0, 2.0, 1.0)],
    ["Poly2", rect(0.87, -0.3, 1.13, 1.3)],
    ["Nplus", rect(-0.2, -0.2, 2.2, 1.2)],
    ["Metal1", rect(0.1, 0.1, 0.62, 0.9)],
    ["Metal1", rect(1.38, 0.1, 1.9, 0.9)],
  ];
  for (const [layer, geom] of shapes) run({ op: "add_shape", cell: "nmos_demo", shape: { layer, purpose: "drawing", geom } });
  // A column of two contacts each side: AREF 1 × 2.
  for (const [name, x] of [["CS", 0.25], ["CD", 1.53]] as const) {
    run({ op: "place_instance", cell: "nmos_demo", instance: { name, cell: "contact", at: { x: um(x), y: um(0.2) }, rotation: 0, mirror: false, mag: 1, array: { cols: 1, rows: 2, col: { x: 0, y: 0 }, row: { x: 0, y: um(0.38) } } } });
  }
  run({ op: "add_shape", cell: "nmos_demo", shape: { layer: "PR_bndry", purpose: "outline", geom: rect(-0.5, -0.5, 2.5, 1.5) } });
  const place = (name: string, x: number, y: number, rotation = 0, mirror = false, array?: NonNullable<Layout["cells"][number]["instances"][number]["array"]>) =>
    run({ op: "place_instance", cell: "gf180_demo", instance: { name, cell: "nmos_demo", at: { x: um(x), y: um(y) }, rotation, mirror, mag: 1, ...(array ? { array } : {}) } });
  place("M1", 0, 0);
  place("M2", 6, 0, 90);
  place("M3", 0, 4, 0, true);
  place("MA", 10, 0, 0, false, { cols: 2, rows: 1, col: { x: um(3.5), y: 0 }, row: { x: 0, y: 0 } });
  run({ op: "add_shape", cell: "gf180_demo", shape: { layer: "Metal2", purpose: "drawing", net: "D", geom: { type: "path", points: [{ x: um(0), y: um(-1.5) }, { x: um(10), y: um(-1.5) }, { x: um(10), y: um(-3) }], width: um(0.28), ends: "flat" } } });
  run({ op: "add_shape", cell: "gf180_demo", shape: { layer: "Metal2", purpose: "drawing", geom: { type: "arc", start: { x: um(14), y: um(-1.5) }, mid: { x: um(15.06066), y: um(-1.93934) }, end: { x: um(15.5), y: um(-3) }, width: um(0.28) } } });
  run({ op: "add_shape", cell: "gf180_demo", shape: { layer: "Metal1", purpose: "label", geom: { type: "text", at: { x: um(1), y: um(-2.5) }, text: "VSS", size: um(0.5), rotation: 0, mirrored: false } } });
  return db;
}
