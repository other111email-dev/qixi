/** For the tests of pointing while talking (Q0530): the talk with scripted words, and a circle by mouse or finger. */
import type { Page } from "@playwright/test";

type Hook = { qixiTalkTest: { start(): Promise<void>; release(text: string, words?: unknown): Promise<void> } };
export async function startTalk(page: Page) {
  await page.waitForFunction(() => !!(window as unknown as Partial<Hook>).qixiTalkTest);
  const t0 = await page.evaluate(async () => (await (window as unknown as Hook).qixiTalkTest.start(), performance.now()));
  /** Seconds since the start, on the page's own clock. */
  return () => page.evaluate((t) => (performance.now() - t) / 1000, t0);
}
export const release = (page: Page, words: { word: string; start: number; end: number }[], text = words.map((w) => w.word).join(" ")) =>
  page.evaluate(([t, w]) => (window as unknown as Hook).qixiTalkTest.release(t as string, w), [text, words] as const);
export const ring = (c: { x: number; y: number }, r: number) => Array.from({ length: 33 }, (_, i) => ({ x: c.x + r * Math.cos((i / 32) * 2.02 * Math.PI), y: c.y + r * Math.sin((i / 32) * 2.02 * Math.PI) }));
export async function fingerAlong(page: Page, pts: { x: number; y: number }[]) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, p?: { x: number; y: number }) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [p] : [] } as never);
  await touch("touchStart", pts[0]);
  for (const p of pts.slice(1)) await touch("touchMove", p);
  await touch("touchEnd");
  await cdp.detach();
}
