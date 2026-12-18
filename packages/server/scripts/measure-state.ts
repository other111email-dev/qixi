/**
 * What's in a big design's `state.get` (D0204): JSON bytes per project part and per sheet field. Run under safe-run:
 *   scripts/safe-run.sh node packages/server/scripts/measure-state.ts /usr/share/kicad/demos/vme-wren/vme-wren.kicad_sch
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { importKicadSchematic } from "@zhinu/kicad-io";

const file = process.argv[2] ?? "/usr/share/kicad/demos/vme-wren/vme-wren.kicad_sch";
const dir = dirname(file);
const mb = (n: number) => `${(n / 1e6).toFixed(2)} MB`;
const project = await importKicadSchematic(file.slice(dir.length + 1), async (p) => readFileSync(join(dir, p), "utf8"));
const size = (v: unknown) => (v === undefined ? 0 : JSON.stringify(v).length);
console.log(`total ${mb(size(project))}`);
for (const [k, v] of Object.entries(project)) if (k !== "sheets") console.log(`  ${k}: ${mb(size(v))}`);
const per: Record<string, number> = {};
const kic: Record<string, number> = {};
for (const s of Object.values(project.sheets)) {
  for (const [k, v] of Object.entries(s)) per[k] = (per[k] ?? 0) + size(v);
  if (s.kicad) for (const [k, v] of Object.entries(s.kicad)) kic[k] = (kic[k] ?? 0) + size(v);
}
console.log("sheets:");
for (const [k, n] of Object.entries(per).sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${mb(n)}`);
console.log("sheets.kicad:");
for (const [k, n] of Object.entries(kic).sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${mb(n)}`);
const sym: Record<string, number> = {};
for (const s of Object.values(project.sheets)) for (const i of s.symbols) for (const [k, v] of Object.entries(i)) sym[k] = (sym[k] ?? 0) + size(v);
console.log("symbols fields:");
for (const [k, n] of Object.entries(sym).sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(`  ${k}: ${mb(n)}`);
