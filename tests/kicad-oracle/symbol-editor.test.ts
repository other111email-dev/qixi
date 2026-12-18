/**
 * Symbols from the symbol editor against KiCad (batch 10 item 8, D0233, D0014): a dual op amp made
 * from a pin table (units A, B and a power unit, placed as U1A, U1B, U1C) and a switch drawn freely
 * with a pin in the middle of its body. They export as symbols kicad-cli reads, with Zhinü's nets,
 * and KiCad's own symbol library reader takes both. TEST DATA parts.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applySymbolEdit, computeNetlist, Engine, type LibPin, type LibSymbol, parsePinTable, pinLocation, type Project, SCHEMA_VERSION, symbolFromPinTable } from "@zhinu/core";
import { diffNets, exportKicadSchematic, libSymbolKicad, parseKicadNetlist, toSimpleNets } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli } from "./kicad-cli.ts";

let n = 0;
const host = { now: () => "2026-11-26T10:00:00Z", newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` };
const ben = { kind: "human" as const, id: "Ben" };
const SHEET = "se.kicad_sch";
const empty = (): Project => ({
  schemaVersion: SCHEMA_VERSION, name: "se", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: { [SHEET]: { file: SHEET, uuid: host.newId(), libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 420, y: 297 } } },
});
const pin = (number: string, name: string, x: number, y: number, angle: number, length = 2.54): LibPin => ({ number, name, type: "passive", at: { x, y }, angle, length, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 1, bodyStyle: 1 });

describe.skipIf(!hasKicadCli)("symbol editor symbols → KiCad (D0233)", () => {
  it("a multi-unit op amp and a drawn switch export with Zhinü's nets", () => {
    const dual = symbolFromPinTable(parsePinTable("1 OUTA output A\n2 -INA input A\n3 +INA input A\n4 V- power\n5 +INB input B\n6 -INB input B\n7 OUTB output B\n8 V+ power"), { name: "TEST-DUAL", libId: "Mine:TEST-DUAL" });
    let sw: LibSymbol = { libId: "Mine:TEST-SW3", fields: { Reference: "SW", Value: "TEST-SW3" }, power: "none", unitCount: 1, pins: [], graphics: [], pinNames: { offset: 0.508, hidden: true }, pinNumbersHidden: false };
    for (const e of [
      { op: "addGraphic" as const, graphic: { kind: "circle" as const, center: { x: -2.54, y: 0 }, radius: 0.508, unit: 0, bodyStyle: 1, width: 0.254, fill: "none" as const } },
      { op: "addGraphic" as const, graphic: { kind: "polyline" as const, pts: [{ x: -2.54, y: 0 }, { x: 2.54, y: 1.905 }], unit: 0, bodyStyle: 1, width: 0.254, fill: "none" as const } },
      { op: "addPin" as const, pin: pin("1", "A", -5.08, 0, 0) },
      { op: "addPin" as const, pin: pin("2", "B", 5.08, 0, 180) },
      // The middle pin: inside the body, a dot (no line).
      { op: "addPin" as const, pin: pin("3", "C", 0, 2.54, 270, 0) },
    ]) sw = applySymbolEdit(sw, e);

    const e = new Engine(empty(), host);
    const place = (lib: LibSymbol, at: { x: number; y: number }, unit: number, reference: string) =>
      e.dispatch(ben, { type: "symbol.place", args: { sheet: SHEET, libSymbol: lib, kicad: libSymbolKicad(lib), at, unit, reference, fields: { Value: lib.fields["Value"]! } } });
    place(dual, { x: 63.5, y: 63.5 }, 1, "U1");
    place(dual, { x: 127, y: 63.5 }, 2, "U1");
    place(dual, { x: 95.25, y: 114.3 }, 3, "U1");
    place(sw, { x: 190.5, y: 63.5 }, 1, "SW1");
    const wire = (x: [string, string], y: [string, string]) => {
      const a = pinLocation(e.state, x[0], x[1])!.at, b = pinLocation(e.state, y[0], y[1])!.at;
      e.dispatch(ben, [{ type: "wire.add", args: { sheet: SHEET, a, b: { x: b.x, y: a.y } } }, { type: "wire.add", args: { sheet: SHEET, a: { x: b.x, y: a.y }, b } }]);
    };
    // OUTA → +INB, OUTB → SW1's middle pin.
    wire(["U1", "1"], ["U1", "5"]);
    wire(["U1", "7"], ["SW1", "3"]);

    const dir = mkdtempSync(join(tmpdir(), "zhinu-symedit-"));
    for (const [file, text] of Object.entries(exportKicadSchematic(e.state))) writeFileSync(join(dir, file), text);
    const out = join(dir, "se.net");
    execFileSync("kicad-cli", ["sch", "export", "netlist", "--format", "kicadsexpr", "-o", out, join(dir, SHEET)], { stdio: "pipe" });
    const text = readFileSync(out, "utf8");
    const diff = diffNets(parseKicadNetlist(text), toSimpleNets(computeNetlist(e.state).nets));
    expect(diff.equal, JSON.stringify(diff).slice(0, 2000)).toBe(true);
    expect(text).toMatch(/\(pin \(num "8"\) \(name "V\+"\) \(type "power_in"\)\)/);

    // KiCad's own symbol library reader takes both.
    for (const s of [dual, sw]) {
      const name = s.libId.split(":")[1]!;
      const f = join(dir, `${name}.kicad_sym`);
      writeFileSync(f, `(kicad_symbol_lib\n\t(version 20241209)\n\t(generator "zhinu")\n\t(generator_version "9.0")\n${libSymbolKicad({ ...s, libId: name })}\n)\n`);
      execFileSync("kicad-cli", ["sym", "export", "svg", "-o", join(dir, `svg-${name}`), f], { stdio: "pipe" });
    }
  });

  // Batch 32 g3 (D0507): a cell's symbol with a pin of length 0 (a square, no stick) and Reference / Name moved. KiCad
  // reads the library and writes it back with its own writer (kicad-cli sym upgrade): the pin keeps length 0, the
  // fields keep their places. TEST DATA.
  it("a length-0 pin and moved fields: KiCad reads them and writes them back the same", () => {
    const sym: LibSymbol = {
      libId: "Mine:TEST-DIV", fields: { Reference: "U", Value: "TEST-DIV" }, power: "none", unitCount: 1, pinNames: { offset: 0.508, hidden: false }, pinNumbersHidden: false,
      graphics: [{ kind: "rect", a: { x: -5.08, y: 5.08 }, b: { x: 5.08, y: -5.08 }, unit: 1, bodyStyle: 1, width: 0.254, fill: "background" }],
      pins: [pin("1", "IN", -7.62, 0, 0), pin("2", "OUT", 7.62, 0, 180), pin("3", "GND", 0, -5.08, 90, 0)],
      fieldAt: { Reference: { at: { x: -5.08, y: 6.35 }, angle: 0, h: "left" }, Value: { at: { x: -5.08, y: -6.35 }, angle: 0, h: "left" } },
    };
    const dir = mkdtempSync(join(tmpdir(), "zhinu-sym32-"));
    const f = join(dir, "TEST-DIV.kicad_sym"), back = join(dir, "back.kicad_sym");
    writeFileSync(f, `(kicad_symbol_lib\n\t(version 20241209)\n\t(generator "zhinu")\n\t(generator_version "9.0")\n${libSymbolKicad({ ...sym, libId: "TEST-DIV" })}\n)\n`);
    execFileSync("kicad-cli", ["sym", "upgrade", "--force", "-o", back, f], { stdio: "pipe" });
    const text = readFileSync(back, "utf8").replace(/\s+/g, " ");
    expect(text).toMatch(/\(property "Reference" "U" \(at -5\.08 6\.35 0\)/);
    expect(text).toMatch(/\(property "Value" "TEST-DIV" \(at -5\.08 -6\.35 0\)/);
    expect(text).toMatch(/\(pin passive line \(at 0 -5\.08 90\) \(length 0\)/);
    execFileSync("kicad-cli", ["sym", "export", "svg", "-o", join(dir, "svg"), f], { stdio: "pipe" });
  });
});
