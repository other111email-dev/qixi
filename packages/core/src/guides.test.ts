import { describe, expect, it } from "vitest";
import { type GuideNow, guideDone, GUIDES, guideWalkthrough } from "./guides.ts";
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
  it("speaks of Arduino's tools as it is true where the program would be built", () => {
    const project = { sheets: { a: { symbols: [{ uuid: "u", annotations: [{ reference: "A1" }] }] } } } as never;
    const said = (at?: Parameters<typeof guideWalkthrough>[2]) => Object.values(GUIDES).flatMap((g) => guideWalkthrough(g, project, at)!.steps.flatMap((s) => [s.text, ...(s.bullets ?? [])])).join("\n");
    expect(said()).toMatch(/Arduino IDE's tools on your computer/);
    expect(said({ own: true, noBuild: "x" })).toBe(said());
    const there = said({ own: false, noBuild: "Only the owner of this server can build programs" });
    expect(there).toMatch(/Only the owner of this server can build programs\.\nUntil it is built, this example can't run\./);
    expect(there).toMatch(/Until then, press Next/);
    // Nobody is told to press what they can't; where it can be built, they are.
    expect(there).not.toMatch(/press Build|Look up|it saves, builds/);
    for (const x of [said(), said({ own: false })]) expect(x).toMatch(/press Build[^]*Look up[^]*it saves, builds|it saves, builds[^]*press Build[^]*Look up/);
    // Nor told that they did it, or sent on to an example that can't run for them.
    expect(there).not.toMatch(/You changed a program|example Knob (servo|arm)/);
    expect(there).toMatch(/You ran a program[^]*example Knob dimmer/);
    expect(said()).toMatch(/You changed a program[^]*example Knob servo/);
    expect(said({ own: false })).not.toMatch(/Until/);
    for (const x of [there, said({ own: false })]) expect(x).not.toMatch(/your computer|Arduino IDE/);
  });
});
