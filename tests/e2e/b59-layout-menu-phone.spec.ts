/**
 * The layout's Tools menu on a phone (D0554; Ben, 2026-12-31: "the whole point is AI first so human mostly review"), with
 * fingers on ecc83's layout, 360 and 320 px wide and with larger text: even rows with nothing cut off, each pill does what it
 * says, View moves nothing, Edit has the four tools, and what left the menu is found under All commands.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { ecc83 } from "./demos.ts";
import { addonsOn, offReason } from "./features.ts";
import { goTo, lines } from "./phone-menus.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

test.skip(!addonsOn("layout"), offReason("layout"));
test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DESIGN = ecc83("layout-menu-phone");
let me: SessionClient | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});
type P = { x: number; y: number };
const canvas = (page: Page) => page.locator(".layout-editor canvas.board-2d");
const menu = (page: Page) => page.getByRole("group", { name: /^Tools: / });
const button = (page: Page, name: string) => menu(page).getByRole("button", { name, exact: true });
const tools = (page: Page) => page.getByRole("button", { name: /^Tools: / });
async function open(page: Page) {
  // Again where the tap came in the same instant as a drag's end, sooner than any finger.
  await expect(async () => {
    if (!(await menu(page).isVisible())) await tools(page).tap();
    await expect(menu(page)).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 10_000 });
}
const shot = (page: Page, name: string) => page.screenshot({ path: `${process.env["ZHINU_SHOTS"] ?? "shots"}/layout-menu-${name}.png` });

const VIEW = ["Cell | View | Edit", "2D | 3D | Top | Bottom", "Find", "Layers | Checks | Measure | Fit", "All commands | Export…"];
const EDIT = [...VIEW.slice(0, 4), "Select | Route | Via | Pour", "Undo | Redo", VIEW[4]!];

test("the layout's Tools menu: even rows, View that moves nothing, Edit, and the rest under All commands", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(150_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  const show = async () => {
    await goTo(page, "Layout");
    await expect(canvas(page)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("button", { name: "all nets routed" })).toBeVisible({ timeout: 30_000 });
  };
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".app[data-design]")).toBeVisible({ timeout: 30_000 });
  await show();

  // At the board's top left the active layer's name, once: no technology, no "active" (a message may stand beside it).
  const hud = page.locator(".layout-hud-layer"), beside = page.locator(".layout-hud > :not(.layout-hud-layer, .layout-hud-note)");
  const layers = (await me.call("layout.get", {})).layout!.technology.layers.filter((l) => l.role === "conductor").map((l) => l.name);
  const [first, last] = [layers[0]!, layers.at(-1)!];
  await expect(hud).toHaveText(first);
  await expect(beside).toHaveCount(0);

  // It opens in View.
  await open(page);
  expect(await lines(page)).toEqual(VIEW);
  await expect(button(page, "View")).toHaveAttribute("aria-pressed", "true");
  await shot(page, "view");

  // View: a tap picks, a drag on what is picked moves nothing.
  const top = async () => { const l = (await me!.call("layout.get", {})).layout!; return l.cells.find((c) => c.name === l.top)!; };
  const view = async () => JSON.parse((await canvas(page).getAttribute("data-view"))!) as { scale: number; ox: number; oy: number; flip: boolean };
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", points: P[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((p, i) => ({ ...p, id: i + 1, radiusX: 2, radiusY: 2, force: 0.5 })) });
  const drag = async (a: P, b: P) => {
    await touch("touchStart", [a]);
    for (let i = 1; i <= 8; i++) await touch("touchMove", [{ x: a.x + ((b.x - a.x) * i) / 8, y: a.y + ((b.y - a.y) * i) / 8 }]);
    await touch("touchEnd", []);
  };
  await tools(page).tap();
  await expect(menu(page)).toHaveCount(0);
  const was = JSON.stringify(await top()), fitted = await view();
  const where = async () => {
    const v = await view(), box = (await canvas(page).boundingBox())!;
    for (const i of (await top()).instances) {
      const q = { x: box.x + (v.flip ? -1 : 1) * (i.at.x / 1e6) * v.scale + v.ox, y: box.y + (i.at.y / 1e6) * v.scale + v.oy };
      if (!i.locked && q.x > box.x + 50 && q.x < box.x + box.width - 50 && q.y > box.y + 110 && q.y < box.y + box.height - 150) return q;
    }
    throw new Error("no part in view");
  };
  const card = page.locator(".layout-card");
  const at = await where();
  await touch("touchStart", [at]);
  await touch("touchEnd", []);
  await expect(card).toBeVisible();
  await drag(at, { x: at.x - 40, y: at.y + 30 });
  await page.waitForTimeout(1000);
  expect(JSON.stringify(await top())).toBe(was);

  // Measure is there in View, and its own row has the way out.
  await open(page);
  await button(page, "Measure").tap();
  await expect(page.locator(".layout-editor")).toHaveAttribute("data-tool", "measure");
  await expect(menu(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Tools: Measure" })).toBeVisible();
  await open(page);
  await expect(button(page, "Measure")).toHaveCount(1);
  await button(page, "Measure").tap();
  await expect(page.locator(".layout-editor")).toHaveAttribute("data-tool", "select");

  // Checks and Layers open what they say, and the menu gives way.
  await open(page);
  await button(page, "Checks").tap();
  await expect(page.locator(".check-pane")).toBeVisible();
  await expect(menu(page)).toHaveCount(0);
  await open(page);
  await button(page, "Layers").tap();
  await expect(page.locator(".layout-side")).toBeVisible();
  await page.locator(".layout-side .layout-layer-name").getByText(last, { exact: true }).tap();
  await expect(hud).toHaveText(last);
  await expect(page.locator(".layout-hud")).not.toContainText("Active layer");
  await page.getByRole("button", { name: "Close the layer list" }).tap();

  // Fit.
  await shot(page, "checks");
  await drag({ x: 90, y: 480 }, { x: 150, y: 520 });
  await expect.poll(async () => Math.abs((await view()).ox - fitted.ox)).toBeGreaterThan(10);
  await open(page);
  await button(page, "Fit").tap();
  await expect.poll(async () => (await view()).ox).toBeCloseTo(fitted.ox, 0);

  // The pills: which side, 2D or 3D; the menu stays for the next choice.
  await open(page);
  await button(page, "Bottom").tap();
  await expect(button(page, "Bottom")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Top")).toHaveAttribute("aria-pressed", "false");
  expect((await view()).flip).toBe(true);
  await button(page, "Top").tap();
  await expect.poll(async () => (await view()).flip).toBe(false);
  await button(page, "3D").tap();
  await expect(page.locator(".board-panel")).toHaveAttribute("data-mode", "3d");
  // Only what does something in 3D.
  expect(await lines(page)).toEqual([...VIEW.slice(0, 3), "Fit", VIEW[4]]);
  await button(page, "2D").tap();
  await expect(canvas(page)).toBeVisible();

  // Edit: the four tools, in a narrow page and with larger text too.
  await button(page, "Edit").tap();
  await expect(button(page, "Edit")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Route")).toBeVisible();
  // C1 is still picked: what can be done with it stands under the four.
  const y = async (name: string) => (await button(page, name).boundingBox())!.y;
  for (const name of ["Select", "Route", "Via", "Pour", "Rotate"]) await expect(button(page, name)).toBeVisible();
  expect(await y("Fit")).toBeLessThan(await y("Route"));
  expect(await y("Route")).toBeLessThan(await y("Rotate"));
  expect(await y("Rotate")).toBeLessThan(await y("All commands"));
  await shot(page, "edit-picked");
  await tools(page).tap();
  await card.getByRole("button", { name: "Close", exact: true }).tap();
  await expect(card).toHaveCount(0);
  await page.getByRole("button", { name: "Close checks" }).tap();
  await open(page);
  expect(await lines(page)).toEqual(EDIT);
  await shot(page, "edit");
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await lines(page)).toEqual(EDIT);
  await shot(page, "edit-320");
  for (const px of [18, 22]) {
    const big = await page.addStyleTag({ content: `.phone-sheet :is(button, input, span) { font-size: ${px}px !important; }` });
    expect((await lines(page)).join(" | ").split(" | ")).toEqual(EDIT.join(" | ").split(" | "));
    await shot(page, `edit-320-text-${px}`);
    await big.evaluate((e) => (e as Element).remove());
  }
  await page.setViewportSize({ width: 360, height: 740 });

  // Route is the routing tool, with its own row while it runs.
  await button(page, "Route").tap();
  await expect(page.locator(".layout-editor")).toHaveAttribute("data-tool", "path");
  await expect(beside).toHaveCount(0);
  await page.getByRole("button", { name: "Tools: Route" }).tap();
  for (const name of ["Finish", "Undo point", "Layer + −", "Stop"]) await expect(button(page, name)).toBeVisible();
  await lines(page).catch((e: Error) => { if (!/doesn't fill its line/.test(e.message)) throw e; }); // its row wraps as it did
  await button(page, "Stop").tap();
  await expect(page.locator(".layout-editor")).toHaveAttribute("data-tool", "select");

  // What left the menu is under All commands, and works from there.
  await open(page);
  await button(page, "All commands").tap();
  const help = page.getByRole("dialog", { name: "Hotkeys" }), search = help.getByLabel("Type what you want");
  for (const [words, id] of [["active layer", "layerUp"], ["active layer", "layerDown"], ["placement", "autoplace"], ["polygon", "polygon"], ["refill", "refill"], ["box", "box"]] as const) {
    await search.fill(words);
    await expect(help.locator(`[data-command="layout.${id}"]`)).toBeVisible();
  }
  await help.locator('[data-command="layout.box"]').tap();
  await expect(page.locator(".layout-editor")).toHaveAttribute("data-tool", "box");
  await open(page);
  await button(page, "Stop").tap();

  // Edit: what is picked can be dragged.
  const now = await where(), places = async () => JSON.stringify((await top()).instances.map((i) => [i.name, i.at, i.rotation]).sort()), before = await places();
  await touch("touchStart", [now]);
  await touch("touchEnd", []);
  await expect(card).toBeVisible();
  await open(page);
  await expect(button(page, "Redo")).toBeDisabled();
  await tools(page).tap();
  await drag(now, { x: now.x - 40, y: now.y + 30 });
  await expect.poll(places).not.toBe(before);
  // Undo | Redo, the schematic's pill (D0555): the menu stays for the next press.
  await open(page);
  await button(page, "Undo").tap();
  await expect.poll(places).toBe(before);
  await expect(button(page, "Redo")).toBeEnabled();
  await button(page, "Redo").tap();
  await expect.poll(places).not.toBe(before);
  await expect(button(page, "Redo")).toBeDisabled();
  await tools(page).tap();

  // The choice is kept with the window: over another window and the page's own reload, as after an update.
  await goTo(page, "Schematic");
  await show();
  const again = page.waitForEvent("load");
  await page.evaluate(async () => {
    const at = performance.getEntriesByType("resource").map((e) => e.name).find((n) => /\/reconnect\.ts/.test(n))!;
    ((await import(/* @vite-ignore */ at)) as { connectionLost(): void }).connectionLost();
  });
  await again;
  await expect(canvas(page)).toBeVisible({ timeout: 60_000 });
  await open(page);
  await expect(button(page, "Edit")).toHaveAttribute("aria-pressed", "true");
  await button(page, "View").tap();
  await expect(button(page, "Route")).toHaveCount(0);
  await button(page, "Edit").tap();
  await expect(button(page, "Route")).toBeVisible();
  // Loaded by hand, the page begins as a phone's does: in View.
  await page.reload();
  await show();
  await open(page);
  expect(await lines(page)).toEqual(VIEW);
});

test("what an AI proposes is kept or dropped in View too, beside the proposal; nothing else moves", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(120_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".app[data-design]")).toBeVisible({ timeout: 30_000 });
  await goTo(page, "Layout");
  await expect(page.locator(".layout-editor")).toBeVisible({ timeout: 60_000 });
  const parts = async () => { const l = (await me!.call("layout.get", {})).layout!; return l.cells.find((c) => c.name === l.top)!.instances; };
  const waiting = async () => (await me!.call("layout.get", {})).proposals.filter((p) => p.parts.some((x) => x.status === "pending")).length;
  const places = async () => JSON.stringify((await parts()).map((i) => [i.name, i.at, i.rotation]).sort());
  const name = (await parts()).find((i) => !i.locked)!.name, before = await places();
  const card = page.locator(".layout-editor").getByRole("status", { name: "Proposals" });
  for (const [press, moved] of [["Drop the proposal", false], ["Keep the proposal", true]] as const) {
    await me.call("layout.autoplace", { names: [name] });
    expect(await waiting()).toBe(1);
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card).not.toContainText("view only");
    for (const b of ["Keep the proposal", "Drop the proposal"]) await expect(card.getByRole("button", { name: b })).toBeInViewport({ ratio: 1 });
    await shot(page, "proposal-in-view");
    await open(page);
    await expect(button(page, "View")).toHaveAttribute("aria-pressed", "true");
    for (const b of ["Keep all", "Drop all"]) await expect(button(page, b)).toBeVisible();
    await expect(button(page, "Route")).toHaveCount(0);
    await shot(page, "proposal-menu");
    await tools(page).tap();
    await card.getByRole("button", { name: press }).tap();
    await expect.poll(waiting).toBe(0);
    expect((await places()) !== before).toBe(moved);
    await expect(card).toBeHidden();
  }
});

test("a cell with no layout of its own, and a board file: no buttons that do nothing", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(90_000);
  const other = ecc83("layout-menu-phone-file");
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: other });
  await page.goto(`/?design=${encodeURIComponent(other)}`);
  await expect(page.locator(".app[data-design]")).toBeVisible({ timeout: 30_000 });
  await goTo(page, "Layout");
  await expect(canvas(page)).toBeVisible({ timeout: 60_000 });
  await open(page);
  expect(await lines(page)).toEqual(["Cell | View only", ...VIEW.slice(1)]);
  await shot(page, "board-file");
  // Starting the cell's own layout from it is still offered.
  await expect(page.locator(".board-start")).toContainText("start Zhinü's own layout from it");
});

test("a window set to View only, then narrow as a phone and with only a board file: its layout can still be started", async ({ browser }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(120_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 850 }, hasTouch: false, isMobile: false })).newPage();
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".app[data-design]")).toBeVisible({ timeout: 30_000 });
  await page.locator(".files-window").getByRole("treeitem", { name: /^Layout/ }).first().click(); // the window a phone shows too
  await expect(canvas(page)).toBeVisible({ timeout: 60_000 });
  await page.locator(".board-panel").getByRole("button", { name: /^View only/ }).first().click();
  await expect(page.locator(".board-panel").first()).toHaveAttribute("data-view-only", "");
  await page.setViewportSize({ width: 360, height: 740 });
  await expect(page.locator(".phone-foot")).toBeVisible();
  // No reload, which would forget the setting; the KiCad board file is what is left.
  expect((await me.call("layout.remove", { confirm: true })).status).toBe("trashed");
  await goTo(page, "Layout");
  await expect(canvas(page)).toBeVisible({ timeout: 60_000 });
  await shot(page, "kept-phone");
  await expect(page.locator(".board-panel").first()).toHaveAttribute("data-view-only", "");
  await expect(page.locator(".board-start")).toContainText("start Zhinü's own layout from it");
  await page.context().close();
});
