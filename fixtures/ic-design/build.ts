/**
 * Writes the generated IC-like design (generate.ts, D0149) as a KiCad project, for trying the
 * level-of-detail rule in the browser:
 *
 *   node fixtures/ic-design/build.ts <out-dir> [depth=4] [fanout=4]
 *   pnpm zhinu import <out-dir>/ic_array.kicad_sch <design-dir>
 *
 * Not committed as files: with depth 4 it is 10 580 part instances (a few MB of KiCad text).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { exportKicadSchematic } from "../../packages/kicad-io/src/index.ts";
import type { LibSymbol } from "../../packages/core/src/index.ts";
import { icDesign, partCount } from "./generate.ts";

/** KiCad 9 text of a library symbol drawn in generate.ts (polylines, rectangles, pins only). */
function kicadSymbol(lib: LibSymbol): string {
  const name = lib.libId.split(":")[1]!;
  const font = "(effects (font (size 1.27 1.27)))";
  const stroke = (w: number) => `(stroke (width ${w}) (type default))`;
  const g = lib.graphics.map((x) => {
    const fill = `(fill (type ${x.fill === "outline" ? "outline" : "none"}))`;
    if (x.kind === "rect") return `(rectangle (start ${x.a.x} ${x.a.y}) (end ${x.b.x} ${x.b.y}) ${stroke(x.width)} ${fill})`;
    if (x.kind === "polyline") return `(polyline (pts ${x.pts.map((q) => `(xy ${q.x} ${q.y})`).join(" ")}) ${stroke(x.width)} ${fill})`;
    throw new Error(`not drawn here: ${x.kind}`);
  });
  const pins = lib.pins.map((q) => `(pin passive line (at ${q.at.x} ${q.at.y} ${q.angle}) (length ${q.length}) (name "${q.name}" ${font}) (number "${q.number}" ${font}))`);
  return [
    `(symbol "${lib.libId}" (pin_numbers (hide yes)) (pin_names (offset 0) (hide yes)) (exclude_from_sim no) (in_bom yes) (on_board yes)`,
    `  (property "Reference" "${lib.fields.Reference}" (at 2.54 0 0) ${font})`,
    `  (property "Value" "${lib.fields.Value}" (at 2.54 -2.54 0) ${font})`,
    `  (property "Footprint" "" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))`,
    `  (property "Datasheet" "" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))`,
    `  (symbol "${name}_0_1" ${g.join(" ")})`,
    `  (symbol "${name}_1_1" ${pins.join(" ")})`,
    `)`,
  ].join("\n");
}

const [out, depth = "4", fanout = "4"] = process.argv.slice(2);
if (!out) throw new Error("usage: node fixtures/ic-design/build.ts <out-dir> [depth] [fanout]");
const project = icDesign({ depth: Number(depth), fanout: Number(fanout) });
// KiCad's own text for the symbols (the exporter writes library symbols from it).
for (const doc of Object.values(project.sheets)) doc.kicad = { head: [], libSymbols: Object.fromEntries(Object.values(doc.libSymbols).map((l) => [l.libId, kicadSymbol(l)])), items: {}, passthrough: [] };
mkdirSync(out, { recursive: true });
for (const [file, text] of Object.entries(exportKicadSchematic(project))) writeFileSync(join(out, file), text);
writeFileSync(join(out, "ic_array.kicad_pro"), JSON.stringify({ meta: { filename: "ic_array.kicad_pro", version: 1 } }, null, 2));
console.log(`${partCount(project)} parts in ${Object.keys(project.sheets).length} sheet files → ${out}`);
