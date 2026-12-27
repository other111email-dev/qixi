/** A sketch window works on its own part, never on the cell of the 3D window in front (the review of batch 50's item 3, finding 2). */
import { expect, it } from "vitest";
import { partBlocked, showing } from "./sketch-part.tsx";
import { cancelTool, edgeForIs, notItsPart, pickEdgesFor, toolClick, toolState } from "./tools.tsx";

it("takes a 3D window only when it shows the sketch's part", () => {
  const front = { selected: "b" }, side = { selected: "a" };
  expect(showing([front, side], "a")).toBe(side);
  expect(showing([front, { selected: undefined }], "a")).toBeUndefined();
});

it("nothing is padded until the part itself is read, and it says why", () => {
  expect(partBlocked({ model: { id: "a" } }, "a")).toBe(false);
  // Another cell's features are no answer to "is this sketch padded already?".
  expect(partBlocked({ model: { id: "b" } }, "a")).toMatch(/Reading/);
  expect(partBlocked({ opening: { id: "a", state: "failed", text: "no such file" } }, "a")).toMatch(/can't be read: no such file/);
  expect(partBlocked({ opening: { id: "a", state: "missing" } }, "a")).toMatch(/isn't in the knowledge base/);
});

it("Edge from 3D takes only an edge of the sketch's own part; another part's window says so and the sketch waits on", () => {
  const taken: string[] = [], said: (string | undefined)[] = [];
  const at = (id: string, kind = "item") => ({ model: { kind, id }, setError: (e?: string) => void said.push(e) }) as unknown as Parameters<typeof toolClick>[0];
  const edge = { kind: "edge", refs: [{ id: "f1", name: "top" }, { id: "f2", name: "side" }] } as unknown as Parameters<typeof toolClick>[1];
  pickEdgesFor({ item: "a", sketch: "sketch-1", take: (_e, words) => void taken.push(words) });
  expect(toolClick(at("b"), edge)).toBe(true);
  expect(toolClick(at("a", "assembly"), edge)).toBe(true);
  expect(taken).toEqual([]);
  expect(said.every((x) => x?.includes("The sketch is in a"))).toBe(true);
  // Another part's sketch of the same name doesn't end it.
  pickEdgesFor(undefined, { item: "b", sketch: "sketch-1" });
  expect(edgeForIs(toolState().edgeFor, "a", "sketch-1")).toBe(true);
  expect(edgeForIs(toolState().edgeFor, "b", "sketch-1")).toBe(false);
  expect(toolClick(at("a"), edge)).toBe(true);
  expect(taken).toEqual(["top | side"]);
  expect(notItsPart({ item: "a" }, undefined)).toBeDefined();
  cancelTool();
});
