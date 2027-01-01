/**
 * Tools in a shared room (Q0572, section 3): a made-up AI on Ben's key makes a cell for Mei, who writes from a phone 360 px wide, once he says so for
 * that one message; the rows and rules of the card; the same question on her phone. Pictures with ZHINU_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { connectSession, type SessionClient } from "@zhinu/core";
import { type Stub, STUB_KEY, stubAi } from "../../../packages/server/src/ai/stub.ts";
import { saysOk } from "../../../packages/server/src/safety/says-ok.fixture.ts";
import { endServer } from "../end-server.ts";
import { goTo, pick, yourAis } from "../phone-menus.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 37, BASE = `http://localhost:${PORT}`, SHOTS = process.env.ZHINU_SHOTS;
let server: ChildProcess | undefined, stub: Stub, link = "";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  stub = await stubAi();
  const tmp = e2eTmp("room-tools-"), ws = join(tmp, "Qixi");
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
  const page = await (await browser.newContext(phone ? { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true } : { viewport: { width: 1360, height: 900 } })).newPage();
  page.setDefaultTimeout(20_000);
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

/** What a select shows and its box cuts off, as it is now and with an iPhone's 16 px letters: no width of the page says so. */
const cutOff = (card: Locator) => card.evaluate((e) => {
  const pen = document.createElement("canvas").getContext("2d")!, out: string[] = [];
  for (const s of e.querySelectorAll("select")) for (const size of ["", "16px"]) {
    s.style.fontSize = size;
    const c = getComputedStyle(s), px = (x: string) => parseFloat(x) || 0, text = s.selectedOptions[0]?.textContent ?? "";
    pen.font = `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`;
    // The browser's own arrow takes about 20 px beside the padding.
    const has = s.clientWidth - px(c.paddingLeft) - px(c.paddingRight) - 20, needs = pen.measureText(text).width;
    if (needs > has) out.push(`${text} (${c.fontSize}): ${Math.round(needs)} in ${Math.round(has)}`);
    s.style.fontSize = "";
  }
  return out;
});

test("Change designs, this once: one message, one answer, a cell; then a rule for one person, and the same on a phone", async ({ browser }) => {
  test.setTimeout(240_000);
  const ben = await signIn(browser, link, false), api = await sessionOf(ben), room = ben.getByTestId("room");
  const key = { kind: "anthropic", key: STUB_KEY, model: "claude-opus-5-6", keep: true } as const;
  await api.call("ai.own.set", key);
  const mei = await signIn(browser, `${BASE}${(await api.call("access.invite", { person: "Mei", level: "editor" })).path}`, true), her = await sessionOf(mei), hers = mei.getByTestId("room"), box = hers.getByRole("textbox", { name: "Message" });
  await her.call("ai.own.set", key);
  const cells = async () => (await api.call("cells.list", {})).map((c) => c.label);
  await ben.locator(".chat-chats-button").first().click();
  const chats = ben.getByRole("complementary", { name: "Chats" });
  await chats.getByRole("button", { name: "Shared", exact: true }).click();
  await chats.getByRole("button", { name: /^General/ }).click();
  await goTo(mei, "Chat");
  await pick(mei, "Which chat", /General/);
  const asks = async (text: string) => {
    await box.fill(`@Ben's Claude ${text}`);
    await hers.getByRole("button", { name: "Send" }).tap();
  };
  const group = room.getByRole("group", { name: "Mei calls your Claude" }), once = room.getByRole("button", { name: "Change designs, this once" });

  // Nothing set: no tools in shared chats, so the question offers none.
  stub.say = () => "Nothing was changed.";
  await asks("make a blinker");
  await expect(group.getByRole("button")).toHaveText(["Talk", "No"]);
  await group.getByRole("button", { name: "No", exact: true }).click();

  await ben.getByRole("button", { name: "Settings", exact: true }).click();
  await ben.getByRole("tab", { name: "Your account" }).click();
  await ben.getByRole("button", { name: "Open your account" }).click();
  const card = ben.getByRole("region", { name: "Your agents" }), tools = card.getByRole("radiogroup", { name: "Your agents may use tools in Qixi's shared chats" });
  await expect(tools.getByRole("radio", { name: "No", exact: true })).toBeChecked();
  await expect(card.getByRole("radiogroup", { name: "Your agents may use tools in Only me" }).getByRole("radio", { name: "Yes" })).toBeChecked();
  await expect(card).not.toContainText("Discord");
  await tools.getByRole("radio", { name: "Yes" }).click();
  await expect(card).toContainText("What they find in a design can stand in their answer, for everybody in the room.");
  await expect(card).toContainText("writes at most 8,000 tokens, in at most 60 steps");

  // Talk gives words, and the button stands under the call; it gives one answer with tools.
  await asks("make a blinker, please");
  await expect(group.getByRole("button")).toHaveText(["Talk", "Change designs, this once", "No"]);
  await shot(ben, "tools-asked");
  await group.getByRole("button", { name: "Talk" }).click();
  await expect(room.locator(".room-msg", { hasText: "Nothing was changed." })).toBeVisible();
  await expect(once).toBeVisible();
  await shot(ben, "tools-talked");
  expect(await cells()).not.toContain("Blinker");
  stub.acts = [["create_cell", { name: "Blinker" }], ["place_part", { part: "Device:R" }]];
  stub.say = () => "I made the cell Blinker, with a resistor in it.";
  await once.click();
  await expect(hers.locator(".room-msg", { hasText: "I made the cell Blinker" })).toBeVisible({ timeout: 30_000 });
  await expect(once).toHaveCount(0);
  await expect(room).toContainText("You let your Claude change designs for this message.");
  expect(await cells()).toContain("Blinker");
  await shot(ben, "tools-made");
  await shot(mei, "tools-phone-made");

  // A rule about Mei: Change designs is there for a person, and not for everybody at once.
  await card.getByRole("radiogroup", { name: "Who may call your agents in Qixi's shared chats" }).getByRole("radio", { name: "Fine grained" }).click();
  const rules = card.getByRole("group", { name: "Rules for Qixi's shared chats" }), may = (g: Locator) => g.getByRole("combobox", { name: "May", exact: true });
  await rules.getByRole("combobox", { name: "Add a rule" }).selectOption("Mei");
  const mine = rules.getByRole("group", { name: "Rule for Mei", exact: true });
  await expect(may(mine).getByRole("option")).toHaveText(["No", "Ask me first", "Talk", "Change designs"]);
  await expect(may(rules.getByRole("group", { name: "Rule for everyone else" })).getByRole("option")).toHaveText(["No", "Ask me first", "Talk"]);
  await may(mine).selectOption("Change designs");
  await expect(rules).toContainText("Change designs: they can then change what you can change, through your agent.");
  await expect.poll(async () => (await api.call("rooms.mine", {})).access!.here.rules[0]?.may).toBe("design");
  await card.scrollIntoViewIfNeeded();
  await shot(ben, "tools-card");
  stub.acts = [["create_cell", { name: "Second" }]];
  stub.say = () => "Second is there.";
  await asks("one more");
  await expect(hers.locator(".room-msg", { hasText: "Second is there." })).toBeVisible({ timeout: 30_000 });
  expect(await cells()).toContain("Second");
  // For everybody it says Talk again.
  await mine.getByRole("combobox", { name: "Who" }).selectOption("All people");
  await expect(may(rules.getByRole("group", { name: "Rule for All people" }))).toHaveValue("yes");
  stub.acts = undefined;

  // On Mei's phone: the question with its three answers, then the card with everything open.
  const d = await her.call("rooms.mine", {});
  await her.call("rooms.mine", { access: { of: d.version!, tools: { here: { is: "yes", rules: [], rest: true } } } });
  const sent = await api.call("rooms.write", { room: "general", text: "@Mei's Claude could you look at the second cell?" });
  expect(sent.calls?.[0]?.state).toBe("waiting");
  const phone = hers.getByRole("group", { name: "Ben calls your Claude" });
  await expect(phone.getByRole("button")).toHaveText(["Talk", "Change designs, this once", "No"]);
  await phone.scrollIntoViewIfNeeded();
  await shot(mei, "tools-phone-asked");
  await yourAis(mei);
  const its = mei.getByRole("region", { name: "Your agents" });
  await its.getByRole("radiogroup", { name: "Who may call your agents in Qixi's shared chats" }).getByRole("radio", { name: "Fine grained" }).tap();
  await its.getByRole("combobox", { name: "Add a rule" }).first().selectOption("Ben's agents");
  await may(its.getByRole("group", { name: "Rule for Ben's agents" })).selectOption("Change designs");
  await its.getByRole("radiogroup", { name: "Your agents may use tools in Qixi's shared chats" }).getByRole("radio", { name: "Fine grained" }).tap();
  await expect(its.getByRole("group", { name: "Rule for every other agent" })).toBeVisible();
  await expect.poll(async () => (await her.call("rooms.mine", {})).access!.here.rules[0]?.may).toBe("design");
  expect(await cutOff(its)).toEqual([]);
  expect(await its.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  for (const e of await its.locator("select, button").all()) expect((await e.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  await its.scrollIntoViewIfNeeded();
  await shot(mei, "tools-phone-card");
});
