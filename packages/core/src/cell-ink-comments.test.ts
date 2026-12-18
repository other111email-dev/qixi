/**
 * Design format v29 (batch 33 m2, Qixi Q0024): a cell's ink is saved by place in `ink/`, its review comments as
 * `question` / `reply` nodes in knowledge.jsonl; the old `overlays.json` ink and `comments.json` still read.
 */
import { describe, expect, it } from "vitest";
import { cellInkFileName, CELL_INK_FORMAT, parseCellInk } from "./cell-ink.ts";
import { Engine } from "./engine.ts";
import { readKnowledgeFile } from "./knowledge-jsonl.ts";
import type { Project } from "./model.ts";
import type { Overlay } from "./overlays.ts";
import { reviewQueue } from "./review.ts";
import { loadProject, saveProject, stableJson } from "./storage.ts";

const project = (): Project => ({
  schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: { "r.kicad_sch": { file: "r.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
});
const ben = { kind: "human", id: "Ben" } as const;
const agent = { kind: "agent", id: "a1", model: "test-model", provider: "test", onBehalfOf: "Ben" } as const;

const ink = (uuid: string, space: Overlay["ink"] extends infer I ? (I extends { space: infer S } ? S : never) : never): Overlay => ({
  uuid, kind: "ink", anchor: { type: "point", at: { x: 0, y: 0 }, path: "/" }, color: "auto", lifetime: "persisted",
  ink: { space, strokes: [{ id: `${uuid}-s`, points: [{ x: 1, y: 2 }, { x: 3, y: 4 }], width: 0.3, color: "ink", tool: "pen", by: { kind: "human", id: "Ben" } }] },
});

function withEverything() {
  let n = 0;
  const e = new Engine(project(), { now: () => "2026-12-12T00:00:00Z", newId: () => `id${++n}` });
  const q = e.dispatch(agent, { type: "comment.add", args: { text: "Is R1 too small?", anchor: { type: "point", at: { x: 1, y: 2 }, path: "/root" } } }).created[0]!;
  const r = e.dispatch(ben, { type: "comment.add", args: { text: "No, it's fine", replyTo: q } }).created[0]!;
  e.dispatch(ben, { type: "comment.resolve", args: { uuid: q } });
  const open = e.dispatch(ben, { type: "comment.add", args: { text: "Net name?", anchor: { type: "net", name: "VOUT" } } }).created[0]!;
  const p = project();
  Object.assign(p, e.state);
  p.overlays = {
    a: ink("a", { type: "sheet", path: "/" }),
    b: ink("b", { type: "sheet", path: "/" }),
    c: ink("c", { type: "board", side: "top" }),
    v: { uuid: "v", kind: "highlight", anchor: { type: "net", name: "VOUT" }, color: "auto", lifetime: "persisted" },
    s: { ...ink("s", { type: "sheet", path: "/" }), lifetime: "session" },
  };
  return { p, q, r, open };
}

describe("design format v29: ink by place, comments as knowledge (Q0024)", () => {
  it("saves ink one file per place and comments as question / reply nodes; no comments.json", () => {
    const { p, q, r, open } = withEverything();
    const files = saveProject(p);
    expect(files["comments.json"]).toBeUndefined();
    // overlays.json keeps what isn't ink; session overlays are never saved.
    expect(Object.keys(JSON.parse(files["overlays.json"]!))).toEqual(["v"]);
    const sheet = parseCellInk(files[`ink/${cellInkFileName("sheet:/")}`]!)!;
    expect(sheet).toMatchObject({ format: CELL_INK_FORMAT, schemaVersion: 1, space: "sheet:/" });
    expect(sheet.overlays.map((o) => o.uuid)).toEqual(["a", "b"]);
    expect(parseCellInk(files[`ink/${cellInkFileName("board:top")}`]!)!.overlays.map((o) => o.uuid)).toEqual(["c"]);
    expect(Object.keys(files).filter((k) => k.startsWith("ink/"))).toHaveLength(2);
    const nodes = readKnowledgeFile(files["knowledge/knowledge.jsonl"]!).nodes;
    const byId = new Map(nodes.map((x) => [x.id, x as Record<string, unknown>]));
    expect(byId.get(q)).toMatchObject({ kind: "question", text: "Is R1 too small?", state: "resolved", resolved: { by: "Ben", at: "2026-12-12T00:00:00Z" }, anchor: { type: "point" } });
    expect((byId.get(q)!.prov as Record<string, unknown>).by).toBe("test-model");
    expect(byId.get(r)).toMatchObject({ kind: "reply", text: "No, it's fine", links: [{ rel: "reply-to", to: q }] });
    expect(byId.get(open)).toMatchObject({ kind: "question", state: "open", about: [{ subject: "net-name:VOUT", alias: "VOUT" }] });
    // Their provenance is on the knowledge line, not in schematic.jsonl.
    expect(files["schematic.jsonl"]!.includes(`"id":"${q}"`)).toBe(false);
  });

  it("reads them back as they were: overlays, comments, provenance and the review queue", () => {
    const { p } = withEverything();
    const back = loadProject(saveProject(p)).project;
    const saved = Object.fromEntries(Object.entries(p.overlays).filter(([, o]) => o.lifetime === "persisted"));
    expect(back.overlays).toEqual(saved);
    expect(back.comments).toEqual(p.comments);
    for (const id of Object.keys(p.comments)) expect(back.provenance[id]).toEqual(p.provenance[id]);
    expect(reviewQueue(back)).toEqual(reviewQueue(p));
    // A second save is the same files (stable).
    expect(saveProject(back)).toEqual(saveProject(p));
  });

  it("opens a v28 save (ink in overlays.json, comments.json) and the next save moves both", () => {
    const { p } = withEverything();
    const now = saveProject(p);
    // The old shape: no ink/ files, every saved overlay in overlays.json, comments in comments.json, none in knowledge.
    const old: Record<string, string> = {};
    for (const [k, v] of Object.entries(now)) if (!k.startsWith("ink/") && k !== "knowledge/knowledge.jsonl") old[k] = v;
    old["overlays.json"] = stableJson(Object.fromEntries(Object.entries(p.overlays).filter(([, o]) => o.lifetime === "persisted")));
    old["comments.json"] = stableJson(p.comments);
    old["schematic.jsonl"] = old["schematic.jsonl"]!.replace('"schemaVersion":30', '"schemaVersion":28');
    const read = loadProject(old).project;
    expect(read.comments).toEqual(p.comments);
    expect(read.overlays).toEqual(Object.fromEntries(Object.entries(p.overlays).filter(([, o]) => o.lifetime === "persisted")));
    const next = saveProject(read);
    expect(next["comments.json"]).toBeUndefined();
    expect(Object.keys(JSON.parse(next["overlays.json"]!))).toEqual(["v"]);
    expect(Object.keys(next).filter((k) => k.startsWith("ink/"))).toHaveLength(2);
    expect(JSON.parse(next["schematic.jsonl"]!.split("\n")[0]!).schemaVersion).toBe(30);
  });

  it("an ink file that isn't a cell's (a kb.ink node, another tool's) is skipped", () => {
    const files = saveProject(project());
    files["ink/other.json"] = JSON.stringify({ schemaVersion: 3, id: "ink-1", kind: "ink", space: "sheet:/", marks: [] });
    files["ink/junk.json"] = "not json";
    expect(loadProject(files).project.overlays).toEqual({});
  });
});
