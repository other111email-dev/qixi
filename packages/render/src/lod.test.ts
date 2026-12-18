/** Level of detail tied to perception (D0149) and sub-sheet names that stay readable (item 14). */
import { type LibSymbol, type Project, SCHEMA_VERSION, type SheetDoc, type SymbolInstance } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { icDesign, partCount } from "../../../fixtures/ic-design/generate.ts";
import { type DrawItem, LOD, lodHit, lodIndex, lodPlan, type PlanStats, placeSheetName, readablePx, textAlpha } from "./lod.ts";
import { buildScene, type Prim, textWidth } from "./scene.ts";

const resistor: LibSymbol = {
  libId: "Device:R", fields: { Reference: "R" }, power: "none", unitCount: 1,
  pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: [
    { number: "1", name: "~", type: "passive", at: { x: 0, y: 3.81 }, angle: 270, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 },
    { number: "2", name: "~", type: "passive", at: { x: 0, y: -3.81 }, angle: 90, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 },
  ],
  graphics: [{ kind: "rect", a: { x: -1, y: -2.5 }, b: { x: 1, y: 2.5 }, width: 0.254, fill: "none", unit: 0, bodyStyle: 0 }] as LibSymbol["graphics"],
};
const fstyle = { size: 1.27, angle: 0, h: "left", v: "center", hidden: false, bold: false, italic: false } as const;
const sheet = (file: string, uuid: string, rest: Partial<SheetDoc> = {}): SheetDoc => ({
  file, uuid, libSymbols: { "Device:R": resistor }, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 }, ...rest,
});
const r = (uuid: string, x: number, y: number, path: string): SymbolInstance => ({
  uuid, libId: "Device:R", at: { x, y }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1,
  fields: { Reference: uuid.toUpperCase(), Value: "1k" }, fieldStyles: { Reference: { at: { x: x + 2, y }, style: fstyle } },
  inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path, reference: uuid.toUpperCase(), unit: 1 }],
}) as SymbolInstance;

/** Root with R1 at (100, 100), a far-away R2, and a sub-sheet box "Output filter" holding R3. */
function design(): Project {
  return {
    schemaVersion: SCHEMA_VERSION, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "r.kicad_sch": sheet("r.kicad_sch", "root", {
        symbols: [r("r1", 100, 100, "/root"), r("r2", 280, 200, "/root")],
        wires: [{ uuid: "w1", a: { x: 100, y: 103.81 }, b: { x: 100, y: 120 } }],
        sheets: [{ uuid: "sa", name: "Output filter", file: "a.kicad_sch", at: { x: 150, y: 50 }, size: { x: 40, y: 30 }, pins: [{ name: "IN", at: { x: 150, y: 60 }, angle: 180 }, { name: "OUT", at: { x: 190, y: 60 }, angle: 0 }] }] as SheetDoc["sheets"],
      }),
      "a.kicad_sch": sheet("a.kicad_sch", "a", { symbols: [r("r3", 100, 100, "/root/sa")] }),
    },
  };
}

const view = (scale: number, cx = 148, cy = 105, w = 1200, h = 800) => ({ scale, ox: w / 2 - cx * scale, oy: h / 2 - cy * scale, w, h });
const primsOf = (plan: DrawItem[]) => plan.flatMap((i) => (i.t === "prim" ? [i] : []));
const forId = (plan: DrawItem[], id: string) => plan.filter((i) => (i.t === "prim" ? i.p.ref?.id === id || i.p.inner?.ref?.id === id : i.g.ref?.id === id));

describe("perception thresholds (D0149, FITTED)", () => {
  it("text below the readable size isn't drawn; it fades in above it", () => {
    expect(textAlpha(LOD.readablePx - 0.1)).toBe(0);
    expect(textAlpha(LOD.readablePx * 1.2)).toBeGreaterThan(0);
    expect(textAlpha(LOD.readablePx * 1.2)).toBeLessThan(1);
    expect(textAlpha(LOD.readablePx * LOD.fadeBand)).toBe(1);
  });
  it("pin names, pin numbers and extra fields go first", () => {
    const px = LOD.readablePx * 1.1;
    expect(textAlpha(px, "reference")).toBeGreaterThan(0);
    expect(textAlpha(px, "pinName")).toBe(0);
    expect(textAlpha(px, "field")).toBe(0);
  });
  it("sharper screens read slightly smaller text", () => {
    expect(readablePx(2)).toBeLessThan(readablePx(1));
  });
});

describe("lodPlan", () => {
  const scene = buildScene(design());

  it("at a working zoom draws every prim of a visible part, fully opaque, in the scene's order", () => {
    const plan = lodPlan(scene, view(10, 100, 100));
    const own = scene.prims.filter((p) => p.ref?.id === "r1");
    const got = primsOf(plan).filter((i) => i.p.ref?.id === "r1");
    expect(got.map((i) => i.p)).toEqual(own);
    expect(got.every((i) => i.a === 1)).toBe(true);
  });

  it("culls what is off screen", () => {
    expect(forId(lodPlan(scene, view(10, 100, 100)), "r2")).toEqual([]);
  });

  it("a small part becomes its box, then a dot, then nothing", () => {
    // The resistor body is 7.62 mm tall with its pins.
    const at = (px: number) => forId(lodPlan(scene, view(px / 7.62, 100, 100)), "r1").map((i) => i.t);
    expect(at(100)).toContain("prim");
    expect(at(6)).toEqual(["box"]);
    expect(at(2)).toEqual(["dot"]);
    expect(at(0.3)).toEqual([]);
  });

  it("drops text below the readable size but keeps the drawing", () => {
    const scale = (LOD.readablePx - 1) / 1.27; // 1.27 mm text at 5 px
    const plan = forId(lodPlan(scene, view(scale, 100, 100)), "r1");
    expect(plan.some((i) => i.t === "prim" && i.p.t === "text")).toBe(false);
    expect(plan.some((i) => i.t === "prim" && i.p.role === "body")).toBe(true);
  });

  it("a pointed-at part always shows, as a marker when it's too small", () => {
    expect(forId(lodPlan(scene, view(0.05, 100, 100), { marked: ["r1"] }), "r1").map((i) => i.t)).toContain("marker");
    // A pin key ("id|pin") marks its part.
    expect(forId(lodPlan(scene, view(0.05, 100, 100), { marked: ["r1|2"] }), "r1").map((i) => i.t)).toContain("marker");
  });

  it("hover finds what is under the pointer, also inside exploded sub-sheets", () => {
    const ex = buildScene(design(), undefined, { all: 1 });
    expect(lodHit(scene, { x: 100, y: 100 })?.label).toBe("R1");
    const body = ex.prims.find((p) => p.inner?.path === "/root/sa" && p.role === "body" && p.t === "line");
    const q = body && body.t === "line" ? { x: (body.pts[0]!.x + body.pts[2]!.x) / 2, y: (body.pts[0]!.y + body.pts[2]!.y) / 2 } : { x: 0, y: 0 };
    const inside = lodHit(ex, q);
    expect(inside?.inner?.path).toBe("/root/sa");
    expect(inside?.label).toBe("R3");
  });

  it("doesn't walk into an exploded sub-sheet that is small on screen", () => {
    const ex = buildScene(design(), undefined, { all: 1 });
    const stats: PlanStats = { visited: 0, skippedSheets: 0, items: 0 };
    const plan = lodPlan(ex, view((LOD.sheetInsidePx - 1) / 40), { stats });
    expect(stats.skippedSheets).toBe(1);
    expect(plan.some((i) => i.t === "prim" && i.p.inner)).toBe(false);
    // Big enough: walked.
    expect(lodPlan(ex, view(20, 170, 65)).some((i) => i.t === "prim" && i.p.inner)).toBe(true);
  });
});

describe("sub-sheet names (item 14)", () => {
  const scene = buildScene(design());
  const name = scene.prims.find((p): p is Extract<Prim, { t: "text" }> => p.t === "text" && p.role === "sheetName")!;
  const box = { min: { x: 150, y: 50 }, max: { x: 190, y: 80 } };
  const own = scene.prims.filter((p) => p.ref?.id === "sa");

  it("zoomed in (at least 12 px where KiCad puts it) stays exactly there", () => {
    const scale = (LOD.sheetNamePx * LOD.fadeBand) / name.size;
    expect(placeSheetName(name, box, own, scale)).toEqual([{ p: name, a: 1 }]);
    expect(placeSheetName(name, box, own, scale * 3)).toEqual([{ p: name, a: 1 }]);
  });

  it("zoomed out it moves inside the box at 12 px, clear of the box lines and pin names", () => {
    const scale = 2; // 1.27 mm = 2.5 px where KiCad puts it: unreadable
    const got = placeSheetName(name, box, own, scale);
    expect(got.length).toBeGreaterThan(0);
    const pins = own.filter((p): p is Extract<Prim, { t: "text" }> => p.t === "text" && p.role === "sheetPin");
    const leftPins = Math.max(...pins.filter((p) => p.h === "left").map((p) => p.at.x + textWidth(p.text, p.size)));
    const rightPins = Math.min(...pins.filter((p) => p.h === "right").map((p) => p.at.x - textWidth(p.text, p.size)));
    for (const { p, a } of got) {
      expect(a).toBeGreaterThan(0);
      expect(p.size * scale).toBeGreaterThanOrEqual(LOD.sheetNamePx - 1e-9);
      const w = textWidth(p.text, p.size);
      expect(p.at.x - w / 2).toBeGreaterThan(leftPins);
      expect(p.at.x + w / 2).toBeLessThan(rightPins);
      expect(p.at.y - p.size / 2).toBeGreaterThan(box.min.y);
      expect(p.at.y + p.size / 2).toBeLessThan(box.max.y);
    }
  });

  it("cross-fades between the two places (no jump at the threshold)", () => {
    const scale = (LOD.sheetNamePx * 1.2) / name.size;
    const got = placeSheetName(name, box, own, scale);
    expect(got.length).toBe(2);
    expect(got[0]!.p).toBe(name);
    expect(got[0]!.a + got[1]!.a).toBeCloseTo(1, 5);
  });

  it("wraps a long name to fit a narrow box", () => {
    const tall = { min: { x: 0, y: 0 }, max: { x: 20, y: 40 } };
    const long = { ...name, text: "Sense amplifier and column mux", at: { x: 0, y: -0.2 } };
    const got = placeSheetName(long, tall, [], 7); // 140 px wide: two or more lines at 12 px
    expect(got.length).toBeGreaterThan(1);
    expect(new Set(got.map((g) => g.p.at.y)).size).toBe(got.length);
  });

  it("never smaller than 12 px (item 21), on any screen, while other text keeps the 6 px cutoff", () => {
    expect(LOD.sheetNamePx).toBe(12);
    for (const scale of [0.5, 1, 2, 4, 6, 9]) {
      for (const dpr of [1, 2]) {
        for (const { p, a } of placeSheetName(name, box, own, scale, { dpr })) if (a > 0) expect(p.size * scale, `scale ${scale} dpr ${dpr}`).toBeGreaterThanOrEqual(LOD.sheetNamePx - 1e-9);
      }
    }
    // 9 px where KiCad puts it: readable for other text, too small for a sheet name: it goes inside.
    const scale = 9 / name.size;
    expect(textAlpha(9)).toBe(1);
    const got = placeSheetName(name, box, own, scale);
    expect(got.some(({ p }) => p === name)).toBe(false);
    expect(got.every(({ p }) => p.size * scale >= LOD.sheetNamePx - 1e-9)).toBe(true);
  });

  it("a box too small to hold the name at 12 px shows no name (the box alone)", () => {
    const small = { min: { x: 0, y: 0 }, max: { x: 6, y: 4 } };
    const n = { ...name, at: { x: 0, y: -0.2 } };
    // 2 px/mm: the box is 12 × 8 px, far too small for "${name.text}" at 12 px.
    expect(placeSheetName(n, small, [], 2)).toEqual([]);
    // Bigger on screen: it fits and shows.
    expect(placeSheetName(n, small, [], 30).length).toBeGreaterThan(0);
  });

  it("an exploded box full of its contents keeps the name at KiCad's place, readable, when nothing else is there", () => {
    const full = { min: { x: 151, y: 50.5 }, max: { x: 189, y: 79.5 } };
    const got = placeSheetName(name, box, own, 2, { contents: full, free: () => true });
    expect(got).toHaveLength(1);
    expect(got[0]!.p.at).toEqual(name.at);
    expect(got[0]!.p.size * 2).toBeCloseTo(LOD.sheetNamePx, 5);
    // Something else drawn there: dropped.
    expect(placeSheetName(name, box, own, 2, { contents: full, free: () => false })).toEqual([]);
  });

  it("zoomed out further it is dropped, never drawn below the readable size", () => {
    expect(placeSheetName(name, box, own, 0.15)).toEqual([]);
  });

  it("in a plan, the name of a box exploded at this zoom sits above its contents", () => {
    const ex = buildScene(design(), undefined, { all: 1 });
    const plan = lodPlan(ex, view(3.2, 170, 65));
    const names = primsOf(plan).filter((i) => i.p.role === "sheetName");
    const contents = lodIndex(ex).nodes.get("/root/sa")!.content!;
    expect(names.length).toBeGreaterThan(0);
    for (const { p } of names) if (p.t === "text" && p.h === "center") expect(p.at.y + p.size / 2).toBeLessThanOrEqual(contents.min.y);
  });
});

/**
 * CPU time of `f` in ms: this thread's where Node can say (`process.threadCpuUsage`), else the process's, else
 * the clock. Batch 35 k6: the process's time also counts V8's compiler and GC threads, which work hardest in the
 * first frames and longer when the machine is busy; that, not the plan, made the budget fail under load.
 */
export function cpuMs(f: () => void): number {
  type Usage = { user: number; system: number };
  const proc = (globalThis as { process?: { cpuUsage(prev?: Usage): Usage; threadCpuUsage?(prev?: Usage): Usage } }).process;
  const usage = proc?.threadCpuUsage ? (prev?: Usage) => proc.threadCpuUsage!(prev) : proc ? (prev?: Usage) => proc.cpuUsage(prev) : undefined;
  if (usage) {
    const a = usage();
    f();
    const d = usage(a);
    return (d.user + d.system) / 1000;
  }
  const t = Date.now();
  f();
  return Date.now() - t;
}

describe("a deeply nested, fully exploded IC-like design (D0149 frame budget)", () => {
  const project = icDesign();
  const scene = buildScene(project, undefined, { all: Infinity });
  lodIndex(scene);

  it("has thousands of parts in several levels", () => {
    expect(partCount(project)).toBeGreaterThan(10000);
    expect(Math.max(...scene.exploded!.map((e) => e.level))).toBe(4);
  });

  it("zoomed fully out, a frame plans in a small budget and draws a tiny fraction of the design", () => {
    const fit = view((1200 / 297) * 0.9);
    // Warm up until the JIT is done with it: the budget is a frame's, not the first frames' (batch 35 k6).
    for (let i = 0; i < 30; i++) lodPlan(scene, fit);
    const stats: PlanStats = { visited: 0, skippedSheets: 0, items: 0 };
    lodPlan(scene, fit, { stats });
    const runs = 20;
    // Before D0149 every frame went through every prim. Even only computing where each one lands
    // (no canvas calls at all) costs this much:
    const naivePass = () => {
      let sum = 0;
      for (const p of scene.prims) {
        const pts = p.t === "line" || p.t === "bezier" ? p.pts : p.t === "text" ? [p.at] : [p.c];
        for (const q of pts) sum += q.x * fit.scale + fit.ox + q.y * fit.scale + fit.oy;
      }
      if (sum === 42) throw new Error("unreachable");
    };
    naivePass();
    // Each the least of 5 rounds of `runs` frames, the two taken in turn so they see the same load: a busy
    // machine only ever adds time, so the least is the code's own.
    let ms = Infinity, naive = Infinity;
    for (let round = 0; round < 5; round++) {
      ms = Math.min(ms, cpuMs(() => { for (let i = 0; i < runs; i++) lodPlan(scene, fit); }) / runs);
      naive = Math.min(naive, cpuMs(() => { for (let i = 0; i < 3; i++) naivePass(); }) / 3); // ~20 ms each
    }
    // FITTED budget. The load-proof part: a small part of that naive pass, measured the same way at the
    // same time. Absolute: ~2 ms on this laptop, alone or beside another suite (batch 35 k6; a 60 Hz frame is
    // 16 ms); 50 ms leaves room for `pnpm check` running every package's tests at once.
    expect(ms).toBeLessThan(naive / 2);
    expect(ms).toBeLessThan(50);
    (globalThis as unknown as { console: { log(s: string): void } }).console.log(`D0149 frame plan, fully exploded ${partCount(project)} parts zoomed out: ${ms.toFixed(2)} ms CPU (naive pass over all ${scene.prims.length} prims: ${naive.toFixed(2)} ms)`);
    expect(stats.items).toBeLessThan(scene.prims.length / 20);
    expect(stats.visited).toBeLessThan(lodIndex(scene).groupCount / 10);
  }, 30_000); // CPU time is what it measures; its wall time under load can pass vitest's 5 s

  it("zoomed in on one bit-cell column, every detail of the parts there is drawn", () => {
    const deepest = scene.exploded!.filter((e) => e.level === 4).sort((a, b) => a.box.min.x + a.box.min.y - (b.box.min.x + b.box.min.y))[0]!;
    const w = deepest.box.max.x - deepest.box.min.x, h = deepest.box.max.y - deepest.box.min.y;
    // Zoomed until the column's text is readable (its contents are scaled down a lot inside it).
    const v = view(Math.min(1200 / w, 800 / h) * 3, (deepest.box.min.x + deepest.box.max.x) / 2, (deepest.box.min.y + deepest.box.max.y) / 2);
    const plan = lodPlan(scene, v);
    const drawn = primsOf(plan).filter((i) => i.p.inner?.path === deepest.path && i.p.role === "body");
    expect(drawn.length).toBeGreaterThan(50);
    expect(drawn.every((i) => i.a === 1)).toBe(true);
    expect(primsOf(plan).filter((i) => i.p.inner?.path === deepest.path && i.p.role === "reference").length).toBeGreaterThan(10);
  });
});

describe("power symbols keep their shape zoomed out (batch 14 item 21)", () => {
  const gnd: LibSymbol = {
    libId: "power:GND", fields: { Reference: "#PWR", Value: "GND" }, power: "global", unitCount: 1,
    pinNames: { offset: 0, hidden: true }, pinNumbersHidden: true,
    pins: [{ number: "1", name: "GND", type: "power_in", at: { x: 0, y: 0 }, angle: 270, length: 0, hidden: true, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 }],
    graphics: [{ kind: "polyline", pts: [{ x: 0, y: 0 }, { x: 0, y: -1.27 }, { x: 1.27, y: -1.27 }, { x: 0, y: -2.54 }, { x: -1.27, y: -1.27 }, { x: 0, y: -1.27 }], width: 0.254, fill: "none", unit: 0, bodyStyle: 0 }] as LibSymbol["graphics"],
  };
  const p = design();
  const root = p.sheets["r.kicad_sch"]!;
  root.libSymbols["power:GND"] = gnd;
  root.symbols.push({ ...r("g1", 100, 110, "/root"), libId: "power:GND", fields: { Reference: "#PWR01", Value: "GND" }, fieldStyles: {} } as SymbolInstance);
  const scene = buildScene(p);
  const kinds = (px: number, id: string, size: number) => forId(lodPlan(scene, view(px / size, 100, 105)), id).map((i) => i.t);

  it("never becomes an outline box or a dot, while R1 still does at its threshold", () => {
    // GND is 2.54 mm across; R1 7.62 mm. At sizes where R1 is a box, GND draws its own lines.
    expect(kinds(6, "r1", 7.62)).toEqual(["box"]);
    for (const px of [8, 6, 4, 3, 2.5]) {
      const got = kinds(px, "g1", 2.54);
      expect(got).not.toContain("box");
      expect(got).not.toContain("dot");
      expect(got.length).toBeGreaterThan(0);
    }
  });

  it("fades out below its floor instead", () => {
    expect(kinds(LOD.powerNonePx * 0.9, "g1", 2.54)).toEqual([]);
  });
});
