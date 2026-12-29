/**
 * Import / export wizards for other tools (D0054): a Protel netlist (as
 * Altium writes it) becomes a design, live and offline; a design goes out as
 * a PADS netlist.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { addonsOn, offReason } from "./features.ts";
import { openImport, pickDesign } from "./design-picker.ts";
import { e2eTmp } from "./run-tmp.ts";

const PROTEL = "[\nR1\nRES0805\n10k\n\n\n\n]\n[\nC1\nCAP0805\n100n\n\n\n\n]\n[\nU1\nSOIC8\nLM358\n\n\n\n]\n(\nVOUT\nR1-2\nC1-1\nU1-3\n)\n(\nGND\nC1-2\nU1-4\n)\n(\nVIN\nR1-1\nU1-8\n)\n";
const file = join(e2eTmp("interop-"), "filter.net");
writeFileSync(file, PROTEL);

for (const [where, url] of [["live", "/?design=fixture%2Frc_filter"], ["offline", `http://localhost:${Number(process.env["ZHINU_E2E_PORT"] ?? 5190) + 1}/`]] as const) {
  test(`${where}: a Protel netlist from Altium becomes a design`, async ({ page }) => {
    await page.goto(url);
    await expect(page.locator(where === "live" ? ".conn-live" : ".conn-offline")).toBeVisible({ timeout: 15_000 });
    await openImport(page);
    await page.getByLabel("Netlist file").setInputFiles(file);
    await expect(page.getByText("Protel netlist", { exact: true })).toBeVisible();
    await expect(page.getByText("3 parts · 3 nets")).toBeVisible();
    await page.getByRole("button", { name: "Import as a new cell" }).click();
    await expect(page.locator(".toast")).toContainText("Drawn from a Protel netlist: 3 parts, 3 nets");
    await expect(page.locator(".app[data-design]")).toHaveAttribute("data-design", where === "live" ? /^filter/ : /^device:filter/, { timeout: 15_000 });
    await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  });
}

test("export for another tool: a PADS netlist of rc_filter", async ({ page }) => {
  await page.goto("/?design=fixture%2Frc_filter");
  await expect(page.locator(".app:is([data-design='fixture/rc_filter'], [data-design='rc_filter'])")).toBeVisible({ timeout: 15_000 });
  await pickDesign(page, "__export__");
  const dl = page.waitForEvent("download");
  // The Export… form (batch 28 e5, D0489): opened on "For another tool", one row per format, each with Write.
  await page.getByRole("dialog", { name: "Export" }).locator('[data-export="pads"]').getByRole("button", { name: "Write" }).click();
  const text = readFileSync(await (await dl).path(), "utf8");
  expect(text).toMatch(/^\*PADS-PCB\*\n\*PART\*\n/);
  expect(text).toContain("*SIGNAL* ");
});

const USB = join(process.env.ZHINU_TEST_DESIGNS ?? join(process.env.HOME ?? "", ".cache/zhinu/test-designs"), "archimajor", "USB.SchDoc");
test("an Altium .SchDoc imports through the wizard (D0059)", async ({ page }) => {
  test.skip(!addonsOn("interop"), offReason("interop"));
  test.skip(!existsSync(USB), "run scripts/fetch-test-designs.sh first");
  await page.goto("/?design=fixture%2Frc_filter");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 15_000 });
  await openImport(page);
  await page.getByLabel("Netlist file").setInputFiles(USB);
  await expect(page.getByText("47 parts", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Import as a new cell" }).click();
  await expect(page.locator(".toast")).toContainText("Imported from Altium: 1 sheet(s), 47 parts");
  await expect(page.locator(".app[data-design]")).toHaveAttribute("data-design", /^usb/, { timeout: 15_000 });
});

const PADS = join(process.env.ZHINU_TEST_DESIGNS ?? join(process.env.HOME ?? "", ".cache/zhinu/test-designs"), "kicad-qa", "qa", "data", "eeschema", "plugins", "pads", "issue23855_schematic.txt");
test("a PADS Logic ASCII schematic imports through the wizard (D0062)", async ({ page }) => {
  test.skip(!addonsOn("interop"), offReason("interop"));
  test.skip(!existsSync(PADS), "run scripts/fetch-test-designs.sh first");
  await page.goto("/?design=fixture%2Frc_filter");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 15_000 });
  await openImport(page);
  await page.getByLabel("Netlist file").setInputFiles(PADS);
  await expect(page.getByText("PADS Logic schematic", { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Import as a new cell" }).click();
  await expect(page.locator(".toast")).toContainText("Imported from PADS Logic: 1 sheet(s), 42 parts");
  await expect(page.locator(".app[data-design]")).toHaveAttribute("data-design", /^issue23855/, { timeout: 15_000 });
});

const ROHM_DSN = join(process.env.ZHINU_TEST_DESIGNS ?? join(process.env.HOME ?? "", ".cache/zhinu/test-designs"), "rohm-bd9109", "Design Files", "Schematic_BOM", "BD9109FVMEVK-101_SCH_REV00_2013-11-22.DSN");
test("an OrCAD .DSN imports through the wizard, experimentally (D0061)", async ({ page }) => {
  test.skip(!addonsOn("interop"), offReason("interop"));
  test.skip(!existsSync(ROHM_DSN), "run scripts/fetch-test-designs.sh first");
  await page.goto("/?design=fixture%2Frc_filter");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 15_000 });
  await openImport(page);
  await page.getByLabel("Netlist file").setInputFiles(ROHM_DSN);
  await expect(page.getByText("OrCAD schematic", { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Import as a new cell" }).click();
  await expect(page.locator(".toast")).toContainText("Imported from OrCAD: 4 sheet(s), 12 parts");
});

/** Drop files on the window, as dragging them from the file manager would (D0112). */
async function dropFiles(page: import("@playwright/test").Page, files: { name: string; text: string }[]) {
  await page.evaluate((fs) => {
    const dt = new DataTransfer();
    for (const f of fs) dt.items.add(new File([f.text], f.name));
    window.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, cancelable: true }));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, cancelable: true }));
  }, files);
}

test("dropping a netlist or a KiCad schematic on the window opens the import wizard with it (D0112)", async ({ page }) => {
  await page.goto("/?design=fixture%2Frc_filter");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 15_000 });
  await dropFiles(page, [{ name: "filter.net", text: PROTEL }]);
  await expect(page.getByText("Protel netlist", { exact: true })).toBeVisible();
  await page.getByRole("dialog", { name: "Import from another tool" }).getByLabel("Close").click();

  const kicad = readFileSync(join(import.meta.dirname, "../../fixtures/kicad/rc_filter/rc_filter.kicad_sch"), "utf8");
  await dropFiles(page, [{ name: "dropped_filter.kicad_sch", text: kicad }]);
  await expect(page.getByText("KiCad schematic", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Import as a new cell" }).click();
  await expect(page.locator(".toast")).toContainText("Imported from KiCad: 1 sheet(s), 3 parts");
  await expect(page.locator(".app[data-design]")).toHaveAttribute("data-design", /^dropped_filter/, { timeout: 15_000 });
});
