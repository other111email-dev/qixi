/**
 * Batch 14 item 2 (D0318) through the layout command handlers: on a test-clock-amp-like board
 * (`clockAmpBoard`, 14 SMD parts), autoroute twice → the second proposal says it replaces the first; a keep
 * shows in the layout history (and cell_history's lines as "#L…"); keeping a second route of nets the
 * board already routes asks first (replace takes the old one off); a keep that would short nets is refused
 * with the short; a proposal's index-based removals still find their targets after another keep.
 */
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { autoroute, collectDrcItems, type Layout, poly, resolveRules, routeItems, topCell, unroutedNets, unrouteOps } from "@zhinu/board";
import { clockAmpBoard } from "@zhinu/board/testing";
import type { Actor, HistoryBatch, NetlistResult } from "@zhinu/core";
import { historyLines } from "@zhinu/agent";
import { describe, expect, it } from "vitest";
import { LayoutEditor, layoutEditHandlers } from "./layout-edit.ts";
import { readLayoutHistory } from "./layout-store.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };

function editor(db: Layout) {
  const folder = mkdtempSync(join(tmpdir(), "zhinu-route-keep-"));
  mkdirSync(join(folder, "layout"), { recursive: true });
  writeFileSync(join(folder, "layout", "layout.json"), JSON.stringify(db));
  let id = 0, t = Date.parse("2026-11-27T12:00:00Z");
  const ed = new LayoutEditor({
    designId: () => "test-clock-amp", folder: () => folder, project: () => undefined, netlist: () => ({ nets: [] }) as unknown as NetlistResult,
    boardFiles: () => undefined, footprint: () => undefined, direct: () => false, changed: () => {}, newId: () => `p${++id}-0000000`, now: () => new Date((t += 1000)).toISOString(),
  });
  return { ed, h: layoutEditHandlers(ed), folder };
}
const as = (actor: Actor) => ({ actor });
const centre = (db: Layout, ref: string, pad: string) => {
  const p = collectDrcItems(db).find((i) => i.kind === "pad" && i.owner === ref && i.pad?.number === pad)!;
  const b = poly.featureBox(p.feature);
  return { x: Math.round((b.x0 + b.x1) / 2), y: Math.round((b.y0 + b.y1) / 2) };
};

describe("one route per net, layout decisions in the history (D0318)", () => {
  it("autoroute twice: the second replaces the first; keep is in the history", async () => {
    const db = clockAmpBoard();
    const rs = resolveRules(db);
    const { ed, h, folder } = editor(db);
    const r1 = await autoroute(db, rs);
    const p1 = ed.proposeWhole(r1.ops, agent, "autoroute (2 layers)");
    const r2 = await autoroute(db, rs, { layers: ["F.Cu"], nets: ["OUT", "IN-"] });
    const p2 = ed.proposeWhole(r2.ops, agent, "autoroute (top only)");
    expect(p2.replaced).toEqual([p1.proposal]);
    expect(p2.text).toMatch(/replaces the pending route proposal/);
    const pending = (await h["layout.get"]({}, as(ben))).proposals.filter((p) => p.opsStatus === "pending");
    expect(pending.map((p) => p.id)).toEqual([p2.proposal]);

    // Stack: kept alongside, and said so.
    const r3 = await autoroute(db, rs, { nets: ["OUT"] });
    const p3 = ed.proposeWhole(r3.ops, agent, "autoroute OUT again", { stack: true });
    expect(p3.text).toMatch(/stacks on the pending proposal/);
    // Keep all: p2 goes in, then p3 would route OUT a second time → asks, nothing kept.
    const ask = await h["layout.decide"]({ names: "all", decision: "accepted" }, as(ben));
    expect(ask.ask?.nets).toEqual(["OUT"]);
    expect(ask.text).toMatch(/Replace the existing route for OUT\?/);
    expect(topCell((await h["layout.get"]({}, as(ben))).layout!).shapes.filter((s) => s.purpose === "track")).toEqual([]);
    // Drop p3; keep p2.
    await h["layout.decide"]({ proposal: p3.proposal!, names: "all", decision: "rejected" }, as(ben));
    const kept = await h["layout.decide"]({ proposal: p2.proposal!, names: "all", decision: "accepted" }, as(ben));
    expect(kept.text).toMatch(/^Kept/);

    const hist = await h["layout.history"]({}, as(ben));
    expect(hist.map((e) => e.kind)).toEqual(["proposed", "replaced", "proposed", "proposed", "dropped", "kept"]);
    expect(hist.find((e) => e.kind === "replaced")!.text).toMatch(/Replaced a route of .* by a new route of IN-, OUT/);
    expect(hist.at(-1)).toMatchObject({ actor: ben, kind: "kept", proposal: p2.proposal });
    // On disk, one line each, in the month file (D0483: history/YYYY-MM.jsonl, id = time + random).
    const month = readFileSync(join(folder, "layout", "history", "2026-11.jsonl"), "utf8").trim().split("\n");
    expect(month).toHaveLength(hist.length);
    expect(JSON.parse(month[0]!).id).toMatch(/^2026-11-27T12:00:\d\dZ-[0-9a-z]{4}$/);
    expect(readLayoutHistory(join(folder, "layout")).map((e) => e.kind)).toEqual(hist.map((e) => e.kind));
    // cell_history's lines (as the session's query.history gives them).
    const batches: HistoryBatch[] = hist.map((e) => ({ batch: e.n, from: e.at, to: e.at, actor: e.actor, area: "layout", changes: [{ text: e.text }] }));
    const lines = historyLines(batches, { kind: "layout" }, Date.now()).lines;
    expect(lines[0]).toMatch(/^#L6 .* Ben: Kept a route of IN-, OUT/);
    expect(historyLines(batches, { kind: "proposals" }, Date.now()).lines.length).toBe(6);
  }, 120_000);

  it("keeping a second route over nets already routed asks; replace takes the old one off", async () => {
    const db0 = clockAmpBoard();
    const rs = resolveRules(db0);
    const { ed, h } = editor(db0);
    const r = await autoroute(db0, rs, { nets: ["CLK"] });
    await h["layout.decide"]({ proposal: ed.proposeWhole(r.ops, ben, "route CLK").proposal!, names: "all", decision: "accepted" }, as(ben));
    const db = ed.layout()!;
    expect(unroutedNets(routeItems(db)).has("CLK")).toBe(false);
    // An agent draws CLK again, straight from R6.2 to J2.1 (a proposal: its edits aren't direct).
    const a = centre(db, "R6", "2"), b = centre(db, "J2", "1");
    const p = ed.edit([{ op: "add_shape", shape: { layer: "B.Cu", net: "CLK", purpose: "track", geom: { type: "path", points: [a, { x: b.x, y: a.y }], width: 250_000, ends: "round" } } }], agent, "a second CLK track");
    expect(p.proposal).toBeDefined();
    const ask = await h["layout.decide"]({ proposal: p.proposal!, names: "all", decision: "accepted", quote: "keep it" }, as(agent));
    expect(ask.ask?.nets).toEqual(["CLK"]);
    const before = topCell(ed.layout()!).shapes.filter((s) => s.purpose === "track" && s.net === "CLK").length;
    expect(before).toBeGreaterThan(0);
    const done = await h["layout.decide"]({ proposal: p.proposal!, names: "all", decision: "accepted", quote: "yes replace it", replace: true }, as(agent));
    expect(done.text).toMatch(/took the old route of CLK off first/);
    const clk = topCell(ed.layout()!).shapes.filter((s) => s.purpose === "track" && s.net === "CLK");
    expect(clk).toHaveLength(1);
    const last = ed.history().at(-1)!;
    expect(last).toMatchObject({ kind: "kept", actor: { kind: "human", id: "Ben" }, quote: "yes replace it" });
    expect(last.text).toMatch(/recorded by claude-opus-5-5/);
  }, 120_000);

  it("refuses a keep that would short two nets, and says where", async () => {
    const db = clockAmpBoard();
    const { ed, h } = editor(db);
    // +5V from J1.4 straight across to C1.2 (GND) on F.Cu.
    const a = centre(db, "J1", "4"), b = centre(db, "C1", "2");
    const p = ed.edit([{ op: "add_shape", shape: { layer: "F.Cu", net: "+5V", purpose: "track", geom: { type: "path", points: [a, b], width: 250_000, ends: "round" } } }], agent, "a bad track");
    const r = await h["layout.decide"]({ proposal: p.proposal!, names: "all", decision: "accepted" }, as(ben));
    expect(r.shorts?.length).toBeGreaterThan(0);
    expect(r.shorts!.some((s) => s.nets.includes("+5V") && s.nets.includes("GND"))).toBe(true);
    expect(r.text).toMatch(/^Not kept: it would short/);
    expect(topCell(ed.layout()!).shapes.filter((s) => s.purpose === "track")).toEqual([]);
    expect(ed.history().at(-1)).toMatchObject({ kind: "refused" });
    // Still pending: the person can drop it.
    expect((await h["layout.get"]({}, as(ben))).proposals.some((q) => q.id === p.proposal && q.opsStatus === "pending")).toBe(true);
  }, 120_000);

  it("an unroute-and-route proposal kept after another keep still takes off the right tracks (by content)", async () => {
    const db0 = clockAmpBoard();
    const rs = resolveRules(db0);
    const { ed, h } = editor(db0);
    const r = await autoroute(db0, rs, { nets: ["CLK", "OSC"] });
    await h["layout.decide"]({ proposal: ed.proposeWhole(r.ops, ben, "route").proposal!, names: "all", decision: "accepted" }, as(ben));
    const db = ed.layout()!;
    // Proposal A: unroute OSC (index-based removals, made now). Proposal B: take one CLK track off, kept before A
    // (so every shape after it moves down one: A's old indices would now point at the wrong tracks).
    const pa = ed.edit(unrouteOps(db, ["OSC"]), agent, "take OSC off");
    const clkAt = topCell(db).shapes.findIndex((s) => s.purpose === "track" && s.net === "CLK");
    expect(clkAt).toBeGreaterThanOrEqual(0);
    const pb = ed.proposeWhole([{ op: "command", command: { op: "remove_shape_at", cell: "board", index: clkAt } }], ben, "take a CLK track off");
    expect(pb.replaced ?? []).toEqual([]);
    await h["layout.decide"]({ proposal: pb.proposal!, names: "all", decision: "accepted" }, as(ben));
    await h["layout.decide"]({ proposal: pa.proposal!, names: "all", decision: "accepted" }, as(ben));
    const left = topCell(ed.layout()!).shapes.filter((s) => s.purpose === "track");
    // Every OSC track is gone, and nothing else was taken but the one B removed.
    expect(left.filter((s) => s.net === "OSC")).toEqual([]);
    const total = topCell(db).shapes.filter((s) => s.purpose === "track").length, osc = topCell(db).shapes.filter((s) => s.purpose === "track" && s.net === "OSC").length;
    expect(left.length).toBe(total - osc - 1);
  }, 120_000);
});
