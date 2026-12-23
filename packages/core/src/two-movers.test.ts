/** Two people move the same part (D0524): `from` makes the later drop land where its sender put it. */
import { describe, expect, it } from "vitest";
import { Engine } from "./engine.ts";
import type { LibSymbol, Project } from "./model.ts";
import type { Actor } from "./provenance.ts";

const ben: Actor = { kind: "human", id: "Ben" }, mei: Actor = { kind: "human", id: "Mei" };
const SHEET = "root.kicad_sch";
const pin = (number: string, y: number, angle: number) => ({ number, name: "~", type: "passive", at: { x: 0, y }, angle, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 }) as LibSymbol["pins"][number];
const res: LibSymbol = { libId: "Device:R", fields: { Reference: "R", Value: "R" }, power: "none", unitCount: 1, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: [pin("1", 3.81, 270), pin("2", -3.81, 90)], graphics: [] };
/** Two resistors side by side, a wire down from the first one's pin 2. */
function start() {
  let t = 0, n = 0;
  const e = new Engine({
    schemaVersion: 30, name: "t", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { [SHEET]: { file: SHEET, uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as unknown as Project, { now: () => `2026-12-22T23:00:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` });
  const place = (x: number) => e.dispatch(ben, { type: "symbol.place", args: { sheet: SHEET, libSymbol: res, at: { x, y: 50.8 }, rotation: 0, fields: {} } }).created[0]!;
  const a = place(50.8), b = place(76.2);
  e.dispatch(ben, { type: "wire.add", args: { sheet: SHEET, a: { x: 50.8, y: 54.61 }, b: { x: 50.8, y: 64.77 } } });
  const doc = () => e.state.sheets[SHEET]!;
  const at = (id: string) => ({ ...doc().symbols.find((s) => s.uuid === id)!.at });
  return { e, a, b, at, doc };
}

describe.each(["objects.move", "objects.drag"] as const)("%s with `from`", (type) => {
  it("the later drop wins instead of both adding up, and undo gives the other's back", () => {
    const { e, a, b, at } = start();
    const from = { [a]: at(a), [b]: at(b) };
    e.dispatch(ben, { type, args: { uuids: [a], delta: { x: 5.08, y: 0 }, from } });
    e.dispatch(mei, { type, args: { uuids: [a, b], delta: { x: 0, y: 2.54 }, from } });
    expect([at(a), at(b)]).toEqual([{ x: 50.8, y: 53.34 }, { x: 76.2, y: 53.34 }]);
    e.undo(mei);
    expect([at(a), at(b)]).toEqual([{ x: 55.88, y: 50.8 }, { x: 76.2, y: 50.8 }]);
  });
  it("where nobody moved anything, it changes nothing; names it doesn't know are left alone", () => {
    const one = start(), two = start();
    one.e.dispatch(ben, { type, args: { uuids: [one.a], delta: { x: 2.54, y: 0 } } });
    two.e.dispatch(ben, { type, args: { uuids: [two.a], delta: { x: 2.54, y: 0 }, from: { [two.a]: two.at(two.a), gone: { x: 1, y: 1 } } } });
    expect(two.doc()).toEqual(one.doc());
  });
});

it("dragged by both: the wire still ends on the pin", () => {
  const { e, a, at, doc } = start();
  const from = { [a]: at(a) };
  e.dispatch(ben, { type: "objects.drag", args: { uuids: [a], delta: { x: 5.08, y: 0 }, from } });
  e.dispatch(mei, { type: "objects.drag", args: { uuids: [a], delta: { x: -5.08, y: 0 }, from } });
  const pinAt = { x: 45.72, y: 54.61 };
  expect(doc().wires.some((w) => [w.a, w.b].some((p) => p.x === pinAt.x && p.y === pinAt.y))).toBe(true);
});
