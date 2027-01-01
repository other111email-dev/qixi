/**
 * A shared room linked with Discord (Q0340): the dialog with its code, the mark that everybody sees, the messages from
 * there and the end of it, against a stand-in Discord on this computer. Also 390 px wide. Pictures with ZHINU_SHOTS=<folder>.
 * Run: cd tests/e2e && QIXI_E2E_OWN=1 QIXI_E2E_PORT=7800 npx playwright test -c qixi/playwright.config.ts --workers=1 qixi/b58-discord.spec.ts
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { STAND_IN_APP, STAND_IN_TOKEN, type StandInDiscord, standInDiscord } from "../../../packages/server/src/discord/stand-in-discord.ts";
import { accountButton } from "../account-menu.ts";
import { endServer } from "../end-server.ts";
import { goTo } from "../phone-menus.ts";
import { e2eTmp } from "../run-tmp.ts";
import { pageWidth } from "../page-width.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 1, BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.ZHINU_SHOTS;
let server: ChildProcess | undefined, link = "", d: StandInDiscord;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  d = await standInDiscord();
  const tmp = e2eTmp("discord-"), ws = join(tmp, "Qixi"), token = join(tmp, "token");
  mkdirSync(ws);
  writeFileSync(token, `${STAND_IN_TOKEN}\n`, { mode: 0o600 });
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], {
    cwd: join(import.meta.dirname, "../../.."), stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1", DISCORD_BOT_TOKEN_FILE: token, DISCORD_APP_ID: STAND_IN_APP, QIXI_DISCORD_STAND_IN: d.base },
  });
  link = await new Promise<string>((ok, no) => {
    let said = "";
    server!.stdout!.on("data", (x) => {
      said += x;
      const m = /\/sign-in#([\w-]{43})/.exec(said);
      if (m) ok(`${BASE}/sign-in#${m[1]}`);
    });
    server!.on("exit", (c) => no(new Error(`the server ended (${c}): ${said}`)));
  });
});
test.afterAll(async () => {
  await endServer(server);
  await d?.close();
});

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SHOTS, `${name}-${colorScheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
};
/** Nothing of it is wider than the window. */
const fits = async (page: Page, what: string) => {
  const b = (await page.getByTestId(what).boundingBox())!;
  expect([b.x >= 0, b.x + b.width <= page.viewportSize()!.width]).toEqual([true, true]);
};
const chat = (page: Page) => page.locator(".chat-frame"), menu = (page: Page) => page.locator(".chat-chats-button:visible").first();

const openList = (page: Page) => expect(async () => {
  if (!(await page.getByTestId("room-list").isVisible())) await menu(page).click({ timeout: 3000 });
  await expect(page.getByTestId("room-list")).toBeVisible({ timeout: 3000 });
}).toPass({ timeout: 30_000 });

test("a room gets a code, is linked, shows it, carries both ways and is unlinked; also on a phone", async ({ page }) => {
  test.setTimeout(200_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(link);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });

  // Somebody alone: with Discord there the shared rooms are.
  await menu(page).click();
  await chat(page).getByRole("button", { name: /^Shared/ }).click();
  await expect(page.getByTestId("room")).toBeVisible();
  await openList(page);
  await page.getByRole("button", { name: "More for General" }).click();
  await page.getByRole("menuitem", { name: "Link with Discord…" }).click();
  await expect(page.getByTestId("discord-link")).toContainText("Everybody who reads that channel reads it");
  await shot(page, "1-dialog");
  await page.getByRole("button", { name: "Make a code" }).click();
  const typed = await page.getByTestId("discord-code").innerText();
  expect(typed).toMatch(/^\/qixi link [A-Z2-9]{4}-[A-Z2-9]{4}$/);
  await shot(page, "2-code");

  const kai = d.user("Kai"), guild = d.guild("Robotics Club"), channel = d.channel(guild, "motor-board");
  d.mayRoles(guild, false); // as on a server that added the app before Q0460
  expect(await d.type(channel, kai, "link", { code: typed.split(" ").at(-1)! })).toContain("Linked");
  await expect(page.getByTestId("discord-link")).toContainText("Linked with #motor-board in Robotics Club.");
  await expect(page.getByTestId("discord-hint")).toHaveText("To have agents in the @ list of Robotics Club, in colour, somebody there turns on Manage Roles for the role “Qixi Test” (Server Settings, Roles).");
  await shot(page, "2b-manage-roles");
  d.mayRoles(guild, true);
  await expect(page.getByTestId("discord-hint")).toHaveCount(0);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("room-list")).toContainText("Linked with Discord");
  await page.getByTestId("room-list").getByRole("button", { name: /^General/ }).click();
  await expect(page.getByTestId("room-discord")).toHaveText("Linked with Discord: everybody in #motor-board of Robotics Club reads what is written here.");

  await page.getByTestId("room").getByRole("textbox", { name: "Message" }).fill("Which **gate driver** did we use?");
  await page.getByTestId("room").getByRole("button", { name: "Send" }).click();
  // The first one in a room waits for the OK to the rules (Q0420), and nothing is in Discord before.
  await expect(page.getByTestId("ask-card")).toContainText("Before you write to others");
  expect(d.messages(channel).map((x) => x.content)).not.toContain("Which **gate driver** did we use?");
  await page.getByTestId("ask-card").getByRole("button", { name: "OK" }).click();
  await expect.poll(() => d.messages(channel).at(-1)!.content).toBe("Which **gate driver** did we use?");
  const said = d.write(channel, kai, "The DRV8323. <img src=x onerror=alert(1)> @Codex please change it");
  const m = page.locator(".room-msg", { hasText: "The DRV8323" });
  await expect(m).toContainText("from Discord");
  await expect(m.locator("img")).toHaveCount(0);
  d.edit(said, "The DRV8323RS, sorry.");
  await expect(page.locator(".room-msg", { hasText: "DRV8323RS, sorry" })).toContainText("edited");
  await shot(page, "3-room");

  // Who may call one's agent, and one's own account there (Q0380): in Your account, while the room is linked.
  const agent = page.getByRole("region", { name: "Your agents" }), there = agent.getByRole("radiogroup", { name: "Who may call your agents on Discord" }), linked = page.getByRole("region", { name: "Linked accounts" });
  await accountButton(page).click();
  await page.getByRole("menuitem", { name: "Your account…" }).click();
  await expect(there.getByRole("radio", { name: "Nobody" })).toBeChecked();
  await there.getByRole("radio", { name: "Ask me first" }).click();
  await expect(there.getByRole("radio", { name: "Ask me first" })).toBeChecked();
  // One account there by itself (Q0572): it may, everybody else asks first.
  await there.getByRole("radio", { name: "Fine grained" }).click();
  const rules = agent.getByRole("group", { name: "Rules for Discord" });
  await rules.getByRole("combobox", { name: "Add a rule" }).selectOption("Kai");
  await rules.getByRole("group", { name: "Rule for Kai" }).getByRole("combobox", { name: "May", exact: true }).selectOption("Talk");
  await expect(rules.getByRole("group", { name: "Rule for everyone else" }).getByRole("combobox")).toHaveValue("ask");
  await linked.getByRole("button", { name: "Link Discord" }).click();
  const mine = await linked.getByTestId("discord-me").innerText();
  expect(mine).toMatch(/^\/qixi-me link [A-Z2-9]{4}-[A-Z2-9]{4}$/);
  await linked.scrollIntoViewIfNeeded();
  await shot(page, "3a-your-agent");
  const own = d.user("my_name_there");
  expect(await d.type(channel, own, "link", { me: true, code: mine.split(" ").at(-1)! })).toMatch(/^Almost done/);
  await expect(linked.getByRole("alert")).toContainText("my_name_there typed your code on Discord. Is that you?", { timeout: 15_000 });
  await linked.scrollIntoViewIfNeeded();
  await shot(page, "3a2-is-that-you");
  await linked.getByRole("button", { name: "Yes, that's me" }).click();
  await expect(linked.getByRole("group", { name: "Discord" })).toContainText("my_name_there", { timeout: 15_000 });
  await there.getByRole("radio", { name: "All" }).click();
  await expect(agent).toContainText("Everybody who can write in a linked channel.");
  d.write(channel, own, "@my agent is it the RS version?");
  // The agent is in Discord's own @ list now (Q0460), and a mention of it reads as its name here.
  // It waits ten seconds first: somebody may only be trying the buttons.
  await expect.poll(() => d.roles(guild).map((r) => r.name), { timeout: 30_000 }).toEqual([expect.stringMatching(/'s agent$/)]);
  const role = d.roles(guild)[0]!;
  d.write(channel, kai, `<@&${role.id}> which driver is it?`);
  await page.setViewportSize({ width: 390, height: 844 });
  await goTo(page, "Your account");
  await agent.scrollIntoViewIfNeeded();
  expect(await agent.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await shot(page, "3b-your-agent-phone");
  await goTo(page, "Chat");
  await expect(page.locator(".room-msg", { hasText: "is it the RS version" })).toContainText(", from Discord");
  const called = page.locator(".room-msg", { hasText: "which driver is it?" });
  await expect(called).toContainText(`@${role.name} which driver is it?`);
  await expect(called.locator(".room-at")).toHaveText(`@${role.name}`);

  // A phone: the same mark in the talk, and the end of it from the list.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: /^Windows: .*Chat: General/ })).toBeVisible();
  await goTo(page, "Chat");
  await expect(page.getByTestId("room-discord")).toBeVisible();
  await fits(page, "room-discord");
  await shot(page, "4-phone-room");
  await openList(page);
  await page.getByRole("button", { name: "More for General" }).click();
  await page.getByRole("menuitem", { name: "End the link with Discord…" }).click();
  await fits(page, "discord-link");
  await shot(page, "5-phone-end");
  await page.getByRole("button", { name: "End the link", exact: true }).click();
  await expect(page.getByTestId("room-list")).not.toContainText("Linked with Discord");
  await expect.poll(() => d.hooks().length).toBe(0);
  await expect.poll(() => d.roles(guild)).toEqual([]);
  expect(d.messages(channel).at(-1)!.content).toContain("isn't linked with Qixi any more");
  await page.getByRole("button", { name: "More for General" }).click();
  await page.getByRole("menuitem", { name: "Link with Discord…" }).click();
  await fits(page, "discord-link");
  await shot(page, "6-phone-dialog");
  await page.getByRole("button", { name: "Make a code" }).click();
  await expect(page.getByTestId("discord-code")).toBeVisible();
  await fits(page, "discord-link");
  await shot(page, "6-phone-code");
  expect(await pageWidth(page)).toBeLessThanOrEqual(390);

  // The server's owner sees how it stands.
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Server", exact: true }).click();
  const here = page.getByRole("region", { name: "Discord" });
  await expect(here).toContainText("Connected as Qixi Test. No room is linked yet");
  await here.scrollIntoViewIfNeeded();
  await shot(page, "7-settings");
  expect(errors).toEqual([]);
});
