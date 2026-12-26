import { describe, expect, test } from "vitest";
import { MEET_EVERY, meet } from "./handoffs.ts";
import { input, MIN, mood, takeBreak, tick } from "./logic.ts";
import { hears, newPair } from "./pair.ts";
import { COMPANION_DEFAULTS } from "./settings.ts";

const day = new Date("2026-12-26T10:00:00").getTime();
const moodAt = (p: ReturnType<typeof newPair>, now: number) => mood({ now, night: false, breaks: p.breaks.current, agentWorking: false });

test("what is pointed at in Zhinü's windows is hers alone when both are there; one companion goes to everything", () => {
  expect([hears({}, "zhinu"), hears({}, "niulang")]).toEqual([true, false]);
  expect([hears({ side: "niulang" }, "zhinu"), hears({ side: "niulang" }, "niulang")]).toEqual([false, true]);
  expect([hears({}, undefined), hears({ side: "niulang" }, undefined)]).toEqual([true, true]);
});

describe("one break for both", () => {
  test("her reminder, and the answer to it, are his too", () => {
    const pair = newPair(day);
    // Both hear the person's input; only she ticks and speaks.
    let now = day, said: string | undefined;
    while (!said && now < day + 90 * MIN) {
      now += 30_000;
      if (now % 60_000 === 0) for (let k = 0; k < 2; k++) pair.breaks.current = input(pair.breaks.current, now);
      const r = tick(pair.breaks.current, now, COMPANION_DEFAULTS);
      pair.breaks.current = r.state;
      said = r.bubble?.kind;
    }
    expect(said).toBe("break");
    expect(moodAt(pair, now)).toBe("stretching");
    pair.breaks.current = takeBreak(pair.breaks.current, now, COMPANION_DEFAULTS);
    expect(moodAt(pair, now + 1000)).toBe("resting"); // Companion.tsx starts no meeting while resting
    now += (COMPANION_DEFAULTS.breakLength + 1) * MIN;
    pair.breaks.current = input(tick(pair.breaks.current, now, COMPANION_DEFAULTS).state, now);
    expect(moodAt(pair, now)).toBe("idle");
  });
});

test("both hear one handoff: one meeting, known to a companion that comes back too", () => {
  const pair = newPair(day);
  for (let k = 0; k < 2; k++) pair.met.current = meet(pair.met.current, { walks: "niulang" }, day + k);
  expect(pair.met.current!.from).toBe(day);
  pair.met.current = meet(pair.met.current, { walks: "zhinu" }, day + MEET_EVERY - 1);
  expect(pair.met.current!.walks).toBe("niulang");
});
