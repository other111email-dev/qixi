import { afterEach, describe, expect, it, vi } from "vitest";
import { focusNetlistNet, onNetlistFocus, takeNetlistFocus } from "./netlist-focus.ts";

// Right-click a net › Show in Netlist (batch 35 n4, D0518): the window opens at that net.
describe("netlist focus", () => {
  afterEach(() => {
    vi.useRealTimers();
    takeNetlistFocus();
  });
  it("a window opened next takes the ask once", () => {
    focusNetlistNet("/vin");
    expect(takeNetlistFocus()?.net).toBe("/vin");
    expect(takeNetlistFocus()).toBeUndefined();
  });
  it("an open window hears it, and asking again for the same net is a new ask", () => {
    const heard: number[] = [];
    const off = onNetlistFocus((f) => heard.push(f.n));
    focusNetlistNet("/vin");
    focusNetlistNet("/vin");
    off();
    focusNetlistNet("/vin");
    expect(heard).toHaveLength(2);
    expect(heard[1]).toBeGreaterThan(heard[0]!);
  });
  it("an ask nobody took goes stale", () => {
    vi.useFakeTimers();
    focusNetlistNet("/vout");
    vi.advanceTimersByTime(11_000);
    expect(takeNetlistFocus()).toBeUndefined();
  });
});
