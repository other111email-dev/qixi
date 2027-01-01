/**
 * Undo undoes your own changes, and says what it undid (D0362, batch 16 item 17). Through the command API.
 */
import { describe, expect, it } from "vitest";
import { Engine, type Host, UndoRefused, undoNote } from "./engine.ts";
import { diff, put } from "./undo-own.ts";
import type { LibSymbol, Project } from "./model.ts";
import type { Actor } from "./provenance.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const claude: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
const S = "root.kicad_sch";

function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-11-27T12:${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t++ % 60).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}

const pin = (number: string, x: number) => ({ number, name: "~", type: "passive" as const, at: { x, y: 0 }, angle: 0, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const R: LibSymbol = { libId: "Device:R", fields: { Reference: "R", Value: "R" }, power: "none", unitCount: 1, pins: [pin("1", -3.81), pin("2", 3.81)], graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false } as unknown as LibSymbol;

function project(): Project {
  const sym = (uuid: string, ref: string, x: number) => ({
    uuid, libId: "Device:R", at: { x, y: 10 }, rotation: 0 as const, mirror: null, unit: 1, bodyStyle: 1,
    fields: { Reference: ref, Value: "1k" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false,
    annotations: [{ path: "/root", reference: ref, unit: 1 }],
  });
  return {
    schemaVersion: 31, name: "t", rootFile: S, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      [S]: {
        file: S, uuid: "root", libSymbols: { "Device:R": R }, wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
        symbols: [sym("r1", "R1", 10), sym("r2", "R2", 30)],
      },
    },
  } as unknown as Project;
}

const at = (e: Engine, ref: string) => e.state.sheets[S]!.symbols.find((s) => s.fields["Reference"] === ref)?.at;
const move = (e: Engine, who: Actor, uuid: string, x: number) => e.dispatch(who, { type: "symbol.move", args: { uuid, at: { x, y: 10 } } });

describe("undo your own changes (D0362)", () => {
  it("Ben moves R1, the agent moves R2: Ben's Ctrl+Z puts back R1 only, and says so", () => {
    const e = new Engine(project(), host());
    move(e, ben, "r1", 50);
    move(e, claude, "r2", 70);
    const r = e.undo(ben)!;
    expect(at(e, "R1")).toEqual({ x: 10, y: 10 });
    expect(at(e, "R2")).toEqual({ x: 70, y: 10 });
    expect(r.txn).toMatchObject({ kind: "undo", target: 1, actor: ben });
    expect(undoNote("undo", r.undone, ben)).toBe("Undid: moved R1 to (50, 10) (you)");
    // Nothing more of Ben's: the agent's move is the agent's.
    expect(e.undo(ben)).toBeUndefined();
    expect(at(e, "R2")).toEqual({ x: 70, y: 10 });
    // The agent undoes its own.
    const a = e.undo(claude)!;
    expect(undoNote("undo", a.undone, ben)).toBe("Undid: moved R2 to (70, 10) (Claude)");
    expect(at(e, "R2")).toEqual({ x: 30, y: 10 });
  });

  it("redo is per actor too", () => {
    const e = new Engine(project(), host());
    move(e, ben, "r1", 50);
    move(e, claude, "r2", 70);
    e.undo(ben);
    e.undo(claude);
    expect(e.redo(claude)!.undone[0]!.actor).toEqual(claude);
    expect(at(e, "R2")).toEqual({ x: 70, y: 10 });
    expect(at(e, "R1")).toEqual({ x: 10, y: 10 });
    const r = e.redo(ben)!;
    expect(undoNote("redo", r.undone, ben)).toBe("Redid: moved R1 to (50, 10) (you)");
    expect(at(e, "R1")).toEqual({ x: 50, y: 10 });
    expect(e.redo(ben)).toBeUndefined();
    // Undo after redo goes back again.
    e.undo(ben);
    expect(at(e, "R1")).toEqual({ x: 10, y: 10 });
    // A new edit of Ben's clears only Ben's redo.
    e.undo(claude);
    move(e, ben, "r1", 20);
    expect(e.redo(ben)).toBeUndefined();
    expect(e.redo(claude)).toBeDefined();
  });

  it("Ben places R3, the agent wires it: Ben's undo is refused with the reason; undo anyway takes both", () => {
    const e = new Engine(project(), host());
    const r3 = e.dispatch(ben, { type: "symbol.place", args: { sheet: S, libSymbol: R, at: { x: 100, y: 50 }, reference: "R3" } }).created[0]!;
    e.dispatch(claude, { type: "wire.add", args: { sheet: S, a: { x: 103.81, y: 50 }, b: { x: 120, y: 50 } } });
    let err: unknown;
    try { e.undo(ben); } catch (x) { err = x; }
    expect(err).toBeInstanceOf(UndoRefused);
    expect((err as Error).message).toMatch(/^Can't undo placed R3 Device:R: Claude has since added wire \(103\.81, 50\)→\(120, 50\)\. Drop that change first, or undo anyway/);
    // Nothing changed, and Ben's change is still on his stack.
    expect(e.state.sheets[S]!.symbols.some((s) => s.uuid === r3)).toBe(true);
    expect(e.state.sheets[S]!.wires).toHaveLength(1);
    const r = e.undo(ben, { anyway: true })!;
    expect(e.state.sheets[S]!.symbols.some((s) => s.uuid === r3)).toBe(false);
    expect(e.state.sheets[S]!.wires).toHaveLength(0);
    expect(e.state.provenance[r3]).toBeUndefined();
    expect(r.txn.also).toEqual([2]);
    expect(undoNote("undo", r.undone, ben)).toBe("Undid: placed R3 Device:R (you), and with it added wire (103.81, 50)→(120, 50) (Claude)");
    // The agent's wire is gone from its stack; Ben's redo brings both back in one step.
    expect(e.undo(claude)).toBeUndefined();
    expect(undoNote("redo", e.redo(ben)!.undone, ben)).toBe("Redid: placed R3 Device:R (you), and with it added wire (103.81, 50)→(120, 50) (Claude)");
    expect(e.state.sheets[S]!.symbols.some((s) => s.uuid === r3)).toBe(true);
    expect(e.state.sheets[S]!.wires).toHaveLength(1);
  });

  it("the first part from a library can be undone after somebody placed another, which keeps its symbol (Q0210)", () => {
    const p = project(), e = new Engine({ ...p, sheets: { ...p.sheets, [S]: { ...p.sheets[S]!, symbols: [], libSymbols: {} } } }, host());
    const place = (who: Actor, reference: string, x: number) => e.dispatch(who, { type: "libraries.place", args: { sheet: S, libSymbol: R, at: { x, y: 50 }, reference, binding: { library: "generic", cell: "R", parameters: {} } } }).created[0]!;
    const own = place(claude, "R7", 50), other = place(ben, "R8", 100);
    e.undo(claude);
    expect(e.state.sheets[S]!.symbols.map((s) => s.uuid)).toEqual([other]);
    expect(Object.keys(e.state.sheets[S]!.libSymbols)).toEqual([R.libId]);
    expect(Object.keys(e.state.libraries!.bindings)).toEqual([other]);
    e.redo(claude);
    expect(e.state.sheets[S]!.symbols.map((s) => s.uuid).sort()).toEqual([own, other].sort());
    expect(Object.keys(e.state.libraries!.bindings).sort()).toEqual([own, other].sort());
  });

  it("a part without a library record but with the maker's pads can be undone after somebody placed a library part", () => {
    const p = project(), e = new Engine({ ...p, sheets: { ...p.sheets, [S]: { ...p.sheets[S]!, symbols: [], libSymbols: {} } } }, host());
    const footprint = { name: "T_0603_0a1b2c3d", description: "", tags: "", pads: [], paste: [], lines: [], polys: [], courtyard: { x0: 0, y0: 0, x1: 1, y1: 1 }, body: { w: 1, h: 1 }, text: { refY: 0, valueY: 0, fabSize: 1 }, from: { library: "fam", cell: "T", package: "0603", revision: 1, page: 1 } };
    const own = e.dispatch(claude, { type: "symbol.place", args: { sheet: S, libSymbol: R, at: { x: 50, y: 50 }, reference: "R7", footprint } }).created[0]!;
    const other = e.dispatch(ben, { type: "libraries.place", args: { sheet: S, libSymbol: R, at: { x: 100, y: 50 }, reference: "R8", binding: { library: "generic", cell: "R", parameters: {} } } }).created[0]!;
    e.undo(claude);
    expect(e.state.sheets[S]!.symbols.map((s) => s.uuid)).toEqual([other]);
    expect(Object.keys(e.state.libraries!.bindings)).toEqual([other]);
    e.redo(claude);
    expect(e.state.sheets[S]!.symbols.map((s) => s.uuid).sort()).toEqual([own, other].sort());
    expect(Object.keys(e.state.libraries!.footprints!)).toEqual(["Qixi_Parts:T_0603_0a1b2c3d"]);
  });

  it("a stack or a style somebody chose isn't what a part brought along: its undo is refused, not used up for nothing (Q0210)", () => {
    const p = project(), chosen = [{ library: "mine", policy: "prefer" as const }];
    for (const c of [{ type: "libraries.setStack", args: { stack: chosen } }, { type: "libraries.setStyle", args: { style: { symbols: "iec" }, switch: false } }]) {
      const e = new Engine({ ...p, sheets: { ...p.sheets, [S]: { ...p.sheets[S]!, symbols: [], libSymbols: {} } } }, host());
      e.dispatch(ben, c as never);
      e.dispatch(claude, { type: "libraries.place", args: { sheet: S, libSymbol: R, at: { x: 50, y: 50 }, reference: "R7", binding: { library: "generic", cell: "R", parameters: {} } } });
      const before = JSON.stringify(e.state);
      for (let i = 0; i < 2; i++) expect(() => e.undo(ben)).toThrow(/Claude has since placed R7/);
      expect(JSON.stringify(e.state)).toBe(before);
    }
  });

  it("a later change by someone else to the same part blocks; to another part doesn't", () => {
    const e = new Engine(project(), host());
    move(e, ben, "r1", 50);
    move(e, claude, "r1", 60);
    expect(() => e.undo(ben)).toThrow(/Claude has since moved R1 to \(60, 10\)/);
    // Ben moving R1 back to where the agent had it is fine (his own newest first).
    const e2 = new Engine(project(), host());
    move(e2, ben, "r1", 50);
    e2.dispatch(claude, { type: "symbol.setField", args: { uuid: "r2", name: "Value", value: "2k" } });
    e2.undo(ben);
    expect(at(e2, "R1")).toEqual({ x: 10, y: 10 });
    expect(e2.state.sheets[S]!.symbols[1]!.fields["Value"]).toBe("2k");
  });

  it("a reorder of a keyed array is a change too (the library stack's Move up), and reverts", () => {
    const a = { name: "mine", policy: "never" }, g = { name: "generic", policy: "fallback" };
    const units = diff({ stack: [a, g] }, { stack: [g, a] });
    expect(units).toEqual([{ path: ["stack"], before: [a, g], after: [g, a] }]);
    const now = { stack: [g, a] };
    put(now, units[0]!.path, units[0]!.before);
    expect(now.stack.map((x) => x.name)).toEqual(["mine", "generic"]);
    // Same order, one changed: still per element.
    expect(diff({ stack: [a, g] }, { stack: [a] }).map((u) => u.path.length)).toEqual([2]);
  });

  it("undoing a deletion puts the part back in its place, among parts added since", () => {
    const e = new Engine(project(), host());
    e.dispatch(ben, { type: "object.delete", args: { uuid: "r1" } });
    e.dispatch(claude, { type: "symbol.place", args: { sheet: S, libSymbol: R, at: { x: 200, y: 50 }, reference: "R9" } });
    e.undo(ben);
    expect(e.state.sheets[S]!.symbols.map((s) => s.fields["Reference"])).toEqual(["R1", "R2", "R9"]);
  });

  it("the log says whose change an undo anyway took", async () => {
    const { describe: say } = await import("./history.ts");
    const e = new Engine(project(), host());
    e.dispatch(ben, { type: "symbol.place", args: { sheet: S, libSymbol: R, at: { x: 100, y: 50 }, reference: "R3" } });
    e.dispatch(claude, { type: "wire.add", args: { sheet: S, a: { x: 96.19, y: 50 }, b: { x: 80, y: 50 } } });
    const r = e.undo(ben, { anyway: true })!;
    expect(say(r.txn, e.state, e.log)[0]).toMatch(/^undid Ben: placed R3 Device:R, and with it claude-opus-5-5 via anthropic \(cloud\) \(chat-1\): added wire/);
  });

  it("drawing on a board sketch is said in words, never as the commands' names (Ben, 2026-12-31)", () => {
    const e = new Engine(project(), host()), stroke = (id: string) => ({ id, points: [{ x: 0, y: 0 }, { x: 5, y: 5 }], color: "red", width: 1 });
    e.dispatch(ben, [{ type: "sketch.create", args: { id: "b", name: "Board", board: true } }, { type: "sketch.strokes.add", args: { sketch: "b", strokes: [stroke("s1")] } }]);
    e.dispatch(ben, { type: "sketch.strokes.add", args: { sketch: "b", strokes: [stroke("s2")] } });
    expect(undoNote("undo", e.undo(ben)!.undone, ben)).toBe("Undid: drew on Board (you)");
    expect(undoNote("undo", e.undo(ben)!.undone, ben)).toBe("Undid: drew on Board (you)");
  });
});

describe("undoable says what a button can (D0555): each person's own changes", () => {
  it("nothing at first; undo after a change, redo after an undo, no redo after a new change; another person's are not yours", () => {
    const e = new Engine(project(), host());
    expect(e.undoable(ben)).toEqual({ undo: false, redo: false });
    move(e, ben, "r1", 20);
    expect(e.undoable(ben)).toEqual({ undo: true, redo: false });
    expect(e.undoable(claude)).toEqual({ undo: false, redo: false });
    e.undo(ben);
    expect(e.undoable(ben)).toEqual({ undo: false, redo: true });
    e.redo(ben);
    expect(e.undoable(ben)).toEqual({ undo: true, redo: false });
    e.undo(ben);
    move(e, ben, "r2", 40);
    expect(e.undoable(ben)).toEqual({ undo: true, redo: false });
  });
});
