/**
 * Niulang's top bar (batch 22 item O, Zhinü D0437–D0439): work on the left, Settings / Chat / theme / connection on
 * the right, no Session map button; the "what leaves this computer" marker opens the map in Settings. No 3D or
 * Whiteboards button since batch 24 (Niulang D0215): they are in Items.
 */
import { expect, test } from "@playwright/test";

test("Niulang's bar: work left, Settings and Chat right; the marker opens the session map in Settings", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/");
  const bar = page.locator("header.bar");
  const right = bar.locator(".bar-right");
  await expect(right.getByRole("button", { name: "Settings", exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(right.getByRole("button", { name: "Chat", exact: true })).toBeVisible();
  await expect(right.getByRole("combobox", { name: "Theme" })).toBeVisible();
  await expect(right.locator(".conn-live")).toBeVisible();
  for (const name of ["Show files", "Draw", "Library"]) await expect(bar.getByRole("button", { name, exact: true })).toBeVisible();
  const x = async (l: ReturnType<typeof bar.locator>) => (await l.boundingBox())!.x;
  expect(await x(bar.getByRole("button", { name: "Library", exact: true }))).toBeLessThan(await x(right));
  // No 3D or Whiteboards (Niulang D0215), and no Workspace / Items: the workspace is a tab of the Files window (c16, Niulang 0219).
  // 3D is in the bar again since batch 26 d14 (a new, empty 3D window), as Zhinü's Schematic and Layout.
  await expect(bar.getByRole("button", { name: "3D", exact: true })).toHaveCount(1);
  for (const name of ["Whiteboards", "Workspace", "Items"]) await expect(bar.getByRole("button", { name, exact: true })).toHaveCount(0);
  await expect(bar.getByRole("button", { name: "Session map", exact: true })).toHaveCount(0);

  // One pill for the connection and what leaves (batch 26 d5a): "local" or "online", a click opens the map.
  const marker = bar.getByRole("button", { name: /^Ben, (local|online)\. What leaves this computer: open the session map in Settings$/ });
  await expect(marker).toBeVisible({ timeout: 20_000 });
  await marker.click();
  const section = page.getByRole("tabpanel", { name: "Session map" });
  await expect(section.locator(".session-map")).toBeVisible();
  await expect(section.locator(".session-map")).toContainText("What leaves this computer");
});

// Batch 22 bar polish: one row at every width.
for (const width of [1024, 1280, 1600]) {
  test(`Niulang's bar is one row at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    const bar = page.locator("header.bar");
    const right = bar.locator(".bar-right");
    await expect(right.getByRole("button", { name: "Settings", exact: true })).toBeVisible({ timeout: 20_000 });
    const [rb, fb, bb] = [await right.boundingBox(), await bar.getByRole("button", { name: "Show files", exact: true }).boundingBox(), await bar.boundingBox()];
    expect(Math.abs(rb!.y - fb!.y)).toBeLessThan(20);
    expect(bb!.height).toBeLessThan(70);
    expect(rb!.x + rb!.width).toBeLessThanOrEqual(width + 1);
    // The left group's room (batch 23's open 1024 px fit; batch 24 took 3D and Whiteboards off, Niulang D0215).
    if (process.env["BAR_SHOTS"]) console.log(`niulang ${width}: left`, await bar.locator(".bar-left").evaluate((e) => ({ needs: e.scrollWidth, gets: e.clientWidth })));
    // The left group scrolls sideways when narrow, as Zhinü's (c2, Zhinü D0451, Niulang 0219): every button can be
    // scrolled into view and is then fully inside the bar; Settings and Chat stay in view without scrolling.
    for (const name of ["Settings", "Chat"]) await expect(right.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
    const left = bar.locator(".bar-left");
    const lb = (await left.boundingBox())!;
    for (const b of await left.locator(":scope > button, :scope > .picker > .picker-pill").all()) {
      if (!(await b.isVisible())) continue;
      await b.scrollIntoViewIfNeeded();
      const r = (await b.boundingBox())!;
      expect(r.x >= lb.x - 1 && r.x + r.width <= lb.x + lb.width + 1, `${await b.textContent()} reachable at ${width} px`).toBe(true);
    }
    if (process.env["BAR_SHOTS"]) await page.screenshot({ path: `${process.env["BAR_SHOTS"]}/niulang-${width}.png` });
  });
}
