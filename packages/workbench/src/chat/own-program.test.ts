/** What a person sees while their agent connects itself (Q0127). */
import { expect, it } from "vitest";
import { setupStep } from "./OwnProgram.tsx";

it("waits, helps after two minutes, and is connected once the agent really called", () => {
  const min = 60_000;
  expect(setupStep(0, min, undefined)).toBe("waiting");
  expect(setupStep(0, 2 * min, undefined)).toBe("slow");
  expect(setupStep(0, 15 * min, undefined)).toBe("over");
  expect(setupStep(0, 3 * min, {})).toBe("has the key"); // made, not heard from
  expect(setupStep(0, 40 * min, {})).toBe("has the key");
  expect(setupStep(0, 40 * min, { lastSeen: "2026-12-28T00:00:00Z" })).toBe("connected");
});
