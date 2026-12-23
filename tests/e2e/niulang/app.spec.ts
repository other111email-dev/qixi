/**
 * 牛郎 Niulang's app (batch 8 items 5, 8–11; Niulang D0015, D0016): open an assembly in 3D, run the fit
 * check, ask what's on the other side of P5, keep a proposed interface, name a reference by picking faces
 * and rename it, light and dark. NIULANG_SHOTS=<dir> also writes the screenshots for the batch report.
 */
import { expect, test, type Page } from "@playwright/test";
import { openPicker, pickDesign } from "../design-picker.ts";
import { HAS_ECC83_BOARD, NO_ECC83_BOARD } from "../standalone.ts";

const shots = process.env.NIULANG_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const loaded = async (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

test("Niulang: assembly in 3D, fit check, across, proposals", async ({ page }) => {
  test.skip(!HAS_ECC83_BOARD, NO_ECC83_BOARD);
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/");
  await expect(page).toHaveTitle("牛郎 Niulang");
  await expect(page.locator(".brand")).toHaveText("牛郎 Niulang");
  // Nothing open: the 3D window's cell search is open (batch 26 d14); typing lists the cells.
  const entries = await openPicker(page, "Cell");
  await page.keyboard.type("ECC83");
  for (const t of ["ECC83 board in its enclosure", "ECC83 board in the bad enclosure", "ECC83 push-pull preamp board", "ECC83 enclosure"]) await expect(entries.filter({ hasText: t }).first()).toBeVisible();

  // The bad assembly: two failures, highlighted.
  await pickDesign(page, "ecc83-in-bad-enclosure", "Cell");
  await loaded(page);
  // The fit is checked on open: one line on the 3D view says so; the item's card has the findings (Niulang D0109).
  await expect(page.getByTestId("view-problem")).toContainText("Doesn't fit: 2 problems", { timeout: 30_000 });
  await page.getByTestId("item-header").click();
  await page.getByRole("button", { name: "Fit check" }).click();
  const fit = page.getByTestId("fit");
  await expect(fit).toContainText("Doesn't fit: 2 failures");
  await expect(fit.locator('.nl-finding[data-level="fail"]')).toHaveCount(2);
  await expect(fit).toContainText("P6 on Standoff 3 of ECC83 enclosure (bad): 0.60 mm off the standoff's axis");
  await expect(fit).toContainText("U1 (56.0 mm tall, from a height-mm claim) goes 3.60 mm into Lid inner face");
  await shot(page, "assembly-bad-fit-light");
  await fit.locator('.nl-finding[data-level="fail"]').first().click();
  await expect(fit.locator(".nl-finding.on")).toHaveCount(1);

  // What's on the other side of P5?
  await page.getByTestId("holes").getByRole("button", { name: "P5" }).click();
  await expect(page.getByTestId("across")).toContainText("P5 sits on Standoff 2 of ECC83 enclosure (bad) (0.05 mm off, tolerance 0.20 mm).");
  await shot(page, "across-p5-light");
  // And from the enclosure's side.
  await page.getByTestId("named-by-you").locator(".nl-trow", { hasText: "Standoff 2" }).click();
  await expect(page.getByTestId("across")).toContainText("Standoff 2 of ECC83 enclosure (bad) carries P5");

  // The good assembly: P8 has no interface; propose, keep it, fit is clean.
  await pickDesign(page, "ecc83-in-enclosure", "Cell");
  await loaded(page);
  await page.getByTestId("item-header").click();
  await page.getByRole("button", { name: "Fit check" }).click();
  await expect(page.getByTestId("fit")).toContainText("✓ Fits");
  await expect(page.getByTestId("fit")).toContainText("margin 0.15 mm"); // rounded for reading
  await expect(page.getByTestId("fit")).toContainText("Hole P8 of ECC83 push-pull preamp board has no mounting interface");
  await page.getByTestId("interfaces").getByRole("button", { name: "Propose" }).click();
  const props = page.getByTestId("proposals");
  await expect(props).toContainText("P8 on Standoff 1");
  await props.getByRole("button", { name: "Keep" }).click();
  await expect(page.getByTestId("interfaces").locator("button.row", { hasText: "P8 on Standoff 1" })).toBeVisible();
  await page.getByRole("button", { name: "Fit check" }).click();
  await expect(page.getByTestId("fit")).not.toContainText("Hole P8 of ECC83 push-pull preamp board has no mounting interface");

  // Dark.
  await page.getByRole("combobox", { name: "Theme" }).selectOption("dark"); // the shell's theme picker, as in Zhinü (batch 10, D0234)
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await shot(page, "assembly-good-dark");
});

test("Niulang: pick faces, name a reference, rename it", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  await page.getByRole("button", { name: "See through" }).click(); // solid
  await page.getByRole("button", { name: "ECC83 enclosure: base", exact: true }).click(); // hide the base…
  await page.getByRole("button", { name: "Fit view" }).click(); // …and look at the lid: its top face is in the middle
  // Hover the middle of the view: the lid's top face lights up and says what it is.
  const canvas = page.getByTestId("viewer");
  const box = (await canvas.boundingBox())!;
  const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(mid.x, mid.y);
  await expect(page.getByTestId("hover-tip")).toContainText(/Face \d+ · flat/);
  await page.mouse.click(mid.x, mid.y);
  // Its card at the click (Niulang D0109): what it is, Name… (it has no name yet).
  await expect(page.getByTestId("face-card")).toContainText("Face · ECC83 enclosure: lid");
  await expect(page.getByTestId("face-card")).toContainText(/Plane, facing \+Z/);
  await shot(page, "item-picked-light");
  await page.getByRole("button", { name: "Name…" }).click();
  await page.getByLabel("Reference name").fill("Lid top");
  await page.getByTestId("picked").getByRole("button", { name: "datum" }).click();
  await page.getByRole("button", { name: "Name", exact: true }).click();
  const row = page.getByTestId("face-card");
  // ref.name reads the STEP on the server (2–3 s on a busy laptop, its reader thread cold); on a fresh server the first
  // open's meshes (batch 41 m1) are made at about the same time, so allow more than the default 5 s.
  await expect(row.locator(".nl-ref")).toContainText("Lid top", { timeout: 15_000 });
  await expect(row).toContainText("Role: datum");
  // Named on hover now.
  await page.mouse.move(mid.x + 1, mid.y + 1);
  await expect(page.getByTestId("hover-tip")).toHaveText("Lid top");
  // Rename.
  await row.getByRole("button", { name: "Rename" }).click();
  await page.getByLabel("New name for Lid top").fill("Lid outer face");
  await page.locator("form").getByRole("button", { name: "Rename", exact: true }).click();
  await expect(page.locator(".nl-ref", { hasText: "Lid outer face" })).toBeVisible();
  await expect(page.getByTestId("named-by-you")).toContainText("Lid outer face");
});
