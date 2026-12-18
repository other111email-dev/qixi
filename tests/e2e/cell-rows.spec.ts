/**
 * A configurable cell's rows in the page (Qixi Q0007, batch 27 e10): the cell pill names the row shown
 * ("workstation · WS-A"), its list offers the table's rows, and picking one shows it. The cards / workstation
 * knowledge base is made through the command API (packages/server/src/cards-fixture.ts).
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { buildCardsKb } from "../../packages/server/src/cards-fixture.ts";
import { addonsOn, offReason } from "./features.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

// The workstation is a system: its fixture places blocks (system.placeBlock), the System add-on's (D0127).
test.skip(!addonsOn("system"), offReason("system"));

test("the cell pill names the row and switches rows", async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  const cells = await c.call("cells.list", {}).catch(() => [] as { id: string }[]);
  if (!(cells as { id: string }[]).some((d) => d.id === "my/workstation")) await buildCardsKb(<M extends keyof Methods>(m: M, p: Methods[M]["params"]) => c.call(m, p));
  c.close();
  await page.goto(`/?design=${encodeURIComponent("my/workstation")}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  const pill = page.locator("button.win-cell").first();
  await expect(pill.locator(".win-cell-name")).toHaveText("workstation");
  await expect(pill.locator(".win-cell-row")).toHaveText(" · WS-A");
  await pill.click();
  const wsB = page.getByRole("option", { name: /^Config WS-B/ });
  await expect(wsB).toBeVisible();
  await expect(page.getByRole("option", { name: /^Config WS-A .*\(shown\)$/ })).toBeVisible();
  await wsB.click();
  await expect(pill.locator(".win-cell-row")).toHaveText(" · WS-B");
  await expect(pill).toHaveAttribute("title", /workstation · WS-B/);
});
