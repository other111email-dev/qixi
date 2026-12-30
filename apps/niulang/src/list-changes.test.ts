import { describe, expect, it } from "vitest";
import { listMayChange, movesNoPart } from "./list-changes.ts";

const rows = [{ dir: "projects/p/plate", views: ["3d"] }, { dir: "projects/p/board", views: ["layout"], noBody: true as const }];
const c = (paths: string[], created: string[] = [], removed: string[] = []) => ({ paths, items: { created, removed } });

describe("the list of cells is read again only when it can change (batch 41 v1)", () => {
  it("an edit inside a part's 3D view: no", () => {
    expect(listMayChange(c(["projects/p/plate/views/3d/3d.jsonl", "projects/p/plate/views/3d/plate.step", "projects/p/plate/views/3d/plate.step.mesh"]), rows)).toBe(false);
  });
  it("a cell made or removed, a README, knowledge, a new view, a board, a file outside any cell: yes", () => {
    expect(listMayChange(c([], ["x"]), rows)).toBe(true);
    expect(listMayChange(c([], [], ["x"]), rows)).toBe(true);
    expect(listMayChange(c(["projects/p/plate/README.md"]), rows)).toBe(true);
    expect(listMayChange(c(["projects/p/plate/knowledge/notes.jsonl"]), rows)).toBe(true);
    expect(listMayChange(c(["projects/p/plate/views/drawing/d.json"]), rows)).toBe(true);
    // A view, or all of them, that came or went (batch 49).
    expect(listMayChange(c(["projects/p/plate/views/3d"]), rows)).toBe(true);
    expect(listMayChange(c(["projects/p/plate/views"]), rows)).toBe(true);
    expect(listMayChange(c(["projects/p/plate/views/3d/drawings.json"]), rows)).toBe(true);
    expect(listMayChange(c(["projects/p/board/views/layout/board.kicad_pcb"]), rows)).toBe(true);
    expect(listMayChange(c(["projects/q/new/README.md"]), rows)).toBe(true);
  });
});

it("the 3D view isn't read again for a file that moves no part: where the breadboard stands (batch 58)", () => {
  const dir = "projects/knob-arm/knob-arm/views";
  expect(movesNoPart([`${dir}/breadboard/place.json`, `${dir}/breadboard/log.jsonl`])).toBe(true);
  expect(movesNoPart([`${dir}/breadboard/place.json`, `${dir}/assembly/assembly.jsonl`])).toBe(false);
  expect(movesNoPart([`${dir}/3d/arm.step`])).toBe(false);
});
