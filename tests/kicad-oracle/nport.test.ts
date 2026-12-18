/**
 * The n-port block against KiCad (D0212, D0014): blocks of several layouts (all left; 4 left +
 * 4 right; 2 top, 4 left, 5 right; 40 pins) export as symbols kicad-cli reads, with the same nets
 * as Zhinü, their pin names and types, and its own symbol library reader accepts them.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computeNetlist, Engine, genericLibrary, genericVariant, nportFromParameters, nportPinMap, pinLocation, placeCell, type Project, SCHEMA_VERSION } from "@zhinu/core";
import { diffNets, exportKicadSchematic, libSymbolKicad, parseKicadNetlist, toSimpleNets } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli } from "./kicad-cli.ts";

let n = 0;
const host = { now: () => "2026-11-24T10:00:00Z", newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` };
const ben = { kind: "human" as const, id: "Ben" };
const SHEET = "np.kicad_sch";
const empty = (): Project => ({
  schemaVersion: SCHEMA_VERSION, name: "np", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: { [SHEET]: { file: SHEET, uuid: host.newId(), libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 420, y: 297 } } },
});

const LAYOUTS: [string, string][] = [
  ["all-left", "left: A, B, C"],
  ["four-four", "left: IN1:input, IN2:input, IN3:input, IN4:input; right: OUT1:output, OUT2:output, OUT3:output, OUT4:output"],
  ["mixed", "top: VIN:power_in, EN:input; left: A, B, C, D; right: Q1:output, Q2:output, Q3:output, Q4:output, Q5:output; bottom: GND:power_in"],
  ["forty", "40"],
];

describe.skipIf(!hasKicadCli)("n-port blocks → KiCad (D0212)", () => {
  it("kicad-cli reads every layout's symbol with Zhinü's nets and pin names", () => {
    const lib = genericLibrary();
    const e = new Engine(empty(), host);
    const refs: string[] = [];
    LAYOUTS.forEach(([name, ports], i) => {
      const cell = nportFromParameters({ ports, value: name });
      const p = placeCell(lib, cell, { parameters: { ports, value: name } }, genericVariant);
      e.dispatch(ben, { type: "libraries.place", args: { sheet: SHEET, libSymbol: p.symbol, kicad: libSymbolKicad(p.symbol), at: { x: 63.5 + i * 88.9, y: 76.2 + (i === 3 ? 76.2 : 0) }, fields: p.fields, binding: p.binding } });
      refs.push(e.state.sheets[SHEET]!.symbols.at(-1)!.fields["Reference"]!);
    });
    const [a, b, c] = refs as [string, string, string];
    const wire = (x: [string, string], y: [string, string]) => {
      const p = pinLocation(e.state, x[0], x[1])!.at, q = pinLocation(e.state, y[0], y[1])!.at;
      e.dispatch(ben, [{ type: "wire.add", args: { sheet: SHEET, a: p, b: { x: q.x, y: p.y } } }, { type: "wire.add", args: { sheet: SHEET, a: { x: q.x, y: p.y }, b: q } }]);
    };
    // A's C → B's IN1; B's OUT4 → the mixed block's A.
    wire([a, "3"], [b, "1"]);
    wire([b, "8"], [c, "3"]);

    const dir = mkdtempSync(join(tmpdir(), "zhinu-nport-"));
    for (const [file, text] of Object.entries(exportKicadSchematic(e.state))) writeFileSync(join(dir, file), text);
    const out = join(dir, "np.net");
    execFileSync("kicad-cli", ["sch", "export", "netlist", "--format", "kicadsexpr", "-o", out, join(dir, SHEET)], { stdio: "pipe" });
    const text = readFileSync(out, "utf8");
    const diff = diffNets(parseKicadNetlist(text), toSimpleNets(computeNetlist(e.state).nets));
    expect(diff.equal, JSON.stringify(diff).slice(0, 2000)).toBe(true);
    // KiCad kept the pin names and types we gave.
    expect(text).toMatch(/\(pin \(num "1"\) \(name "VIN"\) \(type "power_in"\)\)/);
    expect(text).toMatch(/\(pin \(num "5"\) \(name "Q1"\) \(type "output"\)\)|\(pin \(num "7"\) \(name "Q1"\) \(type "output"\)\)/);

    // KiCad's own symbol library reader takes each block as a library symbol.
    for (const [name, ports] of LAYOUTS) {
      const sym = nportFromParameters({ ports, value: name }).symbol;
      const libText = `(kicad_symbol_lib\n\t(version 20241209)\n\t(generator "zhinu")\n\t(generator_version "9.0")\n${libSymbolKicad({ ...sym, libId: sym.libId.split(":")[1]! })}\n)\n`;
      const f = join(dir, `${name}.kicad_sym`);
      writeFileSync(f, libText);
      execFileSync("kicad-cli", ["sym", "export", "svg", "-o", join(dir, `svg-${name}`), f], { stdio: "pipe" });
    }
  });

  // Batch 10 item 7 (D0232): a block edited after placing (a pin renamed, one added, one removed) still exports with Zhinü's nets.
  it("a block whose pins were edited after wiring exports with the same nets as Zhinü", () => {
    const lib = genericLibrary();
    const e = new Engine(empty(), host);
    const ports = "left: VIN:power_in, EN:input; right: VOUT:power_out; bottom: GND:power_in";
    const p0 = placeCell(lib, nportFromParameters({ ports, value: "buck" }), { parameters: { ports, value: "buck" } }, genericVariant);
    e.dispatch(ben, { type: "libraries.place", args: { sheet: SHEET, libSymbol: p0.symbol, kicad: libSymbolKicad(p0.symbol), at: { x: 101.6, y: 76.2 }, fields: p0.fields, binding: p0.binding } });
    const r0 = placeCell(lib, lib.cells["R"]!, { parameters: { value: "10k" } }, genericVariant);
    e.dispatch(ben, { type: "libraries.place", args: { sheet: SHEET, libSymbol: r0.symbol, kicad: libSymbolKicad(r0.symbol), at: { x: 152.4, y: 76.2 }, fields: r0.fields, binding: r0.binding } });
    const [u, r] = e.state.sheets[SHEET]!.symbols.map((x) => x.fields["Reference"]!) as [string, string];
    const wire = (x: [string, string], y: [string, string]) => {
      const a = pinLocation(e.state, x[0], x[1])!.at, b = pinLocation(e.state, y[0], y[1])!.at;
      e.dispatch(ben, [{ type: "wire.add", args: { sheet: SHEET, a, b: { x: b.x, y: a.y } } }, { type: "wire.add", args: { sheet: SHEET, a: { x: b.x, y: a.y }, b } }]);
    };
    wire([u, "3"], [r, "1"]);
    const sym = e.state.sheets[SHEET]!.symbols[0]!;
    const oldLib = e.state.sheets[SHEET]!.libSymbols[sym.libId]!;
    const rows = [{ name: "VIN", side: "left" as const, was: "1" }, { name: "ENABLE", side: "left" as const, was: "2" }, { name: "PG", side: "right" as const }, { name: "VOUT", side: "right" as const, was: "3" }, { name: "GND", side: "bottom" as const, was: "4" }];
    const nextPorts = "left: VIN:power_in, ENABLE:input; right: PG:open_collector, VOUT:power_out; bottom: GND:power_in";
    const p1 = placeCell(lib, nportFromParameters({ ports: nextPorts, value: "buck" }), { parameters: { ports: nextPorts, value: "buck" } }, genericVariant);
    const { map } = nportPinMap(oldLib.pins, rows);
    e.dispatch(ben, { type: "libraries.updatePart", args: { uuid: sym.uuid, libSymbol: p1.symbol, kicad: libSymbolKicad(p1.symbol), fields: p1.fields, drop: [], pinMap: map, binding: p1.binding } });
    // VOUT is pin 4 now and still on R1.1.
    const net = computeNetlist(e.state).nets.find((n) => n.nodes.some((x) => x.ref === r && x.pin === "1"))!;
    expect(net.nodes.map((x) => `${x.ref}.${x.pin}${x.pinName ? ` ${x.pinName}` : ""}`).sort()).toEqual([`${r}.1`, `${u}.4 VOUT`].sort());

    const dir = mkdtempSync(join(tmpdir(), "zhinu-nport-edit-"));
    for (const [file, text] of Object.entries(exportKicadSchematic(e.state))) writeFileSync(join(dir, file), text);
    const out = join(dir, "np.net");
    execFileSync("kicad-cli", ["sch", "export", "netlist", "--format", "kicadsexpr", "-o", out, join(dir, SHEET)], { stdio: "pipe" });
    const text = readFileSync(out, "utf8");
    const diff = diffNets(parseKicadNetlist(text), toSimpleNets(computeNetlist(e.state).nets));
    expect(diff.equal, JSON.stringify(diff).slice(0, 2000)).toBe(true);
    expect(text).toMatch(/\(pin \(num "2"\) \(name "ENABLE"\) \(type "input"\)\)/);
  });
});
