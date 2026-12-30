/**
 * Two windows where the page has room for two (Qixi Q0281): a tablet, either way up. The phone's bar and the chat's line stay as they are.
 * Run: cd tests/e2e && QIXI_E2E_PORT=6710 npx playwright test -c qixi/playwright.config.ts --workers=1 b58-tablet-two
 */
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { goTo, windowsMenu } from "../phone-menus.ts";

test.use({ actionTimeout: 15_000 });
const SHOTS = process.env.ZHINU_SHOTS;
type Size = readonly [number, number];

async function open(browser: Browser, [width, height]: Size, app: "zhinu" | "niulang" = "zhinu"): Promise<Page> {
  const p = await (await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true })).newPage();
  await p.goto(app === "zhinu" ? "/?design=fixture%2Frc_filter" : "/niulang/?item=ecc83-enclosure");
  if (app === "zhinu") await expect(sheet(p)).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
  else await expect(p.getByTestId("viewer").first()).toHaveAttribute("data-loaded", /^[1-9]/, { timeout: 60_000 });
  return p;
}
const sheet = (p: Page) => p.locator(".schematic canvas.viewer").first();
const tools = (p: Page) => p.getByRole("toolbar", { name: "Tools", exact: true });
const inUse = (p: Page, name: string) => expect(tools(p).getByRole("button", { name: new RegExp(`^Windows: ${name}`) })).toBeVisible();
const only = (p: Page) => p.getByRole("button", { name: /^Only this one/ }).filter({ visible: true });
const said = (p: Page) => only(p).evaluateAll((l) => l.map((b) => b.getAttribute("aria-label")!.replace("Only this one: ", "")).sort());
const shot = async (p: Page, n: string) => { if (SHOTS) await p.waitForTimeout(300), await p.screenshot({ path: `${SHOTS}/two-${n}.png` }); };
/** The device's Back, once the page has noted what is seen (a moment later). */
const back = async (p: Page, at: RegExp) => {
  await expect.poll(() => p.evaluate(() => (history.state as { qixiPhone?: { at: string } } | null)?.qixiPhone?.at)).toMatch(at);
  await p.goBack();
};
/** The two windows' heads: side by side at the top, or one at the top and one half-way down; each has its half. */
const stand = (p: Page, how: "beside" | "above") => expect.poll(() => p.evaluate(() => {
  const w = document.documentElement.clientWidth, h = document.querySelector(".phone-tools")!.getBoundingClientRect().top;
  const r = [...document.querySelectorAll(".phone-only")].filter((b) => (b as HTMLElement).offsetWidth).map((b) => b.closest(".phone-place, .phone-chat-head")!.getBoundingClientRect()).sort((a, b) => a.left - b.left || a.top - b.top);
  if (r.length !== 2) return `${r.length} heads`;
  const near = (a: number, b: number) => Math.abs(a - b) < 14, [a, b] = r as [DOMRect, DOMRect];
  if (near(a.top, 0) && near(b.top, 0) && near(a.left, 0) && near(b.left, w / 2) && near(a.width, w / 2) && near(b.width, w / 2)) return "beside";
  if (near(a.top, 0) && near(b.top, h / 2) && near(a.left, 0) && near(b.left, 0) && near(a.width, w) && near(b.width, w)) return "above";
  return JSON.stringify(r);
})).toBe(how);
/** The sizes a drawing has had, each frame since. */
const watch = (p: Page) => p.evaluate(() => {
  const l: number[][] = ((window as never as { sizes: number[][] }).sizes = []), e = document.querySelector(".schematic canvas.viewer")!;
  const f = () => { const r = e.getBoundingClientRect(); l.push([Math.round(r.width), Math.round(r.height)]); requestAnimationFrame(f); };
  f();
});
const box = async (l: Locator) => (await l.boundingBox())!;
/** Nothing is wider than the page; what a finger presses is whole on it, high enough, and lies under nothing. */
async function fits(p: Page) {
  // (Polled: a window takes its new half a moment after the other one came or went.)
  await expect.poll(() => p.evaluate(() => ({
    wide: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth,
    bad: [...document.querySelectorAll<HTMLElement>(".phone-tools button, .phone-to, .phone-foot .chat-box button, .phone-only, .phone-chat-head button")].filter((b) => b.offsetWidth && !b.matches(":disabled")).filter((b) => {
      const r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return r.left < 0 || r.right > innerWidth || r.bottom > innerHeight || r.height < 39.5 || !(hit && (b === hit || b.contains(hit)));
    }).map((b) => b.getAttribute("aria-label") || b.textContent),
  }))).toEqual({ wide: 0, bad: [] });
  await expect(p.getByRole("textbox", { name: "Message" }).filter({ visible: true })).toHaveCount(1);
}

for (const size of [[1180, 820], [820, 1180]] as const) {
  const beside = size[0] > size[1], long = beside ? "width" : "height", at = beside ? "x" : "y";
  test(`${size.join("x")}: a second window opens ${beside ? "beside" : "under"} the first, and a third takes the place of the one not in use`, async ({ browser }) => {
    test.setTimeout(150_000);
    const p = await open(browser, size), whole = await box(sheet(p));
    await expect(only(p)).toHaveCount(0);
    await goTo(p, "Library");
    await expect.poll(() => said(p)).toEqual(["Library", "Schematic"]);
    await inUse(p, "Library");
    const search = p.locator(".dock input").filter({ visible: true }).first();
    await expect(search).toBeVisible({ timeout: 40_000 }); // its code comes when it is first opened
    await expect.poll(async () => (await box(sheet(p)))[long] / whole[long]).toBeLessThan(0.55);
    expect((await box(search))[at]).toBeGreaterThan((await box(sheet(p)))[at] + (await box(sheet(p)))[long] - 2);
    await fits(p);
    await shot(p, `${size[0]}-library`);

    // Touched, the schematic is the one in use: its tools are in the bar, and the Chat comes in the Library's place.
    const s = await box(sheet(p));
    await p.touchscreen.tap(s.x + s.width - 30, s.y + s.height - 30);
    await inUse(p, "Schematic");
    await expect(tools(p).getByRole("button", { name: /^Tools:/ })).toBeVisible();
    await goTo(p, "Chat");
    await expect.poll(() => said(p)).toEqual(["Chat", "Schematic"]);
    await expect(search).toBeHidden();
    const head = await box(p.locator(".phone-chat-head"));
    expect(Math.round(head[at])).toBeGreaterThanOrEqual(Math.round(s[at] + s[long]) - 4);
    await expect(tools(p).getByRole("button", { name: "Windows: Chat", exact: true })).toBeVisible(); // not with the schematic's cell
    // Under both, the box and the bar where they always are.
    await expect(sheet(p)).toBeVisible();
    await fits(p);
    await shot(p, `${size[0]}-chat`);

    // Workspace and files in the schematic's place: the Chat is in use.
    await goTo(p, "Workspace and files");
    await expect.poll(() => said(p)).toEqual(["Chat", "Workspace and files"]);
    await expect(sheet(p)).toBeHidden();
    await stand(p, beside ? "beside" : "above");
    await fits(p);
    await shot(p, `${size[0]}-files-chat`);
    // Under them the drawing keeps its size, and Back gives it its half at once: it was laid out at 100 px, and seen so for a moment.
    await watch(p);
    await back(p, /explorer/);
    await expect.poll(() => said(p)).toEqual(["Chat", "Schematic"]);

    const sizes = await p.evaluate(() => (window as never as { sizes: number[][] }).sizes);
    expect(sizes.length).toBeGreaterThan(1);
    expect(Math.min(...sizes.map((x) => x[beside ? 0 : 1]!))).toBeGreaterThan(s[long] - 3);
    await stand(p, beside ? "beside" : "above");

    // The schematic with its menu and with Draw, beside the Chat.
    await p.touchscreen.tap(s.x + s.width - 30, s.y + s.height - 30);
    await tools(p).getByRole("button", { name: /^Tools:/ }).tap();
    await expect(p.getByRole("group", { name: /^Tools:/ }).getByRole("button", { name: "Wire", exact: true })).toBeVisible();
    await shot(p, `${size[0]}-tools`);
    await tools(p).getByRole("button", { name: /^Tools:/ }).tap();
    await tools(p).getByRole("button", { name: "Draw", exact: true }).tap();
    await expect(p.getByRole("toolbar", { name: "Ink" })).toBeVisible();
    await expect(sheet(p)).toBeVisible();
    await shot(p, `${size[0]}-draw`);
    await tools(p).getByRole("button", { name: "Draw", exact: true }).tap();

    // Only this one, and Back brings the two again.
    await p.getByRole("button", { name: "Only this one: Schematic" }).tap();
    await expect(only(p)).toHaveCount(0);
    await expect.poll(async () => (await box(sheet(p)))[long]).toBe(whole[long]);
    await back(p, /^[^|]+$/);
    await expect.poll(() => said(p)).toEqual(["Chat", "Schematic"]);
    await p.context().close();
  });
}

test("the divider: by finger and by key, within its bounds; the drawing follows", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await open(browser, [1180, 820]);
  await goTo(p, "Library");
  await expect.poll(() => said(p)).toEqual(["Library", "Schematic"]);
  const d = p.getByRole("separator", { name: "Between the two windows" }), wide = async () => Math.round((await box(sheet(p))).width);
  await expect.poll(wide).toBeLessThan(620);
  const was = await wide(), at = await box(d);
  await p.mouse.move(at.x + 12, at.y + 300);
  await p.mouse.down();
  await p.mouse.move(at.x + 190, at.y + 300, { steps: 6 });
  await p.mouse.up();
  await expect.poll(wide).toBeGreaterThan(was + 120);
  await d.focus();
  for (let i = 0; i < 14; i++) await p.keyboard.press("ArrowLeft");
  await expect(d).toHaveAttribute("aria-valuenow", "30");
  await expect.poll(wide).toBeLessThan(370);
  await fits(p);
  // The Chat has the same place.
  await goTo(p, "Chat");
  await expect.poll(() => said(p)).toEqual(["Chat", "Library"]);
  await fits(p);
  await shot(p, "divider-chat");
  await p.context().close();
});

test("half of the screen shows the one in use, and the whole of it the two again; the page's own reload keeps them", async ({ browser }) => {
  test.setTimeout(150_000);
  const p = await open(browser, [1180, 820]);
  await goTo(p, "Chat");
  await expect.poll(() => said(p)).toEqual(["Chat", "Schematic"]);
  await p.setViewportSize({ width: 590, height: 820 });
  await expect(only(p)).toHaveCount(0);
  await inUse(p, "Chat");
  await expect(sheet(p)).toBeHidden();
  await p.setViewportSize({ width: 820, height: 1180 });
  await expect.poll(() => said(p)).toEqual(["Chat", "Schematic"]);
  await stand(p, "above");
  await fits(p);
  await p.setViewportSize({ width: 1180, height: 820 });
  await expect.poll(() => said(p)).toEqual(["Chat", "Schematic"]);
  await stand(p, "beside");
  await expect(sheet(p)).toBeVisible();
  await fits(p);
  // As after a server's restart or an update. (A reload by hand begins with one window, as on a phone.)
  const again = p.waitForEvent("load");
  await p.evaluate(async () => {
    const at = performance.getEntriesByType("resource").map((e) => e.name).find((n) => /\/reconnect\.ts/.test(n))!;
    ((await import(/* @vite-ignore */ at)) as { connectionLost(): void }).connectionLost();
  });
  await again;
  await expect(sheet(p)).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
  await expect.poll(() => said(p), { timeout: 20_000 }).toEqual(["Chat", "Schematic"]);
  await fits(p);
  await p.context().close();
});

test("two windows of the dock: turned, on half of the screen, in the computer's layout and back; Back from there takes one press", async ({ browser }) => {
  test.setTimeout(150_000);
  const p = await open(browser, [1180, 820]);
  const wide = (n: number) => expect.poll(async () => Math.abs((await box(p.locator(".zh-dock"))).width - n)).toBeLessThan(2);
  await goTo(p, "Lab");
  await expect.poll(() => said(p)).toEqual(["Lab", "Schematic"]);
  await goTo(p, "Library");
  await expect.poll(() => said(p)).toEqual(["Lab", "Library"]);
  await stand(p, "beside");
  await p.setViewportSize({ width: 820, height: 1180 });
  await stand(p, "above");
  await p.setViewportSize({ width: 590, height: 820 });
  await expect(only(p)).toHaveCount(0);
  await inUse(p, "Library");
  await wide(590);
  // One press: what stood in the Library's place before.
  await p.waitForTimeout(400);
  await p.goBack();
  await inUse(p, "(Schematic|Lab)");
  await goTo(p, "Library");
  await p.setViewportSize({ width: 1180, height: 820 });
  await goTo(p, "Lab");
  await stand(p, "beside");
  // The computer's layout has its own groups; the page is turned there.
  await (await windowsMenu(p)).getByRole("button", { name: "Computer layout" }).tap();
  await expect(p.locator("header.bar")).toBeVisible();
  await p.setViewportSize({ width: 820, height: 1180 });
  await p.getByRole("button", { name: "Phone layout" }).first().tap();
  await expect(p.locator(".phone-foot")).toBeVisible();
  if (await only(p).count() < 2) await goTo(p, "Lab");
  await stand(p, "above");
  await fits(p);
  await p.context().close();
});

test("begun on half of the screen, there are two once there is room; while somebody writes a keyboard takes none of it away, and the talk ends above the box", async ({ browser }) => {
  test.setTimeout(150_000);
  const p = await open(browser, [590, 820]);
  await p.setViewportSize({ width: 1180, height: 820 });
  await goTo(p, "Chat");
  await stand(p, "beside");
  const line = p.getByRole("textbox", { name: "Message" }).filter({ visible: true });
  // A keyboard that makes the page lower (Android's choice for some pages).
  await line.tap();
  await p.setViewportSize({ width: 1180, height: 420 });
  await p.waitForTimeout(700);
  await expect(only(p)).toHaveCount(2);
  // From the box to another one.
  await line.evaluate((e) => { const i = document.body.appendChild(document.createElement("input")); (e as HTMLElement).blur(); setTimeout(() => i.focus(), 60); });
  await p.waitForTimeout(700);
  await expect(only(p)).toHaveCount(2);
  await p.setViewportSize({ width: 1180, height: 820 });
  // One that lies over the page: said by the visual viewport alone.
  await p.evaluate(async ([path, items]) => {
    const { chatStore } = await import(/* @vite-ignore */ path as string);
    chatStore.set([...chatStore.items, ...(items as unknown[])]);
  }, ["/src/chat-host.ts", Array.from({ length: 30 }, (_, i) => ({ kind: "user", text: `Line ${i + 1}` }))] as const);
  await line.tap();
  await p.evaluate(() => { Object.defineProperty(visualViewport!, "height", { configurable: true, value: 420 }); visualViewport!.dispatchEvent(new Event("resize")); });
  await expect.poll(async () => { const b = await box(line); return b.y + b.height; }).toBeLessThan(421);
  await expect.poll(async () => { const l = await box(p.getByText("Line 30", { exact: true })); return l.y + l.height - (await box(line)).y; }).toBeLessThan(1);
  await shot(p, "keyboard");
  await p.context().close();
});

for (const size of [[390, 780], [780, 360]] as const) test(`a phone at ${size.join("x")} has one`, async ({ browser }) => {
  const p = await open(browser, size);
  await goTo(p, "Library");
  await inUse(p, "Library");
  await expect(sheet(p)).toBeHidden();
  await expect(only(p)).toHaveCount(0);
  await p.context().close();
});

test("Niulang: 3D and the Library", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await open(browser, [1180, 820], "niulang");
  await p.getByTestId("phone-note").getByRole("button", { name: "OK" }).tap();
  await goTo(p, "Library");
  await expect.poll(() => said(p)).toEqual(["3D", "Library"]);
  await fits(p);
  await shot(p, "niulang");
  await p.context().close();
});
