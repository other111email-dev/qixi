/**
 * Batch 26 d5a (Ben, 2026-12-04) and d13: the shared top bar at 1024 px. One pill for the connection and what leaves
 * this computer, in words ("local" / "online", no emoji), that opens the session map; the theme reads System / Light /
 * Dark; a › at the left group's scroll edge when buttons are hidden past it, which scrolls the bar. The Plot button
 * between Lab and Library opens an empty Plot window (Open…, the shared dialog) and brings it forward after.
 */
import { expect, test } from "@playwright/test";
import { addonsOn } from "./features.ts";

test("at 1024 px: the left buttons fit, or the › shows; narrower, the › shows and scrolls the bar", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  const bar = page.locator("header.bar");
  const left = bar.locator(".bar-left");
  // The measurement for the report (BAR_SHOTS=dir also saves a picture).
  const fit = await left.evaluate((e) => ({ needs: e.scrollWidth, gets: e.clientWidth }));
  if (process.env["BAR_SHOTS"]) {
    console.log("zhinu 1024: left", JSON.stringify(fit));
    await page.screenshot({ path: `${process.env["BAR_SHOTS"]}/zhinu-bar-1024.png`, clip: { x: 0, y: 0, width: 1024, height: 60 } });
  }
  // With the app's own browser fonts the left group fits at 1024 px (642 of 648 px, measured 2026-12-04); this
  // headless Chromium draws the words wider (684 of 631), so here the rule is: it fits, or the › says it scrolls.
  console.log("zhinu 1024: left", JSON.stringify(fit));
  await expect(bar.getByRole("button", { name: "More buttons: scroll the bar" })).toHaveCount(fit.needs <= fit.gets + 1 ? 0 : 1);

  // The theme in three words; the connection pill has no emoji.
  const theme = bar.getByRole("combobox", { name: "Theme" });
  await expect(theme.locator("option")).toHaveText(["System", "Light", "Dark"]);
  const conn = bar.locator(".conn-live");
  await expect(conn).toBeVisible();
  expect(await conn.textContent()).not.toMatch(/\p{Extended_Pictographic}/u);
  if (addonsOn("session-map")) await expect(conn.locator(".conn-where")).toHaveText(/^(local|online)$/);

  // Narrower: the › says the bar scrolls, and a click scrolls it.
  await page.setViewportSize({ width: 760, height: 720 });
  const more = bar.getByRole("button", { name: "More buttons: scroll the bar" });
  await expect(more).toBeVisible();
  const x0 = await left.evaluate((e) => e.scrollLeft);
  await more.click();
  await expect.poll(() => left.evaluate((e) => e.scrollLeft)).toBeGreaterThan(x0);
  // At the end, no › (nothing more that way).
  await left.evaluate((e) => (e.scrollLeft = e.scrollWidth));
  await expect(more).toHaveCount(0);
});

test("the Plot button: between Lab and Library, opens an empty Plot window, then brings it forward", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  const left = page.locator(".bar-left");
  const names = await left.locator(":scope > button").allTextContents();
  const i = names.indexOf("Plot");
  expect(i).toBeGreaterThan(0);
  expect(names[i + 1]).toBe("Library");
  if (addonsOn("lab")) expect(names[i - 1]).toBe("Lab");
  await left.getByRole("button", { name: "Plot", exact: true }).click();
  const plot = page.locator(".plot-panel.plot-empty");
  await expect(plot).toBeVisible();
  // Open… (D0505): the shared dialog, with Recent runs as its first place.
  await expect(plot.getByRole("button", { name: "Open…" })).toBeVisible();
  await plot.getByRole("button", { name: "Open…" }).click();
  await expect(page.getByRole("dialog", { name: "Open a run or file" }).getByRole("tab", { name: "Recent runs" })).toBeVisible();
  await page.keyboard.press("Escape");
  await left.getByRole("button", { name: "Plot", exact: true }).click();
  await expect(page.locator(".plot-panel")).toHaveCount(1);
});
