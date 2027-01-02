/**
 * A board item's mechanical side, read from its KiCad board with Zhinü's
 * importer (@zhinu/kicad-io, Zhinü D0063): mounting holes, the outline as
 * closed polygons, the thickness and how tall each footprint is (Niulang D0012).
 *
 * Coordinates are KiCad's board millimetres, y down (api.ts `ItemView.board`).
 * The board item's own frame, the one its STEP and the assembly transforms
 * use, is `kicad-cli pcb export step`'s default: x as KiCad, y flipped, the
 * bottom face at z = 0 (seen 2026-11-24 on the ecc83 demo with kicad-cli
 * 9.0.9: the board body spans y −136.525…−90.17, z 0…1.51). `boardToItem`
 * converts.
 */
import { type Board, type Footprint, outlineLoops } from "@zhinu/board";
import type { DrillCounts, DrillKind, DrillSize, ItemView, Vec3 } from "@niulang/core";

export type BoardView = NonNullable<ItemView["board"]>;

/**
 * FITTED (Niulang D0012): heights when neither a `height-mm` claim nor the
 * board says: through-hole parts 20 mm (a radial electrolytic or a terminal
 * block), surface-mount 5 mm. Deliberately on the tall side, so the
 * clearance check errs towards "check this".
 */
export const FITTED_HEIGHT = { tht: 20, smd: 5 };

/** A footprint is a mounting hole when its library name or value says so, or every pad is a non-plated hole. */
export function isMountingHole(f: Footprint): boolean {
  if (/mounting.?hole/i.test(f.libId ?? "") || /mounting.?hole/i.test(f.value)) return true;
  return f.pads.length > 0 && f.pads.every((p) => p.kind === "npth");
}

export { outlineLoops };

export const boardToItem = (p: [number, number], z = 0): Vec3 => [p[0], -p[1], z];

/**
 * The board view: holes, outline, thickness, heights. `claims` gives
 * `height-mm` per designator from the knowledge base (the first source).
 */
export function boardView(board: Board, claims: ReadonlyMap<string, number>): BoardView {
  const holes: BoardView["holes"] = [];
  const heights: BoardView["heights"] = [];
  for (const f of board.footprints) {
    if (isMountingHole(f)) {
      const pad = f.pads.find((p) => p.drill) ?? f.pads[0];
      holes.push({ ref: f.refdes, at: pad ? [pad.at.x, pad.at.y] : [f.at.x, f.at.y], diameter: pad?.drill?.w ?? 0 });
      continue;
    }
    if (f.side !== "top" || f.dnp) continue;
    const claim = claims.get(f.refdes);
    if (claim !== undefined) heights.push({ ref: f.refdes, at: [f.at.x, f.at.y], height: claim, source: "claim" });
    else if (f.height !== undefined) heights.push({ ref: f.refdes, at: [f.at.x, f.at.y], height: f.height, source: "model" });
    else heights.push({ ref: f.refdes, at: [f.at.x, f.at.y], height: f.mount === "smd" || f.pads.every((p) => p.kind === "smd") ? FITTED_HEIGHT.smd : FITTED_HEIGHT.tht, source: "fitted" });
  }
  return { holes, outline: outlineLoops(board.outline), thickness: board.thickness, heights, drills: drillCounts(board) };
}

/**
 * Every drilled hole by kind and size (Niulang D0026), counted the way KiCad's drill files are, so the total is
 * what `kicad-cli pcb export drill` writes. From KiCad 9.0.8's GENDRILL_WRITER_BASE::buildHolesList
 * (pcbnew/exporters/gendrill_file_writer_base.cpp), read and reimplemented (Zhinü D0023):
 *  - a pad is a hole when its drill's x size isn't zero; SMD and connector pads have none (parsePAD in
 *    pcb_io_kicad_sexpr_parser.cpp sets their drill to 0, as Zhinü's importer leaves `drill` off);
 *  - plated or not is the pad's attribute (np_thru_hole → NPTH, thru_hole → PTH), nothing else;
 *  - the tool size is the narrower side, min(x, y); a hole is oval (a slot) when x ≠ y;
 *  - vias with a drill are holes, always round at their drill; the F.Cu–B.Cu pair is a through via, any other
 *    pair blind/buried (its own drill file).
 * Niulang's own split on top: the main (largest) hole of each footprint `isMountingHole` calls a mounting
 * hole counts as "mounting"; any other drilled pads in it (the ring of small vias on a "_Pad_Via" mounting
 * hole) count as pad holes, so the total still matches KiCad's.
 */
export function drillCounts(board: Board): DrillCounts {
  const groups = new Map<DrillKind, Map<string, DrillSize>>();
  const add = (kind: DrillKind, w: number, h: number, plated: boolean) => {
    const r = (x: number) => Math.round(x * 1000) / 1000; // KiCad stores nm; the file says mm to 3 places at most here
    const slot = r(w) !== r(h) ? ([r(w), r(h)] as [number, number]) : undefined;
    const s: DrillSize = { diameter: r(Math.min(w, h)), ...(slot ? { slot } : {}), plated, count: 0 };
    const key = JSON.stringify([s.diameter, slot, plated]);
    const g = groups.get(kind) ?? new Map<string, DrillSize>();
    groups.set(kind, g);
    (g.get(key) ?? g.set(key, s).get(key)!).count++;
  };
  for (const f of board.footprints) {
    const drilled = f.pads.filter((p) => p.drill && p.drill.w > 0 && (p.kind === "tht" || p.kind === "npth"));
    const main = isMountingHole(f) ? drilled.reduce<typeof drilled[number] | undefined>((a, p) => (!a || Math.min(p.drill!.w, p.drill!.h) > Math.min(a.drill!.w, a.drill!.h) ? p : a), undefined) : undefined;
    for (const p of drilled) {
      const plated = p.kind === "tht";
      add(p === main ? "mounting" : plated ? "plated-pad" : "non-plated", p.drill!.w, p.drill!.h, plated);
    }
  }
  for (const v of board.vias ?? []) {
    if (!(v.drill > 0)) continue;
    const through = [v.from, v.to].sort().join() === "B.Cu,F.Cu";
    add(through ? "via" : "via-blind-buried", v.drill, v.drill, true);
  }
  const order: DrillKind[] = ["mounting", "plated-pad", "non-plated", "via", "via-blind-buried"];
  const kinds = order.flatMap((kind) => {
    const g = groups.get(kind);
    if (!g) return [];
    const sizes = [...g.values()].sort((a, b) => a.diameter - b.diameter || (a.slot ? 1 : 0) - (b.slot ? 1 : 0));
    return [{ kind, count: sizes.reduce((n, s) => n + s.count, 0), sizes }];
  });
  return { total: kinds.reduce((n, k) => n + k.count, 0), kinds };
}
