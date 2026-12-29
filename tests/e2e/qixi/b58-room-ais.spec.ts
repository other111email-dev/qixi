/**
 * AIs that answer in a shared room by themselves (batch 58, Q0220), with a made-up AI: Ben on a computer, Mei on a phone.
 * Pictures with ZHINU_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { connectSession, type SessionClient } from "@zhinu/core";
import { type Stub, STUB_KEY, stubAi } from "../../../packages/server/src/ai/stub.ts";
import { endServer } from "../end-server.ts";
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
  return connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" }, Socket as never, 20_000);
};
const shot = async (p: Page, name: string) => {
  // Nothing of the room is wider than its window.
  expect(await p.getByTestId("room").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(250);
    await p.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
};

test("two AIs are added to a room and answer there; another person sees them, may not call them until allowed, and can pause them", async ({ browser }) => {
  test.setTimeout(240_000);
  const ben = await signIn(browser, link, false), api = await sessionOf(ben), room = ben.getByTestId("room"), box = room.getByRole("textbox", { name: "Message" });
  const invite = `${BASE}${(await api.call("access.invite", { person: "Mei", level: "editor" })).path}`;
  // The rooms are there once somebody else has come in.
  const mei = await signIn(browser, invite, true), hers = mei.getByTestId("room");
  await ben.locator(".chat-chats-button").first().click();
  await ben.getByRole("complementary", { name: "Chats" }).getByRole("button", { name: "Shared", exact: true }).click();
  // No AI yet: the way to one.
  await ben.getByRole("complementary", { name: "Chats" }).getByRole("button", { name: /^General/ }).click();
  await room.getByRole("button", { name: "Add an AI", exact: true }).click();
  const list = ben.getByRole("group", { name: "AIs in this room" });
  await expect(list).toContainText("You have no AI in Qixi yet.");
  await shot(ben, "room-ais-none");
  await list.getByRole("button", { name: "Choose an AI" }).click();
  await expect(ben.getByRole("button", { name: "Close the list of AIs" })).toBeVisible();
  await ben.getByRole("button", { name: "Close the list of AIs" }).click();
  await api.call("ai.own.set", { kind: "anthropic", key: STUB_KEY, model: "claude-opus-5-6", keep: true });
  await api.call("ai.own.set", { kind: "compat", key: STUB_KEY, baseUrl: stub.compat, model: "big-model", keep: true });
  // Two presses for each.
  await room.getByRole("button", { name: "Add an AI", exact: true }).click();
  await expect(list.getByRole("button", { name: /^Add Claude/ })).toBeVisible();
  await shot(ben, "room-ais-add");
  await list.getByRole("button", { name: /^Add Claude/ }).click();
  await expect(list).toHaveCount(0);
  await room.getByRole("button", { name: /^AIs here: Claude/ }).click();
  await list.getByRole("button", { name: /^Add big-model/ }).click();
  // @ offers them, and the box says who will answer and where the words go.
  await box.fill("@Cla");
  await expect(room.getByRole("option", { name: /^@?Claude/ }).first()).toBeVisible();
  await shot(ben, "room-ais-at");
  let go = () => {};
  const wait = new Promise<void>((ok) => (go = ok));
  stub.wait = () => wait;
  stub.say = () => "I would measure the current at the start first: a pump that is stuck draws its full current at once.";
  await box.fill("@Claude and @big-model, what do you think about the pump?");
  await expect(room.locator(".room-calling")).toContainText("Claude and big-model will answer");
  await room.getByRole("button", { name: "Send" }).click();
  await expect(room.getByRole("button", { name: "Stop Claude" })).toBeVisible();
  await shot(ben, "room-ais-writing");
  await room.getByRole("button", { name: "Stop big-model" }).click();
  await expect(room).toContainText("big-model: Stopped by Ben.");
  go();
  const answer = room.locator(".room-msg", { hasText: "I would measure" });
  await expect(answer).toContainText("AI · Ben's · claude-opus-5-6");
  await expect(room.getByRole("button", { name: "Stop Claude" })).toHaveCount(0);
  await shot(ben, "room-ais-answered");

  await mei.getByRole("button", { name: /^Who reads it/ }).tap();
  await mei.getByRole("group", { name: "Who reads it" }).getByRole("button", { name: "General" }).tap();
  await mei.getByRole("button", { name: /^Windows:/ }).tap();
  await mei.getByRole("group", { name: "Windows" }).getByRole("button", { name: "Whole chat" }).tap();
  await hers.getByRole("textbox", { name: "Message" }).fill("@Claude is it stuck?");
  await expect(hers.locator(".room-calling")).toContainText("Only Ben can call Claude.");
  await hers.getByRole("button", { name: "Send" }).tap();
  await expect(hers).toContainText("Claude: Only Ben can call Claude, until Ben lets others.");
  await shot(mei, "room-ais-phone-not");
  await room.getByRole("button", { name: /^AIs here/ }).click();
  await list.getByRole("group", { name: "Claude" }).getByRole("button", { name: "Others may call it" }).click();
  await expect(list.getByRole("group", { name: "Claude" }).getByRole("button", { name: "Others may call it" })).toHaveAttribute("aria-pressed", "true");
  await shot(ben, "room-ais-list");
  stub.say = () => "Yes, it is stuck.";
  await hers.getByRole("textbox", { name: "Message" }).fill("@Claude is it stuck?");
  await expect(hers.locator(".room-calling")).toContainText("Claude will answer");
  await hers.getByRole("button", { name: "Send" }).tap();
  await expect(hers.locator(".room-msg", { hasText: "Yes, it is stuck." })).toBeVisible();
  await shot(mei, "room-ais-phone-answer");
  await hers.getByRole("button", { name: /^AIs here/ }).tap();
  await expect(mei.getByRole("group", { name: "AIs in this room" }).getByRole("group", { name: "Claude" }).getByRole("button")).toHaveCount(0);
  await shot(mei, "room-ais-phone-list");
  await mei.getByRole("button", { name: "Close the AIs in this room" }).tap();
  await hers.getByRole("button", { name: "Pause AIs" }).tap();
  await expect(room).toContainText("Mei paused the AIs here: none answers.");
  await shot(mei, "room-ais-phone-paused");
  await hers.getByRole("button", { name: "Let them go on" }).tap();
  await expect(room.getByText("paused the AIs here")).toHaveCount(0);
  // From the slim line too: + leads to the list, in the whole chat.
  await mei.locator(".phone-chat-head").getByRole("button", { name: "Close" }).tap();
  await shot(mei, "room-ais-phone-slim");
  await hers.locator(".chat-plus").getByRole("button").first().tap();
  await mei.getByRole("menuitem", { name: "Add an AI to this room…" }).tap();
  await expect(mei.getByRole("group", { name: "AIs in this room" })).toBeVisible();
  // Taken out.
  await list.getByRole("button", { name: "Take big-model out" }).click();
  await expect(room.getByRole("button", { name: "AIs here: Claude" })).toBeVisible();
});
