/**
 * Whole-board STEP for the 3D view's real look (D0066). Read with
 * occt-import-js through @qixi/step (shared with Niulang, D0222), then matched
 * to footprints:
 *
 * 1. **By name.** KiCad's STEP export names each placed model instance by its
 *    reference designator (pcbnew/exporters/step/step_pcb_model.cpp,
 *    STEP_PCB_MODEL::AddComponent: `TDataStd_Name::Set( llabel, refdes )`)
 *    and the board body "PCB" (STEP_PCB_MODEL::CreatePCB → pushToAssembly;
 *    the product comes out as "<board>_PCB").
 *    Other tools often do the same or append a suffix ("R1_1", "R1:…"), so a
 *    node matches a footprint when its name is the refdes or starts with it
 *    followed by a non-alphanumeric character. (FITTED for non-KiCad tools.)
 *    Observed 2026-11-14: `kicad-cli 9.0.8 pcb export step` on the ecc83 demo
 *    writes empty instance names (NEXT_ASSEMBLY_USAGE_OCCURRENCE('1','',…)),
 *    so occt-import-js sees only product names (the footprint name, e.g.
 *    "R_Axial_DIN0207…") and the board as "<name>_PCB": for KiCad files,
 *    position matching is what actually works.
 * 2. **By position**, for nodes with no usable name: the node's centre in
 *    board coordinates is within 1 mm (or inside the body box) of a
 *    footprint on the side it sits on. (FITTED.)
 *
 * STEP coordinates are y-up and their origin depends on the export options
 * (KiCad: board centre, drill/aux or grid origin), so the model is aligned to
 * the board by its "PCB" node (else the thinnest large node) against the
 * board outline. (FITTED: an alignment heuristic, not a KiCad rule.)
 */
import type { Board } from "@zhinu/board";
import { decodeStepMesh, meshMagic, readStep, type Box3, type OcctResult, type StepPart } from "@qixi/step";
import { boardBounds, footprintBody } from "./geometry.ts";

export { loadOcct, readStep, stepParts, type Box3, type OcctMesh, type OcctNode, type OcctResult, type StepPart } from "@qixi/step";

/**
 * A model's bytes as the 3D views draw them (batch 41 m1, Niulang 0238): the server's mesh (`NLMESH2`, made once from the
 * STEP with the same occt-import-js reading, so matching by name and position and the colours are as before), or a STEP
 * (a file someone opened on the page, or a model the server couldn't mesh), read here with occt-import-js, which is
 * downloaded only then.
 */
export async function readStepOrMesh(bytes: Uint8Array): Promise<OcctResult> {
  if (meshMagic(bytes)) return decodeStepMesh(bytes).result;
  stepReads.step++;
  return readStep(bytes);
}

/** How many models the page read from a STEP itself (the fallback), for tests: 0 on a normal open. */
export const stepReads = { step: 0 };

export interface StepMatch {
  /** STEP → board transform: board.x = s.x + dx, board.y = -(s.y) + dy, z: board top at `top`. */
  offset: { dx: number; dy: number; dz: number };
  board?: StepPart;
  parts: StepPart[];
  matched: Map<string, StepPart>;
  /** Footprints with no STEP part. */
  unmatched: string[];
}

const nameMatches = (name: string, refdes: string) => name === refdes || (name.startsWith(refdes) && /^[^A-Za-z0-9]/.test(name.slice(refdes.length)));

export function matchStep(board: Board, parts: StepPart[]): StepMatch {
  const bb = boardBounds(board);
  const t = board.thickness;
  // The board body: named "PCB" (KiCad), else the part whose height is closest to the board thickness among the large ones.
  const size = (p: StepPart) => (p.box.max[0] - p.box.min[0]) * (p.box.max[1] - p.box.min[1]);
  const biggest = Math.max(0, ...parts.map(size));
  const body =
    parts.find((p) => /(^|_)pcb$/i.test(p.name)) ??
    parts.filter((p) => size(p) > biggest * 0.5).sort((a, b) => Math.abs(a.box.max[2] - a.box.min[2] - t) - Math.abs(b.box.max[2] - b.box.min[2] - t))[0];
  // Align: STEP x → board x; STEP y (up) → board -y. Centres of the body box and the outline box coincide.
  const sb = body?.box ?? parts.reduce<Box3 | undefined>((acc, p) => (acc ? { min: [Math.min(acc.min[0], p.box.min[0]), Math.min(acc.min[1], p.box.min[1]), Math.min(acc.min[2], p.box.min[2])], max: [Math.max(acc.max[0], p.box.max[0]), Math.max(acc.max[1], p.box.max[1]), Math.max(acc.max[2], p.box.max[2])] } : p.box), undefined);
  const scx = sb ? (sb.min[0] + sb.max[0]) / 2 : 0, scy = sb ? (sb.min[1] + sb.max[1]) / 2 : 0;
  const offset = {
    dx: (bb.min.x + bb.max.x) / 2 - scx,
    dy: (bb.min.y + bb.max.y) / 2 + scy,
    // Board top in STEP z; the 3D view puts the top at +t/2.
    dz: t / 2 - (body ? body.box.max[2] : t),
  };
  const matched = new Map<string, StepPart>();
  const free = parts.filter((p) => p !== body);
  // 1. Names; the longest refdes wins ("R10" before "R1").
  const byLength = [...board.footprints].sort((a, b) => b.refdes.length - a.refdes.length);
  for (const p of free) {
    const f = byLength.find((x) => !matched.has(x.refdes) && nameMatches(p.name, x.refdes));
    if (f) {
      p.refdes = f.refdes;
      p.match = "name";
      matched.set(f.refdes, p);
    }
  }
  // 2. Positions, for parts without a name match.
  for (const p of free) {
    if (p.refdes) continue;
    const cx = (p.box.min[0] + p.box.max[0]) / 2 + offset.dx, cy = -(p.box.min[1] + p.box.max[1]) / 2 + offset.dy;
    const cz = (p.box.min[2] + p.box.max[2]) / 2 + offset.dz;
    const side = cz >= 0 ? "top" : "bottom";
    let best: { refdes: string; d: number } | undefined;
    for (const f of board.footprints) {
      if (matched.has(f.refdes) || f.side !== side) continue;
      const d = Math.hypot(f.at.x - cx, f.at.y - cy);
      const { box } = footprintBody(f, board);
      const reach = Math.max(1, Math.min(box.max.x - box.min.x, box.max.y - box.min.y) / 2);
      if (d <= reach && (!best || d < best.d)) best = { refdes: f.refdes, d };
    }
    if (best) {
      p.refdes = best.refdes;
      p.match = "position";
      matched.set(best.refdes, p);
    }
  }
  const unmatched = board.footprints.filter((f) => !matched.has(f.refdes) && !f.dnp).map((f) => f.refdes);
  return { offset, ...(body ? { board: body } : {}), parts: free, matched, unmatched };
}
