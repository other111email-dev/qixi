/**
 * The knowledge folder by kind (Qixi Q0042, batch 38 b7): the kind → file table, reading a folder's files as one list
 * and splitting it again, the history diff, `expected` → `probe` with no copied numbers, the write path, `kb check`'s
 * findings (a leftover knowledge.jsonl, a record in the wrong file, one file past ~1,000 records).
 */
import { describe, expect, it } from "vitest";
import { KNOWLEDGE_KIND_FILE_NAMES, KNOWLEDGE_JSONL_SPEC, jsonlSpecFor, KB_GITATTRIBUTES_LINES } from "./jsonl.ts";
import { readKnowledgeFile, writeKnowledgeFile, type KnowledgeNode } from "./knowledge.ts";
import {
  combinedKnowledgeText, diffKnowledge, expectedToProbe, KNOWLEDGE_FILE_WARN_RECORDS, KNOWLEDGE_FILES, KNOWLEDGE_KIND_FILE, knowledgeFileOf, knowledgeLayoutFindings, knowledgeWritePath, readKnowledgeTexts,
  recordVersions, splitKnowledge, splitKnowledgeText, isKnowledgePath, KNOWLEDGE_PATH_RE,
} from "./knowledge-files.ts";

const node = (id: string, kind: string, extra: Record<string, unknown> = {}) => ({ id, kind, text: `${kind} ${id}`, ...extra }) as KnowledgeNode;

describe("the knowledge folder by kind (Q0042)", () => {
  it("names a file for every kind found in the knowledge base on 2026-12-15, others to notes.jsonl", () => {
    // The kinds b7's section lists (Ben's ~/Desktop/Qixi), and the code's writers'.
    const found = ["role", "group", "chain", "behaviour", "equation", "expected", "failure-mode", "failure", "answer-template", "walkthrough", "note", "fact", "export-notes", "intent", "interface", "measurement", "decision"];
    for (const k of found) expect(KNOWLEDGE_FILES).toContain(knowledgeFileOf(k));
    expect(knowledgeFileOf("role")).toBe("roles.jsonl");
    expect(knowledgeFileOf("intent")).toBe("roles.jsonl");
    expect(knowledgeFileOf("interface")).toBe("roles.jsonl");
    expect(knowledgeFileOf("decision")).toBe("behaviour.jsonl");
    expect(knowledgeFileOf("overview")).toBe("behaviour.jsonl");
    expect(knowledgeFileOf("failure")).toBe("fmea.jsonl");
    expect(knowledgeFileOf("expected")).toBe("probes.jsonl");
    expect(knowledgeFileOf("probe")).toBe("probes.jsonl");
    expect(knowledgeFileOf("talk")).toBe("talk.jsonl");
    expect(knowledgeFileOf("experience")).toBe("notes.jsonl");
    expect(knowledgeFileOf("something-new")).toBe("notes.jsonl");
    expect(knowledgeFileOf("constructor")).toBe("notes.jsonl"); // not an Object.prototype key
    for (const f of Object.values(KNOWLEDGE_KIND_FILE)) expect(KNOWLEDGE_FILES).toContain(f);
  });

  it("registers every file with the knowledge codec and the qixi merge driver", () => {
    expect([...KNOWLEDGE_FILES]).toEqual([...KNOWLEDGE_KIND_FILE_NAMES]);
    for (const f of KNOWLEDGE_FILES) {
      expect(jsonlSpecFor(`projects/p/c/knowledge/${f}`)).toBe(KNOWLEDGE_JSONL_SPEC);
      expect(KB_GITATTRIBUTES_LINES).toContain(`**/knowledge/${f} merge=qixi`);
      expect(isKnowledgePath(`projects/p/c/knowledge/${f}`)).toBe(true);
      expect(KNOWLEDGE_PATH_RE.test(`projects/p/c/knowledge/${f}`)).toBe(true);
    }
    expect(isKnowledgePath("projects/p/c/notes.jsonl")).toBe(false);
  });

  it("splits records by kind, ids kept, and reads them back as one list (nothing moves between files)", () => {
    const nodes = [node("r1", "role"), node("g1", "group", { title: "G" }), node("c1", "chain"), node("e1", "equation"), node("p1", "probe"), node("f1", "failure-mode"), node("a1", "answer-template"), node("t1", "talk"), node("n1", "note"), node("x1", "mystery")];
    const parts = splitKnowledge(nodes);
    expect(Object.keys(parts).sort()).toEqual([...KNOWLEDGE_FILES].sort());
    expect(readKnowledgeFile(parts["notes.jsonl"]!).nodes.map((n) => n.id).sort()).toEqual(["n1", "x1"]);
    const back = readKnowledgeTexts(parts);
    expect(back.nodes.map((n) => n.id).sort()).toEqual(nodes.map((n) => n.id).sort());
    expect(back.fileOf.get("e1")).toBe("behaviour.jsonl");
    // One combined text and back: the same files.
    const combined = combinedKnowledgeText(parts)!;
    const again = splitKnowledgeText(combined);
    for (const f of KNOWLEDGE_FILES) expect(again[f]).toBe(parts[f]);
  });

  it("reads the old knowledge.jsonl beside the new files; a by-kind copy of an id wins", () => {
    const old = writeKnowledgeFile([node("r1", "role", { text: "old" }), node("n9", "note")]);
    const roles = writeKnowledgeFile([node("r1", "role", { text: "new" })]);
    const k = readKnowledgeTexts({ "knowledge.jsonl": old, "roles.jsonl": roles });
    expect(k.nodes.find((n) => n.id === "r1")!.text).toBe("new");
    expect(k.nodes.map((n) => n.id).sort()).toEqual(["n9", "r1"]);
  });

  it("keeps a merge's conflict record with the record it is about", () => {
    const parts = splitKnowledge([node("r1", "role"), { id: "conflict:r1", kind: "conflict", about: "r1" } as unknown as KnowledgeNode]);
    expect(readKnowledgeFile(parts["roles.jsonl"]!, { conflicts: true }).nodes.map((n) => n.id)).toEqual(["conflict:r1", "r1"]);
  });

  it("sends a write addressed to any knowledge file to its kind's file", () => {
    expect(knowledgeWritePath("projects/p/c/knowledge/knowledge.jsonl", "interface")).toBe("projects/p/c/knowledge/roles.jsonl");
    expect(knowledgeWritePath("projects/p/c/knowledge/roles.jsonl", "decision")).toBe("projects/p/c/knowledge/behaviour.jsonl");
    expect(knowledgeWritePath("projects/p/c/views/3d/3d.jsonl", "body")).toBe("projects/p/c/views/3d/3d.jsonl");
    expect(knowledgeWritePath("projects/p/c/knowledge/decisions/0001-x.md", "decision")).toBe("projects/p/c/knowledge/decisions/0001-x.md");
  });

  it("logs written, edited, deleted, verified and disputed per record, with the record as it became", () => {
    const a = node("r1", "role", { prov: { by: "Ben", at: "2026-12-15T10:00:00Z" } });
    const b = node("r2", "role", { prov: { by: "claude-opus-5-5", at: "2026-12-15T10:00:00Z", why: "first" } });
    const c = node("r3", "note");
    const before = [a, b, c];
    const verified = { ...b, prov: { ...(b.prov as object), ver: { level: "disputed", history: [{ by: "claude-sonnet-5-5", at: "2026-12-15T11:00:00Z", level: "disputed", note: "can't tell" }] } } } as KnowledgeNode;
    const after = [{ ...a, text: "changed", prov: { by: "Ben", at: "2026-12-15T12:00:00Z", why: "fixed" } } as KnowledgeNode, verified, node("r4", "talk", { prov: { by: "Ben", at: "2026-12-15T13:00:00Z" } })];
    const ch = diffKnowledge(before, after, { by: "Ben", at: "2026-12-15T14:00:00Z" });
    const by = Object.fromEntries(ch.map((x) => [x.record, x]));
    expect(by.r1!.change).toBe("edited");
    expect(by.r1!.why).toBe("fixed");
    expect(by.r1!.after!.text).toBe("changed");
    expect(by.r2!.change).toBe("disputed");
    expect(by.r2!.by).toBe("claude-sonnet-5-5");
    expect(by.r3!.change).toBe("deleted");
    expect(by.r3!.after).toBeUndefined();
    expect(by.r3!.by).toBe("Ben");
    expect(by.r4!.change).toBe("written");
    expect(by.r4!.file).toBe("talk.jsonl");
    expect(recordVersions(ch, "r1")).toHaveLength(1);
    expect(diffKnowledge(after, after)).toEqual([]);
  });

  it("turns an expected reading into a probe: source run and .meas kept, the copied number dropped", () => {
    const e = node("x", "expected", {
      expected: { quantity: "-3 dB frequency", unit: "Hz", nominal: 2.34175, condition: "C2 into R3 only", method: "simulated" },
      sources: ["simulation run ce282257-772c-4513-b681-777bd3ff1127 (views/simulation/runs/2026-12-15_22-53-15-6, sims/ac-output-coupling.cir; .meas f3db = 2.34175)"],
      prov: { by: "claude-opus-5-5", agent: { id: "z" } },
    });
    const r = expectedToProbe(e);
    expect(r.node.kind).toBe("probe");
    expect((r.node as Record<string, unknown>).expected).toBeUndefined();
    expect((r.node as Record<string, unknown>).probe).toEqual({ quantity: "-3 dB frequency", unit: "Hz", condition: "C2 into R3 only", source: { run: "ce282257-772c-4513-b681-777bd3ff1127", measure: "f3db" } });
    expect(r.dropped).toEqual({ nominal: 2.34175, method: "simulated" });
    expect(r.node.id).toBe("x");
  });

  it("keeps a person's number and a datasheet's as the source; an agent's estimate with no source is dropped (Missing)", () => {
    const person = expectedToProbe(node("p", "expected", { expected: { quantity: "current", unit: "A", max: 2, method: "calculated" }, prov: { by: "Ben" } }));
    expect((person.node as Record<string, unknown>).probe).toMatchObject({ source: { person: { max: 2, method: "calculated", by: "Ben" } } });
    expect(person.dropped).toBeUndefined();
    const ds = expectedToProbe(node("d", "expected", { text: "GL5528 at 10 lux (p3)", expected: { quantity: "R", unit: "ohm", nominal: 15000, min: 10000, max: 20000, method: "datasheet" }, prov: { by: "x", agent: { id: "a" } } }));
    expect((ds.node as Record<string, unknown>).probe).toMatchObject({ source: { datasheet: { nominal: 15000, min: 10000, max: 20000, page: "3" } } });
    expect(ds.dropped).toBeUndefined();
    const est = expectedToProbe(node("e", "expected", { expected: { quantity: "DC voltage", unit: "V", nominal: 125, method: "estimated" }, sources: ["≈0.8 mA × R1"], prov: { by: "claude-opus-5-5", agent: { id: "a" } } }));
    expect((est.node as Record<string, unknown>).probe).toEqual({ quantity: "DC voltage", unit: "V" });
    expect(est.dropped).toEqual({ nominal: 125, method: "estimated" });
    expect(expectedToProbe(node("r", "role")).node.kind).toBe("role");
  });

  it("finds a leftover knowledge.jsonl, a record in the wrong file and a file past ~1,000 records", () => {
    const big = writeKnowledgeFile(Array.from({ length: KNOWLEDGE_FILE_WARN_RECORDS + 1 }, (_, i) => node(`f${i}`, "failure-mode")));
    const f = knowledgeLayoutFindings("projects/p/c/knowledge", {
      "knowledge.jsonl": writeKnowledgeFile([node("a", "note")]),
      "roles.jsonl": writeKnowledgeFile([node("r1", "role"), node("n1", "note")]),
      "fmea.jsonl": big,
    });
    expect(f.map((x) => x.code).sort()).toEqual(["knowledge-file-large", "knowledge-jsonl-left", "knowledge-wrong-file"]);
    expect(f.find((x) => x.code === "knowledge-wrong-file")!.message).toContain("n1 (note → notes.jsonl)");
    expect(f.find((x) => x.code === "knowledge-file-large")!.path).toBe("projects/p/c/knowledge/fmea.jsonl");
    expect(knowledgeLayoutFindings("k", { "roles.jsonl": writeKnowledgeFile([node("r1", "role")]) })).toEqual([]);
  });
});
