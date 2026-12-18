/**
 * Niulang's cell search shows in full at any width (batch 23 item 3; Zhinü's: ../bar-menus.spec.ts). Since batch 26
 * d14 the top bar has no cell dropdown: the list is the 3D window's cell pill's Find a cell, portalled to the body.
 * Run: cd tests/e2e && npx playwright test -c niulang/playwright.config.ts --workers=1 bar-menus.spec.ts
 */
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { openPicker } from "../design-picker.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<{ call(m: string, p: unknown): Promise<unknown>; close(): void }>;
const block = { title: "Rectangle", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [0, 0], to: [20, 0] }, { id: "right", type: "line", from: [20, 0], to: [20, 10] },
  { id: "top", type: "line", from: [20, 10], to: [0, 10] }, { id: "left", type: "line", from: [0, 10], to: [0, 0] },
] };

test.beforeAll(async () => {
  const ben = await session({ kind: "human", id: "Ben" });
  await ben.call("niulang.feature.add", { item: "e2e-bar-menu", itemTitle: "Bar menu part", feature: { feature: "pad", title: "Body", sketch: block, length: 2 } });
  ben.close();
});

for (const [w, h] of [[1024, 700], [1366, 768], [1600, 900], [600, 800]] as const) {
  test(`Niulang's cell search shows its groups and actions at ${w} px`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto("/?item=e2e-bar-menu");
    await expect(page).toHaveURL(/item=e2e-bar-menu/, { timeout: 30_000 });
    await openPicker(page, "Cell");
    await page.keyboard.type("e");
    const list = page.locator('[role="listbox"][aria-label="Open a cell in this window: matches"]');
    await expect(list).toBeVisible();
    const vp = page.viewportSize()!;
    const box = (await list.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 0.5);
    expect(box.y + box.height).toBeLessThanOrEqual(vp.height + 0.5);
    for (const t of [list.locator(".bar-drop-group", { hasText: "Workspace" }), list.locator('[role="option"][data-section="actions"]').last()]) {
      await t.scrollIntoViewIfNeeded();
      const inside = await t.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const at = el.ownerDocument.elementFromPoint(r.left + Math.min(r.width / 2, 40), r.top + r.height / 2);
        return !!at && (el === at || el.contains(at));
      });
      expect(inside, "the row is on screen, not clipped or covered").toBe(true);
    }
  });
}
