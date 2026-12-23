/**
 * Niulang makes CAD, step 1 (batch 11 item 11; Niulang D0023, D0029, D0030): pad a sketch in the app, see it
 * in 3D with its named refs, pad it again (refs keep their ids), and check the Items list and the session
 * map's engine worker. The engine runs in a worker process on the server's job runner.
 * Run: cd tests/e2e && npx playwright test -c niulang/playwright.config.ts --workers=1 pad.spec.ts
 */
import { expect, test } from "@playwright/test";

const loaded = async (page: import("@playwright/test").Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

test("Niulang: pad a rectangle with a hole, see it in 3D with its refs, pad it again", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  // The view reads the engine's mesh of a built body, not its STEP (Niulang D0113).
  const files: { url: string; status: number }[] = [];
  // The path only: a mesh's address carries its STEP hash (`?v=`, batch 41 m1, Niulang 0238), which the check isn't about.
  page.on("response", (r) => { if (r.url().includes("/kb-file/")) files.push({ url: decodeURIComponent(new URL(r.url()).pathname), status: r.status() }); });
  await page.goto("/");
  await expect(page.locator(".brand")).toHaveText("牛郎 Niulang");

  await page.getByRole("button", { name: "Pad a sketch…" }).click();
  const form = page.getByRole("form", { name: "Pad a sketch" });
  await form.getByLabel("Part").fill("e2e-plate");
  await form.getByLabel("Width (mm)").fill("40");
  await form.getByLabel("Height (mm)").fill("30");
  await form.getByLabel("Holes (x,y,diameter; …)").fill("20,15,10");
  await form.getByLabel("Length (mm)").fill("20");
  await form.getByRole("button", { name: "Pad", exact: true }).click();

  // (1200 − 25π)·20 = 22429.20 mm³, 7 faces, 7 refs (2 caps + 4 walls + the hole).
  await expect(form.getByRole("status")).toContainText("Pad 1", { timeout: 90_000 });
  await expect(form.getByRole("status")).toContainText("22429.20 mm³, 7 faces, 7 refs");
  await expect(page.getByRole("button", { name: /e2e-plate/ }).first()).toBeVisible();
  await loaded(page);
  const plate = files.filter((f) => f.url.includes("e2e-plate"));
  expect(plate.some((f) => f.url.endsWith(".step.mesh") && f.status === 200)).toBe(true);
  expect(plate.some((f) => f.url.endsWith(".step"))).toBe(false);
  // Items lists only the names a person gave (Niulang D0110): none yet on a fresh plate. Its 7 auto-named faces are on
  // their cards, and the filter finds them on the feature that made them.
  await expect(page.getByTestId("named-by-you")).toHaveCount(0);
  await expect(page.locator('[data-feature="e2e-plate-pad-1"]')).toContainText("Pad 1");
  const filter = page.getByLabel("Filter the open cell's features, refs and sketches");
  await filter.fill("pad 1 side hole1");
  await expect(page.locator('[data-feature="e2e-plate-pad-1"]')).toBeVisible();
  await filter.fill("");
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/pad-plate.png` });

  // A second pad on the same part (symmetric, no hole): fused into the part's body (Niulang D0031); Pad 1's refs stay.
  await form.getByLabel("Holes (x,y,diameter; …)").fill("");
  await form.getByRole("button", { name: "Symmetric" }).click();
  await form.getByLabel("Length (mm)").fill("6");
  await form.getByRole("button", { name: "Pad", exact: true }).click();
  await expect(form.getByRole("status")).toContainText("Pad 2", { timeout: 90_000 });
  // 1200·3 (below the plate) + 25π·3 (the hole filled up to z = 3) + (1200 − 25π)·20 = 26264.82 mm³: one body, two features.
  await expect(form.getByRole("status")).toContainText("26264.82 mm³");
  await expect(page.locator('[data-feature="e2e-plate-pad-1"]')).toBeVisible();
  await expect(page.locator('[data-feature="e2e-plate-pad-2"]')).toHaveAttribute("data-status", "ok");
  await loaded(page);
  await filter.fill("pad 2 end face");
  await expect(page.locator('[data-feature="e2e-plate-pad-2"]')).toBeVisible();
  await expect(page.locator('[data-feature="e2e-plate-pad-1"]')).toBeHidden();
  await filter.fill("");

  // A bad sketch says why, and nothing is written.
  await form.getByRole("button", { name: "Sketch JSON" }).click();
  await form.getByLabel("Sketch JSON").fill('{"elements":[{"id":"a","type":"line","from":[0,0],"to":[10,0]}]}');
  await form.getByRole("button", { name: "Pad", exact: true }).click();
  await expect(page.getByText(/isn't closed/)).toBeVisible();
});
