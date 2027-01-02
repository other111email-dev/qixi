import { expect, it } from "vitest";
import { clockChoice, clockTime, setClockChoice } from "./clock.ts";

it("writes a time by the clock chosen here, midnight too", () => {
  const at = new Date(2026, 11, 31, 14, 5), night = new Date(2026, 11, 31, 0, 5), o = { hour: "numeric", minute: "2-digit" } as const;
  expect(clockChoice()).toBe("auto");
  expect(clockTime(at, o)).toBe(at.toLocaleTimeString(undefined, o));
  setClockChoice("24");
  expect(clockTime(at, o)).toBe("14:05");
  expect(clockTime(night, o)).toBe("00:05");
  expect(clockTime(at)).toMatch(/2026.*14:05:00/);
  setClockChoice("12");
  expect(clockTime(at, o)).toMatch(/^0?2:05\sPM$/i);
  setClockChoice("auto");
});
