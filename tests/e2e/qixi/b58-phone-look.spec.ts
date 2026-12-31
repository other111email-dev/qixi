/**
 * A person's own chat on a phone (Q0360; Ben, 2026-12-30): who wrote each message, the button that says "Chat", no 🎤 by default, and
 * the drawing showing through the talk when they switch it on in Your account. Pictures with ZHINU_SHOTS=<folder>.
 * Run: cd tests/e2e && QIXI_E2E_PORT=6710 npx playwright test -c qixi/playwright.config.ts --workers=1 b58-phone-look
 */
import { expect, type Page, test } from "@playwright/test";
import { goTo } from "../phone-menus.ts";

const SHOTS = process.env.ZHINU_SHOTS;
const say = (p: Page, items: unknown[]) => p.evaluate(async ([path, items]) => {
  const { chatStore } = (await import(/* @vite-ignore */ path as string)) as { chatStore: { items: unknown[]; set(i: unknown[]): void } };
  chatStore.set([...chatStore.items, ...(items as unknown[])]);
}, ["/src/chat-host.ts", items] as const);

test("names over messages, a short button, no microphone, and see-through bubbles from Your account", async ({ browser }) => {
  test.setTimeout(150_000);
  const p = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })).newPage();
  await p.goto("/?design=fixture%2Frc_filter");
  await expect(p.locator(".schematic canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
  await say(p, [
    { kind: "user", text: "please make simple cube with hole" }, { kind: "text", text: "The cube is there: 20 mm, with a 5 mm hole.", by: "Codex, model “gpt-6-luna” as the program on their computer says" },
    { kind: "user", text: "round its edges" }, { kind: "text", text: "Rounded by 2 mm. ".repeat(6), by: "claude-sonnet-5-6" },
  ]);
  const list = p.locator(".phone-foot .chat:not([hidden]) .chat-list");
  await expect(list.locator(".msg-from")).toHaveText(["GPT-6 Luna (Codex)", "Claude Sonnet 5.6"]);
  expect(await list.locator(".msg-user").first().evaluate((e) => getComputedStyle(e, "::before").content)).toBe('"You"');
  await expect(p.locator(".chat-input .mic").filter({ visible: true })).toHaveCount(0);
  const answer = list.locator("> *").filter({ hasText: "Rounded" });
  const alpha = () => answer.evaluate((e) => { const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!; c.fillStyle = getComputedStyle(e).backgroundColor; c.fillRect(0, 0, 1, 1); return c.getImageData(0, 0, 1, 1).data[3]!; });
  expect(await alpha()).toBe(255);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/look-solid.png` });

  await goTo(p, "Your account");
  const part = p.getByRole("region", { name: "On your phone" });
  await part.getByRole("checkbox", { name: "Schematic" }).check();
  await expect.poll(alpha).toBe(255); // over this page of text it stays solid;
  if (SHOTS) await part.scrollIntoViewIfNeeded(), await p.screenshot({ path: `${SHOTS}/look-account.png` });
  await part.getByRole("checkbox", { name: /^Microphone/ }).check();
  await goTo(p, "Schematic");
  await expect.poll(alpha).toBeLessThan(200);
  await expect(p.locator(".chat-input .mic").filter({ visible: true })).toHaveCount(1);
  for (const colorScheme of SHOTS ? ["light", "dark"] as const : []) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${SHOTS}/look-clear-${colorScheme}.png` });
  }
  // Each window by itself, the other app's 3D too.
  await p.goto("/niulang/?item=ecc83-enclosure");
  await expect(p.getByTestId("viewer").first()).toHaveAttribute("data-loaded", /^[1-9]/, { timeout: 60_000 });
  const html = p.locator("html");
  await expect(p.locator(".chat-input .mic").filter({ visible: true })).toHaveCount(1); // the preferences are here
  await expect(html).not.toHaveAttribute("data-clear-talk"); // only the schematic was chosen
  await goTo(p, "Your account");
  await part.getByRole("checkbox", { name: "3D" }).check();
  await goTo(p, "3D");
  await expect(html).toHaveAttribute("data-clear-talk", "");
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/look-clear-3d.png` });
  await goTo(p, "Your account");
  for (const c of await part.getByRole("checkbox").all()) await c.uncheck();
  await p.context().close();
});
