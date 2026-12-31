/**
 * AIs called in a shared room by their person's name (batch 58, Q0220), with a made-up AI: Ben on a computer, Mei on a phone.
 * Pictures with ZHINU_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { connectSession, type SessionClient } from "@zhinu/core";
import { type Stub, STUB_KEY, stubAi } from "../../../packages/server/src/ai/stub.ts";
import { saysOk } from "../../../packages/server/src/safety/says-ok.fixture.ts";
import { endServer } from "../end-server.ts";
import { goTo, pick } from "../phone-menus.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 30, BASE = `http://localhost:${PORT}`, SHOTS = process.env.ZHINU_SHOTS;
let server: ChildProcess | undefined, stub: Stub, link = "";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  stub = await stubAi();
  const tmp = e2eTmp("room-ais-"), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1", ANTHROPIC_BASE_URL: stub.anthropic, QIXI_OWN_AI_ADDRESSES: stub.url }, stdio: ["ignore", "pipe", "inherit"] });
  link = await new Promise<string>((ok, no) => {
    let said = "";
    server!.stdout!.on("data", (d) => {
      said += d;
      const m = /\/sign-in#([\w-]{43})/.exec(said);
      if (m) ok(`${BASE}/sign-in#${m[1]}`);
    });
    server!.on("exit", (c) => no(new Error(`the server ended (${c}): ${said}`)));
  });
});
test.afterAll(async () => {
  await endServer(server);
  stub?.close();
});

const signIn = async (browser: Browser, url: string, phone: boolean): Promise<Page> => {
  const page = await (await browser.newContext(phone ? { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true } : { viewport: { width: 1360, height: 900 } })).newPage();
  page.setDefaultTimeout(20_000);
  // On GitHub a page was back at the sign-in page (2026-12-29): says where it goes and which request was refused.
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) console.log(`${phone ? "phone" : "computer"} at ${new URL(f.url()).pathname}`); });
  page.on("response", (r) => { if (r.status() === 401 || r.status() === 403) console.log(`refused (${r.status()}): ${new URL(r.url()).pathname}`); });
  await page.goto(url);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".chat-frame")).toBeAttached({ timeout: 60_000 });
  if (!phone) await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  return page;
};
const sessionOf = async (page: Page): Promise<SessionClient> => {
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const Socket = class extends WebSocket { constructor(url: string) { super(url, { headers: { cookie, origin: BASE } } as never); } };
  return saysOk(await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" }, Socket as never, 20_000));
};
const shot = async (p: Page, name: string) => {
  // Nothing of the room is wider than its window.
  if (await p.getByTestId("room").isVisible()) expect(await p.getByTestId("room").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(250);
    await p.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
};

test("a person's AIs answer to their name in a room at once, others' only once their person lets them, and whoever writes there can pause them", async ({ browser }) => {
  test.setTimeout(240_000);
  const ben = await signIn(browser, link, false), api = await sessionOf(ben), room = ben.getByTestId("room"), box = room.getByRole("textbox", { name: "Message" });
  await api.call("ai.own.set", { kind: "anthropic", key: STUB_KEY, model: "claude-opus-5-6", keep: true });
  await api.call("ai.own.set", { kind: "compat", key: STUB_KEY, baseUrl: stub.compat, model: "big-model", keep: true });
  await api.call("ai.choose", { choice: "own:anthropic" });
  const mei = await signIn(browser, `${BASE}${(await api.call("access.invite", { person: "Mei", level: "editor" })).path}`, true), hers = mei.getByTestId("room"), her = hers.getByRole("textbox", { name: "Message" });
  await sessionOf(mei);
  await ben.locator(".chat-chats-button").first().click();
  const chats = ben.getByRole("complementary", { name: "Chats" });
  await chats.getByRole("button", { name: "Shared", exact: true }).click();
  await chats.getByRole("button", { name: /^General/ }).click();

  // @ offers one's own, and the box says who will answer and where the words go.
  await box.fill("@my");
  await expect(room.getByRole("option", { name: /^@?my agent/ })).toContainText("Claude");
  await expect(room.getByRole("option", { name: /^@?my big-model/ })).toBeVisible();
  await shot(ben, "room-ais-at");
  let go = () => {};
  const wait = new Promise<void>((ok) => (go = ok));
  stub.wait = () => wait;
  stub.say = () => "I would measure the current at the start first: a pump that is stuck draws its full current at once.";
  await box.fill("@my agent and @my big-model, what do you think about the pump?");
  await expect(room.locator(".room-calling")).toContainText("Your Claude and your big-model will answer: the newest messages here go to");
  await room.getByRole("button", { name: "Send" }).click();
  await expect(room.getByRole("button", { name: "Stop Ben's Claude" })).toBeVisible();
  await expect(room.locator(".room-at")).toHaveText(["@my agent", "@my big-model"]);
  await shot(ben, "room-ais-writing");
  await room.getByRole("button", { name: "Stop Ben's big-model" }).click();
  await expect(room).toContainText("Stopped by Ben");
  go();
  const answer = room.locator(".room-msg", { hasText: "I would measure" });
  await expect(answer).toContainText("Ben's Claude");
  await expect(answer).toContainText("AI \u00b7 claude-opus-5-6");
  await expect(room.getByRole("button", { name: "Stop Ben's Claude" })).toHaveCount(0);
  await shot(ben, "room-ais-answered");

  // Somebody else, on a phone: not offered, and told why nobody answers.
  await goTo(mei, "Chat");
  await pick(mei, "Which chat", /General/);
  await her.fill("@Ben");
  await expect(hers.getByRole("option", { name: /^@?Ben/ }).first()).toBeVisible();
  await expect(hers.getByRole("option", { name: /Claude/ })).toHaveCount(0);
  await her.fill("@Ben's Claude is it stuck?");
  await hers.getByRole("button", { name: "Send" }).tap();
  await expect(hers).toContainText("Ben's Claude isn't open to others: Ben says who may call it.");
  await shot(mei, "room-ais-phone-not");

  // Ben opens them in Your account; each call is asked first, as it is for the coding agent.
  await ben.getByRole("button", { name: "Settings", exact: true }).click();
  await ben.getByRole("tab", { name: "Your account" }).click();
  await ben.getByRole("button", { name: "Open your account" }).click();
  const agent = ben.getByRole("region", { name: "Your agent" }), what = agent.getByRole("radiogroup", { name: "What they may call" });
  await expect(what.getByRole("radio", { name: "Only my coding agent" })).toBeChecked();
  await expect(agent).toContainText("Your chat AIs (Claude, big-model) answer only you");
  await agent.scrollIntoViewIfNeeded();
  await shot(ben, "room-ais-account-shut");
  await what.getByRole("radio", { name: "My chat AIs too" }).click();
  await expect(what.getByRole("radio", { name: "My chat AIs too" })).toBeChecked();
  await expect(agent).toContainText("on your keys, at most 20 times an hour");
  await shot(ben, "room-ais-account");
  stub.say = () => "Yes, it is stuck.";
  await her.fill("@Ben");
  await expect(hers.getByRole("option", { name: /^@?Ben's (agent|Claude)/ }).first()).toContainText("asks Ben first");
  await shot(mei, "room-ais-phone-at");
  await her.fill("@Ben's Claude is it stuck now?");
  await expect(hers.locator(".room-calling")).toContainText("Ben's Claude answers only if Ben says yes");
  await hers.getByRole("button", { name: "Send" }).tap();
  await expect(hers).toContainText("Ben's Claude answers only if Ben says yes.");
  await api.call("rooms.list", {});
  const asks = ben.getByRole("group", { name: "Mei calls your Claude" });
  await expect(asks).toContainText("It uses your own key or allowance");
  await shot(ben, "room-ais-asked");
  await asks.getByRole("button", { name: "Let it answer" }).click();
  await expect(hers.locator(".room-msg", { hasText: "Yes, it is stuck." })).toBeVisible();
  await shot(mei, "room-ais-phone-answer");

  await hers.getByRole("button", { name: "Pause AIs" }).tap();
  await expect(room).toContainText("Mei paused the AIs here");
  await shot(mei, "room-ais-phone-paused");
  await hers.getByRole("button", { name: "Let them go on" }).tap();
  await expect(room.getByText("paused the AIs here")).toHaveCount(0);

  // Ben's setting on a phone's width.
  await ben.setViewportSize({ width: 390, height: 844 });
  await goTo(ben, "Your account");
  await agent.scrollIntoViewIfNeeded();
  expect(await agent.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await shot(ben, "room-ais-account-phone");
});
