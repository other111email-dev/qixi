/**
 * What an open assembly (or part) gives the 3D view: its bodies, holes and plates, and where a live run has the parts
 * its servos turn (Qixi Q0066). The same for whoever draws it: Niulang's window, Motion's rows, the breadboard, Zhinü.
 */
import { type AssemblyView, type MotionFrames, motionPose, type Transform } from "@niulang/core";
import type { LiveState } from "@zhinu/core";
import { applyDir, applyPoint, boardToItem } from "./frames.ts";
import type { BodySpec, HoleSpec, PlateSpec } from "./viewer.ts";

type Instances = readonly Pick<AssemblyView["instances"][number], "id" | "transform" | "view">[];

export function shownOf(instances: Instances): { bodies: BodySpec[]; holes: HoleSpec[]; plates: PlateSpec[] } {
  return {
    bodies: instances.flatMap((inst) => inst.view.bodies.map((b) => ({ key: `${inst.id}/${b.body.id}`, instance: inst.id, transform: inst.transform, view: b, kind: inst.view.item.cellKind === "board" ? "board" as const : "mechanical" as const }))),
    holes: instances.flatMap((inst) => (inst.view.board?.holes ?? []).map((h) => ({
      key: `${inst.id}/${h.ref}`, ref: h.ref, ...(h.part ? { part: h.part } : {}), diameter: h.diameter,
      at: applyPoint(inst.transform, boardToItem(h.at, inst.view.board!.thickness)), dir: applyDir(inst.transform, [0, 0, 1]),
    }))),
    // Boards with no STEP body get a plate from their outline, so an arrow can land on them (Niulang D0041).
    plates: instances.filter((i) => i.view.board && !i.view.bodies.length).map((i) => ({ key: `${i.id}/plate`, instance: i.id, transform: i.transform, outline: i.view.board!.outline, thickness: i.view.board!.thickness })),
  };
}

/** Each part where the assembly has it as designed. */
export const startOf = (model: { instances: Instances } | undefined): Record<string, Transform> => (model ? Object.fromEntries(model.instances.map((i) => [i.id, i.transform])) : {});

/** Each part's place in this state; undefined: the run doesn't turn this assembly. */
export function poseOfRun(st: LiveState | null, assembly: string | undefined, start: Record<string, Transform>): Record<string, Transform> | undefined {
  const a = st?.assemblies?.find((x) => x.assembly === assembly);
  return a && motionPose({ count: 1, fps: 1, groups: a.groups.map((g) => ({ parts: g.parts, moves: g.move })) } as unknown as MotionFrames, start, 0);
}
