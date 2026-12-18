/** Agent edit tools say when a placement joins pins without a wire (D0163, item 23). Engine only, no model. */
import { type Actor, Engine, type Project } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { runTool, type ToolContext } from "./tools.ts";

const agent: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const pin = (number: string, y: number, angle: number) => ({ number, name: "~", type: "passive" as const, at: { x: 0, y }, angle, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const R = { libId: "Device:R", power: "none" as const, unitCount: 1, pins: [pin("1", 3.81, 270), pin("2", -3.81, 90)], graphics: [{ kind: "rect" as const, a: { x: -1, y: 2.54 }, b: { x: 1, y: -2.54 }, unit: 0, bodyStyle: 0, width: 0.25, fill: "none" as const }], fields: { Reference: "R" }, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false };

function session() {
  let n = 0;
  const project: Project = {
    schemaVersion: 30, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "root.kicad_sch": { file: "root.kicad_sch", uuid: "root", libSymbols: { "Device:R": R }, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as Project;
  const e = new Engine(project, { now: () => "2026-11-21T12:00:00Z", newId: () => `id-${++n}` });
  const ctx: ToolContext = {
    call: (async (method: string, params: { commands: never; why?: string }) => {
      if (method === "query.resolve") {
        const ref = (params as unknown as { target: string }).target;
        const s = e.state.sheets["root.kicad_sch"]!.symbols.find((x) => x.annotations[0]?.reference === ref);
        return { anchors: s ? [{ type: "symbol", id: s.uuid }] : [] };
      }
      if (method === "prefs.get") return { prefs: {} };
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

describe("pin-to-pin joins in agent edit results (D0163, D0359)", () => {
  it("place_part and move_part put a short wire in instead of joining pin to pin (D0359)", async () => {
    const { e, ctx } = session();
    expect(await ok("place_part", { part: "Device:R", at: { x: 50.8, y: 50.8 } }, ctx)).not.toMatch(/Heads-up/);
    // R2's pin 1 would land on R1's pin 2 (50.8, 54.61): it goes one grid step further down, on a wire.
    const t = await ok("place_part", { part: "Device:R", at: { x: 50.8, y: 58.42 } }, ctx);
    expect(t).toMatch(/short wire/);
    expect(t).not.toMatch(/Heads-up/);
    const doc = () => e.state.sheets["root.kicad_sch"]!;
    expect(doc().symbols[1]!.at).toEqual({ x: 50.8, y: 60.96 });
    // Moved away, then R3 moved onto R1's top pin (bare): a stub again.
    expect(await ok("move_part", { ref: "R2", at: { x: 63.5, y: 58.42 } }, ctx)).not.toMatch(/Heads-up/);
    await ok("place_part", { part: "Device:R", at: { x: 90, y: 50.8 } }, ctx);
    expect(await ok("move_part", { ref: "R3", at: { x: 50.8, y: 43.18 } }, ctx)).toMatch(/short wire/);
    // Onto R1.2, which has the stub wire now: a wire is there already, nothing to add, no heads-up.
    const back = await ok("move_part", { ref: "R2", at: { x: 50.8, y: 58.42 } }, ctx);
    expect(back).not.toMatch(/short wire|Heads-up/);
  });

  it("a join the tool can't stub (a move with a turn) still gets the heads-up (D0163)", async () => {
    const { ctx } = session();
    await ok("place_part", { part: "Device:R", at: { x: 50.8, y: 50.8 } }, ctx);
    await ok("place_part", { part: "Device:R", at: { x: 80, y: 50.8 } }, ctx);
    // Mirrored top to bottom at (50.8, 58.42): its pin 2 lands on R1's pin 2.
    expect(await ok("move_part", { ref: "R2", at: { x: 50.8, y: 58.42 }, turn: "mirrorX" }, ctx)).toMatch(/Heads-up: R1\.2 and R2\.2 are connected only by touching \(no wire\)/);
  });
});
