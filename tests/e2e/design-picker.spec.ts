/**
 * Zhinü's cell picker is each window's title search since batch 25 L7 (D0456; the top bar's pill, D0294 / D0361, is
 * gone in Zhinü; Niulang's keeps it until L9: niulang/dropdown-sections.spec.ts). Workspace first, then All; the old
 * menu's actions with nothing typed; typing filters; ↓ and Enter open in this window; Esc closes.
 */
import { cellIdRe } from "./cell-id.ts";
import { expect, test } from "@playwright/test";
import { openPicker, openTitleSearch, sectionIds } from "./design-picker.ts";

test("Zhinü's title search: Workspace, All, actions, filter, keys", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  const open = () => page.locator(".app").first().getAttribute("data-design");
  await expect.poll(open, { timeout: 30_000 }).not.toBe("");
  const first = (await open())!;
  const listbox = page.locator('[role="listbox"][aria-label="Cells and pages"]');

  const options = await openPicker(page);
  // The actions: Add a cell… (the form: New, Import, Open a KiCad file; d9, D0471).
  await expect(options.and(page.locator('[data-value="__add__"]'))).toHaveCount(1);
  expect(await sectionIds(page, "workspace")).toContain(first);
  await expect(listbox.locator(".bar-drop-group", { hasText: "Workspace" })).toHaveCount(1);
  await expect(listbox.locator(".bar-drop-group", { hasText: "Actions" })).toHaveCount(1);

  // Typing: All lists the other cells; Enter opens the first match in this window; the page follows it.
  const box = await openTitleSearch(page);
  await box.fill("rc_filter");
  await expect(listbox.locator('[role="option"]:is([data-value="fixture/rc_filter"], [data-value="rc_filter"])')).toHaveAttribute("data-section", /^(all|workspace|recent)$/); // in the Workspace (or Recent) already if another spec opened it
  await page.keyboard.press("Enter");
  await expect(listbox).toHaveCount(0);
  await expect.poll(open, { timeout: 30_000 }).toMatch(cellIdRe("fixture/rc_filter"));
  // Now in the Workspace; Esc closes the search without opening anything.
  await openTitleSearch(page);
  expect((await sectionIds(page, "workspace")).some((x) => cellIdRe("fixture/rc_filter").test(x))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(listbox).toHaveCount(0);
  expect(await open()).toMatch(cellIdRe("fixture/rc_filter"));
});
