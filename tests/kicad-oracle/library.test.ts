/**
 * The generic library against KiCad (D0206, D0208, D0014): a design drawn only
 * from generic cells exports to KiCad, kicad-cli reads it with the same nets
 * as Zhinü and the footprints we named, and every footprint the library names
 * exists in KiCad's installed footprint libraries.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cellPackages, computeNetlist, Engine, genericLibrary, genericVariant, pinLocation, placeCell, type PlaceCellOptions, type Project, SCHEMA_VERSION } from "@zhinu/core";
import { diffNets, exportKicadSchematic, libSymbolKicad, parseKicadNetlist, toSimpleNets } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli } from "./kicad-cli.ts";

const FOOTPRINTS = process.env.KICAD_FOOTPRINT_DIR ?? "/usr/share/kicad/footprints";
let n = 0;
const host = { now: () => "2026-11-24T10:00:00Z", newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` };
const ben = { kind: "human" as const, id: "Ben" };
const SHEET = "gen.kicad_sch";
const empty = (): Project => ({
  schemaVersion: SCHEMA_VERSION, name: "gen", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: { [SHEET]: { file: SHEET, uuid: host.newId(), libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
});

describe("generic library footprints", () => {
  it.skipIf(!existsSync(FOOTPRINTS))("names only footprints that KiCad has", () => {
    const lib = genericLibrary();
    const ids = Object.values(lib.cells).flatMap((c) => Object.values(cellPackages(c)).map((p) => p.footprint));
    for (const pins of [1, 4, 10, 16, 40]) ids.push(...Object.values(cellPackages(genericVariant(lib.cells["Conn_1x"]!, pins))).map((p) => p.footprint));
    const missing = ids.filter((id) => { const [l, f] = id.split(":"); return !existsSync(join(FOOTPRINTS, `${l}.pretty`, `${f}.kicad_mod`)); });
    expect(missing).toEqual([]);
  });

  it.skipIf(!existsSync(FOOTPRINTS))("every symbol pin of every package is a pad of its footprint", () => {
    const lib = genericLibrary();
    const bad: string[] = [];
    for (const c of Object.values(lib.cells)) {
      for (const pkg of Object.keys(cellPackages(c))) {
        const placed = placeCell(lib, c, { package: pkg });
        const [l, f] = placed.fields["Footprint"]!.split(":");
        const pads = new Set([...readFileSync(join(FOOTPRINTS, `${l}.pretty`, `${f}.kicad_mod`), "utf8").matchAll(/\(pad "([^"]*)"/g)].map((m) => m[1]));
        for (const pin of placed.symbol.pins) if (!pads.has(pin.number)) bad.push(`${c.name} ${pkg}: pin ${pin.number} (${pin.name}) has no pad`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe.skipIf(!hasKicadCli)("a design of generic parts → KiCad (D0206)", () => {
  it("kicad-cli reads it with Zhinü's nets and the cells' footprints", () => {
    const lib = genericLibrary();
    const e = new Engine(empty(), host);
    const refs: string[] = [];
    // Every generic cell once, on a grid, plus a 4-pin connector and the op-amp in SOT-23-5.
    const place = (cell: string, opts: PlaceCellOptions, x: number, y: number) => {
      const p = placeCell(lib, lib.cells[cell]!, opts, genericVariant);
      // The crystal goes in without KiCad text: the export writes it from the symbol.
      const kicad = cell === "Crystal" ? {} : { kicad: libSymbolKicad(p.symbol) };
      e.dispatch(ben, { type: "libraries.place", args: { sheet: SHEET, libSymbol: p.symbol, ...kicad, at: { x, y }, fields: p.fields, binding: p.binding } });
      const s = e.state.sheets[SHEET]!.symbols.at(-1)!;
      refs.push(s.fields["Reference"]!);
      return s.fields["Reference"]!;
    };
    const cells = Object.keys(lib.cells);
    cells.forEach((c, i) => place(c, c === "VCC" ? { parameters: { value: "+3V3" } } : {}, 25.4 + (i % 6) * 38.1, 25.4 + Math.floor(i / 6) * 38.1));
    const conn = place("Conn_1x", { pins: 4 }, 25.4, 152.4);
    const u = place("OpAmp", { package: "SOT-23-5" }, 101.6, 152.4);
    const r = refs[cells.indexOf("R")]!, d = refs[cells.indexOf("LED")]!;
    // R pin 2 → LED anode, LED cathode → connector pin 1, connector pin 4 → op-amp output.
    const wire = (a: [string, string], b: [string, string]) => {
      const p = pinLocation(e.state, a[0], a[1])!.at, q = pinLocation(e.state, b[0], b[1])!.at;
      e.dispatch(ben, [{ type: "wire.add", args: { sheet: SHEET, a: p, b: { x: q.x, y: p.y } } }, { type: "wire.add", args: { sheet: SHEET, a: { x: q.x, y: p.y }, b: q } }]);
    };
    wire([r, "2"], [d, "2"]);
    wire([d, "1"], [conn, "1"]);
    wire([conn, "4"], [u, "1"]);

    const dir = mkdtempSync(join(tmpdir(), "zhinu-generic-"));
    for (const [file, text] of Object.entries(exportKicadSchematic(e.state))) writeFileSync(join(dir, file), text);
    const out = join(dir, "gen.net");
    execFileSync("kicad-cli", ["sch", "export", "netlist", "--format", "kicadsexpr", "-o", out, join(dir, SHEET)], { stdio: "pipe" });
    const text = readFileSync(out, "utf8");
    const kicad = parseKicadNetlist(text);
    const zhinu = toSimpleNets(computeNetlist(e.state).nets);
    const diff = diffNets(kicad, zhinu);
    expect(diff.equal, JSON.stringify(diff).slice(0, 2000)).toBe(true);
    expect(zhinu.some((x) => x.nodes.includes(`${r}.2`) && x.nodes.includes(`${d}.2`))).toBe(true);
    expect(zhinu.some((x) => x.nodes.includes(`${conn}.4`) && x.nodes.includes(`${u}.1`))).toBe(true);
    // The footprints the cells chose come out in KiCad's netlist.
    expect(text).toContain('(footprint "Resistor_SMD:R_0603_1608Metric")');
    expect(text).toContain('(footprint "Package_TO_SOT_SMD:SOT-23-5")');
    expect(text).toContain('(footprint "Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical")');
  });
});
