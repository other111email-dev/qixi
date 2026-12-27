/**
 * The chat window's clean-up (batch 22 item N, Zhinü D0434): the model is the button that opens the model
 * settings; the agent-changes setting is a mode menu (Auto / Manual, each with its line); the + at the left of the
 * message box adds a file or picture; ☰ is the only control for the list of chats (one New chat, in the list).
 * Batch 23 (D0443, D0444): the model and the mode menu sit in the quiet line under the message box; the box is one rounded
 * box with + bottom left and [↑ send | ■ stop] [mic] bottom right; the ☰ list is narrow, resizable by its edge, closes
 * when dragged shut and never covers the message box.
 */
import { expect, type Locator, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("model button, mode menu, + menu and ☰ in the chat window", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  const chat = page.locator(".chat");

  // The line under the box: the model button opens the settings; no separate Model settings / New chat buttons.
  await expect(chat.getByRole("button", { name: "Model settings", exact: true })).toHaveCount(0);
  await expect(chat.locator(".chat-head").getByRole("button", { name: "New chat" })).toHaveCount(0);
  await chat.locator(".chat-model").click();
  await expect(chat.locator(".chat-settings")).toBeVisible();
  await chat.locator(".chat-model").click();
  await expect(chat.locator(".chat-settings")).toHaveCount(0);

  // The mode menu: Escape closes it without a change.
  const chip = chat.getByRole("button", { name: "Design changes" });
  await chip.click();
  await expect(page.getByRole("menuitemradio")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitemradio")).toHaveCount(0);

  // The +: add a file or picture; no 📎.
  await expect(chat.getByRole("button", { name: "Attach images" })).toHaveCount(0);
  await chat.getByRole("button", { name: "Add", exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Add a file or picture…" }).click();
  await (await chooser).setFiles({ name: "dot.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByLabel("Attached to your next message")).toContainText("dot.png");

  // ☰ is in the window's purple bar with the chat's title; no white row under the bar (batch 24 item 3, D0446).
  await expect(page.locator(".dv-tab .chat-tab").getByRole("button", { name: "Chats", exact: true })).toBeVisible();
  // Since batch 25 L7 (D0456) the bar names no cell: "Chat", or the chat's own name.
  await expect(page.locator(".dv-tab .chat-tab")).toHaveText(/^☰?Chat$/);
  // (A unit set by an earlier spec keeps a row for its chip; never ☰ or the word "Chat" there.)
  await expect(chat.locator(".chat-head").getByRole("button", { name: "Chats", exact: true })).toHaveCount(0);
  await expect(chat.locator(".chat-head .chat-who")).toHaveCount(0);
  // ☰ opens the list, ☰ again hides it.
  const list = page.getByRole("complementary", { name: "Chats" });
  const burger = page.getByRole("button", { name: "Chats", exact: true });
  await burger.click();
  await expect(list).toBeVisible();
  await expect(list.getByRole("button", { name: "New chat" })).toHaveCount(1);
  await burger.click();
  await expect(list).toHaveCount(0);
});

test("a narrow chat keeps a readable model button and a usable message box", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  const chat = page.locator(".chat");
  await chat.evaluate((el) => { (el as HTMLElement).style.width = "170px"; (el as HTMLElement).style.maxWidth = "170px"; });
  const model = (await chat.locator(".chat-model").boundingBox())!;
  expect(model.width).toBeGreaterThan(25);
  const box = (await chat.getByLabel("Message").boundingBox())!;
  expect(box.width).toBeGreaterThan(100);
  const send = (await chat.getByRole("button", { name: "Send" }).boundingBox())!;
  expect(send.x + send.width).toBeLessThanOrEqual(170 + (await chat.boundingBox())!.x + 1);
  if (process.env["BAR_SHOTS"]) await page.screenshot({ path: `${process.env["BAR_SHOTS"]}/zhinu-chat-narrow.png` });
});

/** Overlap of two boxes, in px² (0: none). */
const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** The chat frame made `w` px wide (as a popped-out or narrow chat window). */
async function chatWidth(page: Page, w: number): Promise<Locator> {
  const frame = page.locator(".chat-frame");
  await frame.evaluate((el, px) => { (el as HTMLElement).style.width = `${px}px`; (el as HTMLElement).style.maxWidth = `${px}px`; (el as HTMLElement).style.flex = "none"; }, w);
  return frame;
}

test("the message box: one rounded box, + bottom left, send then mic bottom right, the quiet line under it", async ({ page, baseURL }) => {
  // A unit scanned by an earlier spec (chat-images files a photo in a unit's record) stays in the session: clear it,
  // so the chip is absent because no unit is set, which is what this test is about.
  const session = await connectSession(`${baseURL!.replace(/^http/, "ws")}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
  await session.call("unit.clear", {});
  session.close();
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  const chat = page.locator(".chat");
  const boxEl = chat.locator(".chat-box");
  const b = (await boxEl.boundingBox())!;
  const plus = (await chat.getByRole("button", { name: "Add", exact: true }).boundingBox())!;
  const send = chat.getByRole("button", { name: "Send" });
  await expect(send).toHaveText("↑");
  await expect(send).toBeDisabled(); // faint while empty
  const s = (await send.boundingBox())!;
  const text = (await chat.getByLabel("Message").boundingBox())!;
  // Everything inside the box; + at the left, send at the right, both under the text.
  for (const r of [plus, s, text]) expect(overlap(r, b)).toBeGreaterThanOrEqual(r.width * r.height * 0.95);
  expect(plus.x).toBeLessThan(s.x);
  expect(plus.y).toBeGreaterThanOrEqual(text.y + text.height - 2);
  const mic = chat.getByRole("button", { name: "Dictate" });
  if (await mic.count()) expect((await mic.boundingBox())!.x).toBeGreaterThan(s.x); // the mic is rightmost
  await expect(chat.getByRole("button", { name: "Unit", exact: true })).toHaveCount(0); // no "Scan unit"
  // The line under the box: right-aligned, outside it, at a narrow and a wide width.
  for (const w of [360, 900]) {
    await chatWidth(page, w);
    const line = (await chat.locator(".chat-line").boundingBox())!;
    const box = (await boxEl.boundingBox())!;
    expect(line.y).toBeGreaterThanOrEqual(box.y + box.height - 1);
    const last = (await chat.locator(".chat-line > *").last().boundingBox())!;
    expect(box.x + box.width - (last.x + last.width)).toBeLessThan(24);
  }
  // The text grows, then scrolls; the buttons stay at the bottom.
  await chat.getByLabel("Message").fill(Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n"));
  const tall = (await chat.getByLabel("Message").boundingBox())!;
  expect(tall.height).toBeLessThanOrEqual(202);
  expect((await send.boundingBox())!.y).toBeGreaterThan(tall.y + tall.height - 2);
});

test("☰ at ~600 px: a narrow list that never covers the message box; drag wider, narrower, shut; reload keeps the width", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  const chat = page.locator(".chat");
  const burger = page.getByRole("button", { name: "Chats", exact: true });
  const list = page.getByRole("complementary", { name: "Chats" });
  const handle = page.getByRole("separator", { name: "Resize the list of chats" });
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("qixi.chatList.width")) localStorage.removeItem(k); });

  for (const w of [600, 420]) {
    await chatWidth(page, w);
    await burger.click();
    await expect(list).toBeVisible();
    const l = (await list.boundingBox())!;
    expect(Math.round(l.width)).toBeLessThanOrEqual(201);
    for (const name of ["Message", "Send", "Add"]) {
      const el = name === "Message" ? chat.getByLabel("Message") : chat.getByRole("button", { name, exact: true });
      expect(overlap((await el.boundingBox())!, l)).toBe(0);
    }
    await burger.click();
    await expect(list).toHaveCount(0);
  }

  // Drag its edge wider, then narrower.
  await chatWidth(page, 800);
  await burger.click();
  const drag = async (dx: number) => {
    const h = (await handle.boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2 + dx / 2, h.y + h.height / 2, { steps: 4 });
    await page.mouse.move(h.x + h.width / 2 + dx, h.y + h.height / 2, { steps: 4 });
    await page.mouse.up();
  };
  await drag(80);
  expect(Math.round((await list.boundingBox())!.width)).toBeGreaterThanOrEqual(275);
  await drag(-40);
  const kept = Math.round((await list.boundingBox())!.width);
  expect(kept).toBeGreaterThanOrEqual(235);
  expect(kept).toBeLessThanOrEqual(245);

  // Reload: the same width.
  await page.reload();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  await chatWidth(page, 800);
  await burger.click();
  expect(Math.abs(Math.round((await list.boundingBox())!.width) - kept)).toBeLessThanOrEqual(2);

  // Drag it shut (below ~100 px): it dims while it would close, closes on release; ☰ reopens it at the old width.
  const h = (await handle.boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x - kept + 60, h.y + h.height / 2, { steps: 6 });
  await expect(list).toHaveClass(/closing/);
  await page.mouse.up();
  await expect(list).toHaveCount(0);
  await burger.click();
  expect(Math.abs(Math.round((await list.boundingBox())!.width) - kept)).toBeLessThanOrEqual(2);

  // Keys on the handle; double-click resets to 200.
  await handle.focus();
  await page.keyboard.press("ArrowRight");
  await expect(handle).toHaveAttribute("aria-valuenow", String(kept + 10));
  await handle.dblclick();
  await expect(handle).toHaveAttribute("aria-valuenow", "200");
  // A narrower chat closes the list (batch 24 item 1, D0446); ☰ there opens it over the transcript when the window
  // can't grow (here the frame's width is pinned by the test, so the grow doesn't reach it). Esc and × close the overlay.
  await chatWidth(page, 420);
  await expect(list).toHaveCount(0);
  await burger.click();
  await expect(list).toBeVisible();
  await expect(list).not.toHaveClass(/pinned/);
  await list.getByRole("searchbox", { name: "Search chats" }).focus();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await burger.click();
  await list.getByRole("button", { name: "Close the list of chats" }).click();
  await expect(list).toHaveCount(0);
});

/** The chat window's frame width, px. */
const frameWidth = async (page: Page) => Math.round((await page.locator(".chat-frame").boundingBox())!.width);

test("☰ in a narrow chat widens the chat window for the list and gives the width back; a narrower chat closes it (batch 24 item 1)", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("qixi.chatList.width")) localStorage.removeItem(k); });
  await page.reload();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  const chat = page.locator(".chat");
  const burger = page.getByRole("button", { name: "Chats", exact: true });
  const list = page.getByRole("complementary", { name: "Chats" });

  // The chat's own window, ~360 px (too narrow for a 200 px list beside it): ☰ grows the window by the list's width.
  const before = await frameWidth(page);
  expect(before).toBeLessThan(600);
  await burger.click();
  await expect(list).toHaveClass(/pinned/);
  await expect.poll(() => frameWidth(page)).toBeGreaterThan(before + 180);
  const l = (await list.boundingBox())!;
  const transcript = (await chat.locator(".chat-list").boundingBox())!;
  expect(l.x + l.width).toBeLessThanOrEqual(transcript.x + 1); // beside, not over
  expect(transcript.width).toBeGreaterThan(before - 40);
  for (const el of [chat.getByLabel("Message"), chat.getByRole("button", { name: "Send" })]) expect(overlap((await el.boundingBox())!, l)).toBe(0);
  if (process.env["BAR_SHOTS"]) await page.screenshot({ path: `${process.env["BAR_SHOTS"]}/zhinu-chat-grown.png` });
  // Another window opens and closes (batch 25 c3): the side-window width keeper keeps the grown chat's width, so the
  // list stays open beside the transcript. A wider page first: at 1280 px a 560 px Settings and the grown chat don't
  // both fit, so the keeper couldn't give the chat its width back whatever it wanted. The keeper holds the width the
  // chat had (the resize itself spreads the new space over the windows; it isn't a width anyone chose).
  const grownW = await frameWidth(page);
  await page.setViewportSize({ width: 1800, height: 800 });
  await page.waitForTimeout(300);
  await expect(list).toHaveClass(/pinned/);
  const hoverClick = async (target: Locator) => {
    await target.hover();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await target.click();
  };
  await hoverClick(page.getByRole("button", { name: "Settings", exact: true }));
  await expect(page.locator(".settings")).toBeVisible();
  await page.waitForTimeout(300);
  await expect(list).toHaveClass(/pinned/);
  expect(Math.abs((await frameWidth(page)) - grownW)).toBeLessThanOrEqual(30); // within dockview's gaps; before c3 it lost the list's ~200 px
  await hoverClick(page.locator(".dv-groupview", { has: page.locator(".settings") }).getByRole("button", { name: "Close", exact: true }));
  await expect(page.locator(".settings")).toHaveCount(0);
  await page.waitForTimeout(300);
  await expect(list).toHaveClass(/pinned/);
  expect(Math.abs((await frameWidth(page)) - grownW)).toBeLessThanOrEqual(30); // within dockview's gaps; before c3 it lost the list's ~200 px
  // ☰ again: the list closes and the window is as narrow as before.
  await burger.click();
  await expect(list).toHaveCount(0);
  // (12 px: on the wider page the spaced theme's gaps round differently.)
  await expect.poll(() => frameWidth(page)).toBeLessThan(before + 12);
  expect(await frameWidth(page)).toBeGreaterThan(before - 12);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);

  // Open wide, then the chat gets narrower: at ~600 the list still fits beside; at ~335 it closes and the transcript
  // and message box are all there. Widening again doesn't reopen it.
  await chatWidth(page, 900);
  await burger.click();
  await expect(list).toHaveClass(/pinned/);
  await chatWidth(page, 600);
  await expect(list).toHaveClass(/pinned/);
  await chatWidth(page, 335);
  await expect(list).toHaveCount(0);
  const box = (await chat.getByLabel("Message").boundingBox())!;
  const t = (await chat.locator(".chat-list").boundingBox())!;
  expect(box.width).toBeGreaterThan(200);
  expect(t.width).toBeGreaterThan(300);
  await chatWidth(page, 900);
  await page.waitForTimeout(300);
  await expect(list).toHaveCount(0);
});
