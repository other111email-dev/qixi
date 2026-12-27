import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { type Actor, builtinSolver, circuitOf, debugNext, Engine, injectFault, isTreeStale, loadProject } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { dividerProject, vrefTree } from "../../../fixtures/debug/divider.ts";
import { ngspiceSolver, ngspiceVersion } from "./debug-tools.ts";
import { runTool, type ToolContext } from "./tools.ts";

const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Mia" };
let n = 0;

/** A session with one open design, as the tools see it. */
function session() {
  const e = new Engine(dividerProject(), { now: () => "2026-11-14T10:00:00Z", newId: () => `id-${++n}` });
  const ctx: ToolContext = {
    call: (async (method: string, params: { commands: never; why?: string }) => {
      if (method !== "dispatch") throw new Error(`not in this test: ${method}`);
      const r = e.dispatch(agent, params.commands, params.why ? { why: params.why } : {});
      return { created: r.created, seq: r.txn.seq };
    }) as ToolContext["call"],
    project: async () => e.state,
  };
  return { e, ctx };
}

const ok = async (name: string, args: unknown, ctx: ToolContext) => {
  const r = await runTool(name, args, ctx);
  expect(r.isError, r.text).toBe(false);
  return r.text;
};

describe("debug tools", () => {
  it("lookup → readings → conclusion → finding, with no model in the loop", async () => {
    const { e, ctx } = session();
    expect(await ok("debug_lookup", { query: "T-VREF" }, ctx)).toMatch(/No cached debug tree/);
    e.dispatch(agent, { type: "debug.tree.put", args: { tree: vrefTree } });

    const first = await ok("debug_lookup", { query: "vref out of limits" }, ctx);
    expect(first).toMatch(/Red probe on TP1\.1, black on net GND/);
    expect(first).toMatch(/node "n1"/);

    expect(await ok("debug_record_reading", { tree: "T-VREF", node: "n1", value: "0.01", serial: "SN0042" }, ctx)).toMatch(/Next: Resistance VREF to GND/);
    expect(await ok("debug_record_reading", { tree: "T-VREF", node: "n3", value: 0.4 }, ctx)).toMatch(/microscope/);
    const done = await ok("debug_record_reading", { tree: "T-VREF", node: "n4", value: "bridge" }, ctx);
    expect(done).toMatch(/Conclusion \(95 % confidence\): Remove the solder bridge/);
    const run = Object.values(e.state.debug!.runs)[0]!;
    expect(run).toMatchObject({ unit: "SN0042", readings: [{ value: 0.01, by: "Mia" }, { value: 0.4 }, { value: "bridge" }] });

    expect(await ok("debug_record_finding", { tree: "T-VREF", fault: { kind: "solder_bridge", refs: ["VREF", "GND"] }, repaired: true }, ctx)).toMatch(/VREF to GND solder bridge 3[0-9] %/);
    expect(Object.values(e.state.debug!.runs)[0]!.closed).toBe(true);
  });

  it("off-tree readings: the live path is saved as an unverified branch", async () => {
    const { e, ctx } = session();
    e.dispatch(agent, { type: "debug.tree.put", args: { tree: vrefTree } });
    expect(await ok("debug_record_reading", { tree: "T-VREF", node: "n1", value: 4.2 }, ctx)).toMatch(/isn't covered[\s\S]*debug_build_tree\(\{extend/);
    const out = await ok("debug_build_tree", {
      extend: { tree: "T-VREF", node: "n1", when: { min: 3, max: 5.7 }, next: "n5" },
      nodes: [{ id: "n5", probe: { red: "R2.1", black: "R2.2" }, instrument: "DMM, ohms", quantity: "resistance", unit: "Ω", conditions: { power: "off" }, branches: [{ when: { max: 9000 }, conclusion: "c-r2-drift" }] }],
      conclusions: [{ id: "c-r2-drift", likelyFaults: ["r2-1k"], repair: "R2 low: replace", confidence: 0.6 }],
    }, ctx);
    expect(out).toMatch(/Added a branch to n1/);
    const n5 = Object.values(e.state.debug!.trees)[0]!.nodes.find((x) => x.id === "n5")!;
    expect(n5.probe).toEqual({ red: { pin: "R2.1" }, black: { pin: "R2.2" } });
    expect(await ok("debug_lookup", { query: "T-VREF" }, ctx)).toMatch(/Next: n5/);
  });

  it("builds a tree by fault simulation", async () => {
    const { e, ctx } = session();
    const out = await ok("debug_build_tree", {
      symptom: { testId: "T-12V", description: "VREF low", quantity: "DC voltage", unit: "V" },
      hypotheses: [
        { id: "r1-open", fault: { kind: "open", refs: ["R1"] }, prior: 0.5 },
        { id: "r2-open", fault: { kind: "open", refs: ["R2"] }, prior: 0.5 },
      ],
      nodes: [{ id: "v", probe: { red: "TP1.1", black: "GND" }, instrument: "DMM, DC volts", quantity: "DC voltage", unit: "V" }],
      simulate: { supplies: { "+12V": 12 }, solver: "builtin" },
    }, ctx);
    expect(out).toMatch(/fault simulation \(built-in linear DC solver\)/);
    const t = Object.values(e.state.debug!.trees)[0]!;
    expect(t.nodes[0]!.probe).toEqual({ red: { pin: "TP1.1" }, black: { net: "GND" } });
    expect(t.nodes[0]!.expectedByHypothesis["r2-open"]).toMatchObject({ value: 12, method: "simulated" });
    expect(t.nodes[0]!.good?.value).toBe(6);
    // No branches: the probabilities conclude.
    expect(await ok("debug_record_reading", { tree: "T-12V", node: "v", value: 0 }, ctx)).toMatch(/Check R1 open/);
  });

  it("the saved fixture loads, is current, and is the hand-built tree", () => {
    const dir = join(import.meta.dirname, "../../../fixtures/debug/divider");
    const files: Record<string, string> = {};
    for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) if (f.isFile()) files[relative(dir, join(f.parentPath, f.name))] = readFileSync(join(f.parentPath, f.name), "utf8");
    expect(Object.keys(files)).toContain("knowledge/debug/T-VREF.json");
    const p = loadProject(files).project;
    const t = Object.values(p.debug!.trees)[0]!;
    expect(isTreeStale(p, t)).toBe(false);
    expect(t.hypotheses.map((h) => h.id)).toEqual(vrefTree.hypotheses.map((h) => h.id));
    expect(p.provenance[t.uuid]).toMatchObject({ createdBy: { model: "claude-opus-5-5", onBehalfOf: "Ben" }, verification: { level: "unverified" } });
    expect(debugNext(t, [{ node: "n1", value: 12 }]).conclusion?.id).toBe("c-r2-open");
  });

  it("ngspice agrees with the built-in solver (skipped without ngspice)", async (t) => {
    if (!(await ngspiceVersion())) return t.skip();
    const c = injectFault(circuitOf(dividerProject(), { supplies: { "+12V": 12 } }), { kind: "wrong_value", refs: ["R2"], detail: "4k7" });
    const ours = (await builtinSolver(c))!;
    const theirs = (await ngspiceSolver()(c))!;
    expect(theirs.get("vref")).toBeCloseTo(ours.get("vref")!, 4);
  });
});
