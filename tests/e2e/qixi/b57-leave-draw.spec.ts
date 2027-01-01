/**
 * Draw on a phone (Ben, 2026-12-28: "Bug where I can't get out of draw mode"): its button ends it with every tool, and with
 * Select the other buttons work, also where ink lies on them. By touch and by mouse.
 * Run: cd tests/e2e && QIXI_E2E_PORT=5420 npx playwright test -c qixi/playwright.config.ts --workers=1 b57-leave-draw
 */
import { expect, type Page, test } from "@playwright/test";

const draw = (p: Page) => p.locator("button.draw-toggle");
/** Under the one colour on a phone: the others and what is used less (Q0126). */
const more = (p: Page) => p.getByRole("group", { name: "Colours, shapes and more" });
const on = (p: Page, v: boolean) => expect(draw(p)).toHaveAttribute("aria-pressed", String(v));
const middle = async (p: Page, l: ReturnType<Page["locator"]>) => {
  const b = (await l.boundingBox())!;
  return [b.x + b.width / 2, b.y + b.height / 2] as const;
};

for (const touch of [true, false]) {
  test(`Draw is left with its button, and Select presses buttons (${touch ? "finger" : "mouse"})`, async ({ browser }) => {
    test.setTimeout(120_000);
    const c = await browser.newContext({ viewport: touch ? { width: 390, height: 800 } : { width: 1280, height: 800 }, hasTouch: touch, isMobile: touch });
    const p = await c.newPage();
    // Where the button is, not what Playwright finds clickable: the drawing surface is over it, as for a person.
    const press = async (l: ReturnType<Page["locator"]>) => {
      const [x, y] = await middle(p, l);
      await (touch ? p.touchscreen.tap(x, y) : p.mouse.click(x, y));
    };
    await p.goto("/");
    await expect(p.locator(".conn-live")).toBeAttached({ timeout: 60_000 });
    const tools = p.getByRole("toolbar", { name: "Ink", exact: true });
    for (const tool of ["Pen", "Eraser", "Select"]) {
      await press(draw(p));
      await on(p, true);
      await tools.getByRole("button", { name: tool, exact: true }).click();
      await press(draw(p));
      await on(p, false);
      // The browser's own late click must not turn it on again.
      await p.waitForTimeout(400);
      await on(p, false);
    }
    await press(draw(p));
    if (process.env.ZHINU_SHOTS) await p.screenshot({ path: `${process.env.ZHINU_SHOTS}/draw-${touch ? "finger" : "mouse"}.png` });
    // On a phone one colour is shown, and it opens the others; no key letters.
    const swatch = tools.locator(".ink-swatch:not(.agent)");
    if (touch) await expect(tools.locator(".ink-more-button")).toHaveCount(1);
    else await expect(swatch).toHaveCount(4);
    await expect(tools.locator("kbd").first()).toBeVisible({ visible: !touch });
    if (touch) {
      expect((await tools.boundingBox())!.height).toBeLessThan(100);
      await tools.locator(".ink-more-button").click();
      await more(p).getByRole("button", { name: "Colour blue" }).click();
      await expect(more(p)).toHaveCount(0);
      await expect(tools.locator(".ink-more-button")).toHaveAttribute("aria-label", /^Colour blue/);
    }
    await tools.getByRole("button", { name: "Select", exact: true }).click();
    // Another button: Chat in the bar, or + beside the box on a phone, which has no bar (Q0126) and no ☰ while one draws (Q0280).
    const chat = touch ? p.getByRole("button", { name: "Add", exact: true }) : p.locator(".bar").getByRole("button", { name: "Chat", exact: true }), says = touch ? "aria-expanded" : "class", was = await chat.getAttribute(says);
    await press(chat);
    await expect(chat).not.toHaveAttribute(says, was!);
    if (touch) await (await press(chat), expect(chat).toHaveAttribute(says, was!)); // its menu is over the tools
    await on(p, true);
    if (touch) {
      // With a pen in use a finger may be the palm: it presses nothing, but Draw's own button still ends Draw.
      const cdp = await c.newCDPSession(p), pen = (type: "mousePressed" | "mouseMoved" | "mouseReleased", x: number, y: number) =>
        cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, pointerType: "pen" });
      await tools.getByRole("button", { name: "Pen", exact: true }).click();
      await pen("mousePressed", 150, 420);
      await pen("mouseMoved", 190, 440);
      await pen("mouseReleased", 190, 440);
      await expect(tools.getByRole("button", { name: "Undo ink" })).toBeVisible();
      await p.waitForTimeout(700);
      const is = await chat.getAttribute(says);
      await press(chat);
      await p.waitForTimeout(400);
      expect(await chat.getAttribute(says)).toBe(is);
      // A question that comes now: not for the hand, but the pen answers it, and nothing is drawn behind it.
      await p.evaluate(async () => {
        const { chatStore } = await import(/* @vite-ignore */ "/src/chat-host.ts" as string);
        chatStore.set([...chatStore.items, { kind: "permission", request: { id: "ask-pen", tool: "Bash", title: "ls", offers: ["allow", "deny"], at: new Date().toISOString() } }]);
      });
      const allow = p.locator('[data-permission="ask-pen"]').getByRole("button").first();
      await expect(allow).toBeVisible();
      await allow.evaluate((b) => b.addEventListener("click", () => (b.ownerDocument.body.dataset["pressed"] = "yes")));
      await p.locator(".uink .ink-surface").evaluate((b) => b.addEventListener("pointerdown", () => (b.ownerDocument.body.dataset["drawn"] = "yes")));
      await p.waitForTimeout(700);
      await press(allow);
      await p.waitForTimeout(400);
      await expect(p.locator("body")).not.toHaveAttribute("data-pressed");
      const [x, y] = await middle(p, allow);
      await pen("mousePressed", x, y);
      await pen("mouseReleased", x, y);
      await expect(p.locator("body")).toHaveAttribute("data-pressed", "yes");
      await expect(p.locator("body")).not.toHaveAttribute("data-drawn");
    }
    await press(draw(p));
    await on(p, false);
    await c.close();
  });
}
