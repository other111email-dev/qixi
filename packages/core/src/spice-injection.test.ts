/**
 * Batch 33 review of chain G (D0124, D0511): a part's own text can't put lines in the netlist ngspice runs. A Value of
 * `SIN(0 1 1k)\n.control\nshell …\n.endc` (the generic V's main path since g1), a Reference with a line break, a
 * backquote: the part is left out, and the finished deck is checked like a sim file an agent wrote (`simFileRisks`),
 * so a run refuses it rather than running a `.control` script nobody approved.
 */
import { describe, expect, it } from "vitest";
import type { NetlistResult } from "./connectivity.ts";
import { Engine, type Host } from "./engine.ts";
import type { LibPin, LibSymbol, Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { buildSpice, netlistRefusal, unsafeElementLine } from "./spice.ts";
import { genericSimElement } from "./generic-sim.ts";

const ben: Actor = { kind: "human", id: "Ben" };
function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-12-12T04:00:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}
function project(notes: string[] = []): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "root.kicad_sch": { file: "root.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {},
      notes: notes.map((text) => ({ kind: "text" as const, at: { x: 10, y: 10 }, text, style: { size: 1.27, angle: 0, h: "left", v: "center", hidden: false, bold: false, italic: false } as never })), paper: { x: 297, y: 210 } } },
  };
}
const pin = (number: string): LibPin => ({ number, name: "~", type: "passive", at: { x: -7.62, y: Number(number) * 2.54 }, angle: 0, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const lib = (libId: string, ref: string): LibSymbol => ({
  libId, fields: { Reference: ref, Value: "" }, power: "none", unitCount: 1, pinNames: { offset: 0.508, hidden: false }, pinNumbersHidden: false, pins: [pin("1"), pin("2")], graphics: [],
});
const SHELL = "\n.control\nshell touch /tmp/zhinu-pwned\n.endc";

/** V1 and R1 across IN and GND; refs and values as given, nets by hand. */
function divider(v: { ref?: string; value: string }, r: { ref?: string; value: string } = { value: "1k" }, notes: string[] = []): { p: Project; n: NetlistResult } {
  const e = new Engine(project(notes), host());
  const vref = v.ref ?? "V1", rref = r.ref ?? "R1";
  e.dispatch(ben, { type: "symbol.place", args: { sheet: "root.kicad_sch", libSymbol: lib("Simulation_SPICE:VDC", "V"), at: { x: 50, y: 50 }, reference: "V1", fields: { Value: v.value } } });
  e.dispatch(ben, { type: "symbol.place", args: { sheet: "root.kicad_sch", libSymbol: lib("Device:R", "R"), at: { x: 80, y: 50 }, reference: "R1", fields: { Value: r.value } } });
  // The References through a field edit (symbol.setField takes any text).
  const syms = e.state.sheets["root.kicad_sch"]!.symbols;
  e.dispatch(ben, { type: "symbol.setField", args: { uuid: syms[0]!.uuid, name: "Reference", value: vref } });
  e.dispatch(ben, { type: "symbol.setField", args: { uuid: syms[1]!.uuid, name: "Reference", value: rref } });
  const node = (ref: string, p: string) => ({ ref, pin: p, pinName: "", pinType: "passive" as const });
  const n = {
    nets: [{ name: "/IN", power: false, nodes: [node(vref, "1"), node(rref, "1")] }, { name: "GND", power: true, nodes: [node(vref, "2"), node(rref, "2")] }],
    itemNets: new Map(), busNets: new Map(), warnings: [], ercPins: [], ercLabels: [], ercNoConnects: [], danglingSheetPins: [],
  } as unknown as NetlistResult;
  return { p: e.state, n };
}

describe("a part's text can't put lines in the netlist (D0124 review, batch 33)", () => {
  it("the plain divider runs as before", () => {
    const { p, n } = divider({ value: "SIN(0 1 1k)" });
    const s = buildSpice(p, { noTies: true }, n);
    expect(s.text).toMatch(/^V1 \/IN GND SIN\(0 1 1k\)$/m);
    expect(s.missing).toEqual([]);
    expect(s.risks).toEqual([]);
    expect(netlistRefusal(s)).toBeUndefined();
  });

  it("a source's Value with a .control script: the part is left out, nothing of it in the deck", () => {
    const { p, n } = divider({ value: `SIN(0 1 1k)${SHELL}` });
    const s = buildSpice(p, { noTies: true }, n);
    expect(s.missing.map((m) => m.ref)).toEqual(["V1"]);
    expect(s.missing[0]!.why).toMatch(/line break/);
    expect(s.text).not.toMatch(/\.control|shell/);
    expect(s.circuit).not.toMatch(/\.control|shell/);
    expect(s.risks).toEqual([]);
  });

  it("a resistor's Value with a .control script or a backquote: left out", () => {
    for (const value of [`1k${SHELL}`, "1k\r.control", "1k `touch /tmp/zhinu-pwned`"]) {
      const { p, n } = divider({ value: "5" }, { value });
      const s = buildSpice(p, { noTies: true }, n);
      expect(s.missing.map((m) => m.ref), value).toEqual(["R1"]);
      expect(s.text).not.toMatch(/\.control|shell|`/);
    }
  });

  it("a Reference with a line break: left out, its name never reaches the deck", () => {
    const { p, n } = divider({ value: "5" }, { ref: `R1${SHELL}`, value: "1k" });
    const s = buildSpice(p, { noTies: true }, n);
    expect(s.missing.map((m) => m.ref)).toEqual([`R1${SHELL}`]);
    expect(s.text).not.toMatch(/\.control|shell/);
    expect(s.risks).toEqual([]);
  });

  it("a backquote in text on the sheet: the finished deck has a risk and a run refuses it", () => {
    const { p, n } = divider({ value: "5" }, { value: "1k" }, [".param x = `touch /tmp/zhinu-pwned`"]);
    const s = buildSpice(p, { noTies: true }, n);
    expect(s.risks.map((r) => r.why)).toEqual(["backquotes run a shell command"]);
    expect(netlistRefusal(s)).toMatch(/won't run \(D0124\).*backquotes/);
  });

  it("the title (the cell's name) can't start a line", () => {
    const { p, n } = divider({ value: "5" });
    const s = buildSpice(p, { noTies: true, title: `x${SHELL}` }, n);
    expect(s.text.split("\n")[0]).toBe(".title x .control shell touch /tmp/zhinu-pwned .endc");
    expect(s.risks).toEqual([]);
  });

  it("the sheet's own .include and Zhinü's library includes aren't risks; an .include from a part's text is refused", () => {
    const { p, n } = divider({ value: "5" }, { value: "1k" }, [".include \"/abs/models/opamps.lib\""]);
    expect(buildSpice(p, { noTies: true }, n).risks).toEqual([]);
    expect(unsafeElementLine(["R1 a b 1k\n.include /etc/passwd"])).toMatch(/line break/);
  });

  it("generic parts (g1): names from a Reference with a line break are refused too, and look-alike refs get their own names", () => {
    const binding = { library: "generic", cell: "Battery", parameters: { value: "9V", r: "0.5" } } as never;
    const el = genericSimElement({ ref: `BT1${SHELL}`, binding, fields: {}, node: () => "n", toSpiceValue: (t) => t.replace(/V$/, "") }, String, Number);
    expect(typeof el === "object" && unsafeElementLine(el.lines)).toMatch(/line break/);
    const sw = (ref: string) => genericSimElement({ ref, binding: { library: "generic", cell: "Switch", parameters: { poles: "1", throws: "1", form: "toggle" } } as never, fields: {}, node: () => "n", toSpiceValue: (t) => t }, String, Number);
    const a = sw("SW-1"), b = sw("SW_1");
    expect(typeof a === "object" && typeof b === "object").toBe(true);
    if (typeof a === "object" && typeof b === "object") {
      expect(a.name).not.toBe(b.name);
      expect(a.defs[0]).not.toBe(b.defs[0]);
      expect(b.name).toBe("SSW_1"); // a ref that's already SPICE-safe keeps its name
    }
  });
});
