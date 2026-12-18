import { describe, expect, it } from "vitest";
import { Engine } from "./engine.ts";
import { batchTransactions } from "./history.ts";
import type { Project } from "./model.ts";
import type { Actor } from "./provenance.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const project = (): Project => ({
  schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: { "r.kicad_sch": { file: "r.kicad_sch", uuid: "r", libSymbols: {}, wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
    symbols: [{ uuid: "u1", libId: "Device:R", at: { x: 100, y: 80 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1,
      fields: { Reference: "R1", Value: "10k" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/r", reference: "R1", unit: 1 }] }] } },
});

describe("saved history batches (D0022)", () => {
  it("condenses a session into one batch per actor, keeping who/when/why and dropping undo data", () => {
    let t = 0;
    const e = Engine.fromImport(project(), ben, { now: () => `t${t++}`, newId: () => "x" }, "r.kicad_sch");
    e.dispatch(ben, { type: "symbol.move", args: { uuid: "u1", at: { x: 101.6, y: 80 } } });
    e.dispatch(agent, { type: "symbol.setField", args: { uuid: "u1", name: "Value", value: "4k7" } }, { why: "cutoff ~340 Hz with 100n" });
    e.undo(ben); // Ben's own move (D0362), not the agent's later field change
    const batches = batchTransactions(e.unsaved, e.state, 7);
    expect(batches).toEqual([
      { batch: 7, from: "t0", to: "t3", actor: ben, changes: [
        { text: "imported r.kicad_sch" },
        { text: "moved R1 to (101.6, 80)" },
        { text: "undid Ben: moved R1 to (101.6, 80)" },
      ] },
      { batch: 8, from: "t2", to: "t2", actor: agent, changes: [{ text: "R1 Value 10k→4k7", why: "cutoff ~340 Hz with 100n" }] },
    ]);
    expect(JSON.stringify(batches)).not.toContain("patches");
    e.markSaved();
    expect(e.unsaved).toHaveLength(0);
  });
});
