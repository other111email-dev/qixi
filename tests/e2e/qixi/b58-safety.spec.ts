/**
 * Asked before a chat first goes to an AI, the rules before one writes to others, Report… and Block (Q0420), as three people in their own
 * browsers have them, wide and on a phone. A Qixi of its own; its AI is made up. Pictures with ZHINU_SHOTS=<folder>.
 * Run: cd tests/e2e && QIXI_E2E_OWN=1 QIXI_E2E_PORT=7480 npx playwright test -c qixi/playwright.config.ts --workers=1 b58-safety
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { connectSession, RULES_VERSION, type SessionClient } from "@zhinu/core";
import { type Stub, STUB_KEY, stubAi } from "../../../packages/server/src/ai/stub.ts";
import { endServer } from "../end-server.ts";
import { goTo, pick } from "../phone-menus.ts";
import { e2eTmp } from "../run-tmp.ts";
import { ask, EMPTY } from "../ask.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 2, BASE = `http://localhost:${PORT}`, SHOTS = process.env.ZHINU_SHOTS;
test.describe.configure({ mode: "serial" });
let server: ChildProcess | undefined, link = "", stub: Stub, ben: Page, mei: Page, lan: Page, owner: SessionClient;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  stub = await stubAi();
  const tmp = e2eTmp("safety-"), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  server = spawn(process.execPath, ["--import", join(import.meta.dirname, "made-up-names.mjs"), "apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...process.env, ANTHROPIC_API_KEY: "", ANTHROPIC_BASE_URL: stub.anthropic.replace("127.0.0.1", "ai.example.test"), ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1" }, stdio: ["ignore", "pipe", "inherit"] });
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

const PHONE = { viewport: { width: 393, height: 851 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
async function enter(browser: Browser, to: string, o: object = { viewport: { width: 1360, height: 860 } }): Promise<Page> {
  const p = await (await browser.newContext(o)).newPage();
  p.setDefaultTimeout(20_000);
  await p.goto(to);
  await p.getByRole("button", { name: /^Sign in/ }).click();
  await expect(p.locator(".conn-live").first()).toBeAttached({ timeout: 60_000 });
  return p;
}
const sessionOf = async (page: Page): Promise<SessionClient> => {
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  return connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" }, class extends WebSocket { constructor(url: string) { super(url, { headers: { cookie, origin: BASE } } as never); } } as never, 20_000);
};
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SHOTS, `${name}-${colorScheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
};
const card = (p: Page) => p.getByTestId("ask-card");
/** Nothing here takes longer; a click on what isn't there ends then. */
test.use({ actionTimeout: 20_000 });
const box = (p: Page) => p.locator(".chat-input:visible textarea");
const shared = async (p: Page) => {
  if (p === lan) return void (await pick(p, "Which chat", "General"), await expect(p.getByTestId("room")).toBeVisible());
  await p.locator(".chat-chats-button").first().click();
  await p.locator(".chat-frame").getByRole("button", { name: "Shared", exact: true }).click();
  await expect(p.getByTestId("room")).toBeVisible();
};
const message = (p: Page, text: string) => p.getByTestId("room").locator(".room-msg", { hasText: text }).last();
const more = async (m: ReturnType<typeof message>, item: RegExp | string) => {
  // Held or right-clicked where its words are, and no button stands there (Ben, 2026-12-31).
  await expect(m.getByRole("button", { name: "Copy, take back or report" })).toHaveCSS("clip-path", "inset(50%)");
  await m.locator(".msg").first().click({ button: "right" });
  await m.page().getByRole("menuitem", { name: item }).click();
};

test("before the first message to an AI: one tap, and what was typed stays", async ({ browser }) => {
  test.setTimeout(240_000);
  ben = await enter(browser, link);
  owner = await sessionOf(ben);
  const { id: key } = await owner.call("ai.key.save", { name: "k", where: "anthropic", key: STUB_KEY });
  const model = (await owner.call("ai.model.save", { name: "Sonnet", where: "anthropic", model: "claude-sonnet-5-6", key })).models[0]!.id;
  for (const [name, o] of [["Mei", undefined], ["Lan", PHONE]] as const) {
    const p = await enter(browser, `${BASE}${(await owner.call("access.invite", { person: name, level: "editor" })).path}`, o);
    name === "Mei" ? (mei = p) : (lan = p);
    await owner.call("ai.person", { person: name, model, may: true, sure: true } as never);
    await (await sessionOf(p)).call("ai.choose", { choice: `server:${model}` });
    await p.reload();
    await expect(p.locator(".conn-live").first()).toBeAttached({ timeout: 60_000 });
  }
  await goTo(lan, "Chat");
  for (const [p, at] of [[mei, "wide"], [lan, "phone"]] as const) {
    await box(p).fill(ask("What does R1 do?"));
    await box(p).press("Enter");
    await expect(card(p)).toContainText("Your messages would go to ai.example.test");
    await expect(box(p)).toHaveValue(ask("What does R1 do?"));
    expect(stub.calls.filter((c) => c.path.includes("messages"))).toEqual([]);
    await shot(p, `1-before-the-first-message-${at}`);
    await card(p).getByRole("button", { name: "Not now" }).click();
    await expect(card(p)).toHaveCount(0);
    await expect(box(p)).toHaveValue(ask("What does R1 do?"));
    await box(p).press("Enter");
    await card(p).getByRole("button", { name: "OK" }).click();
    await expect(p.locator(".msg-ai").last()).toBeVisible();
    await expect.poll(() => stub.calls.filter((c) => c.path.includes("messages")).length).toBeGreaterThan(0);
    await expect(p.locator(".msg-user", { hasText: "What does R1 do?" })).toHaveCount(1);
    await expect(box(p)).toHaveValue(EMPTY);
    await expect(card(p)).toHaveCount(0);
    stub.calls = [];
  }
});

test("the rules before one writes to others, then a report and a block", async () => {
  test.setTimeout(240_000);
  await shared(mei);
  await box(mei).fill("Somebody here is a nuisance");
  await box(mei).press("Enter");
  await expect(card(mei)).toContainText("Before you write to others");
  await shot(mei, "2-rules-wide");
  await card(mei).getByRole("button", { name: "OK" }).click();
  await expect(message(mei, "a nuisance")).toBeVisible();
  await expect(box(mei)).toHaveValue(EMPTY);

  await shared(lan);
  // Report…: what goes, to whom, before it goes.
  await more(message(lan, "a nuisance"), /^Report…/);
  const form = lan.getByTestId("report-form");
  await expect(form.getByTestId("report-goes")).toContainText("This goes to the server admin, with your name");
  await expect(form.getByTestId("report-goes")).toContainText("Mei: Somebody here is a nuisance");
  await expect(form.getByTestId("report-goes")).toContainText(/When it was written goes along too, and the room's title, “[^”]+”/);
  // Qixi's fields, not the browser's own.
  for (const f of ["combobox", "textbox"] as const) expect(await form.getByRole(f).evaluate((e) => getComputedStyle(e).borderRadius)).toBe("10px");
  await expect(form.getByRole("button", { name: "Send the report" })).toBeDisabled();
  await form.getByRole("combobox").selectOption({ label: "Harassment, threats or hate" });
  await form.getByRole("textbox").fill("It is about me");
  // All of it can be read: nothing is squeezed into a line.
  expect(await form.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThan(3);
  expect(await form.getByRole("textbox").evaluate((e) => e.clientHeight)).toBeGreaterThan(30);
  await shot(lan, "3-report-phone");
  await form.getByRole("button", { name: "Send the report" }).click();
  await expect(lan.getByText("Sent to one server admin")).toBeVisible();
  await lan.getByRole("button", { name: "Close", exact: true }).last().click();

  // Block: folded, with a way to look; nothing said to Mei.
  await more(message(lan, "a nuisance"), /^Block Mei/);
  await shot(lan, "4-block-phone");
  await lan.getByRole("button", { name: "Block", exact: true }).click();
  const folded = lan.getByTestId("folded");
  await expect(folded).toContainText("A message by Mei, whom you blocked");
  await shot(lan, "5-folded-phone");
  await folded.getByRole("button", { name: "Show it" }).click();
  await expect(message(lan, "a nuisance")).toBeVisible();
  await more(message(mei, "a nuisance"), /^Take back…/);
  await mei.getByRole("button", { name: "Keep it" }).click();
  // With a finger, as on a phone: a tap opens nothing, holding opens the menu, which stays when the finger goes, and scrolling doesn't open it.
  const at = (await message(lan, "a nuisance").locator(".msg").first().boundingBox())!, x = at.x + 20, y = at.y + at.height / 2, menu = lan.getByRole("menu", { name: "This message" });
  const cdp = await lan.context().newCDPSession(lan), touch = (type: "touchStart" | "touchMove" | "touchEnd", dy = 0) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: y + dy }] });
  await touch("touchStart");
  await touch("touchEnd");
  await touch("touchStart");
  await touch("touchMove", 40);
  await lan.waitForTimeout(700);
  await touch("touchEnd");
  await expect(menu).toHaveCount(0);
  await touch("touchStart");
  await expect(menu).toBeVisible();
  await touch("touchEnd");
  await lan.waitForTimeout(400);
  await expect(menu.getByRole("menuitem", { name: "Copy text" })).toBeInViewport();
  await shot(lan, "6-held-phone");
  // As in Signal (Ben, 2026-12-31): the message lit, all else dark; Reply puts its words into the box.
  await expect(lan.locator(".message-lit")).toBeVisible();
  await menu.getByRole("menuitem", { name: "Reply" }).tap();
  const strip = lan.getByRole("group", { name: "Your answer to" });
  await expect(strip).toContainText(/Mei.*a nuisance/);
  await strip.getByRole("button", { name: "Answer without the quote" }).tap();
  await expect(strip).toHaveCount(0);
  // The same in the talk over the drawing.
  await goTo(lan, "Schematic");
  const small = lan.locator(".phone-foot .room-msg", { hasText: "a nuisance" }).last(), s = (await small.boundingBox())!;
  const at2 = { x: s.x + s.width / 2, y: s.y + s.height / 2 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at2] });
  await expect(menu).toBeInViewport({ ratio: 1 });
  await touch("touchEnd");
  await shot(lan, "7-held-slim-phone");
  // A reaction: everybody sees it on the message, and the same one again takes it off.
  const up = /^\u{1f44d}/u;
  await lan.getByRole("menuitemradio", { name: /React \u{1f44d}/u }).tap();
  await expect(menu).toHaveCount(0);
  await expect(small.getByRole("button", { name: up })).toBeVisible();
  await expect(message(mei, "a nuisance").getByRole("button", { name: up })).toHaveAttribute("title", "Lan");
  await shot(lan, "8-reaction-slim-phone");
  await small.getByRole("button", { name: up }).tap();
  await expect(message(mei, "a nuisance").getByRole("button", { name: up })).toHaveCount(0);
  await goTo(lan, "Chat");
});

test("an answer in one's own chat: that answer, and the question only when ticked", async () => {
  const me = mei.locator(".chat-frame").getByRole("button", { name: "Only me", exact: true });
  if (!(await me.isVisible())) await mei.locator(".chat-chats-button").first().click();
  await me.click();
  const answer = mei.locator(".chat-list > .room-msg", { has: mei.locator(".msg-ai") }).last();
  await more(answer as never, /^Report this answer…/);
  const goes = mei.getByTestId("report-goes");
  await expect(goes).toContainText("Nothing else of your chat goes along");
  await expect(goes).not.toContainText("Your question:"); // the made-up AI says back what it heard, so its answer has the words too
  await mei.getByLabel("Send my question too").check();
  await expect(goes).toContainText("Your question: What does R1 do?");
  await mei.getByLabel("Send my question too").uncheck();
  await mei.getByTestId("report-form").getByRole("combobox").selectOption({ label: "Something else" });
  await shot(mei, "6-report-an-answer-wide");
  await mei.getByRole("button", { name: "Send the report" }).click();
  await expect(mei.getByText("Sent to one server admin")).toBeVisible();
});

test("the admin's list: as it was, taken back from there, done", async () => {
  test.setTimeout(120_000);
  const sent: string[] = [], hear = (s: string | Buffer | null) => sent.push(...(String(s).match(/report\.list|safety\.mine/g) ?? []));
  ben.on("request", (r) => hear(r.postData()));
  ben.on("websocket", (w) => w.on("framesent", (f) => hear(f.payload)));
  await ben.clock.install();
  await ben.goto(`${BASE}/?settings=reports`);
  const list = ben.getByTestId("reports");
  await expect(list.locator("li")).toHaveCount(2, { timeout: 60_000 });
  const one = list.locator("li", { hasText: "A message by Mei" });
  await expect(one).toContainText("Somebody here is a nuisance");
  await expect(one).toContainText("Lan says: It is about me");
  await expect(list).not.toContainText("question:");
  // Left open: a small question now and then, and not the whole list again while nothing changed.
  sent.length = 0;
  for (let i = 0; i < 3; i++) (await ben.clock.fastForward(61_000), await ben.waitForTimeout(300));
  expect(sent).toContain("safety.mine");
  expect(sent).not.toContain("report.list");
  await shot(ben, "7-reports-wide");
  await one.getByRole("button", { name: "Take the message back…" }).click();
  await one.getByRole("button", { name: "Take it back" }).click();
  await expect(one).toContainText("Taken back by");
  await expect(one).toContainText("Somebody here is a nuisance");
  await one.getByRole("button", { name: "Done", exact: true }).click();
  await expect(one.getByRole("button", { name: "Open it again" })).toBeVisible();
  await ben.setViewportSize({ width: 393, height: 851 });
  await shot(ben, "8-reports-narrow");
  await expect.poll(() => ben.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); // the windows follow the new width a moment later
});

test("Your account: whom chats go to, and who is blocked, both undone there", async () => {
  await goTo(lan, "Your account").catch(async () => {
    await lan.getByRole("button", { name: /^Lan/ }).first().click();
    await lan.getByRole("menuitem", { name: "Your account" }).click();
  });
  const goes = lan.getByRole("region", { name: "Who your chats go to" }), blocked = lan.getByRole("region", { name: "People you blocked" });
  await goes.scrollIntoViewIfNeeded();
  await expect(goes).toContainText("ai.example.test");
  await expect(blocked).toContainText("Mei");
  expect(await lan.getByLabel("Somebody here").evaluate((e) => getComputedStyle(e).borderRadius)).toBe("10px");
  await shot(lan, "9-your-account-phone");
  await blocked.getByRole("button", { name: "Unblock Mei" }).click();
  await expect(blocked).toContainText("Nobody.");
  await goes.getByRole("button", { name: /^Take back the OK/ }).click();
  await expect(goes.getByRole("button", { name: "OK, it may" })).toBeVisible();
});

test("an agent that called somebody's: its person finds the question in Your account", async () => {
  test.setTimeout(120_000);
  const [m, l] = [await sessionOf(mei), await sessionOf(lan)], programs: SessionClient[] = [];
  const program = async (c: SessionClient, name: string) => {
    const { key } = await c.call("ai.program.add", { name }), p = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "agent", id: name, model: "m", provider: "p" }, class extends WebSocket { constructor(url: string) { super(url, { headers: { authorization: `Bearer ${key}` } } as never); } } as never, 20_000);
    programs.push(p);
    return p;
  };
  await program(m, "Hers");
  const mine = await program(l, "Mine");
  await l.call("safety.rules", { version: RULES_VERSION });
  // By that name: "@Mei's agent" is the AI she chose for her chat (Q0220).
  await expect(mine.call("rooms.write", { room: "general", text: "@Mei's coding agent hello" })).rejects.toThrow(/Your account/);
  // Where the notice opens.
  await lan.goto(`${BASE}/?settings=account`);
  const goes = lan.getByRole("region", { name: "Who your chats go to" });
  await expect(goes).toContainText("Your agent wanted to call it in a room", { timeout: 60_000 });
  await goes.scrollIntoViewIfNeeded();
  await shot(lan, "11-an-agents-ask-phone");
  await goes.getByRole("button", { name: "OK, it may: Mei's agent" }).click();
  await expect(goes.getByRole("button", { name: "Take back the OK for Mei's agent" })).toBeVisible();
  await mine.call("rooms.write", { room: "general", text: "@Mei's coding agent hello" });
  for (const c of [...programs, m, l]) c.close();
});

test("/terms, before signing in, on a phone", async ({ browser }) => {
  const p = await (await browser.newContext(PHONE)).newPage();
  await p.goto(`${BASE}/terms`);
  await expect(p.getByRole("heading", { name: "Rules for writing to others" })).toBeVisible();
  await expect(p.getByText("Nobody has filled in who runs this Qixi")).toBeVisible();
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (SHOTS) await p.screenshot({ path: join(SHOTS, "10-terms-phone.png"), fullPage: true });
  await p.context().close();
});
