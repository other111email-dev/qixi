/**
 * Zhinü's Find a cell and the examples (batch 47 item 10): "Loading…" while the server hasn't said which there are; then
 * those only Niulang opens too, marked, and one of them opens in Niulang and joins its Workspace there.
 * Pictures with M47_SHOTS=<folder>.
 */
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { expect, test } from "@playwright/test";

const PORT = process.env.QIXI_E2E_PORT ?? "5208", SHOTS = process.env.M47_SHOTS;
const ben: Actor = { kind: "human", id: "Ben" };

test("examples still being read say Loading…; Pendulum is marked and opens in Niulang", async ({ page, context }) => {
  test.setTimeout(120_000);
  // The answer to examples.list is held back until `go`.
  let go!: () => void;
  const held = new Promise<void>((ok) => (go = ok)), ids = new Set<unknown>();
  await page.routeWebSocket(/\/rpc/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      try { const x = JSON.parse(String(m)); for (const y of Array.isArray(x) ? x : [x]) if (y.method === "examples.list") ids.add(y.id); } catch { /* not JSON */ }
      server.send(m);
    });
    server.onMessage((m) => {
      let mine = false;
      try { const x = JSON.parse(String(m)); mine = ids.has(x.id) && "result" in x; } catch { /* not JSON */ }
      if (mine) void held.then(() => ws.send(m)); else ws.send(m);
    });
  });
  await page.goto("/");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-files-tab="workspace"]').click(); // the search is on this tab
  const find = page.getByRole("combobox", { name: "Find a cell" });
  await find.click();
  const list = page.locator('[role="listbox"]').filter({ has: page.locator(".bar-drop-group", { hasText: "Examples" }) });
  await expect(list).toContainText("Loading…");
  await find.pressSequentially("pendulum");
  await expect(page.getByText(/No cell or page matches/)).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "examples-loading.png") });
  go();
  const row = list.locator('[data-value="__example__pendulum"]');
  await expect(row).toContainText("opens in Niulang");
  await expect(list).not.toContainText("Loading…");
  await expect(list.locator('[data-value="__example__knob-dimmer"]')).not.toContainText("Niulang");
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "examples-in-zhinu.png") });

  const opened = context.waitForEvent("page");
  await row.click();
  const n = await opened;
  await expect(n).toHaveURL(/\/niulang\/.*item=pendulum/, { timeout: 30_000 });
  await expect(n.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  const c = await connectSession(`ws://localhost:${PORT}/rpc`, ben, WebSocket as never);
  // Kept by Zhinü, or by Niulang as its first list when it opened the cell.
  await expect.poll(async () => (await c.call("prefs.get", {})).workspace?.niulang ?? [], { timeout: 15_000 }).toContain("pendulum");
  const { workspace } = await c.call("prefs.get", {});
  expect(workspace?.zhinu ?? []).not.toContain("pendulum");
  c.close();
});
