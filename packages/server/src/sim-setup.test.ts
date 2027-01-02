/**
 * The simulation view's setup and runs (Qixi Q0016, batch 31 f7) through the live session, on sim_divider
 * (V1 = 12 V, R1 = 10k, R2 = 4.7k): a sweep of R2 over two corners as four points, each its own ngspice job,
 * outputs evaluated in Python and checked against a spec, the run kept with its frozen setup; name, what changed
 * since, as it ran, restore, undo, stop and resume, re-evaluate. Skips without ngspice.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectDrcItems } from "@zhinu/board";
import { boardStack, copperKey, PARASITICS_CALCULATION } from "@zhinu/board/parasitics";
import { type Actor, connectSession, pinLocation, RAW_MAX, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { findNgspice } from "./sim/ngspice.ts";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "layout,parasitics"; // for the run with the board's capacitance (D0535)

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const ben: Actor = { kind: "human", id: "Ben" };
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
const TRAN = "Divider check\n.include ../schematic/derived/circuit.cir\n.tran 1u 10u\n.end\n";

async function divider(c: SessionClient) {
  await c.call("cell.open", { id: "fixture/sim_divider" });
  await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "tran", text: TRAN } } });
}

describe("setup.json through commands (no ngspice needed)", () => {
  it("with no cell open says so, not a TypeError (batch 40 rf)", async () => {
    const c = await connect(ben);
    await expect(c.call("sim.setup.get", {})).rejects.toThrow(/No cell is open/);
  });

  it("edits, says its points and problems, keeps a history, undoes", async () => {
    const c = await connect(ben);
    await divider(c);
    const empty = await c.call("sim.setup.get", {});
    expect(empty.exists).toBe(false);
    expect(empty.tests).toContain("tran");
    const e = await c.call("sim.setup.edit", { ops: [
      { op: "test.set", test: { name: "tran" } },
      { op: "parameter.set", parameter: { name: "R2", values: ["4.7k", "10k"] } },
      { op: "corner.set", corner: { name: "Nominal", temp: "27" } },
      { op: "corner.set", corner: { name: "Hot", temp: "85" } },
      { op: "output.set", output: { test: "tran", name: "vout", expr: "average(V(\"/VOUT\"))", spec: { min: "3", max: "5" }, unit: "V" } },
      { op: "options.set", options: { mode: "sweeps", jobs: 2 } },
    ], why: "sweep R2 at two temperatures" });
    expect(e.problems).toEqual([]);
    const got = await c.call("sim.setup.get", {});
    expect(got.exists).toBe(true);
    expect(got.points).toBe("2 R2 × 2 corners = 4 points");
    expect(got.history.at(-1)).toMatchObject({ by: "Ben", what: "setup", why: "sweep R2 at two temperatures" });
    expect(got.dir).toMatch(/views[\\/]simulation$/);
    expect(existsSync(join(got.dir!, "setup.json"))).toBe(true);
    await c.call("sim.setup.edit", { ops: [{ op: "variable.set", variable: { name: "VDD", value: "9" } }] });
    const u = await c.call("sim.setup.undo", {});
    expect(u.undid).toBe("VDD = 9");
    expect(u.setup.variables).toEqual([]);
    await expect(c.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "runs" } }] })).rejects.toThrow(/can't be a test name/);
    // Review fix 1: values that would put commands in the deck are refused, by edit, by write and in a hand-written file.
    await expect(c.call("sim.setup.edit", { ops: [{ op: "variable.set", variable: { name: "VDD", value: "5\n.control\nshell touch /tmp/pwned\n.endc" } }] })).rejects.toThrow(/one SPICE value/);
    await expect(c.call("sim.setup.edit", { ops: [{ op: "corner.set", corner: { name: "Hot", temp: "85\nshell id" } }] })).rejects.toThrow(/°C/);
    await expect(c.call("sim.setup.write", { setup: { setupSchemaVersion: 1, tests: [{ name: "tran" }], variables: [{ name: "X", value: "1;shell id" }] } as never })).rejects.toThrow(/one SPICE value/);
    // Review fix 6: an agent can't start a run of more than 200 points (checked before anything runs).
    const agent = await connect({ kind: "agent", id: "a1", model: "test-model", provider: "test", onBehalfOf: "Ben" });
    await agent.call("cell.open", { id: "fixture/sim_divider" });
    await agent.call("sim.setup.edit", { ops: [{ op: "parameter.set", parameter: { name: "R2", range: { from: "1k", to: "10k", steps: 120 } } }] });
    await expect(agent.call("sim.setup.run", { wait: true })).rejects.toThrow(/at most 200/);
    await agent.call("sim.setup.edit", { ops: [{ op: "parameter.set", parameter: { name: "R2", values: ["4.7k", "10k"] } }] });
    agent.close();
    c.close();
  });
});

describe.skipIf(!ngspice.available)("runs of the setup with ngspice", () => {
  it("runs four points as jobs, evaluates outputs, keeps everything frozen; name, changes, as it ran, restore", async () => {
    const c = await connect(ben);
    await divider(c);
    const r = await c.call("sim.setup.run", { why: "test the sweep", wait: true });
    expect(r.points).toBe(4);
    expect(r.dir).toMatch(/^runs\/\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d/);
    const got = await c.call("sim.runs.get", { dir: r.dir });
    expect(got.summary.record).toMatchObject({ state: "done", points: 4, pointsDone: 4, tests: ["tran"], mode: "sweeps", jobs: 2 });
    expect(got.summary.raws.map((x) => x.path)).toEqual([1, 2, 3, 4].map((n) => `${r.dir}/points/${n}/tran/out.raw`));
    expect(got.results.map((l) => [l.values["R2"], l.corner, l.temp])).toEqual([["4.7k", "Nominal", "27"], ["10k", "Nominal", "27"], ["4.7k", "Hot", "85"], ["10k", "Hot", "85"]]);
    expect(got.tests["tran"]).toBe(TRAN);
    expect(got.setup?.parameters[0]?.values).toEqual(["4.7k", "10k"]);
    // Each point's deck sets its own R2 and temperature.
    const view = (await c.call("sim.setup.get", {})).dir!;
    const deck2 = readFileSync(join(view, r.dir, "points/2/tran/deck.cir"), "utf8");
    expect(deck2).toMatch(/^alter r2 = 10k$/im);
    expect(readFileSync(join(view, r.dir, "points/4/tran/deck.cir"), "utf8")).toMatch(/^option temp = 85$/m);
    // Outputs: with Python, VOUT is 3.84 V at 4.7k (passes 3–5 V) and 6 V at 10k (fails).
    const v = got.results[0]!.outputs["tran/vout"]!;
    if (v.error === undefined) {
      expect(v.value).toBeCloseTo(3.8367, 3);
      expect(got.results.map((l) => l.pass)).toEqual([true, false, true, false]);
      expect(got.table?.rows[0]).toMatchObject({ output: "tran/vout", failed: 2 });
      expect(got.summary.fail).toBe(2);
      // A waveform that is too much to read whole gives no number, not one from the part that was read.
      const most = RAW_MAX.values;
      RAW_MAX.values = 12;
      try {
        await c.call("sim.runs.reevaluate", { dir: r.dir });
        const cut = await c.call("sim.runs.get", { dir: r.dir });
        expect(cut.results).toHaveLength(4);
        for (const l of cut.results) expect(l.outputs["tran/vout"]).toMatchObject({ value: null, pass: false, error: expect.stringMatching(/not evaluated: .*only the first 12 values were read/) });
      } finally {
        RAW_MAX.values = most;
      }
      // Re-evaluate with a wider spec: no simulating, every point passes.
      await c.call("sim.setup.edit", { ops: [{ op: "output.set", output: { test: "tran", name: "vout", expr: "average(V(\"/VOUT\"))", spec: { min: "3", max: "7" } } }] });
      const re = await c.call("sim.runs.reevaluate", { dir: r.dir });
      expect(re.table?.fail).toBe(0);
    } else console.warn(`Outputs not checked: ${v.error}`);
    // A name; the History picker's label.
    await c.call("sim.runs.name", { dir: r.dir, name: "R2 sweep" });
    const listed = (await c.call("sim.runs.list", {})).runs.find((x) => x.dir === r.dir)!;
    expect(listed.label).toMatch(/^R2 sweep · tran · \d\d:\d\d · 4 points/);
    expect(listed.path).toMatch(/views\/simulation\/runs\//);
    // What changed since: R1's value.
    const p = (await c.call("state.get", {}))!.project;
    const r1 = Object.values(p.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]?.reference === "R1")!;
    await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: r1.uuid, name: "Value", value: "22k" } } });
    const ch = await c.call("sim.runs.changes", { dir: r.dir });
    expect(ch.outOfDate).toBe(true);
    expect(ch.changes.map((x) => x.change).join("; ")).toMatch(/setup|R1|22k/);
    // As it ran, and restore: the setup and test file come back.
    await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "tran", text: TRAN.replace("10u", "20u") } } });
    const asRan = await c.call("sim.runs.asRan", { dir: r.dir, point: 2 });
    expect(asRan.tests["tran"]).toBe(TRAN);
    expect(asRan.decks["tran"]).toMatch(/alter r2 = 10k/i);
    // Review fix 5: Re-evaluate never rewrites the run's frozen setup.json.
    const frozenText = readFileSync(join(view, r.dir, "setup.json"), "utf8");
    await c.call("sim.runs.reevaluate", { dir: r.dir });
    expect(readFileSync(join(view, r.dir, "setup.json"), "utf8")).toBe(frozenText);
    const back = await c.call("sim.runs.restore", { dir: r.dir });
    expect(back.tests).toEqual(["tran"]);
    expect((await c.call("state.get", {}))!.project.sims!["tran"]!.text).toBe(TRAN);
    expect((await c.call("sim.setup.get", {})).history.at(-1)).toMatchObject({ what: "restore", run: r.dir });
    // Review fix 4: a frozen setup.json that can't be read is never restored as an empty setup.
    const before = (await c.call("sim.setup.get", {})).setup;
    writeFileSync(join(view, r.dir, "setup.json"), "{ broken");
    await expect(c.call("sim.runs.restore", { dir: r.dir })).rejects.toThrow(/can't be read/);
    await expect(c.call("sim.runs.asRan", { dir: r.dir })).rejects.toThrow(/can't be read/);
    expect((await c.call("sim.setup.get", {})).setup).toEqual(before);
    writeFileSync(join(view, r.dir, "setup.json"), frozenText);
    c.close();
  }, 120_000);

  it("a stopped run resumes the points it didn't finish", async () => {
    const c = await connect(ben);
    await divider(c);
    await c.call("sim.setup.edit", { ops: [{ op: "options.set", options: { jobs: 1 } }] });
    const r = await c.call("sim.setup.run", { why: "stop me" });
    await c.call("sim.runs.stop", { dir: r.dir });
    // Wait for it to settle (the running point ends or is cancelled).
    for (let i = 0; i < 100; i++) {
      const s = (await c.call("sim.runs.get", { dir: r.dir })).summary.record.state;
      if (s !== "running") break;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    const stopped = await c.call("sim.runs.get", { dir: r.dir });
    expect(stopped.summary.record.state).toBe("stopped");
    expect(stopped.results.length).toBeLessThan(4);
    // Review fix 2: two Resumes at once start one executor; the other is refused.
    const both = await Promise.allSettled([c.call("sim.runs.resume", { dir: r.dir, wait: true }), c.call("sim.runs.resume", { dir: r.dir, wait: true })]);
    expect(both.filter((x) => x.status === "rejected").map((x) => String((x as PromiseRejectedResult).reason))).toEqual([expect.stringMatching(/is running/)]);
    const res = (both.find((x) => x.status === "fulfilled") as PromiseFulfilledResult<{ left: number }>).value;
    expect(res.left).toBe(4 - stopped.results.length);
    const after = await c.call("sim.runs.get", { dir: r.dir });
    expect(after.summary.record.state).toBe("done");
    expect(after.results.map((l) => l.point)).toEqual([1, 2, 3, 4]);
    c.close();
  }, 120_000);

  it("a testbench cell places the device as a subcircuit made from its schematic", async () => {
    const c = await connect(ben);
    const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
    const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;
    await c.call("cell.importNetlist", { name: "divnet", text: part("R1", "10k") + part("R2", "4.7k") + part("R3", "1Meg") + net("VIN", "R1-1", "R3-1") + net("VOUT", "R1-2", "R2-1") + net("GND", "R2-2", "R3-2") });
    const tb = await c.call("sim.testbench.create", { dut: "divnet", why: "test the divider" });
    expect(tb.path).toMatch(/^projects\/divnet-testbench\.cell$/);
    expect(tb.line).toMatch(/^X1 .*VIN.* divnet$|^X1 .* divnet$/);
    expect(tb.ports.join(" ")).toMatch(/VIN/);
    const kb = process.env.ZHINU_KB!;
    expect(readFileSync(join(kb, tb.path, "README.md"), "utf8")).toMatch(/^tests:/m); // Q0045 (was testbench_for)
    // From the device: its testbenches.
    const listed = await c.call("sim.testbench.list", { cell: "divnet" });
    expect(listed.testbenches.map((t) => t.path)).toEqual([tb.path]);
    // The testbench: a source on the device's VIN, a tran test that places X1, run.
    await c.call("cell.open", { id: tb.cell });
    const vin = tb.ports.find((p) => /VIN/.test(p))!, vout = tb.ports.find((p) => /VOUT/.test(p))!;
    await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "tran", text: `TB\n.include ../schematic/derived/circuit.cir\nVS ${vin} 0 12\n${tb.line}\n.tran 1u 10u\n.end\n` } } });
    await c.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "tran" } }, { op: "output.set", output: { test: "tran", name: "vout", expr: `average(V("${vout}"))`, spec: { min: "3.8", max: "3.9" } } }] });
    expect((await c.call("sim.testbench.list", {})).testbenchFor).toBeTruthy();
    if (!ngspice.available) return c.close();
    const r = await c.call("sim.setup.run", { wait: true });
    const got = await c.call("sim.runs.get", { dir: r.dir });
    expect(got.summary.record.state).toBe("done");
    expect(got.summary.record.cells.map((x) => x.role)).toEqual(["testbench", "placed"]);
    expect(got.summary.record.cells[1]!.path).toMatch(/^projects\/divnet\.cell$/);
    const o = got.results[0]!.outputs["tran/vout"]!;
    if (o.error === undefined) expect(o.value).toBeCloseTo(3.8367, 3);
    c.close();
  }, 120_000);
});

describe.skipIf(!ngspice.available)("a run with the board's capacitance (D0535)", () => {
  it("adds it to the deck and says what isn't in it; refuses without a current result; as drawn again after", async () => {
    const c = await connect(ben);
    await divider(c);
    await c.call("layout.start", { from: "blank", replace: true });
    await c.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "tran" } }, { op: "options.set", options: { mode: "single", copper: "board" } }] });
    await expect(c.call("sim.setup.run", { wait: true })).rejects.toThrow(/no board capacitance to simulate with/);
    // A kept result as a finished calculation leaves it, for a track on the layout: without copper there is no capacitance.
    await c.call("layout.edit", { ops: [{ op: "add_shape", shape: { layer: "F.Cu", net: "/VOUT", purpose: "track", geom: { type: "path", points: [{ x: 5_000_000, y: 5_000_000 }, { x: 15_000_000, y: 5_000_000 }], width: 250_000, ends: "round" } } }] as never, why: "a track" });
    const board = (await c.call("layout.get", {})).layout!, now = copperKey(collectDrcItems(board), boardStack(board.technology), "/VOUT"), other = `${PARASITICS_CALCULATION}-other`;
    expect(now).toMatch(new RegExp(`^${PARASITICS_CALCULATION}-[0-9a-f]{16}$`));
    const view = (await c.call("sim.setup.get", {})).dir!, dir = join(view, "../layout/derived/parasitics");
    // A net only one resistor is on, which doesn't take part in the simulation.
    const drawn = (await c.call("state.get", {}))!.project, root = drawn.rootFile, sheet = drawn.sheets[root]!, r1 = sheet.symbols.find((s) => s.annotations[0]?.reference === "R1")!;
    await c.call("dispatch", { commands: [{ type: "symbol.place", args: { sheet: root, libSymbol: sheet.libSymbols[r1.libId]!, at: { x: 203.2, y: 101.6 }, fields: { Reference: "R9", Value: "1k", "Sim.Enable": "0" } } }] as never });
    const p = (await c.call("state.get", {}))!.project;
    const idle = p.sheets[root]!.symbols.find((s) => s.fields["Sim.Enable"] === "0")!.annotations[0]!.reference;
    await c.call("dispatch", { commands: { type: "label.add", args: { sheet: root, kind: "local", text: "IDLE", at: pinLocation(p, idle, "1")!.at } } as never });
    const kept = (copper: string) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "nets.json"), JSON.stringify({ parasiticsSchemaVersion: 1, nets: { "/VOUT": {
        net: "/VOUT", copper, prov: { by: "Ben", origin: "human", at: "2026-12-24T00:00:00Z" }, programs: ["FasterCap 6.0.7"], assumptions: [], ms: 1, resistance: { why: "one pin" }, inductance: { why: "no plane" },
        capacitance: { to: [{ net: "GND", farads: 2e-12 }, { net: "/IDLE", farads: 3e-13 }, { net: "OLD", farads: 9e-10 }], small: [], rest: 0, total: 2e-12, reach: 1, error: { plane: 5, between: 5 } },
      } } }));
    };
    kept(other);
    await expect(c.call("sim.setup.run", { wait: true })).rejects.toThrow(/out of date \(\/VOUT\); work it out again/);
    // The same copper, worked out an earlier way.
    kept(now.replace(/^\d+/, "4"));
    await expect(c.call("sim.setup.run", { wait: true })).rejects.toThrow(/out of date \(\/VOUT\), from an earlier way of working it out, which could miss copper; work it out again/);
    kept(now);
    const r = await c.call("sim.setup.run", { wait: true });
    const got = await c.call("sim.runs.get", { dir: r.dir });
    expect(got.summary.record.state).toBe("done");
    expect(got.summary.record.warnings.join(" ")).toMatch(/With the board's capacitance: 1 capacitor.*Not in this run: the copper's resistance and inductance/);
    expect(got.summary.record.warnings.join(" ")).toMatch(/no net of that name on the schematic: 1 capacitance \(OLD\), the largest 900 pF, \/VOUT to OLD/);
    expect(got.summary.record.warnings.join(" ")).toMatch(/no part in this circuit is on the net: 1 capacitance \(\/IDLE\)/);
    // Not out of date by having the board's copper; out of date once that changes. (Earlier tests left runs of their own.)
    const mine = async () => (await c.call("sim.files", {})).runs.filter((x) => x.dir.includes(r.dir)).map((x) => x.outOfDate);
    expect(await mine()).toEqual([false]);
    expect((await c.call("sim.runs.changes", { dir: r.dir })).changes).toEqual([]);
    kept(other);
    expect(await mine()).toEqual([true]);
    expect((await c.call("sim.runs.changes", { dir: r.dir })).changes.map((x) => x.change).join()).toMatch(/layout's copper is out of date/);
    kept(now);
    // A quick run of one test isn't the setup's: as drawn, and it says so. It has an operating point.
    const quick = await c.call("sim.run", { text: ".op" });
    expect(quick.run.error).toBeUndefined();
    expect(quick.run.warnings.join(" ")).toMatch(/As drawn: the setup asks for the board's capacitance/);
    const deck = () => readFileSync(join(view, r.dir, "points/1/tran/deck.cir"), "utf8");
    expect(deck()).toMatch(/^C_board_1 \S+ \S+ 2\.0000e-12$/m);
    expect(readFileSync(join(view, "../schematic/derived/circuit.cir"), "utf8")).not.toMatch(/C_board/);
    await c.call("sim.setup.edit", { ops: [{ op: "options.set", options: { copper: "drawn" } }] });
    const plain = await c.call("sim.setup.run", { wait: true });
    expect(readFileSync(join(view, plain.dir, "points/1/tran/deck.cir"), "utf8")).not.toMatch(/C_board/);
    c.close();
  }, 120_000);
});
