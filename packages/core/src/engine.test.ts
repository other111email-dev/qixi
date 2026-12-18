import { describe, expect, it } from "vitest";
import { CommandError, Engine, type Host, markImported } from "./engine.ts";
import type { Project } from "./model.ts";
import type { Actor } from "./provenance.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };

function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-11-07T12:00:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}

function project(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "root.kicad_sch": {
        file: "root.kicad_sch", uuid: "root", libSymbols: {}, wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
        symbols: [{
          uuid: "r1", libId: "Device:R", at: { x: 10, y: 10 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1,
          fields: { Reference: "R1", Value: "1k" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false,
          annotations: [{ path: "/root", reference: "R1", unit: 1 }],
        }],
      },
    },
  };
}

describe("Engine", () => {
  it("records provenance for created objects, with the agent's model and provider", () => {
    const e = new Engine(project(), host());
    const { created, txn } = e.dispatch(agent, { type: "wire.add", args: { sheet: "root.kicad_sch", a: { x: 0, y: 0 }, b: { x: 5, y: 0 } } }, { why: "connect R1" });
    const p = e.state.provenance[created[0]!]!;
    expect(p.origin).toBe("ai");
    expect(p.createdBy).toEqual(agent);
    expect(p.why).toBe("connect R1");
    expect(p.verification.level).toBe("unverified");
    expect(txn.actor).toEqual(agent);
    expect(e.log).toHaveLength(1);
  });

  it("rejects agents that don't say which model and provider they are", () => {
    const e = new Engine(project(), host());
    expect(() => e.dispatch({ kind: "agent", id: "x" } as unknown as Actor, { type: "symbol.move", args: { uuid: "r1", at: { x: 0, y: 0 } } })).toThrow();
  });

  it("turns and flips a label about its anchor, like KiCad's R / X / Y (SPIN_STYLE)", () => {
    const e = new Engine(project(), host());
    const id = e.dispatch(ben, { type: "label.add", args: { sheet: "root.kicad_sch", kind: "hierarchical", text: "IN", at: { x: 5.08, y: 7.62 } } }).created[0]!;
    const label = () => e.state.sheets["root.kicad_sch"]!.labels[0]!;
    const turn = (op: string) => e.dispatch(ben, { type: "label.transform", args: { uuid: id, op } });
    turn("mirrorY"); // X: right ↔ left
    expect(label()).toMatchObject({ angle: 180, at: { x: 5.08, y: 7.62 } });
    turn("mirrorX"); // Y on a horizontal label: nothing to flip
    expect(label().angle).toBe(180);
    turn("rotateCCW"); // R: left → down
    expect(label().angle).toBe(270);
    turn("mirrorX"); // Y: down ↔ up
    expect(label().angle).toBe(90);
    turn("rotateCW");
    expect(label()).toMatchObject({ angle: 0, at: { x: 5.08, y: 7.62 } });
    expect(() => e.dispatch(ben, { type: "label.transform", args: { uuid: "r1", op: "mirrorY" } })).toThrow(CommandError);
    e.undo(ben);
    expect(label().angle).toBe(90);
  });

  it("spins labels when a group is rotated (SCH_LABEL_BASE::Rotate)", () => {
    const e = new Engine(project(), host());
    const id = e.dispatch(ben, { type: "label.add", args: { sheet: "root.kicad_sch", kind: "local", text: "A", at: { x: 10, y: 0 } } }).created[0]!;
    e.dispatch(ben, { type: "objects.rotate", args: { uuids: [id], center: { x: 0, y: 0 }, ccw: true } });
    expect(e.state.sheets["root.kicad_sch"]!.labels[0]).toMatchObject({ angle: 90, at: { x: 0, y: -10 } });
  });

  it("an agent never verifies its own work; a person verifies (D0016, Q0040)", () => {
    const e = new Engine(project(), host());
    const { created } = e.dispatch(agent, { type: "label.add", args: { sheet: "root.kicad_sch", kind: "local", text: "SIG", at: { x: 1, y: 1 } } });
    expect(() => e.dispatch(agent, { type: "provenance.verify", args: { target: created[0]! } })).toThrow(CommandError);
    e.dispatch(ben, { type: "provenance.verify", args: { target: created[0]!, note: "checked" } });
    const v = e.state.provenance[created[0]!]!.verification;
    expect(v.level).toBe("verified");
    expect(v.history).toEqual([{ level: "verified", by: "Ben", at: expect.any(String), note: "checked" }]);
  });

  it("marks verified objects stale when their content changes", () => {
    const e = new Engine(markImported(project(), ben, "t0", "root.kicad_sch"), host());
    expect(e.state.provenance["r1"]!.origin).toBe("imported");
    e.dispatch(ben, { type: "provenance.verify", args: { target: "r1" } });
    e.dispatch(agent, { type: "symbol.setField", args: { uuid: "r1", name: "Value", value: "2k2" } });
    const p = e.state.provenance["r1"]!;
    expect(p.verification).toMatchObject({ level: "verified", stale: true });
    expect(p.modifiedBy).toEqual(agent);
  });

  it("is all-or-nothing: a failing command leaves state and log unchanged", () => {
    const e = new Engine(project(), host());
    const before = e.state;
    expect(() =>
      e.dispatch(ben, [
        { type: "symbol.move", args: { uuid: "r1", at: { x: 99, y: 99 } } },
        { type: "symbol.move", args: { uuid: "missing", at: { x: 0, y: 0 } } },
      ]),
    ).toThrow(CommandError);
    expect(e.state).toBe(before);
    expect(e.log).toHaveLength(0);
  });

  it("rejects unknown commands and bad arguments", () => {
    const e = new Engine(project(), host());
    expect(() => e.dispatch(ben, { type: "nope", args: {} })).toThrow(/Unknown command/);
    expect(() => e.dispatch(ben, { type: "symbol.rotate", args: { uuid: "r1", rotation: 45 } })).toThrow(/invalid arguments/);
  });

  it("undoes and redoes, logging who did it", () => {
    const e = new Engine(project(), host());
    e.dispatch(ben, { type: "symbol.move", args: { uuid: "r1", at: { x: 50, y: 50 } } });
    const undo = e.undo(ben)!;
    expect(e.state.sheets["root.kicad_sch"]!.symbols[0]!.at).toEqual({ x: 10, y: 10 });
    expect(undo.txn).toMatchObject({ kind: "undo", target: 1, actor: ben });
    e.redo(ben);
    expect(e.state.sheets["root.kicad_sch"]!.symbols[0]!.at).toEqual({ x: 50, y: 50 });
    expect(e.log.map((t) => t.kind)).toEqual(["do", "undo", "redo"]);
  });

  it("notifies subscribers", () => {
    const e = new Engine(project(), host());
    const seen: number[] = [];
    e.subscribe((txn) => seen.push(txn.seq));
    e.dispatch(ben, { type: "symbol.rotate", args: { uuid: "r1", rotation: 90 } });
    expect(seen).toEqual([1]);
  });
});

describe("wire.add puts KiCad's junction dots (batch 33 x1)", () => {
  it("drawing across the end of an earlier wire adds the dot, and undo takes it away again", () => {
    const e = new Engine(project(), host());
    const sheet = "root.kicad_sch";
    e.dispatch(ben, [{ type: "wire.add", args: { sheet, a: { x: 50, y: 40 }, b: { x: 50, y: 50 } } }]);
    e.dispatch(ben, [{ type: "wire.add", args: { sheet, a: { x: 40, y: 50 }, b: { x: 60, y: 50 } } }]);
    expect(e.state.sheets[sheet]!.junctions).toEqual([{ x: 50, y: 50 }]);
    e.undo(ben);
    expect(e.state.sheets[sheet]!.junctions).toEqual([]);
    expect(e.state.sheets[sheet]!.wires).toHaveLength(1);
  });
  it("junctions: false leaves them out (imports and callers that place dots themselves)", () => {
    const e = new Engine(project(), host());
    const sheet = "root.kicad_sch";
    e.dispatch(ben, [
      { type: "wire.add", args: { sheet, a: { x: 50, y: 40 }, b: { x: 50, y: 50 } } },
      { type: "wire.add", args: { sheet, a: { x: 40, y: 50 }, b: { x: 60, y: 50 }, junctions: false } },
    ]);
    expect(e.state.sheets[sheet]!.junctions).toEqual([]);
  });
});
