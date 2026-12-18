/** Agents sketch too (D0128): the sketch tools against an engine, no model and no session server. */
import { type Actor, buildsAgentBlock, Engine, followStrokes } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { inkDesign } from "../../../fixtures/sketch/ink-design.ts";
import { runTool, type ToolContext } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent = (id = "chat-1"): Actor => ({ kind: "agent", id, model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" });

function session() {
  let n = 0;
  const e = new Engine(inkDesign(), { now: () => `2026-11-20T12:00:${String(n % 60).padStart(2, "0")}Z`, newId: () => `id-${++n}` });
  const ctxFor = (who: Actor): ToolContext => ({
    call: (async (method: string, params: { commands: never; why?: string }) => {
      if (method !== "dispatch") throw new Error(`not in this test: ${method}`);
      const r = e.dispatch(who, params.commands, params.why ? { why: params.why } : {});
      return { created: r.created, seq: r.txn.seq };
    }) as ToolContext["call"],
    project: async () => e.state,
  });
  return { e, ctx: ctxFor(agent()), other: ctxFor(agent("chat-2")) };
}
const ok = async (name: string, args: unknown, ctx: ToolContext) => {
  const r = await runTool(name, args, ctx);
  expect(r.isError, r.text).toBe(false);
  return r.text;
};
const inks = (e: Engine) => Object.values(e.state.overlays).filter((o) => o.kind === "ink");

describe("agent sketches (D0128)", () => {
  it("draws a box round parts, anchored so it follows them, and says what it drew", async () => {
    const { e, ctx } = session();
    const t = await ok("sketch", { shapes: [{ kind: "box", around: ["U1"], label: "keep together" }, { kind: "arrow", from: "U1.5", to: "J2" }], title: "U1 and J2" }, ctx);
    expect(t).toMatch(/Drew 2 shapes/);
    expect(t).toMatch(/agent test-model boxed U1/);
    expect(t).toMatch(/agent test-model drew an arrow from U1 pin 5 \(TX\)/);
    const box = inks(e)[0]!;
    expect(box.ink!.space).toEqual({ type: "sheet", path: "/root" });
    expect(box.ink!.strokes[0]).toMatchObject({ shape: "rect", color: "agent", by: { kind: "agent", model: "test-model" }, anchor: { to: { type: "symbol", id: "u1" } } });
    expect(box.label).toBe("U1 and J2");
    e.dispatch(ben, { type: "symbol.move", args: { uuid: "u1", at: { x: 30, y: 70 } } });
    const was = box.ink!.strokes[0]!.points[0]!, now = followStrokes(e.state, box.ink!.strokes)[0]!.points[0]!;
    expect({ dx: now.x - was.x, dy: now.y - was.y }).toEqual({ dx: 10, dy: 10 });
    // Names only work on a sheet; a box needs a size.
    expect((await runTool("sketch", { place: "board", shapes: [{ kind: "text", at: "U1", text: "x" }] }, ctx)).text).toMatch(/only be named on a sheet/);
    expect((await runTool("sketch", { shapes: [{ kind: "box", at: { x: 0, y: 0 } }] }, ctx)).text).toMatch(/needs at \+ w \+ h, around/);
    expect((await runTool("sketch", { shapes: [{ kind: "text", at: { x: 0, y: 0 }, text: "x", anchor: "NOPE9" }] }, ctx)).text).toMatch(/Nothing called NOPE9/);
  });

  it("puts ideas with no place on a whiteboard (place \"scratch\" still works), and reads the person's reply drawn over them", async () => {
    const { e, ctx } = session();
    const t = await ok("sketch", { place: "scratch", page: "Power options", shapes: [{ kind: "box", at: { x: 0, y: 0 }, w: 30, h: 12, label: "LDO" }, { kind: "box", at: { x: 50, y: 0 }, w: 30, h: 12, label: "Buck" }] }, ctx);
    expect(t).toMatch(/new whiteboard "Power options"/);
    const page = Object.values(e.state.sketches).find((k) => k.name === "Power options")!;
    expect(page.name).toBe("Power options");
    // Same page by name the second time.
    await ok("sketch", { place: "scratch", page: "power options", shapes: [{ kind: "text", at: { x: 0, y: 20 }, text: "A or B?" }] }, ctx);
    expect(Object.values(e.state.sketches)).toHaveLength(1);
    // Ben strikes through the LDO box.
    const space = { type: "scratch" as const, page: page.id, name: page.name };
    e.dispatch(ben, { type: "overlay.add", args: { kind: "ink", anchor: { type: "scratch", page: page.id, at: { x: 15, y: 6 } }, lifetime: "persisted", ink: { space, strokes: [{ id: "h1", points: [{ x: -4, y: 6 }, { x: 34, y: 6 }], width: 0.5, color: "ink", tool: "pen" }] } } });
    const got = await ok("get_ink", {}, ctx);
    expect(got).toMatch(/with 3 by agents in the same place/);
    expect(got).toMatch(/Ben drew a line under or through agent test-model's box "LDO"/);
  });

  it("replace and clear touch only the caller's own ink", async () => {
    const { e, ctx, other } = session();
    await ok("sketch", { shapes: [{ kind: "text", at: { x: 200, y: 20 }, text: "mine" }] }, ctx);
    await ok("sketch", { shapes: [{ kind: "text", at: { x: 200, y: 30 }, text: "theirs" }] }, other);
    e.dispatch(ben, { type: "overlay.add", args: { kind: "ink", anchor: { type: "point", at: { x: 1, y: 1 }, path: "/root" }, lifetime: "persisted", ink: { space: { type: "sheet", path: "/root" }, strokes: [{ id: "h1", points: [{ x: 1, y: 1 }], width: 0.5, color: "ink", tool: "pen" }] } } });
    await ok("sketch", { replace: true, shapes: [{ kind: "text", at: { x: 200, y: 40 }, text: "mine again" }] }, ctx);
    const texts = () => inks(e).map((o) => o.ink!.strokes[0]!.text ?? "(person)").sort();
    expect(texts()).toEqual(["(person)", "mine again", "theirs"]);
    expect(await ok("clear_sketch", {}, ctx)).toMatch(/Removed 1/);
    expect(await ok("clear_sketch", {}, ctx)).toMatch(/None of your sketches/);
    expect(texts()).toEqual(["(person)", "theirs"]);
    // The person clears all agent ink in one go (D0128 §7); their own stays.
    e.dispatch(ben, { type: "overlay.clear", args: { agentInk: true } });
    expect(texts()).toEqual(["(person)"]);
  });

  it("clear_my_overlays clears marks only by default: the agent's layout drawings stay, and it says what went (item 26)", async () => {
    const { e, ctx } = session();
    await ok("sketch", { shapes: [{ kind: "box", at: { x: 200, y: 20 }, w: 30, h: 12, label: "Fuel Shutoff" }] }, ctx);
    await ctx.call("dispatch", { commands: [{ type: "overlay.add", args: { kind: "highlight", anchor: { type: "symbol", id: "u1" } } }, { type: "overlay.add", args: { kind: "callout", anchor: { type: "symbol", id: "u1" }, text: "here" } }] as never });
    const t = await ok("clear_my_overlays", {}, ctx);
    expect(t).toMatch(/Cleared 1 highlight, 1 callout\./);
    expect(t).toMatch(/Drawings are kept \(1 sketch/);
    expect(inks(e)).toHaveLength(1);
    expect(await ok("clear_my_overlays", {}, ctx)).toMatch(/Nothing to clear/);
    expect(await ok("clear_my_overlays", { kinds: "drawings" }, ctx)).toMatch(/Cleared 1 drawing\./);
    expect(inks(e)).toHaveLength(0);
  });

  it("an agent's block diagram becomes a sketch whose blocks are marked as the agent's (always a proposal)", async () => {
    const { e, ctx } = session();
    await ok("sketch", { shapes: [
      { kind: "box", at: { x: 120, y: 140 }, w: 30, h: 14, label: "USB-C" },
      { kind: "box", at: { x: 170, y: 140 }, w: 30, h: 14, label: "Buck 5 V to 3.3 V" },
      { kind: "arrow", from: { x: 150, y: 147 }, to: { x: 170, y: 147 }, label: "VBUS" },
    ] }, ctx);
    const t = await ok("sketch_from_drawing", {}, ctx);
    expect(t).toMatch(/2 blocks, 1 link/);
    const k = Object.values(e.state.sketches).find((x) => x.shapes.some((s) => s.kind === "block"))!;
    const blocks = k.shapes.filter((s) => s.kind === "block");
    expect(blocks.map((b) => b.by?.kind)).toEqual(["agent", "agent"]);
    const usb = blocks.find((b) => b.kind === "block" && b.label === "USB-C")!;
    expect(buildsAgentBlock(e.state.sketches, [{ type: "symbol.place", args: { fields: { Block: usb.id } } }])).toBe(true);
    expect(buildsAgentBlock(e.state.sketches, [{ type: "symbol.setField", args: { name: "Block", value: usb.id } }])).toBe(true);
    expect(buildsAgentBlock(e.state.sketches, [{ type: "symbol.place", args: { fields: { Block: "other" } } }])).toBe(false);
  });
});
