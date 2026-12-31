import { describe, expect, it } from "vitest";
import {
  applySetupOps, describePoints, describeSetupOps, describeRun, emptySetup, parameterValues, parseSimPath, pointFolder, pointPass, pointSettings, readResults, readSetup, resultsTable, setupPoints, setupProblems, setupText, simPaths, specPass, testNameOk,
  type ResultLine,
} from "./sim-setup.ts";
import { buildRunDeck, newSimText, simNameOk } from "./sim-files.ts";

describe("simulation view paths (Q0016)", () => {
  it("names a run's folders in one place", () => {
    expect(simPaths.point("2026-12-09_01-40-55", 7, 18, "ac")).toBe("runs/2026-12-09_01-40-55/points/07/ac");
    expect(simPaths.raw("2026-12-09_04-12-03", 1, 1, "tran")).toBe("runs/2026-12-09_04-12-03/points/1/tran/out.raw");
    expect(pointFolder(18, 18)).toBe("18");
    expect(pointFolder(3, 120)).toBe("003");
  });
  it("reads a path as a run, a point or scratch, and old paths as the one-point run they become", () => {
    expect(parseSimPath("projects/p/divider/views/simulation/runs/2026-12-09_04-31-20/points/1/tran/out.raw")).toMatchObject({ cell: "projects/p/divider", kind: "point", run: "2026-12-09_04-31-20", point: 1, test: "tran", file: "out.raw" });
    expect(parseSimPath("/home/x/Qixi/projects/p/divider/views/simulation/scratch/2026-12-09_05-27-45/out.raw")).toMatchObject({ kind: "scratch", run: "2026-12-09_05-27-45", file: "out.raw", runRel: "scratch/2026-12-09_05-27-45" });
    expect(parseSimPath("projects/p/divider/views/simulation/runs/2026-12-09_04-31-20/run.json")).toMatchObject({ kind: "run", file: "run.json" });
    expect(parseSimPath("projects/p/divider/views/spice/tran/runs/2026-12-09_04-31-20/out.raw")).toMatchObject({ kind: "point", old: true, test: "tran", point: 1, runRel: "runs/2026-12-09_04-31-20" });
    expect(parseSimPath("projects/p/divider/views/spice/scratch/runs/2026-12-09_05-27-45/out.raw")).toMatchObject({ kind: "scratch", old: true });
    expect(parseSimPath("projects/p/divider/views/schematic/derived/circuit.cir")).toBeUndefined();
  });
  it("keeps the view's own names out of test names; new test files include the circuit where it is", () => {
    for (const n of ["runs", "scratch", "setup", "history", "knowledge"]) expect(testNameOk(n) && simNameOk(n)).toBe(false);
    expect(testNameOk("ac")).toBe(true);
    expect(newSimText("AC")).toContain(".include ../schematic/derived/circuit.cir");
  });
});

describe("setup.json (Q0016)", () => {
  const base = applySetupOps(emptySetup(["ac", "tran"]), [
    { op: "variable.set", variable: { name: "VDD", value: "9" } },
    { op: "parameter.set", parameter: { name: "RL", values: ["10k", "100k", "1M"] } },
    { op: "parameter.set", parameter: { name: "C3", range: { from: "10p", to: "47p", steps: 1 } } },
    { op: "corner.set", corner: { name: "Nominal", temp: 27 } },
    { op: "corner.set", corner: { name: "Hot, low supply", temp: 85, vars: { VDD: "8" } } },
    { op: "corner.set", corner: { name: "Cold, high supply", temp: -20, vars: { VDD: "10" } } },
    { op: "output.set", output: { test: "ac", name: "gain_1k", expr: "at(db20(V('/OUT')/V('/IN')), 1e3)", spec: { min: "19.5", max: "20.5" }, unit: "dB" } },
    { op: "options.set", options: { mode: "sweeps", jobs: 2 } },
  ]);
  it("round-trips through its text and says what's wrong", () => {
    expect(readSetup(setupText(base))).toEqual(base);
    expect(setupProblems(base, ["ac", "tran"])).toEqual([]);
    expect(setupProblems(applySetupOps(base, [{ op: "output.set", output: { test: "noise", name: "x", expr: "1" } }]), ["ac", "tran"])).toEqual(["Output x is for test noise, which isn't in the setup"]);
    expect(() => applySetupOps(base, [{ op: "binding.set", binding: { path: "X1", view: "extracted" } }])).toThrow(/only the schematic/);
    // A device's cell stays inside the knowledge base (setup.json may be agent-written).
    for (const cell of ["../../etc", "/etc", "projects/../../x", "C:\\x"]) expect(() => applySetupOps(base, [{ op: "binding.set", binding: { path: "X1", cell } }])).toThrow(/relative to the knowledge base/);
    expect(applySetupOps(base, [{ op: "binding.set", binding: { path: "X1", cell: "projects/p/dut" } }]).netlist.at(-1)).toMatchObject({ cell: "projects/p/dut" });
  });
  it("makes the points: parameters × corners, corner values over the variables", () => {
    expect(parameterValues({ name: "C3", range: { from: "10p", to: "47p", steps: 1, scale: "lin" } })).toEqual(["10p", "47p"]);
    const pts = setupPoints(base);
    expect(pts).toHaveLength(18);
    expect(pts[0]).toEqual({ n: 1, values: { VDD: "9", RL: "10k", C3: "10p" }, corner: "Nominal", temp: "27" });
    expect(pts[6]).toMatchObject({ corner: "Hot, low supply", values: { VDD: "8", RL: "10k" }, temp: "85" });
    expect(describePoints(base)).toBe("3 RL × 2 C3 × 3 corners = 18 points, 2 tests each");
    expect(setupPoints({ ...base, options: { ...base.options, mode: "single" } })).toEqual([{ n: 1, values: { VDD: "9" } }]);
    expect(pointSettings(pts[0]!, base, (n) => ["RL", "C3"].includes(n))).toEqual({ params: [["VDD", "9"]], alters: [["RL", "10k"], ["C3", "10p"]] });
    expect(pointSettings(pts[0]!, base).alters).toEqual([["C3", "10p"]]);
  });
  it("checks specs and builds the Results table with the worst point per corner", () => {
    expect(specPass({ min: "19.5", max: "20.5" }, 19.9)).toBe(true);
    expect(specPass({ min: "100k" }, 99e3)).toBe(false);
    expect(specPass(undefined, 1)).toBeUndefined();
    const line = (point: number, corner: string, v: number): ResultLine => ({ point, dir: String(point), values: {}, corner, tests: { ac: { state: "done", analyses: [], warnings: [], files: [] } }, outputs: { "ac/gain_1k": { value: v, pass: specPass({ min: "19.5", max: "20.5" }, v) } }, at: "t" });
    const rs = [line(1, "Nominal", 19.9), line(2, "Nominal", 19.6), line(3, "Hot, low supply", 19.4)].map((r) => ({ ...r, ...(pointPass(r) !== undefined ? { pass: pointPass(r)! } : {}) }));
    const t = resultsTable(base, readResults(rs.map((r) => JSON.stringify(r)).join("\n") + "\n{cut"));
    expect(t.points).toBe(3);
    expect(t.fail).toBe(1);
    expect(t.rows[0]!.cells["Nominal"]).toMatchObject({ worst: { point: 2, value: 19.6 }, min: 19.6, max: 19.9, failed: 0 });
    expect(t.rows[0]!.cells["Hot, low supply"]).toMatchObject({ failed: 1, worst: { point: 3, pass: false } });
  });
  it("describes a run as the History picker lists it", () => {
    expect(describeRun({ tests: ["ac", "tran"], at: "2026-12-09T01:40:55Z", points: 18, state: "done", kind: "run" }, "preamp_tb")).toBe("ac + tran · 01:40 · 18 points · preamp_tb");
    expect(describeRun({ tests: ["tran"], at: "2026-12-09T04:31:20Z", points: 1, state: "done", kind: "run", name: "open loop" }, "divider")).toBe("open loop · tran · 04:31 · divider");
  });
});

describe("setup values can't reach the deck as commands (batch 31 review fix 1)", () => {
  const PAYLOADS = ["5\n.control\nshell touch /tmp/pwned\n.endc", "85\nshell id", "1k; shell id", "`id`", "1k\rshell id", "'x'"];
  it("refuses them in every setup field that goes into a deck", () => {
    const s = emptySetup(["tran"]);
    for (const v of PAYLOADS) {
      expect(() => applySetupOps(s, [{ op: "variable.set", variable: { name: "VDD", value: v } }]), v).toThrow(/one SPICE value/);
      expect(() => applySetupOps(s, [{ op: "parameter.set", parameter: { name: "R2", values: ["1k", v] } }]), v).toThrow(/one SPICE value/);
      expect(() => applySetupOps(s, [{ op: "parameter.set", parameter: { name: "R2", range: { from: v, to: "2k", steps: 1 } } }]), v).toThrow(/one SPICE value/);
      expect(() => applySetupOps(s, [{ op: "corner.set", corner: { name: "Hot", temp: v } }]), v).toThrow(/number of °C/);
      expect(() => applySetupOps(s, [{ op: "corner.set", corner: { name: "Hot", vars: { VDD: v } } }]), v).toThrow(/one SPICE value/);
    }
    expect(() => applySetupOps(s, [{ op: "variable.set", variable: { name: "VDD\nshell", value: "1" } }])).toThrow(/must be a name/);
    expect(() => applySetupOps(s, [{ op: "parameter.set", parameter: { name: "R2;shell", values: ["1k"] } }])).toThrow(/must be a name/);
    expect(() => readSetup(JSON.stringify({ setupSchemaVersion: 1, variables: [{ name: "VDD", value: "1\nshell id" }] }))).toThrow(/setup.json/);
    // Ordinary values still pass.
    expect(applySetupOps(s, [{ op: "variable.set", variable: { name: "VDD", value: "9" } }, { op: "variable.set", variable: { name: "G", value: "{2*VDD}" } }, { op: "parameter.set", parameter: { name: "C3", values: ["10p", "4.7u", "1Meg", "-2.5e-3"] } }]).variables).toHaveLength(2);
  });
  it("buildRunDeck checks a point's values and a .step line's values itself", () => {
    const text = "T\n.include ../schematic/derived/circuit.cir\n.op\n.end";
    for (const v of PAYLOADS) {
      expect(() => buildRunDeck(text, "c\nR1 a 0 1k\n.end", { point: { params: [["VDD", v]], alters: [] } }), v).toThrow(/one SPICE value/);
      expect(() => buildRunDeck(text, "c\nR1 a 0 1k\n.end", { point: { params: [], alters: [["R1", v]] } }), v).toThrow(/one SPICE value/);
      expect(() => buildRunDeck(text, "c\nR1 a 0 1k\n.end", { point: { params: [], alters: [], temp: v } }), v).toThrow(/isn't a number/);
    }
    expect(() => buildRunDeck("T\n.op\n.step R1 list 1k 2k;shell\n.end", "c\nR1 a 0 1k\n.end")).toThrow(/Can't read|sweep value/);
    expect(buildRunDeck(text, "c\nR1 a 0 1k\n.end", { point: { params: [["VDD", "9"]], alters: [["R1", "2k"]], temp: "85" } }).deck).toMatch(/^alter R1 = 2k$/m);
  });
});

describe("setup.json v3: with the board's copper or as drawn (D0535)", () => {
  it("reads v1 and v2 as drawn, writes v3, and refuses a newer one", () => {
    for (const v of [1, 2]) {
      const old = readSetup(JSON.stringify({ setupSchemaVersion: v, tests: [{ name: "tran" }], options: { mode: "sweeps", keepWaveforms: "none" } }));
      expect(old.options).toEqual({ mode: "sweeps", keepWaveforms: "none", saveAll: false, copper: "drawn" });
      expect(readSetup(JSON.stringify({ setupSchemaVersion: v })).options.copper).toBe("drawn");
      expect(JSON.parse(setupText(old)).setupSchemaVersion).toBe(3);
    }
    const board = applySetupOps(readSetup('{"setupSchemaVersion":2}'), [{ op: "options.set", options: { copper: "board" } }]);
    expect(applySetupOps(readSetup(setupText(board)), [{ op: "options.set", options: { mode: "sweeps" } }]).options).toMatchObject({ copper: "board", mode: "sweeps" });
    expect(() => readSetup('{"setupSchemaVersion":4}')).toThrow();
  });
});

describe("setup.json v2: the config it runs (Q0021)", () => {
  it("reads a v1 setup as v2 with no config (the default); config.set names one and null clears it", () => {
    const old = readSetup(JSON.stringify({ setupSchemaVersion: 1, tests: [{ name: "tran" }], netlist: [{ path: "/", view: "schematic" }] }));
    expect(old.setupSchemaVersion).toBe(3);
    expect(old.config).toBeUndefined();
    const named = applySetupOps(old, [{ op: "config.set", config: "post-layout" }]);
    expect(named.config).toBe("post-layout");
    expect(JSON.parse(setupText(named))).toMatchObject({ setupSchemaVersion: 3, config: "post-layout", netlist: [{ path: "/", view: "schematic" }] });
    expect(applySetupOps(named, [{ op: "config.set", config: null }]).config).toBeUndefined();
    expect(describeSetupOps([{ op: "config.set", config: "WS-A" }])).toMatch(/config WS-A/);
  });
});
