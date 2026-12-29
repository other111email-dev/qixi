/**
 * The explorer's roots in e2e specs since batch 24 item 4 (Zhinü D0448): by default the only root is the
 * knowledge base. A spec that opens a design's KiCad sheets from Files adds the KiCad original the way a
 * person does (right-click empty space), and resets Ben's own list afterwards so it never leaks into the
 * next spec.
 */
import { expect, type Page } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

/** Files → right-click empty space → Add the KiCad original. */
export async function addKicadOriginal(page: Page) {
  await page.locator('[data-files-tab="files"]').click();
  await page.locator(".explorer-blank").click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Add the KiCad original/ }).click();
  await expect(page.locator('.explorer .tree-group[data-root="source"]')).toBeVisible();
}

/** Ben's own explorer list back to the default (for `test.afterEach`). */
export async function resetExplorerRoots() {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("explorer.roots.set", { roots: null });
  c.close();
}
