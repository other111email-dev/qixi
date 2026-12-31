/** What a knowledge base's process says happened (Q0260), as the front takes it. */
import { expect, it } from "vitest";
import { factOf } from "./spawn.ts";

it("who calls comes along, so that the front can count each caller; anything else is left out", () => {
  const said = { person: "b", kind: "asks", what: "agent", who: "Ann's agent", from: "a", room: "general" };
  expect(factOf({ ...said, more: "x", cell: 3 })).toEqual(said);
  expect(factOf({ kind: "all" })).toEqual({ person: "", kind: "answer" });
});
