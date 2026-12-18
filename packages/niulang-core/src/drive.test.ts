import { describe, expect, it } from "vitest";
import type { AssemblyView, ItemView } from "./api.ts";
import { makeDriver, sweepDrive } from "./drive.ts";
import type { NamedRef, Transform } from "./format.ts";
import { applyDir } from "./geom.ts";
import { type MateDraftWithId, proposeMate, solveMates } from "./mates.ts";

// A test hinge (batch 16 item 2): two 40 × 20 × 2 plates on a pin at the origin. Plate A is grounded; plate B
// sits on top of it (its bottom on A's top), concentric on the pin, and an angle mate between their end faces
// (the face at x = 40, normal +x) sets how far it's open.
const prov = { by: "Ben", at: "2026-11-27T00:00:00Z", origin: "human" as const, verified: false };
const ref = (body: string, id: string, name: string, geometry: NamedRef["geometry"]): NamedRef => ({ id, kind: "named-ref", is: { ref: id }, name, aliases: [], body, role: "other", geometry, faces: [], provenance: prov });
function plate(id: string, title: string): ItemView {
  return {
    item: { id, kind: "cell", schemaVersion: 2, is: { cell: id }, title, cellKind: "mechanical", children: [] },
    dir: `products/${id}`,
    bodies: [{
      body: { id: `${id}-body`, kind: "mechanical-body", schemaVersion: 1, is: { body: `${id}-body` }, title, units: "mm", about: [] },
      step: "x.step",
      refs: [
        ref(`${id}-body`, `${id}-pin`, "Pin hole", { type: "axis", origin: [0, 0, 0], dir: [0, 0, 1], radius: 2 }),
        ref(`${id}-body`, `${id}-top`, "Top", { type: "plane", origin: [20, 0, 2], normal: [0, 0, 1] }),
        ref(`${id}-body`, `${id}-bottom`, "Bottom", { type: "plane", origin: [20, 0, 0], normal: [0, 0, -1] }),
        ref(`${id}-body`, `${id}-end`, "End", { type: "plane", origin: [40, 0, 1], normal: [1, 0, 0] }),
      ],
    }],
  };
}
const turnZ = (deg: number): Transform["rotate"] => [0, 0, Math.sin((deg * Math.PI) / 360), Math.cos((deg * Math.PI) / 360)];
function hinge(bAt: Transform): AssemblyView {
  return {
    assembly: { id: "asm-hinge", kind: "assembly", schemaVersion: 1, instances: [] },
    item: { id: "hinge", kind: "cell", schemaVersion: 2, is: { cell: "hinge" }, title: "Hinge", cellKind: "assembly", children: [] },
    instances: [
      { id: "a", alias: "Plate A", transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] }, view: plate("plate-a", "Plate A") },
      { id: "b", alias: "Plate B", transform: bAt, view: plate("plate-b", "Plate B") },
    ],
    interfaces: [],
  };
}
const MATES = (angle: number): MateDraftWithId[] => [
  { id: "g", mate: "ground", title: "Plate A grounded", a: { instance: "a", ref: "ref:plate-a-pin" } },
  { id: "pin", mate: "concentric", title: "Pin", a: { instance: "b", ref: "ref:plate-b-pin" }, b: { instance: "a", ref: "ref:plate-a-pin" } },
  { id: "face", mate: "coincident", title: "B on A", a: { instance: "b", ref: "ref:plate-b-bottom" }, b: { instance: "a", ref: "ref:plate-a-top" } },
  { id: "open", mate: "angle", title: "Hinge", a: { instance: "b", ref: "ref:plate-b-end" }, b: { instance: "a", ref: "ref:plate-a-end" }, angle },
];
/** Where plate B's end points, as an angle about z from A's (+x). */
const opening = (t: Transform) => {
  const d = applyDir(t, [1, 0, 0]);
  return (Math.atan2(d[1], d[0]) * 180) / Math.PI;
};
const placed = (deg: number): Transform => ({ translate: [0, 0, 2], rotate: turnZ(deg) });

describe("drive a joint (Niulang D0088)", () => {
  it("a hinge's angle mate reads as its angle now, and the slider's frame at 50° turns plate B there", () => {
    const v = hinge(placed(30));
    expect(solveMates(v, MATES(30)).status).toBe("placed");
    const d = makeDriver(v, MATES(30), { mate: "open" });
    expect(d.info.kind).toBe("angle");
    expect(d.info.alias).toBe("Plate B");
    expect(d.info.value).toBeCloseTo(30, 6);
    expect([d.info.min, d.info.max, d.info.limits]).toEqual([0, 180, "default"]);
    const f = d.at(50);
    expect(f.holds).toBe(true);
    expect(opening(f.transforms.b!)).toBeCloseTo(50, 3);
    for (let k = 0; k < 3; k++) expect(f.transforms.b!.translate[k]).toBeCloseTo(placed(0).translate[k]!, 4);
    expect(f.transforms.a).toEqual({ translate: [0, 0, 0], rotate: [0, 0, 0, 1] });
  });

  it("a sweep from 0° to 360° is continuous: even steps, no jump or flip at 180°", () => {
    const v = hinge(placed(30));
    const s = sweepDrive(v, MATES(30), { mate: "open" }, { from: 0, to: 360, steps: 72 });
    expect(s.frames).toHaveLength(73);
    expect(s.steps.every((x) => x.holds)).toBe(true);
    // Every step turns plate B by 5° (360/72), never more: no jump between solutions.
    for (const st of s.steps.slice(1)) {
      const b = st.moved.find((m) => m.instance === "b")!;
      expect(b.deg).toBeCloseTo(5, 2);
      expect(b.mm).toBeLessThan(1e-3); // it turns about its own origin, the pin
    }
    // The opening angle follows the value all the way round, through 180° (where cos θ has no slope).
    s.frames.forEach((fr) => {
      const want = ((fr.value + 180) % 360) - 180;
      const got = opening(fr.transforms.b!);
      expect(Math.abs(((got - want + 540) % 360) - 180)).toBeLessThan(0.01);
    });
    expect(s.maxStepDeg).toBeCloseTo(5, 2);
    expect(s.text).toMatch(/Drove Hinge angle from 0° to 360° in 72 steps \(\d+\.\d+ ms a frame\)/);
    expect(s.text).toMatch(/Every mate held at every step/);
    // Two parts: fast enough for every frame (a generous bound for a loaded test machine).
    expect(s.msPerFrame).toBeLessThan(50);
  });

  it("drives a free movement when there is no angle mate: plate B turns about the pin, and back", () => {
    const v = hinge(placed(10));
    const mates = MATES(0).filter((m) => m.id !== "open");
    const d = makeDriver(v, mates, { instance: "Plate B" });
    expect(d.info.kind).toBe("turn");
    expect(d.info.label).toBe("Plate B: turn about Pin hole's axis");
    expect(d.info.value).toBe(0);
    const f = d.at(-45);
    expect(f.holds).toBe(true);
    expect(Math.abs(opening(f.transforms.b!) - 10 + 45) % 360).toBeLessThan(0.01);
    const back = d.at(0, f);
    expect(opening(back.transforms.b!)).toBeCloseTo(10, 3);
  });

  it("drives a distance mate's gap, and says what can't be driven", () => {
    const v = hinge(placed(30));
    const mates = MATES(30).map((m) => (m.id === "face" ? { ...m, mate: "distance" as const, offset: 0 } : m));
    const d = makeDriver(v, mates, { mate: "B on A" }, { min: 0, max: 10 });
    expect([d.info.kind, d.info.unit, d.info.limits]).toEqual(["distance", "mm", "given"]);
    const f = d.at(4);
    expect(f.holds).toBe(true);
    expect(f.transforms.b!.translate[2]).toBeCloseTo(6, 4);
    expect(() => makeDriver(v, MATES(30), { mate: "Pin" })).toThrow(/concentric mate: only an angle or distance mate/);
    expect(() => makeDriver(v, MATES(30), { instance: "b" })).toThrow(/Plate B has no free movement to drive/);
  });
});

// Batch 17 item 2 (Niulang D0118): the cos rule has no slope at 0° and 180°, so a hinge kept at exactly 0° read
// as still free, and an angle mate couldn't be added while the faces are parallel.
describe("angle mates at 0° and between parallel faces (Niulang D0118)", () => {
  it("a hinge mated at exactly 0° is fully placed, not still free; 180° too", () => {
    for (const deg of [0, 180]) {
      const s = solveMates(hinge(placed(deg)), MATES(deg));
      expect(s.status, `${deg}°: ${s.text}`).toBe("placed");
      expect(s.free).toEqual([]);
      expect(s.checks.every((c) => c.holds)).toBe(true);
    }
  });

  it("an angle mate at 0° turns a part that is 20° off back to parallel, and says it missed while it does", () => {
    const s = solveMates(hinge(placed(20)), MATES(0));
    expect(s.status).toBe("placed");
    expect(Math.abs(opening(s.transforms.b!))).toBeLessThan(1e-3);
  });

  it("an angle mate's miss is its angle (the cos row understates it near 0°)", () => {
    // Hold B at 3° with a ground-like mate set, then check the 0° angle mate against it: it misses by 3°, not 0.01°.
    const v = hinge(placed(3));
    const s = solveMates(v, MATES(0), { maxIterations: 0 });
    const open = s.checks.find((c) => c.mate === "open")!;
    expect(open.missDeg).toBeCloseTo(3, 3);
    expect(open.holds).toBe(false);
  });

  it("parallel faces offer an angle reading at the angle they make now (0°), and it can be driven", () => {
    const v = hinge(placed(0));
    const kept = MATES(0).filter((m) => m.id !== "open");
    const p = proposeMate(v, kept, { instance: "b", ref: "ref:plate-b-end" }, { instance: "a", ref: "ref:plate-a-end" }, { mate: "angle" });
    expect(p.mate.mate).toBe("angle");
    expect(p.mate.angle).toBe(0);
    expect(p.readings.map((r) => r.mate.mate)).toContain("angle");
    expect(p.solve.status).toBe("placed");
    const d = makeDriver(v, [...kept, { ...p.mate, id: "open" }], { mate: "open" });
    expect(d.info.value).toBeCloseTo(0, 4);
    expect(opening(d.at(40).transforms.b!)).toBeCloseTo(40, 2);
  });
});
