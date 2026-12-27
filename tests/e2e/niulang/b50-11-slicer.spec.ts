/**
 * Slicing by hand with the person's own Cura (batch 50 item 11, Qixi Q0094): the row, the answer, the layers in the 3D
 * window and their slider, Stop, and the part back after Esc. Skipped where no Cura with a printer is on the computer.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5411 npx playwright test -c niulang/playwright.config.ts --workers=1 b50-11-slicer.spec.ts
 */
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
test("slice the enclosure, look through its layers", async ({ page }) => {
  test.setTimeout(180_000);
  const c = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never);
  const there = (await c.call("niulang.slicer.get" as never, {} as never).catch(() => ({ printers: [] }))) as { printers: { active: boolean }[] };
  c.close();
  test.skip(!there.printers.some((p) => p.active), "no Cura with a printer here");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?item=ecc83-enclosure");
  const viewer = page.getByTestId("viewer");
  await expect.poll(async () => Number(await viewer.getAttribute("data-loaded")), { timeout: 30_000 }).toBeGreaterThan(0);
  await page.keyboard.press("Shift+?");
  await page.keyboard.type("slice");
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  const row = page.getByTestId("slicer-row"), slice = row.getByRole("button", { name: "Slice", exact: true });
  await expect(slice).toBeEnabled({ timeout: 60_000 });
  await slice.click();
  await row.getByRole("button", { name: "Stop" }).click();
  await expect(row.getByTestId("slicer-note")).toHaveText("Stopped.");
  await expect(slice).toBeEnabled();
  await expect(row.getByTestId("slicer-answer")).toHaveCount(0);
  // The part changes while it is sliced: the slice is stopped, and the row says so.
  const d = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ada" } as never, WebSocket as never);
  await slice.click();
  await expect(row.getByRole("button", { name: "Stop" })).toBeVisible();
  await d.call("niulang.params.set" as never, { item: "ecc83-enclosure", material: "pc" } as never);
  await expect(row.getByTestId("slicer-note")).toHaveText("The part changed, so its slice was stopped.");
  d.close();
  await expect(slice).toBeEnabled();
  await slice.click();
  await expect(row.getByTestId("slicer-answer")).toContainText("Nothing was sent to a printer", { timeout: 90_000 });
  const all = Number(await viewer.getAttribute("data-slice"));
  expect(all).toBeGreaterThan(20);
  await expect(viewer).toHaveAttribute("data-slice-top", String(all));
  await row.getByTestId("slicer-layer").fill("12");
  await expect(viewer).toHaveAttribute("data-slice-top", "12");
  if (process.env.B50_SHOTS) await page.screenshot({ path: `${process.env.B50_SHOTS}/layers.png` });
  await row.getByRole("button", { name: "Layers" }).click();
  await expect(viewer).toHaveAttribute("data-slice", "");
  await row.getByRole("button", { name: "Layers" }).click();
  await expect(viewer).toHaveAttribute("data-slice-top", "12");
  await row.getByRole("button", { name: /^Done/ }).click();
  await expect(viewer).toHaveAttribute("data-slice", "");
  expect(errors).toEqual([]);
});
