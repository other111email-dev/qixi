import { afterEach, expect, it, vi } from "vitest";
import { awayMark } from "./gemini-away.ts";

const geminiAway = awayMark("qixi.test-away");

afterEach(() => vi.unstubAllGlobals());

it("the steps open again for an hour after somebody went to Google's page, until they are done", () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
  expect(geminiAway.out(1000)).toBe(false);
  geminiAway.went(1000);
  expect([geminiAway.out(1000), geminiAway.out(3_600_999), geminiAway.out(3_601_000), geminiAway.out(500)]).toEqual([true, true, false, false]);
  geminiAway.done();
  expect(geminiAway.out(1000)).toBe(false);
});

it("a browser that keeps nothing is no error", () => {
  vi.stubGlobal("localStorage", undefined);
  geminiAway.went();
  expect(geminiAway.out()).toBe(false);
  geminiAway.done();
});
