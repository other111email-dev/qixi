/**
 * A phone's and a tablet's page (Qixi Q0126, docs/mockups/phone-one-bar.html): the window fills the screen, one row of tools
 * and the chat's line at the bottom, nothing at the top; everything the computer's bar and rows have is reachable from it. The
 * computer's layout stays as it was, and a phone never changes its windows.
 * Run: cd tests/e2e && QIXI_E2E_PORT=6710 npx playwright test -c qixi/playwright.config.ts --workers=1 b57-phone-one-bar
 */
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { byCell } from "../cell-id.ts";
import { computerLayout, goTo, pick, yourAis } from "../phone-menus.ts";
import { pageWidth } from "../page-width.ts";

test.use({ actionTimeout: 15_000 });
const SHOTS = process.env.ZHINU_SHOTS;
const SIZES = [[390, 780], [360, 640], [780, 360], [820, 1180], [1180, 820]] as const;
const APPS = { zhinu: "/?design=fixture%2Frc_filter", niulang: "/niulang/?item=ecc83-enclosure" } as const;
type App = keyof typeof APPS;

async function open(browser: Browser, app: App, [width, height]: readonly [number, number], o: { touch?: boolean; memory?: boolean } = {}): Promise<Page> {
  const touch = o.touch ?? true;
  const page = await (await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch })).newPage();
  if (o.memory) await page.addInitScript(() => localStorage.setItem("zhinu.e2e.dockMemory", "on")); // off under Playwright otherwise
  await page.goto(APPS[app]);
  await ready(page, app);
  return page;
}
async function ready(page: Page, app: App) {
  if (app === "zhinu") await expect(page.locator(".schematic canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
  else await expect(page.getByTestId("viewer").first()).toHaveAttribute("data-loaded", /^[1-9]/, { timeout: 60_000 });
}
const tools = (p: Page) => p.getByRole("toolbar", { name: "Tools", exact: true });
const drawing = (p: Page, app: App) => p.locator(app === "zhinu" ? ".schematic canvas.viewer" : "[data-testid=viewer]").first();
const menu = async (p: Page, which: "Windows" | "Tools") => {
  const b = tools(p).getByRole("button", { name: new RegExp(`^${which}:`) });
  if (await b.getAttribute("aria-expanded") !== "true") await b.tap();
  const m = p.getByRole("group", { name: which === "Windows" ? "Windows" : /^Tools:/, exact: which === "Windows" });
  await expect(m).toBeVisible();
  return m;
};
/** Nothing is wider than the page, and every button in sight at the bottom is whole on it and high enough for a finger. */
async function fits(p: Page) {
  const wide = await pageWidth(p) - p.viewportSize()!.width;
  const r = await p.evaluate(() => ({
    sideways: [...document.querySelectorAll(".phone-tools, .phone-sheet, .phone-foot, .ink-tools, .ink-more")].filter((e) => (e as HTMLElement).offsetParent !== null && e.scrollWidth > e.clientWidth + 1).map((e) => e.className),
    bad: [...document.querySelectorAll<HTMLElement>(".phone-tools button, .phone-foot .chat-box button")].filter((b) => b.offsetWidth).map((b) => ({ words: b.textContent || b.getAttribute("aria-label"), r: b.getBoundingClientRect() }))
      .filter(({ r }) => r.left < 0 || r.right > window.innerWidth || r.bottom > window.innerHeight || r.height < 39.5).map((b) => b.words),
  }));
  expect({ wide, ...r }).toEqual({ wide: 0, sideways: [], bad: [] });
}
/** One box to write in, whatever is open. */
const oneBox = (p: Page) => expect(p.getByRole("textbox", { name: "Message" }).filter({ visible: true })).toHaveCount(1);
const box = (p: Page) => p.getByRole("textbox", { name: "Message" }).filter({ visible: true });
/** What the chat holds, put there as its own store does it (this server serves the pages from source). */
const say = (p: Page, items: unknown[]) => p.evaluate(async ([path, list]) => {
  const { chatStore } = await import(/* @vite-ignore */ path as string);
  chatStore.set([...chatStore.items, ...(list as unknown[])]);
}, ["/src/chat-host.ts", items] as const);

for (const app of ["zhinu", "niulang"] as const) for (const size of SIZES) {
  test(`${app} at ${size.join("x")}: the window fills the page, and all the bar had is reachable`, async ({ browser }) => {
    test.setTimeout(150_000);
    const p = await open(browser, app, size), shot = async (n: string) => {
      if (SHOTS) for (const colorScheme of ["light", "dark"] as const) {
        await p.emulateMedia({ colorScheme });
        await p.waitForTimeout(250);
        await p.screenshot({ path: `${SHOTS}/${app}-${size[0]}-${n}-${colorScheme}.png` });
      }
    };
    // Said once in a browser, in a row of its own until OK: it is there for every new one.
    if (app === "niulang") await p.getByTestId("phone-note").getByRole("button", { name: "OK" }).tap();
    await expect(p.locator("header.bar")).toHaveCount(0);
    await expect(p.locator(".dv-tab").filter({ visible: true })).toHaveCount(0);
    await fits(p);
    await oneBox(p);
    // From the top edge down to the tools: the drawing.
    // (Polled: the note's row above goes a moment after its OK.)
    const least = size[1] < 500 ? 0.8 : 0.78;
    await expect.poll(async () => (await drawing(p, app).boundingBox())!.height / size[1]).toBeGreaterThan(least);
    const at = (await drawing(p, app).boundingBox())!;
    test.info().annotations.push({ type: "drawing's share of the height", description: (at.height / size[1]).toFixed(3) });
    expect(at.y).toBeLessThan(2);
    await shot("window");

    const windows = await menu(p, "Windows");
    for (const name of [...(app === "zhinu" ? ["Schematic", "Layout", "3D", "Simulate", "Lab", "Plot", "Library"] : ["3D", "Library"]), "Workspace and files", "Chat", "Theme: Auto", "Theme: Light", "Theme: Dark", "Settings", "Full screen"]) {
      const b = windows.getByRole("button", { name, exact: true });
      await b.scrollIntoViewIfNeeded();
      await expect(b, name).toBeInViewport();
    }
    // One list, and the one seen is marked: nothing to close, and nothing "at the side" (Q0280).
    expect(await windows.getByRole("heading").allTextContents()).toEqual(["Which chat", "Windows", "Qixi"]);
    await expect(windows.getByRole("button", { name: /^Close|^New / })).toHaveCount(0);
    expect(await windows.locator('[aria-pressed="true"]').allTextContents()).toEqual([app === "zhinu" ? "Schematic" : "3D", "Auto", "Auto"]); // the theme's, and the language's (Q0560)
    await fits(p);
    await shot("windows");
    const rows = await menu(p, "Tools");
    const words = app === "zhinu" ? ["Select", "Wire", "Label", "Add part", "Undo", "Redo", "Fit", "All commands", /rc_filter/, "View only", /Sheet notes/, /Checks/, /Netlist/, /Export…/] : [/ECC83 enclosure/, "Fit view", /See through/, /Keys and commands/];
    for (const name of words) await expect(rows.getByRole("button", { name, exact: typeof name === "string" }).first(), String(name)).toBeVisible();
    if (app === "zhinu") await expect(rows.getByRole("combobox").or(rows.getByRole("textbox")).or(rows.getByRole("searchbox")).first()).toBeVisible();
    await fits(p);
    await shot("tools");
    // A press on the drawing puts the menu away.
    await p.touchscreen.tap(size[0] / 2, 12);
    await expect(rows).toHaveCount(0);

    // Draw: its tools take the row, and the drawing stays where it is.
    const before = await drawing(p, app).boundingBox(), view = await drawing(p, app).getAttribute("data-view");
    await tools(p).getByRole("button", { name: "Draw", exact: true }).tap();
    const ink = p.getByRole("toolbar", { name: "Ink" });
    for (const name of ["Pen", "Eraser", "Select", "Undo ink"]) await expect(ink.getByRole("button", { name, exact: true })).toBeInViewport();
    await expect(tools(p).getByRole("button", { name: /^Windows:/ })).toHaveCount(0);
    await fits(p);
    await ink.getByRole("button", { name: /shapes, text and more/ }).tap();
    const more = p.getByRole("group", { name: "Colours, shapes and more" });
    for (const name of ["Colour blue", /Shapes/, "Text", "Redo ink", "Clear", /Show the chat/]) await expect(more.getByRole("button", { name }).first()).toBeInViewport();
    await shot("draw");
    await more.getByRole("button", { name: "Colour blue" }).tap();
    await expect(more).toHaveCount(0);
    expect(await drawing(p, app).boundingBox()).toEqual(before);
    await tools(p).getByRole("button", { name: "Draw", exact: true }).tap();
    await expect(ink).toHaveCount(0);
    expect(await drawing(p, app).boundingBox()).toEqual(before);
    expect(await drawing(p, app).getAttribute("data-view")).toBe(view);

    // The Chat and Workspace and files are windows like the others: the page is theirs, down to the same bar in the same place.
    const row = (await tools(p).boundingBox())!, foot = (await box(p).boundingBox())!, drawn = app === "zhinu" ? "Schematic" : "3D";
    // Where there is room for two (Q0281) the Chat opens beside the drawing, and the files then take the drawing's place.
    const two = Math.min(...size) >= 800;
    const same = async (beside = false) => {
      await expect.poll(async () => { const b = (await tools(p).boundingBox())!; return [b.x, b.y].map(Math.round); }).toEqual([row.x, row.y].map(Math.round));
      await expect.poll(async () => Math.abs((await box(p).boundingBox())!.y - foot.y)).toBeLessThan(2);
      await expect(drawing(p, app)).toBeVisible({ visible: beside });
    };
    await goTo(p, "Chat");
    await expect(p.locator(".phone-chat-head")).toBeVisible();
    await expect(p.getByRole("button", { name: "Chats", exact: true })).toBeVisible();
    await oneBox(p);
    await same(two);
    await fits(p);
    await shot("chat");
    await goTo(p, "Workspace and files");
    await expect(p.locator(".phone-chat-head")).toHaveCount(two ? 1 : 0);
    const side = p.getByRole("region", { name: "Workspace and files" });
    await side.getByRole("tab", { name: "Files", exact: true }).tap();
    await expect(side.locator('[data-files-pane="files"]')).toBeVisible();
    // The menu a long press opens in Files lies over the sheet: what a finger there hits is the menu, not the list under it. (3D's own page has nothing to choose there.)
    if (app === "zhinu") {
      await side.locator(".explorer .tree-root").first().click({ button: "right" });
      const first = p.locator(".ctx-menu button:enabled").first();
      await expect(first).toBeVisible();
      expect(await first.evaluate((e) => { const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return hit === e || e.contains(hit); })).toBe(true);
      await p.keyboard.press("Escape");
      await expect(p.locator(".ctx-menu")).toHaveCount(0);
    }
    await side.getByRole("tab", { name: "Workspace", exact: true }).tap();
    await shot("files");
    await oneBox(p);
    await same();
    await fits(p);
    // The phone's Back goes to the window before, and the drawing is as it was left.
    await p.goBack();
    await expect(p.locator(".phone-chat-head")).toBeVisible();
    await expect(side).toBeHidden();
    await p.goBack();
    await expect(p.locator(".phone-chat-head")).toHaveCount(0);
    // (Polled: the drawing takes the other half a moment after the Chat is gone.)
    await expect.poll(() => drawing(p, app).boundingBox()).toEqual(before);
    // A drawing that nobody moved is fitted again a frame after its size is.
    await expect.poll(() => drawing(p, app).getAttribute("data-view")).toBe(view);

    // Settings is a window like the others.
    await (await menu(p, "Windows")).getByRole("button", { name: "Settings", exact: true }).tap();
    await expect(tools(p).getByRole("button", { name: /^Windows: Settings/ })).toBeVisible();
    await goTo(p, drawn);
    await expect(tools(p).getByRole("button", { name: /^Windows: (Schematic|3D)/ })).toBeVisible();
    await p.context().close();
  });
}

test("the first step: with no cell open, one picked in Files is what is seen", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })).newPage();
  await p.goto("/niulang/");
  await expect(p.locator(".phone-conn.conn-live")).toBeAttached({ timeout: 60_000 });
  await goTo(p, "Workspace and files");
  const side = p.getByRole("region", { name: "Workspace and files" });
  await side.getByRole("tab", { name: "Workspace", exact: true }).tap();
  await side.getByRole("combobox", { name: "Find a cell" }).fill("ECC83 enclosure");
  await p.locator('[role="listbox"][aria-label="Find a cell: matches"] [role="option"][data-value="ecc83-enclosure"]').tap();
  await expect(side).toBeVisible(); // adding it to the Workspace opens nothing
  await side.getByRole("treeitem", { name: /^ECC83 enclosure(,|$)/ }).first().tap();
  await expect(p.getByTestId("viewer").first()).toHaveAttribute("data-loaded", /^[1-9]/, { timeout: 60_000 });
  await expect(side).toBeHidden();
  await expect(tools(p).getByRole("button", { name: /^Windows: 3D, ECC83 enclosure/ })).toBeVisible();
  await p.context().close();
});

test("the talk lies over the drawing: the newest line in sight, the rest by scrolling, a question with its buttons, and touches go past them", async ({ browser }) => {
  test.setTimeout(150_000);
  const p = await open(browser, "zhinu", [390, 780]);
  await say(p, [{ kind: "user", text: "first" }, { kind: "text", text: "second" }, { kind: "tool", id: "t", name: "check_cell", args: {}, result: { text: "ok" } }, { kind: "text", text: `third ${"and more of it ".repeat(60)}` }]);
  const list = p.locator(".phone-foot .chat:not([hidden]) .chat-list");
  await expect(list.getByText("second")).toBeVisible();
  const lines = () => list.evaluate((e) => ({ high: e.clientHeight, all: e.scrollHeight, left: Math.round(e.scrollHeight - e.scrollTop - e.clientHeight) }));
  await expect.poll(lines).toMatchObject({ left: 0 });
  const long = list.locator("> *").filter({ hasText: /^third/ });
  // Low, however much is said; the end of the newest is what is seen, whole; a swipe brings what was before.
  const at = await lines();
  expect(at.high).toBeLessThanOrEqual(300);
  expect(at.all).toBeGreaterThan(at.high);
  await expect(list.getByText("first")).not.toBeInViewport();
  await list.evaluate((e) => { e.scrollTop = 0; });
  await expect(list.getByText("first")).toBeInViewport();
  // Who reads there is left there while an answer goes on; what they say themself brings the newest, and it stays there.
  await say(p, [{ kind: "text", text: "going on" }]);
  await expect(list.getByText("first")).toBeInViewport();
  await say(p, [{ kind: "user", text: "asked now" }]);
  await expect(list.getByText("asked now")).toBeInViewport();
  await say(p, [{ kind: "text", text: "newest" }]);
  await expect(list.getByText("newest")).toBeInViewport();
  await expect.poll(lines).toMatchObject({ left: 0 });
  await list.evaluate((e) => { e.scrollTop = 150; });
  // Beside the bubbles a finger scrolls the talk, and the drawing stays where it is; over the line it moves the drawing.
  const hits = async (y: number, x = 375) => p.evaluate(([x, y]) => { const e = document.elementFromPoint(x!, y!); return e?.matches("canvas") ? "drawing" : e?.closest(".chat-list") ? "talk" : e?.className; }, [x, y]);
  const view = () => drawing(p, "zhinu").getAttribute("data-view"), finger = await p.context().newCDPSession(p);
  const swipe = async (x: number, from: number, to: number) => {
    const at = (y: number) => [{ x, y, id: 0 }];
    await finger.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(from) });
    for (let i = 1; i <= 10; i++) await finger.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(from + ((to - from) * i) / 10) });
    await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await expect(long).toBeVisible();
  const place = (await list.boundingBox())!, stood = await view();
  expect(await hits(place.y + 60)).toBe("talk");
  await swipe(375, place.y + 60, place.y + 200);
  await expect(list.getByText("first")).toBeInViewport();
  expect(await view()).toBe(stood);
  await swipe(375, place.y - 200, place.y - 100);
  await expect.poll(view).not.toBe(stood);
  // A tap there opens nothing, nor does one on a bubble (below).
  await p.touchscreen.tap(375, place.y + 60);
  await expect(p.locator(".phone-chat-head")).toHaveCount(0);

  // The line itself: the button dragged up shows more, down less, the newest line stays in sight, and it is kept when the page loads again.
  const hide = p.getByRole("button", { name: "Hide chat" }), line = async () => (await hide.boundingBox())!;
  await list.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  const pull = async (by: number) => { const b = await line(), y = b.y + b.height / 2; await swipe(b.x + b.width / 2, y, y + by); };
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/talk-line-0.png` });
  await pull(-150);
  await expect.poll(async () => Math.abs((await lines()).high - (at.high + 150))).toBeLessThanOrEqual(3);
  await expect.poll(async () => (await lines()).left).toBeLessThanOrEqual(1);
  await expect(hide).toHaveAttribute("aria-pressed", "true"); // dragged, not pressed
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/talk-line-up.png` });
  await pull(-600);
  expect((await line()).y).toBeGreaterThanOrEqual(0);
  await pull(1000);
  await expect.poll(async () => (await lines()).high).toBeLessThanOrEqual(80);
  await expect.poll(async () => (await lines()).left).toBeLessThanOrEqual(1);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/talk-line-down.png` });
  const low = (await lines()).high;
  await hide.press("ArrowUp");
  await expect.poll(async () => (await lines()).high).toBeGreaterThan(low + 20);
  // Kept on this device (read back when the page loads: the test after this).
  expect(Number(await p.evaluate(() => localStorage.getItem("qixi-talk-height")))).toBeGreaterThan(10);
  // With the talk high and a long message under it, the box stays on the page.
  await pull(-600);
  const message = p.locator(".phone-foot").getByRole("textbox", { name: "Message" });
  // A line more each time, as it is typed: from some line on the talk gives way.
  for (let n = 2; n <= 40; n += 6) await message.fill("a long message ".repeat(n));
  await expect.poll(async () => { const b = (await message.boundingBox())!; return b.y + b.height; }).toBeLessThanOrEqual(780);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/talk-line-long-message.png` });
  await message.fill("");

  // With a tool in hand, the place beside the bubbles is the drawing's (here: left of their own first words).
  await list.evaluate((e) => { e.scrollTop = 0; });
  await (await menu(p, "Tools")).getByRole("button", { name: "Wire" }).first().tap();
  await expect.poll(async () => hits((await list.boundingBox())!.y + 20, 120)).toBe("drawing");
  await p.keyboard.press("Escape");
  await expect.poll(async () => hits((await list.boundingBox())!.y + 20, 120)).toBe("talk");

  await hide.tap();
  await expect(list.getByText("second")).toBeHidden();
  await say(p, [{ kind: "text", text: "fourth" }]);
  const show = p.getByRole("button", { name: /Show chat/ });
  await expect(show.getByRole("img", { name: "something new" })).toBeVisible();
  // A question is shown whatever is hidden, also over another room's talk, and its button is what a finger hits.
  await say(p, [{ kind: "permission", request: { id: "ask-1", tool: "Bash", title: "rm build.log", offers: ["allow", "deny"], at: new Date().toISOString() } }]);
  const go = p.locator('[data-permission="ask-1"]').getByRole("button").first();
  const hit = () => go.evaluate((e) => { const r = e.getBoundingClientRect(); return r.height >= 39.5 && e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); });
  await expect(go).toBeVisible();
  expect(await hit()).toBe(true);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/question.png` });
  await pick(p, "Which chat", "General");
  await expect(p.getByRole("button", { name: /^Windows: .*Chat: General/ })).toBeVisible();
  // Picking a chat brings up no keyboard.
  await expect(box(p)).toBeVisible();
  await expect(box(p)).not.toBeFocused();
  await expect(go).toBeVisible();
  expect(await hit()).toBe(true);
  await oneBox(p);
  // A tall one beside the room's talk: the two share the place and stand still.
  const heights = await go.evaluate(async (e) => {
    const card = e.closest<HTMLElement>("[data-permission]")!, seen = new Set<string>();
    card.style.minHeight = "50dvh";
    const long = [...document.querySelectorAll(".phone-foot .chat-list")].filter((l) => !l.contains(card)).map((l) => l.appendChild(Object.assign(document.createElement("div"), { className: "msg-error", style: "min-height: 100dvh" })));
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      if (i > 9) seen.add([...document.querySelectorAll(".phone-foot .chat-list")].map((l) => l.clientHeight).join(" "));
    }
    card.style.minHeight = "";
    for (const e of long) e.remove();
    return [...seen];
  });
  expect(heights.length, heights.join(", ")).toBe(1);
  expect(heights[0]!.split(" ").filter((h) => h !== "0")).toHaveLength(2);
  // A room whose list hasn't come yet has no name: it is not one's own AI for what others read.
  // (Taken away again at each picture until the page has drawn it: the list's answer gives the name back.)
  const unnamed = await p.evaluate(async (path) => {
    const { chatBar } = (await import(/* @vite-ignore */ path)) as { chatBar: { get(): { room?: string }; set(x: unknown): void } };
    const was = chatBar.get().room, says = () => document.querySelector(".phone-windows")!.getAttribute("aria-label");
    for (const end = performance.now() + 3000; !says()?.includes("Chat: Thread") && performance.now() < end;) {
      chatBar.set({ room: "" });
      await new Promise((r) => requestAnimationFrame(r));
    }
    const said = says();
    chatBar.set({ room: was });
    return said;
  }, `/@fs${resolve(import.meta.dirname, "../../..")}/packages/workbench/src/chat/chat-bar.ts`);
  expect(unnamed).toContain("Chat: Thread");
  // Also in the Chat window while that shows a room.
  await goTo(p, "Chat");
  await expect(go).toBeVisible();
  expect(await hit()).toBe(true);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/question-room.png` });
  await goTo(p, "Schematic");
  await pick(p, "Which chat", "Only me");
  // A press in the first half second after a question came up was meant for what was there before. (Both in the page's own time.)
  const pressed = await p.evaluate(async ([path, request]) => {
    const { chatStore } = await import(/* @vite-ignore */ path as string);
    chatStore.set([...chatStore.items, { kind: "permission", request }]);
    const card = () => document.querySelector('.phone-foot [data-permission="ask-2"]'), button = () => card()!.querySelector("button")!;
    while (!card()) await new Promise((r) => setTimeout(r, 5));
    // React takes clicks one after the other; what a click did shows as the button being busy, or the error of an unknown question.
    const did = async () => { let busy = false; const mo = new MutationObserver(() => (busy = true)); mo.observe(card()!, { attributes: true, childList: true, subtree: true }); button().click(); await new Promise((r) => setTimeout(r, 60)); mo.disconnect(); return busy; };
    const early = await did();
    await new Promise((r) => setTimeout(r, 700));
    return { early, later: await did() };
  }, ["/src/chat-host.ts", { id: "ask-2", tool: "Bash", title: "ls", offers: ["allow", "deny"], at: new Date().toISOString() }] as const);
  expect(pressed).toEqual({ early: false, later: true });

  // Which AI answers is in Your account, behind the ☰ (Ben, 2026-12-30).
  await yourAis(p);
  await expect(p.getByRole("region", { name: "Your AIs" })).toBeInViewport();
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/which-ai.png` });
  await goTo(p, "Schematic");

  // Tasks is a list in the Chat window, with its count; another window is back at the line to write in.
  await goTo(p, "Chat");
  await p.locator(".phone-chat-head").getByRole("button", { name: /^Tasks: \d+ open, \d+ to check/ }).tap();
  await expect(p.locator('[data-testid="tasks"]')).toBeVisible();
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/tasks.png` });
  await goTo(p, "Schematic");
  await expect(p.getByRole("button", { name: /^Windows: Schematic(?!.*Chat:)/ })).toBeVisible();
  await oneBox(p);

  // A tap on a bubble opens nothing (Ben, 2026-12-30: one by accident took people away from their window). The windows' list opens all of it, with what was typed.
  await box(p).fill("half a sent");
  await list.getByText("fourth").tap();
  await p.waitForTimeout(500);
  await expect(p.locator(".phone-chat-head")).toHaveCount(0);
  await expect(tools(p).getByRole("button", { name: /^Windows: Schematic/ })).toBeVisible();
  await goTo(p, "Chat");
  await expect(p.locator(".phone-chat-head")).toBeVisible();
  await expect(list.getByText("first")).toBeVisible();
  await expect(box(p)).toHaveValue("half a sent");
  await p.context().close();
});

test("the talk hidden: what was seen before the page loaded again isn't new, what came since is, and one's own words never are", async ({ browser }) => {
  test.setTimeout(90_000);
  const p = await open(browser, "zhinu", [390, 780]), hide = p.getByRole("button", { name: "Hide chat" }), dot = p.locator(".phone-foot").getByRole("img", { name: "something new" });
  const words = (...l: string[]) => l.map((text, i) => ({ kind: i ? "text" : "user", text }));
  await say(p, words("first", "second"));
  await expect(hide).toBeVisible();
  await p.waitForTimeout(500);
  await hide.tap();
  await p.reload();
  await expect(tools(p)).toBeVisible({ timeout: 30_000 });
  // Hidden before its messages come, as when the app loads itself again (what this test says is on no server: said again here).
  await p.evaluate(async (path) => ((await import(/* @vite-ignore */ path)) as { phoneSide: { set(x: object): void } }).phoneSide.set({ tucked: true }), `/@fs${resolve(import.meta.dirname, "../../../packages/workbench/src/shell/phone-side.ts")}`);
  await say(p, words("first", "second"));
  await expect(p.getByRole("button", { name: "Show chat" })).toBeVisible();
  await p.waitForTimeout(1500);
  await expect(dot).toHaveCount(0);
  await say(p, [{ kind: "user", text: "mine" }]);
  await p.waitForTimeout(700);
  await expect(dot).toHaveCount(0);
  await say(p, [{ kind: "text", text: "an answer" }]);
  await expect(dot).toHaveCount(1);
  await expect(p.getByRole("button", { name: /^Show chat/ }).getByRole("img", { name: "something new" })).toBeVisible();
  await p.getByRole("button", { name: /^Show chat/ }).tap();
  await expect(dot).toHaveCount(0);
  await p.context().close();
});

test("something new in another room: one dot on the chat's button, and the dots lead to the room", async ({ browser }) => {
  test.setTimeout(90_000);
  const p = await open(browser, "zhinu", [360, 640]), foot = p.locator(".phone-foot");
  await say(p, [{ kind: "user", text: "asked" }, { kind: "text", text: "answered" }]);
  const show = p.getByRole("button", { name: /^(Show|Hide) chat/ }), dot = (b: Locator) => b.getByRole("img", { name: "something new" });
  await expect(show).toHaveText("Hide chat");
  await expect(dot(show)).toHaveCount(0);
  const george = await connectSession(`ws://127.0.0.1:${process.env.QIXI_E2E_PORT ?? 5208}/rpc`, { id: "George", kind: "human" }, WebSocket as never);
  const title = `Which LED ${Date.now().toString(36)}?`, { id } = await george.call("rooms.start", { title });
  await george.call("rooms.write", { room: id, text: "Red or green?" });
  // With the chat shown, and hidden; no words of its own beside it.
  await expect(dot(show)).toBeVisible({ timeout: 20_000 });
  await expect(foot.locator(".phone-talk").getByRole("button")).toHaveCount(1);
  await expect(foot).not.toContainText("New in");
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/chat-dot.png` });
  await show.tap();
  await expect(show).toHaveText("Show chat");
  await expect(dot(show)).toBeVisible();
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/chat-dot-hidden.png` });
  // The Chat: its list's button, then Shared, then the room.
  await goTo(p, "Chat");
  const chats = p.getByRole("button", { name: "Chats", exact: true });
  await expect(dot(chats)).toBeInViewport();
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/chat-dot-window.png` });
  await chats.tap();
  const shared = p.getByRole("button", { name: /^Shared/ }), row = p.getByTestId("room-list").locator(".chat-chats-row", { hasText: title });
  await expect(dot(shared)).toBeInViewport();
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/chat-dot-list.png` });
  await shared.tap();
  await expect(row.getByRole("img", { name: /^\d+ new$/ })).toBeInViewport();
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/chat-dot-room.png` });
  await row.getByRole("button").first().tap();
  await expect(p.getByText("Red or green?").first()).toBeVisible();
  await expect(row.getByRole("img", { name: /new$/ })).toHaveCount(0);
  george.close();
  await p.context().close();
});

test("a short talk: beside it the finger is the drawing's, a pull never makes it low, and the line is there again after loading", async ({ browser }) => {
  const p = await open(browser, "zhinu", [390, 780]);
  await say(p, [{ kind: "user", text: "asked" }, { kind: "text", text: "short" }]);
  const list = p.locator(".phone-foot .chat:not([hidden]) .chat-list"), hide = p.getByRole("button", { name: "Hide chat" });
  await expect(list.getByText("short")).toBeVisible();
  const beside = async () => { const b = (await list.boundingBox())!; return p.evaluate(([x, y]) => !!document.elementFromPoint(x!, y!)?.closest(".chat-list"), [375, b.y + b.height - 12]); };
  await expect.poll(beside).toBe(false);
  await hide.press("ArrowUp"); // 36 % by the styles, 5 more
  const kept = async () => Number(await p.evaluate(() => localStorage.getItem("qixi-talk-height")));
  expect(await kept()).toBeCloseTo(41, 0);
  await p.reload();
  await expect(p.locator(".phone-foot")).toHaveAttribute("style", /--talk: calc\(.*0\.41/, { timeout: 60_000 });
  // The chat that was kept comes a moment later and takes the place of what is there: said until it stays.
  await expect(async () => {
    if (!(await list.getByText(/^much/).count())) await say(p, [{ kind: "user", text: "more" }, { kind: "text", text: "much ".repeat(400) }]);
    expect(await beside()).toBe(true);
  }).toPass({ timeout: 30_000 });
  // Drawing, all beside the bubbles is the drawing's again.
  await tools(p).getByRole("button", { name: "Draw", exact: true }).tap();
  await expect.poll(beside).toBe(false);
  await p.context().close();
});

test("a pin found on a phone is shown where it was looked for: no other window comes to the front", async ({ browser }) => {
  const p = await open(browser, "zhinu", [390, 780]);
  await p.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-find")));
  const box = p.getByLabel("Find a part, pin or net");
  await box.first().fill("R1.1");
  await box.first().press("Enter");
  await p.waitForTimeout(1500); // the layout used to come after half a second
  await expect(tools(p).getByRole("button", { name: /^Windows: Schematic/ })).toBeVisible();
  await expect(drawing(p, "zhinu")).toBeVisible();
  await p.context().close();
});

test("leaving Draw puts nothing in the chat; Add to chat does", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await open(browser, "zhinu", [390, 780]), finger = await p.context().newCDPSession(p);
  await tools(p).getByRole("button", { name: "Draw", exact: true }).tap();
  const at = (i: number) => [{ x: 120 + 12 * i, y: 200 + 4 * i, id: 0 }];
  await finger.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  for (let i = 1; i <= 8; i++) await finger.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i) });
  await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await p.waitForTimeout(400);
  // Text, pressed again, is let go: the pen is in hand, and the button has only its colour.
  const ink = p.getByRole("toolbar", { name: "Ink" }), hand = ink.getByRole("button", { name: /shapes, text and more/ }), words = p.getByRole("group", { name: "Colours, shapes and more" }).getByRole("button", { name: "Text", exact: true });
  await hand.tap();
  await words.tap();
  await expect(hand).toHaveText(/^Text/);
  await hand.tap();
  await words.tap();
  await expect(hand).not.toHaveText(/Text/);
  await expect(ink.getByRole("button", { name: "Pen", exact: true })).toHaveAttribute("aria-pressed", "true");
  const add = p.locator(".phone-foot").getByRole("button", { name: "Add to chat", exact: true }), waits = p.getByLabel("Attached to your next message");
  await expect(add).toBeInViewport({ ratio: 1 });
  await fits(p);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/drawing.png` });
  // The drawing stays on the sheet, where somebody else sees it too; the chat gets nothing.
  await tools(p).getByRole("button", { name: "Draw", exact: true }).tap();
  await expect(add).toHaveCount(0);
  await p.waitForTimeout(1500);
  await expect(waits).toHaveCount(0);
  await tools(p).getByRole("button", { name: "Draw", exact: true }).tap();
  await add.tap();
  await expect(add).toHaveCount(0);
  await tools(p).getByRole("button", { name: "Draw", exact: true }).tap();
  await expect(waits.locator("figure")).toHaveCount(1, { timeout: 15_000 });
  await expect(p.locator(".phone-foot").getByRole("button", { name: "Send" })).toBeEnabled();
  await fits(p);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/drawn.png` });
  // In the Chat window too the picture leaves the box and Send where a finger can press them.
  await goTo(p, "Chat");
  await expect(waits.locator("figure")).toBeInViewport();
  expect((await waits.boundingBox())!.height).toBeLessThan(200);
  await expect(p.locator(".phone-foot").getByRole("button", { name: "Send" })).toBeInViewport({ ratio: 1 });
  await expect(box(p)).toBeInViewport({ ratio: 1 });
  await waits.getByRole("button", { name: "Remove attachment" }).tap();
  await expect(waits).toHaveCount(0);
  await p.context().close();
});

test("drawing over the layout: no hint lines in the way, and Undo says nothing", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await open(browser, "zhinu", [390, 780]), finger = await p.context().newCDPSession(p);
  await goTo(p, "Layout");
  await expect(p.locator(".board-start")).toBeVisible();
  await tools(p).getByRole("button", { name: "Draw", exact: true }).tap();
  await expect(p.locator(".board-start, .board-status").filter({ visible: true })).toHaveCount(0);
  const at = (i: number) => [{ x: 120 + 12 * i, y: 200 + 4 * i, id: 0 }];
  await finger.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  for (let i = 1; i <= 8; i++) await finger.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i) });
  await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await p.waitForTimeout(800);
  await tools(p).getByRole("button", { name: "Undo ink" }).tap();
  await p.waitForTimeout(800);
  await expect(p.locator(".toast")).toHaveCount(0);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/layout-undone.png` });
  await tools(p).getByRole("button", { name: "Draw", exact: true }).tap();
  await expect(p.locator(".board-start")).toBeVisible();
  await p.context().close();
});

test("R1 picked: the button says so, and has what can be done with it; Wire shows as the tool in hand", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await open(browser, "zhinu", [390, 780]);
  // The sheet is fitted once more just after it opens: tap where R1 is once the view stands still.
  const view = () => drawing(p, "zhinu").getAttribute("data-view");
  await expect(async () => {
    const was = await view();
    await p.waitForTimeout(500);
    expect(await view()).toBe(was);
  }).toPass({ timeout: 20_000 });
  const v = JSON.parse((await view())!) as { scale: number; ox: number; oy: number };
  await p.touchscreen.tap(100 * v.scale + v.ox, 80 * v.scale + v.oy); // R1 is at 100, 80 mm
  const part = tools(p).getByRole("button", { name: "Tools: R1" });
  await expect(part).toBeVisible();
  const rows = await menu(p, "Tools");
  for (const name of ["Value", "Rotate", "Delete", "Let go"]) await expect(rows.getByRole("button", { name, exact: true })).toBeVisible();
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/picked.png` });
  // Pressed more than once in a row: the menu stays for it.
  for (const name of ["Rotate", "Rotate", "Undo", "Undo"]) await rows.getByRole("button", { name, exact: true }).tap();
  await expect(part).toHaveAttribute("aria-expanded", "true");
  await rows.getByRole("button", { name: "Value", exact: true }).tap();
  await expect(p.locator(".panel input:focus")).toHaveValue("10k");
  await fits(p);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/value.png` });
  await (await menu(p, "Tools")).getByRole("button", { name: "Let go" }).tap();
  await expect(tools(p).getByRole("button", { name: "Tools: Select" })).toBeVisible();
  await expect(tools(p).getByRole("button", { name: "Tools: Select" })).toHaveAttribute("aria-expanded", "false");
  await (await menu(p, "Tools")).getByRole("button", { name: "Wire", exact: true }).tap();
  await expect(tools(p).getByRole("button", { name: "Tools: Wire" })).toBeVisible();
  // The menu is gone from the sheet, or it would take the wire's taps.
  await expect(tools(p).getByRole("button", { name: "Tools: Wire" })).toHaveAttribute("aria-expanded", "false");
  await p.context().close();
});

test("Computer layout and back, by the person's own choice, kept over a reload", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await open(browser, "zhinu", [820, 1180]);
  await box(p).fill("not sent yet");
  await computerLayout(p);
  await expect(p.locator("header.bar")).toBeVisible();
  await expect(p.locator(".phone-foot")).toHaveCount(0);
  await expect(p.locator(".dv-tab", { hasText: "Schematic" })).toBeVisible();
  // The chat is a window again, with what was typed.
  await expect(box(p)).toHaveValue("not sent yet");
  await box(p).fill("");
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/tablet-computer.png` });
  await p.reload();
  await ready(p, "zhinu");
  await p.getByRole("button", { name: "Phone layout" }).tap();
  await expect(tools(p)).toBeVisible();
  await expect(p.locator("header.bar")).toHaveCount(0);
  await oneBox(p);
  await p.context().close();
});

test("1280x800 with a mouse: the bar, the titles and the windows as they were; a small window and back leaves them so", async ({ browser }) => {
  test.setTimeout(150_000);
  const p = await open(browser, "zhinu", [1280, 800], { touch: false });
  await slow(p);
  const windows = () => p.locator(".dv-groupview").evaluateAll((l) => l.map((g) => { const r = g.getBoundingClientRect(); return { title: g.querySelector(".dv-tab")?.textContent?.trim(), x: Math.round(r.x / 4), y: Math.round(r.y / 4), w: Math.round(r.width / 4) }; }).sort((a, b) => a.x - b.x));
  await expect(p.locator(".chat")).toBeVisible();
  await expect(p.locator(".phone-foot")).toHaveCount(0);
  expect((await p.locator(".bar-left > button").allTextContents()).map((t) => t.trim())).toEqual(["Files", "七夕 Qixi", "Schematic", "Layout", "3D", "Draw", "Simulate", "Lab", "Plot", "Library"]);
  expect(await p.locator(".bar-right > button").evaluateAll((l) => l.map((b) => b.textContent!.trim()).slice(0, 2))).toEqual(["Settings", "Chat"]);
  await expect(p.getByLabel("Theme")).toBeVisible();
  await expect(p.locator(".schematic .win-bar")).toBeVisible();
  await expect(p.locator(".schematic .key-strip > *").first()).toHaveText("Schematic:");
  await p.waitForTimeout(1500);
  const was = await windows();
  expect(was.length).toBe(3);
  await box(p).fill("on its way");
  await p.setViewportSize({ width: 600, height: 800 });
  await expect(tools(p)).toBeVisible();
  await expect(box(p)).toHaveValue("on its way");
  await expect.poll(() => p.locator(".dv-groupview").count()).toBe(1);
  await p.setViewportSize({ width: 1280, height: 800 });
  await expect(p.locator("header.bar")).toBeVisible();
  // The same windows in the same places, their widths within 8 px (the gaps between them come back a moment later).
  const near = async () => { const now = await windows(); return now.length === was.length && now.every((w, i) => w.title === was[i]!.title && w.y === was[i]!.y && Math.abs(w.x - was[i]!.x) <= 2 && Math.abs(w.w - was[i]!.w) <= 2) ? "as they were" : JSON.stringify(now); };
  await expect.poll(near).toBe("as they were");
  await expect(box(p)).toHaveValue("on its way");
  await p.context().close();
});

/** QIXI_E2E_SLOW=5: the page as on a computer five times slower, to see what only happens there. */
async function slow(p: Page) {
  const rate = Number(process.env["QIXI_E2E_SLOW"] ?? 0);
  if (rate > 1) await (await p.context().newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate });
}
/** The windows' titles and widths in px, left to right. */
const wide = (p: Page) => p.locator(".dv-groupview").evaluateAll((l) => l.map((g) => ({ title: [...g.querySelectorAll(".dv-tab")].map((t) => t.textContent!.trim()).join(" + "), x: g.getBoundingClientRect().x, w: Math.round(g.getBoundingClientRect().width) })).sort((a, b) => a.x - b.x).map(({ title, w }) => ({ title, w })));
/** As before, and still so when everything has come to rest. Within 10 px: a page starts with Files and Chat at 216 and 354, and Zhinü's width keeper makes them its 220 and 360 at some point, the schematic 9 px less. */
async function widthsAre(p: Page, was: { title: string; w: number }[]) {
  const near = async () => { const now = await wide(p); return now.length === was.length && now.every((w, i) => w.title === was[i]!.title && Math.abs(w.w - was[i]!.w) <= 10) ? "as they were" : JSON.stringify({ was, now }); };
  await expect.poll(near).toBe("as they were");
  await p.waitForTimeout(1000);
  expect(await near()).toBe("as they were");
}
async function laptop(browser: Browser): Promise<Page> {
  const p = await open(browser, "zhinu", [1280, 800], { touch: false });
  await slow(p);
  await expect(p.locator(".chat")).toBeVisible();
  await p.waitForTimeout(1500);
  return p;
}
const narrower = async (p: Page, widths: readonly number[]) => {
  for (const width of widths) {
    await p.setViewportSize({ width, height: 800 });
    await p.waitForTimeout(500); // squeezed and folded at each width
  }
};

test("a browser window made narrow bit by bit and wide again: each window has the width the person gave it", async ({ browser }) => {
  test.setTimeout(150_000);
  const p = await laptop(browser);
  // Files made 90 px wider by hand.
  const first = (await wide(p))[0]!.w, sash = await p.locator(".dv-sash").evaluateAll((l) => l.map((e) => e.getBoundingClientRect()).filter((r) => r.height > 300).map((r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })).sort((a, b) => a.x - b.x)[0]!);
  await p.mouse.move(sash.x, sash.y);
  await p.mouse.down();
  await p.mouse.move(sash.x + 90, sash.y, { steps: 6 });
  await p.mouse.up();
  await expect.poll(async () => (await wide(p))[0]!.w).toBeGreaterThan(first + 70);
  const was = await wide(p);
  expect(was).toHaveLength(3);
  // As far as the phone's layout, and back at once or bit by bit.
  await narrower(p, [900, 720, 600, 1280]);
  await widthsAre(p, was);
  await narrower(p, [900, 720, 600, 720, 900, 1280]);
  await widthsAre(p, was);
  // Not as far: one window is folded into another at 720 and comes out again.
  await narrower(p, [900, 720]);
  expect(await wide(p)).toHaveLength(2);
  await narrower(p, [1280]);
  await widthsAre(p, was);
  await p.context().close();
});

test("the page is wide again before the dock is: no window is folded for it, and each has its width", async ({ browser }) => {
  test.setTimeout(150_000);
  const p = await laptop(browser), was = await wide(p);
  await narrower(p, [600, 1280]);
  // On a busy computer the dock hears of the small size once more after the page is wide; done here by hand. Nothing tells it
  // of the right one then: it has to look.
  await p.evaluate(async () => {
    const url = performance.getEntriesByType("resource").map((r) => r.name).find((n) => /\/phone-dock\.ts/.test(n))!;
    const { phoneDock } = await import(/* @vite-ignore */ url);
    phoneDock.api().layout(600, 732, true);
  });
  await widthsAre(p, was);
  await p.context().close();
});

test("windows changed on a phone, and on a tablet with the computer's layout, leave the computer's arrangement alone", async ({ browser }) => {
  test.setTimeout(180_000);
  // The windows, by name alone: who reads the chat is said beside its name ("only you") as soon as somebody else has come to this server, as in a test before.
  const titles = (p: Page) => p.locator(".dv-groupview .dv-tab").evaluateAll((l) => l.map((t) => {
    const c = t.cloneNode(true) as HTMLElement;
    c.querySelector(".chat-tab-where")?.remove();
    return c.textContent!.trim();
  }).sort());
  const computer = await open(browser, "zhinu", [1280, 800], { touch: false, memory: true });
  await expect(computer.locator(".chat")).toBeVisible();
  // Away, also where a run before left the arrangement without it.
  const files = computer.locator(".bar-left").getByRole("button", { name: "Files" });
  if (await files.getAttribute("aria-pressed") === "true") await files.click();
  await expect.poll(() => titles(computer)).toEqual(["Schematic", "☰Chat"]);
  await computer.waitForTimeout(3000); // the arrangement is kept a moment after the last change
  await computer.context().close();

  const p = await open(browser, "zhinu", [820, 1180], { memory: true });
  await (await menu(p, "Windows")).getByRole("button", { name: "Plot", exact: true }).tap();
  await expect(tools(p).getByRole("button", { name: /^Windows: Plot/ })).toBeVisible();
  await p.waitForTimeout(3000);
  await computerLayout(p);
  await expect(p.locator("header.bar")).toBeVisible();
  await p.locator(".bar-right").getByRole("button", { name: "Chat", exact: true }).tap();
  await p.waitForTimeout(3000);
  await p.context().close();

  const again = await open(browser, "zhinu", [1280, 800], { touch: false, memory: true });
  await expect.poll(() => titles(again)).toEqual(["Schematic", "☰Chat"]);
  await again.context().close();
});

test("one window at a time: the one before is found again as it was left, also with Back", async ({ browser }) => {
  test.setTimeout(150_000);
  const p = await open(browser, "zhinu", [390, 780]), name = (n: string) => expect(tools(p).getByRole("button", { name: new RegExp(`^Windows: ${n}`) })).toBeVisible();
  const at = () => p.evaluate(() => (history.state as { qixiPhone?: { at: string } } | null)?.qixiPhone?.at);
  await (await menu(p, "Tools")).getByRole("button", { name: "Wire", exact: true }).tap();
  await goTo(p, "Library");
  // What was typed in a window is there when it is seen again.
  await p.getByRole("searchbox").or(p.getByRole("textbox", { name: /search/i })).filter({ visible: true }).first().fill("resist");
  await expect.poll(at).toBe("library");
  await (await menu(p, "Windows")).getByRole("button", { name: "Simulate", exact: true }).tap(); // its title says Simulation
  await expect.poll(at).toBe("simulate");
  // The Chat over it: what is under it can't be seen or pressed, and a tap on the window's name shows it.
  await goTo(p, "Chat");
  await expect.poll(at).toBe("chat");
  await expect(p.locator(".dock .viewer, .dock input").filter({ visible: true })).toHaveCount(0);
  await expect(tools(p).getByRole("button", { name: /^Tools:/ })).toHaveCount(0);
  const marked = (await menu(p, "Windows")).locator('[aria-pressed="true"]');
  expect(await marked.allTextContents()).toEqual(["Chat", "Auto", "Auto"]);
  await p.goBack();
  await name("Simul");
  await p.goBack();
  await name("Library");
  await expect(p.locator(".dock input").filter({ visible: true }).first()).toHaveValue("resist");
  await p.goBack();
  await name("Schematic");
  await expect(tools(p).getByRole("button", { name: "Tools: Wire" })).toBeVisible();
  await p.goForward();
  await name("Library");
  // Every window takes ink, the Chat and Workspace and files too (Ben, 2026-12-31), and it stays there.
  const finger = await p.context().newCDPSession(p), draw = tools(p).getByRole("button", { name: "Draw", exact: true });
  for (const [window, id] of [["Chat", "chat"], ["Workspace and files", "explorer"]] as const) {
    await goTo(p, window);
    await draw.tap();
    await expect(p.getByRole("toolbar", { name: "Ink" })).toBeVisible();
    await p.waitForTimeout(400);
    const at = (i: number) => [{ x: 120 + 12 * i, y: 260 + 6 * i, id: 0 }];
    await finger.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
    for (let i = 1; i <= 8; i++) await finger.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i) });
    await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(p.locator(".phone-foot").getByRole("button", { name: "Add to chat", exact: true })).toBeInViewport({ ratio: 1 });
    await fits(p);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/draw-${id}.png` });
    await p.waitForTimeout(400); // Chrome makes no click of a tap that comes right after a quick stroke
    await draw.tap();
    await expect(p.getByRole("toolbar", { name: "Ink" })).toBeHidden();
    await expect(tools(p).getByRole("button", { name: new RegExp(`^Windows: ${window}`) })).toBeVisible();
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/drawn-${id}.png` });
    // Seen in its own window, and in no other.
    const inked = () => p.locator(".uink-passive").evaluateAll((l) => (l as HTMLCanvasElement[]).some((c) => c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 0)));
    await expect.poll(inked).toBe(true);
    await goTo(p, "Schematic");
    await expect.poll(inked).toBe(false);
    await goTo(p, window);
    await expect.poll(inked).toBe(true);
  }
  await p.context().close();
});

test("Layout, 3D and Schematic are the open cell's, not those of the cell looked at before", async ({ browser }) => {
  test.setTimeout(180_000);
  const p = await open(browser, "zhinu", [390, 780]);
  const at = (cell: string) => expect(p.locator(`.app${byCell("data-design", `fixture/${cell}`)}`)).toBeVisible({ timeout: 30_000 }); // another spec may have edited it: its own id then
  const cell = (id: string) => p.evaluate((detail) => window.dispatchEvent(new CustomEvent("zhinu-open-cell", { detail })), `fixture/${id}`); // a tap on its row in the Workspace
  const show = async (name: string, says: RegExp) => {
    await (await menu(p, "Windows")).getByRole("button", { name, exact: true }).tap();
    await expect(tools(p).getByRole("button", { name: says })).toBeVisible();
  };
  await show("Layout", /^Windows: Layout, rc_filter/);
  await show("3D", /^Windows: 3D/);
  // A 3D window on a cell of its own, as picked in its title.
  await p.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-3d", { detail: { cell: "fixture/rc_filter" } })));
  await cell("buses");
  await at("buses");
  for (const [name, says] of [["Layout", /^Windows: Layout, buses/], ["3D", /^Windows: 3D/], ["Schematic", /^Windows: Schematic, buses/], ["Layout", /^Windows: Layout, buses/]] as const) {
    await show(name, says);
    await p.waitForTimeout(400); // the page follows the window in front a moment later
    await at("buses");
  }
  await cell("rc_filter");
  await at("rc_filter");
  await show("Layout", /^Windows: Layout, rc_filter/);
  await p.waitForTimeout(400);
  await at("rc_filter");
  await p.context().close();
});

test("Place puts a part in the open cell alone, though another cell's schematic is kept behind it", async ({ browser }) => {
  test.setTimeout(150_000);
  const ben: Actor = { id: "Ben", kind: "human" }, stamp = Date.now().toString(36);
  const cells = await Promise.all(["a", "b"].map(async (n) => {
    const c = await connectSession(`ws://127.0.0.1:${process.env.QIXI_E2E_PORT ?? 5208}/rpc`, ben, WebSocket as never);
    const { designId } = await c.call("cell.create", { name: `place ${n} ${stamp}` });
    return { c, designId, parts: async () => Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).length };
  }));
  const [a, b] = cells as [typeof cells[number], typeof cells[number]];
  const p = await open(browser, "zhinu", [390, 780]);
  const show = async (id: string) => {
    await p.evaluate((detail) => window.dispatchEvent(new CustomEvent("zhinu-open-cell", { detail })), id);
    await expect(p.locator(`.app[data-design="${id}"]`)).toBeVisible({ timeout: 30_000 });
    await expect(sheetOf(id)).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
  };
  const sheetOf = (id: string) => p.locator(`.schematic[data-cell="${id}"] canvas.viewer`).filter({ visible: true });
  const tapOn = async (id: string) => {
    const r = (await sheetOf(id).boundingBox())!;
    await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 3);
  };
  await show(a.designId);
  await show(b.designId);
  await goTo(p, "Library");
  const lib = p.getByLabel("Library view"), col = (n: string) => lib.getByLabel(n, { exact: true });
  await col("Library").locator('[data-library="generic"]').tap();
  await col("Category").locator('[data-kind="resistor"]').tap();
  await col("Cell").locator('[data-cell="R"]').tap();
  await lib.getByRole("button", { name: "Place with these inputs", exact: true }).tap();
  await expect(tools(p).getByRole("button", { name: /^Windows: Schematic/ })).toBeVisible();
  await tapOn(b.designId);
  await expect.poll(b.parts).toBe(1);
  await show(a.designId);
  await tapOn(a.designId);
  await p.waitForTimeout(1000); // a part would be there by then: B's was
  expect(await a.parts()).toBe(0);
  for (const { c } of cells) c.close();
  await p.context().close();
});

test("the Chat stays when the open cell gets its own id by its first edit", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })).newPage();
  await p.goto("/?design=fixture%2Flabel_on_wire"); // no other spec here edits it
  await ready(p, "zhinu");
  await expect(p.locator('.app[data-design="fixture/label_on_wire"]')).toBeVisible();
  await goTo(p, "Chat");
  // Half a message and a picture wait, and the edit comes while more is typed.
  await p.getByLabel("Attach images or PDFs").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAAMElEQVR4nO3NQQkAAAgEsItkBCMa2RKCn8H+S0+9iFgsFovFYrFYLBaLxWKxWHxnAe1QQFstVmEfAAAAAElFTkSuQmCC", "base64") });
  const waits = p.getByLabel("Attached to your next message").locator("figure");
  await expect(waits).toHaveCount(1);
  const words = "Which screw is this, and does it hold the arm of the lamp? ";
  const c = await connectSession(`ws://127.0.0.1:${process.env.QIXI_E2E_PORT ?? 5208}/rpc`, { id: "Ben", kind: "human" }, WebSocket as never);
  await c.call("cell.open", { id: "fixture/label_on_wire" });
  const sheet = (await c.call("state.get", {}))!.project;
  await box(p).tap();
  const typing = p.keyboard.type(words.repeat(3), { delay: 40 });
  await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: Object.values(sheet.sheets).flatMap((d) => d.symbols)[0]!.uuid, name: "Description", value: "edited" } } });
  await expect(p.locator('.app[data-design="label_on_wire"]')).toBeVisible({ timeout: 30_000 });
  await typing;
  await p.waitForTimeout(700);
  await expect(tools(p).getByRole("button", { name: /^Windows: Chat/ })).toBeVisible();
  await expect(box(p)).toHaveValue(words.repeat(3));
  await expect(waits).toHaveCount(1);
  c.close();
  await p.context().close();
});

test("the Chat stays when a pull brings the cell of the KiCad file that is open", async ({ browser }) => {
  test.setTimeout(120_000);
  const c = await connectSession(`ws://127.0.0.1:${process.env.QIXI_E2E_PORT ?? 5208}/rpc`, { id: "Mei", kind: "human" }, WebSocket as never);
  await c.call("cell.create", { name: "pull-source", project: "pulls" });
  const kb = (await c.call("files.list", {})).workspace!, from = resolve(kb, "projects/pulls/pull-source.cell");
  await expect.poll(() => existsSync(resolve(from, "README.md"))).toBe(true);
  const p = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })).newPage();
  await p.goto("/?design=fixture%2Fno_connect_names"); // no other spec here opens it
  await ready(p, "zhinu");
  await goTo(p, "Chat");
  await box(p).fill("half a message");
  // As the server's own test does it (pulled.test.ts): a cell's folder that says it was made from this file.
  const to = resolve(kb, "projects/pulls/pulled-in.cell"), made = resolve(kb, "projects/pulled-in.part");
  cpSync(from, made, { recursive: true });
  const readme = resolve(made, "README.md");
  writeFileSync(readme, readFileSync(readme, "utf8").replace("id: pull-source", `id: pulled-in\nimportedFrom: ${JSON.stringify({ id: "fixture/no_connect_names" })}`));
  renameSync(made, to);
  await expect(p.locator('.app[data-design="pulled-in"]')).toBeVisible({ timeout: 30_000 });
  await p.waitForTimeout(700);
  await expect(tools(p).getByRole("button", { name: /^Windows: Chat/ })).toBeVisible();
  await expect(box(p)).toHaveValue("half a message");
  c.close();
  await p.context().close();
});

test("another cell opened from outside closes the Chat: the person sees it", async ({ browser }) => {
  test.setTimeout(90_000);
  const p = await open(browser, "zhinu", [390, 780]);
  await goTo(p, "Chat");
  const bot = await connectSession(`ws://127.0.0.1:${process.env.QIXI_E2E_PORT ?? 5208}/rpc`, { kind: "agent", id: "e2e-opens", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" }, WebSocket as never);
  await bot.call("cell.open", { id: "fixture/buses" });
  await expect(p.locator(`.app${byCell("data-design", "fixture/buses")}`)).toBeVisible({ timeout: 30_000 });
  await expect(tools(p).getByRole("button", { name: /^Windows: Schematic/ })).toBeVisible();
  await expect(p.locator(".phone-chat-head")).toHaveCount(0);
  bot.close();
  await p.context().close();
});

test("Plot's Measure says what to do where it is seen, and two touches measure", async ({ browser }) => {
  test.setTimeout(120_000);
  const c = await connectSession(`ws://127.0.0.1:${process.env.QIXI_E2E_PORT ?? 5208}/rpc`, { id: "Ben", kind: "human" }, WebSocket as never);
  const kb = await c.call("files.list", {}).then((l) => l.workspace!), dir = resolve(kb, "projects/phone-plot");
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, "ramp.csv"), ["time (s),V(/OUT) [V]", ...Array.from({ length: 21 }, (_, i) => `${i * 1e-3},${i * 0.1}`)].join("\n") + "\n");
  const p = await open(browser, "zhinu", [390, 780]);
  await p.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "plot", kbFile: "projects/phone-plot/ramp.csv", title: "ramp.csv" } })));
  const over = p.locator(".plot-panel .u-over").first();
  await expect(over).toBeVisible({ timeout: 30_000 });
  await (await menu(p, "Tools")).getByRole("button", { name: /^Measure/ }).tap();
  const hint = p.locator(".plot-hint");
  await expect(hint.getByRole("status")).toHaveText("Touch a point, then a second one");
  await expect(hint).toBeInViewport({ ratio: 1 });
  await expect(tools(p).getByRole("button", { name: /^Tools:/ })).toHaveAttribute("aria-expanded", "false");
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/plot-measure.png` });
  const r = (await over.boundingBox())!, on = (part: number) => p.touchscreen.tap(r.x + r.width * part, r.y + r.height * (1 - part));
  // Too far from the trace: said, and nothing is begun. (Bottom right; the ramp ends top right.)
  await p.touchscreen.tap(r.x + r.width * 0.9, r.y + r.height * 0.9);
  await expect(p.getByText("No point there: touch nearer to a trace")).toBeVisible();
  await on(0.25);
  await expect(hint).toContainText("touch a second point");
  await on(0.75);
  await expect.poll(() => { try { return readFileSync(resolve(dir, "ramp.csv.view.json"), "utf8"); } catch { return ""; } }).toMatch(/"measurements": ?\[\s*\{/);
  await hint.getByRole("button", { name: "Stop measuring" }).tap();
  await expect(hint).toHaveCount(0);
  // The measurement's label: dragged out of the way, tapped (then it has a ×), removed ("no way delete. Cant drag it around either").
  const kept = () => { try { return (JSON.parse(readFileSync(resolve(dir, "ramp.csv.view.json"), "utf8")) as { measurements?: { tag?: { x: number; y: number } }[] }).measurements; } catch { return undefined; } };
  const cdp = await p.context().newCDPSession(p), tag = { x: r.x + r.width * 0.5, y: r.y + r.height * 0.25 - 15 };
  const touch = (type: string, x?: number, y?: number) => cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: x === undefined ? [] : [{ x, y: y!, id: 0 }] });
  await touch("touchStart", tag.x, tag.y);
  for (let i = 1; i <= 8; i++) await touch("touchMove", tag.x, tag.y + 10 * i);
  await touch("touchEnd");
  await expect.poll(() => kept()?.[0]?.tag?.y).toBeGreaterThan(60);
  await p.touchscreen.tap(tag.x, tag.y + 80);
  await p.waitForTimeout(300);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/plot-tag.png` });
  // Its × is at its right end: found by going there from the middle.
  for (let x = 40; x < 160 && kept()?.length; x += 12) { await p.touchscreen.tap(tag.x + x, tag.y + 80); await p.waitForTimeout(250); }
  await expect.poll(() => kept()?.length ?? 0).toBe(0);
  // One finger moves the plot, two zoom it (Ben, 2026-12-31: "Unable to zoom nor pan").
  const finger = await p.context().newCDPSession(p), mid = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  const range = () => p.locator(".plot-box").first().evaluate((e) => { const x = (e as HTMLElement & { zhinuPlot: { scales: { x: { min: number; max: number } } } }).zhinuPlot.scales.x; return { min: x.min, max: x.max, wide: x.max - x.min }; });
  const drag = async (at: (i: number) => { x: number; y: number }[]) => {
    const points = (i: number) => at(i).map((q, id) => ({ ...q, id }));
    await finger.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(0) });
    for (let i = 1; i <= 10; i++) await finger.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(i) });
    await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const all = await range();
  await drag((i) => [{ x: mid.x - 20 - 6 * i, y: mid.y }, { x: mid.x + 20 + 6 * i, y: mid.y }]);
  const near = await range();
  expect(near.wide).toBeLessThan(all.wide * 0.6);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/plot-pinched.png` });
  await drag((i) => [{ x: mid.x - 8 * i, y: mid.y }]);
  const beside = await range();
  expect(beside.wide).toBeCloseTo(near.wide, 6);
  expect(beside.min).toBeGreaterThan(near.min + near.wide * 0.1);
  // Two strips: the line between them is dragged, and their heights are kept.
  writeFileSync(resolve(dir, "two.csv"), ["time (s),V(/A) [V],I(R1) [A]", ...Array.from({ length: 21 }, (_, i) => `${i * 1e-3},${i * 0.1},${i * 1e-4}`)].join("\n") + "\n");
  await p.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "plot", kbFile: "projects/phone-plot/two.csv", title: "two.csv" } })));
  const strips = p.locator(".plot-panel:visible .plot-strip"), split = p.locator(".plot-panel:visible").getByRole("separator", { name: "Resize strips 1 and 2" });
  await expect(strips).toHaveCount(2, { timeout: 30_000 });
  const height = async (n: number) => (await strips.nth(n).boundingBox())!.height, above = await height(0), below = await height(1), g = (await split.boundingBox())!;
  await drag((i) => [{ x: g.x + g.width / 2, y: g.y + g.height / 2 - 5 * i }]);
  await expect.poll(() => height(0)).toBeLessThan(above - 35);
  expect(await height(1)).toBeGreaterThan(below + 35);
  // The chart takes its strip's new height a moment after the strip has it.
  await expect.poll(() => strips.nth(0).locator(".plot-chart").evaluate((e) => (e.firstElementChild as HTMLElement).getBoundingClientRect().bottom - e.getBoundingClientRect().bottom)).toBeLessThan(2);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/plot-strips.png` });
  await expect.poll(() => { try { return (JSON.parse(readFileSync(resolve(dir, "two.csv.view.json"), "utf8")) as { strips: { height?: number }[] }).strips.map((x) => x.height! < 1); } catch { return []; } }).toEqual([true, false]);
  c.close();
  rmSync(dir, { recursive: true, force: true });
  await p.context().close();
});

for (const touch of [true, false]) test(`twelve windows of a computer's page are twelve again after ${touch ? "a tablet's Phone layout" : "a narrow window"}`, async ({ browser }) => {
  test.setTimeout(150_000);
  const p = await open(browser, "zhinu", [1280, 800], { touch });
  if (touch) await computerLayout(p);
  await expect(p.locator("header.bar")).toBeVisible();
  const many = () => p.locator(".dock .dv-tab").filter({ hasNotText: "Chat" }).count(), first = await many();
  await p.evaluate(async (n) => {
    for (let i = 0; i < n; i++) {
      window.dispatchEvent(new CustomEvent("zhinu-new-window", { detail: "schematic" }));
      await new Promise((r) => setTimeout(r, 30));
    }
  }, 12 - first);
  await expect.poll(many).toBe(12);
  if (touch) await p.getByRole("button", { name: "Phone layout" }).tap();
  else await p.setViewportSize({ width: 600, height: 800 });
  await expect(tools(p)).toBeVisible();
  await p.waitForTimeout(600);
  if (touch) await computerLayout(p);
  else await p.setViewportSize({ width: 1280, height: 800 });
  await expect(p.locator("header.bar")).toBeVisible();
  await expect.poll(many).toBe(12);
  await p.context().close();
});
