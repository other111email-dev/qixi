/** What a 3D window would lose when it closes (the review of batch 50's item 3). */
import { expect, it } from "vitest";
import { mayLoseIt, unfinished } from "./unfinished.ts";
import { cancelTool, startTool } from "./tools.tsx";

const win = (front: boolean, x: object = {}) => ({ slot: { front }, mate: {}, draw: {}, ...x });

it("a drawn mate or shape is its own window's; a tool with nothing picked is nothing", () => {
  expect(unfinished(win(true))).toBeUndefined();
  expect(unfinished(win(false, { mate: { draft: {} } }))).toBe("A mate that isn't kept yet");
  expect(unfinished(win(false, { draw: { draft: {} } }))).toBe("A drawn shape that isn't kept yet");
  startTool({ kind: "measure" });
  expect(unfinished(win(true))).toBeUndefined();
  cancelTool();
});

it("asks only when there is something, and the answer decides", () => {
  const asked: string[] = [], say = (yes: boolean) => ({ confirm: (m?: string) => (asked.push(m ?? ""), yes) });
  expect(mayLoseIt(undefined, say(false))).toBe(true);
  expect(asked).toEqual([]);
  expect([mayLoseIt("The form Mirror", say(false)), mayLoseIt("The form Mirror", say(true))]).toEqual([false, true]);
  expect(asked[0]).toContain("The form Mirror is open and not applied");
});
