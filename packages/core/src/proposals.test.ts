import { describe, expect, it } from "vitest";
import { CommandError, Engine } from "./engine.ts";
import type { Project } from "./model.ts";
import { diffObjects } from "./proposals.ts";
import type { Actor } from "./provenance.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "test", onBehalfOf: "Ben" };

function project(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "r.kicad_sch": {
        file: "r.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], labels: [],
        wires: [{ uuid: "w0", a: { x: 0, y: 0 }, b: { x: 10, y: 0 } }],
        junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      },
    },
  };
}
let n = 0;
const host = () => ({ now: () => "t", newId: () => `id-${++n}` });

/** What the session does for an agent in "propose" mode. */
function agentEdit(e: Engine, commands: unknown[]) {
  const before = e.state;
  const r = e.dispatch(agent, commands as never);
  const open = Object.values(e.state.proposals).find((p) => p.agent === agent.id && p.changes.some((c) => c.decision.status === "pending"));
  e.dispatch(agent, { type: "proposal.record", args: { ...(open ? { proposal: open.uuid } : {}), title: "test proposal", change: { seq: r.txn.seq, summary: ["x"], ...diffObjects(before, e.state) } } });
  return Object.values(e.state.proposals)[0]!;
}

describe("agent edits as proposals (D0041)", () => {
  it("records each change; dropping one restores it, keeping one vouches for it", () => {
    const e = new Engine(project(), host());
    agentEdit(e, [{ type: "wire.add", args: { sheet: "r.kicad_sch", a: { x: 0, y: 5 }, b: { x: 10, y: 5 } } }]);
    const p = agentEdit(e, [{ type: "label.add", args: { sheet: "r.kicad_sch", kind: "local", text: "VIN", at: { x: 0, y: 0 } } }]);
    expect(p.changes).toHaveLength(2);
    expect(p.changes[0]!.objects).toMatchObject([{ kind: "wire", before: null }]);

    e.dispatch(ben, { type: "proposal.decide", args: { proposal: p.uuid, changes: [0], decision: "rejected" } });
    expect(e.state.sheets["r.kicad_sch"]!.wires.map((w) => w.uuid)).toEqual(["w0"]);
    e.dispatch(ben, { type: "proposal.decide", args: { proposal: p.uuid, changes: [1], decision: "accepted" } });
    const label = e.state.sheets["r.kicad_sch"]!.labels[0]!;
    expect(e.state.provenance[label.uuid!]!.verification).toMatchObject({ level: "verified", history: [{ by: "Ben", note: 'kept from proposal "test proposal"' }] });
    expect(e.state.proposals[p.uuid]!.changes.map((c) => c.decision.status)).toEqual(["rejected", "accepted"]);
  });

  it("won't drop a change whose objects were edited since, and an agent needs the person's words", () => {
    const e = new Engine(project(), host());
    const p = agentEdit(e, [{ type: "label.add", args: { sheet: "r.kicad_sch", kind: "local", text: "VIN", at: { x: 0, y: 0 } } }]);
    const id = e.state.sheets["r.kicad_sch"]!.labels[0]!.uuid!;
    e.dispatch(ben, { type: "label.move", args: { uuid: id, at: { x: 5, y: 5 } } });
    expect(() => e.dispatch(ben, { type: "proposal.decide", args: { proposal: p.uuid, changes: "all", decision: "rejected" } })).toThrow(/changed after change #1/);
    expect(() => e.dispatch(agent, { type: "proposal.decide", args: { proposal: p.uuid, changes: "all", decision: "accepted" } })).toThrow(CommandError);
    e.dispatch(agent, { type: "proposal.decide", args: { proposal: p.uuid, changes: "all", decision: "accepted", quote: "keep it" } });
    expect(e.state.proposals[p.uuid]!.changes[0]!.decision).toMatchObject({ status: "accepted", by: "Ben", quote: "keep it", recordedBy: "claude-opus-5-5 (chat-1)" });
  });
});
