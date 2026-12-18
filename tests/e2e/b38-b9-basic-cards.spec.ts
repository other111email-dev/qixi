/**
 * Batch 38 b9 (Qixi Q0047): cards show only the basics; knowledge lives in the wiki. Ben, 2026-12-15: "i want keep it
 * simple and display only most basic info. we have wiki for knowledge, so doesn't need be shown in those cards".
 *  - A part with a role and a group: its card has its name and value, Ask about, Fields, Pins and one plain Knowledge link;
 *    no chains, facts, groups, "in the knowledge base" or history. The link opens the part's wiki page.
 *  - A pin's card (show_details on R1.1): number, name, type, net, and the Knowledge link to its part's page.
 *  - An agent's show_details with wiki: true opens the part's wiki page beside the schematic (zhinu/v5).
 * Everything the test makes in the (throwaway) knowledge base is deleted again.
 * Screenshots (light and dark) go to $B9_SHOTS when set.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5840 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test b38-b9-basic-cards.spec.ts --workers=1
 */
import { expect, type Page, test } from "@playwright/test";
import { TOOLS, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, type Prefs, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-cards", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const SHOTS = process.env["B9_SHOTS"];

let c: SessionClient | undefined;
let bot: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
const made: string[] = [];
test.afterEach(async () => {
  if (c && made.length) await c.call("files.delete", { paths: [...made], root: "kb", why: "b38-b9 spec cleanup", confirm: true }).catch((e: unknown) => console.warn(`b38-b9 cleanup: couldn't remove ${made.join(", ")}: ${(e as Error).message}`));
  made.length = 0;
  if (c && prefsBefore) await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { zhinu: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  c?.close();
  bot?.close();
  c = bot = undefined;
});

const run = (name: string, args: unknown, s: SessionClient) => {
  const t = TOOLS.find((x) => x.name === name)!;
  const ctx: ToolContext = { call: (m, p) => s.call(m, p), project: async () => (await s.call("state.get", {}))?.project };
  return t.run(t.input.parse(args) as never, ctx);
};
const shot = async (page: Page, el: ReturnType<Page["locator"]>, name: string) => {
  if (!SHOTS) return;
  await el.screenshot({ path: `${SHOTS}/${name}-light.png` });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await el.screenshot({ path: `${SHOTS}/${name}-dark.png` });
  await page.emulateMedia({ colorScheme: "light" });
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
};

test("a part's and a pin's card show only the basics; the Knowledge link and show_details wiki open the wiki page", async ({ page }) => {
  c = await connectSession(RPC, ben, WebSocket as never);
  bot = await connectSession(RPC, agent, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  const name = `b9-cards-${Date.now().toString(36)}`;
  const { designId } = await c.call("cell.create", { name });
  await c.call("cell.open", { id: designId });
  await bot.call("cell.open", { id: designId });
  const placed = await run("place_part", { part: "Device:R", value: "10k", at: { x: 50.8, y: 50.8 } }, bot);
  test.skip(/Error|not found|isn't/.test(String(placed)) && !/Placed R1/.test(String(placed)), `KiCad's Device:R isn't here: ${String(placed).slice(0, 120)}`);
  const r1 = Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]?.reference === "R1")!;
  // Knowledge that the old card showed (a fact, a group): now only on the wiki page.
  await bot.call("dispatch", { commands: [{ type: "knowledge.add", args: { target: { type: "symbol", id: r1.uuid }, kind: "role", text: "Test resistor: TEST DATA for the cards spec." } }] as never, why: "b9 spec" });
  await bot.call("dispatch", { commands: [{ type: "knowledge.group.create", args: { name: "TEST DATA group", kind: "test", members: [{ type: "symbol", id: r1.uuid }] } }] as never, why: "b9 spec" });
  const folder = (await c.call("knowledge.wiki", {})).dir;
  made.push(folder.split("/").slice(0, 2).join("/"));
  await c.call("prefs.set", { prefs: { workspace: { zhinu: [designId] } } as Prefs });

  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app[data-design="${designId}"]`)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".schematic canvas.viewer").first()).toHaveAttribute("data-view", /scale/);

  // R1's card: the basics only.
  await page.locator(".schematic canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+f");
  await page.locator(".win-find-field input:focus").fill("R1");
  await expect(page.locator('[role="listbox"][aria-label="Matches"]').getByRole("option").first()).toContainText("R1");
  await page.keyboard.press("Enter");
  const card = page.locator(".panel.info", { has: page.locator("h2", { hasText: /^R1$/ }) });
  await expect(card).toBeVisible();
  await expect(card).toContainText("10k");
  await expect(card.getByRole("button", { name: "Ask about R1" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Fields" })).toBeVisible();
  await expect(card.getByRole("button", { name: /^Pins/ })).toBeVisible();
  await expect(card.locator(".chain")).toHaveCount(0);
  await expect(card).not.toContainText("in the knowledge base");
  await expect(card).not.toContainText(/\b\d+ facts?\b/);
  await expect(card).not.toContainText(/\b\d+ groups?\b/);
  await expect(card.getByRole("button", { name: "history" })).toHaveCount(0);
  const link = card.getByTestId("card-knowledge");
  await expect(link).toHaveText("Knowledge"); // a plain word, no count
  await shot(page, card, "part-card");

  // The link: R1's page in the wiki, where the role is.
  await link.click();
  const wiki = page.locator(".wiki");
  await expect(wiki.locator(".wiki-art h2")).toHaveText("R1", { timeout: 30_000 });
  await expect(wiki.locator(".wiki-art")).toContainText("Test resistor: TEST DATA for the cards spec.");

  // A pin's card (an agent's show_details on R1.1): its basics and the Knowledge link to its part's page.
  await wiki.getByRole("button", { name: "Home" }).click();
  await expect(wiki.locator(".wiki-art h2")).not.toHaveText("R1");
  await run("show_details", { target: "R1.1" }, bot);
  const pin = page.locator(".pin-card", { has: page.locator("h2", { hasText: "R1.1" }) });
  await expect(pin).toBeVisible();
  await expect(pin.locator(".pin-type")).toBeVisible();
  await shot(page, pin, "pin-card");
  await pin.getByTestId("card-knowledge").click();
  await expect(wiki.locator(".wiki-art h2")).toHaveText("R1", { timeout: 30_000 });

  // show_details with wiki: true (zhinu/v5): the card and the part's wiki page.
  await wiki.getByRole("button", { name: "Home" }).click();
  await expect(wiki.locator(".wiki-art h2")).not.toHaveText("R1");
  const said = await run("show_details", { target: "R1", wiki: true }, bot);
  expect(String(said)).toContain("Knowledge wiki page");
  await expect(card).toBeVisible();
  await expect(wiki.locator(".wiki-art h2")).toHaveText("R1", { timeout: 30_000 });
});
