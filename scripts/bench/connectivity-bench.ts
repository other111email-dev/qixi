/**
 * Times connectivity (copperPieces, the ratsnest) and DRC item collection on a KiCad board (batch 29 f1, D0496).
 *   node scripts/bench/connectivity-bench.ts [file.kicad_pcb] [--limit-s 60]
 * Default board: KiCad's vme-wren demo. Prints JSON lines with the times.
 */
import { readFileSync } from "node:fs";
import { importKicadLayout } from "../../packages/kicad-io/src/layout-pcb.ts";
import { collectDrcItems, copperPieces } from "../../packages/board/src/layout/drc.ts";
import { ratsnest } from "../../packages/board/src/layout/autoplace.ts";

const file = process.argv.find((a) => a.endsWith(".kicad_pcb")) ?? "/usr/share/kicad/demos/vme-wren/vme-wren.kicad_pcb";
const t = (label: string, f: () => unknown) => {
  const t0 = performance.now();
  const r = f();
  console.log(JSON.stringify({ step: label, ms: Math.round(performance.now() - t0) }));
  return r;
};
const db = t("import", () => importKicadLayout(readFileSync(file, "utf8"), file.split("/").pop()!, { fills: true })) as ReturnType<typeof importKicadLayout>;
const items = t("collectDrcItems", () => collectDrcItems(db)) as ReturnType<typeof collectDrcItems>;
console.log(JSON.stringify({ items: items.length, zones: items.filter((i) => i.kind === "zone").length }));
const pieces = t("copperPieces", () => copperPieces(db, items)) as ReturnType<typeof copperPieces>;
console.log(JSON.stringify({ pieces: new Set(pieces.pieceOf.values()).size }));
const rats = t("ratsnest", () => ratsnest(db)) as unknown[];
console.log(JSON.stringify({ ratLines: rats.length }));
