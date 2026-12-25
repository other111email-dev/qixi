import type { CodeProgram, WiringPart, WiringView } from "@zhinu/core";
import { expect, test } from "vitest";
import { cannotPlay, newer, wrongWith } from "./change.ts";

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
