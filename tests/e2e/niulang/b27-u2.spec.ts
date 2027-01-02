/**
 * Batch 27 group U2 (Q0003): Niulang's Find a cell… lists the Workspace on a click (e3) and a Workspace row's name wins
 * over its badge (e4). Screenshots go to $U2_SHOTS when set.
 * Run: cd tests/e2e && npx playwright test -c niulang/playwright.config.ts --workers=1 b27-u2.spec.ts
 */
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { showWorkspace } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const SHOTS = process.env["U2_SHOTS"];
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<{ call(m: string, p: unknown): Promise<unknown>; close(): void }>;
const block = { title: "Rectangle", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [0, 0], to: [20, 0] }, { id: "right", type: "line", from: [20, 0], to: [20, 10] },
  { id: "top", type: "line", from: [20, 10], to: [0, 10] }, { id: "left", type: "line", from: [0, 10], to: [0, 0] },
] };

test.beforeAll(async () => {
  const ben = await session({ kind: "human", id: "Ben" });
  const have = (await ben.call("niulang.items.list", {})) as { id: string }[];
  if (!have.some((i) => i.id === "e2e-u2-block")) await ben.call("niulang.feature.add", { item: "e2e-u2-block", itemTitle: "U2 block", feature: { feature: "pad", title: "Body", sketch: block, length: 5 } });
  ben.close();
});

test("e3: a click into Find a cell… lists the Workspace and Add a cell…; Esc closes", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=e2e-u2-block");
  await expect(page).toHaveURL(/item=e2e-u2-block/, { timeout: 30_000 });
  await showWorkspace(page);
  const find = page.getByRole("combobox", { name: "Find a cell" });
  await find.click();
  const list = page.locator('[role="listbox"][aria-label="Find a cell: matches"]');
  await expect(list.locator('[role="option"][data-value="e2e-u2-block"]')).toBeVisible();
  await expect(list.locator('[data-section="actions"]')).toHaveText(["Add a cell…", "Blink", "Knob dimmer", "Knob servo", "Knob arm", "Knob motor", "Thermometer", "Distance meter", "Room climate", "Display", "OLED", "Pico button", "Toy car in a yard", "Pendulum", "Arm on a motor", "Box with two pins"]); // the examples that come with Qixi (Q0062, Niulang 0258)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/e3-niulang-find-a-cell-on-click.png` });
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
});

test("e4: a Workspace row's name shows whole at the default width and when narrowed; the tooltip holds the badge", async ({ page }) => {
  await page.goto("/?item=e2e-u2-block");
  const tree = await showWorkspace(page);
  const rows = tree.locator(".items-row:has(.items-badge)");
  const check = async () => {
    for (const r of await rows.all()) {
      const [sw, cw] = await r.locator(".items-name").evaluate((el) => [el.scrollWidth, el.clientWidth]);
      const rowW = await r.evaluate((el) => el.clientWidth);
      if (sw > cw + 1) expect(sw).toBeGreaterThan(rowW - 60);
      expect(await r.getAttribute("title")).toContain((await r.locator(".items-badge").textContent()) ?? "");
    }
  };
  await check();
  await tree.evaluate((el) => ((el as HTMLElement).style.width = "170px"));
  await page.waitForTimeout(200);
  await check();
  if (SHOTS) await tree.screenshot({ path: `${SHOTS}/e4-niulang-tree-narrow.png` });
});

test("e7: a sheet-metal part's flange and bend rows show M4's flange and bend icons (Ben's picks)", async ({ page }) => {
  test.setTimeout(180_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-u2-tray";
  const have = (await ben.call("niulang.items.list", {})) as { id: string }[];
  if (!have.some((i) => i.id === item)) {
    const xy = { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] };
    const rect = { title: "Floor", plane: xy, elements: [
      { id: "a", type: "line", from: [0, 0], to: [50, 0] }, { id: "b", type: "line", from: [50, 0], to: [50, 30] },
      { id: "c", type: "line", from: [50, 30], to: [0, 30] }, { id: "d", type: "line", from: [0, 30], to: [0, 0] },
    ] };
    await ben.call("niulang.feature.add", { item, itemTitle: "U2 tray", feature: { feature: "base-flange", title: "Floor", sketch: rect, thickness: 2, radius: 2, kFactor: 0.4 } });
    await ben.call("niulang.feature.add", { item, feature: { feature: "edge-flange", title: "Side", edge: "Floor side b", length: 20 } });
    await ben.call("niulang.feature.add", { item, feature: { feature: "hem", title: "Hem", edge: `ref-${item}-edge-flange-1-side-tip`, hemType: "open", width: 6 } });
  }
  ben.close();
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await expect(page).toHaveURL(new RegExp(`item=${item}`), { timeout: 30_000 });
  const rows = page.locator(".nl-feat");
  await expect(rows.first()).toBeVisible({ timeout: 60_000 });
  // Base and edge flange: the drawn flange; the hem: the drawn bend.
  await expect(page.locator('.nl-feat:has-text("Floor") svg.nl-drawn-ic[aria-label="flange"]')).toHaveCount(1);
  await expect(page.locator('.nl-feat:has-text("Side") svg.nl-drawn-ic[aria-label="flange"]')).toHaveCount(1);
  await expect(page.locator('.nl-feat:has-text("Hem") svg.nl-drawn-ic[aria-label="bend"]')).toHaveCount(1);
  if (SHOTS) await page.getByTestId("feature-pane").first().screenshot({ path: `${SHOTS}/e7-niulang-flange-bend-icons.png` }).catch(() => undefined);
});
