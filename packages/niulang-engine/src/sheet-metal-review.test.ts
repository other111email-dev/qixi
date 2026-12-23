/**
 * Review of batch 22 item L (b22-review-sheet): sheet metal, step 2 against an invariant that needs no oracle. With
 * K = 0.5 the neutral surface is the mid-surface, so a sheet part's volume is exactly T × its flat pattern's area
 * (a bend's ring sector is θ·T·(R + T/2)·w; a slanted planar cut through a slab is averaged by its mid-plane).
 */
import { type BuildStep, type Engine, edgeFlange, flatPieces, outsideSetback, type SheetModel } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testEngine } from "./test-engine.ts";
import { base, rect } from "./test-sheet.ts";

describe("batch 22 review: sheet metal, step 2", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => {
    e = testEngine({ runner, name: "engine:sheet-metal-review" });
  });
  afterAll(() => e.close());
  const T = 2, R = 2, K = 0.5;
  const d = { lengthSpec: "outer" as const, up: true, gap1: 0, gap2: 0, relief: "rect" as const };
  const sheet = (id: string, pieces: unknown) => ({ id, op: "sheet", pieces }) as BuildStep;
  /** Build, then the volume and the flat pattern's area both from the model and read from the body. */
  const measure = async (m: SheetModel, steps: BuildStep[]) => {
    const r = await e.call("build", { steps });
    expect(r.steps.map((s) => `${s.feature}:${s.status}${s.error ? ` ${s.error}` : ""}`)).toEqual(steps.map((s) => `${s.id}:ok`));
    const p = flatPieces(m);
    const model = await e.call("flatPattern", { add: p.add, cut: p.cut });
    const body = await e.call("flatPattern", { add: p.add, cut: p.cut, body: r.shape!, sections: p.sections });
    await e.call("release", { shapes: [r.shape!] });
    return { volume: r.props!.volume, model: model.area, body: body.area };
  };
  /** A 50 × 30 plate with flanges on all four sides, in order, each mitred with the one before (the last with both). */
  const tray = (angle: number, mitre: boolean) => {
    const b = base("bf", rect("plate", [0, 0], [50, 30]), { thickness: T, radius: R, kFactor: K });
    let m = b.model;
    const steps: BuildStep[] = [b.step];
    for (const [id, side] of [["f1", "a"], ["f2", "b"], ["f3", "c"], ["f4", "d"]] as const) {
      const f = edgeFlange(m, { id, edge: `ref-bf-side-${side}`, length: 15, angle, mitre, ...d });
      m = f.model;
      steps.push(sheet(id, f.pieces));
    }
    return { model: m, steps };
  };

  it("a tray mitred at all four corners: the last wall, mitred at both ends, keeps its first mitre whole (90°)", async () => {
    const plain = await measure(...Object.values(tray(90, false)) as [SheetModel, BuildStep[]]);
    const t = await measure(...Object.values(tray(90, true)) as [SheetModel, BuildStep[]]);
    // Each corner as the one-corner test in sheet-metal-more: both walls carried on 3 − gap/√2 at mid-thickness.
    const leg = 15 - outsideSetback(90, R, T), gy = 0.2 / Math.SQRT2;
    expect(t.model).toBeCloseTo(plain.model + 4 * 2 * leg * (3 - gy), 3);
    expect(t.body).toBeCloseTo(t.model, 3);
    expect(t.volume / T).toBeCloseTo(t.model, 3);
  }, 120_000);

  it("a tray of walls leaning out (60°) mitred at all four corners: each wall's outline keeps both its mitres", async () => {
    const plain = await measure(...Object.values(tray(60, false)) as [SheetModel, BuildStep[]]);
    expect(plain.volume / T).toBeCloseTo(plain.model, 3);
    const t = await measure(...Object.values(tray(60, true)) as [SheetModel, BuildStep[]]);
    expect(t.volume / T).toBeCloseTo(t.model, 3);
    expect(t.body).toBeCloseTo(t.model, 3);
  }, 120_000);
});
