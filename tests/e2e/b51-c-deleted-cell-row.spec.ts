/**
 * A deleted cell has no row in the Workspace (batch 51 item 4): its row stayed, under its bare id, and a click on it went
 * to "This cell isn't in the knowledge base any more". Its place in the person's list is kept: from the trash it is back.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5416 npx playwright test b51-c-deleted-cell-row.spec.ts
 */
import { type Actor, connectSession } from "@zhinu/core";
import { expect, test } from "@playwright/test";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

test("a deleted cell leaves the Workspace, and is back when it is restored", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const name = `gone ${Date.now().toString(36)}`;
  const { designId } = await c.call("cell.create", { name });
  const dir = (await c.call("kb.cells", {})).cells.find((x) => x.id === designId)!.dir;
  const { workspace: was } = await c.call("prefs.get", {});
  try {
    await c.call("prefs.set", { prefs: { workspace: { ...was, cells: [...(was?.cells ?? []).filter((x) => x !== designId), designId] } } });
    await page.goto(`/?design=${encodeURIComponent("fixture/rc_filter")}`);
    await expect(page.locator(".conn-live")).toBeVisible({ timeout: 15_000 });
    const tree = page.getByRole("tree", { name: "Workspace" });
    const row = tree.getByRole("treeitem").filter({ hasText: new RegExp(`${name}|${designId}`) });
    await expect(row).toHaveCount(1, { timeout: 15_000 });
    const gone = await c.call("files.delete", { paths: [dir], root: "kb", why: "b51-c spec", confirm: true });
    if (gone.status !== "trashed" || !gone.trash) throw new Error(`Not deleted: ${gone.status}`);
    await expect(row).toHaveCount(0, { timeout: 15_000 });
    await expect(tree.getByRole("treeitem").first()).toBeVisible(); // the others stay
    await c.call("files.restore", { id: gone.trash.id });
    await expect(row).toHaveCount(1, { timeout: 15_000 });
  } finally {
    await c.call("files.delete", { paths: [dir.split("/").slice(0, 2).join("/")], root: "kb", why: "b51-c spec cleanup", confirm: true }).catch(() => undefined);
    await c.call("prefs.set", { prefs: { workspace: { ...was, cells: (was?.cells ?? []).filter((x) => x !== designId) } } });
    c.close();
  }
});
