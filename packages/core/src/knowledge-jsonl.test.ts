/** e19 (Qixi Q0012): the schematic view's knowledge.jsonl: round trips, subjects by id, nets anchored by a pin. */
import { describe, expect, it } from "vitest";
import { doubtsOf, readKnowledgeFile, type KnowledgeNode } from "@zhinu/kb";
import { isStale } from "./enrich.ts";
import { resolveKnowledge } from "./knowledge-resolve.ts";
import { Engine } from "./engine.ts";
import { KNOWLEDGE_JSONL_KEY, readKnowledge, writeKnowledge } from "./knowledge-jsonl.ts";
import type { Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { loadProject, saveProject, saveProjectV24 } from "./storage.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud) via Claude Code", onBehalfOf: "Ben" };

const pin = (n: string, y: number) => ({ number: n, name: "", type: "passive" as const, at: { x: 0, y }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const sym = (uuid: string, ref: string, x: number) => ({ uuid, libId: "Device:R", at: { x, y: 0 }, rotation: 0 as const, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: "100k" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }] });
const label = (uuid: string, text: string, x: number, y: number) => ({ uuid, kind: "local" as const, text, at: { x, y }, angle: 0, size: 1.27 });

/** R1 and R2 side by side; R1.1 and R2.1 on one wire, labelled IN; R1.2 on OUT. */
function project(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "r.kicad_sch": {
        file: "r.kicad_sch", uuid: "root",
        libSymbols: { "Device:R": { libId: "Device:R", fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: [pin("1", 0), pin("2", 10)] } },
        symbols: [sym("r1", "R1", 0), sym("r2", "R2", 20)],
        labels: [label("l1", "IN", 0, 0), label("l2", "OUT", 0, -10)],
        wires: [{ uuid: "w1", a: { x: 0, y: 0 }, b: { x: 20, y: 0 } }],
        junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      },
    },
  };
}
let n = 0;
const host = () => ({ now: () => "2026-12-07T01:00:00Z", newId: () => `id-${++n}` });
const fact = (target: object, extra = {}) => ({ type: "knowledge.add", args: { target, kind: "role", text: "input node", ...extra } });

function withKnowledge() {
  const e = new Engine(project(), host());
  const [f1, f2, f3] = e.dispatch(agent, [
    fact({ type: "symbol", id: "r1" }, { kind: "role", text: "Grid leak.", block: "Input" }),
    fact({ type: "net", name: "/IN" }, { kind: "expected", text: "0 V", expected: { quantity: "DC voltage", unit: "V", nominal: 0, method: "calculated" } }),
    fact({ type: "pin", id: "r2", pin: "2" }, { kind: "decision", text: "Why it's here.", decision: { title: "No input cap", alternatives: ["10 nF"] } }),
  ]).created;
  const g = e.dispatch(agent, { type: "knowledge.group.create", args: { name: "input", kind: "divider", members: [{ type: "symbol", id: "r1" }, { type: "net", name: "/IN" }] } }).created[0]!;
  e.dispatch(agent, { type: "walkthrough.create", args: { title: "Tour", steps: [{ anchor: { type: "symbol", id: "r1" }, text: "Start here." }] } });
  return { e, f1: f1!, f2: f2!, f3: f3!, g };
}

describe("knowledge.jsonl (e19)", () => {
  it("saves facts, groups and walkthroughs as one node per line, sorted, and reads them back the same", () => {
    const { e } = withKnowledge();
    const files = saveProject(e.state);
    expect(Object.keys(files).filter((k) => /facts|groups|walkthroughs/.test(k))).toEqual([]);
    const text = files[KNOWLEDGE_JSONL_KEY]!;
    const lines = text.trim().split("\n");
    expect(JSON.parse(lines[0]!)).toEqual({ kind: "knowledge", schemaVersion: 1 });
    const ids = lines.slice(1).map((l) => JSON.parse(l).id as string);
    expect(ids).toEqual([...ids].sort());
    const back = loadProject(files).project;
    expect(back.knowledge).toEqual(e.state.knowledge);
    expect(back.groups).toEqual(e.state.groups);
    expect(back.walkthroughs).toEqual(e.state.walkthroughs);
    // Provenance on the knowledge line, not as prov lines in schematic.jsonl.
    for (const id of [...Object.keys(e.state.knowledge), ...Object.keys(e.state.groups)]) expect(back.provenance[id]).toEqual(e.state.provenance[id]);
    expect(files["schematic.jsonl"]).not.toContain(`"kind":"prov"`);
    // Open → save without change → no diff.
    expect(saveProject(back)[KNOWLEDGE_JSONL_KEY]).toBe(text);
  });

  it("writes the node shape: subjects by id, a net by a pin with its name as alias, links, prov last", () => {
    const { e, f2, f3 } = withKnowledge();
    const nodes = new Map(readKnowledgeFile(writeKnowledge(e.state)!).nodes.map((x) => [x.id, x]));
    expect(nodes.get(f2)!.about).toEqual([{ subject: "net:r1.1", alias: "/IN" }]);
    expect(nodes.get(f3)).toMatchObject({ kind: "decision", title: "No input cap", alternatives: ["10 nF"], about: [{ subject: "pin:r2.2", alias: "R2.2" }] });
    const line = writeKnowledge(e.state)!.split("\n").find((l) => l.includes(f3))!;
    expect(line.indexOf(`"prov"`)).toBeGreaterThan(line.indexOf(`"basis"`));
  });

  it("still reads the old files (facts.json, groups.json, walkthroughs.json) and the first save replaces them", () => {
    const { e } = withKnowledge();
    const old = saveProjectV24(e.state);
    expect(old["knowledge/facts.json"]).toBeDefined();
    const back = loadProject(old).project;
    expect(back.knowledge).toEqual(e.state.knowledge);
    expect(back.walkthroughs).toEqual(e.state.walkthroughs);
    const again = saveProject(back);
    expect(again["knowledge/facts.json"]).toBeUndefined();
    expect(again[KNOWLEDGE_JSONL_KEY]).toBeDefined();
  });

  it("renaming a net keeps its facts: the anchor pin finds the net under its new name", () => {
    const { e, f2 } = withKnowledge();
    const files = saveProject(e.state);
    // Rename IN → VIN on disk (a label edit), then reopen.
    const proj = loadProject(files).project;
    proj.sheets["r.kicad_sch"]!.labels[0]!.text = "VIN";
    const back = loadProject(saveProject(proj)).project;
    expect(back.knowledge[f2]!.target).toEqual({ type: "net", name: "/VIN", anchor: "r1.1" });
    expect(isStale(back, back.knowledge[f2]!)).toBe(false);
    expect(Object.values(back.groups)[0]!.members[1]).toEqual({ type: "net", name: "/VIN", anchor: "r1.1" });
  });

  it("deleting the anchor pin's part re-anchors the net by overlap; the fact is then out of date (a pin left)", () => {
    const { e, f2 } = withKnowledge();
    const proj = loadProject(saveProject(e.state)).project;
    const doc = proj.sheets["r.kicad_sch"]!;
    doc.symbols = doc.symbols.filter((s) => s.uuid !== "r1");
    const back = loadProject(saveProject(proj)).project;
    expect(back.knowledge[f2]!.target).toMatchObject({ type: "net", anchor: "r2.1" });
    expect(isStale(back, back.knowledge[f2]!)).toBe(true);
  });

  it("splitting a net marks its facts out of date", () => {
    const { e, f2 } = withKnowledge();
    const proj = loadProject(saveProject(e.state)).project;
    proj.sheets["r.kicad_sch"]!.wires = []; // R2.1 leaves IN
    const back = loadProject(saveProject(proj)).project;
    expect(back.knowledge[f2]!.target).toMatchObject({ type: "net", name: "/IN", anchor: "r1.1" });
    expect(isStale(back, back.knowledge[f2]!)).toBe(true);
  });

  it("keeps other kinds as they are (observation, doubt, attempt, an unknown word), with their provenance", () => {
    const { e } = withKnowledge();
    const [obs, doubt, attempt, odd] = e.dispatch(agent, [
      { type: "knowledge.node.add", args: { kind: "observation", about: [{ subject: "part:r1", alias: "R1" }], text: "R1 looks scorched.", fields: { method: "qualitative", instrument: "A-0412", at: "2026-03-10" } } },
      { type: "knowledge.node.add", args: { kind: "doubt", about: [{ subject: "instrument:A-0412" }], text: "Out of calibration.", fields: { window: ["2026-03-01", "2026-05-15"] } } },
      { type: "knowledge.node.add", args: { kind: "attempt", about: [{ subject: "part:r2", alias: "R2" }], text: "Tried 47k: hum.", fields: { where: "tried/47k", outcome: "reverted" } } },
      { type: "knowledge.node.add", args: { kind: "wobble", text: "A word nobody knows yet." } },
    ]).created;
    const back = loadProject(saveProject(e.state)).project;
    expect(back.knowledgeNodes).toEqual(e.state.knowledgeNodes);
    expect(back.provenance[obs!]).toEqual(e.state.provenance[obs!]);
    expect(Object.keys(back.knowledgeNodes!).sort()).toEqual([obs!, doubt!, attempt!, odd!].sort());
    // The doubt on the instrument's window marks the reading doubtful.
    const nodes = readKnowledgeFile(writeKnowledge(back)!).nodes;
    expect(doubtsOf(nodes).get(obs!)).toEqual([doubt!]);
    expect(doubtsOf(nodes).get(attempt!)).toBeUndefined();
  });

  it("supersedes or retires a node with an event (people only); nothing is deleted", () => {
    const { e } = withKnowledge();
    const id = e.dispatch(agent, { type: "knowledge.node.add", args: { kind: "decision", text: "Use a 12AX7.", title: "Tube" } }).created[0]!;
    expect(() => e.dispatch(agent, { type: "knowledge.node.status", args: { id, status: "retired", why: "x" } })).toThrow();
    e.dispatch(ben, { type: "knowledge.node.status", args: { id, status: "superseded", why: "architecture B", by: "abcd" } });
    const n = loadProject(saveProject(e.state)).project.knowledgeNodes![id] as unknown as KnowledgeNode;
    expect(n.status).toBe("superseded");
    expect(n.statusHistory).toEqual([{ status: "superseded", by: "Ben", at: "2026-12-07T01:00:00Z", why: "architecture B" }]);
    expect(n.links).toEqual([{ rel: "superseded-by", to: "abcd" }]);
  });

  it("retired facts keep who retired them and why", () => {
    const { e, f1 } = withKnowledge();
    e.dispatch(ben, { type: "knowledge.retire", args: { target: f1, note: "wrong" } });
    const text = writeKnowledge(e.state)!;
    expect(readKnowledge(text).knowledge[f1]!.retired).toEqual({ by: "Ben", at: "2026-12-07T01:00:00Z", note: "wrong" });
  });

  it("fault-notes: an agent can't mark a row verified through the command; a later note without text keeps the person's (review fixes)", () => {
    const e = new Engine(project(), host());
    expect(() => e.dispatch(agent, { type: "knowledge.faultNote", args: { row: "R1.open", check: { basis: "b", verification: { level: "verified" } } } })).toThrow(/Only a person/);
    e.dispatch(ben, { type: "knowledge.faultNote", args: { row: "R1.open", severity: 8, text: "Ben: kills the input" } });
    e.dispatch(ben, { type: "knowledge.faultNote", args: { row: "R1.open", check: { basis: "b", verification: { level: "verified" } } } });
    // Since batch 37 H3 (Qixi Q0039) the row's own node, `fmea:<row>` (kind failure-mode), the note in `note`.
    expect(e.state.knowledgeNodes!["fmea:R1.open"]).toMatchObject({ kind: "failure-mode", note: "Ben: kills the input", severity: 8, check: { verification: { level: "verified" } } });
  });

  it("a decision added as a node about a part reads back as that node, its own fields kept (review fix)", () => {
    const { e } = withKnowledge();
    const id = e.dispatch(agent, { type: "knowledge.node.add", args: { kind: "decision", about: [{ subject: "part:r1", alias: "R1" }], title: "47k", text: "Why 47k.", fields: { alternatives: ["100k"], weight: 3 } } }).created[0]!;
    const back = loadProject(saveProject(e.state)).project;
    expect(back.knowledge[id]).toBeUndefined();
    expect(back.knowledgeNodes![id]).toMatchObject({ kind: "decision", title: "47k", alternatives: ["100k"], weight: 3 });
  });

  it("a net renamed in the live session keeps its facts and groups at once, before any reopen (review fix)", () => {
    const { e, f2 } = withKnowledge();
    const renamed = JSON.parse(JSON.stringify(e.state)) as Project;
    renamed.sheets["r.kicad_sch"]!.labels[0]!.text = "VIN";
    expect(isStale(renamed, renamed.knowledge[f2]!)).toBe(false);
    expect(resolveKnowledge(renamed, { type: "net", name: "/VIN" }).facts.map((r) => r.fact.uuid)).toContain(f2);
    expect(resolveKnowledge(renamed, { type: "net", name: "/VIN" }).groups.map((g) => g.group.name)).toEqual(["input"]);
  });
});

