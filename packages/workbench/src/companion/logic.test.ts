/** The companion's rules (D0131) with a fake clock: breaks, night, moods, sky, weather. */
import { checkCompanion, COMPANION_DEFAULTS } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { type BreakState, breakLeft, endBreak, input, isNight, MIN, mood, nightKey, seasonOf, skyAt, snooze, startBreaks, sunHours, takeBreak, tick, weatherAt } from "./logic.ts";
import { MAGPIE, ZHINU } from "./sprites.ts";

const set = { ...COMPANION_DEFAULTS };
/** A weekday afternoon, local time. */
const T0 = new Date(2026, 10, 20, 13, 0, 0).getTime();

/** Use the app for `minutes`: input every 20 s, ticking every 5 s. Returns the bubbles seen. */
function work(s: BreakState, from: number, minutes: number, cfg = set): { s: BreakState; now: number; bubbles: string[] } {
  const bubbles: string[] = [];
  let now = from;
  for (let t = 0; t < minutes * MIN; t += 5000) {
    now = from + t;
    if (t % 20_000 === 0) s = input(s, now);
    const r = tick(s, now, cfg);
    s = r.state;
    if (r.bubble) bubbles.push(r.bubble.kind);
  }
  return { s, now, bubbles };
}

describe("break timer", () => {
  it("suggests a break after 60 minutes of active use, once, in a pause", () => {
    const a = work(startBreaks(T0), T0, 59);
    expect(a.bubbles).toEqual([]);
    const b = work(a.s, a.now + 5000, 3);
    expect(b.bubbles).toEqual(["break"]);
    expect(b.s.suggesting).toBe(true);
  });

  it("waits for a pause: never right after a key or a drag", () => {
    let s = work(startBreaks(T0), T0, 61).s;
    s = { ...s, suggesting: false };
    const now = T0 + 62 * MIN;
    s = input(s, now);
    expect(tick(s, now + 500, set).bubble).toBeUndefined();
    expect(tick(s, now + 2500, set).bubble?.kind).toBe("break");
  });

  it("follows the configured interval, and never suggests when off", () => {
    expect(work(startBreaks(T0), T0, 32, checkCompanion({ breakEvery: 30 })).bubbles).toEqual(["break"]);
    expect(work(startBreaks(T0), T0, 130, checkCompanion({ breakEvery: 0 })).bubbles).toEqual([]);
  });

  it("snooze waits 10 minutes, then asks again", () => {
    const a = work(startBreaks(T0), T0, 61);
    const s = snooze(a.s, a.now);
    const b = work(s, a.now + 5000, 9);
    expect(b.bubbles).toEqual([]);
    expect(work(b.s, b.now + 5000, 3).bubbles).toEqual(["break"]);
  });

  it("a break runs its length, then resets active time and says welcome back", () => {
    const a = work(startBreaks(T0), T0, 61);
    let s = takeBreak(a.s, a.now, set);
    expect(breakLeft(s, a.now)).toBe("5:00");
    expect(breakLeft(s, a.now + 61_000)).toBe("3:59");
    expect(mood({ now: a.now, night: false, breaks: s, agentWorking: false })).toBe("resting");
    const done = tick(s, a.now + 5 * MIN, set);
    expect(done.bubble?.kind).toBe("back");
    s = done.state;
    expect(s.active).toBe(0);
    expect(s.breakUntil).toBeUndefined();
    // …and the next hour starts from zero.
    expect(work(s, a.now + 5 * MIN, 50).bubbles).toEqual([]);
  });

  it("ending a break early still counts as a break", () => {
    const a = work(startBreaks(T0), T0, 61);
    const s = endBreak(takeBreak(a.s, a.now, set), a.now + MIN);
    expect(s.active).toBe(0);
    expect(s.breakUntil).toBeUndefined();
  });

  it("5 minutes idle counts as a break", () => {
    const a = work(startBreaks(T0), T0, 50);
    // Away for 6 minutes, ticking.
    let s = a.s;
    for (let t = 5000; t <= 6 * MIN; t += 5000) s = tick(s, a.now + t, set).state;
    expect(s.active).toBe(0);
    // Back: 50 more minutes is not an hour.
    expect(work(s, a.now + 6 * MIN, 50).bubbles).toEqual([]);
  });

  it("a long gap between ticks (laptop asleep) doesn't count as active time", () => {
    const s = startBreaks(T0);
    const r = tick({ ...s, lastInput: T0 + 3 * 3_600_000 }, T0 + 3 * 3_600_000, set);
    expect(r.state.active).toBeLessThanOrEqual(MIN);
  });
});

describe("night", () => {
  it("knows the night hours, also across midnight", () => {
    expect(isNight(new Date(2026, 10, 20, 23, 30), set)).toBe(true);
    expect(isNight(new Date(2026, 10, 21, 5, 59), set)).toBe(true);
    expect(isNight(new Date(2026, 10, 21, 6, 0), set)).toBe(false);
    expect(isNight(new Date(2026, 10, 20, 13, 0), set)).toBe(false);
    expect(isNight(new Date(2026, 10, 20, 2, 0), { nightFrom: 1, nightTo: 5 })).toBe(true);
    expect(isNight(new Date(2026, 10, 20, 2, 0), { nightFrom: 3, nightTo: 3 })).toBe(false);
    expect(nightKey(new Date(2026, 10, 21, 2, 0), set)).toBe(nightKey(new Date(2026, 10, 20, 23, 0), set));
  });

  it("says it's late once a night, then just sleeps; no break suggestions", () => {
    const night = new Date(2026, 10, 20, 23, 5).getTime();
    const r = work(startBreaks(night), night, 120);
    expect(r.bubbles).toEqual(["late"]);
    expect(mood({ now: r.now, night: true, breaks: r.s, agentWorking: true, lastEdit: r.now })).toBe("asleep");
    // The next night says it again.
    const next = new Date(2026, 10, 21, 23, 5).getTime();
    expect(tick(r.s, next, set).bubble?.kind).toBe("late");
  });
});

describe("mood", () => {
  const breaks = startBreaks(T0);
  const base = { now: T0 + 1000, night: false, breaks, agentWorking: false };
  it("weaves while editing, thinks while an agent works, cheers and worries briefly, dozes when idle", () => {
    expect(mood(base)).toBe("idle");
    expect(mood({ ...base, lastEdit: T0 })).toBe("weaving");
    expect(mood({ ...base, lastEdit: T0 - 20_000 })).toBe("idle");
    expect(mood({ ...base, agentWorking: true, lastEdit: T0 })).toBe("thinking");
    expect(mood({ ...base, agentWorking: true, lastOutcome: { ok: true, at: T0 } })).toBe("cheering");
    expect(mood({ ...base, lastOutcome: { ok: false, at: T0 } })).toBe("worried");
    expect(mood({ ...base, now: T0 + 10_000, lastOutcome: { ok: false, at: T0 } })).toBe("idle"); // never worried for long
    expect(mood({ ...base, now: T0 + 4 * MIN })).toBe("dozing");
    expect(mood({ ...base, breaks: { ...breaks, suggesting: true } })).toBe("stretching");
  });
});

describe("sky and weather", () => {
  it("follows the local clock: night, dawn, day, dusk", () => {
    const at = (h: number, m = 0) => skyAt(new Date(2026, 10, 20, h, m));
    expect(at(2).phase).toBe("night");
    expect(at(2).stars).toBe(1);
    expect(at(2).moon).toBeDefined();
    expect(at(7, 0).phase).toBe("dawn");
    expect(at(12).phase).toBe("day");
    expect(at(12).sun).toBeGreaterThan(0.3);
    expect(at(12).stars).toBe(0);
    expect(at(16, 50).phase).toBe("dusk"); // a November evening
    expect(at(17, 45).phase).toBe("night");
    expect(at(22).phase).toBe("night");
    // Summer days are longer.
    expect(skyAt(new Date(2026, 6, 1, 20, 0)).phase).not.toBe("night");
    expect(skyAt(new Date(2026, 0, 10, 18, 0)).phase).toBe("night");
    const june = sunHours(new Date(2026, 5, 21)), dec = sunHours(new Date(2026, 11, 21));
    expect(june.set - june.rise).toBeGreaterThan(14.5);
    expect(dec.set - dec.rise).toBeLessThan(9.5);
  });

  it("seasons from the date", () => {
    expect(seasonOf(new Date(2026, 0, 5))).toBe("winter");
    expect(seasonOf(new Date(2026, 3, 5))).toBe("spring");
    expect(seasonOf(new Date(2026, 7, 7))).toBe("summer"); // Qixi
    expect(seasonOf(new Date(2026, 10, 20))).toBe("autumn");
  });

  it("weather is the same for the same moment, changes slowly, and snows only when cold", () => {
    const t = new Date(2026, 10, 20, 9, 0);
    expect(weatherAt(t)).toBe(weatherAt(new Date(t)));
    // Over a year at half-hour steps: every kind shows up, changes are rare, no rain in winter, no snow in summer.
    const seen = new Set<string>();
    let changes = 0, prev = "";
    for (let i = 0; i < 365 * 48; i++) {
      const d = new Date(2026, 0, 1, 0, 30 * i);
      const w = weatherAt(d);
      seen.add(w);
      if (prev && w !== prev) changes++;
      prev = w;
      if (seasonOf(d) === "summer") expect(w).not.toBe("snow");
      if (seasonOf(d) === "winter") expect(w).not.toBe("rain");
    }
    expect([...seen].sort()).toEqual(["clear", "clouds", "rain", "snow"]);
    expect(changes / 365).toBeLessThan(6); // a few changes a day at most
  });
});

describe("sprites", () => {
  it("are rectangular and use only colours in their palette", () => {
    for (const sp of [ZHINU, ...MAGPIE]) {
      const w = sp.rows[0]!.length;
      for (const r of sp.rows) {
        expect(r.length).toBe(w);
        for (const ch of r) if (ch !== ".") expect(sp.palette[ch], `colour ${ch}`).toBeDefined();
      }
    }
    expect(ZHINU.rows.length).toBe(24);
    expect(ZHINU.rows[0]!.length).toBe(24);
  });
});

describe("settings", () => {
  it("are checked: break every 30–120 or off, night hours whole", () => {
    expect(checkCompanion({ breakEvery: 90 }, { breakLength: 10 })).toMatchObject({ breakEvery: 90, breakLength: 10, nightFrom: 23 });
    expect(() => checkCompanion({ breakEvery: 10 })).toThrow(/30–120/);
    expect(() => checkCompanion({ nightFrom: 24 })).toThrow(/whole hour/);
    expect(checkCompanion({ breakEvery: 0 }).breakEvery).toBe(0);
  });
});

describe("hemispheres (D0147)", () => {
  it("guesses from the time zone's name, or takes the setting", async () => {
    const { hemisphereOf } = await import("./logic.ts");
    expect(hemisphereOf("auto", "Australia/Sydney")).toBe("south");
    expect(hemisphereOf("auto", "America/Argentina/Buenos_Aires")).toBe("south");
    expect(hemisphereOf("auto", "America/Los_Angeles")).toBe("north");
    expect(hemisphereOf("auto", undefined)).toBe("north");
    expect(hemisphereOf("south", "Europe/Berlin")).toBe("south");
  });
  it("seasons six months on, and long days in December, in the south", () => {
    const dec = new Date(2026, 11, 21, 12);
    expect(seasonOf(dec, "south")).toBe("summer");
    expect(seasonOf(new Date(2026, 6, 1), "south")).toBe("winter");
    const n = sunHours(dec, "north"), s = sunHours(dec, "south");
    expect(s.set - s.rise).toBeGreaterThan(14);
    expect(n.set - n.rise).toBeLessThan(10);
  });
  it("snow only in the south's winter months", () => {
    let snowJan = 0, snowJul = 0;
    for (let d = 0; d < 28; d++) for (let h = 0; h < 24; h += 2) {
      if (weatherAt(new Date(2027, 0, 1 + d, h), 7, "south") === "snow") snowJan++;
      if (weatherAt(new Date(2027, 6, 1 + d, h), 7, "south") === "snow") snowJul++;
    }
    expect(snowJan).toBe(0);
    expect(snowJul).toBeGreaterThan(0);
  });
});
