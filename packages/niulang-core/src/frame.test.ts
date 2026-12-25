/** Frames laid out along sketches' lines (Niulang 0254): lengths and angles counted by hand, places no two bars share. */
import { frameProfile } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { partsCsv } from "./bom.ts";
import { FEATURE_SCHEMA_VERSION, parseFeature, sketchesUsed } from "./features.ts";
import { cutWords, type FrameCorner, framePieces, layoutFrame } from "./frame.ts";
import { fieldKind } from "./params.ts";
import { parseSketch, type Sketch } from "./sketch.ts";

const line = (id: string, from: [number, number], to: [number, number], construction = false) => ({ id, type: "line", from, to, ...(construction ? { construction } : {}) });
const sk = (id: string, elements: object[], plane = { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }): Sketch => parseSketch({ id, kind: "sketch", schemaVersion: 1, title: id, plane, elements });
/** A table: a 1000 × 600 rectangle of lines 700 up and four legs down from its corners. */
const L = 1000, W = 600, H = 700;
const table = [
  sk("top", [line("front", [0, 0], [L, 0]), line("right", [L, 0], [L, W]), line("back", [L, W], [0, W]), line("left", [0, W], [0, 0])], { origin: [0, 0, H], normal: [0, 0, 1], xDir: [1, 0, 0] }),
  ...[0, W].map((y) => sk(y ? "legs-back" : "legs-front", [line("l", [0, 0], [0, H]), line("r", [L, 0], [L, H])], { origin: [0, y, 0], normal: [0, -1, 0], xDir: [1, 0, 0] })),
];
const cuts = (cell: string, corner: FrameCorner, sketches: Sketch[], more: { turn?: number; swap?: boolean; size?: string } = {}) => {
  const { size, ...o } = more;
  return layoutFrame({ section: frameProfile(cell, size).row.section, corner, ...o }, sketches);
};
const words = (l: { cuts: Parameters<typeof cutWords>[0][] }) => l.cuts.map(cutWords);

describe("a table frame of eight bars", () => {
  // 40 mm square: a rail's middle runs corner to corner, a leg's stops 20 mm under the rails' middle.
  it("mitred: the rails reach the outside corners, the legs stop under them", () => {
    const l = cuts("SquareTube", "mitre", table);
    expect(l.members).toHaveLength(8);
    expect(words(l)).toEqual(["2 × 1040 mm, 45° / 45°", "4 × 680 mm, square", "2 × 640 mm, 45° / 45°"]);
    expect(l.notes).toEqual([]);
    expect(l.members.map((m) => m.id)).toContain("legs-front-l");
  });
  it("butted: two rails run through, the other two fit between them; swapped, the others do", () => {
    expect(words(cuts("SquareTube", "butt", table))).toEqual(["2 × 1040 mm, square", "4 × 680 mm, square", "2 × 560 mm, square"]);
    expect(words(cuts("SquareTube", "butt", table, { swap: true }))).toEqual(["2 × 960 mm, square", "4 × 680 mm, square", "2 × 640 mm, square"]);
  });
  it("open: every bar stops 20 mm short of every corner", () => {
    expect(words(cuts("TSlotProfile", "open", table))).toEqual(["2 × 960 mm, square", "4 × 680 mm, square", "2 × 560 mm, square"]);
  });
  it("no two bars share space, whatever the profile, corner and turn", () => {
    for (const cell of ["SquareTube", "RectangularTube", "AngleBar", "TSlotProfile"]) for (const corner of ["mitre", "butt", "open"] as const) for (const turn of [0, 90]) expect(cuts(cell, corner, table, { turn }).notes, `${cell} ${corner} ${turn}`).toEqual([]);
  });
  it("a rectangular tube turned a quarter stands on its narrow side: 60 × 40 leaves the legs 30 mm short", () => {
    expect(words(cuts("RectangularTube", "mitre", table))).toEqual(["2 × 1060 mm, 45° / 45°", "4 × 680 mm, square", "2 × 660 mm, 45° / 45°"]);
    expect(words(cuts("RectangularTube", "mitre", table, { turn: 90 }))).toEqual(["2 × 1040 mm, 45° / 45°", "4 × 670 mm, square", "2 × 640 mm, 45° / 45°"]);
  });
});

describe("corners and pieces", () => {
  const right = [sk("tri", [line("a", [0, 0], [500, 0]), line("b", [500, 0], [0, 500]), line("c", [0, 500], [0, 0])])];
  it("a right-angled triangle, mitred: 67.5° at the sharp corners, tips as trigonometry has them", () => {
    const l = cuts("SquareTube", "mitre", right);
    // Tip past the line's end: 20 mm × cot(half the corner). 45° corner: 48.284, 90°: 20.
    const sharp = 20 / Math.tan(Math.PI / 8);
    expect(l.cuts[0]).toMatchObject({ count: 1, angles: [67.5, 67.5] });
    expect(l.cuts[0]!.length).toBeCloseTo(500 * Math.SQRT2 + 2 * sharp, 2);
    // The two short sides are one piece turned over: mirror images of each other lie on themselves in a square tube.
    expect(l.cuts[1]).toMatchObject({ count: 2, angles: [67.5, 45] });
    expect(l.cuts[1]!.length).toBeCloseTo(500 + 20 + sharp, 2);
  });
  it("in angle the same two are a left and a right hand: two rows", () => {
    expect(cuts("AngleBar", "mitre", right).cuts.map((c) => c.count)).toEqual([1, 1, 1]);
  });
  it("round tube: mitred corners and equal pieces found however they are turned; a corner that needs coping is refused", () => {
    expect(cuts("RoundTube", "mitre", right).cuts.map((c) => c.count)).toEqual([1, 2]);
    expect(() => cuts("RoundTube", "butt", right)).toThrow(/coped.*Mitre the corners or leave them open/);
    expect(() => cuts("RoundTube", "mitre", table)).toThrow(/coped/);
    expect(cuts("RoundTube", "open", table).members).toHaveLength(8);
  });
  it("a bar ending on another's middle stops against its side; a bar that carries on is cut square", () => {
    const l = cuts("SquareTube", "mitre", [sk("tee", [line("a", [0, 0], [500, 0]), line("b", [250, 0], [250, 300]), line("c", [500, 0], [900, 0])])]);
    const len = (id: string) => l.members.find((m) => m.id === id)!.length;
    expect(len("a")).toBeCloseTo(500, 6);
    expect(len("c")).toBeCloseTo(400, 6);
    expect(len("b")).toBeCloseTo(280, 6);
  });
  it("the way a loop is drawn doesn't matter", () => {
    const back = [sk("tri", [line("c", [0, 0], [0, 500]), line("a", [500, 0], [0, 0]), line("b", [0, 500], [500, 0])])];
    expect(words(cuts("AngleBar", "mitre", back)).sort()).toEqual(words(cuts("AngleBar", "mitre", right)).sort());
  });
  it("construction lines make no bars, and lines no frame can follow are said in words", () => {
    const one = (...e: object[]) => () => cuts("SquareTube", "mitre", [sk("s", e)]);
    expect(one(line("a", [0, 0], [500, 0]), line("k", [0, 0], [0, 500], true))().members).toHaveLength(1);
    expect(one(line("k", [0, 0], [0, 500], true))).toThrow(/no lines/);
    expect(one(line("a", [0, 0], [500, 0]), line("b", [250, -100], [250, 100]))).toThrow(/cross/);
    expect(one(line("a", [0, 0], [500, 0]), line("b", [400, 0], [600, 0]))).toThrow(/lie on each other/);
    expect(one({ id: "r", type: "arc", from: [100, 0], to: [0, 100], center: [0, 0], ccw: true })).toThrow(/straight.*arc/);
    // A Z butted, and a U mitred whose two long bars would lie in each other.
    expect(() => cuts("SquareTube", "butt", [sk("z", [line("a", [0, 0], [500, 0]), line("b", [500, 0], [500, 30]), line("c", [500, 30], [900, 30])])])).toThrow(/too short/);
    expect(one(line("a", [0, 0], [500, 0]), line("b", [500, 0], [500, 30]), line("c", [500, 30], [0, 30]))).toThrow(/too short/);
  });
  it("what a length and two angles leave open is said: a Z's bar isn't a U's, a brace into a corner is cut twice", () => {
    const three = (c: [number, number]) => cuts("SquareTube", "mitre", [sk("s", [line("a", [0, 0], [500, 0]), line("b", [500, 0], [500, 400]), line("c", [500, 400], c)])]).cuts.find((x) => x.members.includes("b"))!;
    const u = three([0, 400]), z = three([1000, 400]);
    // U: the long side is outside, 400 + 2 × 20. Z: every side is 400 long, tip to tip 400 + 2 × 20.
    expect([u, z].map((x) => [x.length, ...x.angles, x.note])).toEqual([[440, 45, 45, undefined], [440, 45, 45, "both ends lean the same way"]]);
    // A bar mitred in two planes at right angles.
    const bent = cuts("SquareTube", "mitre", [sk("flat", [line("a", [0, 0], [500, 0]), line("b", [500, 0], [500, 400])]), sk("up", [line("c", [0, 0], [0, 300])], { origin: [500, 400, 0], normal: [0, -1, 0], xDir: [1, 0, 0] })]);
    expect(bent.cuts.find((x) => x.members.includes("b"))).toMatchObject({ angles: [45, 45], note: "the second cut is turned 90° round the bar from the first" });
    // A brace from the corner of a mitred square, halfway between the two: its half diagonal 28.284 past the sides' planes, 45° twice.
    const brace = cuts("SquareTube", "mitre", [sk("s", [line("a", [0, 0], [500, 0]), line("b", [0, 500], [0, 0]), line("k", [0, 0], [300, 300])])]), k = brace.members.find((m) => m.id === "k")!;
    expect(k.start).toMatchObject({ angle: 45 });
    expect(k.start.cuts).toHaveLength(2);
    expect(k.from).toBeCloseTo(20 * Math.SQRT2, 6);
    expect(k.length).toBeCloseTo(300 * Math.SQRT2 - 20 * Math.SQRT2, 6);
    expect(brace.cuts.find((x) => x.members.includes("k"))!.note).toBe("one end is cut twice, to a point");
    expect(brace.notes).toEqual([]);
  });
  it("of two cuts at one end only the one that bites counts", () => {
    // 60 x 40 tube in three planes: at the corner a reaches 20 mm up and b 30, so the post c stops on b alone.
    const l = cuts("RectangularTube", "mitre", [sk("flat", [line("a", [0, 0], [0, 500])]), sk("front", [line("b", [0, 0], [500, 0])], { origin: [0, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] }), sk("side", [line("c", [0, 0], [0, 400])], { origin: [0, 0, 0], normal: [1, 0, 0], xDir: [0, 1, 0] })]);
    const c = l.members.find((m) => m.line === "c")!;
    const planes = c.start.cuts.length, tilt = c.start.angle;
    expect([planes, tilt, +c.length.toFixed(6)]).toEqual([1, 0, 370]);
    expect(l.cuts.every((x) => !x.note)).toBe(true);
  });
  it("butted at 60°: worked out by hand", () => {
    // Equilateral, 500 a side, 40 mm bars. Bar a runs through at both its corners, c at one, b at none.
    const h = 250 * Math.sqrt(3), l = cuts("SquareTube", "butt", [sk("t", [line("a", [0, 0], [500, 0]), line("b", [500, 0], [250, h]), line("c", [250, h], [0, 0])])]);
    const len = (id: string) => l.members.find((m) => m.id === id)!;
    // A through end goes on to the other's far side: 20 / sin 60° at the middle, + 20 / tan 60° at the tip.
    const on = 20 / Math.sin(Math.PI / 3) + 20 / Math.tan(Math.PI / 3), back = 20 / Math.sin(Math.PI / 3) - 20 / Math.tan(Math.PI / 3);
    expect(len("a").length).toBeCloseTo(500 + 2 * on, 6);
    expect(len("b").length).toBeCloseTo(500 - 2 * back, 6);
    expect(len("c").length).toBeCloseTo(500 + on - back, 6);
    for (const id of ["a", "b", "c"]) expect([len(id).start.angle, len(id).end.angle]).toEqual([30, 30]);
    expect(l.notes).toEqual([]);
  });
  it("a frame's turn can be an expression in degrees", () => {
    expect(fieldKind("turn")).toBe("angle");
  });
  it("gives the engine every face a name", () => {
    const section = frameProfile("TSlotProfile").row.section;
    for (const p of framePieces(section, layoutFrame({ section, corner: "mitre" }, table))) {
      expect(p.loop.every((e) => e.name?.startsWith(`${p.member}-`))).toBe(true);
      expect(p.trims.every((t) => t.name || t.loop.every((e) => e.name?.startsWith(`${p.member}-bore-`)))).toBe(true);
    }
  });
});

describe("format and parts list", () => {
  it("format 21: a file from v20 reads unchanged, a frame reads back with its sketches", () => {
    expect(FEATURE_SCHEMA_VERSION).toBe(22);
    const pad = { id: "p", kind: "feature", schemaVersion: 20, title: "Pad", body: "b", feature: "pad", sketch: "s", length: 3 };
    expect(parseFeature(pad)).toEqual(parseFeature({ ...pad, schemaVersion: 21 }));
    const { cell, title, standard, row } = frameProfile("AngleBar");
    const f = parseFeature({ id: "f", kind: "feature", schemaVersion: 21, title: "Frame 1", body: "b", feature: "frame", sketches: ["s", "t"], profile: { cell, title, standard, size: row.size, area: row.area, section: row.section }, corner: "mitre" });
    expect(f).toMatchObject({ turn: 0, swap: false, profile: { section: { kind: "angle", a: 40, t: 4, r1: 6, r2: 3 } } });
    expect(sketchesUsed(f)).toEqual(["s", "t"]);
  });
  it("CSV: pieces under their cell, for as many as the list asks for, text quoted and never a formula", () => {
    const csv = partsCsv([{ cell: "t", title: "Table, small", qty: 2, cuts: [{ frame: "Frame 1", profile: "40 × 40 × 2.6 square tube", length: 1040, angles: [45, 45], count: 2 }] }, { cell: "x", title: "=1+1", qty: 1, partNumber: "A\"1" }]);
    expect(csv.split("\r\n")).toEqual([
      "Line,Name,Part number,Quantity,Profile,Length (mm),Angle 1 (°),Angle 2 (°),Note",
      "1,\"Table, small\",,2,,,,,", "1.1,Frame 1,,4,40 × 40 × 2.6 square tube,1040,45,45,", "2,'=1+1,\"A\"\"1\",1,,,,,", "",
    ]);
  });
});
