import { describe, expect, it } from "vitest";
import { clockAmpBoard } from "../testing.ts";
import { type Layout, type LayoutVia, topCell } from "./model.ts";
import { applyCommands, applyPlaceOps } from "./placement.ts";
import { readSes } from "./specctra.ts";
import { boardTenting } from "./via-mask.ts";

const BOTH: LayoutVia["tented"] = ["top", "bottom"];
const withVias = (tented: LayoutVia["tented"][], stitch?: string): Layout => {
  const db = clockAmpBoard(), top = topCell(db);
  const vias = tented.map((t, i): LayoutVia => ({ at: { x: i * 2e6, y: 0 }, net: null, diameter: 600_000, drill: 300_000, from: "F.Cu", to: "B.Cu", tented: t, ...(stitch ? { stitch } : {}) }));
  return { ...db, cells: db.cells.map((c) => (c === top ? { ...c, vias } : c)) };
};

describe("which sides solder mask covers a new via on (D0597)", () => {
  it("what most of the board's vias have; none, or no majority: both, as KiCad", () => {
    expect(boardTenting(withVias([]))).toEqual(BOTH);
    expect(boardTenting(withVias([[], [], BOTH]))).toEqual([]);
    expect(boardTenting(withVias([["bottom"], ["bottom"], []]))).toEqual(["bottom"]);
    expect(boardTenting(withVias([[], BOTH]))).toEqual(BOTH);
    expect(boardTenting(withVias([["bottom", "top"], ["top", "bottom"], []]))).toEqual(BOTH);
    expect(boardTenting(withVias([[], []], "fence"))).toEqual(BOTH);
  });

  it("cover_vias leaves a locked via unless a person forces it, keeps the stitching set, and undoes", () => {
    const prov = { by: "test", origin: "ai" as const, at: "2027-01-01T00:00:00Z" };
    const db0 = withVias([[], [], BOTH, []]), top = topCell(db0);
    const vias = top.vias!.map((v, i) => (i === 1 ? { ...v, details: { locked: true } } : i === 3 ? { ...v, stitch: "GND stitching 1" } : v));
    const db = { ...db0, cells: db0.cells.map((c) => (c === top ? { ...c, vias } : c)) };
    const r = applyPlaceOps(db, [{ op: "cover_vias", tented: BOTH }], prov);
    expect(r.text).toEqual(["2 vias now covered with solder mask on both sides; 1 locked, left as it is."]);
    expect(topCell(r.db).vias).toEqual(vias.map((v, i) => (i === 1 ? v : { ...v, tented: BOTH })));
    expect(topCell(applyCommands(r.db, r.inverse, prov).db)).toEqual(topCell(db));
    expect(topCell(applyPlaceOps(db, [{ op: "cover_vias", tented: BOTH }], prov, { force: true }).db).vias!.every((v) => v.tented.length === 2)).toBe(true);
  });

  it("a Specctra session's vias are the board's way too", () => {
    const ses = `(session b (routes (resolution um 10) (library_out (padstack "Via[0-1]_600:300_um" (shape (circle F.Cu 6000 0 0)) (attach off))) (network_out (net GND (via "Via[0-1]_600:300_um" 10000 -10000)))))`;
    const via = (db: Layout) => readSes(ses, db).ops.flatMap((o) => (o.op === "add_via" ? [o.via.tented] : []));
    expect(via(withVias([]))).toEqual([BOTH]);
    expect(via(withVias([[], [], BOTH]))).toEqual([[]]);
  });
});
