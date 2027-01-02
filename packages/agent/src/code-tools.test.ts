/** Whose live run an agent's call works (D0532): its person's, or another's only when it is named. */
import type { LiveState } from "@zhinu/core";
import { expect, it } from "vitest";
import { CODE_TOOLS } from "./code-tools.ts";

const state = (over: Partial<LiveState>) => ({ id: "r1", by: "Mei", may: "own", program: "p", ref: "A1", status: "playing", t: 0, reached: 0, speed: 1, vars: [], pins: {}, nets: {}, parts: {}, serial: [], detail: [], notes: [], ...over }) as LiveState;
const go = async (tool: string, args: Record<string, unknown>, now: LiveState | null) => {
  const calls: [string, unknown][] = [];
  const call = async (m: string, p: unknown) => (m === "live.state" ? { state: now } : (calls.push([m, p]), now ?? state({ status: "ended" })));
  const text = await CODE_TOOLS.find((t) => t.name === tool)!.run(args as never, { call } as never).catch((e: Error) => e.message);
  return { calls, text };
};

it("works its person's run by its id, and another's only when it says so", async () => {
  expect((await go("live_run", { action: "stop" }, state({}))).calls).toEqual([["live.do", { do: "stop", run: "r1" }]]);
  expect((await go("live_input", { ref: "RV1", position: 0.5 }, state({}))).calls).toEqual([["live.input", { ref: "RV1", input: { kind: "position", value: 0.5 }, run: "r1" }]]);
  expect((await go("live_input", { ref: "A1", serial: "f\n" }, state({}))).calls).toEqual([["live.input", { ref: "A1", input: { kind: "serial", value: "f\n" }, run: "r1" }]]);
  for (const other of [state({ may: "watch", mayStop: true }), state({ may: "steer" })]) {
    for (const [tool, args] of [["live_run", { action: "stop" }], ["live_run", { action: "seek", t: 0 }], ["live_input", { ref: "RV1", position: 1 }]] as const) {
      const r = await go(tool, args, other);
      expect(r.calls).toEqual([]);
      expect(r.text).toMatch(/no run on this cell\. This is Mei's: .*run: "r1"/);
    }
    expect((await go("live_run", { action: "state" }, other)).text).toMatch(/This is Mei's run: .*\(run: "r1"\)/);
    expect((await go("live_run", { action: "stop", run: "r1" }, other)).calls).toEqual([["live.do", { do: "stop", run: "r1" }]]);
  }
  expect((await go("live_run", { action: "stop" }, null)).calls).toEqual([["live.do", { do: "stop" }]]);
});

it("lists the sensors also when the heat results can't be, and says why there are none", async () => {
  const list = async (results: () => Promise<unknown>) => CODE_TOOLS.find((t) => t.name === "sensor_source")!.run({} as never, { call: async (m: string) => (m === "sources.get" ? { sensors: [{ ref: "U1", part: "x", model: "TMP36", senses: [{ kind: "temperature", unit: "°C", from: -40, to: 125, start: 25, text: "a slider" }] }], quantities: [], files: [] } : results()) } as never);
  expect(await list(async () => { throw new Error("the engine stopped"); })).toMatch(/U1[^]*No heat simulation can be a source now: the engine stopped/);
  expect(await list(async () => ({ places: [], why: "Heat is off" }))).toMatch(/U1[^]*: Heat is off\./);
  expect(await list(async () => ({ places: [] }))).toMatch(/none was run in this knowledge base/);
});

it("says where a car is, waits for the moment asked for, and what is left out only at the start and when asked", async () => {
  const notes = ["M1's own inertia isn't given.", "M2's own inertia isn't given.", "a", "b", "c"], parts = { M1: {}, M2: {} } as never;
  const assemblies = [{ assembly: "car", title: "Car", groups: [], where: { at: [281.4, -0.2, 24] as [number, number, number], heading: -90, speed: 470 } }];
  const first = (await go("live_run", { action: "state" }, state({ notes, parts, assemblies }))).text as string;
  expect(first).toContain("Car is at (281, 0, 24) mm in its world, its front turned 90° to the right of x, going 470 mm/s.");
  expect(first).toContain("M1's own inertia isn't given. (The same for M2.)");
  expect((await go("live_input", { ref: "A1", serial: "f" }, state({ notes, parts }))).text).toMatch(/leaves out or assumes 4 things: live_run with action state/);
  let asked = 0;
  const call = async (m: string) => (m === "live.state" ? { state: state({ status: ++asked > 2 ? "paused" : "playing", t: asked }) } : state({ status: "playing" }));
  const text = await CODE_TOOLS.find((t) => t.name === "live_run")!.run({ action: "ahead", t: 3 } as never, { call } as never);
  expect(text).toMatch(/^p on A1: paused at 3\.0/);
});
