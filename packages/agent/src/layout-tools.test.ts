/** Layout tools (D0093–D0095): through the command API, plain code underneath. */
import { type Actor, type CommandCall, describeLayoutReview, describePlacement, Engine, placementProposal, reviewLayout, reviewOverlays } from "@zhinu/core";
import { Board, BOARD_SCHEMA_VERSION } from "@zhinu/board";
import { describe, expect, it } from "vitest";
import { dividerProject } from "../../../fixtures/debug/divider.ts";
import { runTool, type ToolContext } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
let n = 0;

export function engineCtx() {
  const e = new Engine(dividerProject(), { now: () => "2026-11-18T10:00:00Z", newId: () => `id-${String(++n).padStart(4, "0")}` });
  const ctx: ToolContext = {
    call: (async (method: string, params: { commands: CommandCall[]; why?: string }) => {
      if (method !== "dispatch") throw new Error(`unexpected ${method}`);
      const r = e.dispatch(agent, params.commands, params.why ? { why: params.why } : {});
      return { created: r.created, seq: r.txn.seq };
    }) as unknown as ToolContext["call"],
    project: async () => e.state,
  };
  return { e, ctx };
}

describe("layout rule tools", () => {
  it("get_layout_rules explains each rule with the facts behind it; set_layout_settings changes them", async () => {
    const { e, ctx } = engineCtx();
    expect((await runTool("get_layout_rules", {}, ctx)).text).toMatch(/No layout rules/);
    const f = e.dispatch(ben, { type: "knowledge.add", args: { target: { type: "net", name: "/+12V" }, kind: "expected", text: "the 12 V input carries 2 A", expected: { quantity: "current", unit: "A", max: 2, method: "estimated" } } }).created[0]!;
    const text = (await runTool("get_layout_rules", {}, ctx)).text;
    expect(text).toContain("/+12V: tracks ≥ 0.80 mm (2 A) → net class Zhinu-2A");
    expect(text).toContain(`from fact #${f.slice(0, 8)} on net /+12V: "the 12 V input carries 2 A" (human, unverified)`);
    const after = (await runTool("set_layout_settings", { copperOz: 2, why: "Ben: \"my fab does 2 oz\"" }, ctx)).text;
    expect(after).toMatch(/Set copperOz = 2/);
    expect(after).toContain("tracks ≥ 0.40 mm");
    expect(e.state.layout?.settings?.copperOz).toBe(2);
    expect(e.log.at(-1)).toMatchObject({ actor: agent, why: 'Ben: "my fab does 2 oz"' });
  });
});

describe("placement tools", () => {
  it("propose_placement proposes through the session; decide_placement needs the person's words", async () => {
    const { e, ctx: base } = engineCtx();
    const sk = e.dispatch(ben, { type: "sketch.create", args: { name: "board", kind: "board", mmPerUnit: 1 } }).created[0]!;
    e.dispatch(ben, { type: "sketch.shapes.put", args: { sketch: sk, shapes: [
      { id: "o", kind: "outline", points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 30 }, { x: 0, y: 30 }], strokes: [], source: "typed" },
      { id: "r", kind: "region", box: { x: 10, y: 5, w: 30, h: 20 }, ref: "R1", strokes: [], source: "typed" },
    ] } });
    const ctx: ToolContext = {
      ...base,
      call: (async (method: string, params: never) => {
        if (method === "layout.placement.plan") {
          const { sketch, plan, command } = placementProposal(e.state, undefined);
          e.dispatch(agent, command);
          return { sketch: sketch.id, placed: plan.parts.length, unplaced: plan.unplaced.length, text: describePlacement(plan) };
        }
        return base.call(method as never, params);
      }) as unknown as ToolContext["call"],
    };
    expect((await runTool("get_placement", {}, ctx)).text).toMatch(/No placement proposal yet/);
    const text = (await runTool("propose_placement", {}, ctx)).text;
    expect(text).toMatch(/Proposed 1 part, 4 not placed/);
    expect(text).toMatch(/R1 at \(25, 15\) mm, 0°: in the region drawn for R1/);
    expect((await runTool("get_placement", {}, ctx)).text).toMatch(/\(1 pending, 0 accepted, 0 rejected\)/);
    expect((await runTool("decide_placement", { refs: ["R1"], decision: "accepted", quote: "yes keep R1 there" }, ctx)).text).toMatch(/Recorded: accepted R1/);
    expect(e.state.layout!.placements[sk]!.parts[0]).toMatchObject({ status: "accepted", by: "Ben", quote: "yes keep R1 there" });
  });
});

describe("layout review tools", () => {
  it("review_layout shows the findings; explain_layout_finding gives the reasoning and the knowledge behind it", async () => {
    const { e, ctx: base } = engineCtx();
    const g = e.dispatch(ben, { type: "knowledge.group.create", args: { name: "ref decoupling", kind: "decoupling", members: [{ type: "symbol", id: "r1" }, { type: "symbol", id: "c1" }] } }).created[0]!;
    const pad = (number: string, x: number, net: string) => ({ number, net, kind: "smd" as const, shape: "rect" as const, at: { x, y: 0 }, size: { w: 1, h: 1 }, layers: ["F.Cu"] });
    const board = Board.parse({
      boardSchemaVersion: BOARD_SCHEMA_VERSION, source: { format: "kicad_pcb", files: [] }, outline: [], layers: [],
      footprints: [
        { id: "R1", refdes: "R1", at: { x: 0, y: 0 }, side: "top", pads: [pad("1", 0, "+12V"), pad("2", 2, "VREF")] },
        { id: "C1", refdes: "C1", at: { x: 20, y: 0 }, side: "top", pads: [pad("1", 20, "VREF"), pad("2", 22, "GND")] },
      ],
    });
    const ctx: ToolContext = {
      ...base,
      call: (async (method: string, params: { show?: boolean }) => {
        if (method === "layout.review") {
          const review = reviewLayout(e.state, board);
          const add = params.show === false ? [] : reviewOverlays(review);
          if (add.length) e.dispatch(agent, [{ type: "overlay.clear", args: { group: "layout-review" } }, ...add.map((o) => ({ type: "overlay.add", args: o }))]);
          return { review, text: describeLayoutReview(review), overlays: add.length };
        }
        return base.call(method as never, params as never);
      }) as unknown as ToolContext["call"],
    };
    const text = (await runTool("review_layout", {}, ctx)).text;
    expect(text).toMatch(/\[error\] decoupling:C1: C1 is 18 mm from R1\.2 \(\/VREF\)/);
    expect(text).toMatch(/2 overlays on the layout and schematic/);
    const why = (await runTool("explain_layout_finding", { id: "decoupling:C1" }, ctx)).text;
    expect(why).toMatch(/FITTED threshold/);
    expect(why).toMatch(/Measured 18 mm, limit 5 mm/);
    expect(why).toContain(`Rests on: group "ref decoupling" (decoupling; 2 members; human, Ben, unverified)`);
    expect(g).toBeTruthy();
  });
});
