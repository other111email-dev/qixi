/** Exploding sub-sheets into their boxes (D0081): a view setting on the scene, not a design change. */
import type { LibSymbol, Project, SheetDoc, SymbolInstance } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { buildScene, type Prim } from "./scene.ts";

const resistor: LibSymbol = {
  libId: "Device:R", fields: { Reference: "R" }, power: "none", unitCount: 1,
  pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: [{ number: "1", name: "~", type: "passive", at: { x: 0, y: 3.81 }, angle: 270, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 }],
  graphics: [{ kind: "rect", a: { x: -1, y: -2.5 }, b: { x: 1, y: 2.5 }, width: 0.254, fill: "none", unit: 0, bodyStyle: 0 }] as LibSymbol["graphics"],
};
const refStyle = { at: { x: 102, y: 100 }, style: { size: 1.27, angle: 0, h: "left", v: "center", hidden: false, bold: false, italic: false } } as const;

const sheet = (file: string, uuid: string, rest: Partial<SheetDoc> = {}): SheetDoc => ({
  file, uuid, libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 }, ...rest,
});
const box = (uuid: string, file: string, at: { x: number; y: number }, size: { x: number; y: number }) =>
  ({ uuid, name: uuid.toUpperCase(), file, at, size, pins: [] }) as unknown as SheetDoc["sheets"][number];

/** root ⊃ box A (a.kicad_sch: a wire and box B) ⊃ box B (b.kicad_sch: R1). */
function design(): Project {
  const r1: SymbolInstance = {
    uuid: "r1", libId: "Device:R", at: { x: 100, y: 100 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1,
    fields: { Reference: "R1", Value: "1k" }, fieldStyles: { Reference: refStyle }, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false,
    annotations: [{ path: "/root/sa/sb", reference: "R1", unit: 1 }],
  } as SymbolInstance;
  return {
    schemaVersion: 32, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "r.kicad_sch": sheet("r.kicad_sch", "root", { sheets: [box("sa", "a.kicad_sch", { x: 50, y: 50 }, { x: 40, y: 30 })] }),
      "a.kicad_sch": sheet("a.kicad_sch", "a", { wires: [{ a: { x: 10, y: 10 }, b: { x: 110, y: 10 }, uuid: "w1" }], sheets: [box("sb", "b.kicad_sch", { x: 20, y: 20 }, { x: 60, y: 40 })] }),
      "b.kicad_sch": sheet("b.kicad_sch", "b", { libSymbols: { "Device:R": resistor }, symbols: [r1] }),
    },
  };
}

const inner = (prims: Prim[], path: string) => prims.filter((p) => p.inner?.path === path);
const pts = (p: Prim) => (p.t === "line" || p.t === "bezier" ? p.pts : p.t === "text" ? [p.at] : [p.c]);
const inBox = (p: Prim, b: { min: { x: number; y: number }; max: { x: number; y: number } }) => pts(p).every((q) => q.x >= b.min.x - 1e-9 && q.x <= b.max.x + 1e-9 && q.y >= b.min.y - 1e-9 && q.y <= b.max.y + 1e-9);

describe("exploding sub-sheets (D0081)", () => {
  it("draws nothing extra unless asked", () => {
    const s = buildScene(design());
    expect(s.prims.some((p) => p.inner)).toBe(false);
    expect(s.exploded).toBeUndefined();
  });

  it("one level: A's own contents scaled into A's box, picked as A", () => {
    const s = buildScene(design(), undefined, { all: 1 });
    const a = inner(s.prims, "/root/sa");
    expect(a.length).toBeGreaterThan(0);
    expect(inner(s.prims, "/root/sa/sb")).toEqual([]);
    const boxA = { min: { x: 50, y: 50 }, max: { x: 90, y: 80 } };
    for (const p of a) {
      expect(inBox(p, boxA)).toBe(true);
      expect(p.ref).toEqual({ kind: "sheet", id: "sa" });
    }
    // The wire keeps its own identity for later (net highlighting): its sheet path and uuid.
    expect(a.find((p) => p.role === "wire")?.inner).toEqual({ path: "/root/sa", ref: { kind: "wire", id: "w1" } });
    expect(s.exploded).toEqual([{ path: "/root/sa", top: "sa", box: boxA, level: 1, place: { k: expect.any(Number), dx: expect.any(Number), dy: expect.any(Number) } }]);
  });

  it("all levels: B inside A, R1 with B's reference, smaller, still picked as A", () => {
    const s = buildScene(design(), undefined, { all: Infinity });
    const b = inner(s.prims, "/root/sa/sb");
    expect(b.some((p) => p.inner?.ref?.kind === "symbol" && p.inner.ref.id === "r1")).toBe(true);
    const ref = b.find((p): p is Extract<Prim, { t: "text" }> => p.t === "text" && p.text === "R1");
    expect(ref && ref.size).toBeLessThan(1.27);
    for (const p of b) expect(p.ref).toEqual({ kind: "sheet", id: "sa" });
    const nested = s.exploded!.find((e) => e.path === "/root/sa/sb")!;
    expect(nested).toMatchObject({ top: "sa", level: 2 });
    // B's box, carried into the shown sheet's coordinates, sits inside A's box.
    expect(nested.box.min.x).toBeGreaterThan(50);
    expect(nested.box.max.x).toBeLessThan(90);
    for (const p of b) expect(inBox(p, nested.box)).toBe(true);
  });

  it("per box: open wins over all, so one box can be collapsed or opened deeper", () => {
    expect(buildScene(design(), undefined, { all: Infinity, open: { "/root/sa": 0 } }).exploded).toBeUndefined();
    const deep = buildScene(design(), undefined, { open: { "/root/sa": 2 } });
    expect(deep.exploded!.map((e) => e.path).sort()).toEqual(["/root/sa", "/root/sa/sb"]);
    const oneThenB = buildScene(design(), undefined, { open: { "/root/sa": 1, "/root/sa/sb": 1 } });
    expect(oneThenB.exploded!.map((e) => e.path).sort()).toEqual(["/root/sa", "/root/sa/sb"]);
  });

  it("from a lower sheet, levels count from the sheet shown", () => {
    const s = buildScene(design(), "/root/sa", { all: 1 });
    expect(s.path).toBe("/root/sa");
    expect(s.exploded!.map((e) => e.path)).toEqual(["/root/sa/sb"]);
    expect(s.exploded![0]!.top).toBe("sb");
  });

  it("sheetBoxes lists every box (open or not, also inside exploded ones) with its depth and how far it is open (D0091)", () => {
    const closed = buildScene(design());
    expect(closed.sheetBoxes).toMatchObject([{ path: "/root/sa", top: "sa", name: "SA", level: 1, maxLevels: 2, levels: 0 }]);
    // Box B is listed inside exploded A even while B itself is collapsed, in the shown sheet's coordinates.
    const one = buildScene(design(), undefined, { open: { "/root/sa": 1 } });
    const [a, b] = one.sheetBoxes!;
    expect(a).toMatchObject({ path: "/root/sa", levels: 1, maxLevels: 2 });
    expect(b).toMatchObject({ path: "/root/sa/sb", top: "sa", name: "SB", level: 2, maxLevels: 1, levels: 0 });
    expect(b!.box.min.x).toBeGreaterThan(a!.box.min.x);
    expect(b!.box.max.x).toBeLessThan(a!.box.max.x);
    const all = buildScene(design(), undefined, { all: Infinity });
    expect(all.sheetBoxes!.map((x) => x.levels)).toEqual([Infinity, Infinity]);
  });
});

describe("exploding a symbol with a schematic behind it (D0166)", () => {
  /** Root holds X1, a 20 × 10 mm box symbol with a pin in the middle, linked to b.kicad_sch (R1). */
  function linked(): Project {
    const p = design();
    const blk: LibSymbol = {
      libId: "Zhinu_Datasheet:Blk", fields: { Reference: "X" }, power: "none", unitCount: 1, pinNames: { offset: 0.5, hidden: false }, pinNumbersHidden: false,
      pins: [{ number: "1", name: "MID", type: "passive", at: { x: 0, y: 0 }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 }],
      graphics: [{ kind: "rect", a: { x: -10, y: 5 }, b: { x: 10, y: -5 }, width: 0.254, fill: "background", unit: 0, bodyStyle: 0 }] as LibSymbol["graphics"],
    };
    const x1 = { uuid: "x1", libId: blk.libId, at: { x: 150, y: 100 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: "X1", Zhinu_Schematic: "b.kicad_sch" }, fieldStyles: {}, inBom: false, onBoard: false, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: "X1", unit: 1 }] } as SymbolInstance;
    const root = p.sheets["r.kicad_sch"]!;
    root.libSymbols[blk.libId] = blk;
    root.symbols.push(x1);
    p.sheets["b.kicad_sch"]!.symbols[0]!.annotations.push({ path: "/root/x1", reference: "R9", unit: 1 });
    return p;
  }

  it("is a sheet box in the scene (its body), and its contents explode into the body, picked as the symbol", () => {
    const s = buildScene(linked(), undefined, { open: { "/root/x1": 1 } });
    const b = s.sheetBoxes!.find((x) => x.path === "/root/x1")!;
    expect(b).toMatchObject({ top: "x1", name: "X1", level: 1, levels: 1, box: { min: { x: 140, y: 95 }, max: { x: 160, y: 105 } } });
    const mine = inner(s.prims, "/root/x1");
    expect(mine.length).toBeGreaterThan(0);
    for (const p of mine) {
      expect(inBox(p, b.box)).toBe(true);
      expect(p.ref).toEqual({ kind: "sheet", id: "x1" });
    }
    expect(s.exploded!.map((e) => e.path)).toContain("/root/x1");
  });
});
