/**
 * Zhinü's Find a cell and the examples (batch 47 item 10): "Loading…" while the server hasn't said which there are; then
 * those only Niulang opens too, marked, and one of them opens in the 3D window and joins the Workspace.
 * Pictures with M47_SHOTS=<folder>.
 */
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { expect, test } from "@playwright/test";

const PORT = process.env.QIXI_E2E_PORT ?? "5208", SHOTS = process.env.M47_SHOTS;
const ben: Actor = { kind: "human", id: "Ben" };

test("examples still being read say Loading…; Pendulum is marked and opens in the 3D window", async ({ page, context }) => {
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
  await expect(row).toContainText("opens in 3D");
  await expect(list).not.toContainText("Loading…");
  await expect(list.locator('[data-value="__example__knob-dimmer"]')).not.toContainText("in 3D");
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "examples-in-zhinu.png") });

  // It opens in this page's 3D window (Qixi Q0089), not in a page of Niulang's.
  await row.click();
  const view = page.getByTestId("view-window");
  await expect(view.getByTestId("cell-pill")).toContainText("Pendulum", { timeout: 60_000 });
  await expect(view.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  expect(context.pages()).toHaveLength(1);
  const c = await connectSession(`ws://localhost:${PORT}/rpc`, ben, WebSocket as never);
  // In the one Workspace list, the same in both apps (Qixi Q0084).
  await expect.poll(async () => (await c.call("prefs.get", {})).workspace?.cells ?? [], { timeout: 15_000 }).toContain("pendulum");
  c.close();
});
