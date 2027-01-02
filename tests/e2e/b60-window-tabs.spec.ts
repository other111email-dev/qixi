/**
 * Windows as tabs of one another (D0595; Ben, 2027-01-01: "Can we make ability to drag window into the bar of another
 * window to become a tab there. And vice versa, to drag a tab of a window out to become standalone window?"), with a real
 * mouse: a window into another's bar, the place shown while over it; a tab out to an edge; a message half typed and what
 * was scrolled still there; the arrangement after a reload; and the same without dragging, from the title's menu.
 * The 3D window's: qixi/b60-window-tabs-3d.spec.ts.
 * ZHINU_TABS_SHOTS=<folder>: pictures before, during and after, light and dark.
 */
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["ZHINU_TABS_SHOTS"];

const windowWith = (page: Page, inside: string) => page.locator(".dv-groupview", { has: page.locator(inside) });
const tabOf = (page: Page, id: string) => page.locator(`.dv-tab[data-tab-panel-id="${id}"]`);
/** The window a tab is in. */
const windowOfTab = (page: Page, id: string) => page.locator(".dv-groupview", { has: tabOf(page, id) });
const tabs = (w: Locator) => w.locator(".dv-tab").evaluateAll((all) => all.map((t) => (t as HTMLElement).dataset["tabPanelId"]));
const box = async (l: Locator) => (await l.boundingBox())!;
type At = { x: number; y: number };

/** Holds `what` by its title, and is over `to` with it. Let go with `page.mouse.up()`. */
async function carry(page: Page, what: Locator, to: At) {
  const b = await box(what);
  const from = { x: b.x + Math.min(30, b.width / 2), y: b.y + b.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 12, from.y + 4, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.move(to.x + 1, to.y, { steps: 2 });
}
const drop = async (page: Page, what: Locator, to: At) => { await carry(page, what, to); await page.waitForTimeout(150); await page.mouse.up(); };
/** What is lit: where the dragged window will go. */
const lit = (page: Page) => page.locator(".dv-drop-target-anchor:visible, .dv-drop-target-selection:visible").first();

async function open(page: Page, design = "fixture/rc_filter") {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(`.app:is([data-design="${design}"], [data-design="${design.replace("fixture/", "")}"])`)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("canvas.viewer")).toBeVisible({ timeout: 30_000 });
}
const typed = (page: Page) => page.locator(".chat-input textarea").first();

test("a window dragged into another's bar is a tab there, and its tab dragged out is a window again", async ({ page }) => {
  await open(page);
  const windows = page.locator(".dv-groupview"), before = await windows.count();
  for (const w of await windows.all()) await expect(w.locator(".dv-tab")).toHaveCount(1);
  const schematic = windowWith(page, ".schematic");
  // Files keeps its width through all of it: the room goes to the window the other one joins.
  const files = async () => (await box(tabOf(page, "explorer").locator("xpath=ancestor::*[contains(@class,'dv-groupview')]"))).width, wide = await files();
  const kept = () => expect.poll(async () => Math.abs((await files()) - wide)).toBeLessThanOrEqual(4);
  await typed(page).fill("half a question about R1");

  // Over the schematic's title: half of it is lit, before or after it. Nothing has moved yet.
  const title = await box(schematic.locator(".dv-tab"));
  const over = { x: title.x + title.width * 0.8, y: title.y + title.height / 2 };
  await carry(page, tabOf(page, "chat"), over);
  await expect(lit(page)).toBeVisible();
  await expect.poll(async () => { const l = await box(lit(page)); return Math.abs(l.width - title.width / 2) < 6 && l.x > title.x + title.width / 2 - 6; }).toBe(true);
  await expect(windows).toHaveCount(before);
  await page.mouse.up();

  await expect(windows).toHaveCount(before - 1);
  expect(await tabs(schematic.or(windowOfTab(page, "chat")).first())).toEqual(["schematic-1", "chat"]);
  const both = windowOfTab(page, "chat");
  await kept();
  await expect(typed(page)).toHaveValue("half a question about R1");

  // The schematic in front and the chat again: what was typed is there.
  await tabOf(page, "schematic-1").click();
  await expect(page.locator("canvas.viewer")).toBeVisible();
  await expect(typed(page)).toHaveCount(0);
  await tabOf(page, "chat").click();
  await expect(typed(page)).toHaveValue("half a question about R1");

  // Behind the schematic, the bar's own button brings the chat forward rather than closing it.
  await tabOf(page, "schematic-1").click();
  await expect(typed(page)).toHaveCount(0);
  await page.locator("header.bar").getByRole("button", { name: "Chat", exact: true }).first().click();
  await expect(typed(page)).toHaveValue("half a question about R1");

  // Out by its tab, to the window's right edge.
  const all = await box(both);
  await drop(page, tabOf(page, "chat"), { x: all.x + all.width - 12, y: all.y + all.height / 2 });
  await expect(windows).toHaveCount(before);
  for (const w of await windows.all()) await expect(w.locator(".dv-tab")).toHaveCount(1);
  await expect(typed(page)).toHaveValue("half a question about R1");
  await kept();
  expect((await box(windowOfTab(page, "chat"))).x).toBeGreaterThan((await box(schematic)).x);
});

test("the whole bar takes the drop, also where its buttons are; Close closes the tab in front", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 850 });
  await open(page);
  const windows = page.locator(".dv-groupview"), before = await windows.count();
  const schematic = windowWith(page, ".schematic"), buttons = await box(schematic.locator(".dock-actions"));
  await carry(page, tabOf(page, "chat"), { x: buttons.x + buttons.width / 2, y: buttons.y + buttons.height / 2 });
  await expect(lit(page)).toBeVisible();
  expect(Math.abs((await box(lit(page))).y - (await box(schematic.locator(".dv-tabs-and-actions-container"))).y)).toBeLessThan(8);
  await page.mouse.up();
  await expect(windows).toHaveCount(before - 1);
  const both = windowOfTab(page, "chat");
  expect(await tabs(both)).toEqual(["schematic-1", "chat"]);
  // The bar is as it was again, and its buttons are pressed as before.
  await expect(page.locator("[data-drop-room]")).toHaveCount(0);

  // Maximise is the window's, with both tabs.
  await both.getByRole("button", { name: "Maximise" }).click();
  await expect(both.getByRole("button", { name: "Maximise" })).toHaveText("Restore");
  expect(await tabs(both)).toEqual(["schematic-1", "chat"]);
  await both.getByRole("button", { name: "Maximise" }).click();
  // Close: the tab in front, the chat.
  await both.getByRole("button", { name: "Close", exact: true }).click();
  await expect(tabOf(page, "chat")).toHaveCount(0);
  await expect(schematic).toHaveCount(1);
  await expect(page.locator("canvas.viewer")).toBeVisible();
});

test("a popped-out window takes its tabs along, and Dock brings them back together", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 850 });
  await open(page);
  const title = await box(windowWith(page, ".schematic").locator(".dv-tab"));
  await drop(page, tabOf(page, "chat"), { x: title.x + title.width * 0.8, y: title.y + title.height / 2 });
  const both = windowOfTab(page, "chat");
  await expect(both.locator(".dv-tab")).toHaveCount(2);
  const popup = page.waitForEvent("popup");
  await both.getByRole("button", { name: "Pop out", exact: true }).click();
  const pop = await popup;
  await expect(pop.locator(".dv-tab")).toHaveCount(2);
  await pop.getByRole("button", { name: "Dock", exact: true }).click().catch((e: Error) => { if (!/has been closed/.test(e.message)) throw e; });
  await expect.poll(() => pop.isClosed()).toBe(true);
  await expect(tabOf(page, "chat")).toHaveCount(1);
  expect(await tabs(windowOfTab(page, "chat"))).toEqual(["schematic-1", "chat"]);
});

test("what was scrolled is where it was when its tab is in front again", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 600 });
  await open(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.locator(".settings")).toBeVisible();
  // The element of Settings that scrolls, marked, and scrolled.
  const mark = () => page.evaluate(() => {
    const el = [document.querySelector(".settings")!, ...document.querySelectorAll(".settings *"), ...(function* () { for (let e = document.querySelector(".settings")?.parentElement; e; e = e.parentElement) yield e; })()]
      .find((e) => e.scrollHeight > e.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(e).overflowY));
    if (!el) return false;
    (el as HTMLElement).dataset["e2eScroll"] = "";
    el.scrollTop = 150;
    return true;
  });
  await expect.poll(mark).toBe(true);
  const at = () => page.locator("[data-e2e-scroll]").evaluate((e) => e.scrollTop);
  await expect.poll(at).toBe(150);
  const title = await box(windowWith(page, ".schematic").locator(".dv-tab"));
  await drop(page, tabOf(page, "settings"), { x: title.x + title.width * 0.8, y: title.y + title.height / 2 });
  await expect(windowOfTab(page, "settings").locator(".dv-tab")).toHaveCount(2);
  // A wider window has shorter text above, and the browser keeps the same lines in sight: not 150 any more, and not the top.
  await page.waitForTimeout(500);
  const there = await at();
  expect(there).toBeGreaterThan(75);
  await tabOf(page, "schematic-1").click();
  await expect(page.locator(".settings")).toHaveCount(0);
  await tabOf(page, "settings").click();
  await expect.poll(at).toBe(there);
});

test("without dragging: the title's menu makes it a tab of another window and its own window again; by keyboard too", async ({ page }) => {
  await open(page);
  const windows = page.locator(".dv-groupview"), before = await windows.count();
  const menu = page.getByRole("menu", { name: /^Window:/ });
  // Nothing of it is seen before.
  await expect(menu).toHaveCount(0);
  await tabOf(page, "chat").click({ button: "right" });
  await expect(menu.getByRole("menuitem", { name: "Own window" })).toHaveCount(0);
  const schematicTitle = (await tabOf(page, "schematic-1").innerText()).trim();
  const join = menu.getByRole("menuitem", { name: /^Make it a tab of:/ });
  await expect(join).toHaveCount(before - 1);
  // The window an entry means is ringed while on it.
  const into = join.filter({ hasText: /Schematic|rc_filter/i }).first();
  await into.hover();
  await expect(windowWith(page, ".schematic")).toHaveAttribute("data-meant", "");
  await into.click();
  await expect(menu).toHaveCount(0);
  await expect(page.locator("[data-meant]")).toHaveCount(0);
  await expect(windows).toHaveCount(before - 1);
  expect(await tabs(windowOfTab(page, "chat"))).toEqual(["schematic-1", "chat"]);
  expect(schematicTitle).not.toBe("");

  // With keys: the menu key on the tab, arrows, Enter.
  await tabOf(page, "chat").focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu.getByRole("menuitem", { name: "Own window" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(windows).toHaveCount(before);
  await expect(tabOf(page, "chat")).toBeFocused();
  // Escape puts it away and changes nothing.
  await page.keyboard.press("Shift+F10");
  await expect(menu).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(windows).toHaveCount(before);
});

test.describe("the arrangement", () => {
  let me: SessionClient | undefined, cell: string | undefined;
  test.afterEach(async () => {
    if (me && cell) await me.call("prefs.set", { prefs: { dockLayouts: { zhinu: { [cell]: null } } } }).catch(() => undefined);
    me?.close();
    me = cell = undefined;
  });
  test("is there after a reload: the tabs, their order and the one in front", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("zhinu.e2e.dockMemory", "on"));
    me = await connectSession(RPC, ben, WebSocket as never, 20_000);
    cell = (await me.call("cell.create", { name: "window tabs" })).designId;
    await open(page, cell);
    const title = await box(windowWith(page, ".schematic").locator(".dv-tab"));
    await drop(page, tabOf(page, "chat"), { x: title.x + title.width * 0.2, y: title.y + title.height / 2 });
    expect(await tabs(windowOfTab(page, "chat"))).toEqual(["chat", "schematic-1"]);
    await expect.poll(async () => JSON.stringify((await me!.call("prefs.get", {})).dockLayouts?.zhinu?.[cell!]?.layout ?? ""), { timeout: 15_000 }).toContain('"views":["chat","schematic-1"]');
    await page.reload();
    await expect(page.locator(`.app[data-design="${cell}"]`)).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => tabs(windowOfTab(page, "chat")), { timeout: 30_000 }).toEqual(["chat", "schematic-1"]);
    await expect(typed(page)).toBeVisible();
    await expect(page.locator("canvas.viewer")).toHaveCount(0);
  });
  test("keeps its widths, however often the page is loaded again", async ({ page }) => {
    test.setTimeout(180_000);
    await page.addInitScript(() => localStorage.setItem("zhinu.e2e.dockMemory", "on"));
    me = await connectSession(RPC, ben, WebSocket as never, 20_000);
    cell = (await me.call("cell.create", { name: "window widths" })).designId;
    const saved = async () => JSON.stringify((await me!.call("prefs.get", {})).dockLayouts?.zhinu?.[cell!]?.layout ?? "");
    const widths = () => page.locator(".dv-groupview").evaluateAll((l) => l.map((g) => g.getBoundingClientRect()).sort((a, b) => a.x - b.x).map((r) => Math.round(r.width)));
    await open(page, cell);
    // Files made wider by hand: then there is an arrangement to keep.
    const files = await box(windowOfTab(page, "explorer")), at = { x: files.x + files.width + 5, y: files.y + files.height / 2 };
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 60, at.y, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await widths())[0]!).toBeGreaterThan(files.width + 40);
    await expect.poll(saved, { timeout: 15_000 }).not.toBe('""');
    await page.waitForTimeout(1500); // written down a moment after the last change
    const was = await widths(), all: number[][] = [];
    for (let i = 0; i < 5; i++) {
      await page.reload();
      await expect(page.locator(`.app[data-design="${cell}"]`)).toBeVisible({ timeout: 60_000 });
      await expect(page.locator("canvas.viewer")).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(2500); // put back, and written down again
      all.push(await widths());
    }
    for (const now of all) for (const [i, w] of was.entries()) expect(Math.abs(now[i]! - w), JSON.stringify({ was, all })).toBeLessThanOrEqual(2);
  });
});

test("a phone keeps its own layout: no menu on a title", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator("canvas.viewer")).toBeVisible({ timeout: 60_000 });
  const shown = page.locator(".dv-tab:visible");
  if (await shown.count()) await shown.first().click({ button: "right" });
  await expect(page.getByRole("menu", { name: /^Window:/ })).toHaveCount(0);
});

test("pictures: before, over the bar, after, out again", async ({ page }) => {
  test.skip(!SHOTS, "ZHINU_TABS_SHOTS names a folder for them");
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 860 });
  for (const look of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: look });
    await open(page);
    const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${look}-${n}.png` });
    await typed(page).fill("Why is R1 10k?");
    await page.waitForTimeout(600);
    await shot("1-before");
    const title = await box(windowWith(page, ".schematic").locator(".dv-tab"));
    await carry(page, tabOf(page, "chat"), { x: title.x + title.width * 0.8, y: title.y + title.height / 2 });
    await page.waitForTimeout(300);
    await shot("2-over-the-bar");
    await page.mouse.up();
    await page.waitForTimeout(600);
    await shot("3-a-tab-there");
    await tabOf(page, "chat").click({ button: "right" });
    await page.waitForTimeout(200);
    await shot("4-menu");
    await page.keyboard.press("Escape");
    const all = await box(windowOfTab(page, "chat"));
    await carry(page, tabOf(page, "chat"), { x: all.x + all.width - 12, y: all.y + all.height / 2 });
    await page.waitForTimeout(300);
    await shot("5-dragged-out");
    await page.mouse.up();
    await page.waitForTimeout(600);
    await shot("6-own-window-again");
  }
});
