/** Editing Draw text in place (D0175): `ink.stroke.edit` changes one stroke's words or removes it, as one undoable edit. */
import { describe, expect, it } from "vitest";
import { CommandError, Engine } from "./engine.ts";
import type { Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import type { InkSpace, Stroke } from "./sketch.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const other: Actor = { kind: "agent", id: "chat-2", model: "claude-opus-5-5", provider: "anthropic (cloud)" };
let n = 0;
const host = () => ({ now: () => "t", newId: () => `id-${++n}` });
const project = (): Project => ({ schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {}, sheets: {} }) as unknown as Project;
const space: InkSpace = { type: "screen" };
const text = (id: string, words: string): Stroke => ({ id, points: [{ x: 10, y: 10 }], width: 3, color: "red", tool: "pen", shape: "text", text: words, size: 16 });
const add = (strokes: Stroke[]) => ({ type: "overlay.add", args: { kind: "ink", anchor: { type: "screen", at: { x: 10, y: 10 } }, lifetime: "session", group: "ink", ink: { strokes, space } } });

describe("ink.stroke.edit", () => {
  it("changes a text stroke's words, makes it the editor's, and Undo brings back the agent's own words and authorship", () => {
    const e = new Engine(project(), host());
    const uuid = e.dispatch(agent, add([text("t1", "fdsafdsaf"), { id: "r1", points: [{ x: 0, y: 0 }, { x: 5, y: 5 }], width: 1, color: "agent", tool: "pen", shape: "rect" }])).created[0]!;
    e.dispatch(ben, { type: "ink.stroke.edit", args: { uuid, id: "t1", text: "buck 12 → 5 V" } }, { why: "edited text" });
    const o = e.state.overlays[uuid]!;
    expect(o.ink!.strokes[0]).toMatchObject({ text: "buck 12 → 5 V", by: { kind: "human", id: "Ben" }, color: "red", size: 16 });
    // The other stroke and the overlay's creator stay the agent's; the edit is recorded as Ben's.
    expect(o.ink!.strokes[1]!.by).toMatchObject({ kind: "agent", id: "chat-1" });
    expect(e.state.provenance[uuid]).toMatchObject({ createdBy: { kind: "agent" }, modifiedBy: { kind: "human", id: "Ben" } });
    e.undo(ben);
    expect(e.state.overlays[uuid]!.ink!.strokes[0]).toMatchObject({ text: "fdsafdsaf", by: { kind: "agent", id: "chat-1" } });
    e.redo(ben);
    expect(e.state.overlays[uuid]!.ink!.strokes[0]!.text).toBe("buck 12 → 5 V");
  });

  it("an empty text removes the stroke; the overlay goes with its last stroke; Undo brings it back", () => {
    const e = new Engine(project(), host());
    const uuid = e.dispatch(ben, add([text("t1", "hello")])).created[0]!;
    e.dispatch(ben, { type: "ink.stroke.edit", args: { uuid, id: "t1", text: "  " } });
    expect(e.state.overlays[uuid]).toBeUndefined();
    e.undo(ben);
    expect(e.state.overlays[uuid]!.ink!.strokes[0]!.text).toBe("hello");
  });

  it("refuses words for a stroke that isn't text, and agents editing someone else's ink", () => {
    const e = new Engine(project(), host());
    const uuid = e.dispatch(agent, add([{ id: "p", points: [{ x: 0, y: 0 }], width: 1, color: "red", tool: "pen" }, text("t", "x")])).created[0]!;
    expect(() => e.dispatch(ben, { type: "ink.stroke.edit", args: { uuid, id: "p", text: "no" } })).toThrow(CommandError);
    expect(() => e.dispatch(other, { type: "ink.stroke.edit", args: { uuid, id: "t", text: "mine now" } })).toThrow(CommandError);
    e.dispatch(ben, { type: "ink.stroke.edit", args: { uuid, id: "p", remove: true } });
    expect(e.state.overlays[uuid]!.ink!.strokes.map((s) => s.id)).toEqual(["t"]);
  });
});

describe("ink on a 3D view (D0227)", () => {
  it("isn't kept in a design: it belongs in a knowledge base (kb.ink.put)", () => {
    const e = new Engine(project(), host());
    const view: InkSpace = { type: "view", item: "lid", camera: { position: [0, 0, 100], target: [0, 0, 0], up: [0, 1, 0] }, size: [640, 480] };
    expect(() => e.dispatch(ben, { type: "overlay.add", args: { kind: "ink", anchor: { type: "screen", at: { x: 1, y: 1 } }, group: "ink", ink: { strokes: [text("v1", "here")], space: view } } })).toThrow(CommandError);
  });
});
