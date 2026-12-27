/**
 * The JLC fab package in the app (D0180, add-on "fab"): the Board view's "JLC files" button writes the
 * Gerber zip, BOM and CPL from the design's routed .kicad_pcb (KiCad's pic_programmer demo) into its
 * exports/jlc folder, and says which parts have no LCSC number. The JLC parts list imports from Keys
 * (D0179). Needs kicad-cli (skips without it).
 *
 * Written 2026-11-22 in daytime mode and not run yet (rule 10 of docs/batch-3.md): it runs with the
 * merged branch's full e2e pass.
 */
import { byCell } from "./cell-id.ts";
import { readFileSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";

test.skip(!addonsOn("fab"), offReason("fab"));
// Looked for on PATH, never run: kicad-cli rewrites the person's KiCad settings on every run (batch 41 f1).
const kicadCli = (process.env["PATH"] ?? "").split(delimiter).some((d) => {
  try {
    return d !== "" && (statSync(join(d, "kicad-cli")).mode & 0o111) !== 0;
  } catch {
    return false;
  }
});

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DESIGN = "demo/pic_programmer";
const SAMPLE = join(import.meta.dirname, "../../packages/server/src/parts/recorded/jlc-parts-sample.csv");

test("JLC files from the Board view; the JLC parts list from Keys", async ({ page }) => {
  test.skip(!kicadCli, "needs kicad-cli");
  test.setTimeout(180_000);
  const me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });

  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(`.app${byCell("data-design", DESIGN)}`)).toBeVisible({ timeout: 30_000 });
  await openBoardViewer(page);
  const board = page.locator(".board-panel");
  await expect(board).toBeVisible();
  // JLC files is the Export… form's first row since batch 28 e5 (D0489).
  await board.getByRole("button", { name: "Export…" }).click();
  await page.getByRole("dialog", { name: "Export" }).locator('[data-export="jlc"]').getByRole("button", { name: "Write" }).click();
  await expect(page.locator(".toast")).toContainText("JLC files written in exports/jlc: pic_programmer-gerbers.zip", { timeout: 90_000 });
  await expect(page.locator(".toast")).toContainText("No LCSC number:");
  await page.getByRole("dialog", { name: "Export" }).getByRole("button", { name: "Close" }).click();

  // The same through the command API: the check read the zip back.
  const r = await me.call("fab.jlc", {});
  expect(r.ok).toBe(true);
  expect(r.placements).toBeGreaterThan(10);

  // Keys → JLC parts list: import the sample list; the status chip shows its size.
  // Part search at distributors is reached from the library view (D0216; it replaced the Parts button).
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await page.getByRole("button", { name: "Search distributors" }).click();
  const parts = page.locator(".parts-panel");
  await parts.getByRole("button", { name: "Keys" }).click();
  const row = parts.locator('[data-provider="jlc-list"]');
  await expect(row).toContainText("JLC parts list");
  await row.getByLabel("JLC parts list file").setInputFiles({ name: "jlc.csv", mimeType: "text/csv", buffer: readFileSync(SAMPLE) });
  await expect(row).toContainText("Imported 4 parts.");
  await expect(row.locator(".chip")).toHaveText("4 parts");
  await row.getByRole("button", { name: "Remove" }).click();
  await expect(row.locator(".chip")).toHaveText("none");
  me.close();
});
