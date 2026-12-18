/** Batch 31 f9 (Q0017): .jsonl files as readable Markdown, made on the fly. */
import { describe, expect, it } from "vitest";
import { jsonlPreviewKind, jsonlToMarkdown, parseJsonl } from "./jsonl-preview.ts";

const prov = { by: "claude-opus-5-5", for: "Ben", at: "2026-11-19T01:55:12.534Z", why: "enriching the netlist" };
const knowledge = [
  { kind: "knowledge", schemaVersion: 1 },
  { id: "a", kind: "role", about: [{ subject: "part:u-c2", alias: "C2" }], text: "Decouples Y1's +5V supply.", block: "Clock source", prov },
  { id: "b", kind: "expected", about: [{ subject: "part:u-c2", alias: "C2" }, { subject: "pin:u-y1.4", alias: "Y1.4" }], text: "100 nF | X7R", expected: "100n", prov: { ...prov, verification: { level: "verified" } } },
  { id: "c", kind: "group", title: "Y1 clock source", about: [{ subject: "part:u-y1", alias: "Y1" }, { subject: "part:u-c2", alias: "C2" }], text: "1 MHz oscillator.", prov },
].map((x) => JSON.stringify(x)).join("\n");

describe("jsonlToMarkdown", () => {
  it("knowledge: grouped by subject, each node's kind, text, fields and one who / when / verified line", () => {
    const md = jsonlToMarkdown("projects/t/t/views/schematic/knowledge/knowledge.jsonl", knowledge, { subjectLink: (s) => `#show=${s}` });
    expect(md).toContain("# knowledge.jsonl");
    expect(md).toContain("3 nodes about 1 subject and 1 group.");
    expect(md).toContain("## [C2](#show=part:u-c2)");
    expect(md).toContain("- **role**: Decouples Y1's +5V supply.");
    expect(md).toContain("  - block: Clock source");
    expect(md).toContain("- **expected**: 100 nF \\| X7R");
    expect(md).toContain("  - also about: Y1.4");
    expect(md).toContain("*claude-opus-5-5 for Ben · 2026-11-19 01:55 · unverified · why: enriching the netlist*");
    expect(md).toContain("· verified ·");
    expect(md).toContain("### Y1 clock source");
    expect(md).toContain("Members: [Y1](#show=part:u-y1), [C2](#show=part:u-c2)");
    expect(md).not.toContain("u-c2\","); // no raw lines
  });

  it("history: a timeline, newest first, repeated changes counted", () => {
    const text = [
      { id: "1", at: "2026-12-08T10:00:00Z", by: { id: "Ben", kind: "human" }, changes: [{ text: "placed Device:R", why: "placed Device:R" }] },
      { id: "2", at: "2026-12-09T04:29:00Z", by: { kind: "agent", id: "chat-1", model: "claude-opus-5-5", onBehalfOf: "Ben" }, why: "fix the divider", changes: [{ text: "drew ink", why: "ink" }, { text: "drew ink", why: "ink" }] },
    ].map((x) => JSON.stringify(x)).join("\n");
    const path = "projects/t/t/views/schematic/history/2026-12.jsonl";
    expect(jsonlPreviewKind(path)).toBe("history");
    const md = jsonlToMarkdown(path, text);
    expect(md.indexOf("## 2026-12-09")).toBeLessThan(md.indexOf("## 2026-12-08"));
    expect(md).toContain("- **04:29** claude-opus-5-5 for Ben, why: fix the divider");
    expect(md).toContain("  - drew ink (why: ink) ×2");
    expect(md).toContain("  - placed Device:R");
    expect(md).not.toContain("(why: placed Device:R)");
  });

  it("anything else: a table, one row per line; bad lines counted", () => {
    const text = `{"kind":"vocabulary","schemaVersion":1}\n{"id":"kind:role","word":"role","definition":"What a part does"}\nnot json\n`;
    const { header, rows, bad } = parseJsonl(text);
    expect(header).toEqual({ kind: "vocabulary", schemaVersion: 1 });
    expect(rows).toHaveLength(1);
    expect(bad).toEqual([{ line: 3, text: "not json" }]);
    const md = jsonlToMarkdown("_kb/vocabulary.jsonl", text);
    expect(md).toContain("| id | word | definition |");
    expect(md).toContain("| kind:role | role | What a part does |");
    expect(md).toContain("1 line not JSON: 3.");
  });

  it("stops parsing at the cap and counts the rest (review)", () => {
    const text = Array.from({ length: 50 }, (_, i) => JSON.stringify({ id: `r${i}`, v: i })).join("\n");
    const p = parseJsonl(text, 10);
    expect(p.rows).toHaveLength(10);
    expect(p.more).toBe(40);
    expect(jsonlToMarkdown("x/table.jsonl", text, { max: 10 })).toContain("… and 40 more lines, not shown");
  });
});
