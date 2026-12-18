/**
 * Layouts made to break each DRC rule once (D0266), for the unit tests, the KLayout + GF180 deck oracle
 * and for trying the check in the board view. Built through the layout commands (D0004).
 *
 * `gf180RuleBreakers()`: a GF180MCU top cell `drc_demo` with one structure per rule of the BEOL subset in
 * tech.ts, side by side along x (structure k spans x = 6k … 6k + 4 µm), plus a clean via stack at the end
 * that must pass. `RULE_BREAKERS` says which rule each structure breaks, so a test can check that our DRC
 * and the PDK's deck flag the same structures.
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

/** Structure k, what it breaks (rule ids of tech.ts / the deck). The last one is clean. */
export const RULE_BREAKERS: { rules: string[]; what: string }[] = [
  { rules: ["M1.1"], what: "Metal1 0.20 µm wide (min 0.23)" },
  { rules: ["M1.2a"], what: "two Metal1 bars 0.20 µm apart (min 0.23)" },
  { rules: ["M1.3"], what: "Metal1 0.30 × 0.30 µm = 0.09 µm² (min 0.1444)" },
  { rules: ["V1.3a"], what: "Via1 with Metal2 above but no Metal1 under it" },
  { rules: ["V1.4a"], what: "Metal2 covers Via1 by only 0.005 µm on one side (min 0.01)" },
  { rules: ["V1.1"], what: "Via1 0.30 µm square (must be 0.26)" },
  { rules: ["M2.2a"], what: "two Metal2 bars 0.25 µm apart (min 0.28)" },
  { rules: ["M2.1"], what: "Metal2 0.25 µm wide (min 0.28)" },
  { rules: [], what: "a clean Metal1 / Via1 / Metal2 stack" },
];

export function gf180RuleBreakers(prov: LayoutProvenance = { by: "claude-opus-5-5", origin: "ai", at: "2026-11-26T00:00:00Z", why: "DRC test cell: one structure per GF180 rule (D0266)" }): Layout {
  let db: Layout = {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: GF180MCU,
    top: "drc_demo",
    cells: [{ name: "drc_demo", shapes: [], instances: [] }],
    source: { format: "zhinu", files: [] },
    warnings: [],
  };
  const run = (c: LayoutCommand) => (db = applyLayoutCommand(db, c, prov).db);
  const put = (k: number, layer: string, x0: number, y0: number, x1: number, y1: number) =>
    run({ op: "add_shape", cell: "drc_demo", shape: { layer, purpose: "drawing", geom: rect(6 * k + x0, y0, 6 * k + x1, y1) } });
  // 0: M1.1
  put(0, "Metal1", 0, 0, 0.2, 2);
  // 1: M1.2a
  put(1, "Metal1", 0, 0, 0.4, 2);
  put(1, "Metal1", 0.6, 0, 1.0, 2);
  // 2: M1.3
  put(2, "Metal1", 0, 0, 0.3, 0.3);
  // 3: V1.3a (Metal2 encloses the via well, Metal1 missing)
  put(3, "Metal2", 0, 0, 1, 1);
  put(3, "Via1", 0.37, 0.37, 0.63, 0.63);
  // 4: V1.4a (Metal1 fine; Metal2 0.005 µm on the left)
  put(4, "Metal1", 0, 0, 1, 1);
  put(4, "Metal2", 0.365, 0, 1, 1);
  put(4, "Via1", 0.37, 0.37, 0.63, 0.63);
  // 5: V1.1 (0.30 µm via, well enclosed)
  put(5, "Metal1", 0, 0, 1, 1);
  put(5, "Metal2", 0, 0, 1, 1);
  put(5, "Via1", 0.35, 0.35, 0.65, 0.65);
  // 6: M2.2a
  put(6, "Metal2", 0, 0, 0.4, 2);
  put(6, "Metal2", 0.65, 0, 1.05, 2);
  // 7: M2.1
  put(7, "Metal2", 0, 0, 0.25, 2);
  // 8: clean
  put(8, "Metal1", 0, 0, 1, 1);
  put(8, "Metal2", 0, 0, 1, 1);
  put(8, "Via1", 0.37, 0.37, 0.63, 0.63);
  return db;
}

/** Which structure an x position (nm) falls in. */
export const breakerAt = (x: number): number => Math.floor(x / 6000);
