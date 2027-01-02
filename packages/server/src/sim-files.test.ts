/**
 * Simulation files and run folders (D0124) through the live session, on
 * sim_tube (Ben's ECC83 preamp case): stand-ins added to the design on Run,
 * nodes with no DC path tied and named, parts with no electrical role left
 * out quietly, a multi-unit triode matched to a library model, sim files the
 * form rewrites only in its own lines, run folders on disk, an agent's risky
 * .control script held for the person's approval. Skips the ngspice parts
 * without ngspice.
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, loadProject, saveProject, saveProjectV24, SCHEMA_VERSION, type SessionClient, simTextHash, voltageOf } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { placeOf } from "./workspace.ts";
import { dcSolveFailed, findNgspice, plainNode } from "./sim/ngspice.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "sim-models"; // the add-on(s) under test (D0127)

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "sim-agent", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const ngspice = await findNgspice(true);

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: FIX });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());
const connect = (a: Actor) => connectSession(url, a, WebSocket as never);
async function open(c: SessionClient, name: string) {
  await c.call("cell.open", { id: `fixture/${name}` });
  return (await c.call("state.get", {}))!.project;
}
const sym = (p: Awaited<ReturnType<typeof open>>, ref: string) => Object.values(p.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]?.reference === ref)!;

describe("ngspice messages (no ngspice needed)", () => {
  it("a transient-op fallback is a failed DC solution; probe node names read as nets", () => {
    const log = "Warning: singular matrix:  check node probe_int_net-_p4-pm__xu1_7\nWarning: Dynamic gmin stepping failed\nWarning: source stepping failed\nNote: Transient op started\nNote: Transient op finished successfully";
    expect(dcSolveFailed(log)).toMatch(/fell back to a transient start/);
    expect(dcSolveFailed("No. of Data Rows : 1")).toBeUndefined();
    expect(plainNode("probe_int_net-_p4-pm__xu1_7", ["Net-_P4-PM_", "Net-_P4-P1_"])).toBe("net-_p4-pm_");
  });
});

describe("a real design saved as v12 (main before system-nav) and v13 migrates to v14 (no ngspice needed)", () => {
  it.each([12, 13])("v%i: stand-ins become fields, runs become run folders, other content (interconnect checks) stays", async (from) => {
    const project = await importKicadSchematic("sim_tube.kicad_sch", async (f) => readFileSync(join(FIX, "sim_tube", f), "utf8"));
    const files = saveProjectV24(project);
    const meta = JSON.parse(files["project.json"]!);
    files["project.json"] = JSON.stringify({ ...meta, schemaVersion: from });
    const j1 = Object.values(project.sheets)[0]!.symbols.find((s) => s.annotations[0]?.reference === "J1")!;
    // What a v12 save of D0097–D0099 held: stand-ins and runs inside the design.
    files["sim/setup/stand-ins.json"] = JSON.stringify({ [j1.uuid]: { uuid: "a1", symbolId: j1.uuid, standIn: "supply", params: { volts: "250" }, pins: {} } });
    files["sim/runs/r1.json"] = JSON.stringify({
      uuid: "r1", at: "2026-11-18T09:00:00.000Z", by: "Ben", analysis: { kind: "op" }, simulator: "ngspice-43 (shared library)", designHash: "d", netlistHash: "n",
      models: [{ ref: "J1", name: "VXJ1_sup", source: "stand-in", model: "stand-in: Supply (volts=250)" }], leftOut: [], warnings: [], plots: [], op: { voltages: { "/B+": 250 }, currents: {} },
    });
    if (from === 13) files["interconnect.json"] = JSON.stringify({ checks: { "row-1": { level: "verified", by: "Ben", kind: "human", at: "2026-11-19T00:00:00Z", hash: "h", history: [] } } });
    const loaded = loadProject(files);
    expect(loaded.project.schemaVersion).toBe(SCHEMA_VERSION);
    const saved = saveProject(loaded.project);
    expect(Object.keys(saved).filter((k) => k.startsWith("sim/"))).toEqual([]);
    const again = loadProject(saved).project;
    const j1again = Object.values(again.sheets)[0]!.symbols.find((s) => s.uuid === j1.uuid)!;
    expect(j1again.fields).toMatchObject({ "Zhinu.Sim.StandIn": "supply", "Zhinu.Sim.Params": "volts=250" });
    expect(again.sims?.["op"]?.text).toMatch(/^\.op$/m);
    expect(Object.keys(loaded.runFiles).sort()).toEqual(["sims/op/runs/2026-11-18_09-00-00/out.raw", "sims/op/runs/2026-11-18_09-00-00/run.json"]);
    if (from === 13) expect(again.interconnect?.checks["row-1"]?.level).toBe("verified");
  });
});

describe("netlist of sim_tube (no ngspice needed)", () => {
  it("mounting hole left out quietly; U1, J1, J2, J3 without a model", async () => {
    const c = await connect(ben);
    await open(c, "sim_tube");
    const n = await c.call("sim.netlist", {});
    expect(n.missing.map((m) => m.ref).sort()).toEqual(["J1", "J2", "J3", "U1"]);
    expect(n.text).not.toMatch(/H1/);
    c.close();
  });
});

describe.skipIf(!ngspice.available)("sim files and run folders with ngspice", () => {
  it("Run adds stand-ins as one design edit, ties the floating heater, writes a run folder", async () => {
    const c = await connect(ben);
    let p = await open(c, "sim_tube");
    const r = await c.call("sim.run", { analysis: { kind: "op" } });
    // J1 "POWER 250V" and J2 "HEATER 6.3V" got supply stand-ins; J3 "OUT" and U1 didn't (no stand-in fits).
    expect(r.added.map((x) => x.ref).sort()).toEqual(["J1", "J2"]);
    expect(r.noModel.map((x) => x.ref).sort()).toEqual(["J3", "U1"]);
    p = (await c.call("state.get", {}))!.project;
    expect(sym(p, "J1").fields).toMatchObject({ "Zhinu.Sim.StandIn": "supply" });
    expect(sym(p, "J2").fields["Zhinu.Sim.Note"]).toMatch(/automatic choice/);
    // The heater supply's nets only reach U1's heater (left out): tied to ground, named in plain words.
    expect(r.run.warnings.join(" ")).toMatch(/\/HTR1.*no DC path to ground.*tied it to ground through 1GΩ/);
    expect(r.run.error).toBeUndefined();
    expect(voltageOf(r.run, "B+")!.volts).toBeCloseTo(250, 3);
    // The run folder and the sim file.
    expect(p.sims?.["op"]?.text).toMatch(/^\.include \.\.\/schematic\/derived\/circuit\.cir$/m); // Q0016: the path from views/simulation/
    const files = await c.call("sim.files", {});
    const dir = files.dir!;
    // circuit.cir is derived (views/schematic/derived/), the run folder the spice view's (Qixi Q0008); run.dir stays design-relative.
    expect(existsSync(placeOf(dir, "circuit.cir"))).toBe(true);
    expect(readFileSync(placeOf(dir, "circuit.cir"), "utf8")).toMatch(/^R_ZHINU_DC1 \S+ 0 1G$/m);
    const run = files.runs[0]!;
    // Q0016: one run shape, a one-point run: runs/<time>/points/1/op/ with run.json (format 2), results.jsonl and the frozen test file beside it.
    expect(run.dir).toMatch(/^sims\/runs\/\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d(-\d+)?\/points\/1\/op$/);
    expect(placeOf(dir, run.dir)).toMatch(/views\/simulation\/runs\//);
    expect(readdirSync(placeOf(dir, run.dir)).sort()).toEqual(["deck.cir", "log.txt", "out.raw"]);
    const runDir = join(placeOf(dir, run.dir), "../../..");
    expect(readdirSync(runDir).sort()).toEqual(["op.cir", "points", "results.jsonl", "run.json"]);
    const rec = JSON.parse(readFileSync(join(runDir, "run.json"), "utf8"));
    expect(rec).toMatchObject({ runSchemaVersion: 2, tests: ["op"], points: 1, pointsDone: 1, state: "done", by: "Ben", standIns: expect.arrayContaining([expect.objectContaining({ ref: "J1", standIn: "supply", auto: true })]) });
    expect(rec.cells[0]).toMatchObject({ role: "testbench", source: "schematic" });
    expect(rec.ties[0].nets).toEqual(expect.arrayContaining(["/HTR1"]));
    expect(readFileSync(join(placeOf(dir, run.dir), "deck.cir"), "utf8")).toMatch(/\* \.op {3}\(run from the \.control block at the end\)/);
    expect(files.sims[0]!.latest?.outOfDate).toBe(false);
    // Changing a value makes it out of date.
    await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: sym(p, "R1").uuid, name: "Value", value: "220k" } } });
    expect((await c.call("sim.files", {})).sims[0]!.latest?.outOfDate).toBe(true);
    c.close();
  });

  it("the multi-unit triode uses a library model with no pin map (pins matched per unit)", async () => {
    const c = await connect(agent);
    await open(c, "sim_tube");
    const w = await c.call("sim.model.write", {
      part: { mpn: "ECC83", aliases: ["12AX7"] },
      form: "behavioural",
      name: "ECC83_TEST",
      ports: ["a1", "g1", "k1", "a2", "g2", "k2", "f1", "f2"],
      text: [
        ".subckt ECC83_TEST a1 g1 k1 a2 g2 k2 f1 f2",
        "B1 a1 k1 I=3.39m*pwr(max(v(g1,k1)+v(a1,k1)/100,0),1.5)",
        "B2 a2 k2 I=3.39m*pwr(max(v(g2,k2)+v(a2,k2)/100,0),1.5)",
        "Rak1 a1 k1 100Meg",
        "Rak2 a2 k2 100Meg",
        "Rg1 g1 k1 1G",
        "Rg2 g2 k2 1G",
        "Rh f1 f2 21",
        ".ends ECC83_TEST",
      ].join("\n"),
      datasheet: { source: "test: a 3/2-power triode, not a datasheet" },
      method: "Child-Langmuir triode per section, for the test",
      numbers: [{ name: "K", value: "3.39m", from: "FITTED" }],
      checks: [{ id: "ia", quantity: "Ia at Va 250 V, Vg -2 V", unit: "A", bench: "VA a 0 DC 250\nVG g 0 DC -2\nXDUT a g 0 0 0 0 0 0 {model}", analysis: "op", measure: { kind: "at", vector: "-i(va)" }, points: [{ expect: 0.0012, rel: 0.05, from: "FITTED" }] }],
    } as never);
    expect(w.validation?.pass, w.validateError ?? JSON.stringify(w.validation)).toBe(true);
    const n = await c.call("sim.netlist", {});
    const u1 = n.elements.find((e) => e.ref === "U1")!;
    expect(u1.source).toBe("library");
    // a1 → pin 6 (A of unit 1), g1 → 7, k1 → 8, a2 → 1 (A of unit 2, not placed: not connected), f1 → 4 (F1), f2 → 9 (F2).
    expect(Object.fromEntries(u1.pins.map((x) => [x.port, x.pin]))).toEqual({ a1: "6", g1: "7", k1: "8", a2: "1", g2: "2", k2: "3", f1: "4", f2: "9" });
    expect(u1.pins.find((x) => x.port === "a2")!.net).toBeUndefined();
    const r = await c.call("sim.run", { sim: "op" });
    expect(r.run.error).toBeUndefined();
    expect(r.run.models.find((m) => m.ref === "U1")?.source).toBe("library");
    // The Inspector's view of a part's model.
    const part = await c.call("sim.part", { symbol: sym((await c.call("state.get", {}))!.project, "J1").uuid });
    expect(part).toMatchObject({ ref: "J1", source: "stand-in", standIn: { id: "supply", auto: true } });
    expect(part.lines[0]).toMatch(/^VXJ1_sup \/B\+ GND DC 250$/);
    c.close();
  });

  it("the form rewrites only its lines; scratch decks; an agent's risky .control waits for approval", async () => {
    const c = await connect(ben);
    const p = await open(c, "sim_tube");
    const extra = ["Transient check", ".include ../circuit.cir", "* my note", ".tran 1u 1m", ".meas tran vk max v(/K1)", ".options reltol=1e-4", ".end"].join("\n");
    await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "tr", text: extra } } });
    const r = await c.call("sim.run", { sim: "tr", analysis: { kind: "tran", stop: "2m", step: "2u" } });
    expect(r.log).toMatch(/vk\s+=/);
    const now = (await c.call("state.get", {}))!.project.sims!["tr"]!.text;
    expect(now).toBe(extra.replace(".tran 1u 1m", ".tran 2u 2m"));
    void p;

    // An agent's quick deck (sim_run_deck) runs against circuit.cir, saved under sims/scratch/runs/.
    const a = await connect(agent);
    const ctx: ToolContext = { call: ((m: never, x: never) => a.call(m, x)) as ToolContext["call"], project: async () => (await a.call("state.get", {}))?.project };
    const deck = await runTool("sim_run_deck", { lines: ".tran 1u 200u\n.meas tran vb max v(/B+)" }, ctx);
    expect(deck.isError, deck.text).toBe(false);
    expect(deck.text).toMatch(/vb\s+=\s+2\.5\d*e\+02/);
    expect(deck.text).toMatch(/Run folder: sims\/scratch\/\d{4}/);
    const risky = await runTool("sim_run_deck", { lines: ".op\n.control\nshell ls\n.endc" }, ctx);
    expect(risky.isError).toBe(true);
    expect(risky.text).toMatch(/approves/);

    // An agent writes a sim file whose script sets where ngspice writes: it waits for Ben's approval.
    const write = await runTool("sim_file_write", { name: "agentscript", text: "Agent script\n.include ../circuit.cir\n.op\n.control\nset rawfile=/tmp/elsewhere.raw\nop\nwrite out.raw all\n.endc\n.end" }, ctx);
    expect(write.text).toMatch(/runs only after the person approves it/);
    expect(write.text).toMatch(/^\+ set rawfile=\/tmp\/elsewhere\.raw$/m);
    await expect(a.call("sim.run", { sim: "agentscript" })).rejects.toThrow(/approves/);
    const f = (await c.call("sim.files", {})).sims.find((x) => x.name === "agentscript")!;
    expect(f.needsApproval).toBe(true);
    await expect(a.call("dispatch", { commands: { type: "sim.file.approve", args: { name: "agentscript", hash: f.hash } } })).rejects.toThrow();
    await c.call("dispatch", { commands: { type: "sim.file.approve", args: { name: "agentscript", hash: simTextHash(f.text) } } });
    const ok = await a.call("sim.run", { sim: "agentscript" });
    expect(ok.run.error).toBeUndefined();
    expect(ok.run.op).toBeTruthy();

    // Remove a run; clean old raw data.
    const runs = (await c.call("sim.files", {})).runs;
    const dir = (await c.call("sim.files", {})).dir!;
    await c.call("sim.runs.remove", { dir: runs[0]!.dir });
    expect(existsSync(placeOf(dir, runs[0]!.dir))).toBe(false);
    expect(existsSync(join(placeOf(dir, runs[0]!.dir), "../../.."))).toBe(runs[0]!.sim === "scratch"); // the whole run went (a scratch run's folder is its point's)
    await expect(c.call("sim.runs.remove", { dir: "../../etc" })).rejects.toThrow(/isn't a run folder/);
    await expect(c.call("sim.runs.remove", { dir: "sims/runs/.." })).rejects.toThrow(/isn't a run folder/);
    await expect(c.call("sim.runs.remove", { dir: "sims/../runs/2026-11-20_03-45-33" })).rejects.toThrow(/isn't a run folder/);
    expect(existsSync(placeOf(dir, "sims/runs"))).toBe(true);
    const cleaned = await c.call("sim.runs.clean", { keep: 0 });
    expect(cleaned.removed.every((x) => x.endsWith("/out.raw"))).toBe(true);
    expect((await c.call("sim.files", {})).runs.filter((x) => x.sim !== "scratch").every((x) => !x.files.includes("out.raw") && x.files.includes("deck.cir"))).toBe(true);
    a.close();
    c.close();
  });

  it("every rerun is kept (Q0016, Ben: \"Keep all\"); raw results kept per the person's preference (D0158)", async () => {
    const c = await connect(ben);
    await open(c, "sim_divider");
    const first = await c.call("sim.run", { sim: "rerun", analysis: { kind: "op" } });
    const dir = (await c.call("sim.files", {})).dir!;
    // Nothing changed: the new run is kept beside the old one (D0158 replaced it; Q0016 keeps every run until deleted).
    const again = await c.call("sim.run", { sim: "rerun" });
    expect(again.run.dir).not.toBe(first.run.dir);
    expect(existsSync(placeOf(dir, first.run.dir!))).toBe(true);
    const runsOf = async () => (await c.call("sim.files", {})).runs.filter((r) => r.sim === "rerun");
    expect(await runsOf()).toHaveLength(2);
    // Default (Q0016): every run keeps out.raw. Ben's preference 1 (or the chat's set_preference): only the newest keeps it.
    expect((await runsOf()).every((r) => r.files.includes("out.raw"))).toBe(true);
    await expect(c.call("prefs.set", { prefs: { simKeepRaw: -1 } })).rejects.toThrow(/whole number/);
    const a = await connect(agent);
    const ctx: ToolContext = { call: ((m: never, x: never) => a.call(m, x)) as ToolContext["call"], project: async () => (await a.call("state.get", {}))?.project };
    expect((await runTool("set_preference", { simKeepRaw: 1 }, ctx)).text).toMatch(/simKeepRaw = 1/);
    expect((await c.call("prefs.get", {})).simKeepRaw).toBe(1);
    await c.call("sim.run", { sim: "rerun" });
    const runs = await runsOf();
    expect(runs).toHaveLength(3);
    expect(runs.map((r) => r.files.includes("out.raw"))).toEqual([true, false, false]);
    expect(runs.every((r) => r.files.includes("deck.cir") && r.files.includes("log.txt"))).toBe(true);
    await c.call("prefs.set", { prefs: { simKeepRaw: 0 } });
    a.close();
    c.close();
  });

  it("a refused run changes nothing in the design; an agent can't include files outside the workspace", async () => {
    const a = await connect(agent);
    await open(a, "sim_clock");
    const before = (await a.call("state.get", {}))!.project;
    expect(sym(before, "Y1").fields["Zhinu.Sim.StandIn"]).toBeUndefined();
    await expect(a.call("sim.run", { text: ".op\n.control\necho hi; shell touch /tmp/zhinu-p\n.endc" })).rejects.toThrow(/approves the exact text/);
    await expect(a.call("sim.run", { text: ".include /etc/hostname\n.op" })).rejects.toThrow(/reads \/etc\/hostname, outside the knowledge base/);
    await expect(a.call("sim.run", { text: "*ng_script\n.include ../circuit.cir\nshell ls" })).rejects.toThrow(/approves the exact text/);
    const after = (await a.call("state.get", {}))!.project;
    expect(sym(after, "Y1").fields["Zhinu.Sim.StandIn"]).toBeUndefined();
    expect(Object.keys(after.sims ?? {})).toEqual(Object.keys(before.sims ?? {}));
    a.close();
  });

  it("an agent runs a design whose part has one of Qixi's own generic models, and no other file by that way", async () => {
    const a = await connect(agent);
    await open(a, "sim_clock");
    const uuid = sym((await a.call("state.get", {}))!.project, "Y1").uuid;
    const lib = (value: string) => a.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid, name: "Sim.Library", value } }] as never, why: "test" });
    for (const other of ["${ZHINU_GENERIC}/../zhinu_crystal.lib", "${ZHINU_GENERIC}/not_ours.lib", "/etc/hostname"]) {
      await lib(other);
      await expect(a.call("sim.run", { text: ".op" }), other).rejects.toThrow(/outside the knowledge base/);
    }
    await lib("${ZHINU_GENERIC}/zhinu_crystal.lib");
    expect((await a.call("sim.run", { text: ".op" })).log).not.toMatch(/outside the knowledge base/);
    a.close();
  });

  it("when the DC solve fails, the operating point says so and has no numbers", async () => {
    const c = await connect(ben);
    await open(c, "sim_clock");
    // A stiff exponential with no gmin or source stepping: ngspice falls back to a "transient op" that is not a DC solution.
    const r = await c.call("sim.run", { text: "V9 za 0 DC 500\nR9 za zb 1k\nB9 zb 0 I=1e-14*(exp(v(zb)/0.002)-1)\nC9 zb 0 1n\n.options gminsteps=0 srcsteps=0 itl1=5\n.op" });
    expect(r.log).toMatch(/Transient op started/);
    expect(r.run.error, r.log).toMatch(/couldn't solve the DC operating point.*no values are shown/);
    expect(r.run.op).toBeUndefined();
    expect(r.recorded).toBe(false);
    c.close();
  }, 60_000);
});
