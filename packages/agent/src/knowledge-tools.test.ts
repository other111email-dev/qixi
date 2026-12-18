/** Phase 4 agent tools (D0086, D0087): resolved knowledge with inheritance, release check, suggestions. */
import { type Actor, computeNetlist, Engine, type LibSymbol, type Project, SCHEMA_VERSION } from "@zhinu/core";
import { expect, it } from "vitest";
import { runTool, type ToolContext } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const pin = (number: string, y: number) => ({ number, name: "", type: "passive" as const, at: { x: 0, y }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const C: LibSymbol = { libId: "Device:C", fields: {}, power: "none", unitCount: 1, graphics: [], pins: [pin("1", 10), pin("2", 0)], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false };
const cap = (uuid: string, ref: string, x: number) => ({ uuid, libId: "Device:C", at: { x, y: 0 }, rotation: 0 as const, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: "100n" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }] });

function session() {
  const p: Project = {
    schemaVersion: SCHEMA_VERSION, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "root.kicad_sch": { file: "root.kicad_sch", uuid: "root", libSymbols: { "Device:C": C }, symbols: [cap("c1", "C1", 0), cap("c2", "C2", 20)], labels: [0, 20].flatMap((x) => [{ uuid: `v${x}`, kind: "local" as const, text: "3V3", at: { x, y: -10 }, angle: 0, size: 1.27 }, { uuid: `g${x}`, kind: "local" as const, text: "GND", at: { x, y: 0 }, angle: 0, size: 1.27 }]), wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
  let n = 0;
  const e = new Engine(p, { now: () => "2026-11-18T12:00:00Z", newId: () => `${String(++n).padStart(8, "0")}-0000` });
  const ctx: ToolContext = {
    call: (async (method: string, params: { commands: never; why?: string; target?: string }) => {
      if (method === "dispatch") {
        const r = e.dispatch(agent, params.commands, params.why ? { why: params.why } : {});
        return { created: r.created, seq: r.txn.seq };
      }
      if (method === "query.netlist") return { nets: computeNetlist(e.state).nets.map((x) => ({ name: x.name, power: x.power, nodes: x.nodes.map((y) => `${y.ref}.${y.pin}`) })) };
      if (method === "query.resolve") {
        const t = params.target!;
        const sym = e.state.sheets["root.kicad_sch"]!.symbols.find((s) => s.fields.Reference === t);
        if (sym) return { anchors: [{ type: "symbol", id: sym.uuid }] };
        return { anchors: [{ type: "net", name: t.startsWith("/") ? t : `/${t}` }] };
      }
      throw new Error(`not in this test: ${method}`);
    }) as ToolContext["call"],
    project: async () => e.state,
  };
  return { e, ctx };
}

const ok = async (ctx: ToolContext, name: string, args: object) => {
  const r = await runTool(name, args, ctx);
  expect(r.isError, r.text).toBe(false);
  return r.text;
};

it("reads C1's knowledge with what it inherits from its decoupling group, and why", async () => {
  const { e, ctx } = session();
  await ok(ctx, "create_knowledge_group", { name: "Decoupling", kind: "decoupling", members: ["C1", "C2"] });
  await ok(ctx, "add_knowledge", {
    facts: [
      { target: "group: Decoupling", kind: "role", text: "Decouples the 3V3 rail", sources: ["MCU datasheet §5"] },
      { target: "group: Decoupling", kind: "expected", text: "3.3 V", expected: { quantity: "DC voltage", unit: "V", nominal: 3.3, method: "calculated" } },
      { target: "C1", kind: "decision", text: "100 nF X7R, 0402", decision: { title: "100 nF per supply pin", alternatives: ["one 1 µF"] } },
    ],
  });
  const dec = Object.values(e.state.knowledge).find((f) => f.kind === "decision")!.uuid;
  await ok(ctx, "add_knowledge", { facts: [{ target: "C1", kind: "expected", text: "3.28 V measured", expected: { quantity: "DC voltage", unit: "V", nominal: 3.28, method: "calculated" }, because: [`#${dec.slice(0, 8)}`] }] });

  const text = await ok(ctx, "get_knowledge", { target: "C1", why: true });
  expect(text).toMatch(/^C1: 2 own and 2 inherited facts\./);
  expect(text).toContain('Groups: "Decoupling" (decoupling, as C1)');
  expect(text).toContain('From group "Decoupling" (decoupling):');
  expect(text).toMatch(/Decouples the 3V3 rail \(AI test-model, unverified\)/);
  expect(text).toMatch(/3\.3 V \[DC voltage: 3\.3 V; calculated\] \(AI test-model, unverified, replaced here by #/);
  expect(text).toContain("why: Sources: MCU datasheet §5.");
  expect(text).toContain('why: Decision behind it: "100 nF per supply pin"');
  // get_part shows the same, C2 still gets the group's 3.3 V.
  expect(await ok(ctx, "get_part", { ref: "C1" })).toContain("Knowledge (own and inherited from groups):");
  expect(await ok(ctx, "get_knowledge", { target: "C2" })).toMatch(/3\.3 V \[DC voltage: 3\.3 V; calculated\] \(AI test-model, unverified\)/);
  // Filter: only what a person wrote → nothing here.
  expect(await ok(ctx, "get_knowledge", { target: "C1", origin: ["human"] })).toContain("(4 hidden by the filter or retired)");

  // The enriched netlist export lists inherited facts.
  const { enrichedNetlist } = await import("@zhinu/core");
  expect(enrichedNetlist(e.state).parts.find((p) => p.ref === "C2")!.inherited.map((f) => f.from)).toEqual(["group Decoupling", "group Decoupling"]);
});

it("marks facts out of date when C1's value changes; the agent can only suggest, and the release check lists it", async () => {
  const { e, ctx } = session();
  await ok(ctx, "create_knowledge_group", { name: "Decoupling", kind: "decoupling", members: ["C1", "C2"] });
  await ok(ctx, "add_knowledge", { facts: [{ target: "group: Decoupling", kind: "role", text: "Decouples the 3V3 rail" }] });
  const id = Object.keys(e.state.knowledge)[0]!;
  expect(await ok(ctx, "release_check", {})).toMatch(/^Release check: nothing blocks a release\.\nCritical parts: none set/);

  e.dispatch(ben, { type: "symbol.setField", args: { uuid: "c1", name: "Value", value: "1u" } });
  expect(await ok(ctx, "get_knowledge", { target: "C2" })).toContain("OUT OF DATE: C1: value changed: 100n → 1u");
  await ok(ctx, "suggest_knowledge", { items: [{ item: `#${id.slice(0, 8)}`, action: "reconfirm", why: "a larger cap still decouples" }] });
  const rc = await ok(ctx, "release_check", {});
  expect(rc).toMatch(/^Release check: 3 blockers/);
  expect(rc).toContain(`- Out of date #${id.slice(0, 8)} "Decouples the 3V3 rail": C1: value changed: 100n → 1u`);
  expect(rc).toContain('- Group "Decoupling" is out of date: C1: value changed: 100n → 1u');
  expect(rc).toContain(`- AI suggests re-confirming #${id.slice(0, 8)} "Decouples the 3V3 rail": a larger cap still decouples`);
  // Re-confirming is the person's: the dispatch would be refused for the agent.
  expect(() => e.dispatch(agent, { type: "knowledge.reconfirm", args: { target: id } })).toThrow(/only be done by a human/);
  e.dispatch(ben, [{ type: "knowledge.reconfirm", args: { target: id } }, { type: "knowledge.reconfirm", args: { target: Object.keys(e.state.groups)[0]! } }]);
  expect(await ok(ctx, "release_check", {})).toMatch(/^Release check: nothing blocks a release/);
});

it("nested groups: create with a parent, move, and the chain in get_knowledge (D0106)", async () => {
  const { e, ctx } = session();
  await ok(ctx, "create_knowledge_group", { name: "Power supply", kind: "power supply" });
  expect(await ok(ctx, "create_knowledge_group", { name: "Decoupling", kind: "decoupling", members: ["C1", "C2"], parent: "Power supply" })).toContain('inside "Power supply"');
  await ok(ctx, "add_knowledge", { facts: [{ target: "group: Power supply", kind: "role", text: "Supplies 3V3" }] });
  const text = await ok(ctx, "get_knowledge", { target: "C1", why: true });
  expect(text).toContain('"Power supply" (power supply, through C1 → Decoupling → Power supply)');
  expect(text).toContain('From group "Power supply" (power supply), through C1 → Decoupling → Power supply:');
  expect(text).toContain("why: Inherited through nested groups: C1 → Decoupling → Power supply.");
  expect(await ok(ctx, "get_knowledge", {})).toContain('"Decoupling" (decoupling), inside "Power supply": C1, C2');
  await ok(ctx, "move_knowledge_group", { group: "Decoupling" });
  expect(Object.values(e.state.groups).find((g) => g.name === "Decoupling")!.parent).toBeUndefined();
  const r = await runTool("move_knowledge_group", { group: "Power supply", parent: "Power supply" }, ctx);
  expect(r.isError).toBe(true);
});
