/**
 * Holding a message on a phone (Ben, 2026-12-31: "tap and hold not working … I like signal better. Can you make same work in slim chat too?"),
 * with real touches in one's own chat: what one wrote has the menu too, the page goes dark around it, and no words are marked by the hold.
 * The same in the Chat window and in the talk over the drawing. (Rooms: qixi/b58-safety.spec.ts.)
 */
import { expect, type Page, test } from "@playwright/test";
import { goTo, says } from "./phone-menus.ts";

test.use({ viewport: { width: 393, height: 851 }, hasTouch: true, isMobile: true, permissions: ["clipboard-read", "clipboard-write"] });
const SHOTS = process.env["ZHINU_SHOTS"] ?? "shots";

async function hold(page: Page, at: ReturnType<Page["locator"]>) {
  const cdp = await page.context().newCDPSession(page), b = (await at.boundingBox())!, p = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [p] });
  await page.waitForTimeout(800);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
const marked = (page: Page) => page.evaluate(() => String(getSelection()));

test("a held message: lit, with Reply, Copy text and Select words; in the Chat window and over the drawing", async ({ page }) => {
  await page.goto("/?design=fixture%2Frc_filter");
  await expect(page.locator(".app[data-design]")).toBeVisible({ timeout: 30_000 });
  const menu = page.getByRole("menu", { name: "This message" }), item = (n: string) => menu.getByRole("menuitem", { name: n }), said = page.locator(".chat-said", { hasText: "barrel jack" }).first();
  for (const where of ["Chat", "Schematic"]) {
    await goTo(page, where);
    if (where === "Chat") (await says(page).fill("2pin or USB or barrel jack for voltage input"), await page.getByRole("button", { name: /^Send/ }).filter({ visible: true }).click());
    await expect(said).toBeVisible();
    await hold(page, said);
    await expect(menu).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".message-lit")).toBeVisible();
    expect(await marked(page)).toBe("");
    await page.screenshot({ path: `${SHOTS}/hold-${where}.png` });
    await item("Copy text").tap();
    await expect(menu).toHaveCount(0);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("2pin or USB or barrel jack for voltage input");
    // The words alone, when asked for.
    await hold(page, said);
    await item("Select words").tap();
    expect(await marked(page)).toContain("barrel jack");
    await page.evaluate(() => getSelection()!.removeAllRanges());
    // An answer to it, quoted.
    await hold(page, said);
    await item("Reply").tap();
    const strip = page.getByRole("group", { name: "Your answer to" });
    await expect(strip).toContainText("barrel jack");
    await expect(says(page)).toBeFocused();
    await expect(says(page)).toHaveValue("");
    await page.screenshot({ path: `${SHOTS}/reply-${where}.png` });
    if (where === "Chat") await strip.getByRole("button", { name: "Answer without the quote" }).tap();
    else {
      await says(page).fill("2 pins it is");
      await page.getByRole("button", { name: /^Send/ }).filter({ visible: true }).click();
      const answer = page.locator(".chat-said", { hasText: "2 pins it is" });
      await expect(answer.locator(".room-quote")).toContainText("barrel jack");
      await page.screenshot({ path: `${SHOTS}/replied-${where}.png` });
    }
    await expect(strip).toHaveCount(0);
    // A tap beside it closes it.
    await hold(page, said);
    await expect(menu).toBeVisible();
    await page.touchscreen.tap(196, 60);
    await expect(menu).toHaveCount(0);
  }
});
