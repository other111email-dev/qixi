/**
 * Menus show in full at any width (batch 23 item 3). Zhinü's top bar has no popup since batch 25 L7 (D0456: the cell
 * pill went; Theme is a native <select>; the rest open windows), so the list to check is a window's title search: drawn
 * on the page body under the title, never clipped by the window or the bar. Niulang: niulang/bar-menus.spec.ts.
 */
import { expect, test } from "@playwright/test";
import { openTitleSearch } from "./design-picker.ts";

for (const [w, h] of [[1024, 700], [1366, 768], [1600, 900], [600, 800]] as const) {
  test(`Zhinü's title search shows its groups and actions at ${w} px`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto("/");
    // On a phone it is only a mark in the ☰, not seen (Q0280).
    await expect(page.locator(".conn-live")).toBeAttached({ timeout: 30_000 });
    if (w > 700) await expect(page.locator(".conn-live")).toBeVisible();
    await expect.poll(() => page.locator(".app").first().getAttribute("data-design"), { timeout: 30_000 }).not.toBe("");
    // The Schematic and Layout buttons are on the bar (scrolled into view if narrow, D0451).
    // At 600 px there is no bar since Qixi Q0126: they are in the menu of windows, and the title is under the tool button.
    if (w <= 700) {
      await page.getByRole("button", { name: /^Windows:/ }).click();
      await expect(page.getByRole("group", { name: "Windows", exact: true }).getByRole("button", { name: "Schematic", exact: true })).toBeVisible();
    } else {
      const sch = page.locator('button.icon[aria-label="Schematic"]');
      await sch.scrollIntoViewIfNeeded();
      await expect(sch).toBeVisible();
    }
    const box = await openTitleSearch(page);
    const list = page.locator('[role="listbox"][aria-label="Cells and pages"]');
    await expect(list).toBeVisible();
    const vp = page.viewportSize()!;
    const r = (await list.boundingBox())!;
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(vp.width + 0.5);
    expect(r.y + r.height).toBeLessThanOrEqual(vp.height + 0.5);
    const b = (await box.boundingBox())!;
    expect(Math.abs(r.y - (b.y + b.height))).toBeLessThan(12);
    // The examples are read on their own ("Loading…" until then): the last entry is the last one only once they are in.
    await expect(list.getByRole("status")).toHaveCount(0, { timeout: 30_000 });
    // The last action is on screen, not clipped or covered.
    const last = list.locator('[data-section="actions"]').last();
    await last.scrollIntoViewIfNeeded();
    const inside = await last.evaluate((el) => {
      const q = el.getBoundingClientRect();
      const at = el.ownerDocument.elementFromPoint(q.left + Math.min(q.width / 2, 40), q.top + q.height / 2);
      if (at && (el === at || el.contains(at))) return "in sight";
      return `${el.textContent} at ${Math.round(q.top)} to ${Math.round(q.bottom)} of ${el.ownerDocument.defaultView!.innerHeight}, under ${at?.outerHTML.slice(0, 200) ?? "nothing"}`;
    });
    expect(inside).toBe("in sight");
  });
}
