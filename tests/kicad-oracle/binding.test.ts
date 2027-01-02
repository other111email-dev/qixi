/**
 * A part bound to a real library part, against KiCad (D0214, D0014): generic
 * R1 is bound to the test library's 0603 part (made-up TEST DATA, fixtures/
 * libraries/zhinu-test); kicad-cli reads the export with the same nets as
 * Zhinü, the bound symbol, its footprint, and its MPN / LCSC fields on the
 * component. The JLC BOM (D0180) of footprints carrying those fields (as
 * KiCad's Update PCB from Schematic copies symbol fields to footprints,
 * pcbnew/netlist_reader/board_netlist_updater.cpp BOARD_NETLIST_UPDATER::
 * updateFootprintParameters, 9.0.8) lists the LCSC number.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Board, Footprint } from "@zhinu/board";
import { jlcAssembly } from "@zhinu/board/fab";
import { bindPinCheck, computeNetlist, Engine, genericLibrary, loadLibrary, pinLocation, placeCell, type Project, SCHEMA_VERSION } from "@zhinu/core";
import { atom, child, children, diffNets, exportKicadSchematic, libSymbolKicad, parseKicadNetlist, parseSExpr, toSimpleNets } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli } from "./kicad-cli.ts";

const LIB_DIR = join(import.meta.dirname, "../../fixtures/libraries/zhinu-test");
const readLib = () => {
  const files: Record<string, string> = { "library.json": readFileSync(join(LIB_DIR, "library.json"), "utf8") };
  for (const f of readdirSync(join(LIB_DIR, "cells"))) files[`cells/${f}`] = readFileSync(join(LIB_DIR, "cells", f), "utf8");
  return loadLibrary(files);
};

let n = 0;
const host = { now: () => "2026-11-24T10:00:00Z", newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` };
const ben = { kind: "human" as const, id: "Ben" };
const SHEET = "bind.kicad_sch";
const empty = (): Project => ({
  schemaVersion: SCHEMA_VERSION, name: "bind", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: { [SHEET]: { file: SHEET, uuid: host.newId(), libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
});

/** Component fields of kicad-cli's netlist: ref → { name: value }. */
function netlistFields(text: string): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const c of children(child(parseSExpr(text), "components")!, "comp")) {
    const ref = atom(child(c, "ref")) ?? "";
    const f: Record<string, string> = { Value: atom(child(c, "value")) ?? "", Footprint: atom(child(c, "footprint")) ?? "" };
    const fields = child(c, "fields");
    if (fields) for (const x of children(fields, "field")) f[atom(child(x, "name")) ?? ""] = atom(x, 2) ?? "";
    out[ref] = f;
  }
  return out;
}

describe.skipIf(!hasKicadCli)("a generic part bound to a real one → KiCad (D0214)", () => {
  it("kicad-cli reads the bound symbol, footprint and LCSC number, with Zhinü's nets; the JLC BOM lists it", () => {
    const gen = genericLibrary(), test = readLib();
    const e = new Engine(empty(), host);
    const place = (cell: string, opts: Parameters<typeof placeCell>[2], x: number, y: number) => {
      const p = placeCell(gen, gen.cells[cell]!, opts);
      e.dispatch(ben, { type: "libraries.place", args: { sheet: SHEET, libSymbol: p.symbol, kicad: libSymbolKicad(p.symbol), at: { x, y }, fields: p.fields, binding: p.binding } });
      return e.state.sheets[SHEET]!.symbols.at(-1)!;
    };
    const r = place("R", { parameters: { value: "330" }, package: "0603" }, 50.8, 50.8);
    place("LED", {}, 76.2, 50.8);
    const a = pinLocation(e.state, "R1", "2")!.at, b = pinLocation(e.state, "D1", "2")!.at;
    e.dispatch(ben, [{ type: "wire.add", args: { sheet: SHEET, a, b: { x: b.x, y: a.y } } }, { type: "wire.add", args: { sheet: SHEET, a: { x: b.x, y: a.y }, b } }]);
    const before = toSimpleNets(computeNetlist(e.state).nets);

    // Bind R1 as the session's part.bind does (server part-bind.ts).
    const cell = test.cells["ZT0603-330R"]!;
    const placed = placeCell(test, cell, {});
    const check = bindPinCheck(e.state.sheets[SHEET]!.libSymbols[r.libId]!, placed.symbol);
    expect(check.ok).toBe(true);
    e.dispatch(ben, { type: "libraries.bindPart", args: { uuid: r.uuid, libSymbol: placed.symbol, kicad: libSymbolKicad(placed.symbol), fields: placed.fields, drop: [], pinMap: check.map, binding: placed.binding } });
    expect(toSimpleNets(computeNetlist(e.state).nets)).toEqual(before);

    const dir = mkdtempSync(join(tmpdir(), "zhinu-bind-"));
    for (const [file, text] of Object.entries(exportKicadSchematic(e.state))) writeFileSync(join(dir, file), text);
    const out = join(dir, "bind.net");
    execFileSync("kicad-cli", ["sch", "export", "netlist", "--format", "kicadsexpr", "-o", out, join(dir, SHEET)], { stdio: "pipe" });
    const text = readFileSync(out, "utf8");
    const diff = diffNets(parseKicadNetlist(text), toSimpleNets(computeNetlist(e.state).nets));
    expect(diff.equal, JSON.stringify(diff).slice(0, 2000)).toBe(true);
    expect(text).toMatch(/\(libsource \(lib "Zhinu_Test"\) \(part "ZT0603-330R"\)/);
    const fields = netlistFields(text);
    expect(fields["R1"]).toMatchObject({ Value: "330", Footprint: "Resistor_SMD:R_0603_1608Metric", MPN: "ZT0603-330R", LCSC: "C0000330" });
    expect(fields["D1"]!["LCSC"]).toBeUndefined();

    // Footprints with the components' fields, as Update PCB from Schematic gives them; one pad each is enough for the BOM.
    const fp = (ref: string): Footprint => ({
      id: ref, refdes: ref, value: fields[ref]!["Value"]!, libId: fields[ref]!["Footprint"]!, fields: fields[ref]!, at: { x: 10, y: 10 }, rotation: 0, side: "top",
      pads: [{ number: "1", at: { x: 10, y: 10 }, rotation: 0, shape: "rect", size: { x: 0.8, y: 0.9 }, kind: "smd", layers: ["F.Cu"], net: "" } as never],
      graphics: [], models: [], dnp: false, testPoint: false, mount: "smd",
    });
    const jlc = jlcAssembly({ footprints: Object.keys(fields).map(fp) } as unknown as Board);
    const line = jlc.bom.find((l) => l.designators.includes("R1"))!;
    expect(line).toMatchObject({ lcsc: "C0000330", footprint: "R_0603_1608Metric" });
    expect(jlc.noLcsc).toEqual(["D1"]);
  });
});
