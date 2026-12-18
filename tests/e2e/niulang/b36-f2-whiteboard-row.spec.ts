/**
 * f2 (batch 36; batch 35's trial): Niulang's Whiteboard row never shows "Open a cell…" (nor "no whiteboard yet") while
 * the cell and its board load: the window says it is opening the whiteboard, then shows the board. Watched with a
 * MutationObserver from before the click, so a flash of one frame counts. The board made here goes again (afterEach).
 * Screenshots go to $F2_SHOTS when set.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5820 npx playwright test -c niulang/playwright.config.ts --workers=1 b36-f2-whiteboard-row
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { showWorkspace } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["F2_SHOTS"];
const ITEM = "ecc83-enclosure-bad", OTHER = "ecc83-in-bad-enclosure";
const loaded = async (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

async function clean() {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    for (const w of (await c.call("kb.whiteboard.list", { item: ITEM })).whiteboards) await c.call("kb.whiteboard.remove", { id: w.id, item: ITEM });
  } finally {
    c.close();
  }
}
test.afterEach(clean);

/** Every text the whiteboard window shows from now on, as it changes (a one-frame flash included). */
const watch = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { f2Seen: string[] };
    w.f2Seen = [];
    const look = () => {
      for (const el of document.querySelectorAll(".nl-whiteboard")) {
        const t = el.textContent ?? "";
        if (t && w.f2Seen[w.f2Seen.length - 1] !== t) w.f2Seen.push(t);
      }
    };
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
const seen = (page: Page) => page.evaluate(() => (window as unknown as { f2Seen: string[] }).f2Seen);

test("the Whiteboard row opens the board without ever saying \"Open a cell\" or \"no whiteboard yet\"", async ({ page }) => {
  test.setTimeout(180_000);
  await clean();
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    await c.call("kb.whiteboard.put", { whiteboard: { id: "", name: "F2 board", strokes: [], shapes: [] }, item: ITEM });
  } finally {
    c.close();
  }
  // Another cell open first, so the row has to open this cell (its 3D model too) before the board shows.
  await page.goto(`/?item=${OTHER}`);
  await loaded(page);
  const tree = await showWorkspace(page);
  const cell = tree.locator('[role="none"]:has(> [role="treeitem"][aria-level="1"][aria-label^="ECC83 enclosure (bad)"])').first();
  const row = cell.getByRole("treeitem", { name: /^Whiteboard(,|$)/ });
  await expect(row).toHaveCount(1, { timeout: 15_000 });
  await watch(page);
  await row.click();
  const panel = page.locator(".nl-whiteboard");
  await expect(panel.locator("canvas.scratch-canvas")).toBeVisible({ timeout: 20_000 });
  await expect(panel.getByRole("button", { name: "F2 board" })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/niulang-whiteboard-row-opened.png` });
  await page.waitForTimeout(300);
  const first = await seen(page);
  // Back to the other cell (no board there: its own words), then the row again with the window already open.
  await page.goto(`/?item=${OTHER}`);
  await loaded(page);
  const tree2 = await showWorkspace(page);
  const row2 = tree2.locator('[role="none"]:has(> [role="treeitem"][aria-level="1"][aria-label^="ECC83 enclosure (bad)"])').first().getByRole("treeitem", { name: /^Whiteboard(,|$)/ });
  await expect(row2).toHaveCount(1, { timeout: 15_000 });
  await watch(page);
  await row2.click();
  await expect(panel.locator("canvas.scratch-canvas")).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(500);
  const all = [...first, ...(await seen(page))];
  for (const t of all) {
    expect(t, `the whiteboard window said: ${t}`).not.toMatch(/Open a cell/);
    expect(t, `the whiteboard window said: ${t}`).not.toMatch(/no whiteboard yet/);
  }
});
