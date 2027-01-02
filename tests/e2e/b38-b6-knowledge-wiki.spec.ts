/**
 * Batch 38 b6 (Qixi Q0043): the Knowledge wiki. Mockup apps/zhinu/docs/mockups/knowledge-wiki-batch-38.html.
 *  - The Workspace shows 📖 Knowledge under a cell, after its views and before Add a view…; it opens the Knowledge window.
 *  - Home reads the cell's overview as prose with an infobox; Parts lists R1 (List and Tiles, remembered).
 *  - R1's page: its role as prose, its probe's reading from its source; a click on R1 marks it on the schematic and the
 *    view stays (Q0044); Show on schematic in the infobox's In Qixi row does the same.
 *  - Talk: a topic posted from the window lands in the cell's talk.jsonl; History lists the role's change.
 * Everything the test makes in the (throwaway) knowledge base is deleted again, and the prefs put back.
 * Screenshots (light and dark) go to $B6_SHOTS when set.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5840 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test b38-b6-knowledge-wiki.spec.ts --workers=1
 */
import { expect, type Page, test } from "@playwright/test";
import { TOOLS, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, type Prefs, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-wiki", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const SHOTS = process.env["B6_SHOTS"];

let c: SessionClient | undefined;
let bot: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
const made: string[] = [];
test.afterEach(async () => {
  if (c && made.length) await c.call("files.delete", { paths: [...made], root: "kb", why: "b38-b6 spec cleanup", confirm: true }).catch((e: unknown) => console.warn(`b38-b6 cleanup: couldn't remove ${made.join(", ")}: ${(e as Error).message}`));
  made.length = 0;
  if (c && prefsBefore) await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] }, wikiIndexes: prefsBefore.wikiIndexes ?? "list" } as Prefs }).catch(() => undefined);
  c?.close();
  bot?.close();
  c = bot = undefined;
});

const run = (name: string, args: unknown, s: SessionClient) => {
  const t = TOOLS.find((x) => x.name === name)!;
  const ctx: ToolContext = { call: (m, p) => s.call(m, p), project: async () => (await s.call("state.get", {}))?.project };
  return t.run(t.input.parse(args) as never, ctx);
};
const viewOf = async (page: Page) => JSON.parse((await page.locator(".schematic canvas.viewer").first().getAttribute("data-view")) ?? "null") as { scale: number; ox: number; oy: number } | null;

test("📖 Knowledge in the Workspace opens the wiki: home, parts, R1's page marks it on the schematic without moving the view, its probe's reading, Talk, History", async ({ page }) => {
  c = await connectSession(RPC, ben, WebSocket as never);
  bot = await connectSession(RPC, agent, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  const name = `b6-wiki-${Date.now().toString(36)}`;
  const { designId } = await c.call("cell.create", { name });
  await c.call("cell.open", { id: designId });
  await bot.call("cell.open", { id: designId });
  const placed = await run("place_part", { part: "Device:R", value: "10k", at: { x: 50.8, y: 50.8 } }, bot);
  test.skip(/Error|not found|isn't/.test(String(placed)) && !/Placed R1/.test(String(placed)), `KiCad's Device:R isn't here: ${String(placed).slice(0, 120)}`);
  const r1 = Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]?.reference === "R1")!;
  await bot.call("dispatch", { commands: [{ type: "knowledge.add", args: { target: { type: "symbol", id: r1.uuid }, kind: "role", text: "Test resistor: TEST DATA for the wiki spec." } }] as never, why: "b6 spec" });
  await bot.call("dispatch", { commands: [{ type: "knowledge.add", args: { target: { type: "symbol", id: r1.uuid }, kind: "equation", text: "Corner with a test capacitor.", equation: { latex: "f_1=\\frac{1}{2\\pi R_1 C_1}" } } }] as never, why: "b6 spec" });
  // A person's figure is a probe's source (Q0042); the wiki reads the reading from it.
  await c.call("dispatch", { commands: [{ type: "knowledge.add", args: { target: { type: "symbol", id: r1.uuid }, kind: "expected", text: "R1 measured with power off (TEST DATA).", expected: { quantity: "resistance", unit: "Ω", nominal: 10000, method: "measured" } } }] as never, why: "b6 spec" });
  await run("record_overview", { purpose: "A one-resistor test cell for the Knowledge wiki spec (TEST DATA).", how: "R1 is the only part." }, bot);
  const folder = (await c.call("knowledge.wiki", {})).dir;
  made.push(folder.split("/").slice(0, 2).join("/"));
  await c.call("prefs.set", { prefs: { workspace: { cells: [designId] }, wikiIndexes: "list" } as Prefs });

  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app[data-design="${designId}"]`)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".schematic canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  await page.locator('[data-files-tab="workspace"]').click();
  const tree = page.getByRole("tree", { name: "Workspace" });
  const rows = tree.locator('[role="treeitem"][aria-level="2"]');
  await expect(rows.first()).toBeVisible({ timeout: 20_000 });
  // After the views, before Add a view…; nothing else in the tree changed.
  const labels = await rows.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.textContent ?? ""));
  const k = labels.findIndex((l) => /^Knowledge/.test(l) || l.includes("📖"));
  expect(k, labels.join(" | ")).toBeGreaterThan(0);
  expect(labels[0]).toMatch(/^Schematic/);
  if (SHOTS) await page.locator(".items-panel").screenshot({ path: `${SHOTS}/zhinu-tree-light.png` });
  await rows.nth(k).click();

  const wiki = page.locator(".wiki");
  await expect(wiki).toBeVisible({ timeout: 15_000 });
  await expect(wiki.locator(".wiki-art h2")).toHaveText(name);
  await expect(wiki.locator(".wiki-art")).toContainText("A one-resistor test cell for the Knowledge wiki spec");
  await expect(wiki.locator(".wiki-infobox")).toContainText("Parts");
  if (SHOTS) await wiki.screenshot({ path: `${SHOTS}/home-light.png` });

  // Parts as a List, then Tiles: remembered as the person's preference.
  await wiki.getByRole("button", { name: /^Parts/ }).click();
  await expect(wiki.locator(".wiki-list .wiki-item")).toContainText("R1 · 10k");
  await wiki.getByRole("button", { name: "Tiles" }).click();
  await expect(wiki.locator(".wiki-tiles .wiki-item")).toHaveCount(1);
  await expect.poll(async () => (await c!.call("prefs.get", {})).wikiIndexes).toBe("tiles");
  if (SHOTS) await wiki.screenshot({ path: `${SHOTS}/parts-tiles-light.png` });
  // An equation is drawn in the index too, as a tile and as a row (it stood there as TeX).
  await wiki.getByRole("button", { name: /^Equations/ }).click();
  await expect(wiki.locator(".wiki-tiles .wiki-item .katex")).toBeVisible();
  await wiki.getByRole("button", { name: "List" }).click();
  await expect(wiki.locator(".wiki-list .wiki-item .katex")).toBeVisible();
  if (SHOTS) await wiki.screenshot({ path: `${SHOTS}/equations-light.png` });
  await wiki.getByRole("button", { name: "Tiles" }).click();
  await wiki.getByRole("button", { name: /^Parts/ }).click();

  // R1's page: a click marks R1 on the schematic; the view stays exactly (Q0044).
  const before = await viewOf(page);
  await wiki.locator(".wiki-tiles .wiki-item").first().click();
  await expect(wiki.locator(".wiki-art h2")).toHaveText("R1");
  await expect(wiki.locator(".wiki-art")).toContainText("Test resistor: TEST DATA for the wiki spec.");
  // The probe's reading comes from its source (the person's figure), not a copied number.
  await expect(wiki.locator(".wiki-table")).toContainText("10000 Ω");
  await expect(wiki.locator(".wiki-ib-qixi")).toHaveText("In Qixi");
  await expect(wiki.locator(".wiki-ib-pills")).not.toContainText("Datasheet"); // R1 has no datasheet
  await wiki.locator(".wiki-ib-pills").getByRole("button", { name: "Show on schematic" }).click();
  await page.waitForTimeout(300);
  expect(await viewOf(page)).toEqual(before);
  if (SHOTS) await wiki.screenshot({ path: `${SHOTS}/r1-light.png` });

  // Talk: a topic from the window is a talk record of the cell.
  await wiki.getByRole("tab", { name: "Talk" }).click();
  await wiki.getByLabel("New topic").fill("Is 10k right here? (TEST DATA)");
  await wiki.getByRole("button", { name: "Post" }).click();
  await expect(wiki.locator(".wiki-post")).toContainText("Is 10k right here?");
  const talk = await c.call("files.read", { root: "kb", path: `${folder}/knowledge/talk.jsonl` });
  expect(talk.text).toContain("Is 10k right here?");

  // History: the role's first version, by the agent.
  await wiki.getByRole("tab", { name: "History" }).click();
  await expect(wiki.locator(".wiki-hist-row").first()).toBeVisible();
  await expect(wiki.locator(".wiki-hist")).toContainText("test-model");
  // Page information: the summary.
  await wiki.getByRole("tab", { name: "Page" }).click();
  await wiki.getByRole("link", { name: "Page information" }).click();
  await expect(wiki.locator(".wiki-hist")).toContainText("Summary:");

  if (SHOTS) {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await wiki.getByRole("button", { name: "Home" }).click();
    await wiki.screenshot({ path: `${SHOTS}/home-dark.png` });
    await wiki.getByRole("button", { name: /^Parts/ }).click();
    await wiki.locator(".wiki-item").first().click();
    await wiki.screenshot({ path: `${SHOTS}/r1-dark.png` });
    await page.locator(".items-panel").screenshot({ path: `${SHOTS}/zhinu-tree-dark.png` });
  }
});
