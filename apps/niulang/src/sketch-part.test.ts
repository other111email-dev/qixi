/** A sketch window works on its own part, never on the cell of the 3D window in front (the review of batch 50's item 3, finding 2). */
import { expect, it } from "vitest";
import { partBlocked, showing } from "./sketch-part.tsx";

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
