/**
 * Feature format v2 (Niulang D0031): the whole modelling matrix fits (a direct-edit feature on named faces,
 * a body with history off, a mesh body kind), v1 pads migrate, and the tree logic (D0034) says in words what
 * an order change or a delete would break.
 */
import { describe, expect, it } from "vitest";
import { buildPlan, dependents, insertAt, moveFeature, needs, refOwners, sitsOn } from "./body.ts";
import { parseSketch, rectangleSketch } from "./sketch.ts";
import { BodyTree, Feature, FEATURE_SCHEMA_VERSION, fillTypeNames, nextTypeName, parseBodyTree, parseFeature, reasonWords, treeFromV1 } from "./features.ts";

const prov = { by: "Ben" };
const pad = (id: string, extra: Record<string, unknown> = {}) => Feature.parse({ id, kind: "feature", schemaVersion: FEATURE_SCHEMA_VERSION, feature: "pad", title: id, body: "b", sketch: "s", length: 5, refs: { start: `ref-${id}-start`, end: `ref-${id}-end`, sides: { a: `ref-${id}-side-a` } }, provenance: prov, ...extra });

describe("feature format v3 (Niulang D0098)", () => {
  const v2 = (id: string, feature: string, extra: Record<string, unknown> = {}) => ({ id, kind: "feature", schemaVersion: 2, feature, title: id, body: "b", sketch: "s", length: 5, ...(feature === "fillet" ? { edges: [{ of: "r" }], radius: 1 } : {}), ...extra });

  it("migrates v2: the proposal's reason becomes the first reason; no type name until the loader gives one", () => {
    const f = parseFeature(v2("h1", "pocket", { proposal: { action: "add", by: "claude-opus-5-5", at: "2026-11-27T10:00:00Z", reason: "to save material" } }));
    expect(f).toMatchObject({ schemaVersion: FEATURE_SCHEMA_VERSION, reasons: [{ text: "to save material", by: "claude-opus-5-5", at: "2026-11-27T10:00:00Z", action: "add", proposed: true }] });
    expect(f.typeName).toBeUndefined();
    expect(parseFeature(v2("p", "pad")).reasons).toEqual([]);
    expect(parseBodyTree({ id: "tree-b", kind: "body-tree", schemaVersion: 2, body: "b", features: [] }).schemaVersion).toBe(FEATURE_SCHEMA_VERSION);
  });

  it("gives v2 features type names per type in build order, deleted ones last, keeping names already stored", () => {
    const fs = [v2("c", "pocket"), v2("a", "pad"), v2("b", "pocket", { typeName: "Pocket 1" }), v2("z", "pocket", { deleted: { by: "Ben", at: "t" } }), v2("f", "fillet")].map(parseFeature);
    const named = fillTypeNames(["a", "b", "c", "f"], fs);
    expect(named.map((f) => [f.id, f.typeName])).toEqual([["c", "Pocket 2"], ["a", "Pad 1"], ["b", "Pocket 1"], ["z", "Pocket 3"], ["f", "Fillet 1"]]);
    expect(fillTypeNames(["a"], named)).toEqual(named); // stable on the next read
  });

  it("numbers a new feature one past the highest its type ever used in the body, so a number is never given twice", () => {
    expect(nextTypeName("pocket", [])).toBe("Pocket 1");
    expect(nextTypeName("pocket", [{ feature: "pocket", typeName: "Pocket 1" }, { feature: "pocket", typeName: "Pocket 4" }, { feature: "pad", typeName: "Pad 9" }])).toBe("Pocket 5");
    expect(nextTypeName("direct", [{ feature: "direct", typeName: "Direct edit 2" }])).toBe("Direct edit 3");
  });

  it("says why in words: the first reason, and the latest change's", () => {
    const r = (text: string) => ({ text, by: "Ben", at: "t", action: "edit" as const });
    expect(reasonWords({ reasons: [] })).toBe("");
    expect(reasonWords({ reasons: [r("floss path")] })).toBe("why: floss path");
    expect(reasonWords({ reasons: [r("to save material"), r("deeper"), r("on a midline")] })).toBe("why: to save material; last change: on a midline");
  });
});

describe("feature format v2", () => {
  it("stores and reads back a direct-edit feature on named faces and a body with history off (built in item 15)", () => {
    const direct = { id: "lid-push-1", kind: "feature", schemaVersion: FEATURE_SCHEMA_VERSION, feature: "direct", title: "Push lid", body: "lid", op: "push-pull", faces: ["ref-lid-top"], params: { distance: 2 }, provenance: prov };
    const imported = { id: "lid-step", kind: "feature", schemaVersion: FEATURE_SCHEMA_VERSION, feature: "imported", title: "Lid STEP", body: "lid", step: "products/lid/mechanical/lid.step", stepHash: "abc" };
    const tree = { id: "tree-lid", kind: "body-tree", schemaVersion: FEATURE_SCHEMA_VERSION, body: "lid", bodyKind: "brep", history: false, features: ["lid-step", "lid-push-1"] };
    const back = JSON.parse(JSON.stringify([parseFeature(direct), parseFeature(imported), parseBodyTree(tree)]));
    expect(parseFeature(back[0])).toMatchObject({ feature: "direct", op: "push-pull", faces: ["ref-lid-top"], params: { distance: 2 }, suppressed: false });
    expect(parseFeature(back[1])).toMatchObject({ feature: "imported", step: "products/lid/mechanical/lid.step" });
    expect(parseBodyTree(back[2])).toMatchObject({ bodyKind: "brep", history: false, features: ["lid-step", "lid-push-1"] });
    expect(BodyTree.parse({ ...tree, bodyKind: "mesh" }).bodyKind).toBe("mesh");
    expect(() => parseFeature({ ...direct, faces: [] })).toThrow();
  });

  it("migrates a v1 pad (batch 11): its result moves to a one-feature tree", () => {
    const v1 = { id: "p", kind: "feature", schemaVersion: 1, feature: "pad", title: "Pad 1", body: "b", sketch: "s", length: 20, refs: { sides: {} }, result: { volume: 1, area: 2, faces: 6, edges: 12, vertices: 8, bbox: [[0, 0, 0], [1, 1, 1]], engine: "occt-wasm" } };
    const f = parseFeature(v1);
    expect(f).toMatchObject({ schemaVersion: FEATURE_SCHEMA_VERSION, feature: "pad", length: 20 });
    expect("result" in f).toBe(false);
    expect(treeFromV1("b", ["p"], v1.result as never)).toMatchObject({ id: "tree-b", history: true, features: ["p"], result: { status: "ok", volume: 1, steps: [{ feature: "p", status: "ok" }] } });
    expect(() => parseFeature({ ...v1, schemaVersion: 99 })).toThrow(/isn't known here/);
  });

  it("plans a build: rollback mark, suppressed, proposed removals", () => {
    const fs = new Map([pad("a"), pad("b", { suppressed: true }), pad("c", { proposal: { action: "delete", by: "m", at: "t" } }), pad("d")].map((f) => [f.id, f] as const));
    const tree = BodyTree.parse({ id: "tree-b", kind: "body-tree", schemaVersion: FEATURE_SCHEMA_VERSION, body: "b", features: ["a", "b", "c", "d"], tip: "c" });
    expect(buildPlan(tree, fs).map((p) => p.skip ?? "build")).toEqual(["build", "suppressed", "pending-delete", "rolled-back"]);
    expect(insertAt(tree, "e")).toEqual({ features: ["a", "b", "c", "e", "d"], tip: "e" });
    expect(insertAt({ ...tree, tip: undefined }, "e")).toEqual({ features: ["a", "b", "c", "d", "e"] });
  });

  it("refuses an order or a delete that breaks a dependency, naming it", () => {
    const fillet = Feature.parse({ id: "f", kind: "feature", schemaVersion: FEATURE_SCHEMA_VERSION, feature: "fillet", title: "Round", body: "b", radius: 1, edges: [{ between: ["ref-a-side-a", "ref-b-end"] }], refs: { sides: {}, edges: { e1: "ref-f-e1" } } });
    const chamfer = Feature.parse({ id: "c", kind: "feature", schemaVersion: FEATURE_SCHEMA_VERSION, feature: "chamfer", title: "Edge", body: "b", size: 1, edges: [{ of: "ref-f-e1" }] });
    const order = [pad("a"), pad("b"), fillet, chamfer];
    const owners = refOwners(order);
    expect(moveFeature(order, "f", "a", owners)).toEqual({ error: "Can't move Round there: Round (fillet) uses a face made by b (ref-b-end), so it must come after it." });
    expect(moveFeature(order, "a", "f", owners)).toMatchObject({ error: expect.stringContaining("uses a face made by a") });
    expect(moveFeature(order, "b", undefined, owners)).toEqual({ order: ["b", "a", "f", "c"] });
    expect(dependents(order, "a", owners)).toEqual(["f", "c"]);
  });

  it("knows what a pad sits on (Niulang D0082): a face by its plane, or the face a sketch is attached to", () => {
    const plane = (z: number) => ({ origin: [0, 0, z] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] });
    const sk = new Map([
      rectangleSketch({ id: "s40", width: 40, height: 40, at: [-20, -20], plane: plane(0) }),
      rectangleSketch({ id: "s30", width: 30, height: 30, at: [-15, -15], plane: plane(40) }),
      rectangleSketch({ id: "far", width: 5, height: 5, at: [100, 100], plane: plane(40) }), // in the plane, off the face
      rectangleSketch({ id: "low", width: 5, height: 5, at: [0, 0], plane: plane(20) }), // inside the cube, on no face
      parseSketch({ id: "on", support: { kind: "face", ref: "ref-c30-side-a" }, elements: [{ id: "c", type: "circle", center: [0, 0], radius: 1 }] }),
    ].map((s) => [s.id, s] as const));
    const order = [pad("c40", { sketch: "s40", length: 40 }), pad("c30", { sketch: "s30", length: 30 }), pad("far", { sketch: "far" }), pad("low", { sketch: "low" }), pad("on", { sketch: "on" })];
    const owners = refOwners(order);
    const sits = sitsOn(order, (id) => sk.get(id), owners);
    expect(sits.get("c30")).toEqual([{ feature: "c40", refs: ["ref-c40-end"] }]);
    expect(sits.get("far")).toBeUndefined();
    expect(sits.get("low")).toBeUndefined();
    expect(sits.get("on")).toEqual([{ feature: "c30", refs: ["ref-c30-side-a"] }]);
    expect(needs(order, "on", owners, sits)).toEqual(["c40", "c30"]);
    expect(dependents(order, "c40", owners, sits)).toEqual(["c30", "on"]);
    expect(moveFeature(order, "c30", undefined, owners, sits)).toEqual({ error: "Can't move c30 there: c30 (pad) uses a face made by c40 (ref-c40-end), so it must come after it." });
  });
});

describe("feature format v4 (batch 19 item 2, Niulang D0143)", () => {
  it("reads a v3 feature and body tree as v4 unchanged; a revolve and a groove parse with FreeCAD's defaults", () => {
    const v3 = { id: "p", kind: "feature", schemaVersion: 3, feature: "pad", title: "P", body: "b", sketch: "s", length: 5 };
    expect(parseFeature(v3)).toMatchObject({ schemaVersion: FEATURE_SCHEMA_VERSION, feature: "pad", length: 5 });
    expect(parseBodyTree({ id: "tree-b", kind: "body-tree", schemaVersion: 3, body: "b", features: [] }).schemaVersion).toBe(FEATURE_SCHEMA_VERSION);
    const r = parseFeature({ id: "r", kind: "feature", schemaVersion: 4, feature: "revolve", title: "Shaft", body: "b", sketch: "s", axis: { sketchAxis: "v" } });
    expect(r).toMatchObject({ feature: "revolve", angle: 360, sideType: "one-side", reversed: false });
    expect(parseFeature({ id: "g", kind: "feature", schemaVersion: 4, feature: "groove", title: "G", body: "b", sketch: "s", axis: { element: "axis" }, angle: 90 })).toMatchObject({ feature: "groove", angle: 90, axis: { element: "axis" } });
  });
});
