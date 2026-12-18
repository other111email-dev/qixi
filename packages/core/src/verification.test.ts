/** Qixi Q0040: verification by people and models, several per item, a person has the final say. Through the command API. */
import { describe, expect, it } from "vitest";
import { CommandError, Engine, type Host } from "./engine.ts";
import type { Project } from "./model.ts";
import { type Actor, personLevel, settleVerification, verdictsOf } from "./provenance.ts";
import { reviewQueue } from "./review.ts";
import { releaseCheck } from "./release.ts";
import { parseVerdict, verifyCandidates, verifyPrompt } from "./verify-model.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const ann: Actor = { kind: "human", id: "Ann" };
const author: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
const authorAgain: Actor = { kind: "agent", id: "chat-9", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
const sonnet: Actor = { kind: "agent", id: "verify-1", model: "claude-sonnet-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
const qwen: Actor = { kind: "agent", id: "chat-2", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };

function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-12-14T22:00:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}

function project(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "root.kicad_sch": {
        file: "root.kicad_sch", uuid: "root", libSymbols: {}, wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
        symbols: [{
          uuid: "r1", libId: "Device:R", at: { x: 10, y: 10 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1,
          fields: { Reference: "R1", Value: "1M" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false,
          annotations: [{ path: "/root", reference: "R1", unit: 1 }],
        }],
      },
    },
  };
}

/** A fact by the author agent on R1. */
function withFact(): { e: Engine; id: string } {
  const e = new Engine(project(), host());
  const id = e.dispatch(author, { type: "knowledge.add", args: { target: { type: "symbol", id: "r1" }, kind: "role", text: "Grid leak for V1A", because: [], sources: [] } }).created[0]!;
  return { e, id };
}

const v = (e: Engine, id: string) => e.state.provenance[id]!.verification;

describe("verification by people and models (Q0040)", () => {
  it("keeps several verifications on one item: two models, then a person", () => {
    const { e, id } = withFact();
    e.dispatch(sonnet, { type: "provenance.verify", args: { target: id, note: "1M grid leak is typical for a 12AX7 stage" } });
    expect(v(e, id).level).toBe("verified");
    expect(settleVerification(v(e, id)).label).toBe("verified by claude-sonnet-5-5 (model), no person yet");
    e.dispatch(qwen, { type: "provenance.verify", args: { target: id, how: "reviewed", note: "agrees" } });
    expect(settleVerification(v(e, id)).label).toBe("2 models agree, no person yet");
    e.dispatch(ben, { type: "provenance.verify", args: { target: id } });
    expect(v(e, id).history).toEqual([
      { level: "verified", by: "claude-sonnet-5-5", kind: "model", provider: "anthropic (cloud)", session: "verify-1", how: "re-derived", at: expect.any(String), note: "1M grid leak is typical for a 12AX7 stage" },
      { level: "verified", by: "qwen3-coder-30b", kind: "model", provider: "ollama (local)", session: "chat-2", how: "reviewed", at: expect.any(String), note: "agrees" },
      { level: "verified", by: "Ben", at: expect.any(String) },
    ]);
    const s = settleVerification(v(e, id));
    expect(s).toMatchObject({ level: "verified", settledBy: "person", person: "Ben", label: "verified by Ben; 2 models agree" });
  });

  it("a person's verified stands over a model's dispute", () => {
    const { e, id } = withFact();
    e.dispatch(ben, { type: "provenance.verify", args: { target: id } });
    e.dispatch(sonnet, { type: "provenance.dispute", args: { target: id, note: "looks like a plate load" } });
    expect(v(e, id).level).toBe("verified");
    expect(settleVerification(v(e, id)).label).toBe("verified by Ben; 1 model dispute");
  });

  it("a person's dispute stands over models' verified; the latest person wins between people", () => {
    const { e, id } = withFact();
    e.dispatch(sonnet, { type: "provenance.verify", args: { target: id, note: "fine" } });
    e.dispatch(qwen, { type: "provenance.verify", args: { target: id, note: "fine" } });
    e.dispatch(ben, { type: "provenance.dispute", args: { target: id, note: "it's a bleeder" } });
    expect(v(e, id).level).toBe("disputed");
    e.dispatch(ann, { type: "provenance.verify", args: { target: id } });
    expect(settleVerification(v(e, id))).toMatchObject({ level: "verified", person: "Ann" });
    e.dispatch(ben, { type: "provenance.dispute", args: { target: id } });
    expect(v(e, id).level).toBe("disputed");
  });

  it("with no person, a model's dispute waits for a person", () => {
    const { e, id } = withFact();
    e.dispatch(sonnet, { type: "provenance.verify", args: { target: id, note: "fine" } });
    e.dispatch(qwen, { type: "provenance.dispute", args: { target: id, note: "R1 has no tube on it" } });
    expect(v(e, id).level).toBe("disputed");
    expect(settleVerification(v(e, id)).label).toBe("disputed by a model (qwen3-coder-30b), no person yet");
    // A model disputing needs a reason.
    const { e: e2, id: id2 } = withFact();
    expect(() => e2.dispatch(sonnet, { type: "provenance.dispute", args: { target: id2 } })).toThrow(/why/);
  });

  it("refuses an agent verifying its own work: same model, any session", () => {
    const { e, id } = withFact();
    expect(() => e.dispatch(author, { type: "provenance.verify", args: { target: id } })).toThrow(/own work/);
    expect(() => e.dispatch(authorAgain, { type: "provenance.verify", args: { target: id } })).toThrow(/own work/);
    expect(v(e, id).history).toEqual([]);
    // Nor what it last changed.
    const label = e.dispatch(author, { type: "label.add", args: { sheet: "root.kicad_sch", kind: "local", text: "SIG", at: { x: 1, y: 1 } } }).created[0]!;
    e.dispatch(qwen, { type: "label.transform", args: { uuid: label, op: "rotateCCW" } });
    expect(() => e.dispatch(qwen, { type: "provenance.verify", args: { target: label, note: "x" } })).toThrow(/own work/);
    e.dispatch(sonnet, { type: "provenance.verify", args: { target: label, note: "x" } });
  });

  it("keeps acknowledged a person's (a bulk approval)", () => {
    const { e, id } = withFact();
    expect(() => e.dispatch(sonnet, { type: "provenance.acknowledge", args: { target: id } })).toThrow(CommandError);
    e.dispatch(ben, { type: "provenance.acknowledge", args: { target: id } });
    expect(v(e, id).level).toBe("acknowledged");
  });

  it("a model's verdict doesn't make earlier verdicts stale; a content change does", () => {
    const e = new Engine(project(), host());
    const id = e.dispatch(author, { type: "label.add", args: { sheet: "root.kicad_sch", kind: "local", text: "SIG", at: { x: 1, y: 1 } } }).created[0]!;
    e.dispatch(ben, { type: "provenance.verify", args: { target: id } });
    e.dispatch(sonnet, { type: "provenance.verify", args: { target: id, note: "agree" } });
    expect(v(e, id).stale).toBe(false);
    e.dispatch(ben, { type: "label.transform", args: { uuid: id, op: "rotateCCW" } });
    expect(v(e, id).stale).toBe(true);
    // A model's verdict after the change doesn't make Ben's old verdict current again (fixE); Ben's own does.
    e.dispatch(qwen, { type: "provenance.verify", args: { target: id, note: "still right" } });
    expect(v(e, id).stale).toBe(true);
    e.dispatch(ben, { type: "provenance.verify", args: { target: id } });
    expect(v(e, id).stale).toBe(false);
  });

  it("reads old provenance as one verification (migration in code, no file rewritten)", () => {
    // D0016's shape before Q0040: events with no kind are a person's.
    const old = { level: "verified", stale: false, history: [{ level: "verified", by: "Ben", at: "2026-11-07T10:00:00Z", note: "checked" }] };
    expect(verdictsOf(old)).toEqual([{ level: "verified", by: "Ben", kind: "person", at: "2026-11-07T10:00:00Z", note: "checked" }]);
    expect(settleVerification(old)).toMatchObject({ level: "verified", settledBy: "person", label: "verified by Ben" });
    // The knowledge engine's nodes: { level, by?, at? } and no history; a bare level.
    expect(verdictsOf({ level: "verified", by: "Ben", at: "2026-12-01" })).toEqual([{ level: "verified", by: "Ben", kind: "person", at: "2026-12-01" }]);
    expect(settleVerification({ level: "disputed" })).toMatchObject({ level: "disputed", settledBy: "person", label: "disputed by a person" });
    expect(verdictsOf("verified")).toHaveLength(1);
    expect(verdictsOf({ level: "unverified" })).toEqual([]);
    expect(verdictsOf({ level: "unverified", stale: false, history: [] })).toEqual([]);
    expect(personLevel({ level: "verified", stale: false, history: [{ level: "verified", by: "x", kind: "model", at: "" }] })).toBe("unverified");
  });

  it("keeps a model-only verified item waiting for a person in the review queue and the release check", () => {
    const { e, id } = withFact();
    e.dispatch(sonnet, { type: "provenance.verify", args: { target: id, note: "agree" } });
    expect(reviewQueue(e.state)).toEqual([expect.objectContaining({ kind: "fact", id, models: "verified by claude-sonnet-5-5 (model), no person yet" })]);
    expect([...releaseCheck(e.state).blockers, ...releaseCheck(e.state).warnings].find((x) => x.id === id)?.text).toMatch(/Unverified AI fact .*no person yet/);
    e.dispatch(ben, { type: "provenance.verify", args: { target: id } });
    expect(reviewQueue(e.state)).toEqual([]);
    expect([...releaseCheck(e.state).blockers, ...releaseCheck(e.state).warnings].find((x) => x.id === id)).toBeUndefined();
  });
});

describe("verify with another model: items, question, answer (Q0040)", () => {
  it("offers what a person hasn't settled, never the verifier's own work", () => {
    const { e, id } = withFact();
    const mine = e.dispatch(sonnet, { type: "knowledge.add", args: { target: { type: "symbol", id: "r1" }, kind: "note", text: "Carbon comp", because: [], sources: [] } }).created[0]!;
    const settled = e.dispatch(qwen, { type: "knowledge.add", args: { target: { type: "symbol", id: "r1" }, kind: "note", text: "1/2 W", because: [], sources: [] } }).created[0]!;
    e.dispatch(ben, { type: "provenance.verify", args: { target: settled } });
    const r = verifyCandidates(e.state, "claude-sonnet-5-5");
    expect(r.items.map((x) => x.id)).toEqual([id]);
    expect(r.skipped).toEqual([{ id: mine, why: expect.stringMatching(/made or last changed it/) }]);
    expect(verifyCandidates(e.state, "claude-sonnet-5-5", { targets: [settled.slice(0, 4)] }).skipped[0]!.why).toMatch(/a person settled it/);
    expect(verifyCandidates(e.state, "claude-sonnet-5-5", { kind: "note" }).items).toEqual([]);
    // Once it has given its verdict, not again until the item changes.
    e.dispatch(sonnet, { type: "provenance.verify", args: { target: id, note: "ok" } });
    expect(verifyCandidates(e.state, "claude-sonnet-5-5").items).toEqual([]);
    expect(verifyPrompt(e.state, id)).toMatch(/Grid leak for V1A[\s\S]*R1 \(Value 1M\)/);
  });

  it("reads the model's answer, refusing one without a verdict or a reason", () => {
    expect(parseVerdict('Sure. {"verdict": "disputed", "note": "R1 is 1M but no tube grid is on its net"}')).toEqual({ verdict: "disputed", note: "R1 is 1M but no tube grid is on its net" });
    expect(parseVerdict('{"verdict": "maybe", "note": "x"}')).toHaveProperty("error");
    expect(parseVerdict('{"verdict": "verified"}')).toHaveProperty("error");
    expect(parseVerdict("looks fine")).toHaveProperty("error");
  });
});
