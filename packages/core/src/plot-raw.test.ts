/**
 * Runs kept as files (D0124) in the Plot tab (D0123): ngspice raw files,
 * ASCII and binary, named through the run's frozen deck like runs kept in the
 * design, and where a plot file's view is kept.
 */
import { describe, expect, it } from "vitest";
import { deckNetlist, parseRawBytes, parseRun, plotFromRaw, plotViewPathFor } from "./plot-raw.ts";
import { parseRaw, RAW_MAX } from "./sim-raw.ts";
import { signalTree } from "./plot-signals.ts";
import { isPlotViewPath } from "@zhinu/kb";

/** ASCII text as bytes (no TextEncoder in portable code's types). */
const enc = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

const deck = `* sim_rc
.title sim_rc
V1 /IN GND PULSE( 0 5 0 1u 1u 5m 10m 0 ) AC 1
R1 /IN /OUT 1k
C1 /OUT Net-_C1-Pad2_ 1u
XU1A /IN /OUT +12V GND zhinu_opamp_XU1A gain=2
.subckt zhinu_opamp_XU1A inp inn vcc vee
E1 oi 0 inp inn 1e5
.ends
.end
`;
const header = (flags: string, vars: string[], points: number) =>
  `Title: sim_rc\nDate: today\nPlotname: Transient Analysis\nFlags: ${flags}\nNo. Variables: ${vars.length}\nNo. Points: ${points}\nVariables:\n${vars.map((v, i) => `\t${i}\t${v}`).join("\n")}\n`;
const VARS = ["time time", "v(/in) voltage", "v(/out) voltage", "v(net-_c1-pad2_) voltage", "xu1a.oi voltage", "i(r1) current", "i(xu1a:out) current", "v1#branch current"];
const rows = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [1e-3, 5, 3.16, 0, 1, 1.8e-3, 1e-6, -1.8e-3],
  [2e-3, 5, 4.32, 0, 2, 0.7e-3, 2e-6, -0.7e-3],
];
const ascii = `${header("real", VARS, 3)}Values:\n${rows.map((r, i) => `${i}\t${r.join("\n\t")}`).join("\n")}\n`;
function binary(): Uint8Array {
  const head = enc(`${header("real", VARS, 3)}Binary:\n`);
  const out = new Uint8Array(head.length + rows.length * VARS.length * 8);
  out.set(head);
  const dv = new DataView(out.buffer, head.length);
  rows.flat().forEach((v, i) => dv.setFloat64(i * 8, v, true));
  return out;
}

describe("ngspice raw files", () => {
  it("reads ASCII and binary alike", () => {
    const a = parseRawBytes(enc(ascii));
    const b = parseRawBytes(binary());
    expect(b).toHaveLength(1);
    expect(b[0]!.vectors.map((v) => v.name)).toEqual(a[0]!.vectors.map((v) => v.name));
    expect(b[0]!.vectors.map((v) => v.real)).toEqual(a[0]!.vectors.map((v) => v.real));
    expect(b[0]!.vectors[2]!.real).toEqual([0, 3.16, 4.32]);
  });

  it("a cut-short binary file says so", () => {
    expect(() => parseRawBytes(binary().slice(0, -8))).toThrow(/cut short/);
  });

  it("a run reads the same from binary and text; one that was stopped has the points that are there, and limits hold (D0587)", () => {
    const text = parseRun(enc(ascii)), bin = parseRun(binary());
    expect(bin.map((p) => p.vectors.map((v) => [v.name, v.real]))).toEqual(text.map((p) => p.vectors.map((v) => [v.name, v.real])));
    const cut = parseRun(binary().slice(0, -8));
    expect(cut[0]!.points).toBe(text[0]!.points - 1);
    expect(cut[0]!.vectors[0]!.real).toEqual(text[0]!.vectors[0]!.real.slice(0, -1));
    // Two plots after each other, as `set appendwrite` leaves them.
    expect(parseRun(new Uint8Array([...binary(), ...binary()]))).toHaveLength(2);
    const most = RAW_MAX.values, said: string[] = [];
    RAW_MAX.values = text[0]!.vectors.length;
    try {
      expect(parseRun(binary(), said)[0]!.points).toBe(1);
      expect(said).toEqual([`only the first ${RAW_MAX.values} values were read`]);
    } finally {
      RAW_MAX.values = most;
    }
  });

  it("names nodes and elements from the frozen deck, sub-circuit insides skipped", () => {
    const n = deckNetlist(deck);
    expect(Object.keys(n.nodes).sort()).toEqual(["+12V", "/IN", "/OUT", "GND", "Net-_C1-Pad2_"].sort());
    expect(n.elements.map((e) => `${e.name}:${e.ref}`)).toEqual(["V1:V1", "R1:R1", "C1:C1", "XU1A:U1A"]);
  });

  it("becomes plot data named like runs in the design; the design's net names win over the deck's", () => {
    const [p] = plotFromRaw(binary(), { deck, nodes: { "Net-(C1-Pad2)": "Net-_C1-Pad2_" }, title: "rc run" });
    expect(p!.title).toBe("rc run");
    expect(p!.traces.map((t) => t.name)).toEqual(["V(/IN)", "V(/OUT)", "V(Net-(C1-Pad2))", "V(XU1A.oi)", "I(R1)", "I(U1A.OUT)", "I(V1)"]);
    expect(p!.saved).toBe("all");
    // The browser puts them under the design's sheets and parts.
    const tree = signalTree({ traces: p!.traces, sheets: [{ path: "/", name: "sim_rc", parts: [{ ref: "R1", pins: [{ number: "1" }, { number: "2" }] }, { ref: "U1", spice: ["XU1A"], pins: [] }] }] });
    expect(tree.find((c) => c.label === "U1")!.children!.map((c) => c.signal)).toContain("V(XU1A.oi)");
  });

  it("without a deck every node is still a net", () => {
    const [p] = plotFromRaw(enc(ascii));
    expect(p!.traces.map((t) => t.name)).toContain("V(/out)");
  });

  it("keeps a plot file's view beside it", () => {
    expect(plotViewPathFor("sims/rc/runs/2026-11-19T20-00-00/out.raw")).toBe("sims/rc/runs/2026-11-19T20-00-00/plot-view.json");
    expect(plotViewPathFor("lab/captures/scope.csv")).toBe("lab/captures/scope.csv.view.json");
    // The knowledge base engine treats every name it makes as a plot view (strip ids are the file's own; batch 32 review fix).
    for (const p of ["sims/rc/runs/x/out.raw", "lab/captures/scope.csv", "a/b.raw", "c.vcd"]) expect(isPlotViewPath(plotViewPathFor(p))).toBe(true);
  });
});

describe("AC runs of Verilog-A models (D0132)", () => {
  // A narrow linear sweep through a crystal: a DC rail with no AC signal, the driven node, and a Verilog-A model's internal node inside XY1.
  const acDeck = "V2 /XIN GND DC 0 AC 1\nR3 /XIN /XA 50\nXY1 /XA GND xtal_bvd\nV1 /VIN GND DC 12\n.end\n";
  const AC_VARS = ["frequency frequency", "v(/vin) voltage", "v(/xa) voltage", "v(n.xy1.n1#m1) voltage", "v(n.xy1.n1#flow(m1,m2)) voltage"];
  const acRows = [15.996e6, 15.998e6, 16.0e6].map((f, i) => [[f, 0], [0, 0], [0.9, -0.1 * i], [0.5, 0.1], [1e-4, 1e-3]]);
  const acText = `${header("complex", AC_VARS, 3).replace("Transient Analysis", "AC Analysis")}Values:\n${acRows.map((r, i) => `${i}\t${r.map(([re, im]) => `${re},${im}`).join("\n\t")}`).join("\n")}\n`;

  it("a linear sweep keeps a linear axis; a DC rail draws nothing instead of -6000 dB; internal nodes go under their part", () => {
    const [mag, phase] = plotFromRaw(enc(acText), { deck: acDeck });
    expect(mag!.x.log).toBeUndefined();
    const names = mag!.traces.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["V(/VIN) dB", "V(/XA) dB", "V(XY1.n1#m1) dB", "V(XY1.n1#flow(m1,m2)) dB"]));
    expect(names.some((n) => n.includes("n.xy1"))).toBe(false);
    expect(mag!.traces.find((t) => t.name === "V(/VIN) dB")!.y.every((v) => Number.isNaN(v))).toBe(true);
    expect(phase!.traces.find((t) => t.name === "V(/XA) phase")!.y.every(Number.isFinite)).toBe(true);
    const tree = signalTree({ traces: mag!.traces, sheets: [{ path: "/", name: "sim_veriloga", parts: [{ ref: "Y1", spice: ["XY1"], pins: [{ number: "1" }, { number: "2" }] }] }] });
    const y1 = JSON.stringify(tree.find((n) => n.label === "Y1"));
    expect(y1).toContain("V(XY1.n1#m1) dB");
    // A decade sweep stays on a log axis.
    const dec = acText.replace(/15996000|15998000|16000000/g, (m) => ({ "15996000": "1", "15998000": "10", "16000000": "100" })[m]!);
    expect(plotFromRaw(enc(dec), { deck: acDeck })[0]!.x.log).toBe(true);
  });
});

describe("a raw file that a script wrote by hand (Q0095)", () => {
  const head = (vars: number, points: number, rest: string) => `Title: x\nPlotname: Transient Analysis\nFlags: real\nNo. Variables: ${vars}\nNo. Points: ${points}\nVariables:\n\t0\ttime\ttime\n\t1\tv(a)\tvoltage\n${rest}`;
  it("has the points and names that are in it, not those its header claims", () => {
    const t0 = Date.now();
    const [p] = parseRaw(head(2, 2e9, "Values:\n0\t0\n\t1\n1\t1\n\t2\n"));
    expect(p).toMatchObject({ points: 2 });
    expect(p!.vectors.map((v) => v.real)).toEqual([[0, 1], [1, 2]]);
    expect(parseRaw(head(2e9, 1, "Values:\n0\t0\n\t1\n"))[0]!.vectors).toHaveLength(2);
    expect(parseRaw(head(0, 2e9, "Values:\n"))).toEqual([]);
    expect(parseRaw(head(-3, -5, "Values:\n0\t0\n"))).toEqual([]);
    expect(() => parseRawBytes(enc(head(2, 2e9, "Binary:\nxxxx")))).toThrow(/cut short/);
    expect(() => parseRawBytes(enc(head(0, 2e9, "Binary:\nxxxx")))).not.toThrow();
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
