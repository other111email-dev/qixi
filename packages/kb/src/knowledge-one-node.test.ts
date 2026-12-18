/**
 * One statement, one node (Qixi Q0013, batch 28 e1), in the engine: a new knowledge.jsonl gets its header line, no
 * stored copies on the line (`prov.model` only when it differs from `by`; a title built from the aliases when the line
 * has none), `amends` is in the vocabulary, and `kb check`'s "merge?" note for one sentence split into several nodes.
 */
import { describe, expect, it } from "vitest";
import { buildIndex, DEFAULT_VOCABULARY, type FileEntry, mergeHints, nodeToKnowledgeLine, planWrite } from "./index.ts";

const ix = async (files: Record<string, string>) => {
  const entries: FileEntry[] = Object.entries(files).map(([path, t]) => ({ path, size: t.length, stamp: `${t.length}:${t}` }));
  return buildIndex(entries, async (p) => files[p]!, { kb: { format: "zhinu-kb", kbSchemaVersion: 7 } });
};
const FILE = "projects/p/c/views/3d/knowledge/knowledge.jsonl";
const said = "top cube red, then green, then blue, bottom white";
const line = (id: string, about: string, at: string, words = said, by = "claude-opus-5-5") =>
  JSON.stringify({ id, kind: "intent", about: [{ subject: `feature:${about}`, alias: about }], text: `${about} colour`, words, origin: "human", prov: { by, at } });

describe("one statement, one node (Q0013)", () => {
  it("starts a new knowledge.jsonl with its header line", async () => {
    const index = await ix({});
    const p = planWrite(index, { path: FILE, node: {} }, { id: "intent-c-1", kind: "intent", text: "x", about: [{ subject: "feature:a" }] }, undefined);
    expect(p.ok && p.text.split("\n")[0]).toBe('{"kind":"knowledge","schemaVersion":1}');
    // An existing file without one is left as it is (existing nodes stay as they are).
    const q = planWrite(index, { path: FILE, node: {} }, { id: "intent-c-2", kind: "intent", text: "y" }, `${line("intent-c-1", "a", "2026-12-08T04:03:48Z")}\n`);
    expect(q.ok && q.text.split("\n")[0]).toContain('"id":"intent-c-1"');
  });

  it("keeps prov.model only when it differs from prov.by", () => {
    const same = nodeToKnowledgeLine({ id: "n", provenance: { by: "claude-opus-5-5", model: "claude-opus-5-5", date: "2026-12-08T04:03:48Z" } });
    expect(same.prov).toEqual({ by: "claude-opus-5-5", at: "2026-12-08T04:03:48Z" });
    const other = nodeToKnowledgeLine({ id: "n", provenance: { by: "chat-1", model: "qwen3-coder" } });
    expect(other.prov).toMatchObject({ by: "chat-1", model: "qwen3-coder" });
  });

  it("builds a missing title from the aliases and the text", async () => {
    const node = { id: "intent-c-1", kind: "intent", about: [{ subject: "feature:a", alias: "Cube 10 mm" }, { subject: "feature:b", alias: "Cube 20 mm" }], text: "red, then green", parts: [{ subject: "feature:a", value: "red" }, { subject: "feature:b", value: "green" }] };
    const index = await ix({ [FILE]: `{"kind":"knowledge","schemaVersion":1}\n${JSON.stringify(node)}\n` });
    expect(index.nodes["intent-c-1"]!.title).toBe("Cube 10 mm, Cube 20 mm: red, then green");
    expect(index.nodes["intent-c-1"]!.about.map((a) => a.subject)).toEqual(["feature:a", "feature:b"]);
  });

  it("has amends in the vocabulary", () => {
    expect(DEFAULT_VOCABULARY.find((w) => w.id === "relation:amends")?.definition).toMatch(/changes for some of its subjects/);
  });

  it("notes merge? for the same words by the same author within a minute, in one file", async () => {
    const index = await ix({
      [FILE]: [
        '{"kind":"knowledge","schemaVersion":1}',
        line("intent-c-1", "a", "2026-12-08T04:03:48.121Z"),
        line("intent-c-2", "b", "2026-12-08T04:03:54.216Z"),
        line("intent-c-3", "c", "2026-12-08T04:04:29.641Z"),
        line("intent-c-4", "d", "2026-12-08T04:05:10.000Z"),
        line("intent-c-5", "e", "2026-12-08T05:00:00.000Z"), // an hour later: another time
        line("intent-c-6", "f", "2026-12-08T04:03:50.000Z", said, "Ben"), // another author
        line("intent-c-7", "g", "2026-12-08T04:03:51.000Z", "something else"),
      ].join("\n") + "\n",
    });
    const hints = index.findings.filter((f) => f.code === "merge-hint");
    expect(hints).toHaveLength(1);
    expect(hints[0]).toMatchObject({ severity: "info", path: FILE, node: "intent-c-1", others: ["intent-c-2", "intent-c-3", "intent-c-4"] });
    expect(hints[0]!.message).toMatch(/^merge\? 4 nodes say the same words by claude-opus-5-5 within a minute/);
    // Pure: nodes from different files never merge.
    const n = Object.values(index.nodes).filter((x) => x.said);
    expect(mergeHints(n.map((x, i) => ({ ...x, path: `f${i}` })))).toEqual([]);
  });
});
