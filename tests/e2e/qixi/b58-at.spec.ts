/**
 * In one's own chat an AI is called with an @ (Qixi Q0450; Ben, 2026-12-30: "the @ will be automatically filled in, but you can backspace to
 * delete it to write something like note for self"). An empty Qixi with sign-in and a stand-in service with two models, in both apps, on a
 * computer and at two phones' sizes. Pictures with ZHINU_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { type Stub, STUB_KEY, stubAi } from "../../../packages/server/src/ai/stub.ts";
import { EMPTY } from "../ask.ts";
import { endServer } from "../end-server.ts";
import { goTo, says, yourAis } from "../phone-menus.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 9, BASE = `http://localhost:${PORT}`, SHOTS = process.env.ZHINU_SHOTS;
let server: ChildProcess | undefined, stub: Stub | undefined, mei = "";

const signIn = async (browser: Browser, url: string, size: { width: number; height: number }, phone = false): Promise<Page> => {
  const page = await (await browser.newContext({ viewport: size, ...(phone ? { hasTouch: true, isMobile: true } : {}) })).newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(url);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  return page;
};
const shot = async (p: Page, name: string) => void (SHOTS && (await p.screenshot({ path: `${SHOTS}/at-${name}.png` })));

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stub = await stubAi();
  const tmp = e2eTmp("at-"), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1", ANTHROPIC_BASE_URL: stub.anthropic, ANTHROPIC_API_KEY: "" }, stdio: ["ignore", "pipe", "inherit"] });
  const link = await new Promise<string>((ok, no) => {
    let said = "";
    server!.stdout!.on("data", (d) => {
      said += d;
      const m = /\/sign-in#([\w-]{43})/.exec(said);
      if (m) ok(`${BASE}/sign-in#${m[1]}`);
    });
    server!.on("exit", (c) => no(new Error(`the server ended (${c}): ${said}`)));
  });
  const ben = await signIn(browser, link, { width: 1360, height: 900 });
  await expect(ben.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await ben.getByRole("button", { name: "Settings", exact: true }).click();
  await ben.getByRole("tab", { name: /^Server/ }).click();
  const models = ben.getByRole("list", { name: "Server AI" });
  for (const name of ["Sonnet 5.6", "Haiku 5.5"]) {
    await ben.getByRole("button", { name: "Add a model…" }).click();
    const form = ben.getByRole("group", { name: "Add a model" });
    if (name === "Sonnet 5.6") {
      await form.getByLabel("The key", { exact: true }).fill(STUB_KEY);
      await form.getByLabel("A name for the key").fill("Key");
      await form.getByRole("button", { name: "Check and save" }).click();
    }
    await form.getByLabel("Model", { exact: true }).selectOption({ label: name });
    await form.getByLabel("Price in").fill("2");
    await form.getByLabel("Price out").fill("10");
    await form.getByRole("button", { name: "Add", exact: true }).click();
    await models.getByLabel(`${name}, Day`).fill("10");
    await models.getByLabel(`${name}, Day`).press("Enter");
    await expect(models.getByLabel(`${name}, Day`)).toHaveValue("10.00");
  }
  await ben.getByRole("button", { name: "Invite someone…" }).click();
  const invite = ben.getByRole("group", { name: "Invite someone" });
  await invite.getByLabel("Their name").fill("Mei");
  await invite.getByLabel("Permissions").selectOption({ label: "Editor" });
  for (const name of ["Sonnet 5.6", "Haiku 5.5"]) await invite.getByRole("button", { name }).click();
  await invite.getByRole("button", { name: "Make a link" }).click();
  mei = await invite.getByLabel("Their link").inputValue();
  await ben.context().close();
});
test.afterAll(async () => {
  await endServer(server);
  stub?.close();
});

/** Mei signs in once; each size is another page of hers. */
let state: Awaited<ReturnType<ReturnType<Page["context"]>["storageState"]>> | undefined;
for (const [name, size] of [["computer", { width: 1360, height: 820 }], ["412x915", { width: 412, height: 915 }], ["360x780", { width: 360, height: 780 }]] as const)
  for (const app of ["zhinu", "niulang"] as const)
    test(`the box calls an AI with its @, and without one it is a note: ${app}, ${name}`, async ({ browser }) => {
      test.setTimeout(150_000);
      const phone = name !== "computer";
      if (!state) {
        const first = await signIn(browser, mei, { width: 1360, height: 820 });
        await expect(first.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
        state = await first.context().storageState();
        await first.context().close();
      }
      const p = await (await browser.newContext({ viewport: size, storageState: state, ...(phone ? { hasTouch: true, isMobile: true } : {}) })).newPage();
      p.setDefaultTimeout(20_000);
      await p.goto(app === "zhinu" ? BASE : `${BASE}/niulang/`);
      const box = says(p), send = p.getByRole("button", { name: "Send", exact: true }), line = p.locator(".chat-call"), talk = p.locator(".chat"), list = p.getByRole("listbox", { name: "Call an AI" });
      const note = p.getByTestId("phone-note").getByRole("button", { name: "OK" });
      await expect(box).toHaveValue("@Sonnet 5.6 ", { timeout: 60_000 });
      if (phone) {
        if (await note.isVisible()) await note.tap();
        await goTo(p, "Chat");
      }
      const words = `for ${app} at ${name}`;

      // Untouched it is an empty box, and the list of AIs is gone.
      // A phone has no Send until there is something to send.
      await (phone ? expect(send).toHaveCount(0) : expect(send).toBeDisabled());
      await expect(line).toHaveCount(0);
      await expect(p.getByRole("combobox", { name: "AI", exact: true })).toHaveCount(0);
      if (phone) await expect(p.locator(".chat-hint-after")).toContainText("Only me: ask");
      // On the line of the @, not over or under it.
      const hint = (await p.locator(".chat-hint-after").filter({ visible: true }).boundingBox())!, field = (await box.boundingBox())!;
      expect(Math.abs(hint.y - field.y)).toBeLessThan(2);
      expect(Math.abs(hint.x - field.x)).toBeLessThan(2);
      await shot(p, `${app}-${name}-1-untouched`);

      // The words go to the one that is filled in, without its @, and it stands there again.
      await box.click();
      await box.pressSequentially(`what is this, ${words}?`);
      await expect(box).toHaveValue(`@Sonnet 5.6 what is this, ${words}?`);
      await send.click();
      const question = talk.locator(".msg-user", { hasText: `what is this, ${words}?` });
      await expect(question.locator(".room-at")).toHaveText("@Sonnet 5.6 ");
      await expect(talk.locator(".msg-ai", { hasText: `sonnet-5-6 heard: ` }).filter({ hasText: `what is this, ${words}?` })).toBeVisible({ timeout: 30_000 });
      await expect(box).toHaveValue("@Sonnet 5.6 ");

      // One Backspace takes it away: a note, which no AI gets.
      const asked = stub!.calls.length;
      await box.click();
      await box.press("Backspace");
      await expect(box).toHaveValue("");
      await box.pressSequentially(`the long screws are in the drawer, ${words}`);
      await expect(line).toContainText("A note to yourself. No AI gets it.");
      await shot(p, `${app}-${name}-2-note`);
      await send.click();
      await expect(talk.locator(".msg-note", { hasText: `in the drawer, ${words}` })).toBeVisible();
      await expect(box).toHaveValue("@Sonnet 5.6 ");
      await expect(line).toHaveCount(0);
      expect(stub!.calls.length).toBe(asked);

      // Another one, from the small list: for this message only.
      await box.click();
      await box.press("Backspace");
      await box.pressSequentially("@");
      await expect(list.getByRole("option")).toHaveCount(2);
      await shot(p, `${app}-${name}-3-list`);
      await list.getByRole("option", { name: /^Haiku 5\.5/ }).click();
      await expect(box).toHaveValue("@Haiku 5.5 ");
      await box.pressSequentially(`and you, ${words}?`);
      await box.pressSequentially(" @Sonnet 5.6 too");
      await expect(line).toContainText("Only Haiku 5.5 gets this: a message goes to the first AI you call.");
      await shot(p, `${app}-${name}-4-two`);
      await p.keyboard.press("Escape");
      await send.click();
      const other = talk.locator(".msg-ai", { hasText: "haiku-5-5 heard: " }).filter({ hasText: `and you, ${words}?` });
      await expect(other).toBeVisible({ timeout: 30_000 });
      await expect(box).toHaveValue("@Sonnet 5.6 ");
      // It was told what came before, and never the note.
      const told = JSON.stringify(stub!.calls.slice(asked).map((c) => c.body));
      expect(told).toContain(`what is this, ${words}?`);
      expect(told).not.toContain("the long screws");

      // A command needs no AI, with the @ before it too.
      const before = stub!.calls.length;
      await box.pressSequentially("/help");
      await send.click();
      await expect(talk.locator(".msg-info, .msg-ai").last()).toContainText("/");
      expect(stub!.calls.length).toBe(before);
      await expect(box).toHaveValue(EMPTY);

      // Nothing is cut off, and all of it is there after a reload.
      expect(await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await p.reload();
      await expect(talk.locator(".msg-note", { hasText: `in the drawer, ${words}` })).toHaveCount(1, { timeout: 60_000 });
      await expect(talk.locator(".msg-user", { hasText: `and you, ${words}?` }).locator(".room-at").first()).toHaveText("@Haiku 5.5 ");
      await shot(p, `${app}-${name}-5-reloaded`);
      // Which one is filled in didn't change, and is picked in Your account.
      const answers = (await yourAis(p)).getByRole("combobox", { name: "Answers in your chat" });
      await expect(answers.locator("option:checked")).toHaveText("Server AI: Sonnet 5.6");
      if (name !== "412x915") await shot(p, `${app}-${name}-6-account`);
      await answers.selectOption({ label: "Server AI: Haiku 5.5" });
      if (phone) await goTo(p, "Chat");
      await expect(box).toHaveValue("@Haiku 5.5 ");
      await (await yourAis(p)).getByRole("combobox", { name: "Answers in your chat" }).selectOption({ label: "Server AI: Sonnet 5.6" });
      await p.context().close();
    });
