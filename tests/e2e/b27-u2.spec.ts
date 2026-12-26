/**
 * Batch 27 group U2 (Q0003, Zhinü D0486): the cell search lists on a click (e3), a Workspace row's name wins over its
 * badge (e4), a KiCad demo shows its name with its title on hover (e24), and F fits while viewing a layout (e21; the
 * 3D view has no data-view to read: checked by hand, see docs/batch-27-reports/U2.md).
 * Screenshots go to $U2_SHOTS when set.
 */
import { byCell } from "./cell-id.ts";
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { addonsOn } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";
import { restoreWorkspaceAfter } from "./zhinu-workspace.ts";

const SHOTS = process.env["U2_SHOTS"];
const shot = async (page: Page, name: string, el?: ReturnType<Page["locator"]>) => {
  if (SHOTS) await (el ?? page).screenshot({ path: `${SHOTS}/${name}.png` }).catch(() => undefined);
};
async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app${byCell("data-design", design)}`)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.schematic${byCell("data-cell", design)} canvas.viewer`).first()).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
}
const DEMO = "/usr/share/kicad/demos/vme-wren";

restoreWorkspaceAfter();

test("e3: a click into Find a cell… or a window's cell pill lists the Workspace and the actions; Esc closes", async ({ page }) => {
  test.setTimeout(150_000); // the first spec of a run waits for the dev server's first build
  await open(page, "fixture/rc_filter");
  await page.locator('[data-files-tab="workspace"]').click();
  const find = page.getByRole("combobox", { name: "Find a cell" });
  await find.click();
  const list = page.locator('[role="listbox"][aria-label="Find a cell: matches"]');
  await expect(list.locator('[data-section="workspace"]:is([data-value="fixture/rc_filter"], [data-value="rc_filter"])')).toBeVisible();
  await expect(page.locator(".bar-drop.cell-search .bar-drop-group", { hasText: "Actions" })).toHaveCount(1);
  await expect(page.locator('.bar-drop.cell-search [data-value="__create__"]')).toHaveCount(0);
  await shot(page, "e3-zhinu-find-a-cell-on-click");
  // Nothing typed, nothing picked: Enter opens nothing (review fix); the list stays.
  await expect(list.locator('[aria-selected="true"]')).toHaveCount(0);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  await expect(page.locator(".app")).toHaveAttribute("data-design", "fixture/rc_filter");
  await expect(list).toHaveCount(1);
  // ↓ picks the first row.
  await page.keyboard.press("ArrowDown");
  await expect(list.locator('[role="option"]').first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  // A click away closes it too.
  await find.click();
  await expect(list).toHaveCount(1);
  const c = (await page.locator(".schematic canvas.viewer").first().boundingBox())!;
  await page.mouse.click(c.x + c.width - 12, c.y + c.height - 12); // clear of the list
  await expect(list).toHaveCount(0);
  // The window's cell pill: its list shows at once as well.
  await page.locator('.win-row[data-kind="schematic"]:is([data-cell="fixture/rc_filter"], [data-cell="rc_filter"]) .win-cell').click();
  const pillList = page.locator('[role="listbox"][aria-label="Cells and pages"]');
  await expect(pillList.locator('[data-section="workspace"]:is([data-value="fixture/rc_filter"], [data-value="rc_filter"])')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pillList).toHaveCount(0);
});

test("e4: at the default side width a row's name shows whole; the badge is cut first and its words are in the tooltip", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  await page.locator('[data-files-tab="workspace"]').click();
  const rows = page.locator(".items .items-row:has(.items-badge)");
  await expect(rows.first()).toBeVisible({ timeout: 30_000 });
  // Open the tree's folded entries so rows like Checks show.
  const check = async () => {
    for (const r of await rows.all()) {
      const name = r.locator(".items-name");
      const [sw, cw] = await name.evaluate((el) => [el.scrollWidth, el.clientWidth]);
      const badge = (await r.locator(".items-badge").textContent()) ?? "";
      const label = (await name.textContent()) ?? "";
      // The name is cut only when it alone is wider than the row: the badge has given way (gone), and the name is wider
      // than the room the row leaves it. The room is measured (the row's padding, its fold arrow, icon and the gaps):
      // a nested row with an icon keeps about 70 px of them at the default width, more than the 60 px this check
      // assumed before batch 32 g10's longer "BOM & configs" name reached it.
      const room = await r.evaluate((el, nameEl) => {
        const cs = getComputedStyle(el);
        const gap = parseFloat(cs.columnGap) || 0;
        const shown = [...el.children].filter((k) => k !== nameEl && getComputedStyle(k).display !== "none" && !k.classList.contains("items-badge") && !k.classList.contains("items-note"));
        return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - shown.reduce((w, k) => w + (k as HTMLElement).offsetWidth + gap, 0);
      }, await name.elementHandle());
      if (sw > cw + 1) {
        expect(await r.locator(".items-badge").isVisible(), `${label} cut while its badge still shows`).toBe(false);
        expect(sw, `${label} cut while the row could hold it`).toBeGreaterThan(room + 1);
      }
      expect(await r.getAttribute("title"), `${label}: the tooltip holds the badge`).toContain(badge);
    }
  };
  await check();
  // Narrow the side window: the names still win.
  const side = page.locator(".items").first();
  await side.evaluate((el) => ((el as HTMLElement).style.width = "170px"));
  await page.waitForTimeout(200);
  await check();
  await shot(page, "e4-zhinu-tree-narrow", side);
  await side.evaluate((el) => ((el as HTMLElement).style.width = ""));
  await page.waitForTimeout(200);
  await shot(page, "e4-zhinu-tree-default", side);
});

test("e24: a KiCad demo shows its name in the search list, its title on hover", async ({ page }) => {
  test.skip(!existsSync(DEMO), "KiCad demos not installed");
  await open(page, "fixture/rc_filter");
  await page.locator('[data-files-tab="workspace"]').click();
  const find = page.getByRole("combobox", { name: "Find a cell" });
  await find.click();
  await find.pressSequentially("vme");
  const row = page.locator('[role="listbox"][aria-label="Find a cell: matches"] :is([data-value="demo/vme-wren"], [data-value="vme-wren"])');
  await expect(row.locator(".bar-drop-label")).toHaveText("vme-wren");
  await expect(row).toHaveAttribute("title", /^KiCad demo: vme-wren/);
  // The title still finds it.
  await find.fill("kicad demo vme");
  await expect(row).toBeVisible();
  await shot(page, "e24-demo-name-in-list");
  await row.click();
  // The pick joins the Workspace (batch 30 e6, D0500); its row there opens it.
  await page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: /^vme-wren/ }).first().click();
  const pill = page.locator('.win-row[data-kind="schematic"]:is([data-cell="demo/vme-wren"], [data-cell="vme-wren"]) .win-cell');
  await expect(pill.locator(".win-cell-name")).toHaveText("vme-wren", { timeout: 60_000 });
  await expect(pill).toHaveAttribute("title", /^KiCad demo: vme-wren/);
});

test("e21: viewing a layout (2D, from KiCad), F fits", async ({ page }) => {
  test.skip(!addonsOn("layout"), "layout add-on off");
  test.skip(!existsSync("/usr/share/kicad/demos/ecc83"), "KiCad demos not installed");
  await open(page, "demo/ecc83");
  await openBoardViewer(page);
  const panel = page.locator(".board-panel").first();
  const canvas = panel.locator("canvas[data-view]").first();
  await expect(panel.locator(".key-strip").getByRole("button", { name: /^Fit/ })).toBeVisible({ timeout: 30_000 });
  await expect(panel.locator(".key-strip").getByRole("button", { name: /^Fit/ })).toHaveAttribute("title", /F or Home/);
  await canvas.click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("f");
  let fitted = "";
  await expect.poll(async () => {
    const v = (await canvas.getAttribute("data-view")) ?? "";
    const same = v === fitted;
    fitted = v;
    return same;
  }).toBe(true);
  const b = (await canvas.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.wheel(0, -400);
  await expect(canvas).not.toHaveAttribute("data-view", fitted);
  await page.keyboard.press("f");
  await expect(canvas).toHaveAttribute("data-view", fitted);
});
