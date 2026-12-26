import { describe, expect, it } from "vitest";
import { type GuideNow, guideDone, GUIDES } from "./guides.ts";
import type { LiveState } from "./live-run.ts";

const live = (x: Partial<LiveState>): LiveState => ({ id: "r", program: "p", ref: "A1", status: "playing", t: 1, reached: 1, speed: 1, vars: [], pins: {}, nets: {}, parts: {}, serial: [], notes: [], sourceHash: "own", ...x }) as LiveState;
const now = (x: Partial<GuideNow> = {}): GuideNow => ({ program: { sourceHash: "own", buildState: "current" }, live: null, shipped: "own", from: {}, ...x });

describe("a guide's steps (D0540)", () => {
  it("say when they are done, from the program and the run", () => {
    expect(guideDone({ when: "built" }, now())).toBe(true);
    expect(guideDone({ when: "built" }, now({ program: { sourceHash: "x", buildState: "old" } }))).toBe(false);
    expect(guideDone({ when: "playing" }, now())).toBe(false);
    expect(guideDone({ when: "playing" }, now({ live: live({}) }))).toBe(true);
    expect(guideDone({ when: "playing", changed: true }, now({ live: live({}) }))).toBe(false);
    expect(guideDone({ when: "playing", changed: true }, now({ live: live({ sourceHash: "mine" }) }))).toBe(true);
    const lit = (amps: number) => now({ live: live({ parts: { D1: { amps } } as never }) });
    expect([guideDone({ when: "lit", part: "D1" }, lit(0.01)), guideDone({ when: "lit", part: "D1" }, lit(0))]).toEqual([true, false]);
    const knob = (position: number, from: Record<string, number>) => guideDone({ when: "turned", part: "RV1" }, now({ live: live({ parts: { RV1: { position } } as never }), from }));
    expect([knob(0.5, { RV1: 0.2 }), knob(0.25, { RV1: 0.2 }), knob(0.5, {})]).toEqual([true, false, false]);
    const arm = (angle?: number, held = true) => guideDone({ when: "arrived", part: "M1" }, now({ live: live({ parts: { M1: { servo: { held, command: 90, ...(angle === undefined ? {} : { angle }) } } } as never }) }));
    expect([arm(89), arm(40), arm(), arm(90, false)]).toEqual([true, false, false, false]);
    expect([guideDone({ when: "stopped" }, now()), guideDone({ when: "stopped" }, now({ live: live({}) }))]).toEqual([true, false]);
  });
  it("a step that waits says for what", () => {
    for (const g of Object.values(GUIDES)) for (const s of g.steps) expect(!!s.done, `${g.title}: ${s.title}`).toBe(!!s.waits);
  });
});
