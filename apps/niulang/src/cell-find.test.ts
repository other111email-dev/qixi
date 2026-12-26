/** Niulang's Find a cell… items (batch 30 e5, Niulang 0228): Workspace, Recent, All; never a cell Niulang can't open. */
import { describe, expect, it } from "vitest";
import { finderItems } from "./cell-find.tsx";
import { addExample, exampleActions } from "./examples.ts";

const items = [
  { id: "piston", title: "Piston", cellKind: "mechanical" as const, dir: "projects/piston/piston" },
  { id: "scissor", title: "Scissor test", cellKind: "assembly" as const, dir: "projects/scissor/scissor" },
  { id: "hat", title: "Hat bracket", cellKind: "mechanical" as const, dir: "projects/hat/hat" },
  { id: "test-led", title: "test LED", cellKind: "board" as const, dir: "projects/test-led/test-led", noBody: true as const },
];

describe("finderItems (batch 30 e5)", () => {
  it("the person's cells are the Workspace, opened lately is Recent with when, the rest All; no Zhinü schematic", () => {
    const now = Date.parse("2026-12-08T22:00:00Z");
    const r = finderItems(items, undefined, [], ["scissor"], [{ id: "piston", at: "2026-12-08T21:56:00Z" }, { id: "test-led", at: "2026-12-08T21:00:00Z" }], now);
    expect(r.map((x) => [x.cell, x.group])).toEqual([["piston", "recent"], ["scissor", "workspace"], ["hat", "all"]]);
    expect(r.find((x) => x.cell === "piston")!.note).toMatch(/min ago/);
  });
});

describe("examples in Niulang's cell list (Q0062)", () => {
  const list = [{ id: "knob-dimmer", title: "Knob dimmer", text: "An Arduino Uno dims an LED." }];

  it("are listed with nothing typed and by the words typed, under Examples", () => {
    expect(exampleActions(list, "", () => {}).map((x) => [x.label, x.example])).toEqual([["Knob dimmer", true]]);
    expect(exampleActions(list, "arduino dim", () => {})).toHaveLength(1);
    expect(exampleActions(list, "piston", () => {})).toEqual([]);
  });
  it("say Loading… until they are read, whatever is typed; none is said only then", () => {
    expect(exampleActions(undefined, "box", () => {})).toMatchObject([{ label: "Loading…", example: true, waiting: true }]);
    expect(exampleActions([], "box", () => {})).toEqual([]);
  });

  it("adding one keeps the rest of the person's Zhinü Workspace, and adding again changes nothing", async () => {
    let mine = ["amp"];
    const sets: unknown[] = [];
    const client = { call: async (m: string, p: { prefs?: { workspace: { zhinu: string[] } } }) => {
      if (m === "examples.add") return { designId: "my/knob-dimmer", made: !mine.includes("my/knob-dimmer") };
      if (m === "cells.list") return [{ id: "my/knob-dimmer", folders: ["projects/knob-dimmer/knob-dimmer/views/schematic"] }];
      if (m === "niulang.items.list") return [{ id: "piston", folders: ["projects/piston/piston"] }, { id: "knob-dimmer", folders: ["projects/knob-dimmer/knob-dimmer", "projects/knob-dimmer/knob-dimmer/views/schematic"] }];
      if (m === "prefs.set") { mine = p.prefs!.workspace.zhinu; sets.push(p); }
      return { workspace: { zhinu: mine } };
    } } as never;
    expect(await addExample(client, "knob-dimmer")).toEqual({ cell: "my/knob-dimmer", item: "knob-dimmer", made: true });
    expect(mine).toEqual(["amp", "my/knob-dimmer"]);
    expect((await addExample(client, "knob-dimmer")).made).toBe(false);
    expect(sets).toHaveLength(1);
  });
});
