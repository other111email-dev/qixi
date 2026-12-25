/** Where a live run has the parts of an assembly its servos turn (Qixi Q0066), for whoever draws them: Motion's rows and the breadboard. */
import { type MotionFrames, motionPose, type Transform } from "@niulang/core";
import type { LiveState } from "@zhinu/core";
import { viewOf } from "./drive-panel.tsx";
import type { useNiulang } from "./state.tsx";

type Model = ReturnType<typeof useNiulang>["model"];
/** Each part where the assembly has it as designed. */
export const startOf = (model: Model): Record<string, Transform> => (model ? Object.fromEntries(viewOf(model).instances.map((i) => [i.id, i.transform])) : {});

/** Each part's place in this state; undefined: the run doesn't turn this assembly. */
export function poseOfRun(st: LiveState | null, assembly: string | undefined, start: Record<string, Transform>): Record<string, Transform> | undefined {
  const a = st?.assemblies?.find((x) => x.assembly === assembly);
  return a && motionPose({ count: 1, fps: 1, groups: a.groups.map((g) => ({ parts: g.parts, moves: g.move })) } as unknown as MotionFrames, start, 0);
}
