/**
 * What the page builds from a big design's project (D0197): the `state.get` message, `saveProject` (the
 * explorer's "Zhinü project" files), the enriched netlist and the KiCad source text. Run under scripts/safe-run.sh:
 *   scripts/safe-run.sh node --expose-gc packages/server/scripts/measure-project.ts /usr/share/kicad/demos/vme-wren/vme-wren.kicad_sch
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { computeNetlist, enrichedNetlist, saveProject } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";

const file = process.argv[2] ?? "/usr/share/kicad/demos/vme-wren/vme-wren.kicad_sch";
const dir = dirname(file);
const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
const read: string[] = [];
const project = await importKicadSchematic(file.slice(dir.length + 1), async (p) => {
  read.push(p);
  return readFileSync(join(dir, p), "utf8");
});
const src = [...new Set(read)].reduce((n, p) => n + readFileSync(join(dir, p), "utf8").length, 0);
const time = <T>(f: () => T): [T, number] => {
  const t = performance.now();
  const v = f();
  return [v, performance.now() - t];
};
const [state, ts] = time(() => JSON.stringify(project));
const [files, tn] = time(() => saveProject(project));
const native = Object.values(files).reduce((n, t) => n + t.length, 0);
const nl = computeNetlist(project);
const [enriched, te] = time(() => JSON.stringify(enrichedNetlist(project, nl), null, 2));
console.log(`sheets ${Object.keys(project.sheets).length}; state.get JSON ${mb(state.length)} (${ts.toFixed(0)} ms)`);
console.log(`saveProject ${mb(native)} (${tn.toFixed(0)} ms); enriched netlist ${mb(enriched.length)} (${te.toFixed(0)} ms); KiCad source ${mb(src)}`);
