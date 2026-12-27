/** Limits begin at midnight where the server is (Q0080), also on the days its clocks change. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { aiUntilText, parseAiAmount } from "@zhinu/core";
import { AiUseStore, NONE, type Priced } from "./use.ts";

const before = process.env.TZ;
beforeAll(() => void (process.env.TZ = "America/Los_Angeles"));
afterAll(() => void (before === undefined ? delete process.env.TZ : (process.env.TZ = before)));

const m: Priced = { id: "m", where: "local", limits: {} };
const store = (at: string) => {
  const t = { now: Date.parse(at) }, dir = mkdtempSync(join(tmpdir(), "zhinu-use-"));
  return { t, dir, s: new AiUseStore(dir, () => t.now) };
};

it("a day ends at the server's midnight, not at UTC's", () => {
  const { t, s, dir } = store("2026-12-25T23:30:00-08:00");
  s.add("mei", "m", { ...NONE, in: 100 });
  const full = s.of("mei", m, { day: 100 }).full!;
  expect(full).toEqual({ span: "day", until: "2026-12-26T08:00:00.000Z" });
  expect(aiUntilText(full)).toBe("at 00:00");
  // Past midnight in UTC, not here; a restart gives nothing back.
  t.now = Date.parse("2026-12-25T23:59:59-08:00");
  expect(new AiUseStore(dir, () => t.now).of("mei", m, { day: 100 }).amount.day).toBe(100);
  t.now = Date.parse("2026-12-26T00:00:00-08:00");
  expect(s.of("mei", m, { day: 100 }).full).toBeUndefined();
});

it("the day the clocks go forward has 23 hours, and the week goes on over it", () => {
  const { t, s } = store("2026-03-08T00:30:00-08:00"); // a Sunday
  s.add("mei", "m", { ...NONE, in: 100 });
  expect(s.of("mei", m, { day: 100 }).full!.until).toBe("2026-03-09T07:00:00.000Z");
  const week = s.of("mei", m, { week: 100 }).full!;
  expect(week.until).toBe("2026-03-09T07:00:00.000Z");
  expect(aiUntilText(week)).toBe("on Monday at 00:00");
  t.now = Date.parse("2026-03-08T23:30:00-07:00");
  expect(s.of("mei", m, {}).amount).toMatchObject({ day: 100, week: 100, month: 100 });
  t.now = Date.parse("2026-03-09T00:00:00-07:00");
  expect(s.of("mei", m, {}).amount).toMatchObject({ day: 0, week: 0, month: 100 });
});

it("more for today is over at midnight", () => {
  const { t, s } = store("2026-12-25T18:00:00-08:00"); // the 26th in UTC
  s.add("mei", "m", { ...NONE, in: 100 });
  s.more("mei", m, { day: 100, month: 100 });
  expect(s.of("mei", m, { day: 100, month: 100 }).full).toBeUndefined();
  t.now = Date.parse("2026-12-25T23:59:00-08:00");
  expect(s.of("mei", m, { month: 100 }).full).toBeUndefined();
  t.now = Date.parse("2026-12-26T00:01:00-08:00");
  expect(s.of("mei", m, { month: 100 }).full).toMatchObject({ span: "month" });
});

it("an amount as people write it, and never a guess", () => {
  expect(["500,000", "1 000 000", "500k", "2 M", "1200", ""].map((t) => parseAiAmount(t, "tokens"))).toEqual([500_000, 1_000_000, 500_000, 2_000_000, 1200, undefined]);
  expect(["1,000", "$1,250.50", "0,50", "0.125", "2"].map((t) => parseAiAmount(t, "$"))).toEqual([1000, 1250.5, 0.5, 0.125, 2]);
  for (const t of ["500.000", "1,5", "12,34,567", "1,500k", "1.500 M", "a lot"]) expect(parseAiAmount(t, "tokens"), t).toBeNaN();
  for (const t of ["5k", "1.000", "$1.000", "1.000.000", "-1"]) expect(parseAiAmount(t, "$"), t).toBeNaN();
});
