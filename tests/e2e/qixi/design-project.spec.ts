/**
 * Zhinü's dropdown lists only Zhinü designs (batch 17 item 3, D0372, superseding D0361 point 4): with KiCad's ecc83
 * demo open, This project has no "· Niulang" rows (its board item and assemblies are in Niulang's own dropdown, which
 * still lists them); All is grouped by project like Niulang's (batch 17 item 4, D0372).
 * Run: cd tests/e2e && QIXI_E2E_PORT=5327 npx playwright test -c qixi/playwright.config.ts --workers=1 design-project.spec.ts
 */
import { cellIdNow, expectCell } from "../cell-id.ts";
import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { openPicker, pickDesign, sectionIds } from "../design-picker.ts";

const RPC = `ws://localhost:${process.env.QIXI_E2E_PORT ?? "5208"}/rpc`;

test("Zhinü: no Niulang rows in the Design dropdown; All by project; Niulang's dropdown still has its items", async ({ page }) => {
  test.skip(!existsSync("/usr/share/kicad/demos/ecc83"), "KiCad's demos aren't installed");
  await page.goto("/");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await pickDesign(page, await cellIdNow("demo/ecc83", RPC));
  await expectCell(page, "demo/ecc83", 60_000, RPC);

  // Zhinü's cells are found in a window's title search since batch 25 L7 (D0456): the cell open is in the Workspace
  // group, Niulang's items aren't listed (they open in Niulang). The pill's project groups (D0361) aren't there.
  await openPicker(page);
  const listbox = page.locator('[role="listbox"][aria-label="Cells and pages"]');
  await expect.poll(() => sectionIds(page, "workspace"), { timeout: 30_000 }).toContain(await cellIdNow("demo/ecc83", RPC));
  for (const s of ["workspace", "recent", "all"]) expect((await sectionIds(page, s)).filter((id) => id.startsWith("niulang:"))).toEqual([]);
  await expect(listbox).not.toContainText("· Niulang");
  await page.keyboard.press("Escape");

  // Niulang's own cell search (its 3D window's cell pill, batch 26 d14) still lists the board and the assemblies.
  await page.goto("/niulang/?item=ecc83-in-enclosure");
  await openPicker(page, "Cell");
  await page.keyboard.type("ecc83");
  // Workspace, Recent and All (batch 30 e5, D0500): a cell opened lately is under Recent. "ecc83-pp (2)" is Zhinü's
  // saved copy of KiCad's demo above (named after it, and this workspace has an ecc83-pp already).
  const all = (await Promise.all(["workspace", "recent", "all"].map((s) => sectionIds(page, s, "Cell")))).flat();
  for (const id of ["ecc83-pp", "ecc83-in-enclosure", "ecc83-in-bad-enclosure"]) expect(all).toContain(id);
});
