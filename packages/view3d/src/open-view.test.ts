/** Batch 49 item 1: where a run has an assembly's parts, and where a breadboard nobody placed stands. The same for both apps. */
import type { Transform } from "@niulang/core";
import type { LiveState, WiringView } from "@zhinu/core";
import { expect, test } from "vitest";
import { poseOfRun, startOf } from "./open-view.ts";
import { besideParts, standKey, standOf } from "./wired/stand.ts";

const at = (x: number): Transform => ({ translate: [x, 0, 0], rotate: [0, 0, 0, 1] }) as unknown as Transform;
const start = startOf({ instances: [{ id: "stand", transform: at(0) }, { id: "arm", transform: at(20) }] as never });

test("a run moves the parts its servo turns, in the assembly it names and in no other", () => {
  const st = { assemblies: [{ assembly: "knob-arm", groups: [{ parts: ["arm"], move: [0, 0, 5, 0, 0, 0, 1] }] }] } as unknown as LiveState;
  const pose = poseOfRun(st, "knob-arm", start)!;
  expect(pose.arm!.translate).toEqual([20, 0, 5]);
  expect(pose.stand ?? start.stand).toEqual(at(0));
  expect(poseOfRun(st, "other", start)).toBeUndefined();
  expect(poseOfRun(st, undefined, start)).toBeUndefined();
  expect(poseOfRun(null, "knob-arm", start)).toBeUndefined();
});

const view = { wiring: { parts: [{ ref: "BB1", at: [0, 0], turn: 0 }] }, parts: [{ ref: "BB1", kind: "breadboard", connect: { points: { a: { at: [0, 0, 0] }, b: { at: [160, 50, 0] } } } }], unplaced: [] } as unknown as WiringView;

test("a breadboard nobody placed stands 15 mm left of the other parts, its middle at theirs", () => {
  const place = besideParts({ designedRange: (n) => (n[0] ? [-40, 60] : [0, 100]) }, view);
  expect(place.at).toEqual([-40 - 15 - 160, 50 - 25, 0]);
});

test("its place goes through text and back; only a part that is there is held by it", () => {
  const k = standKey(view, { schemaVersion: 1, at: [1, 2, 3], turn: 90, parts: { M1: { instance: "arm" }, M2: { instance: "gone" } } } as never, start);
  const s = standOf(k);
  expect([s.at, s.turn]).toEqual([[1, 2, 3], 90]);
  expect([...s.held]).toEqual([["M1", at(20)]]);
});
