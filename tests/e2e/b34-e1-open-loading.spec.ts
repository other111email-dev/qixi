/**
 * Batch 34 e1 (t4): Open… › This computer says "Loading…" while a folder is asked for, never "Empty folder." for the
 * place it left; says so after about 10 s; shows the folder when it comes; says what failed; lists a big folder.
 * Ben, 2026-12-12: "bug in plot window open form" … "slow is still issue".
 * The server's answers to `files.browse` are held back here (Playwright's WebSocket route), as a busy server would.
 * Everything it writes is in its own folder of the throwaway knowledge base, removed in afterEach.
 * Screenshots go to $E1_SHOTS when set.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5860 npx playwright test b34-e1-open-loading.spec.ts --workers=1
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["E1_SHOTS"];
const MINE = "projects/b34e1-big";

let kb = "";
test.beforeAll(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const l = await c.call("files.list", {});
  kb = l.kb?.dir ?? l.workspace ?? "";
  c.close();
  expect(kb).not.toBe("");
});
test.afterEach(() => rmSync(join(kb, MINE), { recursive: true, force: true }));

/** Hold the server's answers to files.browse while `held.on`; `release()` sends them. */
async function holdBrowse(page: Page) {
  const held = { on: false, queue: [] as (() => void)[], release() {
    this.on = false;
    for (const send of this.queue.splice(0)) send();
  } };
  const browseIds = new Set<number>();
  await page.routeWebSocket(/\/rpc$/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      try {
        const r = JSON.parse(String(m)) as { id?: number; method?: string };
        if (r.method === "files.browse" && typeof r.id === "number") browseIds.add(r.id);
      } catch { /* not JSON: pass it on */ }
      server.send(m);
    });
    server.onMessage((m) => {
      let id: number | undefined;
      try {
        id = (JSON.parse(String(m)) as { id?: number }).id;
      } catch { /* pass it on */ }
      if (held.on && id !== undefined && browseIds.has(id)) held.queue.push(() => ws.send(m));
      else ws.send(m);
    });
  });
  return held;
}

async function openDialog(page: Page) {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  if (!(await page.locator('[data-files-tab="files"]').isVisible())) await page.getByRole("button", { name: "Show files" }).click();
  await page.locator('[data-files-tab="files"]').click();
  await page.locator(".explorer .explorer-blank").click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Open a run or file…/ }).click();
  const dlg = page.getByRole("dialog", { name: "Open a run or file" });
  await expect(dlg.getByRole("tab", { name: "Recent runs" })).toHaveAttribute("aria-selected", "true");
  return dlg;
}

test("e1: This computer says Loading… while the folder is on its way, says so after 10 s, then shows it", async ({ page }) => {
  test.setTimeout(90_000);
  const held = await holdBrowse(page);
  const dlg = await openDialog(page);
  held.on = true;
  await dlg.getByRole("tab", { name: "This computer" }).click();
  const loading = dlg.getByTestId("open-loading");
  await expect(loading).toHaveText("Loading This computer…");
  await expect(dlg).not.toContainText("Empty folder.");
  if (SHOTS) await dlg.screenshot({ path: join(SHOTS, "loading.png") });
  // Over about 10 s: it says it's still waiting, in the error colour.
  await expect(loading).toContainText("Still waiting for This computer after 10 s", { timeout: 15_000 });
  await expect(loading).toHaveClass(/\berror\b/);
  await expect(dlg).not.toContainText("Empty folder.");
  if (SHOTS) await dlg.screenshot({ path: join(SHOTS, "still-waiting.png") });
  // The answer comes: the folder shows, the waiting line goes.
  held.release();
  await expect(loading).toHaveCount(0);
  await expect(dlg.locator(".open-where .open-path")).toHaveText(/^\//);
  await expect(dlg.locator(".open-row").first()).toBeVisible();
});

test("e1: a folder that's late doesn't pull the dialog back from Recent runs", async ({ page }) => {
  const held = await holdBrowse(page);
  const dlg = await openDialog(page);
  held.on = true;
  await dlg.getByRole("tab", { name: "This computer" }).click();
  await expect(dlg.getByTestId("open-loading")).toBeVisible();
  await dlg.getByRole("tab", { name: "Recent runs" }).click();
  await expect(dlg.getByTestId("open-loading")).toHaveCount(0);
  held.release();
  await page.waitForTimeout(500);
  await expect(dlg.getByRole("tab", { name: "Recent runs" })).toHaveAttribute("aria-selected", "true");
});

test("e1: a folder that can't be listed says why; a big folder lists its first 2000 quickly", async ({ page }) => {
  // 2500 files in one folder of the throwaway knowledge base.
  const big = join(kb, MINE);
  mkdirSync(big, { recursive: true });
  for (let i = 0; i < 2500; i++) writeFileSync(join(big, `run-${String(i).padStart(4, "0")}.csv`), "t,v\n");
  const dlg = await openDialog(page);
  await dlg.getByRole("tab", { name: "This computer" }).click();
  await expect(dlg.locator(".open-where .open-path")).toHaveText(/^\//);
  const filter = dlg.getByRole("textbox", { name: "Filter" });
  // A folder that isn't there: the reason, not "Empty folder.".
  await filter.fill(join(kb, "projects/b34e1-not-here"));
  await page.keyboard.press("Enter");
  await expect(dlg.locator("p.error")).toContainText(`Couldn't list ${join(kb, "projects/b34e1-not-here")}: No folder`);
  await expect(dlg).not.toContainText("Empty folder.");
  // The big one.
  await filter.fill(big);
  const t0 = Date.now();
  await page.keyboard.press("Enter");
  await expect(dlg.locator(".open-where .open-path")).toHaveText(big);
  await expect(dlg).toContainText("More files than are listed: type to filter.");
  const ms = Date.now() - t0;
  console.log(`e1: ${big} (2500 files) listed in ${ms} ms`);
  expect(ms).toBeLessThan(10_000);
  await expect(dlg.locator("p.error")).toHaveCount(0);
  await filter.fill("run-0007");
  await expect(dlg.locator(".open-row", { hasText: "run-0007.csv" })).toBeVisible();
  if (SHOTS) await dlg.screenshot({ path: join(SHOTS, "big-folder.png") });
});
