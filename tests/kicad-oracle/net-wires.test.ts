/**
 * Every connection has a wire (batch 16 item 10, D0359), against kicad-cli: a design with joins that have
 * no wire (a power symbol straight on J1's pin, a label on a pin, two resistors end to end, a rail on a
 * pin already pointing its way), exported before and after the stub fix (`stubFixAll`), gives the same
 * netlist in kicad-cli, and the same as Zhinü's. The fix moves things and adds wires; it must not change
 * a single connection. Skips without kicad-cli.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, bareJoins, computeNetlist, Engine, genericLibrary, pinLocation, placeCell, type Project, stubFixAll } from "@zhinu/core";
import { diffNets, exportKicadSchematic, parseKicadNetlist, toSimpleNets, type SimpleNet } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const tmp = mkdtempSync(join(tmpdir(), "zhinu-net-wires-"));
const SHEET = "net_wires.kicad_sch";

function writeExport(project: Project): string {
  const dir = mkdtempSync(join(tmp, "export-"));
  for (const [file, text] of Object.entries(exportKicadSchematic(project))) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  writeFileSync(join(dir, `${project.name}.kicad_pro`), JSON.stringify({ meta: { filename: `${project.name}.kicad_pro`, version: 1 } }));
  return join(dir, project.rootFile);
}
function kicadNetlist(sch: string): SimpleNet[] {
  const out = join(tmp, `${Math.random().toString(36).slice(2)}.net`);
  kicadCliSync(["sch", "export", "netlist", "--format", "kicadsexpr", "-o", out, sch]);
  return parseKicadNetlist(readFileSync(out, "utf8"));
}

function design(): Engine {
  let n = 0;
  const p = {
    schemaVersion: 30, name: "net_wires", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { [SHEET]: { file: SHEET, uuid: "00000000-0000-4000-8000-000000000001", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as unknown as Project;
  const e = new Engine(p, { now: () => "2026-11-27T23:00:00Z", newId: () => `00000000-0000-4000-8000-${String(++n + 100).padStart(12, "0")}` });
  const lib = genericLibrary();
  const place = (cell: string, at: { x: number; y: number }, parameters: Record<string, string> = {}) => {
    const c = placeCell(lib, lib.cells[cell]!, { parameters });
    e.dispatch(ben, { type: "libraries.place", args: { sheet: SHEET, libSymbol: c.symbol, at, rotation: 0, fields: c.fields, binding: c.binding } });
  };
  place("Conn_1x", { x: 101.6, y: 76.2 });
  place("R", { x: 152.4, y: 76.2 }, { value: "1k" });
  place("R", { x: 152.4, y: 83.82 }, { value: "2k2" }); // R2.1 straight on R1.2
  const j1 = (pin: string) => pinLocation(e.state, "J1", pin)!.at;
  place("VCC", j1("1"), { value: "+12V" }); // straight on J1.1 (J1's old +12V)
  e.dispatch(ben, { type: "label.add", args: { sheet: SHEET, kind: "local", text: "MID", at: j1("2") } }); // a label on J1.2
  e.dispatch(ben, { type: "label.add", args: { sheet: SHEET, kind: "local", text: "MID", at: pinLocation(e.state, "R1", "2")!.at } });
  place("GND", pinLocation(e.state, "R2", "2")!.at); // GND on a pin pointing down, straight on it
  place("VCC", pinLocation(e.state, "R1", "1")!.at, { value: "+12V" });
  return e;
}

describe.skipIf(!hasKicadCli)("stub wires keep every connection (D0359) vs kicad-cli", () => {
  it("before and after the fix: the same nets in kicad-cli and in Zhinü", () => {
    const e = design();
    const doc = () => e.state.sheets[SHEET]!;
    expect(bareJoins(doc()).length).toBeGreaterThanOrEqual(5);
    const before = kicadNetlist(writeExport(e.state));
    const d0 = diffNets(before, toSimpleNets(computeNetlist(e.state).nets));
    expect(d0.equal, JSON.stringify(d0)).toBe(true);
    e.dispatch(ben, stubFixAll(doc(), SHEET) as never, { why: "stubs" });
    expect(bareJoins(doc())).toEqual([]);
    const after = kicadNetlist(writeExport(e.state));
    const d1 = diffNets(before, after);
    expect(d1.equal, JSON.stringify(d1)).toBe(true);
    const d2 = diffNets(after, toSimpleNets(computeNetlist(e.state).nets));
    expect(d2.equal, JSON.stringify(d2)).toBe(true);
    console.log(`net-wires oracle: ${before.length} nets, ${doc().wires.length} stub wires; kicad-cli before = after = Zhinü`);
  }, 120_000);
});
