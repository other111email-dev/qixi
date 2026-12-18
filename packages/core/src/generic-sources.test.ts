/**
 * Batch 33 g1 (D0511): the generic sources, controlled sources, battery, fuse styles and the switch with
 * poles × throws × form; their pins where KiCad 9.0.8's own symbols have them (so `libraries.setStyle adopt`
 * turns those into these cells); and the SPICE lines the switch, controlled sources and battery get with no
 * Sim fields.
 */
import { describe, expect, it } from "vitest";
import { buildSpice, toSpiceValue } from "./spice.ts";
import { Engine, type Host } from "./engine.ts";
import { genericLibrary, onGrid, parametricCell, parametricGenerated, switchPins, switchPosition, switchShape } from "./generic-library.ts";
import { genericSimElement, parseSwitching } from "./generic-sim.ts";
import { librariesOf, placeCell } from "./library.ts";
import type { LibPin, LibSymbol, Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { styledSymbol } from "./symbol-style.ts";
import { parseValue } from "./debug-sim.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const SHEET = "root.kicad_sch";
const cells = genericLibrary().cells;

function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-12-12T01:00:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}
function project(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { [SHEET]: { file: SHEET, uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
}
const place = (e: Engine, cell: string, at: { x: number; y: number }, parameters: Record<string, string> = {}) => {
  const c = parametricCell(cells[cell]!, parameters);
  const p = placeCell(genericLibrary(), c, { parameters });
  return e.dispatch(ben, { type: "libraries.place", args: { sheet: SHEET, libSymbol: p.symbol, at, rotation: 0, fields: p.fields, binding: p.binding } }).created[0]!;
};
const sym = (e: Engine, uuid: string) => e.state.sheets[SHEET]!.symbols.find((s) => s.uuid === uuid)!;
/** A KiCad library symbol with just its pins (number, x, y, angle), as KiCad 9.0.8's libraries have them. */
const kicad = (libId: string, pins: [string, number, number, number][], fields: Record<string, string> = {}): LibSymbol => ({
  libId, fields: { Reference: "X", Value: libId.split(":")[1]!, ...fields }, power: "none", unitCount: 1, pinNames: { offset: 0, hidden: true }, pinNumbersHidden: true,
  pins: pins.map(([number, x, y, angle]): LibPin => ({ number, name: "~", type: "passive", at: { x, y }, angle, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 })),
  graphics: [],
});
const at = (pin: LibPin) => `${pin.number}@${pin.at.x},${pin.at.y}`;

describe("generic sources, battery, switch (D0511)", () => {
  it("are in the generic library, every pin on the 50 mil grid, the IEC drawing with the same pins", () => {
    for (const name of ["V", "I", "Controlled", "Battery", "Switch", "Fuse"]) {
      const c = cells[name]!;
      expect(c, name).toBeTruthy();
      expect(c.symbol.pins.every((p) => onGrid(p.at)), name).toBe(true);
    }
    for (const name of ["V", "I", "Fuse", "Switch"]) expect(cells[name]!.styles?.["iec"], name).toBeTruthy();
    // Drawn the same both ways (FITTED, D0511): the controlled sources and the battery have no IEC drawing.
    expect(cells["Controlled"]!.styles?.["iec"]).toBeUndefined();
    expect(cells["Battery"]!.styles?.["iec"]).toBeUndefined();
    expect(styledSymbol(cells["V"]!, "iec").libId).toBe("Zhinu_Generic:V_IEC");
  });

  it("the switch: poles × throws pins, numbered pole by pole, drawn for its inputs by the generator", () => {
    for (const [poles, throws] of [[1, 1], [1, 2], [2, 2], [1, 4], [3, 3], [4, 12]] as const) {
      const g = parametricGenerated(cells["Switch"]!, { poles: String(poles), throws: String(throws), form: "toggle" })!;
      expect(g.provenance.generator).toBe("zhinu.generic-symbol");
      const pins = g.output.symbol.pins;
      expect(pins.length).toBe(poles * (throws + 1));
      expect(new Set(pins.map((p) => p.number)).size).toBe(pins.length);
      expect(pins.every((p) => onGrid(p.at))).toBe(true);
      // The IEC drawing keeps the pins.
      expect(styledSymbol(g.output, "iec").pins).toEqual(pins);
      // Each pole's common on the left, its throws on the right.
      for (let p = 1; p <= poles; p++) {
        const n = switchPins(switchShape({ poles: String(poles), throws: String(throws) }), p);
        expect(pins.find((x) => x.number === n.common)!.at.x).toBe(-5.08);
        for (const t of n.throws) expect(pins.find((x) => x.number === t)!.at.x).toBe(5.08);
      }
    }
    // The same inputs give the same cell (cached), another form another drawing.
    const a = parametricCell(cells["Switch"]!, { poles: "1", throws: "1", form: "push-no" });
    expect(a.symbol.libId).toBe("Zhinu_Generic:SW_1P1T_PUSH_NO");
    expect(a.parameters["value"]!.default).toBe("SW_Push");
    expect(a.parameters["position"]!.choices).toEqual(["released", "pressed"]);
    expect(parametricCell(cells["Switch"]!, { throws: "3" }).parameters["position"]!.choices).toEqual(["1", "2", "3", "off"]);
  });

  it("positions: rest, words and throws; push NC rests closed", () => {
    const spst = switchShape({ poles: "1", throws: "1", form: "toggle" });
    expect(switchPosition(spst, "")).toBe(0);
    expect(switchPosition(spst, "closed")).toBe(1);
    expect(switchPosition(spst, "3")).toBeUndefined();
    const nc = switchShape({ throws: "1", form: "push-nc" });
    expect(switchPosition(nc, "released")).toBe(1);
    expect(switchPosition(nc, "pressed")).toBe(0);
    const rot = switchShape({ throws: "4", form: "rotary" });
    expect(switchPosition(rot, "throw 3")).toBe(3);
    expect(switchPosition(rot, "off")).toBe(0);
    expect(parseSwitching(rot, "2 at 1ms, 4 at 3m; break 10u", (t) => parseValue(t))).toMatchObject({ events: [{ to: 2 }, { to: 4 }] });
    const sw = parseSwitching(rot, "2 at 1ms, 4 at 3m; break 10u", (t) => parseValue(t)) as { events: { at: number }[]; brk: number };
    expect(sw.events[0]!.at).toBeCloseTo(1e-3, 12);
    expect(sw.brk).toBeCloseTo(1e-5, 12);
    expect(parseSwitching(rot, "2 at 3m, 1 at 1m", (t) => parseValue(t))).toMatch(/go up/);
    expect(parseSwitching(rot, "7 at 1m", (t) => parseValue(t))).toMatch(/isn't a position/);
  });

  it("a source's value follows its waveform; the controlled source's drawing its type", () => {
    expect(parametricCell(cells["V"]!, { waveform: "sine" }).parameters["value"]!.default).toBe("SIN(0 1 1k)");
    expect(parametricCell(cells["I"]!, { waveform: "pulse" }).parameters["value"]!.default).toMatch(/^PULSE\(0 1m/);
    expect(parametricCell(cells["Controlled"]!, { type: "H" }).symbol.libId).toBe("Zhinu_Generic:Controlled_H");
    expect(parametricCell(cells["Controlled"]!, { type: "H" }).symbol.pins.map((p) => p.name)).toEqual(["+", "-", "in", "out"]);
    expect(parametricCell(cells["Battery"]!, { cells: "several" }).symbol.libId).toBe("Zhinu_Generic:Battery");
  });

  it("pins where KiCad 9.0.8's symbols have them (Simulation_SPICE VDC / ESOURCE, Device Battery, Switch SW_SPST / SW_SPDT / SW_Push)", () => {
    const same = (a: LibPin[], b: LibPin[]) => expect(a.map(at).sort()).toEqual(b.map(at).sort());
    const vdc = kicad("Simulation_SPICE:VDC", [["1", 0, 5.08, 270], ["2", 0, -5.08, 90]]);
    same(cells["V"]!.symbol.pins, vdc.pins);
    same(cells["I"]!.symbol.pins, vdc.pins);
    same(cells["Controlled"]!.symbol.pins, kicad("Simulation_SPICE:ESOURCE", [["1", 0, 5.08, 270], ["2", 0, -5.08, 90], ["3", -5.08, 5.08, 270], ["4", -5.08, -5.08, 90]]).pins);
    same(parametricCell(cells["Battery"]!, { cells: "several" }).symbol.pins, vdc.pins);
    same(parametricCell(cells["Switch"]!, { throws: "1" }).symbol.pins, kicad("Switch:SW_SPST", [["1", -5.08, 0, 0], ["2", 5.08, 0, 180]]).pins);
    same(parametricCell(cells["Switch"]!, { throws: "2" }).symbol.pins, kicad("Switch:SW_SPDT", [["2", -5.08, 0, 0], ["1", 5.08, 2.54, 180], ["3", 5.08, -2.54, 180]]).pins);
    same(parametricCell(cells["Switch"]!, { form: "push-no" }).symbol.pins, cells["SW_Push"]!.symbol.pins);
  });

  it("adopt: KiCad's VDC, VSIN, ESOURCE and SW_SPDT become the generic cells, drawn the generic way, their Sim fields kept", () => {
    const e = new Engine(project(), host());
    const put = (lib: LibSymbol, x: number, fields: Record<string, string>) => e.dispatch(ben, { type: "symbol.place", args: { sheet: SHEET, libSymbol: lib, at: { x, y: 50.8 }, rotation: 0, fields } }).created[0]!;
    const v = put(kicad("Simulation_SPICE:VDC", [["1", 0, 5.08, 270], ["2", 0, -5.08, 90]]), 25.4, { Reference: "V1", Value: "5", "Sim.Device": "V", "Sim.Type": "DC", "Sim.Pins": "1=+ 2=-" });
    const s = put(kicad("Simulation_SPICE:VSIN", [["1", 0, 5.08, 270], ["2", 0, -5.08, 90]]), 50.8, { Reference: "V2", Value: "VSIN", "Sim.Device": "V", "Sim.Type": "SIN", "Sim.Params": "dc=0 ampl=1 f=1k" });
    const es = put(kicad("Simulation_SPICE:ESOURCE", [["1", 0, 5.08, 270], ["2", 0, -5.08, 90], ["3", -5.08, 5.08, 270], ["4", -5.08, -5.08, 90]]), 76.2, { Reference: "E1", Value: "ESOURCE", "Sim.Device": "SPICE", "Sim.Params": "type=\"E\" model=\"1\"" });
    const sw = put(kicad("Switch:SW_SPDT", [["2", -5.08, 0, 0], ["1", 5.08, 2.54, 180], ["3", 5.08, -2.54, 180]]), 101.6, { Reference: "SW1", Value: "SW_SPDT" });
    e.dispatch(ben, { type: "libraries.setStyle", args: { style: { symbols: "ansi" }, adopt: true } });
    const b = librariesOf(e.state).bindings;
    expect(sym(e, v).libId).toBe("Zhinu_Generic:V");
    expect(b[v]).toMatchObject({ library: "generic", cell: "V", parameters: { waveform: "dc", value: "5" } });
    expect(sym(e, s).libId).toBe("Zhinu_Generic:V");
    expect(b[s]!.parameters["waveform"]).toBe("sine");
    expect(sym(e, s).fields["Sim.Type"]).toBe("SIN");
    expect(sym(e, es).libId).toBe("Zhinu_Generic:Controlled_E");
    expect(sym(e, sw).libId).toBe("Zhinu_Generic:SW_1P2T_TOGGLE");
    expect(b[sw]).toMatchObject({ cell: "Switch", parameters: { poles: "1", throws: "2", form: "toggle" } });
    // IEC: the adopted parts redraw, pins unchanged.
    e.dispatch(ben, { type: "libraries.setStyle", args: { style: { symbols: "iec" } } });
    expect(sym(e, v).libId).toBe("Zhinu_Generic:V_IEC");
    expect(sym(e, sw).libId).toBe("Zhinu_Generic:SW_1P2T_TOGGLE_IEC");
    // The VSIN keeps simulating from its own Sim fields.
    const deck = buildSpice(e.state).text;
    expect(deck).toMatch(/^VX2 \S+ \S+ DC 0 SIN\( 0 1 1k \)$/m);
  });

  it("SPICE with no Sim fields: the switch's S elements and timed controls, E and F, the battery, the fuse", () => {
    const e = new Engine(project(), host());
    const sw = place(e, "Switch", { x: 50.8, y: 50.8 }, { poles: "1", throws: "2", form: "toggle" });
    e.dispatch(ben, { type: "symbol.setField", args: { uuid: sw, name: "Switching", value: "2 at 1ms" } });
    place(e, "Controlled", { x: 101.6, y: 50.8 }, { type: "E", value: "10" });
    place(e, "Controlled", { x: 127, y: 50.8 }, { type: "F", value: "100" });
    place(e, "Battery", { x: 152.4, y: 50.8 }, { value: "9V", r: "0.5" });
    place(e, "Fuse", { x: 177.8, y: 50.8 });
    const n = buildSpice(e.state);
    expect(n.missing).toEqual([]);
    const t = n.text;
    expect(t).toMatch(/^\.model __SW1_sw SW\(vt=0\.5 vh=0 ron=10m roff=1G\)$/m);
    // Throw 1 (pin 1) on until 1 ms, throw 2 (pin 3) on 1 µs later: break before make.
    expect(t).toMatch(/^V__SW1_1_1 __SW1_c1_1 0 PWL\(0 1 0\.001 1 0\.001000001 0\)$/m);
    expect(t).toMatch(/^V__SW1_1_2 __SW1_c1_2 0 PWL\(0 0 0\.001001 0 0\.001001001 1\)$/m);
    // Pole 1's common is pin 2, its throws pins 1 and 3 (KiCad's SW_SPDT).
    expect(t).toMatch(/^SSW1_1_1 unconnected-_SW1-Pad2_ unconnected-_SW1-Pad1_ __SW1_c1_1 0 __SW1_sw$/m);
    expect(t).toMatch(/^E1 unconnected-_E1-\+-Pad1_ unconnected-_E1---Pad2_ unconnected-_E1-C\+-Pad3_ unconnected-_E1-C--Pad4_ 10$/m);
    expect(t).toMatch(/^V__F1 unconnected-_F1-in-Pad3_ unconnected-_F1-out-Pad4_ 0$/m);
    expect(t).toMatch(/^F1 unconnected-_F1-\+-Pad1_ unconnected-_F1---Pad2_ V__F1 100$/m);
    expect(t).toMatch(/^VBT1 __BT1_int unconnected-_BT1---Pad2_ DC 9$/m);
    expect(t).toMatch(/^R__BT1 unconnected-_BT1-\+-Pad1_ __BT1_int 0\.5$/m);
    expect(t).toMatch(/^RF2 unconnected-_F2-Pad1_ unconnected-_F2-Pad2_ 0\.1$/m);
    // A position the switch doesn't have says so (an unconnected part is left out quietly, so asked directly).
    const binding = librariesOf(e.state).bindings[sw]!;
    const ask = (fields: Record<string, string>) => genericSimElement({ ref: "SW1", binding, fields, node: () => "n", toSpiceValue }, String, (t) => parseValue(t));
    expect(ask({ Position: "5" })).toMatch(/isn't a position of this switch/);
    expect(ask({ Position: "2", Switching: "1 at 2ms, 2 at 1ms" })).toMatch(/times must go up/);
    expect(ask({ Position: "off" })).toMatchObject({ model: "switch 1P2T, open" });
  });
});
