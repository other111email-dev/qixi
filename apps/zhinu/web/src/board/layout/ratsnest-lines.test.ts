/**
 * The ratsnest on demand (batch 29 f1, D0496): Ben's three rules and three moments, on the op-amp test board
 * (U1, C1, R1–R3, J1; nothing routed).
 */
import { type Instance, type Layout, padPieces, padPositions, ratsnest, topCell } from "@zhinu/board";
import { opampBoard } from "@zhinu/board/testing";
import { describe, expect, it } from "vitest";
import { ratsnestLines } from "./ratsnest-lines.ts";

const db = opampBoard();
const pieces = padPieces(db);
const inst = (name: string): Instance => topCell(db).instances.find((i) => i.name === name)!;
const nets = (lines: { net: string }[]) => [...new Set(lines.map((l) => l.net))].sort();
const movedBoard = (name: string, dx: number): Layout => ({
  ...db,
  cells: db.cells.map((c) => (c.name === db.top ? { ...c, instances: c.instances.map((i) => (i.name === name ? { ...i, at: { x: i.at.x + dx, y: i.at.y } } : i)) } : c)),
});

describe("ratsnest lines (D0496)", () => {
  it("off by default: no lines without a selection, a drag or a proposal", () => {
    expect(ratsnestLines(db, { all: false, pieces })).toEqual([]);
  });

  it("asked for: the whole board's lines, but only once connectivity is known", () => {
    expect(ratsnestLines(db, { all: true, pieces: undefined })).toEqual([]);
    expect(ratsnestLines(db, { all: true, pieces })).toEqual(ratsnest(db));
  });

  it("a picked part shows its own nets' lines only", () => {
    const l = ratsnestLines(db, { all: false, selected: ["C1"], pieces });
    expect(nets(l)).toEqual(["+12V", "GND"]);
    // Before connectivity is known the moment still shows (copper not counted yet).
    expect(nets(ratsnestLines(db, { all: false, selected: ["C1"], pieces: undefined }))).toEqual(["+12V", "GND"]);
  });

  it("a part being moved shows its own nets' lines, where it is going", () => {
    const at = inst("R3");
    const preview = new Map([["R3", { ...at, at: { x: at.at.x + 5_000_000, y: at.at.y } }]]);
    const l = ratsnestLines(db, { all: false, preview, pieces });
    expect(nets(l)).toEqual(["IN", "INP"]);
    const dest = new Set(padPositions(db, { override: preview }).filter((p) => p.inst === "R3").map((p) => `${p.at.x},${p.at.y}`));
    expect(l.some((x) => dest.has(`${x.a.x},${x.a.y}`) || dest.has(`${x.b.x},${x.b.y}`))).toBe(true);
    // With the whole ratsnest on, the other nets stay drawn too.
    expect(nets(ratsnestLines(db, { all: true, preview, pieces }))).toEqual(nets(ratsnest(db)));
  });

  it("a placement proposal shows its moved parts' nets, after and (held Before) before", () => {
    const after = movedBoard("R2", 3_000_000);
    const shown = ratsnestLines(db, { all: false, proposed: after, pieces });
    expect(nets(shown)).toEqual(["GND", "INN"]);
    const held = ratsnestLines(db, { all: false, beforeOf: after, pieces });
    expect(nets(held)).toEqual(["GND", "INN"]);
    expect(shown).not.toEqual(held);
  });
});
