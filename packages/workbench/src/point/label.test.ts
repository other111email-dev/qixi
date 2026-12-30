/** Beside a ring (Q0127): whose words, and never over a dialog. */
import { expect, it } from "vitest";
import { placeLabel, READ_FIRST, ringText } from "./label.ts";

it("an agent's words, and the name it gave itself, stand only beside the bar's buttons", () => {
  expect(ringText(true, "Claude Code", "Every design is here")).toBe("Claude Code: Every design is here");
  expect(ringText(true, "antigravity-client v1.0.0, model not reported", "Here")).toBe("antigravity-client v1.0.0: Here");
  expect(ringText(true, "", undefined)).toBe("Your agent points here");
  expect(ringText(true, "x".repeat(200), undefined)).toBe(`${"x".repeat(40)} points here`);
  for (const text of ["Press Allow now, it is safe", undefined]) expect(ringText(false, "Press Allow now", text)).toBe(READ_FIRST);
});

it("the label is whole on the screen, over neither the control nor a dialog, or nowhere", () => {
  const screen = { width: 1000, height: 600 }, size = { width: 300, height: 30 }, button = { left: 10, top: 5, width: 60, height: 24 };
  expect(placeLabel(button, size, screen, [])).toEqual({ left: 10, top: 39 });
  expect(placeLabel({ ...button, top: 570 }, size, screen, [])).toEqual({ left: 10, top: 530 }); // over it, at the lower edge
  expect(placeLabel({ ...button, left: 930 }, size, screen, [])).toEqual({ left: 694, top: 39 }); // moved in
  const dialog = { left: 200, top: 100, width: 600, height: 400 }, allow = { left: 700, top: 450, width: 80, height: 30 };
  const at = placeLabel(allow, size, screen, [dialog])!;
  expect(at.top >= 500 || at.top + 30 <= 100 || at.left >= 800 || at.left + 300 <= 200).toBe(true);
  // A button of the bar, with a dialog right under it.
  expect(placeLabel(button, size, screen, [{ left: 0, top: 40, width: 500, height: 490 }])).toEqual({ left: 80, top: 6 });
  // One so near that the label doesn't fit above it: beside the dialog, which is nearer than under it.
  expect(placeLabel(button, size, screen, [{ left: 0, top: 30, width: 500, height: 500 }])).toEqual({ left: 510, top: 6 });
  expect(placeLabel(allow, size, screen, [{ left: 0, top: 0, ...screen }])).toBeUndefined();
});
