/**
 * Two browser windows on two designs (D0189): each keeps its own design, explorer, selection and chat.
 * Before, the server had one open design for every window, so opening a design in one switched the
 * other. An agent working with one window (it follows it) moves only that window.
 */
import { byCell, cellIdRe } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { expectDesign, pickDesign } from "./design-picker.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const agent: Actor = { kind: "agent", id: "e2e-two-windows", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const A = "fixture/rc_filter", B = "fixture/reused_sheet";

async function load(page: Page, id: string) {
  await page.goto(`/?design=${id}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", id)}`)).toBeVisible({ timeout: 15_000 });
}
const productRoot = (page: Page) => page.locator('.tree-group[data-root="product"] .tree-root');

test("two windows on two designs keep their own design, explorer, selection and chat (D0189)", async ({ browser }) => {
  // The open project as a root (D0156), which isn't in the default any more (D0448): each explorer shows its own design.
  const ben = await connectSession(RPC, { kind: "human", id: "Ben" }, WebSocket as never);
  await ben.call("explorer.roots.set", { roots: { schemaVersion: 4, roots: [{ kind: "product" }, { kind: "kb" }] } });
  const ctx = await browser.newContext();
  // Which cell a window says it shows, and what it had asked the session for by then (messages sent, as "open <id>").
  await ctx.addInitScript(() => {
    const said: string[] = ((window as unknown as { __order: string[] }).__order = []), send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (m) {
      const x = typeof m === "string" && m.includes('"cell.open"') ? (JSON.parse(m) as { params?: { id?: string } }) : undefined;
      if (x) said.push(`open ${x.params?.id}`);
      return send.call(this, m);
    };
    let was = "";
    new MutationObserver(() => {
      const now = document.querySelector(".app")?.getAttribute("data-design") ?? "";
      if (now !== was) said.push(`shows ${(was = now)}`);
    }).observe(document, { subtree: true, childList: true, attributeFilter: ["data-design"] });
  });
  const one = await ctx.newPage(), two = await ctx.newPage();
  await load(one, A);
  await load(two, B);
  // The second window opening its design didn't switch the first.
  await one.waitForTimeout(500);
  await expect(one.locator(`.app${byCell("data-design", A)}`)).toBeVisible();
  await expectDesign(one, A);
  await expectDesign(two, B);

  // Switching the first window to another design and back leaves the second where it is.
  await pickDesign(one, "fixture/buses");
  await expect(one.locator('.app:is([data-design="fixture/buses"], [data-design="buses"])')).toBeVisible({ timeout: 15_000 });
  await pickDesign(one, A);
  await expect(one.locator(`.app${byCell("data-design", A)}`)).toBeVisible({ timeout: 15_000 });
  await expect(two.locator(`.app${byCell("data-design", B)}`)).toBeVisible();

  // The session was asked before the window said so: an agent asked right then is in the cell its person sees.
  const order = await one.evaluate(() => (window as unknown as { __order: string[] }).__order), last = order.findLastIndex((x) => x.startsWith("shows "));
  expect(order.slice(order.findLastIndex((x) => /^shows .*buses$/.test(x)), last).some((x) => x.startsWith("open ")), order.join(", ")).toBe(true);

  // Each explorer shows its own design (the product root when the workspace is a knowledge base).
  const hasProduct = (await productRoot(one).count()) > 0;
  if (hasProduct) {
    await expect(productRoot(one)).toHaveText(/rc_filter$/);
    await expect(productRoot(two)).toHaveText(/reused_sheet$/);
  }

  // An agent with no window named works with Ben's window used last (the first: it switched design last).
  const bot = await connectSession(RPC, agent, WebSocket as never);
  expect((await bot.call("state.get", {}))?.designId).toMatch(cellIdRe(A));
  // What it selects is selected on the first window's design, not the second's.
  const { anchors } = await bot.call("query.resolve", { target: "R1" });
  await bot.call("selection.set", { origin: "schematic", anchors: anchors.slice(0, 1), board: [] });
  const probe = await connectSession(RPC, { kind: "human", id: "e2e-probe" }, WebSocket as never);
  await probe.call("cell.open", { id: B });
  expect(await probe.call("selection.get", {})).toBeNull();
  probe.close();

  // Its open_cell switches the first window only.
  await bot.call("cell.open", { id: "fixture/buses" });
  await expect(one.locator('.app:is([data-design="fixture/buses"], [data-design="buses"])')).toBeVisible({ timeout: 15_000 });
  await two.waitForTimeout(500);
  await expect(two.locator(`.app${byCell("data-design", B)}`)).toBeVisible();
  bot.close();

  // Chat history is the design's: a /command answered with no model shows in its own window only.
  const box = two.locator(".chat").getByLabel("Message");
  if (await box.count()) {
    await box.fill("/help");
    await box.press("Enter");
    // (The welcome text mentions /help in both: what was asked shows as a message of the person's own.)
    await expect(two.locator(".chat .msg-user", { hasText: "/help" })).toBeVisible({ timeout: 10_000 });
    await expect(one.locator(".chat .msg-user")).toHaveCount(0);
  }
  await ctx.close();
  await ben.call("explorer.roots.set", { roots: null });
  ben.close();
});
