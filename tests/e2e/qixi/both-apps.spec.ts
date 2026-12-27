/**
 * Zhinü and Niulang on one Qixi server (Zhinü D0251, D0254): both pages from one process, one session; each
 * app's session map drawn for it (Niulang's without Schematic / Board / KiCad export); a Niulang item list
 * from the shared workspace.
 */
import { type Actor, connectSession } from "@zhinu/core";
import { expect, test, type Page } from "@playwright/test";
import { openPicker } from "../design-picker.ts";
import { HAS_ECC83_BOARD, NO_ECC83_BOARD } from "../standalone.ts";

const PORT = process.env.QIXI_E2E_PORT ?? "5208";
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

async function openMap(page: Page) {
  await page.getByRole("button", { name: "What leaves this computer: open the session map in Settings" }).click();
  await expect(page.locator(".session-map")).toBeVisible();
}

test("Zhinü at / and Niulang at /niulang/ share one session", async ({ page, context }) => {
  test.skip(!HAS_ECC83_BOARD, NO_ECC83_BOARD);
  // Zhinü: live, its map calls the server the Qixi server and has the Schematic box.
  await page.goto("/");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await openMap(page);
  const zmap = page.locator(".session-map");
  await expect(zmap.locator('[data-node="server"]')).toContainText("Qixi server");
  await expect(zmap.locator('[data-node="out:schematic"]')).toHaveCount(1);

  // Niulang in a second tab of the same server: its items, from the same workspace. They are in the top bar's
  // Item dropdown (Niulang D0078; the Items panel shows only the open item, D0077), and the board opens from it.
  const n = await context.newPage();
  await n.goto("/niulang/");
  await expect(n).toHaveTitle("Qixi");
  await expect(n.locator("html")).toHaveAttribute("data-palette", "niulang");
  await expect(n.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  const cells = await openPicker(n, "Cell");
  // Found by its name: with nothing typed the list shows eight of a group ("N more, keep typing"), and specs before this one leave cells.
  await n.getByRole("combobox", { name: "Open a cell in this window" }).fill("ECC83 push-pull preamp board");
  const board = cells.filter({ hasText: "ECC83 push-pull preamp board" });
  await expect(board.first()).toBeVisible({ timeout: 30_000 });
  await board.first().click();
  await expect(n).toHaveURL(/item=ecc83-pp/);
  await openMap(n);
  const nmap = n.locator(".session-map");
  await expect(nmap.locator('[data-node="server"]')).toContainText("Qixi server");
  for (const id of ["out:schematic", "out:board", "out:kicad"]) await expect(nmap.locator(`[data-node="${id}"]`)).toHaveCount(0);
  await expect(nmap.locator('[data-node="out:mechanical"]')).toHaveCount(1);

  // One session: a script connection sees both pages' connections, one marked as Niulang's.
  const c = await connectSession(RPC, ben, WebSocket as never);
  const m = await c.call("session.map", {});
  expect(m.nodes.some((x) => x.kind === "client" && / · niulang$/.test(x.subtitle ?? ""))).toBe(true);
  expect(m.nodes.some((x) => x.kind === "client" && /browser tab$/.test(x.subtitle ?? ""))).toBe(true);
  c.close();
});
