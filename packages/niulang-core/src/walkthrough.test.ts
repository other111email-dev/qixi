/** A walkthrough of an assembly (batch 46 item 12, Niulang 0260): where parts are shown, what changed since, the camera, the first draft. */
import { describe, expect, it } from "vitest";
import type { AssemblyView, ItemView } from "./api.ts";
import type { NamedRef, Transform, Vec3 } from "./format.ts";
import { add, len, norm, scale, sub } from "./geom.ts";
import type { MateDraftWithId } from "./mates.ts";
import { AssemblyWalkthrough, type Box3, boxInView, draftGroups, draftSteps, readWalkthrough, fitDistance, type PartMark, creditWords, placedAt, sameShape, shapeMark, stepIssues, stepPose, WalkStep, walkthroughBox, walkthroughText } from "./walkthrough.ts";

const prov = { by: "Ben", at: "2026-12-25T00:00:00Z", origin: "human" as const, verified: false };
const at = (x: number, y: number, z: number): Transform => ({ translate: [x, y, z], rotate: [0, 0, 0, 1] });
const plane = (id: string, normal: Vec3, origin: Vec3): NamedRef => ({ id, kind: "named-ref", is: { ref: id }, name: id, aliases: [], body: "b", role: "other", geometry: { type: "plane", origin, normal }, faces: [], provenance: prov });
const axis = (id: string, origin: Vec3): NamedRef => ({ id, kind: "named-ref", is: { ref: id }, name: id, aliases: [], body: "b", role: "mount", geometry: { type: "axis", origin, dir: [0, 0, 1], radius: 1 }, faces: [], provenance: prov });
const part = (id: string, title: string, refs: NamedRef[]): ItemView => ({
  item: { id, kind: "cell", schemaVersion: 2, is: { cell: id }, title, cellKind: "mechanical", children: [] }, dir: `parts/${id}`,
  bodies: [{ body: { id: `${id}-b`, kind: "mechanical-body", schemaVersion: 1, is: { body: `${id}-b` }, title, units: "mm", about: [] }, step: "x.step", refs }],
});
/** A 20 × 20 × 10 box, a 2 mm lid on it, two screws through the lid, and a washer nobody mated. */
const screw = part("screw", "M3 screw", [axis("shank", [0, 0, 0])]);
const view: AssemblyView = {
  assembly: { id: "asm", kind: "assembly", schemaVersion: 1, instances: [] },
  item: { id: "boxed", kind: "cell", schemaVersion: 2, is: { cell: "boxed" }, title: "Boxed", cellKind: "assembly", children: [] },
  instances: [
    { id: "lid", alias: "Lid", transform: at(0, 0, 10), view: part("lid", "Lid", [plane("under", [0, 0, -1], [10, 10, 0]), axis("h1", [5, 5, 0]), axis("h2", [15, 15, 0])]) },
    { id: "box", alias: "Box", transform: at(0, 0, 0), view: part("box", "Box", [plane("rim", [0, 0, 1], [10, 10, 10])]) },
    { id: "s1", alias: "Screw 1", transform: at(5, 5, 8), view: screw },
    { id: "s2", alias: "Screw 2", transform: at(15, 15, 8), view: screw },
    { id: "w", alias: "Washer", transform: at(40, 0, 0), view: part("washer", "Washer", []) },
  ],
  interfaces: [],
};
const boxes: Record<string, Box3> = { box: { min: [0, 0, 0], max: [20, 20, 10] }, lid: { min: [0, 0, 10], max: [20, 20, 12] }, s1: { min: [3, 3, 4], max: [7, 7, 14] }, s2: { min: [13, 13, 4], max: [17, 17, 14] }, w: { min: [37, -3, 0], max: [43, 3, 1] } };
const mate = (id: string, title: string, type: MateDraftWithId["mate"], a: [string, string], b?: [string, string], more: Partial<MateDraftWithId> = {}): MateDraftWithId => ({ id, title, mate: type, a: { instance: a[0], ref: `ref:${a[1]}` }, ...(b ? { b: { instance: b[0], ref: `ref:${b[1]}` } } : {}), ...more });
const mates = [
  mate("g", "Box grounded", "ground", ["box", "rim"]),
  mate("m1", "under ⟷ rim", "coincident", ["lid", "under"], ["box", "rim"]),
  mate("m2", "shank ⟷ h1", "concentric", ["s1", "shank"], ["lid", "h1"]),
  mate("m3", "shank ⟷ h2", "concentric", ["s2", "shank"], ["lid", "h2"]),
  mate("m4", "washer, off", "coincident", ["w", "x"], ["box", "rim"], { suppressed: true }),
];
const step = (s: Partial<WalkStep> & { id: string }): WalkStep => WalkStep.parse({ text: "", ...s });

describe("a first draft from the mates", () => {
  const d = draftSteps(view, mates);
  it("goes from the grounded part outward, equal parts together, what no mate holds last", () => {
    expect(d.map((s) => s.parts)).toEqual([["box"], ["lid"], ["s1", "s2"], ["w"]]);
    expect(d.map((s) => s.title)).toEqual(["Box", "Lid", "M3 screw × 2", "Washer"]);
  });
  it("reads the way a part comes off from its mates, and leaves it blank where they don't say", () => {
    expect(d[1]).toMatchObject({ state: "apart", direction: [0, 0, 1] });
    // The screws' axes run both ways: blank, not the way their middles happen to lie (a pin in a deep cup came off through the floor).
    expect(d[2]).toMatchObject({ state: "apart" });
    expect(d[2]!.direction).toBeUndefined();
    // With a face they sit on, that says it.
    const seat = JSON.parse(JSON.stringify(view)) as AssemblyView;
    seat.instances[0]!.view.bodies[0]!.refs.push(plane("top", [0, 0, 1], [10, 10, 2]));
    seat.instances[2]!.view.bodies[0]!.refs.push(plane("head", [0, 0, -1], [0, 0, 4]));
    expect(draftSteps(seat, [...mates, mate("m5", "head on top", "coincident", ["s1", "head"], ["lid", "top"])]).find((x) => (x.parts as string[]).includes("s1"))!.direction).toEqual([0, 0, 1]);
    expect(d[3]).toMatchObject({ state: "together" });
    expect(d[3]!.direction).toBeUndefined();
  });
  it("says only which mates there are: no tools, torques or distances", () => {
    expect(d[1]!.text).toBe("Mated to Box: under ⟷ rim (coincident).");
    expect(d.every((s) => s.distance === undefined && s.look === undefined)).toBe(true);
    expect(d[3]!.text).toBe("No mate joins it to the parts before.");
  });
  it("a proposed or suppressed mate is no reason for a step; no parts, no steps", () => {
    const only = draftSteps(view, [mates[0]!, { ...mates[1]!, state: "proposed" }]);
    expect(only.map((s) => s.parts)).toEqual([["box"], ["lid"], ["s1"], ["s2"], ["w"]]);
    expect(draftSteps({ ...view, instances: [] }, [])).toEqual([]);
    // Nothing held still: the largest part first.
    expect(draftGroups(view, mates.slice(1), (id) => ({ faces: 6, area: id === "box" ? 9 : 1, print: [] })).base).toEqual(["box"]);
  });
});

describe("where a step shows its parts", () => {
  it("apart along its direction by its distance, else half the assembly's size; together: where they are", () => {
    expect(stepPose(view.instances, boxes, { state: "together", parts: ["lid"] })).toEqual({});
    expect(stepPose(view.instances, boxes, { state: "apart", parts: ["lid"], direction: [0, 0, 2], distance: 30 }).lid!.translate).toEqual([0, 0, 40]);
    const far = stepPose(view.instances, boxes, { state: "apart", parts: ["w"] }).w!;
    // No direction: straight out from the middle, here +x.
    expect(far.translate[0]).toBeGreaterThan(50);
    expect(far.translate.slice(1)).toEqual([0, 0]);
  });
  it("a sub-assembly takes its parts along; a part that is gone moves nothing", () => {
    const inst = [{ id: "sub", alias: "Sub", transform: at(0, 0, 0) }, { id: "sub/a", alias: "A", in: "sub", transform: at(1, 0, 0) }];
    expect(stepPose(inst, {}, { state: "apart", parts: ["sub", "gone"], direction: [1, 0, 0], distance: 5 })).toEqual({ sub: at(5, 0, 0), "sub/a": at(6, 0, 0) });
  });
  it("an exploded view of the assembly; one that is gone: together", () => {
    const ex = { id: "e1", kind: "exploded-view" as const, schemaVersion: 1 as const, assembly: "boxed", title: "Exploded", about: [], steps: [{ id: "s1", instances: ["lid"], direction: [0, 0, 1] as Vec3, distance: 25 }] };
    expect(stepPose(view.instances, boxes, { state: "exploded", parts: [], exploded: "e1" }, [ex]).lid!.translate[2]).toBe(35);
    expect(stepPose(view.instances, boxes, { state: "exploded", parts: [], exploded: "gone" }, [ex])).toEqual({});
  });
  it("what is in place: the steps before, or the step's own list", () => {
    const s = [step({ id: "a", parts: ["box"] }), step({ id: "b", parts: ["lid"] }), step({ id: "c", parts: ["s1"], placed: ["box"] })];
    expect([0, 1, 2].map((k) => placedAt(s, k))).toEqual([[], ["box"], ["box"]]);
  });
});

describe("what changed since a step was written", () => {
  const shape = shapeMark([{ area: 400, centroid: [10, 10, 0] }, { area: 400, centroid: [10, 10, 2] }])!;
  const was: PartMark = { alias: "Lid", item: "lid", title: "Lid", shape, place: at(0, 0, 10) };
  const s = step({ id: "a", parts: ["lid"], was: { lid: was }, mates: [{ id: "m1", title: "under ⟷ rim" }] });
  const kinds = (now: Record<string, PartMark>, more = {}) => stepIssues(s, now, more).map((i) => i.kind);
  it("nothing when nothing did; the last digits of a file saved again are no change", () => {
    expect(kinds({ lid: { ...was, shape: { ...shape, area: shape.area + 0.004 } } }, { mates: [{ id: "m1", title: "x" }] })).toEqual([]);
  });
  it("removed, renamed, another part, another shape, another place, a mate gone or off", () => {
    expect(stepIssues(s, {})[0]!.text).toBe("Lid isn't in the assembly any more.");
    expect(stepIssues(s, { lid: { ...was, alias: "Cover" } })[0]!.text).toBe("Lid is called Cover now.");
    expect(stepIssues(s, { lid: { ...was, item: "plate", title: "Plate" } })[0]!.text).toBe("Lid is another part now: Plate, not Lid.");
    expect(kinds({ lid: { ...was, shape: shapeMark([{ area: 400, centroid: [10, 10, 0] }, { area: 400, centroid: [10, 10, 3] }])! } })).toEqual(["shape"]);
    expect(kinds({ lid: { ...was, place: at(0, 0, 11) } })).toEqual(["moved"]);
    expect(kinds({ lid: was }, { mates: [] })).toEqual(["mate"]);
    expect(kinds({ lid: was }, { mates: [{ id: "m1", title: "x", suppressed: true }] })).toEqual(["mate"]);
  });
  it("a hole moved inside a face the same size shows", () => {
    const hole = (x: number) => shapeMark([{ area: 1000, centroid: [10, 10, 0] }, { area: 30, centroid: [x, 10, 0] }])!;
    expect(sameShape(hole(5), hole(5))).toBe(true);
    expect(sameShape(hole(5), hole(6))).toBe(false);
  });
  it.each([[60, 40, 3], [300, 200, 5], [2000, 1000, 10]])("a small hole on a %s × %s mm plate: moved by half a millimetre or made 0.1 mm wider shows, the last digits don't", (L, H, t) => {
    const plate = (x: number, r = 1.5, e = 0) => {
      const c = Math.PI * r * r, A = L * H - c, at = (z: number): Vec3 => [(L * H * (L / 2) - c * x) / A + e, (L * H * (H / 2) - c * 8) / A, z];
      return shapeMark([{ area: A + e, centroid: at(0) }, { area: A, centroid: at(t) }, { area: L * t, centroid: [L / 2, 0, t / 2] }, { area: L * t, centroid: [L / 2, H, t / 2] }, { area: H * t, centroid: [0, H / 2, t / 2] }, { area: H * t, centroid: [L, H / 2, t / 2] }, { area: 2 * Math.PI * r * t, centroid: [x, 8, t / 2] }])!;
    };
    for (const d of [0.5, 1, 2, 5, 10, L - 20]) expect(sameShape(plate(8), plate(8 + d)), `moved ${d}`).toBe(false);
    for (const x of [1.55, 1.6, 2]) expect(sameShape(plate(8), plate(8, x)), `radius ${x}`).toBe(false);
    expect(sameShape(plate(8), plate(8, 1.5, 1e-4))).toBe(true);
  });
  it("a sub-assembly: other parts in it, or something in it changed", () => {
    const sub: PartMark = { alias: "Sub", item: "sub", shape, inside: ["foot"], place: at(0, 0, 0) }, st = step({ id: "x", parts: ["s"], was: { s: sub } });
    expect(stepIssues(st, { s: sub })).toEqual([]);
    expect(stepIssues(st, { s: { ...sub, inside: ["foot", "plate"] } }).map((i) => i.text)).toEqual(["Sub has other parts in it now."]);
    expect(stepIssues(st, { s: { ...sub, shape: shapeMark([{ area: 400, centroid: [10, 10, 0] }, { area: 400, centroid: [10, 10, 5] }])! } }).map((i) => i.text)).toEqual(["Something in Sub has another shape or place now."]);
  });
  it("an exploded view that is gone", () => {
    expect(stepIssues(step({ id: "x", state: "exploded", exploded: "e1" }), {}, { exploded: [] }).map((i) => i.kind)).toEqual(["view"]);
  });
});

describe("the camera: the whole assembly in view at every step", () => {
  const steps = [step({ id: "a", parts: ["box"] }), step({ id: "b", parts: ["lid"], state: "apart", direction: [0, 0, 1] }), step({ id: "c", parts: ["w"], state: "apart", direction: [1, 0, 0], distance: 80, look: [1, 0.2, 0.1] })];
  const box = walkthroughBox(view.instances, boxes, steps)!;
  it("holds every part at every step", () => {
    expect(box.max[0]).toBe(123);
    expect(box.min).toEqual([0, -3, 0]);
    expect(box.max[2]).toBeGreaterThan(12 + 20);
  });
  it.each([[1.8, "wide"], [1, "square"], [0.35, "a narrow window"], [6, "a low window"]])("aspect %s (%s): every corner inside, and not needlessly far", (aspect) => {
    const c = scale(add(box.min, box.max), 0.5);
    for (const dir of [[0.55, -0.9, 0.75], [1, 0, 0], [0, 0, 1], [0, 0, -1], [-0.2, 0.9, 0.05]] as Vec3[]) {
      const up: Vec3 = Math.abs(norm(dir)[2]) > 0.99 ? [0, 1, 0] : [0, 0, 1];
      const d = fitDistance(box, dir, up, 40, aspect);
      const cam = (k: number) => ({ position: add(c, scale(norm(dir), d * k)), target: c, up });
      expect(boxInView(box, cam(1), 40, aspect)).toBe(true);
      expect(boxInView(box, cam(0.6), 40, aspect)).toBe(false);
      expect(d).toBeLessThan(len(sub(box.max, box.min)) * 12);
    }
  });
});

describe("the stored form and its words", () => {
  const w = AssemblyWalkthrough.parse({ id: "walk-1", kind: "assembly-walkthrough", schemaVersion: 2, order: "explain", title: "Together", assembly: "boxed", proposed: { by: "claude", from: "mates" }, steps: [{ id: "s1", text: "", parts: ["lid"], was: { lid: { alias: "Lid", item: "lid" } }, later: 5 }], later: "kept" });
  it("keeps fields a later version added", () => {
    expect(w).toMatchObject({ later: "kept", steps: [{ later: 5 }] });
    expect(() => AssemblyWalkthrough.parse({ ...w, schemaVersion: 3 })).toThrow();
  });
  it("one of version 1 is read: a draft from the mates builds up, any other is shown as it always was", () => {
    const v1 = { ...w, schemaVersion: 1, order: undefined };
    expect(readWalkthrough(v1).data).toMatchObject({ schemaVersion: 2, order: "explain", steps: [{ parts: ["lid"] }] });
    expect(readWalkthrough({ ...v1, drafted: true }).data!.order).toBe("build");
    // Changed or kept by somebody: theirs, and shown as it was.
    expect(readWalkthrough({ ...v1, drafted: true, writers: [{ by: "Ben", kind: "human" }] }).data!.order).toBe("explain");
    expect(readWalkthrough({ ...v1, drafted: true, writers: [], keptBy: { by: "Ben", at: "2026-12-25T00:00:00Z" } }).data!.order).toBe("explain");
    expect(readWalkthrough({ ...w, schemaVersion: 3 }).success).toBe(false);
  });
  it("whose words they are stays beside who kept them", () => {
    const bot = { by: "test-model", kind: "agent" as const }, me = { by: "Ben", kind: "human" as const }, keptBy = { by: "Ben", at: "2026-12-25T00:00:00Z" };
    expect(creditWords({ writers: [me] })).toBe("By Ben");
    expect(creditWords({ writers: [bot], keptBy })).toBe("By test-model, kept by Ben");
    expect(creditWords({ writers: [bot, me], keptBy })).toBe("By test-model, Ben, kept by Ben");
    expect(creditWords({ writers: [], drafted: true, keptBy })).toBe("Drafted from the mates, kept by Ben");
  });
  it("says it is proposed, what is blank and what changed", () => {
    const t = walkthroughText({ walkthrough: w, issues: [[{ kind: "removed", part: "lid", text: "Lid isn't in the assembly any more." }]], order: [[]], unused: ["box"] });
    expect(t).toMatch(/Proposed from the mates, not checked\. The order follows the mates; it may not be the order to build in\./);
    expect(t).toMatch(/1\. \[s1\] \(no text\)\n {3}About: Lid; together\.\n {3}CHANGED SINCE: Lid isn't/);
    expect(t).toMatch(/In no step: box\.$/);
  });
});
