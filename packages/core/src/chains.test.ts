import { describe, expect, it } from "vitest";
import { chainsOn, chainWalkBack, draftFromTrace, isChainNode, resolveChain, resolveChains, resolveDraft, stagesFrom, type ChainNode } from "./chains.ts";
import { computeNetlist } from "./connectivity.ts";
import { CommandError, Engine } from "./engine.ts";
import { readKnowledge, writeKnowledge } from "./knowledge-jsonl.ts";
import type { Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { tracePath } from "./trace.ts";
import { chainsProject } from "./chains.fixture.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud) via Claude Code", onBehalfOf: "Ben" };

const project = chainsProject;

let n = 0;
const host = () => ({ now: () => "2026-12-15T00:00:00Z", newId: () => `id-${++n}` });

/** The agent's way: trace, draft, stages by names, chain.write. */
function writeChain(e: Engine, actor: Actor = agent, id?: string) {
  const p = e.state;
  const t = tracePath(computeNetlist(p).nets, "R1.1", "R3.2")!;
  const branch = tracePath(computeNetlist(p).nets, "B", "R4.2")!;
  const d = draftFromTrace(p, { chain: "signal", title: "Main signal", text: "IN to OUT.", steps: t.steps, branches: [branch.steps] });
  let k = 0;
  const stages = stagesFrom(resolveDraft(p, d.path), [
    { name: "input", from: "R1", to: "/A" },
    { name: "middle", from: "R2", to: "/B" },
    { name: "output", from: "R3", to: "R3.2", text: "R3 drives OUT." },
  ], () => `s${++k}`);
  return e.dispatch(actor, { type: "chain.write", args: { ...(id ? { id } : {}), chain: d.chain, title: d.title, text: d.text, path: d.path, side: d.side, branches: d.branches, stages } });
}

describe("signal chains (Q0038)", () => {
  it("writes a chain from a trace: exact path, side member, branch, stages; provenance; off the undo stack", () => {
    const e = new Engine(project(), host());
    const { created } = writeChain(e);
    const node = e.state.knowledgeNodes![created[0]!] as ChainNode;
    expect(isChainNode(node)).toBe(true);
    expect(e.state.provenance[node.id]).toMatchObject({ origin: "ai", createdBy: agent });
    expect(e.undo(ben)).toBeUndefined();
    const c = resolveChain(e.state, node);
    expect(c.outOfDate).toEqual([]);
    expect(c.steps.map((s) => (s.kind === "net" ? s.name : `${s.ref}${s.kind === "pin" ? `.${s.pin}` : ""}`))).toEqual(["R1.1", "/IN", "R1", "/A", "R2", "/B", "R3", "/OUT", "R3.2"]);
    expect(c.side).toEqual([{ ref: "C1", pin: "1", at: 3 }]);
    expect(c.branches[0]!.steps.map((s) => s.ref ?? s.name)).toEqual(["R4", "/OUT2", "R4"]);
    expect(c.stages.map((s) => [s.name, s.parts, s.nets, s.probe])).toEqual([
      ["input", ["R1", "C1"], ["/IN", "/A"], "/A"],
      ["middle", ["R2", "R4"], ["/B", "/OUT2"], "/B"],
      ["output", ["R3"], ["/OUT"], "/OUT"],
    ]);
    // about: every part and net, nets by a pin on them (Q0012).
    expect(node.about!.map((a) => a.alias)).toEqual(expect.arrayContaining(["R1", "R2", "R3", "R4", "C1", "/A", "/B"]));
    expect(node.about!.find((a) => a.alias === "/A")!.subject).toMatch(/^net:r1\.2$/);
  });

  it("is saved in the cell's knowledge file and read back the same", () => {
    const e = new Engine(project(), host());
    const id = writeChain(e).created[0]!;
    const text = writeKnowledge(e.state)!;
    expect(text).toContain('"kind":"chain"');
    const back = readKnowledge(text);
    expect(back.knowledgeNodes[id]).toEqual(e.state.knowledgeNodes![id]);
    expect(back.provenance[id]).toBeDefined();
  });

  it("follows a net rename and marks a split or a rewire out of date", () => {
    const e = new Engine(project(), host());
    const id = writeChain(e).created[0]!;
    // Rename A → GRID everywhere: same pins, the chain follows (anchored by R1.2).
    const p = JSON.parse(JSON.stringify(e.state)) as Project;
    const relabel = (uuid: string, text: string) => (p.sheets["r.kicad_sch"]!.labels.find((l) => l.uuid === uuid)!.text = text);
    for (const l of ["l2", "l3", "l7"]) relabel(l, "GRID");
    let c = resolveChains(p)[0]!;
    expect(c.outOfDate).toEqual([]);
    expect(c.stages[0]!.nets).toContain("/GRID");
    // Split: C1 leaves the net (its label renamed to something else). The net's pins changed.
    relabel("l7", "ELSEWHERE");
    c = resolveChains(p)[0]!;
    expect(c.outOfDate.join()).toMatch(/net \/GRID changed/);
    expect(c.id).toBe(id);
  });

  it("an agent can't overwrite a person's chain; anyone may rewrite an agent's, keeping the id", () => {
    const e = new Engine(project(), host());
    const mine = writeChain(e, ben).created[0]!;
    expect(() => writeChain(e, agent, mine)).toThrow(CommandError);
    const theirs = writeChain(e, agent).created[0]!;
    const r = writeChain(e, ben, theirs);
    expect(r.created).toEqual([]);
    expect(Object.values(e.state.knowledgeNodes!).filter(isChainNode)).toHaveLength(2);
    // Removing: an agent only its own, a person any.
    expect(() => e.dispatch(agent, { type: "chain.remove", args: { id: mine } })).toThrow(/only remove their own/);
    e.dispatch(agent, { type: "chain.remove", args: { id: theirs } });
    e.dispatch(ben, { type: "chain.remove", args: { id: mine } });
    expect(Object.values(e.state.knowledgeNodes!).filter(isChainNode)).toHaveLength(0);
  });

  it("a new chain can't take the id of a fact or anything else (fixE)", () => {
    const e = new Engine(project(), host());
    const mine = writeChain(e, ben).created[0]!;
    e.dispatch(ben, { type: "chain.remove", args: { id: mine } });
    // Any id the design already has, e.g. a part's: refused, its provenance stays the person's.
    const part = Object.keys(e.state.provenance).find((k) => e.state.provenance[k]!.createdBy?.kind === "human")!;
    expect(part).toBeDefined();
    expect(() => writeChain(e, agent, part)).toThrow(/already the id of something else/);
    expect(e.state.provenance[part]!.createdBy?.kind).toBe("human");
  });

  it("refuses stages off the path or backwards, and paths that don't match the design", () => {
    const e = new Engine(project(), host());
    const p = e.state;
    const d = draftFromTrace(p, { chain: "signal", title: "x", text: "", steps: tracePath(computeNetlist(p).nets, "R1.1", "R3.2")!.steps });
    expect(() => stagesFrom(resolveDraft(p, d.path), [{ name: "bad", from: "R9", to: "R3" }], () => "s")).toThrow(/R9 isn't on the chain's path/);
    expect(() => stagesFrom(resolveDraft(p, d.path), [{ name: "bad", from: "R3", to: "R1" }], () => "s")).toThrow(/comes before/);
    expect(() => e.dispatch(agent, { type: "chain.write", args: { chain: "signal", title: "x", path: d.path, stages: [{ id: "a", name: "a", from: 3, to: 1 }] } })).toThrow(/backwards/);
    const wrong = d.path.map((s) => ("part" in s && s.alias === "R2" ? { ...s, in: "2", out: "1" } : s));
    expect(() => e.dispatch(agent, { type: "chain.write", args: { chain: "signal", title: "x", path: wrong, stages: [{ id: "a", name: "a", from: 0, to: 2 }] } })).toThrow(/doesn't match the design/);
  });

  it("lists the chains and stages a part or net is on", () => {
    const e = new Engine(project(), host());
    writeChain(e);
    expect(chainsOn(e.state, { ref: "C1" }).map((x) => [x.chain.title, x.role, x.stages.map((s) => s.name)])).toEqual([["Main signal", "side", ["input"]]]);
    expect(chainsOn(e.state, { ref: "R2" }).map((x) => [x.role, x.stages.map((s) => s.name)])).toEqual([["path", ["middle"]]]);
    expect(chainsOn(e.state, { net: "/B" }).map((x) => x.role)).toEqual(["net"]);
    expect(chainsOn(e.state, { ref: "R9" })).toEqual([]);
  });

  it("a walkthrough plays the chain forward and follows it when the chain is rewritten", () => {
    const e = new Engine(project(), host());
    const id = writeChain(e).created[0]!;
    const w = e.dispatch(agent, { type: "chain.walkthrough", args: { chain: id } }).created[0]!;
    const walk = e.state.walkthroughs[w]!;
    expect(walk.chain).toBe(id);
    expect(walk.steps.map((s) => s.title)).toEqual(["1. input", "2. middle", "3. output"]);
    expect(walk.steps[2]!.text).toBe("R3 drives OUT.");
    expect(walk.steps[0]!.anchor).toEqual({ type: "symbol", id: "r1" });
    // Rewrite with two stages: the walkthrough follows.
    const node = e.state.knowledgeNodes![id] as ChainNode;
    e.dispatch(agent, { type: "chain.write", args: { id, chain: "signal", title: node.title, path: node.path, side: node.side, branches: node.branches, stages: [{ id: "x", name: "all of it", from: 0, to: node.path.length - 1 }] } });
    expect(e.state.walkthroughs[w]!.steps.map((s) => s.title)).toEqual(["1. all of it"]);
    // Saved and read back with its chain.
    expect(readKnowledge(writeKnowledge(e.state)!).walkthroughs[w]!.chain).toBe(id);
  });

  it("walks a chain backward from a stage: earlier stages, probe points, expected readings from the facts", () => {
    const e = new Engine(project(), host());
    writeChain(e);
    e.dispatch(agent, { type: "knowledge.add", args: { target: { type: "net", name: "/A" }, kind: "expected", text: "half of IN", expected: { quantity: "DC voltage", unit: "V", method: "calculated" } } });
    const c = resolveChains(e.state)[0]!;
    const back = chainWalkBack(e.state, c, "output");
    expect(back.map((b) => [b.stage, b.net, b.expected.map((x) => x.text)])).toEqual([["middle", "/B", []], ["input", "/A", ["half of IN"]]]);
    expect(chainWalkBack(e.state, c, "output", { include: true })[0]!.net).toBe("/OUT");
    expect(() => chainWalkBack(e.state, c, "nope")).toThrow(/No stage/);
  });
});
