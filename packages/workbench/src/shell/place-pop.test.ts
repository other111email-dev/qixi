/** Where the design dropdown's list goes (batch 23 item 3): under the pill, inside the window. */
import { describe, expect, it } from "vitest";
import { placePop } from "./DesignPicker.tsx";

const pill = (left: number, top: number, width = 200, height = 32) => ({ left, top, width, right: left + width, bottom: top + height });

describe("placePop", () => {
  it("puts the list under the pill, at least 280 px wide, as tall as allowed", () => {
    expect(placePop(pill(100, 8), { width: 1366, height: 768 })).toEqual({ left: 100, top: 44, width: 280, maxHeight: 520 });
    expect(placePop(pill(100, 8), { width: 1024, height: 600 })).toEqual({ left: 100, top: 44, width: 280, maxHeight: 420 });
  });
  it("moves it left so it doesn't run off the right edge, and keeps it inside a narrow window", () => {
    expect(placePop(pill(900, 8), { width: 1024, height: 700 }).left).toBe(1024 - 8 - 280);
    const narrow = placePop(pill(40, 8, 300), { width: 320, height: 600 });
    expect(narrow.width).toBe(288);
    expect(narrow.left).toBe(320 - 8 - 288);
  });
  it("opens upwards when there is more room above (a pill near the bottom)", () => {
    const p = placePop(pill(10, 560), { width: 800, height: 600 });
    expect(p.top).toBeUndefined();
    expect(p.bottom).toBe(600 - 560 + 4);
  });
});
