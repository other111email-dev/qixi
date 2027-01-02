/**
 * The limit watcher (D0599): limits read from datasheet records in both forms, and waveforms judged against them. The
 * records here are made up; the wordings are those of the public parts.
 */
import { describe, expect, it } from "vitest";
import { parseDatasheetView, type DatasheetView } from "./datasheet-records.ts";
import { addReport } from "./limit-report.ts";
import { cutAtLimit, isStop, judgeLimits, limitLines, limitText, notCheckedLines, type WatchPart } from "./limit-watch.ts";
import { partLimits, recordPins } from "./part-limits.ts";
import { parseRun } from "./plot-raw.ts";
import { type RawPlot, writeRawBinary } from "./sim-raw.ts";

const by = { kind: "agent", id: "test", at: "2027-01-01T00:00:00.000Z" };
const pin = (name: string, number: string, type = "passive", description = "") => ({ quantity: "pin", pin: { name, numbers: { P: number }, type, description } });
type Row = Record<string, unknown>;
function record(rows: Row[], header: Row = {}): DatasheetView {
  const head = { kind: "datasheet", schemaVersion: 4, id: "datasheet:T", part: { mpn: "T", manufacturer: "made up" }, aliases: [], packages: [], partClass: "other", sources: [{ id: "s1", name: "t.pdf", hash: "0" }], title: "T", provenance: { origin: "ai", by: "test", date: "2027-01-01", verification: { level: "unverified" } }, ...header };
  return parseDatasheetView([head, ...rows.map((r, i) => ({ kind: "claim", id: `r${i}`, by, from: { page: 4, source: "s1", ...(r.pin ? {} : { table: "Absolute Maximum Ratings" }) }, ...r }))].map((x) => JSON.stringify(x)).join("\n"), {});
}
const part = (view: DatasheetView, nodes: Record<string, string>, o: Partial<WatchPart> = {}): WatchPart => {
  const pins = recordPins(view);
  return { ref: "U1", part: "T", pins: pins.map((p) => ({ number: p.numbers[0]!, name: p.name, ...(nodes[p.name] ? { node: nodes[p.name]! } : {}) })), record: { limits: partLimits(view), pins }, elements: [], ...o };
};
const tran = (x: number[], signals: Record<string, number[]>): RawPlot => ({ title: "t", plotname: "Transient Analysis", complex: false, points: x.length, vectors: [{ name: "time", type: "time", real: x }, ...Object.entries(signals).map(([name, real]) => ({ name, type: name.startsWith("i") ? "current" : "voltage", real }))] });
const ic = [pin("VCC", "1", "power_in"), pin("GND", "2", "power_in"), pin("IN", "3", "input"), pin("OUT", "4", "output")];

describe("limits from a record", () => {
  it("reads the published form: marked by its table's name, a bound above a supply, the page", () => {
    const l = partLimits(record([...ic, { quantity: "supply_voltage", min: "-0.3", max: "6", unit: "V" }, { quantity: "input_voltage", min: "-0.3", max: "VCC + 0.3", unit: "V" }, { quantity: "junction_temperature", max: "150", unit: "degC" }]));
    expect(l.limits).toMatchObject([
      { what: "VCC supply voltage", of: { kind: "voltage", plus: ["VCC"], minus: "GND" }, min: { value: -0.3 }, max: { value: 6 }, page: 4 },
      { what: "IN voltage", max: { value: 0.3, above: "VCC" } },
    ]);
    expect(l.notSimulated).toEqual(["temperature"]);
  });
  it("reads the format with at.rating; a recommended row is never a limit", () => {
    const from = { page: 7, source: "s1", table: "Ratings" };
    const l = partLimits(record([...ic, { from, quantity: "supply_voltage", at: { rating: "absolute maximum" }, max: "7", unit: "V" }, { from, quantity: "supply_voltage", at: { rating: "recommended" }, max: "5.5", unit: "V" }]));
    expect(l.limits.map((x) => [x.max!.value, x.page])).toEqual([[7, 7]]);
  });
  it("reads the format's pin lists, references and formulas: a pin in brackets, a supply's own symbol", () => {
    const abs = (at: Row = {}) => ({ from: { page: 7, source: "s1" }, at: { rating: "absolute maximum", ...at } });
    const amp = record([pin("VCC+", "8", "power_in"), pin("VCC-", "4", "power_in"), pin("IN1+", "3", "input"), pin("IN1-", "2", "input"), pin("K", "5", "output"),
      { ...abs(), quantity: "supply_voltage", max: "36", unit: "V", printed: { symbol: "VS" } },
      { ...abs({ pins: "IN1+, IN1-" }), quantity: "input_voltage", min: "-0.3", max: "(VCC+) + 0.5", unit: "V" },
      { ...abs(), quantity: "differential_input_voltage", max: "VS + 0.2", unit: "V" },
      { ...abs({ pins: "K", against: "VCC+", duration: "< 20 ns" }), quantity: "output_voltage", max: "2", unit: "V" }]);
    const l = partLimits(amp).limits;
    expect(l.slice(1)).toMatchObject([
      { of: { plus: ["IN1+"] }, max: { value: 0.5, above: "VCC+" } }, { of: { plus: ["IN1-"] } },
      { of: { plus: ["IN1+"], minus: "IN1-" }, max: { value: 0.2, above: "VCC+", to: "VCC-" } },
      { of: { plus: ["K"], minus: "VCC+" }, time: { kind: "pulse", seconds: 20e-9 } },
    ]);
    // 10 V between the inputs at a 9 V supply, though the lower input is far above the negative supply.
    const r = judgeLimits([part(amp, { "VCC+": "p", "VCC-": "0", "IN1+": "a", "IN1-": "b" })], [tran([0, 1], { "v(p)": [9, 9], "v(a)": [9, 9], "v(b)": [-0.2, -1] })], { mode: "goOn" });
    expect(r.findings.find((f) => f.what.startsWith("IN1+ to IN1-"))).toMatchObject({ sure: "passed", limit: 9.2, value: 10 });
  });
  it("an input allowed up to the supply, said in the row's note, is a limit of its own", () => {
    const view = record([pin("V+", "8", "power_in"), pin("V-", "4", "power_in"), pin("IN1+", "3", "input"), { quantity: "common_mode_voltage", min: "-0.3", max: "32", unit: "V", note: "Below a 32 V supply at most the supply." }]);
    const r = judgeLimits([part(view, { "V+": "p", "V-": "0", "IN1+": "a" })], [tran([0, 1], { "v(p)": [5, 5], "v(a)": [4, 12] })], { mode: "stop" });
    expect(r.findings).toMatchObject([{ what: "IN1+ voltage above V+", limit: 5, value: 12 }]);
  });
  it("format 2's rows: a rated voltage, sunk and sourced current apart, and a second row for a lower supply", () => {
    const cap = partLimits(record([pin("1", "1"), pin("2", "2"), { quantity: "rated_voltage", max: "16", unit: "V", from: { page: 1, source: "s1" } }], { partClass: "capacitor" }));
    expect(cap.limits).toMatchObject([{ what: "voltage across it", max: { value: 16 } }]);
    const abs = { rating: "absolute maximum" };
    const view = record([pin("V+", "8", "power_in"), pin("V-", "4", "power_in"), pin("IO", "3", "bidirectional"),
      { quantity: "output_sink_current", at: { ...abs, pins: "IO" }, max: "25", unit: "mA" }, { quantity: "output_source_current", at: { ...abs, pins: "IO" }, max: "20", unit: "mA" },
      { quantity: "common_mode_voltage", at: { ...abs, pins: "IO", against: "V-" }, min: "-0.3", max: "32", unit: "V" },
      { quantity: "common_mode_voltage", at: { ...abs, pins: "IO", against: "V-", supply_voltage: "below 32 V" }, min: "-0.3", max: "(V+)", unit: "V" }]);
    const run = (v: number, i: number) => judgeLimits([part(view, { "V+": "p", "V-": "0", IO: "a" }, { elements: [{ name: "x1", source: "fields", pins: [{ pin: "3", port: "io", node: "a" }] }] as WatchPart["elements"] })], [tran([0, 1], { "v(p)": [5, 5], "v(a)": [v, v], "i(x1:io)": [i, i] })], { mode: "goOn" }).findings;
    expect(run(7, 0)).toMatchObject([{ limit: 5, value: 7, sure: "passed" }]);
    expect(run(-1, 0)).toHaveLength(1);
    expect(run(2, 0.022)).toEqual([]);
    expect(run(2, -0.022)).toMatchObject([{ what: "IO current out of the pin", limit: 0.02, value: 0.022, sure: "passed" }]);
  });
  it("of several packages only the part's own row counts; not said, not checked", () => {
    const view = record([...ic, ...["SOT-23", "SOT-223"].map((p, i) => ({ quantity: "max_power", at: { rating: "absolute maximum", package: p }, max: String(0.25 + i), unit: "W" }))]);
    expect(partLimits(view, { package: "SOT-223" }).limits.map((x) => x.max!.value)).toEqual([1.25]);
    expect(partLimits(view).limits).toEqual([]);
    expect(partLimits(view).notChecked[0]!.why).toMatch(/doesn't say which it is in/);
  });
  it("a row that can't be read is said, not lost", () => {
    const l = partLimits(record([...ic, { max: "6", unit: "V" }]));
    expect(l.notChecked).toMatchObject([{ what: "a row of its record", why: expect.stringMatching(/^it can't be read \(/) }]);
  });
  it("never guesses: a split supply, an unnamed pin and a sentence are not checked, with why", () => {
    const l = partLimits(record([pin("V+", "1", "power_in"), pin("V-", "2", "power_in"), pin("IN+", "3", "input"), { quantity: "input_voltage", max: "±22", unit: "V" }, { quantity: "max_current", max: "1", unit: "A" }, { quantity: "input_clamp_current", value: "none for 5 V pins", unit: "mA" }]));
    expect(l.limits).toEqual([]);
    expect(l.notChecked.map((x) => x.why)).toEqual(["it is counted from the middle of the two supplies, which is no pin of the part", "the record doesn't say which pin it is for", "the record has it as a sentence, not as numbers"]);
  });
  it("a continuous current beside a pulsed one is a load; the row for a hot part gives way to the one at 25 °C", () => {
    const fet = [pin("D", "3"), pin("G", "1"), pin("S", "2")];
    const l = partLimits(record([...fet, { quantity: "drain_current", at: { temperature: "25 Cel" }, max: "-3", unit: "A" }, { quantity: "drain_current", at: { temperature: "70 Cel" }, max: "-2", unit: "A" }, { quantity: "pulsed_drain_current", max: "-10", unit: "A" }]));
    expect(l.limits.map((x) => [x.max!.value, x.time.kind])).toEqual([[3, "heat"], [10, "moment"]]);
    expect(l.notSimulated).toEqual(["limits given for 70 °C"]);
  });
});

describe("waveforms against limits", () => {
  const supply = record([...ic, { quantity: "supply_voltage", min: "-0.3", max: "6", unit: "V" }]);
  const nodes = { VCC: "vcc", GND: "0", IN: "in", OUT: "out" };
  const spike = tran([0, 1, 2, 3, 4, 5].map((t) => t * 1e-6), { "v(vcc)": [5, 5, 7, 7, 5, 5] });

  it("says by how much, from when and for how long, and gives the same verdict in both modes", () => {
    const [stop, on] = (["stop", "goOn"] as const).map((mode) => judgeLimits([part(supply, nodes)], [spike], { mode }));
    expect(on!.findings).toEqual(stop!.findings);
    expect(stop!.findings[0]).toMatchObject({ ref: "U1", side: "over", limit: 6, value: 7, by: 1, sure: "passed", page: 4, times: 1 });
    expect(stop!.findings[0]!.from).toBeCloseTo(1.5e-6, 12);
    expect(stop!.findings[0]!.total).toBeCloseTo(2e-6, 12);
    expect(limitText(stop!.findings[0]!)).toBe("U1 (T) may be damaged: VCC supply voltage reached 7 V, 1 V over its limit of 6 V (datasheet p4), from 1.5 µs, for 2 µs.");
    expect(on!.stopped).toEqual([]);
    const cut = cutAtLimit([spike], stop!)[0]!;
    expect(cut.points).toBe(3);
    expect(cut.vectors[1]!.real).toEqual([5, 5, 7]);
    // What was kept gives the same first limit again.
    expect(judgeLimits([part(supply, nodes)], [cut], { mode: "stop" }).findings[0]!.from).toBe(stop!.findings[0]!.from);
  });
  it("cut results read back as they were, real and complex ones in one file", () => {
    const ac: RawPlot = { title: "t", plotname: "AC Analysis", complex: true, points: 2, vectors: [{ name: "frequency", type: "frequency", real: [1, 10], imag: [0, 0] }, { name: "v(a)", type: "voltage", real: [1, 0.5], imag: [0, -0.5] }] };
    const back = parseRun(writeRawBinary([spike, ac]), []);
    expect(back.map((p) => [p.points, p.complex, p.vectors.map((v) => [v.name, [...v.real]])])).toEqual([spike, ac].map((p) => [p.points, p.complex, p.vectors.map((v) => [v.name, v.real])]));
    expect([...back[1]!.vectors[1]!.imag!]).toEqual([0, -0.5]);
  });
  it("the limit itself and ngspice's own error are not over it", () => {
    expect(judgeLimits([part(supply, nodes)], [tran([0, 1], { "v(vcc)": [6, 6.005] })], { mode: "stop" }).findings).toEqual([]);
  });
  it("what comes after the first limit is marked", () => {
    const view = record([...ic, { quantity: "supply_voltage", max: "6", unit: "V" }, { quantity: "output_voltage", max: "5", unit: "V" }]);
    const r = judgeLimits([part(view, nodes)], [tran([0, 1, 2, 3], { "v(vcc)": [5, 7, 7, 7], "v(out)": [0, 0, 0, 9] })], { mode: "goOn" });
    expect(r.findings.map((f) => [f.what, !!f.after])).toEqual([["VCC supply voltage", false], ["OUT voltage", true]]);
  });
  it("settling from given start values is said but not stopped at; a real excursion from the start is", () => {
    const short = tran([0, 1e-10, 2e-10, 1e-7, 2e-7], { "v(vcc)": [9, 9, 5, 5, 5] }), long = tran([0, 1e-10, 2e-10, 1e-7, 2e-7], { "v(vcc)": [9, 9, 9, 9, 5] });
    const [a, b, c] = [judgeLimits([part(supply, nodes)], [short], { mode: "stop", uicStep: () => 1e-10 }), judgeLimits([part(supply, nodes)], [long], { mode: "stop", uicStep: () => 1e-10 }), judgeLimits([part(supply, nodes)], [short], { mode: "stop" })];
    expect([a.findings[0]!.settling, a.stopped.length]).toEqual([true, 0]);
    expect([b.findings[0]!.settling, b.stopped.length]).toEqual([undefined, 1]);
    expect([c.findings[0]!.settling, c.stopped.length]).toEqual([undefined, 1]);
  });

  const gate = record([pin("D", "3"), pin("G", "1"), pin("S", "2"), { quantity: "gate_source_voltage", at: { duration: "continuous" }, min: "-20", max: "20", unit: "V" }, { quantity: "gate_source_voltage", at: { duration: "non-repetitive, tp < 50 us" }, min: "-40", max: "40", unit: "V" }]);
  const g = (x: number[], y: number[]) => judgeLimits([part(gate, { D: "d", G: "g", S: "0" })], [tran(x.map((t) => t * 1e-6), { "v(g)": y, "v(d)": x.map(() => 0) })], { mode: "stop" });
  it("a pulse limit allows one short pulse, not a long one, and doubts repeated ones", () => {
    expect(g([0, 10, 11, 40, 41, 100], [0, 0, -30, -30, 0, 0]).findings).toEqual([]);
    expect(g([0, 10, 11, 80, 81, 100], [0, 0, 30, 30, 0, 0]).findings[0]).toMatchObject({ sure: "passed", limit: 20 });
    expect(g([0, 1, 2, 20, 21, 30, 31, 50, 51, 100], [0, 0, 30, 30, 0, 0, 30, 30, 0, 0]).findings[0]).toMatchObject({ sure: "depends", times: 2 });
  });

  const resistor = record([pin("1", "1"), pin("2", "2"), { quantity: "max_power", max: "0.1", unit: "W" }, { quantity: "max_voltage", max: "75", unit: "V" }]);
  const r1: Partial<WatchPart> = { ref: "R1", pins: [{ number: "1", name: "~", node: "a" }, { number: "2", name: "~", node: "0" }], elements: [{ name: "R1", source: "inferred", pins: [{ pin: "1", port: "+", node: "a" }, { pin: "2", port: "-", node: "0" }] }] };
  it("power is an average: a load still there at the end is over, a passing one can't be judged; neither stops the run", () => {
    const x = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    const on = judgeLimits([part(resistor, {}, r1)], [tran(x, { "v(a)": x.map(() => 10), "i(r1)": x.map(() => 0.1) })], { mode: "stop" });
    expect(on.findings[0]).toMatchObject({ what: "power", value: 1, sure: "passed", heat: true });
    expect([on.stopped, on.findings.some(isStop)]).toEqual([[], false]);
    const burst = judgeLimits([part(resistor, {}, r1)], [tran(x, { "v(a)": x.map((t) => (t < 3 ? 10 : 0)), "i(r1)": x.map((t) => (t < 3 ? 0.1 : 0)) })], { mode: "stop" });
    expect(burst.findings[0]).toMatchObject({ sure: "short" });
  });
  it("what couldn't be compared is named: no model, no currents, currents that come from nowhere, AC", () => {
    const lines = (o: Partial<WatchPart>, p: RawPlot, noCurrents?: string) => notCheckedLines(judgeLimits([part(resistor, {}, o)], [p], { mode: "stop", ...(noCurrents ? { noCurrents } : {}) }));
    const v = { "v(a)": [1, 1] };
    expect(lines({ ...r1, elements: [] }, tran([0, 1], v))).toEqual(["R1 power: it has no model, so it draws no current here"]);
    expect(lines(r1, tran([0, 1], v), "no currents beside firmware")).toEqual(["R1 power: no currents beside firmware"]);
    const three = { ...r1, elements: [{ name: "XR1", source: "stand-in" as const, pins: [{ pin: "1", port: "p", node: "a" }, { pin: "2", port: "q", node: "0" }] }] };
    expect(lines(three, tran([0, 1], { ...v, "i(xr1:p)": [1, 1], "i(xr1:q)": [0, 0] }))[0]).toMatch(/don't add up/);
    expect(lines(r1, { ...tran([1, 2], v), plotname: "AC Analysis", complex: true })[0]).toMatch(/^R1: an AC result/);
    expect(judgeLimits([{ ref: "R9", part: "10k", pins: [], elements: [], why: "no datasheet record" }], [tran([0, 1], v)], { mode: "stop" })).toMatchObject({ checked: [], notChecked: [{ ref: "R9", why: "no datasheet record" }] });
  });
  it("an operating point and a DC sweep are compared too", () => {
    const op: RawPlot = { title: "", plotname: "Operating Point", complex: false, points: 1, vectors: [{ name: "v(vcc)", type: "voltage", real: [8] }] };
    expect(limitText(judgeLimits([part(supply, nodes)], [op], { mode: "stop" }).findings[0]!)).toMatch(/2 V over its limit of 6 V \(datasheet p4\) at the operating point\.$/);
    const dc: RawPlot = { ...tran([4, 5, 6, 7, 8], { "v(vcc)": [4, 5, 6, 7, 8] }), plotname: "DC transfer characteristic" };
    dc.vectors[0]!.name = "v1-sweep";
    expect(judgeLimits([part(supply, nodes)], [dc], { mode: "stop" }).stopped).toEqual([{ plot: 0, x: 6 }]);
  });
  it("a run of several points keeps one report; a point that runs again replaces its own", () => {
    const one = judgeLimits([part(supply, nodes)], [spike], { mode: "stop" });
    const a = addReport(addReport(undefined, one, { point: 1, test: "t" }), one, { point: 2, test: "t" });
    expect(addReport(a, one, { point: 2, test: "t" }).findings.map((f) => f.point)).toEqual([1, 2]);
    expect(limitLines(a).join("\n")).toMatch(/Past a datasheet limit: U1 .*\nThe results stop at the first limit passed.*\n- Point 1 t: U1 \(T\) may be damaged/);
  });
});
