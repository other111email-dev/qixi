/**
 * A generated 2,000-part schematic page for the drag measurements (e15, D0487): 40 columns of 50
 * resistors, each column one chain (a wire from each part's lower pin to the next one's upper pin).
 *
 *   node tests/e2e/drag-perf/gen-page.ts <out-dir>     writes <out-dir>/big2000/big2000.kicad_{sch,pro}
 *
 * The resistor's library symbol is taken from fixtures/kicad/rc_filter (generated from KiCad's own
 * Device:R, fixtures/kicad/build.ts). UUIDs come from a counter, so the file is the same every time.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const out = join(process.argv[2] ?? ".", "big2000");
const src = readFileSync(join(import.meta.dirname, "../../../fixtures/kicad/rc_filter/rc_filter.kicad_sch"), "utf8");
const start = src.indexOf('\t\t(symbol "Device:R"');
const end = src.indexOf('\t\t(symbol "power:GND"');
const libR = src.slice(start, end);

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${(++n).toString(16).padStart(12, "0")}`;
const root = uuid();
const COLS = 40, ROWS = 50, DX = 10.16, DY = 12.7, X0 = 25.4, Y0 = 25.4;
const f = (v: number) => (Math.round(v * 1e4) / 1e4).toString();
const prop = (k: string, v: string, x: number, y: number, hide = false) =>
  `\t\t(property "${k}" "${v}"\n\t\t\t(at ${f(x)} ${f(y)} 0)\n\t\t\t(effects\n\t\t\t\t(font\n\t\t\t\t\t(size 1.27 1.27)\n\t\t\t\t)${hide ? "\n\t\t\t\t(hide yes)" : ""}\n\t\t\t)\n\t\t)\n`;
const parts: string[] = [], wires: string[] = [];
let ref = 0;
for (let c = 0; c < COLS; c++)
  for (let r = 0; r < ROWS; r++) {
    const x = X0 + c * DX, y = Y0 + r * DY;
    ref++;
    parts.push(
      `\t(symbol\n\t\t(lib_id "Device:R")\n\t\t(at ${f(x)} ${f(y)} 0)\n\t\t(unit 1)\n\t\t(exclude_from_sim no)\n\t\t(in_bom yes)\n\t\t(on_board yes)\n\t\t(dnp no)\n\t\t(uuid "${uuid()}")\n` +
        prop("Reference", `R${ref}`, x + 2.54, y - 1.27) + prop("Value", "10k", x + 2.54, y + 1.27) + prop("Footprint", "", x, y, true) + prop("Datasheet", "", x, y, true) +
        `\t\t(pin "1"\n\t\t\t(uuid "${uuid()}")\n\t\t)\n\t\t(pin "2"\n\t\t\t(uuid "${uuid()}")\n\t\t)\n` +
        `\t\t(instances\n\t\t\t(project "big2000"\n\t\t\t\t(path "/${root}"\n\t\t\t\t\t(reference "R${ref}")\n\t\t\t\t\t(unit 1)\n\t\t\t\t)\n\t\t\t)\n\t\t)\n\t)\n`,
    );
    // Device:R's pins are 3.81 mm above and below its anchor (pin 1 at y − 3.81 on the sheet).
    if (r < ROWS - 1) wires.push(`\t(wire\n\t\t(pts\n\t\t\t(xy ${f(x)} ${f(y + 3.81)}) (xy ${f(x)} ${f(y + DY - 3.81)})\n\t\t)\n\t\t(stroke\n\t\t\t(width 0)\n\t\t\t(type default)\n\t\t)\n\t\t(uuid "${uuid()}")\n\t)\n`);
  }
const sch = `(kicad_sch\n\t(version 20250114)\n\t(generator "zhinu-drag-perf")\n\t(generator_version "9.0")\n\t(uuid "${root}")\n\t(paper "A0")\n\t(lib_symbols\n${libR}\t)\n${wires.join("")}${parts.join("")}\t(sheet_instances\n\t\t(path "/"\n\t\t\t(page "1")\n\t\t)\n\t)\n\t(embedded_fonts no)\n)\n`;
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "big2000.kicad_sch"), sch);
writeFileSync(join(out, "big2000.kicad_pro"), "{}\n");
console.log(`${out}: ${ref} parts, ${wires.length} wires`);
