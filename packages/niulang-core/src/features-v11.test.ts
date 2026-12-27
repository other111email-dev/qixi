/** b22-review-sheet: the feature format's v10 → v11 step (batch 22 K's v10, L's renumbered to v11 at the merge). */
import { describe, expect, it } from "vitest";
import { FEATURE_SCHEMA_VERSION, parseFeature } from "./features.ts";

describe("feature format v11 (K's v10 kept, L's mitre default for older edge flanges)", () => {
  const common = { kind: "feature", title: "F", body: "b" };
  it("K's v10 boundary surfaces, curve continuity and trims by a body read as they are", () => {
    expect(FEATURE_SCHEMA_VERSION).toBe(22); // v21 (batch 44 n4): frames, 0254; v20 (batch 44 n3): snap fits, 0252; v19 (batch 43 m2): made exact from a mesh, 0248; v18 (batch 43 m1b): more on meshes, 0249; v17 (batch 43 m1): meshes, 0247; v12 (batch 27 e14): a base flange's technology; v13 (batch 28 e13): colours; v14 (batch 43 n9): Niulang 0240; v15 (batch 43 n4): tolerances, 0246; v16 (batch 43 n10): 0241
    for (const v of [14, 15]) expect(parseFeature({ ...common, id: "l", schemaVersion: v, feature: "loft", sections: ["a", "b"] })).toEqual(parseFeature({ ...common, id: "l", schemaVersion: FEATURE_SCHEMA_VERSION, feature: "loft", sections: ["a", "b"] }));
    const bnd = parseFeature({ ...common, id: "s", schemaVersion: 10, feature: "boundary", curves: [{ sketch: "a" }, { surface: "f", continuity: "G1" }, { sketch: "c" }], style: "curved" });
    expect(bnd).toMatchObject({ schemaVersion: FEATURE_SCHEMA_VERSION, feature: "boundary", style: "curved", curves: [{ sketch: "a" }, { surface: "f", continuity: "G1" }, { sketch: "c" }] });
    const trim = parseFeature({ ...common, id: "t", schemaVersion: 10, feature: "trim", surface: "s", byBody: "b", keep: "outside" });
    expect(trim).toMatchObject({ schemaVersion: FEATURE_SCHEMA_VERSION, feature: "trim", surface: "s", byBody: "b", keep: "outside" });
    expect((trim as { by?: string }).by).toBeUndefined();
  });
  it("an edge flange from v3–v10 doesn't mitre; one from v11 does unless it says not; an explicit mitre is kept", () => {
    const ef = { ...common, id: "e", feature: "edge-flange", edge: "ref-bf-side-a", length: 10 };
    for (const v of [9, 10]) expect(parseFeature({ ...ef, schemaVersion: v })).toMatchObject({ schemaVersion: FEATURE_SCHEMA_VERSION, mitre: false, bendType: "outside" });
    expect(parseFeature({ ...ef, schemaVersion: 10, mitre: true })).toMatchObject({ mitre: true });
    expect(parseFeature({ ...ef, schemaVersion: 11 })).toMatchObject({ mitre: true });
    // A hem or a jog has no mitre: nothing is added to it.
    expect(parseFeature({ ...common, id: "h", schemaVersion: 11, feature: "hem", edge: "x" })).not.toHaveProperty("mitre");
  });
});
