/** Night B's `knowledge` step (batch 27 e19, Qixi Q0012) on a copy of the cards fixture knowledge base. */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { computeNetlist, Engine, KNOWLEDGE_JSONL_KEY, loadProject, type Project, saveProject, saveProjectV24, SCHEMATIC_FILE } from "@zhinu/core";
import { readKnowledgeFile, VOCABULARY_PATH } from "@zhinu/kb";
import { migrateKbV7 } from "./kb-v7.ts";
import { knowledgeStep } from "./knowledge-v7.ts";
import { knowledgeSame, readCellDesignFiles, schematicStep } from "./schematic-v7.ts";

const FIXTURE = join(import.meta.dirname, "../../../fixtures/cards/kb-v6");
const CELL = "projects/cards/card-a";
const VIEW = `${CELL}/views/schematic`;
const tmps: string[] = [];
afterEach(() => {
  for (const t of tmps.splice(0)) rmSync(t, { recursive: true, force: true });
});
const agent = { kind: "agent" as const, id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };

/** The cards fixture with knowledge on card-a: facts on a part and a net, a group, a walkthrough; written as `v` (24: old files). */
function copy(v: 24 | 25): { kb: string; project: Project } {
  const kb = join(mkdtempSync(join(tmpdir(), "zhinu-kn-v7-")), "kb");
  tmps.push(join(kb, ".."));
  cpSync(FIXTURE, kb, { recursive: true });
  const files = readCellDesignFiles(kb, CELL);
  const { project, history } = loadProject(files);
  let n = 0;
  const e = new Engine(project, { now: () => "2026-12-07T01:00:00Z", newId: () => `k-${++n}` });
  const sym = Object.values(e.state.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0])!;
  e.dispatch(agent, [
    { type: "knowledge.add", args: { target: { type: "symbol", id: sym.uuid }, kind: "role", text: "What it is for." } },
    { type: "knowledge.add", args: { target: { type: "pin", id: sym.uuid, pin: "1" }, kind: "note", text: "Pin one." } },
  ]);
  e.dispatch(agent, { type: "knowledge.group.create", args: { name: "stage", kind: "amplifier", members: [{ type: "symbol", id: sym.uuid }] } });
  e.dispatch(agent, { type: "walkthrough.create", args: { title: "Tour", steps: [{ anchor: { type: "symbol", id: sym.uuid }, text: "Here." }] } });
  const out = saveProjectV24(e.state, history, 24);
  // Clear the view, then write it as asked.
  rmSync(join(kb, VIEW), { recursive: true, force: true });
  const write = (k: string, t: string) => {
    const p = join(kb, VIEW, k === "walkthroughs.json" ? "knowledge/walkthroughs.json" : k);
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, t);
  };
  if (v === 24) for (const [k, t] of Object.entries(out)) write(k, t);
  else {
    // What F1's step alone leaves: v25 schematic with prov lines for the knowledge ids, the old knowledge files.
    // (F1's writer kept the provenance of ids that aren't its lines as `prov` lines: written here without the knowledge.)
    const v25 = saveProject({ ...e.state, knowledge: {}, groups: {}, walkthroughs: {} }, history);
    for (const [k, t] of Object.entries(v25)) if (k !== KNOWLEDGE_JSONL_KEY) write(k, t);
    for (const k of ["knowledge/facts.json", "knowledge/groups.json", "walkthroughs.json"]) write(k, out[k]!);
  }
  return { kb, project: e.state };
}

const facts = (kb: string) => loadProject(readCellDesignFiles(kb, CELL)).project;

describe("night B's knowledge step (Qixi Q0012)", () => {
  it("v24 views: the schematic step writes knowledge.jsonl with schematic.jsonl; old files to the backups; counts the same; a second run does nothing", () => {
    const { kb, project } = copy(24);
    const m = migrateKbV7(kb, { steps: [schematicStep, knowledgeStep], now: "2026-12-07T01:00:00Z" });
    expect(m.notes.join("\n")).not.toMatch(/left in its old format/);
    expect(existsSync(join(kb, VIEW, "knowledge/knowledge.jsonl"))).toBe(true);
    for (const f of ["knowledge/facts.json", "knowledge/groups.json", "knowledge/walkthroughs.json"]) {
      expect(existsSync(join(kb, VIEW, f))).toBe(false);
      expect(existsSync(join(kb, "_kb/local/backups/kb-v7", VIEW, f))).toBe(true);
    }
    const back = facts(kb);
    expect(Object.keys(back.knowledge)).toEqual(Object.keys(project.knowledge));
    expect(Object.keys(back.groups)).toEqual(Object.keys(project.groups));
    expect(Object.keys(back.walkthroughs)).toEqual(Object.keys(project.walkthroughs));
    expect(Object.keys(back.provenance).sort()).toEqual(Object.keys(project.provenance).sort());
    expect(readFileSync(join(kb, VIEW, SCHEMATIC_FILE), "utf8")).not.toMatch(/"id":"k-\d+","kind":"prov"/);
    expect(existsSync(join(kb, VOCABULARY_PATH))).toBe(true);
    expect(migrateKbV7(kb, { steps: [schematicStep, knowledgeStep] }).already).toBe(true);
  });

  it("v25 views with the old knowledge files (F1's step alone): converted by the knowledge step, provenance moved onto the lines", () => {
    const { kb, project } = copy(25);
    expect(readFileSync(join(kb, VIEW, SCHEMATIC_FILE), "utf8")).toMatch(/"kind":"prov"/);
    const m = migrateKbV7(kb, { steps: [knowledgeStep], now: "2026-12-07T01:00:00Z" });
    expect(m.notes.join("\n")).toMatch(/counts before: 2 facts, 1 groups, 1 walkthroughs, (\d+) provenance entries.*after: 2 facts, 1 groups, 1 walkthroughs, \1 provenance entries/);
    const back = facts(kb);
    expect(back.knowledge).toEqual(project.knowledge);
    expect(back.provenance).toEqual(project.provenance);
    expect(readFileSync(join(kb, VIEW, SCHEMATIC_FILE), "utf8")).not.toMatch(/"kind":"prov"/);
    const nodes = readKnowledgeFile(readFileSync(join(kb, VIEW, "knowledge/knowledge.jsonl"), "utf8")).nodes;
    expect(nodes.every((n) => n.prov)).toBe(true);
  });

  it("the fault library goes to derived/; a person's row becomes a fault-note; heights move up to the cell; interfaces become the cell's knowledge.jsonl", () => {
    const { kb } = copy(24);
    const lib = { faultsSchemaVersion: 1, rows: [{ id: "R1.open", by: "zhinu-faults" }, { id: "R1.cracked", by: "Ben", severity: 7 }] };
    mkdirSync(join(kb, VIEW, "knowledge/faults"), { recursive: true });
    writeFileSync(join(kb, VIEW, "knowledge/faults/library.json"), JSON.stringify(lib));
    const prov = { by: "claude-opus-5-5", date: "2026-11-24T00:00:00Z", origin: "ai", verification: { level: "unverified" } };
    writeFileSync(join(kb, VIEW, "knowledge/heights.json"), JSON.stringify({ h1: { id: "h1", kind: "fact", title: "U1 is 56 mm tall", about: [{ footprint: "card-a/U1", alias: "U1" }, { item: "card-a", context: true }], claims: { "height-mm": 56 }, provenance: prov } }));
    mkdirSync(join(kb, CELL, "knowledge"), { recursive: true });
    writeFileSync(join(kb, CELL, "knowledge/interfaces.json"), JSON.stringify({ i1: { id: "i1", kind: "interface", title: "P1 on a standoff", sides: [], about: [{ item: "card-a" }], provenance: prov } }));
    // An assembly's decision about its features and its cell stays in its view's knowledge (M5).
    mkdirSync(join(kb, CELL, "views/assembly/knowledge"), { recursive: true });
    writeFileSync(join(kb, CELL, "views/assembly/knowledge/intent.json"), JSON.stringify({ d1: { id: "d1", kind: "decision", text: "Stroke 25", about: [{ subject: "item:card-a" }, { subject: "feature:f1" }], provenance: prov } }));
    const m = migrateKbV7(kb, { steps: [schematicStep, knowledgeStep], now: "2026-12-07T01:00:00Z" });
    expect(readKnowledgeFile(readFileSync(join(kb, CELL, "views/assembly/knowledge/knowledge.jsonl"), "utf8")).nodes.map((n) => n.id)).toEqual(["d1"]);
    expect(existsSync(join(kb, VIEW, "derived/faults/library.json"))).toBe(true);
    expect(existsSync(join(kb, VIEW, "knowledge/faults"))).toBe(false);
    const view = readKnowledgeFile(readFileSync(join(kb, VIEW, "knowledge/knowledge.jsonl"), "utf8")).nodes;
    expect(view.find((n) => n.id === "fault-note:R1.cracked")).toMatchObject({ kind: "fault-note", row: "R1.cracked" });
    expect(facts(kb).knowledgeNodes?.["fault-note:R1.cracked"]).toBeDefined();
    const cell = readKnowledgeFile(readFileSync(join(kb, CELL, "knowledge/knowledge.jsonl"), "utf8")).nodes;
    expect(cell.map((n) => n.id).sort()).toEqual(["h1", "i1"]);
    expect(cell.find((n) => n.id === "h1")!.prov).toEqual({ by: "claude-opus-5-5", at: "2026-11-24T00:00:00Z", origin: "ai" }); // unverified left out (Q0011, F3's provToLine)
    expect(existsSync(join(kb, "_kb/local/backups/kb-v7", VIEW, "knowledge/heights.json"))).toBe(true);
    expect(m.notes.join("\n")).toMatch(/moved up to .*card-a\/knowledge/);
    expect(migrateKbV7(kb, { steps: [schematicStep, knowledgeStep] }).already).toBe(true);
  });

  it("a cell a v25 Zhinü without e19 saved (old knowledge files, project.json left over): the schematic step leaves the knowledge files for the knowledge step (review fix)", () => {
    const { kb, project } = copy(25);
    // What a v25 save leaves if it stops before removing the v24 files: project.json beside schematic.jsonl.
    writeFileSync(join(kb, VIEW, "project.json"), JSON.stringify({ format: "zhinu", schemaVersion: 24, name: "x", rootFile: "x", sheets: {}, warnings: [] }));
    const m = migrateKbV7(kb, { steps: [schematicStep, knowledgeStep], now: "2026-12-07T01:00:00Z" });
    expect(m.notes.join("\n")).toMatch(/already v25; 1 old file/);
    expect(facts(kb).knowledge).toEqual(project.knowledge);
    expect(existsSync(join(kb, VIEW, "knowledge/knowledge.jsonl"))).toBe(true);
  });

  it("the read-back check sees a net fact moved to another existing net (review fix)", () => {
    const { project } = copy(24);
    const net = computeNetlist(project).nets.filter((n) => n.nodes.length > 1);
    const a = { ...project, knowledge: { f: { uuid: "f", target: { type: "net" as const, name: net[0]!.name }, kind: "note" as const, text: "x", sources: [], basis: "b", because: [], reconfirmed: [] } } };
    const b = { ...a, knowledge: { f: { ...a.knowledge.f, target: { type: "net" as const, name: net[1]!.name, anchor: "x.1" } } } };
    expect(knowledgeSame(a, { ...a, knowledge: { f: { ...a.knowledge.f, target: { ...a.knowledge.f.target, anchor: "y.1" } } } })).toBe(true);
    expect(knowledgeSame(a, b)).toBe(false);
  });

  it("a run cut short finishes on the next run", () => {
    const { kb, project } = copy(25);
    expect(() => migrateKbV7(kb, { steps: [knowledgeStep], _crashAfter: 2 })).toThrow(/cut short/);
    const m = migrateKbV7(kb, { steps: [knowledgeStep] });
    expect(m.steps[0]).toMatchObject({ id: "knowledge", resumed: true });
    expect(facts(kb).knowledge).toEqual(project.knowledge);
  });

  it("does nothing on a knowledge base already in the new format (made at v7)", () => {
    const { kb } = copy(24);
    migrateKbV7(kb, { steps: [schematicStep, knowledgeStep] });
    const cfg = JSON.parse(readFileSync(join(kb, "_kb/kb.json"), "utf8"));
    writeFileSync(join(kb, "_kb/kb.json"), JSON.stringify({ ...cfg, kbV7Steps: ["gitattributes", "schematic"] }));
    const text = readFileSync(join(kb, VIEW, "knowledge/knowledge.jsonl"), "utf8");
    const m = migrateKbV7(kb, { steps: [schematicStep, knowledgeStep] });
    expect(m.moved).toEqual([]);
    expect(m.rewritten).toEqual([]);
    expect(readFileSync(join(kb, VIEW, "knowledge/knowledge.jsonl"), "utf8")).toBe(text);
  });
});
