/** Drawing buses through the command API (D0089): bus wires, entries, bus labels, unfolding members; nets as KiCad's. */
import { describe, expect, it } from "vitest";
import { busMembersOf } from "./bus-edit.ts";
import { copyObjects, pasteCommands } from "./clipboard.ts";
import { computeNetlist } from "./connectivity.ts";
import { CommandError, Engine } from "./engine.ts";
import { pinLocation } from "./resolve.ts";
import type { LibPin, LibSymbol, Point, Project } from "./model.ts";
import type { Actor } from "./provenance.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const S = "root.kicad_sch";

const pin = (n: number, side: 1 | -1): LibPin => ({ number: String(n + 1), name: "~", type: "passive", at: { x: 2.54 * side, y: -2.54 * n }, angle: side === 1 ? 180 : 0, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const lib = (id: string, side: 1 | -1): LibSymbol => ({ libId: id, fields: { Reference: "U" }, power: "none", unitCount: 1, graphics: [], pins: [0, 1, 2, 3].map((n) => pin(n, side)), pinNames: { offset: 0.5, hidden: false }, pinNumbersHidden: false });
const part = (uuid: string, ref: string, libId: string, at: Point) => ({
  uuid, libId, at, rotation: 0 as const, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false,
  annotations: [{ path: "/root", reference: ref, unit: 1 }],
});

function project(): Project {
  return {
    schemaVersion: 32, name: "t", rootFile: S, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      [S]: {
        file: S, uuid: "root", libSymbols: { "X:Right": lib("X:Right", 1), "X:Left": lib("X:Left", -1) },
        // U1's pins point right at x 52.54; U2's point left at x 97.46; both at y 50, 52.54, 55.08, 57.62.
        symbols: [part("u1", "U1", "X:Right", { x: 50, y: 50 }), part("u2", "U2", "X:Left", { x: 100, y: 50 })],
        wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      },
    },
  };
}

function engine() {
  let n = 0;
  return new Engine(project(), { now: () => "2026-11-18T12:00:00Z", newId: () => `id-${++n}` });
}

const nodes = (p: Project, net: string) => computeNetlist(p).nets.find((x) => x.name === net)?.nodes.map((x) => `${x.ref}.${x.pin}`);

/** U1.1–4 ↔ U2.1–4 through a vertical bus at x 76.2 labelled `name`, members broken out by `bus.unfold`. */
function busBetween(e: Engine, name: string, members: string[]) {
  e.dispatch(ben, [
    { type: "bus.add", args: { sheet: S, a: { x: 76.2, y: 44.45 }, b: { x: 76.2, y: 63.5 } } },
    { type: "label.add", args: { sheet: S, kind: "local", text: name, at: { x: 76.2, y: 44.45 } } },
  ]);
  const cmds = [];
  for (let i = 0; i < 4; i++) {
    const u1 = pinLocation(e.state, "U1", String(i + 1))!.at, u2 = pinLocation(e.state, "U2", String(i + 1))!.at;
    // Entries leave the bus left-down to U1 and right-up to U2, 2.54 mm each way (KiCad's default size).
    cmds.push({ type: "bus.unfold", args: { sheet: S, at: { x: 76.2, y: u1.y - 2.54 }, member: members[i]!, size: { x: -2.54, y: 2.54 }, wire: [u1] } });
    cmds.push({ type: "bus.unfold", args: { sheet: S, at: { x: 76.2, y: u2.y + 2.54 }, member: members[i]!, size: { x: 2.54, y: -2.54 }, wire: [u2] } });
  }
  e.dispatch(ben, cmds, { why: "D0..D3 through a bus" });
}

describe("buses (D0089)", () => {
  it("connects D0..D3 from U1 to U2 through a vector bus: one net per member, named by its label", () => {
    const e = engine();
    busBetween(e, "D[0..3]", ["D0", "D1", "D2", "D3"]);
    const doc = e.state.sheets[S]!;
    expect(doc.buses).toHaveLength(1);
    expect(doc.busEntries).toHaveLength(8);
    expect(doc.busEntries[0]).toMatchObject({ at: { x: 76.2, y: 47.46 }, size: { x: -2.54, y: 2.54 } });
    // An entry on the middle of a bus needs no junction dot (KiCad's hasBusEntry rule).
    expect(doc.junctions).toEqual([]);
    for (let i = 0; i < 4; i++) expect(nodes(e.state, `/D${i}`)).toEqual([`U1.${i + 1}`, `U2.${i + 1}`]);
    // The bus carries its members; selecting it can show them.
    const n = computeNetlist(e.state);
    expect(n.busNets.get(`/root|${doc.buses[0]!.uuid}`)).toEqual(["/D0", "/D1", "/D2", "/D3"]);
    expect(busMembersOf(e.state, doc, 0)).toEqual(["D0", "D1", "D2", "D3"]);
    // One undo step takes all the break-outs off again.
    e.undo(ben);
    expect(e.state.sheets[S]!.busEntries).toEqual([]);
    expect(e.state.sheets[S]!.wires).toEqual([]);
  });

  it("works for group buses ({…}, named groups and aliases)", () => {
    const e = engine();
    busBetween(e, "I2C{SDA SCL INT RST}", ["I2C.SDA", "I2C.SCL", "I2C.INT", "I2C.RST"]);
    expect(nodes(e.state, "/I2C.SCL")).toEqual(["U1.2", "U2.2"]);
    const doc = e.state.sheets[S]!;
    expect(busMembersOf(e.state, doc, 0)).toEqual(["I2C.SDA", "I2C.SCL", "I2C.INT", "I2C.RST"]);
  });

  it("refuses members the bus doesn't carry, buses without a label, and points off any bus", () => {
    const e = engine();
    e.dispatch(ben, { type: "bus.add", args: { sheet: S, a: { x: 76.2, y: 44.45 }, b: { x: 76.2, y: 63.5 } } });
    const unfold = (member: string, at: Point = { x: 76.2, y: 50 }) => e.dispatch(ben, { type: "bus.unfold", args: { sheet: S, at, member } });
    expect(() => unfold("D0")).toThrow(/no bus label/);
    e.dispatch(ben, { type: "label.add", args: { sheet: S, kind: "local", text: "D[0..7]", at: { x: 76.2, y: 44.45 } } });
    expect(() => unfold("D9")).toThrow(/isn't on this bus/);
    expect(() => unfold("D1", { x: 10, y: 10 })).toThrow(CommandError);
    // Close to the bus snaps onto it (KiCad: SEG::NearestPoint), label on the entry's end without a wire.
    e.dispatch(ben, { type: "bus.unfold", args: { sheet: S, at: { x: 77, y: 50.8 }, member: "D1" } });
    const doc = e.state.sheets[S]!;
    expect(doc.busEntries.at(-1)).toMatchObject({ at: { x: 76.2, y: 50.8 }, size: { x: 2.54, y: 2.54 } });
    expect(doc.labels.at(-1)).toMatchObject({ kind: "local", text: "D1", at: { x: 78.74, y: 53.34 } });
  });

  it("adds a junction where a bus Ts into another; moves, turns and deletes buses and entries", () => {
    const e = engine();
    const [b1] = e.dispatch(ben, { type: "bus.add", args: { sheet: S, a: { x: 0, y: 0 }, b: { x: 20.32, y: 0 } } }).created;
    const [b2] = e.dispatch(ben, { type: "bus.add", args: { sheet: S, a: { x: 10.16, y: 0 }, b: { x: 10.16, y: 10.16 } } }).created;
    expect(e.state.sheets[S]!.junctions).toEqual([{ x: 10.16, y: 0 }]);
    const [en] = e.dispatch(ben, { type: "busEntry.add", args: { sheet: S, at: { x: 10.16, y: 5.08 } } }).created;
    e.dispatch(ben, { type: "objects.move", args: { uuids: [en!], delta: { x: 0, y: 2.54 } } });
    expect(e.state.sheets[S]!.busEntries[0]!.at).toEqual({ x: 10.16, y: 7.62 });
    e.dispatch(ben, { type: "objects.rotate", args: { uuids: [en!], center: { x: 10.16, y: 7.62 }, ccw: true } });
    // Down-right turned counter-clockwise on screen is up-right (KiCad's R on a bus entry).
    expect(e.state.sheets[S]!.busEntries[0]!.size).toEqual({ x: 2.54, y: -2.54 });
    // Dragging a bus (G): a bus meeting its end stretches to follow.
    const [b3] = e.dispatch(ben, { type: "bus.add", args: { sheet: S, a: { x: 20.32, y: 0 }, b: { x: 20.32, y: 10.16 } } }).created;
    e.dispatch(ben, { type: "objects.drag", args: { uuids: [b1!], delta: { x: 0, y: -2.54 } } });
    expect(e.state.sheets[S]!.buses.find((b) => b.uuid === b3)!.a).toEqual({ x: 20.32, y: -2.54 });
    e.dispatch(ben, { type: "object.delete", args: { uuid: b2! } });
    expect(e.state.sheets[S]!.buses).toHaveLength(2);
    // The T is gone, so is its dot.
    expect(e.state.sheets[S]!.junctions).toEqual([]);
  });

  it("copies and pastes a bus with its entries, wires, bus label and parts: new uuids, same shape, nets as KiCad's (D0043)", () => {
    const e = engine();
    busBetween(e, "D[0..3]", ["D0", "D1", "D2", "D3"]);
    const doc = e.state.sheets[S]!;
    const all = [doc.symbols, doc.wires, doc.buses, doc.busEntries, doc.labels].flat().map((o) => o.uuid!);
    const clip = copyObjects(doc, all, { x: 75, y: 50 }, undefined);
    expect([clip.buses.length, clip.busEntries.length, clip.wires.length, clip.labels.length, clip.symbols.length]).toEqual([1, 8, 8, 9, 2]);
    // Pasted 50.8 mm lower, in one step.
    const { created } = e.dispatch(ben, pasteCommands(clip, S, { x: 75, y: 100.8 }), { why: "paste" });
    const after = e.state.sheets[S]!;
    expect(after.buses).toHaveLength(2);
    expect(after.busEntries).toHaveLength(16);
    expect(created.some((u) => all.includes(u))).toBe(false);
    expect(after.buses[1]).toMatchObject({ a: { x: 76.2, y: 95.25 }, b: { x: 76.2, y: 114.3 } });
    expect(after.busEntries[8]).toMatchObject({ at: { x: 76.2, y: 98.26 }, size: { x: -2.54, y: 2.54 } });
    // The new parts are U3 and U4; local labels of the same name join on one sheet (as in KiCad), so D0 has all four.
    for (let i = 0; i < 4; i++) expect(nodes(e.state, `/D${i}`)).toEqual([`U1.${i + 1}`, `U2.${i + 1}`, `U3.${i + 1}`, `U4.${i + 1}`]);
    expect(computeNetlist(e.state).busNets.get(`/root|${after.buses[1]!.uuid}`)).toEqual(["/D0", "/D1", "/D2", "/D3"]);
    e.undo(ben);
    expect(e.state.sheets[S]!.buses).toHaveLength(1);
  });

  it("a bus pasted under a different bus label carries that label's members (only the bus and entries copied)", () => {
    const e = engine();
    busBetween(e, "D[0..3]", ["D0", "D1", "D2", "D3"]);
    const doc = e.state.sheets[S]!;
    const clip = copyObjects(doc, [...doc.buses, ...doc.busEntries].map((o) => o.uuid!), { x: 0, y: 0 }, undefined);
    expect(clip.labels).toEqual([]);
    e.dispatch(ben, [...pasteCommands(clip, S, { x: 25.4, y: 0 }), { type: "label.add", args: { sheet: S, kind: "local", text: "Q[0..3]", at: { x: 101.6, y: 44.45 } } }]);
    const after = e.state.sheets[S]!;
    expect(busMembersOf(e.state, after, 1)).toEqual(["Q0", "Q1", "Q2", "Q3"]);
  });
});
