/**
 * Batch 41 fx7: a cold open of a cell in a live page leaves the Workspace's rows and the Files list to the session.
 * z1 asks for them (cell.items, files.list) after the cell's state, so the page had the project first and made both
 * itself (designItems with its netlist and ERC; the project as it would be saved and the plain netlist), only to
 * replace them a moment later: on KiCad's `video` demo that was 2.5 s of the page's work and twice the heap (t1's
 * Found 1). The page counts what it makes itself (cell-loaded.ts countPageMade); here the counts stay 0 while the
 * session's rows and listing show.
 * The window layouts this open saves (prefs dockLayouts) are put back in afterEach.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5994 npx playwright test b41-fx7-open-work.spec.ts --workers=1
 */
import { byCell } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const CELL = "fixture/rc_filter";

let me: SessionClient | undefined;
let saved: Record<string, unknown> = {};
test.beforeEach(async () => {
  me = await connectSession(RPC, ben, WebSocket as never);
  const z = ((await me.call("prefs.get", {})).dockLayouts?.zhinu ?? {}) as Record<string, unknown>;
  saved = { [CELL]: z[CELL] ?? null };
});
test.afterEach(async () => {
  await me?.call("prefs.set", { prefs: { dockLayouts: { zhinu: saved } } as never }).catch(() => undefined);
  me?.close();
});

const made = (page: Page) =>
  page.evaluate(() => {
    const n = (w: string) => ((performance.getEntriesByName(`zhinu:page-made-${w}`, "mark")[0] as PerformanceMark | undefined)?.detail as number | undefined) ?? 0;
    return { items: n("items"), files: n("files") };
  });

test("fx7: a cold open makes neither the Workspace's rows nor the Files list in the page", async ({ page }) => {
  // Each files.list and cell.items the page sends, and whether its answer came.
  const asked = new Map<number, { m: string; answered: boolean }>();
  const parse = (p: string | Buffer) => {
    try {
      return JSON.parse(String(p)) as { id?: number; method?: string };
    } catch {
      return undefined;
    }
  };
  page.on("websocket", (ws) => {
    ws.on("framesent", (f) => {
      const m = parse(f.payload);
      if (m?.id !== undefined && (m.method === "files.list" || m.method === "cell.items")) asked.set(m.id, { m: m.method, answered: false });
    });
    ws.on("framereceived", (f) => {
      const m = parse(f.payload);
      const a = m?.id !== undefined ? asked.get(m.id) : undefined;
      if (a) a.answered = true;
    });
  });
  const answered = (m: string) => [...asked.values()].filter((a) => a.m === m && a.answered).length;

  await page.goto(`/?design=${encodeURIComponent(CELL)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.schematic${byCell("data-cell", CELL)} canvas.viewer`).first()).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
  // The session's listing and rows have come (after the drawing, as z1 orders them) …
  await expect.poll(() => answered("files.list"), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect.poll(() => answered("cell.items"), { timeout: 30_000 }).toBeGreaterThan(0);
  // … and show: the Workspace tree has the open cell's views.
  await page.locator('[data-files-tab="workspace"]').click();
  await expect(page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: /^Schematic(,|$)/ }).first()).toBeVisible({ timeout: 30_000 });
  expect(await made(page)).toEqual({ items: 0, files: 0 });
});
