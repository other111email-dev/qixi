/**
 * Agents delete what people can (batch 14 item 17, D0330): parts, a sub-sheet box, a whole sheet, each one
 * undo step; and files through files.delete, told in words (proposal vs trash). Against an engine, no model.
 */
import { type Actor, type DeleteResult, Engine, resolveTarget } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { inkDesign } from "../../../fixtures/sketch/ink-design.ts";
import { describeDelete } from "./delete-tools.ts";
import { runTool, type ToolContext } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

function session() {
  let n = 0;
  const e = new Engine(inkDesign(), { now: () => "2026-11-27T12:00:00Z", newId: () => `id-${++n}` });
  const calls: { method: string; params: unknown }[] = [];
  const ctx: ToolContext = {
    call: (async (method: string, params: { commands: never; why?: string; target: string }) => {
      calls.push({ method, params });
      if (method === "dispatch") {
        const r = e.dispatch(agent, params.commands, params.why ? { why: params.why } : {});
        return { created: r.created, seq: r.txn.seq };
      }
      if (method === "query.resolve") return resolveTarget(e.state, params.target, []);
      if (method === "files.delete") return { status: "proposed", proposal: { id: "p1", paths: ["notes/a.md"] }, report: { paths: ["notes/a.md"], text: "2 links from 2 other files will break" } };
      throw new Error(`not in this test: ${method}`);
    }) as ToolContext["call"],
    project: async () => e.state,
  };
  return { e, ctx, calls };
}
const ok = async (name: string, args: unknown, ctx: ToolContext) => {
  const r = await runTool(name, args, ctx);
  expect(r.isError, r.text).toBe(false);
  return r.text;
};

describe("agent deletes (D0330)", () => {
  it("deletes parts and a sub-sheet box in one undo step; the sheet file stays", async () => {
    const { e, ctx } = session();
    e.dispatch(ben, { type: "sheet.add", args: { parent: "r.kicad_sch", name: "Power", file: "power.kicad_sch", at: { x: 200, y: 20 }, size: { x: 30, y: 20 } } });
    const before = e.state.sheets["r.kicad_sch"]!;
    expect(before.sheets.map((s) => s.name)).toEqual(["Power"]);
    const t = await ok("delete_objects", { refs: ["R3", "C4", "Power", "NOPE1"] }, ctx);
    expect(t).toMatch(/Deleted R3, C4, sheet box Power \(one undo step\)\. Not found: NOPE1/);
    const doc = e.state.sheets["r.kicad_sch"]!;
    expect(doc.symbols.map((s) => s.fields.Reference)).not.toContain("R3");
    expect(doc.sheets).toEqual([]);
    expect(e.state.sheets["power.kicad_sch"]).toBeDefined();
    // One step (the session records it as one proposal change, D0041): one undo brings all three back.
    // The agent's own undo (D0362): Ben's would be refused, the deletion sits on the sheet box he added.
    expect(() => e.undo(ben)).toThrow(/Can't undo added sheet "Power".*test-model has since deleted R3; deleted C4; deleted sheet box/);
    e.undo(agent);
    expect(e.state.sheets["r.kicad_sch"]!.sheets.map((s) => s.name)).toEqual(["Power"]);
    expect(e.state.sheets["r.kicad_sch"]!.symbols.map((s) => s.fields.Reference)).toContain("R3");
  });

  it("clears a schematic: parts, wires, junctions and no-connects, in one step", async () => {
    const { e, ctx } = session();
    e.dispatch(ben, [
      { type: "wire.add", args: { sheet: "r.kicad_sch", a: { x: 0, y: 0 }, b: { x: 10, y: 0 } } },
      { type: "junction.add", args: { sheet: "r.kicad_sch", at: { x: 5, y: 0 } } },
      { type: "noconnect.toggle", args: { sheet: "r.kicad_sch", at: { x: 50, y: 50 } } },
    ]);
    const t = await ok("clear_schematic", {}, ctx);
    expect(t).toMatch(/Cleared r\.kicad_sch: 11 parts and symbols, 3 wires, 1 labels, 0 sheet boxes, 1 junctions, 1 no-connects/);
    const doc = e.state.sheets["r.kicad_sch"]!;
    expect([doc.symbols.length, doc.wires.length, doc.junctions.length, doc.noConnects.length]).toEqual([0, 0, 0, 0]);
    expect(await ok("clear_schematic", {}, ctx)).toMatch(/empty already/);
  });

  it("deletes files through files.delete and says it's a proposal", async () => {
    const { ctx, calls } = session();
    const t = await ok("delete_files", { paths: ["notes/a.md"], why: "asked" }, ctx);
    expect(calls.at(-1)).toEqual({ method: "files.delete", params: { paths: ["notes/a.md"], why: "asked" } });
    expect(t).toMatch(/Proposed deleting notes\/a\.md \(p1\): nothing is deleted until your person keeps it/);
    expect(t).toMatch(/2 links/);
    expect(describeDelete({ status: "trashed", trash: { id: "t1", paths: ["x/exports"] }, report: { text: "Nothing else links to it." } } as DeleteResult)).toMatch(/Moved to the trash \(t1\): x\/exports/);
  });
});
