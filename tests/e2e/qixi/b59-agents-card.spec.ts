/**
 * Who may call one's agents (Q0572): the card "Your agents" in Your account with its simple answers and its rules, at a desk and on a phone 360 px
 * wide; one's own agents both ways, asked first as it is at first; a rule about one person holds at once. Stand-ins. Pictures with ZHINU_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { type ConnectSaid, connectSession, type NextReply, type PairReply, pairingLine, readPairingLine, type SessionClient } from "@zhinu/core";
import { saysOk } from "../../../packages/server/src/safety/says-ok.fixture.ts";
import { endServer } from "../end-server.ts";
import { goTo, pick, yourAis } from "../phone-menus.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 34, BASE = `http://localhost:${PORT}`, SHOTS = process.env.ZHINU_SHOTS;
let server: ChildProcess | undefined, link = "", live = true;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const tmp = e2eTmp("agents-card-"), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1", QIXI_CONNECT_FOR: "*" }, stdio: ["ignore", "pipe", "inherit"] });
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
  live = false;
  await endServer(server);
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
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(250);
    await p.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
};
const post = async (path: string, body: object, secret?: string) => {
  const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(secret ? { authorization: `Bearer ${secret}` } : {}) }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json();
};
const jobs: { words?: true; text: string; conversation?: string }[] = [];
/** Ben's computer with Codex on it, as Qixi Connect speaks. */
async function computer(p: PairReply) {
  while (live) {
    const r = (await post("/computer/next", { v: 1, run: "run-1", program: "9.0.0", ais: [{ ai: "codex", state: "ready", model: "gpt-test" }], jobs: [] }, p.link).catch(() => undefined)) as NextReply | undefined;
    if (!r) return;
    for (const j of r.jobs) {
      jobs.push(j);
      const tell = (n: number, said: ConnectSaid[]) => post("/computer/tell", { v: 1, run: "run-1", job: j.id, n, said }, p.link);
      await tell(1, [{ type: "taken" }]);
      await tell(2, [{ type: "model", model: "gpt-test" }, { type: "text", text: "@my Claude Code, the regulator is yours." }, { type: "done" }]);
    }
  }
}
/** A coding agent with a key of Ben's: calls one of Qixi's tools. */
const agent = (key: string) => {
  let session = "", n = 0;
  const rpc = async (method: string, params: object, note = false) => {
    const r = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${key}`, ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", method, params, ...(note ? {} : { id: ++n }) }) });
    session = r.headers.get("mcp-session-id") ?? session;
    const text = await r.text(), data = text.startsWith("{") ? text : text.split("\n").filter((l) => l.startsWith("data: {")).at(-1)?.slice(6);
    return data ? (JSON.parse(data) as { result?: { content?: { text?: string }[] } }).result : undefined;
  };
  return async (name: string, args: object) => {
    if (!session) {
      await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "stand-in", version: "1" } });
      await rpc("notifications/initialized", {}, true);
    }
    return (await rpc("tools/call", { name, arguments: args }))?.content?.map((c) => c.text ?? "").join("\n") ?? "";
  };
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

const CALL = "Who may call your agents in Qixi's shared chats";
test("the card: simple answers, a list of rules, and agents that call each other after a yes", async ({ browser }) => {
  test.setTimeout(240_000);
  const ben = await signIn(browser, link, false), api = await sessionOf(ben), room = ben.getByTestId("room"), box = room.getByRole("textbox", { name: "Message" });
  const one = agent((await api.call("ai.program.add", { name: "Claude Code" })).key);
  const code = readPairingLine(pairingLine(BASE, (await api.call("ai.program.code", { computer: true })).code))!.code;
  void computer((await post("/computer/pair", { v: 1, code, name: "Laptop" })) as PairReply);
  await expect.poll(async () => (await api.call("ai.mine", {})).connect?.connected, { timeout: 20_000 }).toBe(true);
  const mei = await signIn(browser, `${BASE}${(await api.call("access.invite", { person: "Mei", level: "editor" })).path}`, true), her = await sessionOf(mei);
  const calls = async (text: string) => (await her.call("rooms.write", { room: "general", text })).calls?.map((c) => c.state);
  await ben.locator(".chat-chats-button").first().click();
  const chats = ben.getByRole("complementary", { name: "Chats" });
  await chats.getByRole("button", { name: "Shared", exact: true }).click();
  await chats.getByRole("button", { name: /^General/ }).click();

  // Nothing set: what Ben's Codex writes calls his Claude Code by name, and waits for his yes.
  await box.fill("@my Codex, divide the board.");
  await room.getByRole("button", { name: "Send" }).click();
  await ben.getByRole("group", { name: "Send to OpenAI?" }).getByRole("button", { name: "OK" }).click();
  await expect(room.locator(".room-msg", { hasText: "the regulator is yours" })).toBeVisible();
  const asks = room.getByRole("group", { name: /^Ben's Codex calls your/ });
  await expect(asks).toBeVisible();
  expect(await one("rooms_read", {})).not.toMatch(/calls you, and your person lets/);
  await shot(ben, "card-asked");
  await asks.getByRole("button", { name: "Talk" }).click();
  await expect(asks).toHaveCount(0);
  await expect.poll(() => one("rooms_read", {})).toMatch(/Another agent of your person's[^\n]*Ben's Codex[^\n]*calls you/);

  await ben.getByRole("button", { name: "Settings", exact: true }).click();
  await ben.getByRole("tab", { name: "Your account" }).click();
  await ben.getByRole("button", { name: "Open your account" }).click();
  const card = ben.getByRole("region", { name: "Your agents" }), row = card.getByRole("radiogroup", { name: CALL });
  await expect(row.getByRole("radio")).toHaveText(["Nobody", "Ask me first", "All", "Fine grained"]);
  await expect(row.getByRole("radio", { name: "Ask me first" })).toBeChecked();
  await expect(row.getByRole("radio", { name: "All" })).toHaveAttribute("title", "Includes all people and all agents");
  await expect(card).toContainText("Codex on your computer answers only you and your own agents, also under All.");
  // No Discord here: nothing of it is shown.
  await expect(card).not.toContainText("Discord");
  await expect(ben.getByRole("region", { name: "Linked accounts" })).toHaveCount(0);
  await card.scrollIntoViewIfNeeded();
  await shot(ben, "card-first");

  await row.getByRole("radio", { name: "Fine grained" }).click();
  const rules = card.getByRole("group", { name: "Rules for Qixi's shared chats" }), rest = rules.getByRole("group", { name: "Rule for everyone else" });
  // It begins with what was chosen before.
  await expect(rest.getByRole("combobox")).toHaveValue("ask");
  await rules.getByRole("combobox", { name: "Add a rule" }).selectOption("All people");
  const everybody = rules.getByRole("group", { name: "Rule for All people" });
  await everybody.getByRole("combobox", { name: "May", exact: true }).selectOption("Talk");
  await expect(everybody.getByRole("combobox", { name: "May", exact: true })).toHaveValue("yes");
  // What a Talk costs is said in the rule.
  await expect(everybody.getByText("Also my AIs with a key: I pay")).toBeVisible();
  await rules.getByRole("combobox", { name: "Add a rule" }).selectOption("Mei");
  const hers = rules.getByRole("group", { name: "Rule for Mei", exact: true });
  await hers.getByRole("combobox", { name: "Which agent" }).selectOption("Claude Code");
  await hers.getByRole("combobox", { name: "May", exact: true }).selectOption("No");
  await expect(hers.getByRole("combobox", { name: "May", exact: true })).toHaveValue("off");
  // The agent on the computer is offered for Ben's own agents alone: nobody else reaches it.
  await expect(hers.getByRole("option", { name: "Codex", exact: true })).toHaveCount(0);
  await rules.getByRole("combobox", { name: "Add a rule" }).selectOption("My own agents");
  await rules.getByRole("group", { name: "Rule for My own agents" }).getByRole("combobox", { name: "Which agent" }).selectOption("Codex");
  await expect.poll(async () => (await api.call("rooms.mine", {})).access!.here.rules).toHaveLength(3);
  await card.scrollIntoViewIfNeeded();
  await shot(ben, "card-rules");
  expect(await calls("@Ben's Claude Code, are you there?")).toEqual(["off"]);
  // Without the more exact one the other holds, from the next call on.
  await hers.getByRole("button", { name: "Remove the rule for Mei" }).click();
  await expect(hers).toHaveCount(0);
  await expect.poll(() => calls("@Ben's Claude Code, and now?")).toEqual(["yes"]);
  // A simple answer leaves the rules aside, and they are there again.
  await row.getByRole("radio", { name: "Nobody" }).click();
  await expect(rules).toHaveCount(0);
  await expect.poll(() => calls("@Ben's Claude Code?")).toEqual(["off"]);
  // Not in one click: what would open is shown first, and nobody gets in by looking.
  await row.getByRole("radio", { name: "Fine grained" }).click();
  const first = card.getByRole("group", { name: "Not in force yet" });
  await expect(first.getByRole("group", { name: "Rule for All people" }).getByRole("combobox", { name: "May", exact: true })).toHaveValue("yes");
  await expect(row.getByRole("radio", { name: "Nobody" })).toBeChecked();
  expect(await calls("@Ben's Claude Code, now?")).toEqual(["off"]);
  await shot(ben, "card-first-look");
  await first.getByRole("button", { name: "Cancel" }).click();
  await expect(first).toHaveCount(0);
  await row.getByRole("radio", { name: "Fine grained" }).click();
  await first.getByRole("button", { name: "Use these rules" }).click();
  await expect(first).toHaveCount(0);
  await expect(everybody.getByRole("combobox", { name: "May", exact: true })).toHaveValue("yes");
  await expect(rules).toContainText("The more exact rule wins.");
  await expect(card).toContainText("All and Any include your AIs with a key, also those you add later. They answer at your cost");
  // My own agents: No, and the card doesn't say that they may.
  await expect(card).toContainText("Your agents may call each other at most");
  const mine = rules.getByRole("group", { name: "Rule for My own agents" });
  await mine.getByRole("combobox", { name: "Which agent" }).selectOption("Any");
  await mine.getByRole("combobox", { name: "May", exact: true }).selectOption("No");
  await expect(card).not.toContainText("Your agents may call each other at most");

  // A page that missed a change writes nothing over it, and shows it.
  const now = await api.call("rooms.mine", {}), stale = { of: now.version!, here: now.access!.here };
  await api.call("rooms.mine", { access: { ...stale, here: { ...now.access!.here, rest: "off" } } });
  await expect(api.call("rooms.mine", { access: stale })).rejects.toThrow(/changed somewhere else meanwhile/);
  await expect(rest.getByRole("combobox")).toHaveValue("off", { timeout: 20_000 });

  // The room says the same, and changes the same.
  const menu = room.getByRole("button", { name: /^May call my agents: / });
  await expect(menu).toContainText("Fine grained", { timeout: 20_000 });
  await menu.click();
  await ben.getByRole("menuitemradio", { name: /^Ask me first/ }).click();
  await expect(row.getByRole("radio", { name: "Ask me first" })).toBeChecked({ timeout: 20_000 });
  expect((await api.call("rooms.mine", {})).access!.here.rules).toHaveLength(2);

  // Mei's own, 360 px wide: the small line under All, and the rules fit.
  await yourAis(mei);
  const its = mei.getByRole("region", { name: "Your agents" }), phone = its.getByRole("radiogroup", { name: CALL });
  await expect(its).not.toContainText("Every person and every agent");
  await phone.getByRole("radio", { name: "All" }).tap();
  await expect(its.getByText("Every person and every agent, yours too.")).toBeVisible();
  await its.scrollIntoViewIfNeeded();
  await shot(mei, "card-phone-all");
  await phone.getByRole("radio", { name: "Fine grained" }).tap();
  await its.getByRole("combobox", { name: "Add a rule" }).selectOption("Ben's agents");
  await expect(its.getByRole("group", { name: "Rule for Ben's agents" })).toBeVisible();
  await expect(its.getByText("Also my AIs with a key: I pay")).toHaveCount(2);
  expect(await cutOff(its)).toEqual([]);
  expect(await its.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await shot(mei, "card-phone-pays");
  await its.getByRole("group", { name: "Rule for everyone else" }).getByRole("combobox").selectOption("No");
  await expect.poll(async () => (await her.call("rooms.mine", {})).access!.here).toMatchObject({ is: "rules", rest: "off", rules: [{ may: "yes" }] });
  await its.getByRole("combobox", { name: "Which agent" }).selectOption("My AIs with a key");
  await its.getByRole("combobox", { name: "May", exact: true }).first().selectOption("Ask me first");
  await expect.poll(async () => (await her.call("rooms.mine", {})).access!.here.rules).toMatchObject([{ which: "keys", may: "ask" }]);
  expect(await cutOff(its)).toEqual([]);
  expect(await its.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  for (const e of await its.locator("select, button").all()) expect((await e.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  await its.scrollIntoViewIfNeeded();
  await shot(mei, "card-phone-rules");
});
