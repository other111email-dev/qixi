/** Batch 52 item 2: the breadboard doesn't wait for the list of all cells, and the first picture knows whose camera it is. */
import { describe, expect, it } from "vitest";
import { sameCamera } from "./first-picture.ts";
import { schematicOf } from "./open.ts";

describe("schematicOf", () => {
  const asked: string[] = [];
  const call = async (m: string, p: unknown) => {
    asked.push(m);
    if (m !== "cell.find") throw new Error(`${m} isn't needed`);
    return (p as { ref: string }).ref === "projects/a/arm" ? { cell: { id: "arm" } } : {};
  };
  it("asks for the one cell, by its folder", async () => {
    expect(await schematicOf(call, { title: "Arm", dir: "projects/a/arm", views: ["assembly", "breadboard", "schematic"] })).toBe("arm");
    expect(asked).toEqual(["cell.find"]);
  });
  it("says so when there is no schematic, or no such cell", async () => {
    await expect(schematicOf(call, { title: "Hinge", dir: "projects/a/arm", views: ["3d"] })).rejects.toThrow("Hinge has no schematic");
    await expect(schematicOf(call, { title: "Gone", dir: "projects/a/gone", views: ["schematic"] })).rejects.toThrow("Gone has no schematic");
  });
});

it("a camera is where it was put until somebody moves it, by turning or by panning", () => {
  const at = { position: [100, -200, 150], target: [0, 0, 20] };
  expect(sameCamera(at, { position: [100.001, -200, 150], target: [0, 0, 20] })).toBe(true);
  expect(sameCamera(at, { position: [100, -199, 150], target: [0, 0, 20] })).toBe(false);
  expect(sameCamera(at, { position: [100, -200, 150], target: [0, 5, 20] })).toBe(false);
});
