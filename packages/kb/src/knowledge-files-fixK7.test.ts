/**
 * Batch 38 fixK7 (review of b7, Qixi Q0042): the history diff's times and names, expected → probe never keeping a
 * number nobody can be named for, and the agent rules on the engine's own write path.
 */
import { describe, expect, it } from "vitest";
import { historyMonthFile } from "./jsonl.ts";
import type { KnowledgeNode } from "./knowledge.ts";
import { agentKnowledgeRefusal, diffKnowledge, expectedToProbe, historyTime } from "./knowledge-files.ts";

const node = (id: string, kind: string, extra: Record<string, unknown> = {}) => ({ id, kind, text: `${kind} ${id}`, ...extra }) as KnowledgeNode;

describe("history times (fixK7)", () => {
  it("takes only a time a month file can be named by", () => {
    expect(historyTime("2026-12-16T01:00:00.000Z")).toBe("2026-12-16T01:00:00.000Z");
    for (const bad of ["not a time", "", "+275760-09-13T00:00:00.000Z", "../../etc", 42, undefined, null]) expect(historyTime(bad)).toBeUndefined();
  });

  it("a record whose prov.at isn't a time is logged now, never thrown after the files were written", () => {
    const changes = diffKnowledge([], [node("a", "note", { prov: { by: "Ben", at: "../../x" } }), node("b", "note", { prov: { by: "Ben", at: "+275760-09-13T00:00:00.000Z" } })], { at: "2026-12-16T01:00:00.000Z" });
    expect(changes.map((c) => c.at)).toEqual(["2026-12-16T01:00:00.000Z", "2026-12-16T01:00:00.000Z"]);
    for (const c of changes) expect(historyMonthFile(c.at)).toMatch(/^\d{4}-\d{2}\.jsonl$/);
  });

  it("an edit is dated and named by the record's last change, not its creation", () => {
    const old = node("r", "role", { prov: { by: "claude-opus-5-5", at: "2026-11-01T00:00:00.000Z", agent: { id: "a" } } });
    const edited = { ...old, text: "R3 is the load", prov: { by: "claude-opus-5-5", at: "2026-11-01T00:00:00.000Z", agent: { id: "a" }, mod: { by: "Ben", at: "2026-12-16T02:00:00.000Z" } } } as KnowledgeNode;
    const [c] = diffKnowledge([old], [edited], { at: "2026-12-16T03:00:00.000Z" });
    expect(c).toMatchObject({ change: "edited", by: "Ben", at: "2026-12-16T02:00:00.000Z" });
    expect(c!.model).toBeUndefined();
    // No `mod`: the writer, now (not the creation month).
    const [d] = diffKnowledge([old], [{ ...old, text: "x" } as KnowledgeNode], { by: "Ben", at: "2026-12-16T03:00:00.000Z" });
    expect(d).toMatchObject({ change: "edited", by: "Ben", at: "2026-12-16T03:00:00.000Z" });
  });

  it("a change inside a nested field with a verdict is an edit, not only a verdict", () => {
    const old = node("p", "probe", { probe: { quantity: "V", unit: "V", source: { run: "aaaaaaaa" } }, prov: { by: "Ben", at: "2026-12-01T00:00:00.000Z" } });
    const now = node("p", "probe", { probe: { quantity: "V", unit: "V", source: { run: "bbbbbbbb" } }, prov: { by: "Ben", at: "2026-12-01T00:00:00.000Z", ver: { level: "verified", history: [{ by: "Ben", at: "2026-12-16T00:00:00.000Z", level: "verified" }] } } });
    expect(diffKnowledge([old], [now])[0]!.change).toBe("edited");
  });
});

describe("expected → probe keeps no number nobody can be named for (fixK7)", () => {
  it("a record with no provenance isn't taken as a person's: its number is dropped and logged", () => {
    const r = expectedToProbe(node("x", "expected", { expected: { quantity: "V", unit: "V", nominal: 5 } }));
    expect(r.source).toBeUndefined();
    expect(r.dropped).toEqual({ nominal: 5 });
    expect(JSON.stringify(r.node)).not.toContain("5");
  });

  it("a person's number with a run named is logged as dropped (the run gives the value)", () => {
    const r = expectedToProbe(node("x", "expected", { expected: { quantity: "f", unit: "Hz", nominal: 2.3, method: "simulated" }, sources: ["simulation run ce282257 (.meas f3db = 2.3)"], prov: { by: "Ben", at: "2026-12-01T00:00:00.000Z" } }));
    expect(r.source).toEqual({ run: "ce282257", measure: "f3db" });
    expect(r.dropped).toEqual({ nominal: 2.3, method: "simulated" });
  });

  it("a person's number with no run stays the person's", () => {
    const r = expectedToProbe(node("x", "expected", { expected: { quantity: "V", unit: "V", nominal: 5, method: "measured" }, prov: { by: "Ben", at: "2026-12-01T00:00:00.000Z" } }));
    expect(r.source).toEqual({ person: { nominal: 5, method: "measured", by: "Ben" } });
    expect(r.dropped).toBeUndefined();
  });
});

describe("an agent's knowledge on the engine's write path (fixK7)", () => {
  it("refuses an expected number, a person's source, a probe's own number and experience without evidence", () => {
    expect(agentKnowledgeRefusal({ kind: "expected", expected: { nominal: 5 } })).toMatch(/expected number/);
    expect(agentKnowledgeRefusal({ kind: "probe", probe: { quantity: "V", unit: "V", source: { person: { nominal: 5 } } } })).toMatch(/only a person/);
    expect(agentKnowledgeRefusal({ kind: "probe", probe: { quantity: "V", unit: "V", source: { run: "ce282257" } }, expected: { nominal: 5 } })).toMatch(/no number of its own/);
    expect(agentKnowledgeRefusal({ kind: "experience", text: "finicky" })).toMatch(/evidence/);
    // What an agent may write.
    expect(agentKnowledgeRefusal({ kind: "probe", probe: { quantity: "V", unit: "V", source: { run: "ce282257", measure: "f3db" } } })).toBeUndefined();
    expect(agentKnowledgeRefusal({ kind: "probe", probe: { quantity: "R", unit: "ohm", source: { datasheet: { nominal: 15000, page: "3" } } } })).toBeUndefined();
    expect(agentKnowledgeRefusal({ kind: "expected", expected: { quantity: "V", unit: "V" } })).toBeUndefined();
    expect(agentKnowledgeRefusal({ kind: "experience", text: "finicky", fields: { evidence: "Ben: \"it drifts when warm\"" } })).toBeUndefined();
    expect(agentKnowledgeRefusal({ kind: "note", text: "x" })).toBeUndefined();
  });
});
