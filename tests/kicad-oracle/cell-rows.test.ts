/**
 * A cell table row in KiCad (Qixi Q0007, batch 27 e10). KiCad 9.0.8 has no variants: a row's unfitted parts are DNP
 * symbols (`(dnp yes)`, sch_io_kicad_sexpr.cpp `saveSymbol`) and its changed values plain field values. Checked here
 * against kicad-cli on the exported row:
 * - the row's BOM is `kicad-cli sch export bom --group-by Value,Footprint --exclude-dnp`
 *   (eeschema/fields_data_model.cpp FIELDS_EDITOR_GRID_DATA_MODEL::RebuildRows, m_excludeDNP);
 * - KiCad's netlist keeps a DNP part with its connections (netlist_exporter_xml.cpp adds a `dnp` property only),
 *   so the exported row's nets are the drawn ones: Zhinü's netlist of the row with the unfitted parts kept.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyRow, bomCsv, computeNetlist, parseCellTable, type Project, schematicRefs } from "@zhinu/core";
import { diffNets, exportKicadSchematic, importKicadSchematic, parseKicadNetlist, toSimpleNets } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const SCH = join(DEMOS, "ecc83/ecc83-pp.kicad_sch");
const tmp = mkdtempSync(join(tmpdir(), "zhinu-rows-"));

async function importFile(schFile: string): Promise<Project> {
  const dir = schFile.slice(0, schFile.lastIndexOf("/"));
  return importKicadSchematic(schFile.slice(dir.length + 1), async (p) => readFileSync(join(dir, p), "utf8"));
}
function writeExport(project: Project): string {
  const dir = mkdtempSync(join(tmp, "export-"));
  for (const [file, text] of Object.entries(exportKicadSchematic(project))) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  writeFileSync(join(dir, `${project.name}.kicad_pro`), JSON.stringify({ meta: { filename: `${project.name}.kicad_pro`, version: 1 } }));
  return join(dir, project.rootFile);
}

describe.skipIf(!hasKicadCli || !existsSync(SCH))("a cell table row exported to KiCad (Q0007)", () => {
  it("ecc83-pp, row low-cost (a resistor not fitted, a capacitor changed): BOM = kicad-cli --exclude-dnp, nets kept", async () => {
    const p = await importFile(SCH);
    const refs = [...schematicRefs(p)].sort();
    const r = refs.find((x) => /^R\d/.test(x))!;
    const c = refs.find((x) => /^C\d/.test(x))!;
    const table = parseCellTable([`{"schemaVersion":1,"options":[]}`, `{"row":"full"}`, JSON.stringify({ row: "low-cost", notFitted: [r], changes: { [c]: { fields: { Value: "22uF" } } } })].join("\n"));
    const low = applyRow(p, table, "low-cost").project;
    const sch = writeExport(low);
    const text = readFileSync(sch, "utf8");
    expect(text).toMatch(/\(dnp yes\)/);
    const out = join(tmp, "bom.csv");
    kicadCliSync(["sch", "export", "bom", "--group-by", "Value,Footprint", "--exclude-dnp", "-o", out, sch]);
    const ours = bomCsv(low, { excludeDnp: true }).trim().split("\n");
    expect(ours).toEqual(readFileSync(out, "utf8").trim().split(/\r?\n/));
    expect(ours.join("\n")).toContain("22uF");
    expect(ours.join("\n")).not.toMatch(new RegExp(`\\b${r}\\b`));
    const net = join(tmp, "row.net");
    kicadCliSync(["sch", "export", "netlist", "--format", "kicadsexpr", "-o", net, sch]);
    const d = diffNets(parseKicadNetlist(readFileSync(net, "utf8")), toSimpleNets(computeNetlist(low).nets));
    expect(d.equal).toBe(true);
  });
});
