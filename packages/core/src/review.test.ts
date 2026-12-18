import { describe, expect, it } from "vitest";
import { Engine } from "./engine.ts";
import type { Project } from "./model.ts";
import { reviewQueue } from "./review.ts";
import { loadProject, saveProject } from "./storage.ts";

const project = (): Project => ({
  schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: { "r.kicad_sch": { file: "r.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
});
const ben = { kind: "human", id: "Ben" } as const;
const agent = { kind: "agent", id: "a1", model: "test-model", provider: "test", onBehalfOf: "Ben" } as const;

describe("review comments and queue (D0056)", () => {
  it("threads comments, resolves them, and saves them", () => {
    let n = 0;
    const e = new Engine(project(), { now: () => "t", newId: () => `id${++n}` });
    const root = e.dispatch(agent, { type: "comment.add", args: { text: "Is R1 too small?", anchor: { type: "point", at: { x: 1, y: 2 }, path: "/root" } } }).created[0]!;
    const reply = e.dispatch(ben, { type: "comment.add", args: { text: "No, it's fine", replyTo: root } }).created[0]!;
    const deeper = e.dispatch(agent, { type: "comment.add", args: { text: "OK", replyTo: reply } }).created[0]!;
    expect(e.state.comments[deeper]!.replyTo).toBe(root); // replies join the thread's root
    expect(reviewQueue(e.state)).toEqual([{ kind: "comment", id: root, title: "Is R1 too small?", by: "AI test-model", replies: 2 }]);
    e.dispatch(ben, { type: "comment.resolve", args: { uuid: reply } });
    expect(e.state.comments[root]!.resolved).toEqual({ by: "Ben", at: "t" });
    expect(reviewQueue(e.state)).toEqual([]);
    expect(loadProject(saveProject(e.state)).project.comments).toEqual(e.state.comments);
  });

  it("lists what agents made that nobody verified, and drops it once verified", () => {
    let n = 0;
    const e = new Engine(project(), { now: () => "t", newId: () => `id${++n}` });
    const label = e.dispatch(agent, { type: "label.add", args: { sheet: "r.kicad_sch", kind: "local", text: "VOUT", at: { x: 10, y: 10 } } }).created[0]!;
    e.dispatch(ben, { type: "label.add", args: { sheet: "r.kicad_sch", kind: "local", text: "MINE", at: { x: 20, y: 10 } } });
    expect(reviewQueue(e.state)).toEqual([{ kind: "edit", id: label, title: "label VOUT", by: "AI test-model" }]);
    e.dispatch(ben, { type: "provenance.verify", args: { target: label } });
    expect(reviewQueue(e.state)).toEqual([]);
  });
});
