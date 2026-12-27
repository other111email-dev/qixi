/**
 * A page goes on showing what others do, or says that it can't (batch 50; an alpha tester had to reload to see a part):
 *  - its line dies without a close, as when a laptop slept or a VPN path was lost: it notices by itself and loads again,
 *    also when the cell was found by typing in the search, which is no unsaved work;
 *  - a change that is lost on the way: the cell is read again at the next one, without a reload.
 *  - a clock that jumps (a computer that slept) is no dead line (batch 51 item 4).
 * The line is the test's (cut-line.ts); no server is stopped. The first test waits out the real times (client.ts).
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5790 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test b50-c-live-line.spec.ts --workers=1
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { lineOf } from "./cut-line.ts";
import { openTitleSearch } from "./design-picker.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const mei: Actor = { kind: "human", id: "Mei" };
let c: SessionClient, cell = "", name = "", folder = "", resistor: unknown;
test.beforeEach(async () => {
  c = await connectSession(RPC, mei, WebSocket as never, 20_000);
  await c.call("cell.open", { id: "fixture/rc_filter" });
  const doc = Object.values((await c.call("state.get", {}))!.project.sheets)[0]!;
  resistor = doc.libSymbols[doc.symbols.find((s) => s.annotations[0]?.reference === "R1")!.libId];
  name = `line ${Date.now().toString(36)}`;
  cell = (await c.call("cell.create", { name })).designId;
  await c.call("cell.open", { id: cell });
  folder = (await c.call("knowledge.wiki", {})).dir;
});
test.afterEach(async () => {
  await c.call("files.delete", { paths: [folder.split("/").slice(0, 2).join("/")], root: "kb", why: "b50-c spec cleanup", confirm: true }).catch(() => undefined);
  c.close();
  // The page kept it in its person's Workspace, where a deleted cell stays listed: a row for the next spec to click on.
  const ben = await connectSession(RPC, { kind: "human", id: "Ben" }, WebSocket as never);
  const { workspace } = await ben.call("prefs.get", {});
  await ben.call("prefs.set", { prefs: { workspace: { ...workspace, cells: (workspace?.cells ?? []).filter((x) => x !== cell) } } });
  ben.close();
});
/** The other person places a part. */
const place = async (reference: string, x: number) => {
  const sheet = (await c.call("state.get", {}))!.project.rootFile;
  await c.call("dispatch", { commands: { type: "symbol.place", args: { sheet, libSymbol: resistor, at: { x, y: 76.2 }, reference } } as never });
};
const has = async (page: Page, reference: string) => {
  await page.getByLabel("Find a part, pin or net in this cell").first().fill(reference);
  await expect(page.getByRole("option").filter({ hasText: reference }).first()).toBeVisible({ timeout: 15_000 });
};
/** To the cell as a person goes there: typed in the window's search. */
async function find(page: Page) {
  await page.goto("/?design=fixture/buses");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  const box = await openTitleSearch(page);
  await box.pressSequentially(name);
  await page.locator(`[role="option"][data-value="${cell}"]`).first().click();
  await expect(page.locator(`.app[data-design="${cell}"]`)).toBeVisible({ timeout: 15_000 });
}

test("a line that dies without a close: the page finds out by itself and has the part", async ({ page }) => {
  test.setTimeout(240_000);
  const line = await lineOf(page);
  await find(page);
  await place("R1", 50.8);
  await has(page, "R1"); // live until here
  let loads = 0;
  page.on("load", () => loads++);
  await page.waitForTimeout(5000); // nothing but the page's own small calls waits: else it only says so (next test)
  line.silence();
  await place("R2", 76.2);
  await expect.poll(() => loads, { timeout: 70_000 }).toBe(1);
  await expect(page.locator(`.app[data-design="${cell}"]`)).toBeVisible({ timeout: 30_000 });
  await has(page, "R2");
  await place("R3", 101.6);
  await has(page, "R3"); // and live again
});

test("a silent line on which something else waits is not cut: the page says so and offers to load again", async ({ page }) => {
  test.setTimeout(150_000);
  const line = await lineOf(page);
  await find(page);
  await place("R1", 50.8);
  await has(page, "R1");
  let loads = 0;
  page.on("load", () => loads++);
  line.silence();
  // Another cell asked for: its answer may be big, and may be on its way.
  const box = await openTitleSearch(page);
  await box.fill("rc_filter");
  await page.locator('[role="option"][data-value="fixture/rc_filter"], [role="option"][data-value="rc_filter"]').first().click();
  const note = page.getByTestId("connection-note").first();
  await expect(note).toContainText("Nothing heard from Qixi for a while", { timeout: 60_000 });
  await page.waitForTimeout(20_000);
  expect(loads).toBe(0);
  await note.getByRole("button", { name: "Load again" }).click();
  await expect.poll(() => loads, { timeout: 30_000 }).toBe(1);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
});

test("a change lost on the way: the cell is read again at the next one", async ({ page }) => {
  const line = await lineOf(page);
  await find(page);
  await place("R1", 50.8);
  await has(page, "R1");
  let loads = 0;
  page.on("load", () => loads++);
  line.loseNext("txn");
  await place("R2", 76.2);
  await expect.poll(() => line.lost()).toBe(true);
  await place("R3", 101.6);
  await has(page, "R3");
  await has(page, "R2");
  expect(loads).toBe(0);
});

test("a computer that sleeps again and again: the page doesn't load itself again on a line that works", async ({ page }) => {
  const line = await lineOf(page);
  await page.clock.install();
  await find(page);
  let again = 0;
  page.on("request", (r) => r.isNavigationRequest() && again++); // sooner than "load", which may take longer than the wait below
  await page.waitForTimeout(5000); // nothing but the page's own small calls waits, as in the first test
  line.slow(1500); // the answer is on its way while the clock jumps (batch 51 item 4; the companion's breaks were lost so)
  for (let i = 0; i < 6; i++) await page.clock.fastForward("01:00");
  await page.waitForTimeout(4000);
  expect(again).toBe(0);
  await place("R1", 50.8);
  await has(page, "R1");
});
