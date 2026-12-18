/**
 * Inputs can't be set to a combination that doesn't exist; a size × length matrix (batch 18 item 3, Zhinü
 * D0382): ISO 4762 with M6, length 6 is marked (M6 comes from 8 to 60); picking it moves the length to 8 and a
 * line says why; the Matrix shows the sizes × lengths with ISO 4762's holes empty; clicking M4 × 20 shows the
 * part. The Chips / Matrix choice is the person's (prefs `library.inputs`), put back after.
 * Written in the daytime of batch 18, run at the merge.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5272 npx playwright test -c niulang/playwright.config.ts --workers=1 library-matrix.spec.ts
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const ben: Actor = { kind: "human", id: "Ben" };

test.afterAll(async () => {
  const c = await connectSession(`ws://localhost:${PORT}/rpc`, ben, WebSocket as never, 30_000, { app: "niulang" });
  await c.call("prefs.set" as never, { prefs: { library: { inputs: null } } } as never).catch(() => undefined);
  c.close();
});

test("Niulang: ISO 4762 inputs that know each other, and the size × length matrix", async ({ page }) => {
  await page.goto("/?item=ecc83-enclosure");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.locator("header.bar").getByRole("button", { name: "Library", exact: true }).click();
  const lib = page.getByLabel("Library view");
  await lib.getByLabel("Cell", { exact: true }).locator('[data-cell="ISO4762"]').click();
  const inputs = lib.getByLabel("Inputs", { exact: true });
  const length = inputs.getByLabel("Length", { exact: true });

  // Chips: six sizes as chips; the lengths (more than six) a dropdown.
  await inputs.getByRole("group", { name: "Size" }).getByRole("button", { name: "M6", exact: true }).click();
  await expect(length.locator('option[value="6"]')).toHaveAttribute("data-ok", "0");
  await expect(length.locator('option[value="6"]')).toContainText("M6 comes from 8 to 60");
  await expect(length.locator('option[value="8"]')).toHaveAttribute("data-ok", "1");
  await length.selectOption("6");
  await expect(length).toHaveValue("8");
  await expect(inputs.getByRole("status", { name: "Inputs moved" })).toHaveText("M6 comes from 8 to 60: length moved to 8.");
  await expect(lib.locator('[data-recipe="iso4762-m6x8-a2-70"]')).toHaveAttribute("data-state", "ready", { timeout: 20_000 });

  // Matrix: sizes down the side, lengths across, holes where ISO 4762 has none.
  await inputs.getByRole("group", { name: "Show the table as" }).getByRole("button", { name: "Matrix" }).click();
  const m = inputs.getByRole("table", { name: "Matrix" });
  await expect(m.locator("tbody th")).toHaveText(["M2", "M2.5", "M3", "M4", "M5", "M6"]);
  await expect(m.getByRole("button", { name: "M6 × 8" })).toHaveAttribute("aria-pressed", "true");
  await expect(m.getByLabel("no M6 × 6")).toHaveCount(1);
  await expect(m.getByLabel("no M2 × 30")).toHaveCount(1);
  await expect(m.getByRole("button", { name: "M3 × 10" })).toBeVisible();
  await m.getByRole("button", { name: "M4 × 20" }).click();
  await expect(lib.locator('[data-recipe="iso4762-m4x20-a2-70"]')).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  await expect(lib.getByRole("button", { name: /^Place in/ })).toBeEnabled();
  // The choice is remembered: another cell with two columns opens as a matrix too.
  await lib.getByLabel("Cell", { exact: true }).locator('[data-cell="Standoff-MF"]').click();
  await expect(inputs.getByRole("table", { name: "Matrix" })).toBeVisible();
  // A one-column family (nuts) keeps chips.
  await lib.getByLabel("Cell", { exact: true }).locator('[data-cell="ISO4032"]').click();
  await expect(inputs.getByRole("group", { name: "Show the table as" })).toHaveCount(0);
  if (process.env.ZHINU_SHOT) await lib.screenshot({ path: process.env.ZHINU_SHOT.replace(/\.png$/, "-niulang-matrix.png") });
});
