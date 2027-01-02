/**
 * Pointing while talking in Niulang (Qixi Q0530), on a 20 mm cube with a bore: a click on a side and a circle with the mouse
 * alone go among the words; on a phone a tap and a finger's circle. Scripted words, no microphone.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5442 npx playwright test -c niulang/playwright.config.ts --workers=1 point-and-talk
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { fingerAlong, release, ring, startTalk } from "../talk-points.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203), item = "e2e-point-talk";
const square = { title: "Rectangle 20 × 20", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [-10, -10], to: [10, -10] }, { id: "right", type: "line", from: [10, -10], to: [10, 10] },
  { id: "top", type: "line", from: [10, 10], to: [-10, 10] }, { id: "left", type: "line", from: [-10, 10], to: [-10, -10] },
] };
type Hook = { niulangTest: { project(p: number[]): { x: number; y: number }; setCamera(c: unknown): void } };
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
let ben: Call;
test.beforeAll(async () => {
  ben = (await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never)) as unknown as Call;
  await ben.call("niulang.feature.add", { item, itemTitle: "Point and talk", feature: { feature: "pad", title: "Block", sketch: square, length: 20 } });
  await ben.call("prefs.set", { prefs: { talkSend: "review" } });
});
test.afterAll(async () => {
  await ben.call("prefs.set", { prefs: { talkSend: "auto" } });
  ben.close();
});
async function open(page: Page) {
  await page.goto(`/?item=${item}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.evaluate(() => (window as unknown as Hook).niulangTest.setCamera({ position: [63, -96, 80], target: [0, 0, 8], up: [0, 0, 1], fov: 40 }));
  await page.waitForTimeout(500);
}
async function at(page: Page, p: number[]) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const q = await page.evaluate((x) => (window as unknown as Hook).niulangTest.project(x), p);
  return { x: box.x + q.x, y: box.y + q.y };
}
const message = (page: Page) => page.getByRole("textbox", { name: "Message", includeHidden: true }).first();

test("a side clicked and a circle with the mouse alone stand among the words", async ({ page }) => {
  test.setTimeout(100_000);
  await open(page);
  const front = await at(page, [0, -10, 8]), top = await at(page, [0, 0, 20]);
  const now = await startTalk(page);
  await page.mouse.click(front.x, front.y);
  const a = await now();
  await page.waitForTimeout(1200);
  const b = await now();
  for (const p of ring(top, 20).filter((_, i) => i % 2 === 0)) await page.mouse.move(p.x, p.y);
  await expect(page.locator(".talk-loop")).toHaveCount(1);
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/point-3d.png` });
  const e = await now();
  await release(page, [{ word: "this", start: 0, end: a }, { word: "and", start: a + 0.2, end: a + 0.3 }, { word: "that", start: b, end: e }]);
  await expect(message(page)).toHaveValue(/this ⟨clicked [^⟩]+⟩ and that ⟨circled [^⟩]+⟩/);
});

test("on a phone: a tap, and a finger's circle; turning the part isn't noted", async ({ browser }) => {
  test.setTimeout(100_000);
  const page = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, baseURL: `http://localhost:${PORT}` })).newPage();
  await open(page);
  const front = await at(page, [0, -10, 8]), top = await at(page, [0, 0, 20]);
  const now = await startTalk(page);
  await page.touchscreen.tap(front.x, front.y);
  const a = await now();
  await page.waitForTimeout(1200);
  const b = await now();
  await fingerAlong(page, ring(top, 25));
  await expect(page.locator(".talk-loop")).toHaveCount(1);
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/point-3d-phone.png` });
  const e = await now();
  await page.waitForTimeout(300);
  await fingerAlong(page, Array.from({ length: 12 }, (_, i) => ({ x: front.x + i * 6, y: front.y })));
  await release(page, [{ word: "this", start: 0, end: a }, { word: "and", start: a + 0.2, end: a + 0.3 }, { word: "that", start: b, end: e }]);
  await expect(message(page)).toHaveValue(/this ⟨tapped [^⟩]+⟩ and that ⟨circled [^⟩]+⟩/);
  const said = await message(page).inputValue();
  expect(said.match(/⟨/g)).toHaveLength(2);
  await page.context().close();
});
