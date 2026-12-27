/**
 * Niulang's windows get Zhinü's window buttons (batch 11 item 8, Niulang D0025, Zhinü D0255): every window
 * has Pop out, Maximise / Restore and Close, same look as Zhinü's (@qixi/workbench windowActions); a pop-out
 * has Dock and Close; the 3D view keeps working in a pop-out (rebuilt in that window, same camera) and docks
 * back by Dock or by closing its window; the Chat window pops out and docks back too (the Details window went in
 * batch 16, Niulang D0109).
 * Written in the daytime of batch 11, run at night.
 */
import { expect, type Locator, type Page, test } from "@playwright/test";

const light = (page: Page) => page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
const windowOf = (page: Page, title: string) => page.locator(".dv-groupview", { has: page.locator(".dv-tab", { hasText: title }) });

async function hoverClick(target: Locator) {
  await target.hover();
  await target.page().evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await target.click();
}

test("every Niulang window has Pop out, Maximise and Close; Maximise fills the area and Restore brings it back", async ({ page }) => {
  await light(page);
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  for (const title of ["3D", "Chat"]) {
    const w = windowOf(page, title);
    for (const name of ["Maximise", "Close"]) await expect(w.getByRole("button", { name, exact: true })).toBeVisible();
    // Pop out is on every window; a narrow one (Chat at its default width) hides it as Zhinü's do (@container, style.css).
    await expect(w.locator(".dock-actions .dock-mid")).toHaveCount(1);
    await expect(w.getByRole("button", { name: "Float", exact: true })).toHaveCount(0);
  }
  await expect(windowOf(page, "3D").getByRole("button", { name: "Pop out", exact: true })).toBeVisible();
  // The same pill buttons as Zhinü's (the shared .dock-actions).
  await expect(windowOf(page, "3D").locator(".dock-actions .dock-close")).toBeVisible();
  const view = windowOf(page, "3D");
  const before = (await view.boundingBox())!;
  await view.getByRole("button", { name: "Maximise", exact: true }).click();
  await expect(view.getByRole("button", { name: "Maximise", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await view.boundingBox())!.width).toBeGreaterThan(before.width + 200);
  await view.getByRole("button", { name: "Maximise", exact: true }).click(); // now "Restore"
  await expect(windowOf(page, "Chat")).toBeVisible();
  // One view per window has no × of its own on its tab (the window's Close does it), as in Zhinü.
  await expect(windowOf(page, "Chat").locator(".dv-default-tab-action")).toHaveCount(0);
});

test("the 3D view pops out, still works there, and docks back by Dock and by closing its window", async ({ page }) => {
  await light(page);
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  const windows = await page.locator(".dv-groupview").count();
  for (const how of ["Dock", "close the window"] as const) {
    const popup = page.waitForEvent("popup");
    await hoverClick(windowOf(page, "3D").getByRole("button", { name: "Pop out", exact: true }));
    const pop = await popup;
    // The view is in the pop-out now, drawn there (a new canvas in that window), and none is left behind.
    const there = pop.getByTestId("viewer");
    await expect(there.locator("canvas.viewer")).toHaveCount(1, { timeout: 15_000 });
    await expect(page.getByTestId("viewer")).toHaveCount(0);
    // A pop-out's bar: Dock and Close, no Pop out or Maximise.
    await expect(pop.getByRole("button", { name: "Dock", exact: true })).toBeVisible();
    await expect(pop.getByRole("button", { name: "Close", exact: true })).toBeVisible();
    for (const name of ["Pop out", "Maximise", "Float"]) await expect(pop.getByRole("button", { name, exact: true })).toHaveCount(0);
    // It works there: Fit view, then hovering the middle names a face or a hole.
    await pop.getByRole("button", { name: "Fit view" }).click();
    const box = (await there.boundingBox())!;
    await pop.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect(pop.getByTestId("hover-tip")).toContainText(/Face \d+|hole|P\d/, { timeout: 10_000 });
    // The pop-out follows the theme (dockview copies the styles, not <html data-theme>).
    await expect(pop.locator("html")).toHaveAttribute("data-theme", "light");
    if (how === "Dock") await pop.getByRole("button", { name: "Dock", exact: true }).click();
    else await pop.close({ runBeforeUnload: true }); // the window's own ×
    await expect.poll(() => pop.isClosed()).toBe(true);
    await expect(page.getByTestId("viewer").locator("canvas.viewer")).toHaveCount(1, { timeout: 10_000 });
    await expect(page.locator(".dv-groupview")).toHaveCount(windows);
    // Still works back home.
    const home = (await page.getByTestId("viewer").boundingBox())!;
    await page.mouse.move(home.x + home.width / 2, home.y + home.height / 2);
    await expect(page.getByTestId("hover-tip")).toBeVisible({ timeout: 10_000 });
  }
});

test("a pointer already resting in the view names what is under it once the model is there, without being moved", async ({ page }) => {
  await light(page);
  // The meshes are held back until the pointer rests in the empty view (batch 46 item 1: on GitHub nothing was named).
  let go!: () => void;
  const held = new Promise<void>((r) => (go = r));
  let asked = 0;
  await page.route(/\.mesh\b/, async (route) => { asked++; await held; await route.continue(); });
  await page.goto("/?item=ecc83-enclosure");
  await expect(page.getByTestId("viewer").locator("canvas.viewer")).toHaveCount(1, { timeout: 60_000 });
  await expect.poll(() => asked, { timeout: 30_000 }).toBeGreaterThan(0);
  const box = (await page.getByTestId("viewer").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId("hover-tip")).toHaveCount(0);
  go();
  await loaded(page);
  await expect(page.getByTestId("hover-tip")).toContainText(/Face \d+|hole|P\d/, { timeout: 10_000 });
});

test("the Chat window pops out and docks back", async ({ page }) => {
  await light(page);
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  // At its default width the Chat window hides Pop out (as Zhinü's narrow windows do); the button is there all the same.
  const popup = page.waitForEvent("popup");
  await windowOf(page, "Chat").locator(".dock-actions .dock-mid").dispatchEvent("click");
  const pop = await popup;
  await expect(pop.locator(".dv-tab", { hasText: "Chat" })).toBeVisible({ timeout: 15_000 });
  await expect(windowOf(page, "Chat")).toHaveCount(0);
  await pop.getByRole("button", { name: "Dock", exact: true }).click().catch((e: Error) => { if (!pop.isClosed()) throw e; }); // the click closes the window, sometimes before Playwright is done with it
  await expect.poll(() => pop.isClosed()).toBe(true);
  await expect(windowOf(page, "Chat")).toHaveCount(1);
});
