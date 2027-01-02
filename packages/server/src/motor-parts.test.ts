/** The motor and the driver chip made for the shared library (Q0150): its own rules, and what they are once placed. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Actor, boundPinPoints, buildSpice, driverPins, DRV8833, driverSubckt, Engine, genericLibrary, isDcMotor, loadLibrary, motorConstants, motorData, placeCell, type Project } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { motorParts, partFiles } from "../../../scripts/motor-parts/share.ts";
import { checkLibrary, type LibraryEntry } from "./shared-library/rules.mjs";

const readme = readFileSync(join(import.meta.dirname, "../../../fixtures/shared-library/parts/README.md"), "utf8");
const all = (sum?: string): Record<string, string> => ({ "README.md": readme, ...Object.assign({}, ...motorParts().map((p) => partFiles(p, sum))) });
const entries = (files: Record<string, string>): LibraryEntry[] => Object.entries(files).map(([path, text]) => ({ path, type: "file", size: Buffer.byteLength(text), read: () => Buffer.from(text) }));

describe("the shared motor and driver", () => {
  // Datasheet schema 5 (Q0583) asks a new part for more than schema 4 did: how many pages its source has, and what it says of
  // RoHS. Both parts were read as web pages and nobody noted either; they aren't shared yet, and can't be until someone does.
  it("lack the checksum of a file that nobody kept, the number of its pages and a word on RoHS", () => {
    const pages = "source s1 doesn't say how many pages it has", rohs = 'says nothing about RoHS: a claim rohs with what the page states, or "not stated"';
    const says = (sum?: string) => checkLibrary(entries(all(sum))).problems.map((p) => p.message);
    expect(says()).toEqual(motorParts().flatMap(() => ["source s1 has no sha256 of the file that was read", pages, rohs]));
    expect(says("0".repeat(64))).toEqual(motorParts().flatMap(() => [pages, rohs]));
  });

  it("the motor brings its numbers and their source when placed, and blank ones stay blank", () => {
    const lib = loadLibrary(all()), put = placeCell(lib, lib.cells["Pololu-1098"]!);
    expect(isDcMotor({ libId: put.symbol.libId, fields: put.fields }, put.symbol.pins.length)).toBe(true);
    const { data, wrong } = motorData(put.fields);
    expect(wrong).toEqual([]);
    expect("is" in motorConstants(data)).toBe(true);
    expect([data.volts, data.idle, data.stall, data.gear, data.rotor, data.inductance]).toEqual([6, 0.04, 0.36, 51.45, undefined, undefined]);
    expect([put.fields["No-load speed"], put.fields["No-load current"]]).toEqual(["270 rpm (typical ±20 %)", "0.04 A (typical ±50 %)"]);
    expect(put.fields["Stall torque"]).toBe("0.44 kg·cm (theoretical)");
    expect(put.fields["Figures from"]).toMatch(/pololu\.com\/product\/1098\/specs, read 2026-12-28/);
  });

  it("the generic motor is an empty form that says what it lacks", () => {
    const put = placeCell({ name: "generic" }, genericLibrary().cells["Motor"]!);
    expect(isDcMotor({ libId: put.symbol.libId, fields: put.fields }, put.symbol.pins.length)).toBe(true);
    expect(motorConstants(motorData(put.fields).data)).toEqual({ why: "rated voltage, no-load speed, no-load current, stall current, stall torque aren't given" });
  });

  it("the chip's pins are all known to its model", () => {
    const c = motorParts()[1]!.cell, roles = driverPins(DRV8833, c.symbol.pins)!;
    expect(Object.keys(roles).sort()).toEqual(["Ain1", "Ain2", "Aout1", "Aout2", "Asense", "Bin1", "Bin2", "Bout1", "Bout2", "Bsense", "gnd", "sleep", "vm"]);
    expect(roles["gnd"]).toEqual(["13", "17"]);
    expect(new Set(c.symbol.pins.map((p) => p.number)).size).toBe(17);
  });

  it("the chip's sense resistor sets the current limit in full SPICE", () => {
    const ben: Actor = { kind: "human", id: "Ben" }, SHEET = "root.kicad_sch";
    let n = 0;
    const blank: Project = {
      schemaVersion: 32, name: "t", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
      sheets: { [SHEET]: { file: SHEET, uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
    };
    const e = new Engine(blank, { now: () => "2026-12-28T00:00:00Z", newId: () => `id-${++n}` });
    const put = (p: ReturnType<typeof placeCell>, x: number, nets: Record<string, string>) => {
      const uuid = e.dispatch(ben, { type: "libraries.place", args: { sheet: SHEET, libSymbol: p.symbol, at: { x, y: 101.6 }, rotation: 0, fields: p.fields, binding: p.binding } }).created[0]!;
      const at = boundPinPoints(e.state.sheets[SHEET]!.symbols.find((s) => s.uuid === uuid)!, p.symbol);
      for (const [pin, text] of Object.entries(nets)) e.dispatch(ben, { type: "label.add", args: { sheet: SHEET, at: at.get(pin)!, text, kind: "global" } });
    };
    const lib = loadLibrary(all()), chip = motorParts()[1]!.cell, roles = driverPins(DRV8833, chip.symbol.pins)!;
    put(placeCell(lib, lib.cells[chip.name]!), 76.2, { [roles["vm"]![0]!]: "VM", [roles["gnd"]![0]!]: "GND", [roles["Asense"]![0]!]: "SENSE" });
    const parts = genericLibrary();
    put(placeCell({ name: "generic" }, parts.cells["R"]!, { parameters: { value: "500m" } }), 152.4, { 1: "SENSE", 2: "GND" });
    const spice = buildSpice(e.state), u = spice.elements.find((x) => x.model.startsWith("DRV8833"))!;
    expect(spice.elements.find((x) => x.ref === "R1")!.lines[0]).toMatch(/ (500m|0\.5)$/);
    // 0.2 V over 0.5 Ω, the same as the model made for a limit of 0.4 A.
    const limited = driverSubckt("X", { model: "DRV8833", pins: {}, has: { sleep: true, sense: true }, limits: { A: 0.4 } }), free = driverSubckt("X", { model: "DRV8833", pins: {}, has: { sleep: true, sense: true }, limits: {} });
    const own = limited.split("\n").filter((l) => !free.split("\n").includes(l) && !l.startsWith(".subckt"));
    expect(own.length).toBeGreaterThan(0);
    for (const l of own) expect(u.defs!.join("\n")).toContain(l);
  });
});
