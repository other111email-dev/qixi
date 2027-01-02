/**
 * A Niulang part's library cell in Zhinü's Library view (batch 24 item 7, Niulang D0216, Zhinü D0450): a bracket
 * saved as a cell (niulang.library.add) is listed under its workspace library; its View column has 3D and
 * no Symbol; the output draws its preview STEP; Place is off (no schematic symbol). The server's workspace is a throwaway copy (server.ts).
 * Run: cd tests/e2e && QIXI_E2E_PORT=5232 npx playwright test -c qixi/playwright.config.ts --workers=1 library-cell.spec.ts
 */
import { type Actor, connectSession } from "@zhinu/core";
import { expect, test } from "@playwright/test";

const PORT = process.env.QIXI_E2E_PORT ?? "5208";
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const sq = { title: "s", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "b", type: "line", from: [0, 0], to: [30, 0] }, { id: "r", type: "line", from: [30, 0], to: [30, 10] },
  { id: "t", type: "line", from: [30, 10], to: [0, 10] }, { id: "l", type: "line", from: [0, 10], to: [0, 0] },
] };

test("Zhinü's Library view shows a Niulang part's cell with a 3D view and no symbol", async ({ page }) => {
  test.setTimeout(240_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  let design = "";
  try {
    await c.call("niulang.feature.add" as never, { item: "e2e-zcell", itemTitle: "Z cell bar", feature: { feature: "pad", title: "Bar", sketch: sq, length: 4 } } as never);
    await c.call("niulang.params.set" as never, { item: "e2e-zcell", set: { t: "4 mm" } } as never);
    await c.call("niulang.feature.edit" as never, { feature: "e2e-zcell-pad-1", set: { length: "t" } } as never);
    const a = (await c.call("niulang.library.add" as never, { item: "e2e-zcell", library: "e2e-zhinu-cells", cell: "Z bar", inputs: [{ name: "t", choices: ["4", "6"] }] } as never)) as { text: string };
    expect(a.text).toContain("Saved Z cell bar as Z bar r1");
    design = (await c.call("cell.create", { name: "zcell-e2e" })).designId;
  } finally {
    c.close();
  }
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Library", exact: true }).click();
  const lib = page.getByLabel("Library view");
  const col = (name: string) => lib.getByLabel(name, { exact: true });
  await col("Library").locator('[data-library="e2e-zhinu-cells"]').click();
  await col("Cell").locator('[data-cell="Z bar"]').click();
  // Datasheet: the choices of its input t are kept in views/datasheet/, as every library cell's inputs are (Q0598).
  await expect(col("View").getByRole("button")).toHaveText(["Datasheet", "3D", "Knowledge"]);
  await expect(lib.locator('[data-step^="libraries/e2e-zhinu-cells/models/Z_bar-"][data-step$="-r1.step"]')).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
  await expect(lib.getByRole("button", { name: "Place with these inputs" })).toBeDisabled();
});
