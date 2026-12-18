/**
 * The installable web app without a Qixi server (a phone, offline; D0045):
 * it's installable (manifest + service worker), and KiCad files picked from
 * the device are imported, edited and kept in the browser, and exported as a
 * KiCad zip (D0051).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { openPicker, pickDesign } from "./design-picker.ts";

async function toPage(page: Page, p: { x: number; y: number }) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * view.scale + view.ox, y: box.y + p.y * view.scale + view.oy };
}

const FIXTURE = join(import.meta.dirname, "../../fixtures/kicad/rc_filter/rc_filter.kicad_sch");

test("offline: open a KiCad file from the device, edit it, keep it on the device, export a KiCad zip", async ({ page }) => {
  await page.goto(`http://localhost:${Number(process.env["ZHINU_E2E_PORT"] ?? 5190) + 1}/`);
  await expect(page.locator(".conn-offline")).toBeVisible({ timeout: 15_000 });
  // Installable: a manifest and a service worker.
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", /manifest\.webmanifest/);
  await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())), { timeout: 15_000 }).toBe(true);
  // Pick a file from the device.
  await page.locator('input[type="file"][aria-label="KiCad files"]').setInputFiles(FIXTURE);
  await expect(page.locator(".status")).toContainText("On this device: rc_filter");
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);

  // Edit with no server: a global label on R1's left end (IN's wire end at 90, 80), placed with Ctrl+L.
  const canvas = page.locator("canvas.viewer").first();
  await canvas.click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+l");
  await page.getByLabel("Label name").fill("FROM_PHONE");
  await page.getByLabel("Label name").press("Enter");
  const at = await toPage(page, { x: 90, y: 80 });
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);

  // Kept on the device: after a reload it's in the design list and still has the label.
  const stored = () =>
    page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const r = indexedDB.open("zhinu");
          r.onsuccess = () => {
            const g = r.result.transaction("designs").objectStore("designs").get("rc_filter");
            g.onsuccess = () => resolve(JSON.stringify(g.result ?? ""));
          };
          r.onerror = () => resolve("");
        }),
    );
  await expect.poll(stored).toContain("FROM_PHONE");
  await page.reload();
  await expect(page.locator(".conn-offline")).toBeVisible({ timeout: 15_000 });
  await pickDesign(page, "device:rc_filter");
  await expect(page.locator(".status")).toContainText("On this device: rc_filter");

  // A new part with no server: load a symbol library from the device (D0055), pick from it, place it.
  const lib = join(import.meta.dirname, "test-results", "Mine.kicad_sym");
  writeFileSync(lib, `(kicad_symbol_lib (version 20241209) (generator "test")
  (symbol "Fuse" (pin_names (offset 0)) (in_bom yes) (on_board yes)
    (property "Reference" "F" (at 0 2.54 0) (effects (font (size 1.27 1.27))))
    (property "Value" "Fuse" (at 0 -2.54 0) (effects (font (size 1.27 1.27))))
    (property "Description" "A fuse from my own library" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
    (symbol "Fuse_0_1" (rectangle (start -2.54 1.016) (end 2.54 -1.016) (stroke (width 0.254) (type default)) (fill (type none))))
    (symbol "Fuse_1_1"
      (pin passive line (at -5.08 0 0) (length 2.54) (name "~" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 5.08 0 180) (length 2.54) (name "~" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))))
)`);
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("a");
  await page.getByLabel("Symbol library files").setInputFiles(lib);
  await expect(page.locator(".chooser-foot")).toContainText("Loaded 1 symbols");
  await page.getByLabel("Search parts").fill("fuse");
  await expect(page.locator(".chooser-item").first()).toContainText("Mine:Fuse");
  await page.keyboard.press("Enter");
  const spot = await toPage(page, { x: 101.6, y: 101.6 });
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.click(spot.x, spot.y);
  await expect.poll(stored).toContain("Mine:Fuse");

  // Export downloads a zip with the KiCad project, the label in it.
  const dl = page.waitForEvent("download");
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+Shift+E");
  const file = await (await dl).path();
  const zip = readFileSync(file).toString("latin1");
  expect(zip.startsWith("PK")).toBe(true);
  expect(zip).toContain("rc_filter.kicad_pro");
  expect(zip).toContain('(global_label "FROM_PHONE"');
  expect(zip).toContain('(lib_id "Mine:Fuse")');
});

test("offline: a window's title search opens a different cell kept on the device (D0456 review fix 1)", async ({ page }) => {
  await page.goto(`http://localhost:${Number(process.env["ZHINU_E2E_PORT"] ?? 5190) + 1}/`);
  await expect(page.locator(".conn-offline")).toBeVisible({ timeout: 15_000 });
  const files = page.locator('input[type="file"][aria-label="KiCad files"]');
  await files.setInputFiles(FIXTURE);
  await expect(page.locator(".status")).toContainText("On this device: rc_filter");
  // An edit keeps it on the device (a design opened from a file is stored once changed, D0051).
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+l");
  await page.getByLabel("Label name").fill("KEPT");
  await page.getByLabel("Label name").press("Enter");
  const at = await toPage(page, { x: 90, y: 80 });
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => new Promise<boolean>((resolve) => {
    const r = indexedDB.open("zhinu");
    r.onsuccess = () => {
      const g = r.result.transaction("designs").objectStore("designs").get("rc_filter");
      g.onsuccess = () => resolve(!!g.result);
    };
    r.onerror = () => resolve(false);
  }))).toBe(true);
  await files.setInputFiles(join(import.meta.dirname, "../../fixtures/kicad/label_on_wire/label_on_wire.kicad_sch"));
  await expect(page.locator(".status")).toContainText("On this device: label_on_wire");
  await expect(page.locator('.win-bar[data-kind="schematic"] .win-cell-name').first()).toHaveText("label_on_wire");
  // Pick the other one in the window's title: it opens (the page's one engine moves there), not "Opening…" for good.
  await pickDesign(page, "device:rc_filter");
  await expect(page.locator(".status")).toContainText("On this device: rc_filter");
  await expect(page.locator('.win-bar[data-kind="schematic"] .win-cell-name').first()).toHaveText("rc_filter");
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
});

test("offline opens nothing by itself and says it isn't the live session (D0076)", async ({ page }) => {
  await page.goto(`http://localhost:${Number(process.env["ZHINU_E2E_PORT"] ?? 5190) + 1}/`);
  await expect(page.locator(".conn-offline")).toHaveText("Offline", { timeout: 15_000 });
  const card = page.getByRole("region", { name: "Not connected" });
  await expect(card).toContainText("There's no Qixi server here");
  await expect(page.locator("canvas.viewer")).toHaveCount(0);
  // Working on the device is still one tap away.
  await card.getByLabel("KiCad files to open").setInputFiles(FIXTURE);
  await expect(page.locator(".status")).toContainText("On this device: rc_filter");
});

test("a Qixi server that refuses this device: how to connect, no previews of its designs (D0076)", async ({ page }) => {
  // What a phone on the LAN gets from the API (packages/server/src/http.ts); its session refuses the WebSocket too.
  await page.route("**/api/**", (r) => r.fulfill({ status: 403, contentType: "application/json", body: '{"refused":true}' }));
  await page.goto(`http://localhost:${Number(process.env["ZHINU_E2E_PORT"] ?? 5190) + 1}/`);
  await expect(page.locator(".conn-offline")).toHaveText("Not connected", { timeout: 15_000 });
  const card = page.getByRole("region", { name: "Not connected" });
  await expect(card).toContainText("only accepts connections from that computer");
  await expect(card).toContainText(`adb reverse tcp:${Number(process.env["ZHINU_E2E_PORT"] ?? 5190) + 1} tcp:${Number(process.env["ZHINU_E2E_PORT"] ?? 5190) + 1}`);
  await expect(page.locator("canvas.viewer")).toHaveCount(0);
  await expect((await openPicker(page)).filter({ hasText: "ecc83" })).toHaveCount(0);
});
