import { describe, expect, it } from "vitest";
import tiny from "../../../fixtures/board/tiny/tiny.kicad_pcb?raw";
import jlc from "../../../fixtures/board/jlc/jlc-demo.kicad_pcb?raw";
import { type Board, boardFromLayout, JLC_2LAYER, JLC_4LAYER, layoutFromBoard, migrateLayout, netPins, validateLayout } from "@zhinu/board";
import { importKicadLayout, writeKicadPcb } from "./layout-pcb.ts";
import { importKicadPcb } from "./pcb.ts";

/**
 * Deep comparison with numbers equal to within 1 nm (positions inside footprints turned by an angle
 * that isn't a multiple of 90° may move by 1 nm through the database, as in KiCad), footprint drawings
 * as a set (the database keeps a footprint's texts apart from its other drawings).
 */
function normal(b: Board): unknown {
  const round = (v: unknown): unknown => {
    if (typeof v === "number") return Math.round(v * 1e6 / 2) * 2; // 2 nm buckets absorb a 1 nm step…
    if (Array.isArray(v)) return v.map(round);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, round(x)]));
    return v;
  };
  return round({ ...b, footprints: b.footprints.map((f) => ({ ...f, graphics: f.graphics.map((g) => JSON.stringify(round(g))).sort() })) });
}
/** …and a second comparison shifted by 1 nm catches the values that straddle a bucket edge. */
function near(a: Board, b: Board) {
  const flat = (x: unknown, out: (string | number)[] = []): (string | number)[] => {
    if (typeof x === "number" || typeof x === "string") out.push(x);
    else if (Array.isArray(x)) x.forEach((y) => flat(y, out));
    else if (x && typeof x === "object") Object.keys(x).sort().forEach((k) => { out.push(k); flat((x as Record<string, unknown>)[k], out); });
    return out;
  };
  const sortGraphics = (bd: Board) => ({ ...bd, footprints: bd.footprints.map((f) => ({ ...f, graphics: [...f.graphics].sort((p, q) => JSON.stringify(p).localeCompare(JSON.stringify(q))) })) });
  const fa = flat(JSON.parse(JSON.stringify(sortGraphics(a)))), fb = flat(JSON.parse(JSON.stringify(sortGraphics(b))));
  expect(fb.length).toBe(fa.length);
  const off: string[] = [];
  fa.forEach((x, i) => {
    const y = fb[i]!;
    if (typeof x === "number" && typeof y === "number") { if (Math.abs(x - y) > 1.0000001e-6) off.push(`${i}: ${x} vs ${y}`); }
    else if (x !== y) off.push(`${i}: ${String(x)} vs ${String(y)}`);
  });
  expect(off.slice(0, 10)).toEqual([]);
}

describe("board model ↔ layout database (D0247)", () => {
  for (const [name, text] of [["tiny.kicad_pcb", tiny], ["jlc-demo.kicad_pcb", jlc]] as const) {
    it(`${name}: the board view sees the same board through the database`, () => {
      const board = importKicadPcb(text, name);
      const db = layoutFromBoard(board);
      expect(validateLayout(db)).toEqual([]);
      expect(migrateLayout(JSON.parse(JSON.stringify(db)))).toEqual(db);
      near(board, boardFromLayout(db));
    });
  }

  it("footprints become shared cells, placed by instances", () => {
    const db = importKicadLayout(jlc, "jlc-demo.kicad_pcb");
    const top = db.cells.find((c) => c.name === db.top)!;
    const board = importKicadPcb(jlc, "jlc-demo.kicad_pcb");
    expect(top.instances.length).toBe(board.footprints.length);
    expect(db.cells.length - 1).toBeLessThanOrEqual(top.instances.length);
    for (const i of top.instances) expect(i.pcb!.nets.length).toBe(db.cells.find((c) => c.name === i.cell)!.pads!.length);
  });

  it("all lengths are integer nm", () => {
    const db = importKicadLayout(tiny, "tiny.kicad_pcb");
    const bad: string[] = [];
    const walk = (x: unknown, path: string) => {
      if (typeof x === "number" && /\.(x|y|w|h|width|radius|size|diameter|drill|thickness)$/.test(path) && !Number.isInteger(x)) bad.push(`${path} = ${x}`);
      else if (Array.isArray(x)) x.forEach((y, i) => walk(y, `${path}[${i}]`));
      else if (x && typeof x === "object") for (const [k, y] of Object.entries(x)) walk(y, `${path}.${k}`);
    };
    walk(db.cells, "cells");
    expect(bad).toEqual([]);
  });
});

describe("layout database → .kicad_pcb (D0249)", () => {
  for (const [name, text] of [["tiny.kicad_pcb", tiny], ["jlc-demo.kicad_pcb", jlc]] as const) {
    it(`${name}: written and read back, the same board`, () => {
      const board = importKicadPcb(text, name);
      const db = layoutFromBoard(board);
      const { text: out } = writeKicadPcb(db);
      const back = importKicadPcb(out, name);
      expect(back.warnings).toEqual(board.warnings);
      expect(Object.fromEntries(netPins(back))).toEqual(Object.fromEntries(netPins(board)));
      // Everything else the board model has, except what isn't carried yet (layer order: our stackup; generator).
      const strip = (b: Board): Board => ({ ...b, source: { ...b.source, generator: undefined }, layers: b.layers.map((l) => ({ ...l, order: 0 })).sort((p, q) => p.id.localeCompare(q.id)) });
      near(strip(board), strip(back));
      // Writing is deterministic: the same database gives the same file.
      expect(writeKicadPcb(db).text).toBe(out);
    });
  }

  it("unlocked and knockout texts (D0418): read, carried through the database, written back", () => {
    const text = tiny
      .replace('(at 0 -1.43 90)\n\t\t\t(layer "F.SilkS")', '(at 0 -1.43 90)\n\t\t\t(unlocked yes)\n\t\t\t(layer "F.SilkS" knockout)')
      .replace('(gr_text "TINY v1" (at 115 127 0) (layer "F.SilkS")', '(gr_text "TINY v1" (at 115 127 0) (layer "F.SilkS" knockout)');
    expect(text).not.toBe(tiny);
    const board = importKicadPcb(text, "t.kicad_pcb");
    const r1 = board.footprints.find((f) => f.refdes === "R1")!.graphics.find((g) => g.shape.type === "text" && g.shape.text === "R1")!.shape;
    expect(r1).toMatchObject({ unlocked: true, knockout: true });
    expect(board.graphics.find((g) => g.shape.type === "text")!.shape).toMatchObject({ knockout: true });
    expect(board.graphics.find((g) => g.shape.type === "text")!.shape).not.toHaveProperty("unlocked");
    const out = writeKicadPcb(layoutFromBoard(board)).text;
    expect(out).toMatch(/\(property "Reference" "R1"\s+\(at [^)]*\)\s+\(unlocked yes\)\s+\(layer "F\.SilkS" knockout\)/);
    expect(out).toMatch(/\(gr_text "TINY v1"\s+\(at [^)]*\)\s+\(layer "F\.SilkS" knockout\)/);
    const back = importKicadPcb(out, "t.kicad_pcb");
    expect(back.footprints.find((f) => f.refdes === "R1")!.graphics.find((g) => g.shape.type === "text" && g.shape.text === "R1")!.shape).toMatchObject({ unlocked: true, knockout: true });
    // An old-style bare `unlocked` in (at …) reads too.
    const old = importKicadPcb(tiny.replace("(at 0 -1.43 90)", "(at 0 -1.43 90 unlocked)"), "t.kicad_pcb");
    expect(old.footprints.find((f) => f.refdes === "R1")!.graphics.find((g) => g.shape.type === "text" && g.shape.text === "R1")!.shape).toMatchObject({ unlocked: true });
  });

  it("a via made here that doesn't go through is written as blind: without the word KiCad reads it as a through via", () => {
    const made = layoutFromBoard(importKicadPcb(tiny, "tiny.kicad_pcb")), db = JSON.parse(JSON.stringify(made)) as typeof made, top = db.cells.find((c) => c.name === db.top)!;
    db.technology = JLC_4LAYER;
    const via = (x: number, from: string, to: string) => ({ at: { x: x * 1e6, y: 1e6 }, net: null, diameter: 600_000, drill: 300_000, from, to, tented: [] });
    top.vias = [via(1, "F.Cu", "In1.Cu"), via(2, "In1.Cu", "In2.Cu"), via(3, "F.Cu", "B.Cu")];
    const back = importKicadPcb(writeKicadPcb(db).text, "x.kicad_pcb");
    expect(back.vias.map((v) => [v.from, v.to, v.details?.type])).toEqual([["F.Cu", "In1.Cu", "blind"], ["In1.Cu", "In2.Cu", "blind"], ["F.Cu", "B.Cu", undefined]]);
  });

  it("writes nm exactly, without exponents", () => {
    const db = importKicadLayout(tiny, "tiny.kicad_pcb");
    const top = db.cells.find((c) => c.name === db.top)!;
    top.shapes.push({ layer: "F.SilkS", purpose: "drawing", geom: { type: "path", points: [{ x: 1, y: -1 }, { x: 123_456_789, y: 5 }], width: 150_000, ends: "round" } });
    const { text } = writeKicadPcb(db);
    expect(text).toContain("(start 0.000001 -0.000001)");
    expect(text).toContain("(end 123.456789 0.000005)");
    expect(text).not.toMatch(/[\s(]-?\d+(\.\d+)?e[-+]?\d+[\s)]/);
  });

  it("a board on the JLC technology writes KiCad's 2-layer table", () => {
    const board = importKicadPcb(jlc, "jlc-demo.kicad_pcb");
    const { text } = writeKicadPcb(layoutFromBoard(board, { technology: JLC_2LAYER }));
    expect(text).toContain('(0 "F.Cu" signal)');
    expect(text).toContain('(2 "B.Cu" signal)');
    expect(text).toContain('(5 "F.SilkS" user "F.Silkscreen")');
    expect(text).toContain("(thickness 1.6)");
  });
});

describe("footprint texts in the KiCad file (D0326)", () => {
  it("writes Reference / Value as KiCad properties at their place (footprint frame, absolute angle), and reads them back where they were after a move and turn", async () => {
    const { applyPlaceOps, topCell } = await import("@zhinu/board");
    const db0 = importKicadLayout(tiny, "tiny.kicad_pcb");
    const prov = { by: "Ben", origin: "human" as const, at: "2026-11-27T00:00:00Z" };
    const r1 = topCell(db0).instances.find((i) => i.name === "R1")!;
    const moved = applyPlaceOps(db0, [{ op: "move_to", name: "R1", at: { x: r1.at.x + 7_000_000, y: r1.at.y + 3_000_000 }, rotation: 90 }], prov).db;
    const { text } = writeKicadPcb(moved);
    // The visible Reference is a property on its own layer, not a hidden field plus a user text.
    const fp = text.slice(text.indexOf('(property "Reference" "R1"'), text.indexOf('(property "Value" "10k"'));
    expect(fp).not.toMatch(/\(hide yes\)/);
    expect(text).not.toMatch(/fp_text user "R1"/);
    const back = importKicadLayout(text, "out.kicad_pcb");
    const labels = (db: typeof db0) => topCell(db).instances.find((i) => i.name === "R1")!.pcb!.labels.map((s) => s.geom.type === "text" ? { text: s.geom.text, at: s.geom.at, rotation: s.geom.rotation, layer: s.layer } : undefined);
    const want = labels(moved), got = labels(back);
    expect(got.length).toBe(want.length);
    want.forEach((w, k) => {
      expect(got[k]).toMatchObject({ text: w!.text, rotation: w!.rotation, layer: w!.layer });
      expect(Math.abs(got[k]!.at.x - w!.at.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(got[k]!.at.y - w!.at.y)).toBeLessThanOrEqual(1);
    });
  });
});
