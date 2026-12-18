import { SCHEMA_VERSION } from "./model.ts";
import { describe, expect, it } from "vitest";
import { dividerProject, vrefTree } from "../../../fixtures/debug/divider.ts";
import { debugNext, DebugTree, effectivePriors, findDebugTree, informationGain, interval, likelihood, MeasureNode, posterior } from "./debug.ts";
import { circuitOf, designHash, injectFault, isTreeStale, parseNgspiceOp, parseValue, simulateExpectations, solveLinearDc, spiceDeck } from "./debug-sim.ts";
import { CommandError, Engine } from "./engine.ts";
import type { Actor } from "./provenance.ts";
import { loadProject, saveProjectV24 } from "./storage.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const tech: Actor = { kind: "human", id: "Mia" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Mia" };
const other: Actor = { kind: "agent", id: "chat-2", model: "qwen3-coder-30b", provider: "ollama (local)" };
let n = 0;
const host = () => ({ now: () => "2026-11-14T10:00:00Z", newId: () => `id-${++n}` });

/** The fixture tree stored through the engine, as an agent would. */
function stored() {
  const e = new Engine(dividerProject(), host());
  const r = e.dispatch(other, { type: "debug.tree.put", args: { tree: vrefTree } }, { why: "fault simulation of T-VREF" });
  const uuid = r.created[0]!;
  return { e, uuid, tree: () => e.state.debug!.trees[uuid]! };
}

describe("debug tree runner", () => {
  const tree = () => stored().tree();

  it("starts at the root with the builder's priors", () => {
    const s = debugNext(tree());
    expect(s.status).toBe("measure");
    expect(s.node?.id).toBe("n1");
    expect(s.hypotheses[0]!.id).toBe("bridge");
    expect(s.hypotheses.reduce((a, h) => a + h.probability, 0)).toBeCloseTo(1);
    expect(s.explanation).toMatch(/Red probe on TP1\.1, black on net GND; DMM, DC volts, power on/);
    expect(s.explanation).toMatch(/If VREF to GND solder bridge: 0 V/);
  });

  it("concludes straight from one reading where a branch says so", () => {
    const s = debugNext(tree(), [{ node: "n1", value: 1.1 }]);
    expect(s.status).toBe("concluded");
    expect(s.conclusion?.id).toBe("c-r2-low");
    expect(s.hypotheses[0]!.id).toBe("r2-1k");
    expect(s.explanation).toMatch(/replace with 10k/);
  });

  it("chooses between alternatives by information gain", () => {
    const t = tree();
    const s = debugNext(t, [{ node: "n1", value: 0.01 }]);
    // Voltage across R1 reads 12 V for every fault left; resistance to GND tells them apart.
    expect(s.status).toBe("measure");
    expect(s.node?.id).toBe("n3");
    expect(s.choices?.[0]).toMatchObject({ node: "n3" });
    expect(s.choices!.find((c) => c.node === "n2")!.bits).toBeLessThan(0.1);
    expect(s.hypotheses.slice(0, 3).map((h) => h.id).sort()).toEqual(["bridge", "c1-short", "r1-open"]);
    expect(s.explanation).toMatch(/power off, unplug J1/);
  });

  it("walks to a conclusion and updates probabilities", () => {
    const readings = [{ node: "n1", value: 0.02 }, { node: "n3", value: 0.4 }];
    expect(debugNext(tree(), readings).node?.id).toBe("n4");
    const p = posterior(tree(), readings);
    expect(p.get("bridge")! + p.get("c1-short")!).toBeGreaterThan(0.9);
    const s = debugNext(tree(), [...readings, { node: "n4", value: "bridge" }]);
    expect(s.status).toBe("concluded");
    expect(s.conclusion?.repair).toMatch(/solder bridge/);
    expect(s.hypotheses[0]!.id).toBe("bridge");
    expect(s.path.map((x) => x.node)).toEqual(["n1", "n3", "n4"]);
  });

  it("says off_tree when a reading fits no branch", () => {
    const s = debugNext(tree(), [{ node: "n1", value: 4.2 }]);
    expect(s.status).toBe("off_tree");
    expect(s.offTree).toEqual({ node: "n1", value: 4.2 });
    expect(s.explanation).toMatch(/isn't covered by this tree/);
  });

  it("works without branches: probabilities pick the step and the conclusion", () => {
    const t = DebugTree.parse({ ...tree(), root: ["n1", "n3"], nodes: tree().nodes.slice(0, 3).map((x) => ({ ...x, branches: [] })) });
    const first = debugNext(t);
    expect(first.status).toBe("measure");
    const s = debugNext(t, [{ node: "n1", value: 1.09 }]);
    expect(s.status).toBe("concluded");
    expect(s.conclusion?.likelyFaults).toEqual(["r2-1k"]);
  });

  it("likelihoods: inside is 1, near misses fall off, far misses rank by decades", () => {
    expect(likelihood(6.1, { value: 6, method: "simulated" })).toBe(1);
    expect(interval({ value: 6, method: "simulated" })).toEqual([5.7, 6.3]);
    expect(likelihood(6.5, { value: 6, method: "simulated" })).toBeLessThan(0.6);
    expect(likelihood(0.4, { min: 0, max: 2, method: "simulated" })).toBe(1);
    expect(likelihood(0.4, { value: 10000, method: "simulated" })).toBeLessThan(likelihood(0.4, { value: 1, method: "simulated" }));
    expect(likelihood("Bridge", { outcome: "bridge", method: "estimated" })).toBe(1);
    expect(likelihood("1.5", { value: 1.5, method: "estimated" })).toBe(1);
    expect(likelihood(3, undefined)).toBe(0.5);
  });

  it("information gain is zero when every hypothesis predicts the same", () => {
    const node = MeasureNode.parse({ id: "x", probe: { red: { net: "A" }, black: { net: "B" } }, instrument: "dmm", quantity: "DC voltage", unit: "V", expectedByHypothesis: { a: { value: 1 }, b: { value: 1 } }, branches: [{ id: "b", when: { max: 2 }, next: "x" }] });
    expect(informationGain(node, new Map([["a", 0.5], ["b", 0.5]]))).toBeCloseTo(0);
    const split = MeasureNode.parse({ ...node, expectedByHypothesis: { a: { value: 1 }, b: { value: 5 } } });
    expect(informationGain(split, new Map([["a", 0.5], ["b", 0.5]]))).toBeCloseTo(1);
  });

  it("finds a tree by test id or by description", () => {
    const t = tree();
    expect(findDebugTree([t], "t-vref")?.uuid).toBe(t.uuid);
    expect(findDebugTree([t], "VREF out of limits")?.uuid).toBe(t.uuid);
    expect(findDebugTree([t], "motor current too high")).toBeUndefined();
  });
});

describe("debug trees in the design", () => {
  it("stores a tree with provenance for the tree and every branch (unverified)", () => {
    const { e, uuid, tree } = stored();
    const t = tree();
    expect(t.designHash).toBe(designHash(e.state));
    expect(e.state.provenance[uuid]).toMatchObject({ origin: "ai", why: "fault simulation of T-VREF", verification: { level: "unverified" } });
    const branches = t.nodes.flatMap((x) => x.branches);
    expect(branches).toHaveLength(9);
    for (const b of branches) expect(e.state.provenance[b.id]?.createdBy).toMatchObject({ model: "qwen3-coder-30b" });
  });

  it("is stale when the design changes, not when a part moves", () => {
    const { e, tree } = stored();
    expect(isTreeStale(e.state, tree())).toBe(false);
    // The whole drawing moved: same circuit.
    const moved = dividerProject();
    const doc = moved.sheets["divider.kicad_sch"]!;
    for (const s of doc.symbols) s.at.x += 50.8;
    for (const l of doc.labels) l.at.x += 50.8;
    expect(isTreeStale(moved, tree())).toBe(false);
    // R1 moved off its labels: its pins are no longer on those nets.
    e.dispatch(ben, { type: "symbol.move", args: { uuid: "r1", at: { x: 5.08, y: 2.54 } } });
    expect(isTreeStale(e.state, tree())).toBe(true);
    expect(isTreeStale(dividerProject({ R2: "4k7" }), tree())).toBe(true);
  });

  it("refuses broken trees and other agents' replacements", () => {
    const { e } = stored();
    expect(() => e.dispatch(ben, { type: "debug.tree.put", args: { tree: { ...vrefTree, symptom: { testId: "X", description: "x" }, root: "nope" } } })).toThrow(/root: no step nope/);
    expect(() => e.dispatch(agent, { type: "debug.tree.put", args: { tree: vrefTree } })).toThrow(/made by someone else/);
    // The author (or a person) may replace it; findings are kept.
    e.dispatch(other, { type: "debug.tree.put", args: { tree: { ...vrefTree, method: "v2" } } });
    expect(Object.values(e.state.debug!.trees)).toHaveLength(1);
  });

  it("records readings as the technician's, in a run per unit", () => {
    const { e, uuid } = stored();
    const r = e.dispatch(agent, { type: "debug.reading.record", args: { tree: uuid, node: "n1", value: 0.01, unit: "V", serial: "SN0042" } });
    const run = r.created[0]!;
    e.dispatch(tech, { type: "debug.reading.record", args: { tree: uuid, node: "n3", value: 0.3 } });
    const runs = e.state.debug!.runs;
    expect(Object.keys(runs)).toEqual([run]);
    expect(runs[run]).toMatchObject({ unit: "SN0042", readings: [{ node: "n1", by: "Mia", recordedBy: "claude-opus-5-5 (chat-1)" }, { node: "n3", by: "Mia" }] });
    expect(debugNext(e.state.debug!.trees[uuid]!, runs[run]!.readings).node?.id).toBe("n4");
    expect(() => e.dispatch(other, { type: "debug.reading.record", args: { tree: uuid, node: "n1", value: 1 } })).toThrow(/a person's/);
    expect(() => e.dispatch(tech, { type: "debug.reading.record", args: { tree: uuid, node: "n9", value: 1 } })).toThrow(CommandError);
  });

  it("findings update the priors and add faults the tree didn't have", () => {
    const { e, uuid, tree } = stored();
    const before = effectivePriors(tree()).get("c1-short")!;
    e.dispatch(tech, { type: "debug.reading.record", args: { tree: uuid, node: "n1", value: 0 } });
    for (let i = 0; i < 3; i++) e.dispatch(tech, { type: "debug.finding.record", args: { tree: uuid, fault: { kind: "short", refs: ["c1"] }, repaired: true } });
    expect(effectivePriors(tree()).get("c1-short")!).toBeGreaterThan(before + 0.1);
    expect(Object.values(e.state.debug!.runs)[0]!.closed).toBe(true);
    expect(tree().findings[0]).toMatchObject({ by: "Mia", hypothesis: "c1-short", repaired: true });
    e.dispatch(agent, { type: "debug.finding.record", args: { tree: uuid, fault: { kind: "missing", refs: ["R2"] }, repaired: true, note: "R2 not placed" } });
    expect(tree().hypotheses.at(-1)).toMatchObject({ id: "h7", fault: { kind: "missing" } });
    expect(tree().findings.at(-1)).toMatchObject({ by: "Mia", recordedBy: "claude-opus-5-5 (chat-1)" });
  });

  it("saves a live path as a new unverified branch", () => {
    const { e, uuid, tree } = stored();
    const r = e.dispatch(agent, {
      type: "debug.branch.add",
      args: {
        tree: uuid, node: "n1", when: { min: 3, max: 5.7 }, next: "n5",
        nodes: [{ id: "n5", probe: { red: { pin: "R2.1" }, black: { pin: "R2.2" } }, instrument: "DMM, ohms", quantity: "resistance", unit: "Ω", conditions: { power: "off" }, branches: [{ when: { max: 9000 }, conclusion: "c-r2-drift" }] }],
        conclusions: [{ id: "c-r2-drift", likelyFaults: ["r2-low"], repair: "R2 low: replace", confidence: 0.6 }],
        hypotheses: [{ id: "r2-low", fault: { kind: "wrong_value", refs: ["R2"], detail: "6k8" }, prior: 0.05 }],
        expected: { "r2-low": { value: 4.86, unit: "V" } },
      },
    }, { why: "Mia's reading 4.2 V fitted no branch; continued live" });
    expect(r.created).toHaveLength(2);
    for (const id of r.created) expect(e.state.provenance[id]).toMatchObject({ createdBy: { model: "claude-opus-5-5" }, verification: { level: "unverified" } });
    expect(debugNext(tree(), [{ node: "n1", value: 4.2 }]).node?.id).toBe("n5");
    expect(debugNext(tree(), [{ node: "n1", value: 4.2 }, { node: "n5", value: 6800 }]).conclusion?.id).toBe("c-r2-drift");
  });

  it("saves under knowledge/debug/<testId>.json and loads back", () => {
    const { e, uuid } = stored();
    e.dispatch(tech, { type: "debug.reading.record", args: { tree: uuid, node: "n1", value: 0 } });
    const files = saveProjectV24(e.state);
    expect(Object.keys(files)).toEqual(expect.arrayContaining(["knowledge/debug/T-VREF.json", "knowledge/debug/runs.json"]));
    expect(JSON.parse(files["project.json"]!).schemaVersion).toBe(SCHEMA_VERSION);
    const back = loadProject(files).project;
    expect(back.debug).toEqual(e.state.debug);
    // A v2 save (no debug folder) still loads.
    const v2 = { ...saveProjectV24(dividerProject()), "project.json": JSON.stringify({ ...JSON.parse(saveProjectV24(dividerProject())["project.json"]!), schemaVersion: 2 }) };
    expect(loadProject(v2).project.debug).toBeUndefined();
  });
});

describe("fault simulation", () => {
  const supplies = { "+12V": 12 };

  it("reads component values", () => {
    expect(parseValue("10k")).toBe(10000);
    expect(parseValue("4k7")).toBeCloseTo(4700);
    expect(parseValue("100n")).toBeCloseTo(1e-7);
    expect(parseValue("2.2uF")).toBeCloseTo(2.2e-6);
    expect(parseValue("1Meg")).toBe(1e6);
    expect(parseValue("0R")).toBe(0);
    expect(parseValue("47")).toBe(47);
    expect(parseValue("TP")).toBeUndefined();
  });

  it("solves the divider and its faults", () => {
    const c = circuitOf(dividerProject(), { supplies });
    expect(c.skipped).toEqual(["J1: not modelled (only R, C, L, D)", "TP1: not modelled (only R, C, L, D)"]);
    expect(solveLinearDc(c)!.get("vref")).toBeCloseTo(6, 6);
    expect(solveLinearDc(injectFault(c, { kind: "open", refs: ["R1"] }))!.get("vref")).toBeCloseTo(0, 5);
    expect(solveLinearDc(injectFault(c, { kind: "open", refs: ["R1.2"] }))!.get("vref")).toBeCloseTo(0, 5);
    expect(solveLinearDc(injectFault(c, { kind: "missing", refs: ["R2"] }))!.get("vref")).toBeCloseTo(12, 5);
    expect(solveLinearDc(injectFault(c, { kind: "solder_bridge", refs: ["TP1.1", "GND"] }))!.get("vref")).toBeCloseTo(0, 5);
    expect(solveLinearDc(injectFault(c, { kind: "wrong_value", refs: ["R2"], detail: "1k" }))!.get("vref")).toBeCloseTo(12 / 11, 5);
    expect(solveLinearDc(injectFault(c, { kind: "damaged", refs: ["C1"], detail: "short" }))!.get("vref")).toBeCloseTo(0, 5);
    expect(() => injectFault(c, { kind: "open", refs: ["TP1"] })).toThrow(/not modelled/);
  });

  it("gives the hand-built tree's expectations", async () => {
    const t = DebugTree.parse({ ...vrefTree, uuid: "t", designHash: "", debugSchemaVersion: 1, nodes: vrefTree.nodes.map((x) => ({ ...x, branches: [] })) });
    const r = await simulateExpectations(dividerProject(), t.hypotheses, t.nodes, { supplies });
    expect(r.warnings).toContain("n4: not a voltage or resistance step; expectations left to the builder");
    expect(r.good.get("n3")?.value).toBeCloseTo(10000);
    for (const node of t.nodes.slice(0, 3)) {
      for (const [h, e] of Object.entries(node.expectedByHypothesis)) {
        const sim = r.expected.get(node.id)!.get(h)!.value!;
        expect(likelihood(sim, e), `${node.id} ${h}: simulated ${sim}`).toBe(1);
      }
    }
  });

  it("writes an ngspice deck and reads its output", () => {
    const c = injectFault(circuitOf(dividerProject(), { supplies }), { kind: "wrong_value", refs: ["R2"], detail: "1k" });
    const deck = spiceDeck(c);
    expect(deck).toMatch(/^R2 vref 0 1\.000000e\+3$/m);
    expect(deck).toMatch(/^Vsup1 _12v 0 DC 1\.200000e\+1$/m);
    expect(deck).toMatch(/^\.option rshunt=/m);
    expect(deck).toMatch(/^C1 vref 0 1\.000000e-7$/m);
    const out = parseNgspiceOp("Circuit: zhinu\n\nv(vref) = 1.090909e+00\nv(_12v) = 1.200000e+01\nvsup1#branch = -1.09e-03\n", c);
    expect(out.get("vref")).toBeCloseTo(1.0909);
    expect(out.get("_12v")).toBe(12);
    expect(out.has("vsup1#branch")).toBe(false);
  });
});
