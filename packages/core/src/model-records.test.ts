// 3D model records (D0425–D0428): the checks on model geometry, the choice against the policy, KiCad's URLs, and the
// parts policy's v1 → v2 migration (the model3d line).
import { describe, expect, it } from "vitest";
import type { Footprint, FootprintPad } from "./footprints.ts";
import { checkChoice, checkModelGeometry, currentChoice, type FootprintModels, kicadModelFile, kicadModelRef, kicadModelUrl, type Model3dMesh, type Model3dRecord, modelRecordsFile } from "./model-records.ts";
import { DEFAULT_PARTS_POLICY, parsePartsPolicy, partsPolicyAgentsNote } from "./parts-policy.ts";

/** An axis-aligned box as a mesh (8 corners, 12 triangles), model frame: x right, y up, z up. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Model3dMesh {
  const positions = [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1];
  const index = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  return { positions, index };
}
const pad = (number: string, x: number, y: number, w: number, h: number): FootprintPad => ({ number, type: "smd", shape: "roundrect", x, y, w, h, angle: 0, layers: ["F.Cu"], drill: 0, copper: true });
const fp = (pads: FootprintPad[], bounds: Footprint["bounds"]): Footprint => ({ name: "t", description: "", tags: "", attr: ["smd"], pads, graphics: [], bounds });

// KiCad's R_0603_1608Metric, near enough: pads at ±0.825, 0.8 × 0.95; courtyard ±1.48 × ±0.73.
const R0603 = fp([pad("1", -0.825, 0, 0.8, 0.95), pad("2", 0.825, 0, 0.8, 0.95)], { x0: -1.48, y0: -0.73, x1: 1.48, y1: 0.73 });
// A chip resistor: body and two terminals, 1.6 × 0.8 × 0.45.
const resistor = [box(-0.5, -0.4, 0, 0.5, 0.4, 0.45), box(-0.8, -0.4, 0, -0.5, 0.4, 0.45), box(0.5, -0.4, 0, 0.8, 0.4, 0.45)];
const ident = { offset: { x: 0, y: 0, z: 0 }, rotate: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } };

// SOT-23: pin 1 at (-1.1, -0.95), pin 2 (-1.1, 0.95), pin 3 (1.1, 0) in the footprint's y-down frame.
const SOT23 = fp([pad("1", -1.1, -0.95, 1.0, 0.6), pad("2", -1.1, 0.95, 1.0, 0.6), pad("3", 1.1, 0, 1.0, 0.6)], { x0: -1.7, y0: -1.55, x1: 1.7, y1: 1.55 });
// Its model in the model frame (y up): leads under pads 1 and 2 on the left, 3 on the right; body 1.3 × 2.9.
const sot23 = [box(-0.6, -1.45, 0.1, 0.6, 1.45, 1.0), box(-1.3, 0.75, 0, -0.6, 1.15, 0.2), box(-1.3, -1.15, 0, -0.6, -0.75, 0.2), box(0.6, -0.2, 0, 1.3, 0.2, 0.2)];

describe("model checks (D0428)", () => {
  it("a chip resistor model on its footprint passes: box, both pads, pin 1", () => {
    const c = checkModelGeometry(resistor, R0603, "Resistor_SMD:R_0603_1608Metric", { at: "2026-12-01T00:00:00Z" });
    expect(c.ok).toBe(true);
    expect(c.items.map((i) => i.id)).toEqual(["box", "pads", "pin1"]);
    expect(c.box).toEqual({ min: [-0.8, -0.4, 0], max: [0.8, 0.4, 0.45] });
    expect(c.placement).toBe("none");
  });

  it("the same model turned 90° fails the pads (terminals off the pads)", () => {
    const c = checkModelGeometry(resistor, R0603, "R", { placement: { ...ident, rotate: { x: 0, y: 0, z: 90 } } });
    expect(c.ok).toBe(false);
    expect(c.items.find((i) => i.id === "pads")).toMatchObject({ ok: false, detail: expect.stringMatching(/pads 1, 2/) });
    expect(c.placement).toBe("record");
  });

  it("a 1210 model on the 0603 footprint sticks out of the courtyard", () => {
    const big = [box(-1.6, -1.25, 0, 1.6, 1.25, 0.55)];
    const c = checkModelGeometry(big, R0603, "R");
    expect(c.items.find((i) => i.id === "box")).toMatchObject({ ok: false, detail: expect.stringMatching(/sticks out by 0\.52 mm/) });
  });

  it("SOT-23: right way passes, turned 180° fails pin 1", () => {
    expect(checkModelGeometry(sot23, SOT23, "SOT-23").ok).toBe(true);
    const c = checkModelGeometry(sot23, SOT23, "SOT-23", { placement: { ...ident, rotate: { x: 0, y: 0, z: 180 } } });
    expect(c.ok).toBe(false);
    expect(c.items.find((i) => i.id === "pin1")).toMatchObject({ ok: false });
  });

  it("the footprint's own (model …) line places the model (KiCad's offset / rotate)", () => {
    const turned = { ...R0603, models: [{ path: "x.step", ...ident, rotate: { x: 0, y: 0, z: 90 } }] };
    const c = checkModelGeometry(resistor, turned, "R");
    expect(c.placement).toBe("footprint");
    expect(c.ok).toBe(false);
  });

  it("datasheet dimensions: inside the range passes, outside fails with the page", () => {
    const c = checkModelGeometry(resistor, R0603, "R", { dimensions: [{ along: "x", what: "L", min: 1.5, max: 1.7, page: 3 }, { along: "z", what: "H", min: 0.5, max: 0.6, page: 3, figure: "Fig. 2" }] });
    expect(c.items.find((i) => i.id === "dim:L")?.ok).toBe(true);
    expect(c.items.find((i) => i.id === "dim:H")).toMatchObject({ ok: false, detail: "H (z, datasheet p3 Fig. 2): model 0.45 mm, datasheet 0.5–0.6 mm: out of range" });
    expect(c.ok).toBe(false);
  });

  it("no geometry fails", () => {
    expect(checkModelGeometry([], R0603, "R").ok).toBe(false);
  });
});

describe("KiCad's library (D0426)", () => {
  it("names from a footprint id or a model path, the raw URL at 9.0.8, the workspace file", () => {
    expect(kicadModelRef({ footprint: "LED_SMD:LED_0603_1608Metric" })).toEqual({ library: "LED_SMD", name: "LED_0603_1608Metric" });
    expect(kicadModelRef({ path: "${KICAD9_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0603_1608Metric.wrl" })).toEqual({ library: "Resistor_SMD", name: "R_0603_1608Metric" });
    expect(kicadModelUrl("Resistor_SMD", "R_0603_1608Metric")).toBe("https://gitlab.com/kicad/libraries/kicad-packages3D/-/raw/9.0.8/Resistor_SMD.3dshapes/R_0603_1608Metric.step");
    expect(kicadModelFile("Resistor_SMD", "R_0603_1608Metric")).toBe("common/models3d/files/kicad/9.0.8/Resistor_SMD.3dshapes/R_0603_1608Metric.step");
    expect(modelRecordsFile("Resistor_SMD:R_0603_1608Metric")).toBe("common/models3d/Resistor_SMD/R_0603_1608Metric.models.json");
    expect(() => kicadModelUrl("../etc", "passwd")).toThrow(/can't be used/);
    expect(() => kicadModelRef({ path: "/tmp/thing.step" })).toThrow(/isn't a KiCad library model path/);
  });
});

describe("choosing against the policy (D0427)", () => {
  const rec = (id: string, kind: Model3dRecord["source"]["kind"], ok: boolean, status: Model3dRecord["status"] = "candidate"): Model3dRecord => ({
    id, name: `${id}.step`, file: `common/models3d/files/${id}.step`, sha256: id, bytes: 1, format: "step", source: { kind }, fetchedAt: "2026-12-01", fetchedBy: "t", status,
    check: { at: "2026-12-01", ok, box: { min: [0, 0, 0], max: [1, 1, 1] }, items: [], footprint: "A:B", placement: "none" },
    provenance: { origin: "ai", verification: { level: "unverified", by: null, date: null } },
  });
  const f: FootprintModels = { modelRecordsSchemaVersion: 1, footprint: "A:B", models: [rec("m", "manufacturer", true), rec("k", "kicad", true), rec("bad", "easyeda", false, "rejected")], choices: [] };
  const order = DEFAULT_PARTS_POLICY.model3d.order;

  it("the policy's first passing source needs no reason to differ; a later one does", () => {
    expect(checkChoice(f, "m", order).differs).toBeUndefined();
    expect(() => checkChoice(f, "k", order)).toThrow(/puts manufacturer before kicad/);
    expect(checkChoice(f, "k", order, "the maker's STEP has no colours").differs?.preferred.id).toBe("m");
  });

  it("a rejected model can't be chosen", () => {
    expect(() => checkChoice(f, "bad", order, "x")).toThrow(/was rejected/);
  });

  it("a part's own choice wins over the footprint's", () => {
    const g: FootprintModels = { ...f, choices: [{ model: "m", by: "a", at: "1", origin: "ai", reason: "r", policyOrder: [] }, { model: "k", mpn: "LTST-C191", by: "a", at: "2", origin: "ai", reason: "r", policyOrder: [] }] };
    expect(currentChoice(g)?.model).toBe("m");
    expect(currentChoice(g, "ltst-c191")?.model).toBe("k");
    expect(currentChoice(g, "other")?.model).toBe("m");
  });
});

describe("parts policy v2: the 3D model line", () => {
  it("default order is Ben's: manufacturer, KiCad, generator, EasyEDA", () => {
    expect(DEFAULT_PARTS_POLICY.model3d.order).toEqual(["manufacturer", "kicad", "zhinu-generator", "easyeda"]);
    expect(partsPolicyAgentsNote(DEFAULT_PARTS_POLICY)).toMatch(/\*\*3D model\*\*[\s\S]*1\. `manufacturer`[\s\S]*2\. `kicad`: KiCad's 3D model library, fetched on demand/);
  });

  it("a v1 file gets the default line; its own lines stay", () => {
    const { model3d: _, ...v1 } = { ...DEFAULT_PARTS_POLICY, partsPolicySchemaVersion: 1, symbol: { order: ["kicad"], crossCheck: [] } };
    const p = parsePartsPolicy(v1);
    expect(p.partsPolicySchemaVersion).toBe(2);
    expect(p.symbol.order).toEqual(["kicad"]);
    expect(p.model3d.order).toEqual(DEFAULT_PARTS_POLICY.model3d.order);
  });
});
