import { expect, it } from "vitest";
import { callChoices, typedCall } from "./call-list.ts";

it("a name is being typed after an @ that starts a word", () => {
  expect(typedCall("hello @geo")).toBe("geo");
  expect(typedCall("@")).toBe("");
  expect(typedCall("ask @George's ag")).toBe("George's ag");
  expect(typedCall("mail ben@example")).toBeUndefined();
  expect(typedCall("no")).toBeUndefined();
});

it("says whom one can call and what comes of it", () => {
  const people = [{ name: "Ben", you: true as const, here: true, agent: { program: "Claude Code", state: "running" as const } }, { name: "George", here: true, agent: { program: "Antigravity", state: "later" as const } }, { name: "Ann", here: false }];
  expect(callChoices(people, "")).toEqual([
    { say: "Ben's agent", note: "yours · running" }, { say: "George", note: "here now" }, { say: "George's agent", note: "Antigravity · not running, reads it later" }, { say: "Ann", note: "not here now, reads it later" },
  ]);
  expect(callChoices(people, "geo").map((c) => c.say)).toEqual(["George", "George's agent"]);
  // A name typed to its end and gone on from calls up nothing.
  expect(callChoices(people, "George how are you")).toEqual([]);
});
