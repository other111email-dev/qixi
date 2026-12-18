/**
 * XSPICE (D0510, batch 32 g12): the built-in code-model catalogue, A lines, the refusals, digital nodes in the DC-path
 * check, ngspice's VCD output as digital traces, and the generic logic entries.
 */
import { describe, expect, it } from "vitest";
import { genericModelEntries, LOGIC_PARTS } from "./generic-logic.ts";
import { genericLibrary } from "./generic-library.ts";
import { withDigital } from "./plot-raw.ts";
import type { PlotData } from "./plot.ts";
import { lintModel, unsafeSpice } from "./sim-models.ts";
import { buildRunDeck, simFileRisks } from "./sim-files.ts";
import { dcSourcesIn } from "./spice.ts";
import { digitalNodes, floatingNodes, subcktDigitalPorts } from "./spice-dc.ts";
import { bridgeLevels, bridgeModels, busValues, DEFAULT_FAMILY, digitalBuses, digitalTrace, logicFamilyOf, LOGIC_FAMILIES, modelTypes, parseALine, parseVcd, xspiceRisk, XSPICE_MODELS } from "./xspice.ts";

const types = modelTypes(".model n1 d_nand(rise_delay=1n)\n.model adc1 adc_bridge(in_low=1 in_high=2)\n.model ff d_dff\n.model g gain(gain=2)");

describe("A lines against the built-in code models", () => {
  it("reads vectors, scalars, NULL, ~ and %-types", () => {
    const a = parseALine("a1 [in1 ~in2] out n1", types)!;
    expect(a.type).toBe("d_nand");
    expect(a.conns.map((c) => c.nodes)).toEqual([[["in1"], ["in2"]], [["out"]]]);
    const b = parseALine("a2 %v [vin] %d [din] adc1", types)!;
    expect(b.conns.map((c) => c.port.kind)).toEqual(["a", "d"]);
    const f = parseALine("a3 d clk NULL NULL q NULL ff", types)!;
    expect(f.conns.map((c) => c.nodes.flat())).toEqual([["d"], ["clk"], [], [], ["q"], []]);
    expect(parseALine("a4 %vd (p n) out g", types)!.conns[0]!.nodes).toEqual([["p", "n"]]);
  });
  it("gives up (unknown, treated as conducting) when the line doesn't fit its model: KiCad's raw element without brackets", () => {
    expect(parseALine("aU1 in1 in2 out n1", types)).toBeUndefined();
    expect(parseALine("a1 [a b] y unknown_model", types)).toBeUndefined();
  });
});

describe("refused: codemodel, d_cosim, d_process, file paths (D0510)", () => {
  it("codemodel is refused in agent model text and in a sim file", () => {
    expect(unsafeSpice("codemodel /tmp/evil.cm")).toMatch(/codemodel/);
    expect(xspiceRisk("codemodel /usr/lib/x86_64-linux-gnu/ngspice/digital.cm")).toMatch(/built-in/);
    expect(simFileRisks("t\ncodemodel /tmp/x.cm\n.end").map((r) => r.why).join()).toMatch(/codemodel/);
  });
  it("d_cosim and d_process are refused, though ngspice builds them in", () => {
    expect(xspiceRisk(".model c1 d_cosim(simulation=\"/tmp/x.so\")")).toMatch(/shared library/);
    expect(xspiceRisk(".model p1 d_process(process_file=\"sh\")")).toMatch(/outside program/);
    expect(unsafeSpice(".subckt x a\n.model p1 d_process(process_file=\"sh\")\n.ends")).toMatch(/outside program/);
  });
  it("a code model's file must be a plain name", () => {
    expect(xspiceRisk('.model s d_state(state_file="../../etc/passwd")')).toMatch(/plain file name/);
    expect(xspiceRisk(".model s d_source(input_file=/home/x/in.txt)")).toMatch(/plain file name/);
    expect(xspiceRisk('.model s d_state(state_file="counter.in")')).toBeUndefined();
    expect(xspiceRisk(".model n1 d_nand(rise_delay=1n)\n.model q1 npn(bf=100)")).toBeUndefined();
  });
  it("every refused or listed model name is lower-case and known", () => {
    for (const k of Object.keys(XSPICE_MODELS)) expect(k).toBe(k.toLowerCase());
    expect(XSPICE_MODELS["d_cosim"]).toBeUndefined();
  });
});

describe("digital nodes (D0510)", () => {
  const deck = [
    "* deck",
    "V1 vdd 0 5",
    "R1 nx n1 100k",
    "C1 n2 nx 10n",
    ".subckt fn a b y vdd vss",
    "a1 [a b] y m1",
    ".model m1 d_nand",
    ".ends",
    "X1 nx_d nx_d n1_d vdd 0 fn",
    "aa [nx] [nx_d] adc1",
    "ad [n1_d] [n1] dac1",
    "X2 n1_d n1_d dig2 vdd 0 fn",
    ".model adc1 adc_bridge(in_low=1.5 in_high=3.5)",
    ".model dac1 dac_bridge(out_low=0 out_high=5)",
  ].join("\n");
  it("are found through A lines and through a subcircuit's digital ports", () => {
    expect([...digitalNodes(deck)].sort()).toEqual(["dig2", "n1_d", "nx_d"]);
    expect([...subcktDigitalPorts(deck, "fn")!.entries()]).toEqual([["a", "in"], ["b", "in"], ["y", "out"]]);
  });
  it("are never reported as floating (no tie resistor on a digital node); a bridge's analog output drives its net", () => {
    const f = floatingNodes(deck);
    expect(f.flat()).not.toContain("dig2");
    expect(f.flat()).not.toContain("n1_d");
    // n1 is driven by the dac bridge; nx reaches it through R1.
    expect(f.flat()).not.toContain("nx");
  });
  it("an adc bridge's input alone floats (it doesn't load the node)", () => {
    expect(floatingNodes("* d\naa [lone] [d1] adc1\n.model adc1 adc_bridge").flat()).toContain("lone");
  });
});

describe("logic families and bridges (D0130 step 5)", () => {
  it("finds the family from the part's field, value or part number", () => {
    expect(logicFamilyOf({ Value: "CD4011B" })!.family.id).toBe("cmos4000");
    expect(logicFamilyOf({ Value: "74HC00" })!.family.id).toBe("74hc");
    expect(logicFamilyOf({ Value: "74HCT04" })!.family.id).toBe("74hct");
    expect(logicFamilyOf({ Value: "SN74LS00" })!.family.id).toBe("74ls");
    expect(logicFamilyOf({ MPN: "SN74LVC1G00DBVR" })!.family.id).toBe("74lvc");
    expect(logicFamilyOf({ Value: "x", "Zhinu.Logic.Family": "74HC" })!.from).toMatch(/Zhinu.Logic.Family/);
    expect(logicFamilyOf({ Value: "NAND2" })).toBeUndefined();
  });
  it("levels: a fraction of the supply for CMOS, absolute for TTL inputs; the FITTED default is 30 / 70 %", () => {
    expect(bridgeLevels(DEFAULT_FAMILY, 12)).toMatchObject({ vil: 3.6, vih: 8.4, vol: 0, voh: 12, switchAt: 6 });
    const hct = bridgeLevels(LOGIC_FAMILIES.find((f) => f.id === "74hct")!, 5);
    expect(hct).toMatchObject({ vil: 0.8, vih: 2, voh: 5, switchAt: 1.4 });
    const m = bridgeModels("cmos4000", bridgeLevels(LOGIC_FAMILIES.find((f) => f.id === "cmos4000")!, 12));
    // It switches in the middle of VIL and VIH (a 1 % band), not across the whole band (an RC loop locks up in X there).
    expect(m.lines[0]).toBe(".model zb_adc_cmos4000_12 adc_bridge(in_low=5.976 in_high=6.024)");
    expect(m.lines[1]).toMatch(/^\.model zb_dac_cmos4000_12 dac_bridge\(out_low=0 out_high=12 out_undef=6 t_rise=1e-7 t_fall=1e-7\)$/);
  });
  it("reads a test file's DC sources for the supply", () => {
    expect(dcSourcesIn("VDD /VDD 0 DC 5\nVN 0 neg 12\nVIN in 0 PULSE(0 5 1u)")).toEqual({ "/vdd": { volts: 5, source: "VDD" }, neg: { volts: -12, source: "VN" } });
  });
});

describe("ngspice's eprvcd output as digital traces", () => {
  const vcd = "$date x $end\n$version ngspice 43 $end\n$timescale 1 ns $end\n$var wire 1 ! n1_d $end\n$var wire 1 \" q0 $end\n$var wire 1 # q1 $end\n$enddefinitions $end\n$dumpvars\n1!\n0\"\n0#\n$end\n#100\nx!\n#150\n0!\n1\"\n#300\nz!\n0\"\n1#\n";
  it("reads times (s) and levels", () => {
    const s = parseVcd(vcd);
    expect(s.map((x) => x.name)).toEqual(["n1_d", "q0", "q1"]);
    expect(s[0]!.t).toEqual([0, 100e-9, 150e-9, 300e-9]);
    expect(s[0]!.v).toEqual(["1", "x", "0", "z"]);
    const t = digitalTrace(s[0]!, "D(n1)", 400e-9);
    expect(t.y).toEqual([1, 0.5, 0, 0.5, 0.5]);
    expect(t.logic).toBe("1x0zz");
    expect(t.kind).toBe("steps");
  });
  it("joins the run's transient plot, named by the deck's zhinu-digital lines", () => {
    const plot: PlotData = { schemaVersion: 1, x: { name: "time", values: [0, 1e-7, 4e-7] }, traces: [{ name: "V(/OUT)", y: [0, 1, 2] }] };
    const [p] = withDigital([plot], vcd, "* zhinu-digital n1_d D(/N1)\n");
    expect(p!.traces.map((t) => t.name)).toEqual(["V(/OUT)", "D(/N1)", "D(q0)", "D(q1)", "D(q[1:0])"]);
    expect(p!.traces[4]!.labels).toEqual(["0", "1", "2", "2"]);
    expect(p!.traces[1]!.logic).toBe("1x0zz");
  });
  it("finds buses and their values", () => {
    expect(digitalBuses(["D(q0)", "D(q1)", "D(clk)"])).toEqual([{ name: "D(q[1:0])", members: ["D(q1)", "D(q0)"] }]);
    const s = parseVcd(vcd);
    const tr = (n: string) => digitalTrace(s.find((x) => x.name === n)!, n);
    expect(busValues([tr("q1"), tr("q0")])).toEqual({ t: [0, 150e-9, 300e-9], v: ["0", "1", "2"] });
  });
});

describe("the run deck writes digital nodes after a transient", () => {
  it("eprvcd to digital.vcd after the first tran, nothing after an op", () => {
    const rd = buildRunDeck("t\n.include circuit.cir\n.op\n.tran 1u 5m uic\n.end", "* c\nR1 a 0 1k\n", { digital: ["n1_d", "q0"] });
    const ctl = rd.deck.slice(rd.deck.indexOf(".control"));
    expect(ctl).toMatch(/tran 1u 5m uic\nwrite out\.raw all\neprvcd n1_d q0 > digital\.vcd/);
    expect(ctl).not.toMatch(/op\nwrite out\.raw all\neprvcd/);
  });
});

describe("the generic logic entries (functional XSPICE, electrical CMOS)", () => {
  const all = genericModelEntries();
  it("every starter part has a functional xspice entry; NAND, NOR and NOT an electrical one", () => {
    for (const p of LOGIC_PARTS) expect(all.some((e) => e.doc.cell === `generic-${p.name.toLowerCase()}` && e.doc.entry === "functional" && e.doc.language === "xspice" && e.doc.level === "functional")).toBe(true);
    expect(all.filter((e) => e.doc.entry === "electrical").map((e) => e.doc.part.mpn).sort()).toEqual(["NAND2", "NOR2", "NOT"]);
  });
  it("pass the model lint and the safety checks, and their subcircuits' ports match", () => {
    for (const e of all) expect(lintModel(e.doc, e.text).filter((x) => !/checks/i.test(x))).toEqual([]);
  });
  it("functional subcircuits have digital signal ports and analog supply ports (the Schmitt input is analog)", () => {
    const f = (n: string) => all.find((e) => e.doc.part.mpn === n && e.doc.entry === "functional")!;
    const ports = (n: string) => Object.fromEntries(subcktDigitalPorts(f(n).text, f(n).doc.name)!);
    expect(ports("NAND2")).toEqual({ a: "in", b: "in", y: "out" });
    expect(ports("NOT_Schmitt")).toEqual({ y: "out" });
    expect(ports("Counter4")).toEqual({ clk: "in", r: "in", q0: "out", q1: "out", q2: "out", q3: "out" });
    expect(ports("DFF")).toEqual({ d: "in", clk: "in", q: "out", qn: "out" });
  });
  it("the generic library has the logic cells, each naming its default entry in Zhinu.Sim.Model", () => {
    const lib = genericLibrary();
    expect(lib.cells["NAND2"]!.model!.fields["Zhinu.Sim.Model"]).toBe("generic-nand2:electrical");
    expect(lib.cells["DFF"]!.model!.fields["Zhinu.Sim.Model"]).toBe("generic-dff:functional");
    expect(lib.cells["NAND2"]!.symbol.pins.map((p) => `${p.number}${p.name}`).sort()).toEqual(["1A", "2B", "3VSS", "4Y", "5VDD"]);
  });
});
