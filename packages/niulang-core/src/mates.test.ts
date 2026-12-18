import { describe, expect, it } from "vitest";
import type { AssemblyView, ItemView } from "./api.ts";
import { fitCheck } from "./fit.ts";
import type { Interface, NamedRef, Transform, Vec3 } from "./format.ts";
import { applyPoint } from "./geom.ts";
import { formatSolve, hitTest, interfaceFor, type MateDraftWithId, mateReadings, proposeMate, solveMates, suggestMates, withTransforms } from "./mates.ts";

// The fit test's world (fit.test.ts): a 40 × 30 board with corner holes on four 5 mm standoffs in a box;
// placed, the board's transform is (2, 32, 5). Here it starts somewhere else and the mates bring it there.
const prov = { by: "Ben", at: "2026-11-26T00:00:00Z", origin: "human" as const, verified: false };
const HOLES: [string, [number, number]][] = [["H1", [3, 3]], ["H2", [37, 3]], ["H3", [37, 27]], ["H4", [3, 27]]];
const PLACED: Vec3 = [2, 32, 5];
const ref = (id: string, name: string, role: NamedRef["role"], geometry: NamedRef["geometry"]): NamedRef => ({ id, kind: "named-ref", is: { ref: id }, name, aliases: [], body: "base", role, geometry, faces: [], provenance: prov });

function world(board: Transform): AssemblyView {
  const standoffs = HOLES.map(([, [x, y]], i) => ref(`s${i + 1}`, `Standoff ${i + 1}`, "mount", { type: "axis", origin: [x + 2, -y + 32, 5], dir: [0, 0, 1], radius: 2.5 }));
  const walls = [ref("wl", "Inner wall left", "clearance-face", { type: "plane", origin: [0, 10, 10], normal: [1, 0, 0] }), ref("lid", "Lid inner face", "clearance-face", { type: "plane", origin: [22, 17, 30], normal: [0, 0, -1] })];
  const pcb: ItemView = {
    item: { id: "pcb", kind: "cell", schemaVersion: 2, is: { cell: "pcb" }, title: "Test board", cellKind: "board", children: [] },
    dir: "products/pcb",
    bodies: [],
    board: { holes: HOLES.map(([r, at]) => ({ ref: r, at, diameter: 3.2 })), outline: [[[0, 0], [40, 0], [40, 30], [0, 30]]], thickness: 1.6, heights: [{ ref: "U1", at: [20, 15], height: 10, source: "claim" }] },
  };
  const box: ItemView = {
    item: { id: "box", kind: "cell", schemaVersion: 2, is: { cell: "box" }, title: "Test box", cellKind: "mechanical", children: [] },
    dir: "products/box",
    bodies: [{ body: { id: "base", kind: "mechanical-body", schemaVersion: 1, is: { body: "base" }, title: "Base", units: "mm", about: [] }, step: "x.step", refs: [...standoffs, ...walls] }],
  };
  const interfaces: Interface[] = HOLES.map(([h], i) => ({ id: `if-${h}`, kind: "interface", interface: "mounting", title: `${h} on Standoff ${i + 1}`, sides: [{ side: "board", item: "pcb", ref: h }, { side: "mechanical", item: "box", namedRef: `s${i + 1}` }], tolerance: 0.2, about: [], provenance: prov }));
  return {
    assembly: { id: "asm", kind: "assembly", schemaVersion: 1, instances: [] },
    item: { id: "asm-item", kind: "cell", schemaVersion: 2, is: { cell: "asm-item" }, title: "Board in box", cellKind: "assembly", children: [] },
    instances: [
      { id: "b", alias: "board", transform: board, view: pcb },
      { id: "e", alias: "box", transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] }, view: box },
    ],
    interfaces,
  };
}

// Floating 20 mm up, 7 mm and 4 mm off, turned 12° about z and tilted 3° about x.
const q = (ax: Vec3, deg: number): [number, number, number, number] => { const h = (deg * Math.PI) / 360; return [ax[0] * Math.sin(h), ax[1] * Math.sin(h), ax[2] * Math.sin(h), Math.cos(h)]; };
const mul = (a: number[], b: number[]): [number, number, number, number] => [a[3]! * b[0]! + a[0]! * b[3]! + a[1]! * b[2]! - a[2]! * b[1]!, a[3]! * b[1]! - a[0]! * b[2]! + a[1]! * b[3]! + a[2]! * b[0]!, a[3]! * b[2]! + a[0]! * b[1]! - a[1]! * b[0]! + a[2]! * b[3]!, a[3]! * b[3]! - a[0]! * b[0]! - a[1]! * b[1]! - a[2]! * b[2]!];
const OFF: Transform = { translate: [9, 28, 25], rotate: mul(q([0, 0, 1], 12), q([1, 0, 0], 3)) };

let n = 0;
const withId = (m: Omit<MateDraftWithId, "id">): MateDraftWithId => ({ ...m, id: `m${++n}` });

describe("mates (Niulang D0039–D0041)", () => {
  it("places the board from scratch by two concentric holes and the bottom on a standoff top, then it fits", () => {
    const v = world(OFF);
    const m1 = withId(proposeMate(v, [], { instance: "b", ref: "hole:H1" }, { instance: "e", ref: "ref:s1" }).mate);
    expect(m1.mate).toBe("concentric");
    expect(m1.flip).toBe(false);
    let s = solveMates(v, [m1]);
    expect(s.status).toBe("under");
    expect(s.free[0]!.movements.sort()).toEqual(["slide along z", "turn about H1's axis"]);
    const m2 = withId(proposeMate(v, [m1], { instance: "b", ref: "hole:H3" }, { instance: "e", ref: "ref:s3" }).mate);
    s = solveMates(v, [m1, m2]);
    expect(s.free[0]!.movements).toEqual(["slide along z"]);
    // The third: the arrow from the board's bottom onto Standoff 2's top; there's a gap, so it asks.
    const p3 = proposeMate(withTransforms(v, s.transforms), [m1, m2], { instance: "b", ref: "face:bottom" }, { instance: "e", ref: "ref:s2#end" });
    expect(p3.mate.mate).toBe("coincident");
    expect(p3.question).toMatch(/Flush, or keep the .* mm gap\?/);
    expect(p3.readings.map((r) => r.mate.mate)).toEqual(["coincident", "distance", "angle"]);
    s = solveMates(v, [m1, m2, withId(p3.mate)]);
    expect(s.status).toBe("placed");
    expect(s.text).toMatch(/Fully placed: board on box, 0 free movements/);
    const t = s.transforms.b!;
    for (let k = 0; k < 3; k++) expect(t.translate[k]).toBeCloseTo(PLACED[k]!, 4);
    expect(Math.abs(t.rotate[3])).toBeCloseTo(1, 6);
    expect(s.transforms.e!.translate).toEqual([0, 0, 0]);
    const fit = fitCheck(withTransforms(v, s.transforms));
    expect(fit.ok).toBe(true);
    expect(fit.findings.filter((f) => f.check === "mounting").every((f) => f.level === "ok")).toBe(true);
    // suggestMates sees nothing left, and says H2 and H4 line up.
    expect(suggestMates(withTransforms(v, s.transforms), [m1, m2, withId(p3.mate)]).text).toMatch(/H2 is 0\.00 mm off Standoff 2: lines up/);
  });

  it("suggests the rest with reasons: two holes from the interfaces, then the height", () => {
    const v = world(OFF);
    const s0 = suggestMates(v, []);
    expect(s0.suggestions.map((x) => x.mate.title)).toEqual(["H1 ⟷ Standoff 1", "H2 ⟷ Standoff 2"]);
    expect(s0.suggestions[0]!.reason).toMatch(/Interface H1 on Standoff 1 says/);
    const kept = s0.suggestions.map((x) => withId(x.mate));
    const s1 = suggestMates(v, kept);
    expect(s1.suggestions).toHaveLength(1);
    expect(s1.suggestions[0]!.mate.title).toBe("board bottom ⟷ Standoff 1 · top");
    expect(s1.suggestions[0]!.reason).toMatch(/fixes the height/);
    expect(solveMates(v, [...kept, withId(s1.suggestions[0]!.mate)]).status).toBe("placed");
    expect(interfaceFor(v, kept[0]!)).toBe("if-H1");
  });

  it("says what conflicts: a 1 mm gap and flush at once", () => {
    const v = world(OFF);
    const ms = [
      withId({ title: "H1 ⟷ Standoff 1", mate: "concentric", a: { instance: "b", ref: "hole:H1" }, b: { instance: "e", ref: "ref:s1" } }),
      withId({ title: "bottom flush", mate: "coincident", a: { instance: "b", ref: "face:bottom" }, b: { instance: "e", ref: "ref:s1#end" } }),
      withId({ title: "bottom 1 mm up", mate: "distance", offset: 1, a: { instance: "b", ref: "face:bottom" }, b: { instance: "e", ref: "ref:s2#end" } }),
    ];
    const s = solveMates(v, ms);
    expect(s.status).toBe("over");
    expect(s.text).toMatch(/Over-constrained: .*bottom flush misses by 0\.50 mm/);
    expect(formatSolve(s, ms.map((m) => ({ ...m, state: "kept", suppressed: false, flip: false, offset: m.offset ?? 0 })))).toMatch(/MISSES/);
  });

  it("flip: faces the same way, and an upside-down board's hole goes the other way round", () => {
    const v = world({ translate: [2, 32, 30], rotate: q([1, 0, 0], 180) });
    const r = mateReadings(v, { instance: "b", ref: "hole:H1" }, { instance: "e", ref: "ref:s1" });
    expect(r.readings[0]!.mate.flip).toBe(true);
    const f = mateReadings(v, { instance: "b", ref: "face:top" }, { instance: "e", ref: "ref:s1#end" });
    expect(f.readings[0]!.mate.flip).toBe(false); // top face points down now, standoff top up: against each other
  });

  it("hit-tests arrow ends to named ends, in code, and says when nothing is named there", () => {
    const v = world({ translate: PLACED, rotate: [0, 0, 0, 1] });
    const holeTop = applyPoint(v.instances[0]!.transform, [3.4, -3, 1.6]);
    expect(hitTest(v, holeTop, "b").candidates[0]!.end).toEqual({ instance: "b", ref: "hole:H1" });
    const bottom = applyPoint(v.instances[0]!.transform, [20, -15, 0]);
    expect(hitTest(v, bottom, "b").candidates.map((c) => c.end.ref)).toEqual(["face:bottom", "face:top"]);
    expect(hitTest(v, [6, 28, 5], "e").candidates.map((c) => c.end.ref)).toEqual(["ref:s1#end", "ref:s1"]);
    expect(hitTest(v, [5 + 2.5, 29, 3], "e").candidates[0]!.end.ref).toBe("ref:s1"); // on the standoff's side
    expect(hitTest(v, [20, 20, 2], "e").text).toMatch(/Nothing named at/);
  });

  it("refuses an axis onto a face, in words", () => {
    const v = world(OFF);
    expect(() => mateReadings(v, { instance: "b", ref: "hole:H1" }, { instance: "e", ref: "ref:s1#end" })).toThrow(/H1 is an axis and Standoff 1 · top a face/);
  });
});
