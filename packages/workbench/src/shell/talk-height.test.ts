/** How much of a phone's talk is seen: the person's line, within what a page has room for. */
import { afterEach, expect, it, vi } from "vitest";
import { dragged, LEAST, MOST, talkKept, talkLine, talkPart } from "./talk-height.ts";

afterEach(() => vi.unstubAllGlobals());

it("is a part of the page, never less than a line of it nor so much that its button is gone", () => {
  expect([talkPart(390, 780), talkPart(0, 780), talkPart(-50, 780), talkPart(5000, 780), talkPart(10, 0)]).toEqual([50, LEAST, LEAST, MOST, MOST]);
});
it("a pull starts from the line, not from how high a short talk is; down, what is seen follows the finger", () => {
  expect([talkLine(undefined, 780), talkLine(undefined, 1200), talkLine(50, 780)]).toEqual([780 * 0.36, 300, 390]);
  const line = talkLine(undefined, 780);
  expect(dragged(line, 100, 40)).toBeCloseTo(line + 40); // it was 140 of a line of 281
  expect(dragged(line, 100, -20)).toBe(80);
  expect(dragged(line, 390, -20)).toBeCloseTo(line - 20); // a question holds the talk higher than its line
});
it("what was kept counts only where it is one", () => {
  const kept = (v: string | null) => (vi.stubGlobal("localStorage", { getItem: () => v }), talkKept());
  expect([kept("42.5"), kept(null), kept("abc"), kept("900"), kept("")]).toEqual([42.5, undefined, undefined, undefined, undefined]);
  vi.stubGlobal("localStorage", { getItem: () => { throw new Error("not here"); } });
  expect(talkKept()).toBeUndefined();
});
