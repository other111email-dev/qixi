/**
 * How wide what is on the page is, in px. A phone's page is held at its width (`overflow-x: clip`, Qixi Q0575), so its
 * `scrollWidth` alone says nothing is too wide whatever sticks out, cut off where no finger reaches it: here the hold is off
 * while it is read.
 */
import type { Page } from "@playwright/test";

export const pageWidth = (p: Page): Promise<number> => p.evaluate(() => {
  const held = [document.documentElement, document.body];
  for (const e of held) e.style.setProperty("overflow-x", "visible", "important");
  const wide = Math.max(...held.map((e) => e.scrollWidth));
  for (const e of held) e.style.removeProperty("overflow-x");
  return wide;
});
