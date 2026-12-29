import type { CodeProgram, WiringPart, WiringView } from "@zhinu/core";
import { expect, test } from "vitest";
import { builtForPlay } from "./play.ts";
import { cannotPlay, newer, wrongWith } from "@qixi/view3d/wired/change";

const part = (ref: string, value: string): WiringPart => ({ ref, kind: "resistor", value, pins: [], connect: { schemaVersion: 1, points: {} } });
const view = (o: Partial<WiringView> = {}, net = "S", hole = "a1"): WiringView => ({
  wiring: { schemaVersion: 2, parts: [{ ref: "R1", at: [0, 0, 0], turn: 0 }], wires: [{ net, colour: "#000000", from: { ref: "A1", point: "D9" }, to: { ref: "BB1", point: hole } }] },
  kept: true, parts: [part("R1", "220")], notes: [], ...o,
});

test("4: a kept arrangement someone else replaced is offered, and never passes for the one drawn", () => {
  const by = { by: { kind: "human" as const, id: "Ann" }, at: "2026-12-25T00:00:00.000Z" }, now = view({}, "S", "a2");
  now.wiring.saved = by;
  const n = newer(view(), now);
  expect(n.view).toBeUndefined();
  expect(n.change).toMatchObject({ next: now, say: "Ann kept another arrangement: this one is out of date" });
});

test("7: the same build with a newer value or net name is taken quietly", () => {
  const now = view({ parts: [part("R1", "1k")] }, "DRIVE");
  expect(newer(view(), now)).toEqual({ view: now });
  expect(newer(view(), view())).toEqual({});
});

test("6: what isn't the schematic's circuit says not to build it, with an update only where one helps", () => {
  expect(wrongWith(view())).toBeUndefined();
  expect(wrongWith(view({ differs: ["x", "y"] }))).toEqual({ say: "This isn't the schematic's circuit, don't build it: 2 differences", differs: ["x", "y"] });
  // Only an end is wrong: that is said, not that the circuit is.
  const leg = "A wire of S ends at RV1's leg 2, where nothing takes a wire";
  expect(wrongWith(view({ differs: [leg] }))!.say).toBe(`The circuit is right, but not where these wires end: ${leg}`);
  expect(wrongWith(view({ differs: [leg, "x"] }))!.say).toMatch(/^This isn't the schematic's circuit/);
  expect(newer(view(), view({ differs: ["x"], mends: true })).change).toMatchObject({ mends: true });
});

test("one laid out by rule is out of date when the schematic lays out otherwise", () => {
  const now = view({ kept: false }, "S", "a2");
  expect(newer(view({ kept: false }), now).change).toMatchObject({ next: now, say: expect.stringMatching(/^The schematic has changed/) });
});

test("a program that is built plays without Arduino's tools; one that isn't says what is missing", () => {
  const program = (name: string, buildState: CodeProgram["buildState"]) => ({ name, buildState, code: { title: name, build: { ok: true } } }) as unknown as CodeProgram;
  const programs = { list: [program("built", "current"), program("changed", "old"), program("failed", "failed"), program("files gone", "none")], noBuild: "No Arduino tools" };
  for (const n of ["built", "changed"]) expect(cannotPlay(programs, n)).toBeUndefined();
  for (const n of ["failed", "files gone", undefined]) expect(cannotPlay(programs, n)).toBe("No Arduino tools");
});

test("Play builds what isn't built; an old build still runs where it can't be renewed", async () => {
  const program = (buildState: CodeProgram["buildState"], problems: unknown[] = []) => ({ name: "arm", buildState, code: { title: "Knob arm", build: { problems } } }) as unknown as CodeProgram;
  const go = async (now: CodeProgram["buildState"], after: () => CodeProgram, noBuild?: string) => {
    let built = 0, told = 0;
    await builtForPlay("arm", { list: async () => ({ programs: [program(now)], ...(noBuild ? { noBuild } : {}) }), build: async () => (built++, after()) }, () => void told++);
    return [built, told];
  };
  const good = () => program("current"), refused = () => { throw new Error("only an owner"); };
  expect(await go("current", good)).toEqual([0, 0]);
  expect(await go("none", good)).toEqual([1, 1]);
  expect(await go("old", good)).toEqual([1, 1]);
  expect(await go("old", refused)).toEqual([1, 1]);
  expect(await go("old", good, "No Arduino tools")).toEqual([0, 0]);
  await expect(go("none", refused)).rejects.toThrow("only an owner");
  await expect(go("none", good, "No Arduino tools")).rejects.toThrow("No Arduino tools");
  await expect(go("old", () => program("failed", [{ severity: "error", text: "expected ';'" }]))).rejects.toThrow("Knob arm didn't build: expected ';'. Zhinü's Code window");
});
