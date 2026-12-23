/**
 * Batch 33 c4: a long build says where it is. The worker sends the protocol's `progress` (at most every 250 ms) per
 * feature and per pattern copy; the engine call's `onProgress` and the job in the runner's list get it. (The pilot's
 * panel inserted a feature before a 71-copy pattern: 140 booleans, about 20 s of engine time, with nothing said.)
 */
import { type BuildStep, type Engine, parseSketch, type Vec3 } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { testEngine } from "./test-engine.ts";

const xy = { origin: [0, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 };
const plate: BuildStep = { id: "p", op: "pad", length: 2, sketch: parseSketch({ id: "plate", title: "plate", plane: xy, elements: [
  { id: "a", type: "line", from: [0, 0], to: [300, 0] }, { id: "b", type: "line", from: [300, 0], to: [300, 300] },
  { id: "c", type: "line", from: [300, 300], to: [0, 300] }, { id: "d", type: "line", from: [0, 300], to: [0, 0] }] }) };
const hole: BuildStep = { id: "h", op: "pocket", length: 0, type: "through-all", sketch: parseSketch({ id: "hole", title: "hole", plane: { ...xy, origin: [0, 0, 2] }, elements: [{ id: "o", type: "circle", center: [10, 10], radius: 3 }] }) };
// 14 × 14 places, less the original: 195 copies (TEST DATA).
const positions = Array.from({ length: 196 }, (_, k) => [20 * (k % 14), 20 * Math.floor(k / 14), 0] as [number, number, number]).slice(1);

let e: Engine;
const runner = new JobRunner();
beforeAll(() => {
  e = testEngine({ runner, name: "engine:progress" });
});
afterAll(() => e.close());

it("a build reports the feature and the pattern copy it is on", async () => {
  const seen: { text?: string; fraction?: number }[] = [];
  const jobTexts = new Set<string>();
  const watch = setInterval(() => {
    for (const j of runner.list()) if (j.progress?.text) jobTexts.add(j.progress.text);
  }, 50);
  const r = await e.call("build", { steps: [plate, hole, { id: "pt", op: "pattern", pattern: "table", features: ["h"], occurrences: 1, positions }] }, { onProgress: (p) => seen.push(p) }).finally(() => clearInterval(watch));
  expect(r.steps.map((s) => s.status)).toEqual(["ok", "ok", "ok"]);
  expect(seen.length).toBeGreaterThan(0);
  for (const p of seen) expect(p.text).toMatch(/^building (p|h|pt) \(feature [123] of 3\)(: copy \d+ of 195)?$/);
  expect(seen.some((p) => /copy \d+ of 195/.test(p.text ?? ""))).toBe(true);
  expect(jobTexts.size, "the job in the runner's list carries it too").toBeGreaterThan(0);
  const fr = seen.map((p) => p.fraction!);
  expect(fr.every((f, i) => f >= 0 && f <= 1 && (i === 0 || f >= fr[i - 1]!))).toBe(true);
}, 180_000);
