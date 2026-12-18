import { describe, expect, it } from "vitest";
import { bodyColours, colourOf, colourOfFace, featureOfRef, MATERIAL_COLOURS, parseColour, readStepColours, mergeColouredSteps, seedRefOf } from "./colour.ts";
import { write3mf, read3mf } from "./outputs.ts";

const tri = { position: [0, 0, 0, 1, 0, 0, 0, 1, 0], index: [0, 1, 2] } as never;

describe("colours (Niulang D0212–D0214)", () => {
  it("parses names and hex, and a part's colour is its own, else its material's", () => {
    expect(parseColour("Red")).toBe("#d62d20");
    expect(parseColour("#ABC")).toBe("#aabbcc");
    expect(parseColour("1e90ff")).toBe("#1e90ff");
    expect(parseColour("nope")).toBeUndefined();
    expect(colourOf({ colour: "#112233", material: "pla" })).toBe("#112233");
    expect(colourOf({ material: "steel" })).toBe(MATERIAL_COLOURS.steel);
    expect(colourOf({})).toBeUndefined();
  });

  it("3MF: one basematerials group, objects point at their colour; uncoloured objects have none", () => {
    const bytes = write3mf([{ name: "A & B", mesh: tri, colour: "#d62d20" }, { name: "C", mesh: tri }, { name: "D", mesh: tri, colour: "#d62d20" }, { name: "E", mesh: tri, colour: "#00ff00" }], [{ object: 0 }, { object: 1 }, { object: 2 }, { object: 3 }, { object: 0, transform: { rotate: [0, 0, 0, 1], translate: [5, 0, 0] } }]);
    const r = read3mf(bytes);
    expect(r.items).toBe(5);
    expect(r.colours.map((c) => c.colour ?? "none")).toEqual(["#D62D20", "none", "#D62D20", "#00FF00", "#D62D20"]);
    expect(r.triangles).toHaveLength(5);
  });

  it("STEP: merging two parts renumbers, names and styles each; the colour reads back", () => {
    const one = (n: number) => `ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1 = PRODUCT('x', 'x','',(#2));\n#2 = PRODUCT_CONTEXT('',#9,'m');\n#3 = ADVANCED_BREP_SHAPE_REPRESENTATION('',(#4,#5),#6);\n#4 = AXIS2_PLACEMENT_3D('',#7,#8,#8);\n#5 = MANIFOLD_SOLID_BREP('',#${n});\n#6 = ( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT(()) );\n#7 = CARTESIAN_POINT('',(0.,0.,0.));\n#8 = DIRECTION('',(0.,0.,1.));\n#9 = APPLICATION_CONTEXT('a;b');\nENDSEC;\nEND-ISO-10303-21;\n`;
    const text = mergeColouredSteps([{ name: "It's one", step: one(8), colour: "#336699" }, { name: "Two", step: one(8) }, { name: "Three", step: one(8), colour: "#336699" }]);
    expect(text).toMatch(/PRODUCT\('It''s one','It''s one'/);
    expect(text).toContain("#10=PRODUCT('Two','Two'");
    expect(readStepColours(text)).toEqual([{ name: "It's one", colour: "#336699" }, { name: "Three", colour: "#336699" }]);
    // The same colour shares one style chain.
    expect(text.match(/COLOUR_RGB/g)).toHaveLength(1);
  });

  it("review b22: names keep their text: Chinese as ISO 10303-21 \\X2\\ codes (not '??'), and a $ stays a $", () => {
    const one = (n: number) => `ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1 = PRODUCT('x', 'x','',(#2));\n#2 = PRODUCT_CONTEXT('',#9,'m');\n#3 = ADVANCED_BREP_SHAPE_REPRESENTATION('',(#4,#5),#6);\n#4 = AXIS2_PLACEMENT_3D('',#7,#8,#8);\n#5 = MANIFOLD_SOLID_BREP('',#${n});\n#6 = ( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT(()) );\n#7 = CARTESIAN_POINT('',(0.,0.,0.));\n#8 = DIRECTION('',(0.,0.,1.));\n#9 = APPLICATION_CONTEXT('a;b');\nENDSEC;\nEND-ISO-10303-21;\n`;
    const text = mergeColouredSteps([{ name: "底座", step: one(8), colour: "#ff0000" }, { name: "盖", step: one(8), colour: "#00ff00" }, { name: "A$&B", step: one(8), colour: "#0000ff" }]);
    expect(text).toContain("PRODUCT('\\X2\\5E955EA7\\X0\\','\\X2\\5E955EA7\\X0\\'");
    expect(text).toContain("PRODUCT('A$&B','A$&B'");
    expect(text).not.toMatch(/[^\x00-\x7e]/);
    expect(readStepColours(text).map((x) => x.name)).toEqual(["底座", "盖", "A$&B"]);
  });
});

describe("colours on faces, features and bodies (batch 28 e13, Niulang D0227)", () => {
  const features = new Map([
    ["pad", { id: "pad", feature: "pad", colour: "red" }],
    ["pocket", { id: "pocket", feature: "pocket" }],
    ["pat", { id: "pat", feature: "pattern", features: ["pad"] }],
  ]);
  const refs = [
    { id: "ref-pad-end", feature: "pad" }, { id: "ref-pad-side-a", feature: "pad" },
    { id: "ref-pocket-end", feature: "pocket" },
    { id: "ref-pat-2-pad-end", feature: "pat" },
  ];
  const tree = (o: { colour?: string; faceColours?: Record<string, string> } = {}) => ({ features: ["pad", "pocket", "pat"], ...o });

  it("the order: face > feature > body > part > material", () => {
    const red = parseColour("red")!, blue = parseColour("blue")!, green = parseColour("green")!;
    const all = bodyColours({ tree: tree({ colour: "green", faceColours: { "ref-pad-side-a": "#123456" } }), features, refs, table: { colour: "#abcdef", material: "steel" } });
    expect(colourOfFace(["ref-pad-side-a"], all)).toBe("#123456"); // the face's own
    expect(colourOfFace(["ref-pad-end"], all)).toBe(red); // its feature's
    expect(colourOfFace(["ref-pocket-end"], all)).toBe(green); // the body's
    const noBody = bodyColours({ tree: tree(), features, refs, table: { colour: "#abcdef", material: "steel" } });
    expect(colourOfFace(["ref-pocket-end"], noBody)).toBe("#abcdef"); // the part's
    const material = bodyColours({ tree: tree(), features, refs, table: { material: "steel" } });
    expect(colourOfFace(["ref-pocket-end"], material)).toBe(MATERIAL_COLOURS.steel); // the material's
    expect(colourOfFace(["ref-pocket-end"], material, blue)).toBe(blue); // a STEP's own colour over the material's
    expect(colourOfFace(["ref-pocket-end"], noBody, blue)).toBe("#abcdef"); // but under the part's as set
    expect(colourOfFace(["ref-pocket-end"], bodyColours({ tree: tree(), features, refs }))).toBeUndefined(); // the default
  });

  it("a face two features name takes the later one's; a pattern's copy takes its seed's unless it has its own", () => {
    const f2 = new Map(features);
    f2.set("pocket", { id: "pocket", feature: "pocket", colour: "blue" } as never);
    const c = bodyColours({ tree: tree(), features: f2, refs });
    expect(colourOfFace(["ref-pad-end", "ref-pocket-end"], c)).toBe(parseColour("blue"));
    expect(colourOfFace(["ref-pat-2-pad-end"], c)).toBe(parseColour("red"));
    expect(seedRefOf("ref-pat-2-pad-end", "pat")).toBe("ref-pad-end");
    expect(seedRefOf("ref-pad-end", "pat")).toBeUndefined();
    f2.set("pat", { id: "pat", feature: "pattern", features: ["pad"], colour: "white" } as never);
    expect(colourOfFace(["ref-pat-2-pad-end"], bodyColours({ tree: tree(), features: f2, refs }))).toBe(parseColour("white"));
  });

  it("lost refs and words that aren't colours are left out", () => {
    const c = bodyColours({ tree: tree({ colour: "nope", faceColours: { "ref-pad-end": "#00ff00" } }), features, refs: refs.map((r) => (r.id === "ref-pad-end" ? { ...r, lost: true } : r)) });
    expect(c.body).toBeUndefined();
    expect(c.refs.find(([r]) => r === "ref-pad-end")).toBeUndefined();
    expect(featureOfRef({ about: [{ subject: "body:b" }, { subject: "feature:pad" }] })).toBe("pad");
  });

  it("STEP: a STYLED_ITEM per face in the shell's order; a face count that doesn't match leaves the faces unstyled", () => {
    const step = `ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1 = PRODUCT('x','x','',(#2));\n#2 = PRODUCT_CONTEXT('',#9,'m');\n#3 = ADVANCED_BREP_SHAPE_REPRESENTATION('',(#4,#5),#6);\n#4 = AXIS2_PLACEMENT_3D('',#7,#8,#8);\n#5 = MANIFOLD_SOLID_BREP('',#10);\n#6 = ( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT(()) );\n#7 = CARTESIAN_POINT('',(0.,0.,0.));\n#8 = DIRECTION('',(0.,0.,1.));\n#9 = APPLICATION_CONTEXT('a');\n#10 = CLOSED_SHELL('',(#11,#12,#13));\n#11 = ADVANCED_FACE('',(),#7,.T.);\n#12 = ADVANCED_FACE('',(),#7,.T.);\n#13 = ADVANCED_FACE('',(),#7,.T.);\nENDSEC;\nEND-ISO-10303-21;\n`;
    const report: { name: string; faces: number; skipped?: string }[] = [];
    const text = mergeColouredSteps([{ name: "P", step, colour: "#ffffff", faces: ["#ff0000", undefined, "#ffffff"] }], "T", report);
    expect(report).toEqual([{ name: "P", faces: 1 }]);
    expect(text).toMatch(/STYLED_ITEM\('color',\(#\d+\),#11\)/);
    expect(text).not.toMatch(/STYLED_ITEM\('color',\(#\d+\),#12\)/);
    expect(text.match(/COLOUR_RGB/g)).toHaveLength(2);
    const r2: typeof report = [];
    mergeColouredSteps([{ name: "P", step, faces: ["#ff0000"] }], "T", r2);
    expect(r2[0]!.skipped).toMatch(/3 faces in the file, 1 coloured/);
  });

  it("3MF: faces' colours on their triangles (p1), the object's own on the rest", () => {
    const two = { position: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0], index: [0, 1, 2, 1, 3, 2], faces: [{ first: 0, last: 0 }, { first: 1, last: 1 }] } as never;
    const r = read3mf(write3mf([{ name: "A", mesh: two, colour: "#00ff00", faces: ["#ff0000", undefined] }], [{ object: 0 }]));
    expect(r.triangleColours).toEqual(["#FF0000", "#00FF00"]);
    const none = read3mf(write3mf([{ name: "B", mesh: two, faces: [undefined, "#0000ff"] }], [{ object: 0 }]));
    expect(none.triangleColours).toEqual(["#D8C39A", "#0000FF"]);
  });
});
