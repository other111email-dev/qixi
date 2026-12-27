/**
 * The companion add-on (D0131, D0147, D0153): Zhinü lives in the whole app, with
 * no scene behind it (D0153 rolled the sky back: the app keeps its own
 * backgrounds); she goes to what
 * Zhinü points at (a highlight, a walkthrough step, a probe), reacts to a click,
 * follows a schematic into a popped-out window, sleeps at night and suggests
 * breaks. Time is Playwright's fake clock.
 *
 * COMPANION_SHOTS=<dir> also saves screenshots there (for review).
 */
import { byCell } from "./cell-id.ts";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { addonsOn, offReason } from "./features.ts";
import { watchPage } from "./tell.ts";

// An add-on's spec (D0127): skipped in the core-only pass.
test.skip(!addonsOn("companion"), offReason("companion"));
test.use({ timezoneId: "America/Los_Angeles" });
/** A time where the page is, its offset written out: this computer may be elsewhere (GitHub's machines are in UTC, where 9:00 made 1 at night on the page). */
const LA = (at: string) => new Date(at);

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-companion", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const DESIGN = "fixture/rc_filter";
const SHOTS = process.env["COMPANION_SHOTS"];

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

async function open(page: Page, at: Date) {
  await page.addInitScript(() => window.addEventListener("zhinu-point", (e) => { if ((e as CustomEvent<{ doc?: Document }>).detail.doc) document.documentElement.dataset["pointed"] = "1"; }));
  await page.clock.install({ time: at });
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(`.app${byCell("data-design", DESIGN)}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  await expect(page.locator(".companion-her")).toBeAttached();
  // The schematic has told her once what it points at: whatever is in that first word is old news to her, so something
  // pointed at before it she never visits (batch 46 item 1, seen on GitHub).
  await expect(page.locator("html")).toHaveAttribute("data-pointed", "1", { timeout: 15_000 });
}

const her = (page: Page) => page.locator(".companion-her");

/**
 * Click her the way a person does (Ben, 2026-11-21: "Step aside near cursor"): she steps aside from a
 * moving cursor, then lets it come for a while; resting on her a moment makes her clickable.
 * Made reliable (next-batch item 5): it used to re-aim every 450 ms, so each re-aim restarted her
 * 300 ms rest and, 3 s after her last step aside, sent her off again; and she could show as clickable
 * just as she flew off (fixed in Companion.tsx: never mid-flight), so the click went through her.
 * Now it aims only once she has landed, leaves the pointer still unless she isn't under it, and clicks
 * where the pointer already rests. While the pointer rests on her she holds still (roam.ts `held`).
 */
async function poke(page: Page) {
  let aimed: { x: number; y: number } | undefined;
  await expect
    .poll(async () => {
      const act = await her(page).getAttribute("data-act");
      if (act === "fly" || act === "hop") return false;
      if ((await her(page).getAttribute("class"))?.includes("clickable")) return true;
      const b = await her(page).locator(".companion-hit").boundingBox();
      if (!b) return false;
      const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      const under = aimed && Math.abs(aimed.x - c.x) < b.width / 3 && Math.abs(aimed.y - c.y) < b.height / 3;
      if (!under) {
        aimed = c;
        await page.mouse.move(c.x, c.y);
      }
      return false;
    }, { timeout: 20_000, intervals: [400] })
    .toBe(true);
  // Click where the pointer already rests: moving it again would restart her 300 ms rest.
  await page.mouse.down();
  await page.mouse.up();
  await expect(her(page).locator(".companion-bubble")).toBeVisible();
}

/** R1's box on the page, from the canvas's view. */
async function r1Box(page: Page, uuid: string) {
  return page.evaluate((id) => {
    const c = document.querySelector<HTMLCanvasElement>("canvas.viewer")!;
    return { id, rect: c.getBoundingClientRect().toJSON() as DOMRect, view: JSON.parse(c.dataset.view!) as { scale: number; ox: number; oy: number } };
  }, uuid);
}

/** The alpha of the schematic canvas's own pixel at a page point. */
const alphaAt = (page: Page, p: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => {
    const c = document.querySelector<HTMLCanvasElement>("canvas.viewer")!;
    const r = c.getBoundingClientRect(), k = c.width / r.width;
    return c.getContext("2d")!.getImageData(Math.round((x - r.left) * k), Math.round((y - r.top) * k), 1, 1).data[3]!;
  }, p);

async function r1(): Promise<{ uuid: string; at: { x: number; y: number } }> {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const p = (await c.call("state.get", {}))!.project;
  c.close();
  const s = Object.values(p.sheets).flatMap((d) => d.symbols).find((x) => x.fields.Reference === "R1")!;
  return { uuid: s.uuid, at: s.at };
}

/** Run the clock until she's standing by something (fake time: a few seconds). */
async function arrives(page: Page, key: string, el: Locator = her(page)) {
  for (let i = 0; i < 80; i++) {
    if ((await el.getAttribute("data-act")) === "point" && (await el.getAttribute("data-goal")) === key) return;
    await page.clock.runFor(250);
  }
  await expect(el).toHaveAttribute("data-goal", key);
  await expect(el).toHaveAttribute("data-act", "point");
}

test("no scene: no window, no sky, the schematic fills its own background (D0153)", async ({ page }) => {
  await open(page, LA("2026-09-02T13:00-07:00"));
  // No scene window (D0147) and no sky behind the app (D0153).
  await expect(page.locator(".dv-tab", { hasText: "Zhinü" })).toHaveCount(0);
  await expect(page.locator(".companion")).toHaveCount(0);
  await expect(page.locator(".companion-sky")).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveClass(/zh-sky/);
  // The schematic's empty space is its own opaque background again.
  const b = await r1Box(page, (await r1()).uuid);
  expect(await alphaAt(page, { x: b.rect.left + 6, y: b.rect.bottom - 6 })).toBe(255);
  await shot(page, "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, "dark");
});

test("turned on in an open cell: she goes to the next thing pointed at, not only to the one after it", async ({ page }) => {
  await open(page, LA("2026-09-02T13:00-07:00"));
  const { uuid } = await r1();
  const me = await connectSession(RPC, ben, WebSocket as never);
  try {
    // The schematic says what it points at in the same update that brings her in: she must have heard it, or the next
    // word, with the highlight in it, passes for the first: old news (batch 46 item 1).
    await me.call("features.set", { id: "companion", on: false });
    await expect(her(page)).toHaveCount(0);
    await me.call("features.set", { id: "companion", on: true });
    await expect(her(page)).toBeAttached();
    await page.clock.runFor(2000);
    const added = await me.call("dispatch", { commands: { type: "overlay.add", args: { kind: "highlight", anchor: { type: "symbol", id: uuid } } } });
    await arrives(page, added.created[0]!);
    await me.call("dispatch", { commands: { type: "overlay.remove", args: { uuid: added.created[0]! } } });
  } finally {
    await me.call("features.set", { id: "companion", on: true }).catch(() => undefined);
    me.close();
  }
});

test("she goes to what Zhinü points at: a highlight, a walkthrough step, a probe; a click makes her react", async ({ page }, info) => {
  const tour = `Companion tour ${info.repeatEachIndex + 1}`; // one server for every repeat: the title says which
  const watch = watchPage(page);
  await watch.ready;
  await open(page, LA("2026-09-02T13:00-07:00"));
  await page.clock.runFor(2000);
  const { uuid, at } = await r1();
  const ai = await connectSession(RPC, agent, WebSocket as never);
  const added = await ai.call("dispatch", { commands: { type: "overlay.add", args: { kind: "highlight", anchor: { type: "symbol", id: uuid } } } });
  const key = added.created[0]!;
  await arrives(page, key);
  // Beside R1, not on it: her body's middle is near R1 but clear of its body.
  const b = await r1Box(page, uuid);
  const x = Number(await her(page).getAttribute("data-x")), y = Number(await her(page).getAttribute("data-y")) - 25;
  const rx = b.rect.left + at.x * b.view.scale + b.view.ox, ry = b.rect.top + at.y * b.view.scale + b.view.oy;
  expect(Math.hypot(x - rx, y - ry)).toBeLessThan(260);
  expect(Math.hypot(x - rx, y - ry)).toBeGreaterThan(30);
  await shot(page, "follows-highlight");

  // A click: she spins, says something, and her settings are a click away (chips from style.css).
  await poke(page);
  await expect(her(page)).toHaveAttribute("data-act", "spin");
  await expect(her(page).locator(".companion-bubble")).toContainText(/\w/);
  // The pointer goes to the button without hurry: she stays for it, though the highlight is what she'd go back to
  // (batch 47 item 7; she stepped aside or left, and took the button along).
  const button = her(page).getByRole("button", { name: "Companion settings" });
  await button.hover();
  await page.clock.runFor(2000);
  const stood = await her(page).getAttribute("data-x");
  await page.mouse.move(...(await button.boundingBox().then((b) => [b!.x + b!.width / 2 + 2, b!.y + b!.height / 2] as const)));
  await page.clock.runFor(4000);
  expect(await her(page).getAttribute("data-x")).toBe(stood);
  await expect(her(page)).toHaveAttribute("data-act", /stand|point/);
  await button.click();
  const menu = page.getByRole("dialog", { name: "Companion settings" });
  await expect(menu).toBeVisible();
  await shot(page, "click-menu");
  const wander = menu.getByRole("button", { name: "Wander", exact: true });
  await expect(wander).toHaveClass(/chip on/);
  await expect(menu.getByRole("button", { name: "Sky", exact: true })).toHaveCount(0);
  // No "Done" among the settings: an × in the corner closes them (D0196), and Esc and a click outside do too.
  await expect(menu.getByRole("button", { name: "Done" })).toHaveCount(0);
  const cx = (await menu.getByRole("button", { name: "Close settings" }).boundingBox())!, m = (await menu.boundingBox())!;
  expect(cx.x + cx.width).toBeGreaterThan(m.x + m.width - 30);
  expect(cx.y).toBeLessThan(m.y + 20);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await poke(page);
  await her(page).getByRole("button", { name: "Companion settings" }).click();
  await expect(menu).toBeVisible();
  // On the sheet, left of everything drawn: a fixed place in the Workspace list was a cell's row once other specs had left
  // theirs there, and the page went to that cell (batch 51 item 4, red on GitHub).
  await page.mouse.click(b.rect.left + 20, b.rect.top + b.rect.height / 2);
  await expect(menu).toHaveCount(0);
  await poke(page);
  await her(page).getByRole("button", { name: "Companion settings" }).click();
  await menu.getByRole("button", { name: "Close settings" }).click();
  await expect(menu).toHaveCount(0);
  // After the reaction she's back by the highlight.
  await arrives(page, key);
  await ai.call("dispatch", { commands: { type: "overlay.remove", args: { uuid: key } } });
  await page.clock.runFor(2000);
  await expect(her(page)).not.toHaveAttribute("data-act", "point");

  // A walkthrough step: she stands by it while it shows.
  const w = await ai.call("dispatch", { commands: { type: "walkthrough.create", args: { title: tour, steps: [{ anchor: { type: "symbol", id: uuid }, text: "The resistor", highlight: [] }] } } });
  // Played from the chat (D0171: the Agents window is gone; right-click the schematic works too).
  await page.getByRole("textbox", { name: "Message" }).fill(`/play ${tour}`);
  await page.keyboard.press("Enter");
  try {
    await arrives(page, `walk:${w.created[0]!}:0`);
  } catch (e) {
    await watch.tell(info, "walkthrough-not-reached", { walkthrough: w.created[0] }); // red on GitHub (batch 50): the click above
    throw e;
  }
  await page.clock.runFor(30_000);
  await expect(her(page)).toHaveAttribute("data-act", "point");
  // Never inside the walkthrough card (D0195; Ben: "she's in the way of walkthrough text"): on its top edge at most.
  await expectOutside(page, page.getByRole("dialog", { name: "Walkthrough" }));
  await page.getByRole("button", { name: "Close walkthrough" }).click();
  await page.clock.runFor(2000);

  // A probe: she stands by the red one (the probe symbols are drawn as always).
  const pr = await ai.call("dispatch", { commands: { type: "probe.show", args: { red: { anchor: { type: "pin", id: uuid, pin: "1" } }, instrument: "dc_volts" } } });
  await arrives(page, pr.created.at(-1)!);
  await shot(page, "follows-probe");
  ai.close();
});

/** Her body (88 × 80 above her feet, data-x/-y) doesn't overlap the card; her feet on its top edge are fine. */
async function expectOutside(page: Page, card: Locator) {
  const c = (await card.boundingBox())!;
  const x = Number(await her(page).getAttribute("data-x")), y = Number(await her(page).getAttribute("data-y"));
  const inside = x + 44 > c.x && x - 44 < c.x + c.width && y > c.y + 1 && y - 80 < c.y + c.height;
  expect(inside, `inside ${JSON.stringify(c)} at ${x},${y}`).toBe(false);
}

test("she never stands inside the walkthrough card, even when the step is right above it (D0195)", async ({ page }) => {
  await open(page, LA("2026-09-02T13:00-07:00"));
  const { uuid, at } = await r1();
  const ai = await connectSession(RPC, agent, WebSocket as never);
  // A long step text, so the card is tall and R1 (the step's part) sits where she'd stand beside it.
  const text = "The resistor sets the corner frequency with C1. ".repeat(6);
  const w = await ai.call("dispatch", { commands: { type: "walkthrough.create", args: { title: "Card tour", steps: [{ anchor: { type: "symbol", id: uuid }, text, highlight: [] }] } } });
  await page.getByRole("textbox", { name: "Message" }).fill("/play Card tour");
  await page.keyboard.press("Enter");
  const card = page.getByRole("dialog", { name: "Walkthrough" });
  await expect(card).toBeVisible();
  await expect(card).toHaveClass(/reading-surface/);
  // Pan the view (middle drag) so R1 sits just inside the card's top, where beside it is inside the card's text.
  const c = (await card.boundingBox())!;
  const b = await r1Box(page, uuid);
  const rx = b.rect.left + at.x * b.view.scale + b.view.ox, ry = b.rect.top + at.y * b.view.scale + b.view.oy;
  const from = { x: b.rect.left + b.rect.width / 2, y: b.rect.top + 60 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(from.x + (c.x + c.width / 2 - rx), from.y + (c.y + 20 - ry), { steps: 8 });
  await page.mouse.up({ button: "middle" });
  await page.mouse.move(5, 5);
  await arrives(page, `walk:${w.created[0]!}:0`);
  for (let i = 0; i < 20; i++) {
    await page.clock.runFor(250);
    if ((await her(page).getAttribute("data-act")) === "point") await expectOutside(page, card);
  }
  await shot(page, "walk-card");
  await page.getByRole("button", { name: "Close walkthrough" }).click();
  ai.close();
});

test("she never stands on the chat's Send button or its text box (Ben: \"yes please\")", async ({ page }) => {
  await open(page, LA("2026-09-02T14:00-07:00"));
  const send = (await page.getByRole("button", { name: "Send" }).boundingBox())!;
  const box = (await page.getByRole("textbox", { name: "Message" }).boundingBox())!;
  const overlaps = (x: number, y: number, r: { x: number; y: number; width: number; height: number }) => x + 44 > r.x && x - 44 < r.x + r.width && y > r.y && y - 80 < r.y + r.height;
  test.setTimeout(180_000); // 480 steps of 250 ms on the fake clock; slow when the machine is busy
  for (let i = 0; i < 480; i++) {
    await page.clock.runFor(250);
    // One round trip per step (not three): where she is and what she's doing.
    const { act, x, y } = await her(page).evaluate((el) => ({ act: el.getAttribute("data-act"), x: Number(el.getAttribute("data-x")), y: Number(el.getAttribute("data-y")) }));
    if (act === "fly" || act === "hop") continue;
    expect(overlaps(x, y, send), `on Send at ${x},${y} (${act})`).toBe(false);
    expect(overlaps(x, y, box), `on the message box at ${x},${y} (${act})`).toBe(false);
  }
  await shot(page, "chat-bar");
});

test("she follows a schematic into a popped-out window", async ({ page }) => {
  await open(page, LA("2026-09-02T13:00-07:00"));
  const popup = page.waitForEvent("popup");
  await page.locator(".dv-groupview", { has: page.locator("canvas.viewer") }).getByRole("button", { name: "Pop out", exact: true }).click();
  const pop = await popup;
  await expect(pop.locator("canvas.viewer")).toHaveAttribute("data-view", /scale/, { timeout: 15_000 });
  const { uuid } = await r1();
  const ai = await connectSession(RPC, agent, WebSocket as never);
  const added = await ai.call("dispatch", { commands: { type: "overlay.add", args: { kind: "highlight", anchor: { type: "symbol", id: uuid } } } });
  // She flies out of the main window's edge and in at the pop-out's.
  const there = pop.locator(".companion-her");
  for (let i = 0; i < 60 && !(await there.count()); i++) await page.clock.runFor(250);
  await expect(there).toHaveAttribute("data-win", /popout/);
  await expect(page.locator(".companion-her")).toHaveCount(0);
  await arrives(page, added.created[0]!, there);
  if (SHOTS) await pop.screenshot({ path: join(SHOTS, "popout.png") });
  await ai.call("dispatch", { commands: { type: "overlay.remove", args: { uuid: added.created[0]! } } });
  ai.close();
});

test("night: asleep, said once; a break after an hour of work: snooze, take one, welcome back", async ({ page }) => {
  await open(page, LA("2026-11-20T09:00-08:00"));
  // Settings are per person and kept (another test may have changed them): every 60 minutes, 5-minute breaks.
  await poke(page);
  await her(page).getByRole("button", { name: "Companion settings" }).click();
  const menu = page.getByRole("dialog", { name: "Companion settings" });
  for (const name of ["60 min", "5 min"]) await menu.getByRole("button", { name, exact: true }).click();
  await menu.getByRole("button", { name: "Close settings" }).click();
  const bubble = her(page).locator(".companion-bubble");
  await page.clock.fastForward("00:06");
  await expect(bubble).toHaveCount(0);

  const work = async (minutes: number) => {
    for (let i = 0; i < minutes; i++) {
      await page.mouse.move(600 + (i % 5) * 10, 300);
      await page.clock.fastForward("01:00");
    }
  };
  await work(59);
  await page.clock.fastForward("00:03");
  await expect(bubble).toHaveCount(0);
  await work(2);
  await page.clock.fastForward("00:03"); // a pause: the bubble never lands mid-drag
  await expect(bubble).toContainText("Stretch with me?");
  await expect(her(page)).toHaveAttribute("data-mood", "stretching");
  await bubble.getByRole("button", { name: "Snooze 10 min" }).click();
  await expect(bubble).toHaveCount(0);
  await work(11);
  await page.clock.fastForward("00:03");
  await expect(bubble).toContainText("Stretch with me?");
  await bubble.getByRole("button", { name: "Taking one now" }).click();
  await expect(bubble).toContainText(/Break: [45]:\d\d left/);
  await expect(her(page)).toHaveAttribute("data-mood", "resting");
  for (let i = 0; i < 5; i++) await page.clock.fastForward("01:00");
  await page.clock.fastForward("00:02");
  await expect(bubble).toContainText("Welcome back!");

  // Late in the evening: asleep, and it's said once.
  await page.clock.setSystemTime(LA("2026-11-20T23:30-08:00"));
  await page.clock.runFor(2000);
  await expect(her(page)).toHaveAttribute("data-mood", "asleep");
  await expect(bubble).toContainText("It's late");
  await shot(page, "asleep");
  await bubble.getByRole("button", { name: "Dismiss" }).click();
  await page.clock.fastForward("10:00");
  await expect(bubble).toHaveCount(0);
});
