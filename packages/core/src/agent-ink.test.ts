/** Agents sketch too (D0128), through the command API: who drew it, following parts, replies, the scratch page, format v15. */
import { describe, expect, it } from "vitest";
import { agentStrokes, followStrokes, roughOutline, strokeDrawTime } from "./agent-ink.ts";
import { computeNetlist } from "./connectivity.ts";
import { Engine } from "./engine.ts";
import { inkDesign as fixture } from "../../../fixtures/sketch/ink-design.ts";
import { describeInk, inkDiagram } from "./ink-describe.ts";
import { inkAnchor } from "./ink-places.ts";
import { SCHEMA_VERSION } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { type InkSpace, type Stroke, strokeOutline } from "./sketch.ts";
import { writeSchematic } from "./schematic-jsonl.ts";
import { loadProject, saveProjectV24 } from "./storage.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
let n = 0;
const host = () => ({ now: () => `2026-11-20T10:00:${String(n % 60).padStart(2, "0")}Z`, newId: () => `id-${++n}` });
const sheet: InkSpace = { type: "sheet", path: "/root" };
const ink = (space: InkSpace, strokes: Stroke[]) => ({ type: "overlay.add", args: { kind: "ink", anchor: inkAnchor(space, { points: strokes.flatMap((s) => s.points) }), lifetime: "persisted", group: "ink", ink: { strokes, space } } });
const scale = { width: 0.35, textSize: 2.5 };

describe("agent ink (D0128)", () => {
  it("records who drew each stroke from the sender, whatever the stroke claims", () => {
    const e = new Engine(fixture(), host());
    const strokes = agentStrokes([{ kind: "box", at: { x: 100, y: 20 }, w: 30, h: 12, label: "LDO" }], { ...scale, idPrefix: "a" });
    // An agent can't pass its ink off as the person's.
    const forged = strokes.map((s) => ({ ...s, by: { kind: "human" as const, id: "Ben" } }));
    const r = e.dispatch(agent, ink(sheet, forged));
    const got = e.state.overlays[r.created[0]!]!.ink!.strokes;
    expect(got.map((s) => s.by)).toEqual([{ kind: "agent", id: "chat-1", model: "claude-opus-5-5" }, { kind: "agent", id: "chat-1", model: "claude-opus-5-5" }]);
    expect(got[0]).toMatchObject({ shape: "rect", color: "agent" });
    expect(got[1]).toMatchObject({ shape: "text", text: "LDO" });
    const r2 = e.dispatch(ben, ink(sheet, [{ id: "h1", points: [{ x: 1, y: 1 }], width: 0.4, color: "ink", tool: "pen" }]));
    expect(e.state.overlays[r2.created[0]!]!.ink!.strokes[0]!.by).toEqual({ kind: "human", id: "Ben" });
  });

  it("an agent sketch anchored to U1 follows U1 when it moves", () => {
    const e = new Engine(fixture(), host());
    const strokes = agentStrokes([{ kind: "box", at: { x: 12, y: 52 }, w: 16, h: 16, label: "move together" }], { ...scale, idPrefix: "b", anchor: () => ({ to: { type: "symbol", id: "u1" } }) });
    e.dispatch(agent, ink(sheet, strokes));
    const o = Object.values(e.state.overlays)[0]!;
    expect(o.ink!.strokes[0]!.anchor).toEqual({ to: { type: "symbol", id: "u1" }, at: { x: 20, y: 60 } });
    e.dispatch(ben, { type: "symbol.move", args: { uuid: "u1", at: { x: 120, y: 80 } } });
    const now = followStrokes(e.state, o.ink!.strokes);
    expect(now[0]!.points[0]).toEqual({ x: 112, y: 72 });
    // Stored points stay as drawn; only where it's drawn moves.
    expect(e.state.overlays[o.uuid]!.ink!.strokes[0]!.points[0]).toEqual({ x: 12, y: 52 });
    // And the description sees it where it is now: round U1, not round nothing.
    const d = describeInk(e.state, o, computeNetlist(e.state));
    expect(d.text).toMatch(/agent claude-opus-5-5 boxed U1/);
    expect(() => e.dispatch(agent, ink(sheet, agentStrokes([{ kind: "text", at: { x: 1, y: 1 }, text: "x" }], { ...scale, idPrefix: "c", anchor: () => ({ to: { type: "symbol", id: "nope" } }) })))).toThrow(/no part nope/);
  });

  it("describes mixed ink by author, and reads a reply drawn over the agent's sketch", () => {
    const e = new Engine(fixture(), host());
    // The agent proposes an LDO in an empty spot, the person crosses it out and circles R3.
    e.dispatch(agent, ink(sheet, agentStrokes([{ kind: "box", at: { x: 150, y: 150 }, w: 30, h: 12, label: "LDO" }], { ...scale, idPrefix: "a" })));
    const cross: Stroke[] = [
      { id: "x1", points: [{ x: 155, y: 151 }, { x: 175, y: 161 }], width: 0.4, color: "red", tool: "pen" },
      { id: "x2", points: [{ x: 155, y: 161 }, { x: 175, y: 151 }], width: 0.4, color: "red", tool: "pen" },
    ];
    e.dispatch(ben, ink(sheet, cross));
    const d = describeInk(e.state, Object.values(e.state.overlays), computeNetlist(e.state));
    expect(d.text).toMatch(/agent claude-opus-5-5 boxed an empty spot/);
    expect(d.text).toMatch(/Ben crossed out agent claude-opus-5-5's box "LDO"/);
    expect(d.marks.find((m) => m.by?.kind === "human")?.text).toMatch(/^Ben crossed out/);
    // Ink by one person alone reads as before (no names).
    const one = new Engine(fixture(), host());
    one.dispatch(ben, ink(sheet, cross));
    expect(describeInk(one.state, Object.values(one.state.overlays), computeNetlist(one.state)).text).toMatch(/^On the top sheet: drew a cross/);
  });

  it("keeps a scratch page with the design's sketches; its ink goes with it, and replies there are read", () => {
    const e = new Engine(fixture(), host());
    e.dispatch(agent, { type: "sketch.create", args: { id: "scr-1", name: "Option A / B", kind: "scratch" } });
    const space: InkSpace = { type: "scratch", page: "scr-1", name: "Option A / B" };
    const a = agentStrokes([
      { kind: "box", at: { x: 0, y: 0 }, w: 30, h: 12, label: "Buck" },
      { kind: "box", at: { x: 50, y: 0 }, w: 30, h: 12, label: "MCU" },
      { kind: "arrow", from: { x: 30, y: 6 }, to: { x: 50, y: 6 }, label: "3V3" },
    ], { ...scale, idPrefix: "s" });
    e.dispatch(agent, ink(space, a));
    expect(() => e.dispatch(agent, ink({ type: "scratch", page: "nope" }, a.slice(0, 1).map((s) => ({ ...s, id: "z" }))))).toThrow(/No whiteboard/);
    // It reads as a block diagram, like a person's.
    const diagram = inkDiagram(a);
    expect(diagram.blocks.map((b) => b.label).sort()).toEqual(["Buck", "MCU"]);
    expect(diagram.links).toEqual([expect.objectContaining({ label: "3V3", arrow: true })]);
    // Ben scribbles a circle round "Buck".
    const circle = Array.from({ length: 40 }, (_, i) => ({ x: 15 + 20 * Math.cos((i / 39) * 2.1 * Math.PI), y: 6 + 10 * Math.sin((i / 39) * 2.1 * Math.PI) }));
    e.dispatch(ben, ink(space, [{ id: "c1", points: circle, width: 0.4, color: "ink", tool: "pen" }]));
    const d = describeInk(e.state, Object.values(e.state.overlays), computeNetlist(e.state));
    expect(d.where).toBe('on whiteboard "Option A / B"');
    expect(d.text).toMatch(/Ben circled agent claude-opus-5-5's box "Buck"/);
    // Saved with the design, never with KiCad; removing the page removes its ink.
    const back = loadProject(saveProjectV24(e.state, [])).project;
    expect(back.sketches["scr-1"]).toMatchObject({ name: "Option A / B" });
    expect(Object.values(back.overlays).filter((o) => o.ink?.space.type === "scratch")).toHaveLength(2);
    e.dispatch(ben, { type: "sketch.remove", args: { sketch: "scr-1" } });
    expect(Object.values(e.state.overlays)).toHaveLength(0);
  });

  it("a removed whiteboard leaves no prov line in schematic.jsonl; Undo brings it back (batch 36 f2)", () => {
    const e = new Engine(fixture(), host());
    e.dispatch(ben, { type: "sketch.create", args: { id: "wb-empty", name: "Whiteboard 1" } });
    const provIds = () => writeSchematic(e.state).files["schematic.jsonl"]!.split("\n").filter((l) => l.includes('"kind":"prov"')).map((l) => String((JSON.parse(l) as { id: string }).id));
    expect(provIds()).toContain("wb-empty");
    e.dispatch(ben, { type: "sketch.remove", args: { sketch: "wb-empty" } });
    expect(e.state.provenance["wb-empty"]).toBeUndefined();
    expect(provIds()).not.toContain("wb-empty");
    e.undo(ben);
    expect(e.state.sketches["wb-empty"]).toBeDefined();
    expect(provIds()).toContain("wb-empty");
  });

  it("migrates v14 ink and sketches to v15 as the person's", () => {
    const e = new Engine(fixture(), host());
    e.dispatch(ben, ink(sheet, [{ id: "h1", points: [{ x: 1, y: 1 }, { x: 3, y: 3 }], width: 0.4, color: "ink", tool: "pen" }]));
    e.dispatch(ben, { type: "sketch.create", args: { id: "k1", name: "k", kind: "schematic" } });
    e.dispatch(ben, { type: "sketch.strokes.add", args: { sketch: "k1", strokes: [{ id: "k-s1", points: [{ x: 1, y: 1 }], width: 0.4, color: "ink", tool: "pen" }] } });
    const files = saveProjectV24(e.state, []);
    // What a v14 save looked like: no `by`.
    const strip = (t: string) => t.replace(/"by": \{[^}]*\},?\s*/g, "");
    const v14: Record<string, string> = { ...files, "project.json": JSON.stringify({ ...JSON.parse(files["project.json"]!), schemaVersion: 14 }), "overlays.json": strip(files["overlays.json"]!), "sketches/k1.json": strip(files["whiteboards/k.json"]!).replace('"id": "k1",', '"id": "k1", "kind": "schematic",') };
    delete v14["whiteboards/k.json"];
    expect(v14["overlays.json"]).not.toMatch(/"by"/);
    const back = loadProject(v14).project;
    expect(back.schemaVersion).toBe(SCHEMA_VERSION);
    expect(Object.values(back.overlays)[0]!.ink!.strokes[0]!.by).toEqual({ kind: "human", id: "Ben" });
    expect(back.sketches["k1"]!.strokes[0]!.by).toEqual({ kind: "human" });
  });
});

describe("drawing like a hand (D0128 §2, §3)", () => {
  const box: Stroke = { id: "r1", points: [{ x: 0, y: 0 }, { x: 40, y: 20 }], width: 0.35, color: "agent", tool: "pen", shape: "rect" };
  it("roughens a shape a little, the same way every time", () => {
    const a = roughOutline(box), b = roughOutline(box);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(strokeOutline(box).length);
    // Never far from the exact outline: within two line widths plus the overshoot.
    for (const p of a) expect(Math.min(Math.abs(p.x), Math.abs(p.x - 40), Math.abs(p.y), Math.abs(p.y - 20))).toBeLessThan(1.6);
    expect(roughOutline({ ...box, id: "r2" })).not.toEqual(a);
    // Text isn't roughened.
    const t: Stroke = { id: "t", points: [{ x: 0, y: 0 }], width: 0.35, color: "agent", tool: "pen", shape: "text", text: "hi", size: 2.5 };
    expect(roughOutline(t)).toEqual(strokeOutline(t));
  });
  it("draws at about hand speed", () => {
    // A 40×20 mm box: 120 mm of line at 60 mm/s is 2 s, capped at 1.2 s.
    expect(strokeDrawTime(box, sheet)).toBe(1200);
    expect(strokeDrawTime({ ...box, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }, sheet)).toBe(150);
  });
});
