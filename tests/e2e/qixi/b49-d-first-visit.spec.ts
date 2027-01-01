/**
 * The first visit of someone invited to a Qixi server without Arduino's tools (batch 49): what can't be built there says
 * so in words that are true for them, before they press; fresh examples open without a warning; Niulang on a phone.
 * Ports as the server spec's (QIXI_E2E_PORT + 2 and + 3). Needs the built pages: pnpm --filter @qixi/server-app build:pages
 * Pictures with QIXI_SHOTS=<folder>.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BrowserContextOptions, expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { readServerPort, socketWith } from "../../../packages/mcp/src/find-qixi.ts";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";
import { goTo } from "../phone-menus.ts";
import { pageWidth } from "../page-width.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 2, SHOTS = process.env.QIXI_SHOTS;
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");
test.describe.configure({ mode: "serial" });

let q: ServerBehindProxy | undefined, rpc: SessionClient | undefined;
test.beforeAll(async () => {
  test.setTimeout(180_000);
  q = await serverBehindProxy(PORT, { ARDUINO_PACKAGES: mkdtempSync(join(tmpdir(), "no-arduino-")) });
  rpc = await connectSession(`ws://127.0.0.1:${PORT}/rpc`, { kind: "agent", id: "e2e", model: "e2e", provider: "e2e" } as Actor, socketWith(readServerPort(q.config)?.token) as never, 20_000);
  for (const id of ["knob-arm", "pendulum", "box-with-pins"]) await rpc.call("examples.add", { id });
});
test.afterAll(async () => {
  rpc?.close();
  await q?.stop();
});

async function visit(name: string, o: BrowserContextOptions = {}): Promise<Page> {
  const page = await (await q!.browser.newContext({ viewport: { width: 1360, height: 900 }, ignoreHTTPSErrors: true, ...o })).newPage();
  await page.goto(q!.invite(name, "editor"));
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".conn-live")).toBeAttached({ timeout: 60_000 });
  return page;
}
async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/first-${name}-${colorScheme}.png` });
  }
}
const loaded = (page: Page) => expect(page.getByTestId("viewer").first()).not.toHaveAttribute("data-loaded", "0", { timeout: 90_000 });

test("Niulang: fresh examples open without a warning over their parts", async () => {
  test.setTimeout(180_000);
  const page = await visit("Mei");
  for (const id of ["pendulum", "box-with-pins", "knob-arm"]) {
    await page.goto(`${q!.base}/niulang/?item=${id}`);
    await loaded(page);
    await expect(page.getByTestId("feature-pane")).toContainText("Mates");
    await expect(page.getByTestId("item-status")).toHaveCount(0);
    if (id === "knob-arm") {
      await expect(page.getByRole("button", { name: "Play", exact: true }).first()).toBeDisabled();
      const says = page.getByText(/Knob dimmer comes built and plays here right away/).first();
      await expect(says).toBeVisible();
      await expect(says).toContainText(/server.*Its owner can/);
      await expect(page.getByText(/Install the Arduino IDE/)).toHaveCount(0);
    }
    await shots(page, id);
  }
  await page.context().close();
});

test("Zhinü: a changed program says before Run that this server can't build it; the guided step too", async () => {
  test.setTimeout(120_000);
  const page = await visit("Li");
  await page.goto(`${q!.base}/?design=my/knob-arm`);
  await expect(page.locator(".conn-live")).toBeAttached({ timeout: 60_000 });
  await page.locator('[data-files-tab="workspace"]').click();
  await page.getByRole("combobox", { name: "Find a cell" }).click();
  await page.locator('[data-value="__example__blink"]').click();
  const card = page.getByRole("dialog", { name: "Walkthrough" });
  await expect(card).toContainText("First project: Blink", { timeout: 30_000 });
  for (let i = 0; i < 3; i++) await card.getByRole("button", { name: /Next/ }).click();
  await expect(card).toContainText("Make it faster");
  await expect(card).toContainText(/Its owner can (add them|change that)/);
  await expect(card).not.toContainText("your computer");
  await shots(page, "guide");
  await rpc!.call("cell.open", { id: "my/blink" });
  const f = await rpc!.call("code.read", { program: "blink", file: "blink.ino" });
  await rpc!.call("code.write", { program: "blink", files: { "blink.ino": f.text.replaceAll("delay(500)", "delay(100)") }, fileHashes: { "blink.ino": f.hash }, why: "e2e" });
  const list = await rpc!.call("code.list", {});
  expect(list.noBuild).toMatch(/sudo qixi-server arduino|bubblewrap/); // the owner's agent: how
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-code", { detail: {} })));
  const code = page.getByTestId("code-window");
  await expect(code).toBeVisible();
  await code.getByRole("button", { name: "Source" }).click();
  await expect(code.getByTestId("cant-build")).toContainText(/Its owner can.*Run plays the program as it was last built/);
  await shots(page, "code");
  await page.context().close();
});

test("Niulang on a phone: the picture alone, one note, and the Chat window", async () => {
  test.setTimeout(120_000);
  const page = await visit("Ann", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await page.goto(`${q!.base}/niulang/?item=pendulum`);
  await loaded(page);
  // The Chat is a window that is kept behind the picture (Q0280): not seen, not under a finger, and nothing in it can take the focus.
  await expect(page.getByText("Your chat has no AI yet").filter({ visible: true })).toHaveCount(0);
  expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".chat, .chat *")].filter((e) => {
    e.focus?.();
    const r = e.getBoundingClientRect(), at = r.width && r.height ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
    return !e.closest(".phone-foot") && (e.checkVisibility({ visibilityProperty: true }) || document.activeElement === e || (!!at && e.contains(at)));
  }).map((e) => `${e.tagName}.${e.className}`))).toEqual([]);
  expect((await page.getByTestId("viewer").boundingBox())!.width).toBeGreaterThan(330);
  const note = page.getByTestId("phone-note");
  await expect(note).toContainText("mainly for looking");
  await shots(page, "phone");
  await note.getByRole("button", { name: "OK" }).click();
  await expect(note).toHaveCount(0);
  // The chat is one of the windows (Q0280).
  await goTo(page, "Chat");
  await expect(page.getByText("Your chat has no AI yet")).toBeVisible(); // nobody has opened one to her
  const chat = page.locator(".chat");
  await expect(chat).toHaveCount(1);
  expect((await chat.boundingBox())!.width).toBeGreaterThan(300);
  await shots(page, "phone-chat");
  await page.reload();
  await loaded(page);
  await expect(note).toHaveCount(0);
  expect(await pageWidth(page)).toBeLessThanOrEqual(390);
  await page.context().close();
});
