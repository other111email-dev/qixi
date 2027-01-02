import { describe, expect, it } from "vitest";
import { Engine } from "./engine.ts";
import { buildRunDeck, newSimText, runFolderName, setFormLines, simFileRisks, simForm, simTextHash, stepFromLine } from "./sim-files.ts";
import { migratedRunFiles } from "./sim-migrate.ts";
import { parseRaw } from "./sim-raw.ts";
import { autoStandIn, standInById, standInParams } from "./sim-standins.ts";
import { floatingNodes, voltageLoops } from "./spice-dc.ts";
import { loadProject, saveProject } from "./storage.ts";
import { SCHEMA_VERSION } from "./model.ts";
import type { SimRun } from "./sim.ts";

describe("sim files: the form is a thin view (D0124)", () => {
  const file = ["Bias check", ".include ../circuit.cir", "* keep me", ".param rl=10k", ".tran 1u 10m", ".meas tran vpk max v(/OUT)", ".temp 85", ".control", "print v(/OUT)", ".endc", ".end"].join("\n");
  it("finds its lines and lists every other line", () => {
    const f = simForm(file);
    expect(f.analysis).toMatchObject({ kind: "tran", step: "1u", stop: "10m" });
    expect(f.temp).toBe("85");
    expect(f.includesCircuit).toBe(true);
    expect(f.hasControl).toBe(true);
    expect(f.other.map((o) => o.text)).toEqual(["* keep me", ".param rl=10k", ".meas tran vpk max v(/OUT)", ".control", "print v(/OUT)", ".endc"]);
  });
  it("rewrites only those lines, adds missing ones after the include", () => {
    const next = setFormLines(file, { analysis: { kind: "ac", start: "10", stop: "100k", points: 50, sweep: "dec" }, temp: "", step: { ref: "R5", values: ["1k", "2k"] } });
    expect(next.split("\n")).toEqual(["Bias check", ".include ../circuit.cir", ".step R5 list 1k 2k", "* keep me", ".param rl=10k", ".ac dec 50 10 100k", ".meas tran vpk max v(/OUT)", ".control", "print v(/OUT)", ".endc", ".end"]);
    expect(simForm(newSimText("Op")).analysis).toEqual({ kind: "op" });
  });
  it("reads .step: list, start stop increment, param", () => {
    expect(stepFromLine(".step R5 list 1k 2k")).toEqual({ ref: "R5", values: ["1k", "2k"] });
    expect(stepFromLine(".step V1 1 3 1")?.values).toEqual(["1", "2", "3"]);
    expect(stepFromLine(".step param rl list 1k 10k")).toEqual({ ref: "rl", values: ["1k", "10k"], param: true });
  });
});

describe("the run deck", () => {
  const circuit = "* circuit.cir: generated\nR1 /IN /OUT 1k\nR2 /OUT GND 1k\nV1 /IN GND DC 5\n";
  it("inlines circuit.cir, runs the analyses from a .control block, steps with alter", () => {
    const d = buildRunDeck(["Divider", ".include ../circuit.cir", ".op", ".step R2 list 1k 3k", ".end"].join("\n"), circuit, { elementName: (r) => r });
    expect(d.deck).toMatch(/^R1 \/IN \/OUT 1k$/m);
    expect(d.deck).toMatch(/^\* \.op {3}\(run from/m);
    expect(d.commands).toEqual([["alter R2 = 1k", "op"], ["alter R2 = 3k", "op"]]);
    expect(d.deck).toMatch(/write out\.raw all\n.*alter R2 = 3k/s);
    expect(d.deck).toContain("set filetype=binary"); // D0587
    expect(d.deck.trimEnd().endsWith(".end")).toBe(true);
  });
  it("a file's own .control runs as written, after Zhinü's setting for text output", () => {
    const d = buildRunDeck(["Mine", ".include ../circuit.cir", ".control", "op", "print v(/OUT)", ".endc", ".end"].join("\n"), circuit);
    expect(d.ownControl).toBe(true);
    expect(d.commands).toEqual([]);
    const i = d.deck.indexOf("set filetype=ascii");
    expect(i).toBeGreaterThan(0);
    expect(i).toBeLessThan(d.deck.indexOf("print v(/OUT)"));
    expect(d.deck).toMatch(/added by Zhinü: the last result to out\.raw/);
  });
  it("needs an analysis; .step only without its own script", () => {
    expect(() => buildRunDeck("X\n.include ../circuit.cir\n.end", circuit)).toThrow(/no analysis/);
    expect(() => buildRunDeck("X\n.step R1 list 1 2\n.control\nop\n.endc", circuit)).toThrow(/\.step works only/);
  });
});

describe("what an agent's sim file needs approval for (D0124): an allowlist", () => {
  const lines = (text: string) => simFileRisks(text).map((r) => r.line);
  it("every .control line, whatever the spelling (the review's bypasses)", () => {
    expect(lines(["T", ".control", "echo hi; shell touch /tmp/p", ".endc"].join("\n"))).toEqual([2]);
    expect(lines(["T", ".control", "alias q shell", "q touch /tmp/p", ".endc"].join("\n"))).toEqual([2, 3]);
    expect(lines(["T", ".control", "set c = shell", "$c ls", ".endc"].join("\n"))).toEqual([2, 3]);
    expect(lines(["T", ".control", "op", "write out.raw all", ".endc"].join("\n"))).toEqual([2, 3]);
  });
  it("an *ng_script title, backquotes, files outside", () => {
    expect(lines(["*ng_script", "shell ls"].join("\n"))).toEqual([0]);
    expect(lines(["T", "R1 a b `ls`"].join("\n"))).toEqual([1]);
    expect(lines(["T", ".include /home/user/.ssh/id_rsa", ".include '~/x'", ".lib ../../x.lib tt", ".inc ${HOME}/a"].join("\n"))).toEqual([1, 2, 3, 4]);
  });
  it("plain sim files need nothing", () => {
    expect(lines(["T", ".include ../circuit.cir", ".include models/opa.lib", ".lib corners.lib tt", ".lib tt", ".param r=1k", ".tran 1u 1m", ".meas tran v max v(out)", ".end"].join("\n"))).toEqual([]);
    expect(lines(["T", ".include models/x.lib"].join("\n"))).toEqual([]);
    expect(simFileRisks("T\n.include models/x.lib", { pathOk: () => false }).map((r) => r.line)).toEqual([1]);
  });
});

describe("who wrote a sim file (D0124)", () => {
  const agent = { kind: "agent" as const, id: "a", model: "m", provider: "p" };
  const ben = { kind: "human" as const, id: "Ben" };
  const risky = ["Agent", ".include ../circuit.cir", ".op", ".control", "shell ls", ".endc", ".end"].join("\n");
  const fresh = () => new Engine(loadProject({ "project.json": JSON.stringify({ format: "zhinu", schemaVersion: 22, name: "t", rootFile: "r.kicad_sch", sheets: { "r.kicad_sch": "sheets/r.json" }, warnings: [] }), "sheets/r.json": JSON.stringify({ file: "r.kicad_sch", uuid: "s", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], paper: { x: 297, y: 210 } }) }).project, { now: () => "2026-11-20T00:00:00Z", newId: () => Math.random().toString(36).slice(2) } as never);
  it("a person's edit keeps an agent's unapproved risky lines agent-written; editing them out or approving makes it the person's", () => {
    const e = fresh();
    e.dispatch(agent, { type: "sim.file.write", args: { name: "s", text: risky } });
    e.dispatch(ben, { type: "sim.file.write", args: { name: "s", text: risky.replace(".op", ".tran 1u 1m") } });
    expect(e.state.sims!["s"]!.author).toBe("agent");
    e.dispatch(ben, { type: "sim.file.write", args: { name: "s", text: risky.replace("shell ls", "shell pwd") } });
    expect(e.state.sims!["s"]!.author).toBe("human");
    const e2 = fresh();
    e2.dispatch(agent, { type: "sim.file.write", args: { name: "s", text: risky } });
    expect(() => e2.dispatch(agent, { type: "sim.file.approve", args: { name: "s", hash: simTextHash(risky) } })).toThrow();
    e2.dispatch(ben, { type: "sim.file.approve", args: { name: "s", hash: simTextHash(risky) } });
    e2.dispatch(ben, { type: "sim.file.write", args: { name: "s", text: risky.replace(".op", ".tran 1u 1m") } });
    expect(e2.state.sims!["s"]!.author).toBe("human");
  });
  it("a run's copy put back by a person waits for approval when it has risky lines, and only then", () => {
    const e = fresh();
    e.dispatch(ben, { type: "sim.file.write", args: { name: "s", text: risky, copied: true } });
    expect(e.state.sims!["s"]).toMatchObject({ author: "agent" });
    expect(e.state.sims!["s"]!.approved).toBeUndefined();
    e.dispatch(ben, { type: "sim.file.write", args: { name: "s", text: "T\n.op\n.end", copied: true } });
    expect(e.state.sims!["s"]!.author).toBe("human");
    // Approved once, the same words need no second yes.
    e.dispatch(ben, { type: "sim.file.write", args: { name: "s", text: risky, copied: true } });
    e.dispatch(ben, { type: "sim.file.approve", args: { name: "s", hash: simTextHash(risky) } });
    e.dispatch(ben, { type: "sim.file.write", args: { name: "s", text: "T\n.op\n.end" } });
    e.dispatch(ben, { type: "sim.file.write", args: { name: "s", text: risky, copied: true } });
    expect(e.state.sims!["s"]!.approved?.hash).toBe(simTextHash(risky));
  });
});

describe("DC paths to ground", () => {
  it("finds a supply that only feeds a heater, series capacitors, a MOSFET gate; subcircuits by their insides", () => {
    const deck = [
      "title",
      "VH h1 h2 DC 6.3", "RH h1 h2 21",
      "V1 in 0 DC 5", "C1 in mid 1u", "C2 mid 0 1u",
      "M1 d g 0 0 nm", ".model nm NMOS",
      "RD in d 1k",
      "XU1 in out2 buf",
      ".subckt buf a y", "E1 y 0 a 0 1", ".ends buf",
      "XU2 in iso mystery",
    ].join("\n");
    const f = floatingNodes(deck);
    expect(f).toEqual(expect.arrayContaining([["h1", "h2"], ["mid"], ["g"]]));
    expect(f.flat()).not.toContain("out2");
    expect(f.flat()).not.toContain("iso"); // unknown subcircuit: assumed to conduct
  });
});

describe("loops of voltage sources", () => {
  it("a supply stand-in on the input in parallel with the signal source", () => {
    expect(voltageLoops("t\nVXP1_sup GND /IN DC 9\nV1 /IN GND DC 0 SIN( 0 0.5 1k )\nR1 /IN x 1k\nL1 x 0 1m\nV2 x 0 1")).toEqual([
      { elements: ["V1", "VXP1_sup"], nodes: ["/in", "0"] },
      { elements: ["V2", "L1"], nodes: ["x", "0"] },
    ]);
  });
});

describe("automatic stand-ins (D0124)", () => {
  it("only when the part says what it is; supplies only on connectors that say power", () => {
    expect(autoStandIn("J1", "Connector_Generic:Conn_01x02", "POWER 250V", 2)).toBe("supply");
    expect(autoStandIn("J2", "Connector_Generic:Conn_01x02", "HEATER 6.3V", 2)).toBe("supply");
    expect(autoStandIn("P2", "ecc83-pp:CONN_2", "OUT", 2)).toBeUndefined();
    expect(autoStandIn("P1", "ecc83-pp:CONN_2", "IN", 2)).toBeUndefined();
    expect(autoStandIn("U1", "Amplifier_Operational:LM358", "LM358", 8)).toBe("opamp");
    expect(autoStandIn("Y1", "Oscillator:XO32", "1MHz", 4)).toBe("oscillator");
    expect(standInParams(standInById("supply")!, "HEATER 6.3V", {})).toEqual({ volts: "6.3" });
  });
});

describe("format v12/v13 → v14 (D0124)", () => {
  it.each([12, 13])("from v%i (main's designs are v12): stand-ins become fields on the parts; runs become run folders and sim files, and survive load + save + load", (from) => {
    const sheet = { file: "r.kicad_sch", uuid: "s", libSymbols: {}, symbols: [{ uuid: "u1", libId: "x:R", at: { x: 0, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: "J1", Value: "PWR" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, annotations: [{ path: "/", reference: "J1", unit: 1 }], pins: {} }], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], paper: { x: 297, y: 210 } };
    const run: SimRun = {
      uuid: "r1", at: "2026-11-19T10:00:00.000Z", by: "Ben", analysis: { kind: "tran", stop: "1m" }, simulator: "ngspice-43", designHash: "d", netlistHash: "n",
      models: [{ ref: "J1", name: "VXJ1_sup", source: "stand-in", model: "stand-in: Supply (volts=12)" }], leftOut: [], warnings: [], log: "ok",
      plots: [{ schemaVersion: 1, title: "transient", x: { name: "time", unit: "s", values: [0, 1e-3] }, traces: [{ name: "V(/OUT)", unit: "V", y: [0, 2] }] }],
    };
    const files: Record<string, string> = {
      "project.json": JSON.stringify({ format: "zhinu", schemaVersion: from, name: "t", rootFile: "r.kicad_sch", sheets: { "r.kicad_sch": "sheets/r.json" }, warnings: [] }),
      "sheets/r.json": JSON.stringify(sheet),
      "sim/setup/stand-ins.json": JSON.stringify({ u1: { uuid: "a", symbolId: "u1", standIn: "supply", params: { volts: "12" }, pins: {}, why: "bench supply" } }),
      "sim/runs/r1.json": JSON.stringify(run),
    };
    const { project, runFiles } = loadProject(files);
    const j1 = project.sheets["r.kicad_sch"]!.symbols[0]!;
    expect(j1.fields).toMatchObject({ "Zhinu.Sim.StandIn": "supply", "Zhinu.Sim.Params": "volts=12", "Zhinu.Sim.Note": "bench supply" });
    expect(project.sims?.["tran"]?.text).toMatch(/^\.tran \S+ 1m$/m);
    const dir = "sims/tran/runs/2026-11-19_10-00-00";
    expect(Object.keys(runFiles).sort()).toEqual([`${dir}/log.txt`, `${dir}/out.raw`, `${dir}/run.json`]);
    expect(JSON.parse(runFiles[`${dir}/run.json`]!)).toMatchObject({ sim: "tran", migrated: true, standIns: [{ ref: "J1" }] });
    const raw = parseRaw(runFiles[`${dir}/out.raw`]!);
    expect(raw[0]!.vectors.map((v) => v.name)).toEqual(["time", "v(/out)"]);
    // Saved again: no sim/ files, the sim file is there.
    const saved = saveProject(project);
    expect(Object.keys(saved).filter((k) => k.startsWith("sim/"))).toEqual([]);
    expect(saved["sims/tran.cir"]).toBe(project.sims!["tran"]!.text.endsWith("\n") ? project.sims!["tran"]!.text : `${project.sims!["tran"]!.text}\n`);
    const again = loadProject(saved).project;
    expect(again.sims?.["tran"]?.text.trimEnd()).toBe(project.sims!["tran"]!.text.trimEnd());
    expect(again.sheets["r.kicad_sch"]!.symbols[0]!.fields["Zhinu.Sim.StandIn"]).toBe("supply");
    expect(again.schemaVersion).toBe(SCHEMA_VERSION);
  });
});

it("a run's folder is named by its time, whatever the file says the time is", () => {
  expect(runFolderName("2026-12-01T10:00:00.000Z")).toBe("2026-12-01_10-00-00");
  expect(runFolderName("../../../../x/y")).not.toMatch(/[./\\]/);
});

it("a simulation without a line of its own takes what its host says of the rest (\"*\", Qixi Q0063)", () => {
  const files = { "project.json": JSON.stringify({ format: "zhinu", schemaVersion: 22, name: "t", rootFile: "r.kicad_sch", sheets: { "r.kicad_sch": "sheets/r.json" }, warnings: [] }), "sheets/r.json": JSON.stringify({ file: "r.kicad_sch", uuid: "s", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], paper: { x: 297, y: 210 } }), "sims/a.cir": "a\n.op\n", "sims/constructor.cir": "a\n.op\n", "sims/b.cir": "b\n.op\n" };
  const authors = (meta?: object) => Object.fromEntries(Object.entries(loadProject({ ...files, ...(meta ? { "sims/sims.json": JSON.stringify(meta) } : {}) }).project.sims!).map(([k, v]) => [k, v.author]));
  expect(authors()).toEqual({ a: "human", b: "human", constructor: "human" });
  expect(authors({ b: { author: "human" }, "*": { author: "agent" } })).toEqual({ a: "agent", b: "human", constructor: "agent" });
});
