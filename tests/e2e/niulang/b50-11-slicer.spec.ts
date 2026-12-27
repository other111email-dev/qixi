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
  const answer = row.getByTestId("slicer-answer"), note = row.getByTestId("slicer-note"), done = "Nothing was sent to a printer";
  const as = (id: string) => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id } as never, WebSocket as never);
  const item = "ecc83-enclosure", ada = await as("Ada"), ben = await as("Ben");
  // The part is made another way up while it is sliced: the slice is stopped, and the row says so.
  await slice.click();
  await expect(row.getByRole("button", { name: "Stop" })).toBeVisible();
  await ada.call("niulang.params.set" as never, { item, making: { process: "fdm", up: [1, 0, 0] } } as never);
  await expect(note).toHaveText("The part changed, so its slice was stopped.");
  await expect(slice).toBeEnabled();
  await ada.call("niulang.params.set" as never, { item, making: null } as never);
  // Somebody else's slice first: this one says that it waits. Then another material, which isn't the slicer's: it goes on.
  const hers = (ada.call("niulang.slicer.slice" as never, { item } as never) as Promise<unknown>).catch(() => undefined);
  await slice.click();
  await expect(row.getByRole("button", { name: "Waiting for another slice" })).toBeVisible();
  await ada.call("niulang.slicer.stop" as never, {} as never);
  await hers;
  await ada.call("niulang.params.set" as never, { item, material: "pc" } as never);
  await expect(answer).toContainText(done, { timeout: 90_000 });
  await ada.call("niulang.params.set" as never, { item, material: "abs" } as never);
  await page.waitForTimeout(1500);
  await expect(answer).toContainText(done);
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
  // Another 3D window in front takes the row away, and its slice with it.
  await page.keyboard.press("Shift+?");
  await page.keyboard.type("slice");
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  await slice.click();
  await expect(row.getByRole("button", { name: "Stop" })).toBeVisible();
  await page.getByRole("button", { name: "3D", exact: true }).first().click();
  await expect(page.getByTestId("view-window")).toHaveCount(2);
  await expect(row).toHaveCount(0);
  await page.waitForTimeout(500);
  expect((await ben.call("niulang.slicer.stop" as never, {} as never)) as unknown).toEqual({ stopped: 0 });
  ada.close(); ben.close();
  expect(errors).toEqual([]);
});
