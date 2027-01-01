/**
 * A person's agents call each other in a shared room (Q0570): Ben lets them in Your account, one of his programs calls another and the Codex on his
 * computer, both answer, and Mei on a phone reads it and can't call either. Stand-ins for both. Pictures with ZHINU_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { type ConnectSaid, connectSession, type NextReply, type PairReply, pairingLine, readPairingLine, type SessionClient } from "@zhinu/core";
import { saysOk } from "../../../packages/server/src/safety/says-ok.fixture.ts";
import { endServer } from "../end-server.ts";
import { goTo, pick, yourAis } from "../phone-menus.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 33, BASE = `http://localhost:${PORT}`, SHOTS = process.env.ZHINU_SHOTS;
let server: ChildProcess | undefined, link = "", live = true;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const tmp = e2eTmp("agents-talk-"), ws = join(tmp, "Qixi");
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
  const page = await (await browser.newContext(phone ? { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true } : { viewport: { width: 1360, height: 900 } })).newPage();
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
      await tell(2, [{ type: "model", model: "gpt-test" }, { type: "text", text: "The regulator first: everything else hangs on it." }, { type: "done" }]);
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

test("Ben lets his agents call each other: one program calls another and the Codex on his computer, both answer, and nobody else reaches them", async ({ browser }) => {
  test.setTimeout(240_000);
  const ben = await signIn(browser, link, false), api = await sessionOf(ben), room = ben.getByTestId("room"), box = room.getByRole("textbox", { name: "Message" });
  const one = agent((await api.call("ai.program.add", { name: "Claude Code" })).key), two = agent((await api.call("ai.program.add", { name: "Gemini CLI" })).key);
  const code = readPairingLine(pairingLine(BASE, (await api.call("ai.program.code", { computer: true })).code))!.code;
  void computer((await post("/computer/pair", { v: 1, code, name: "Laptop" })) as PairReply);
  await expect.poll(async () => (await api.call("ai.mine", {})).connect?.connected, { timeout: 20_000 }).toBe(true);
  const mei = await signIn(browser, `${BASE}${(await api.call("access.invite", { person: "Mei", level: "editor" })).path}`, true), hers = mei.getByTestId("room"), her = hers.getByRole("textbox", { name: "Message" });
  await sessionOf(mei);
  await ben.locator(".chat-chats-button").first().click();
  const chats = ben.getByRole("complementary", { name: "Chats" });
  await chats.getByRole("button", { name: /^Shared/ }).click();
  await chats.getByRole("button", { name: /^General/ }).click();

  // Ben calls the Codex on his computer himself: the box says where the words go, and it is given words alone.
  await box.fill("@my");
  await expect(room.getByRole("option", { name: /^@?my Codex/ })).toBeVisible();
  await box.fill("@my Codex, what comes first on this board?");
  await expect(room.locator(".room-calling")).toContainText("OpenAI, through Codex on Ben's computer");
  await room.getByRole("button", { name: "Send" }).click();
  // Its company is asked about once, as for the person's own chat.
  await ben.getByRole("group", { name: "Send to OpenAI?" }).getByRole("button", { name: "OK" }).click();
  const heard = room.locator(".room-msg", { hasText: "The regulator first" });
  await expect(heard).toContainText("Ben's Codex");
  await expect(heard).toContainText("gpt-test, as Codex on Ben's computer says");
  expect(jobs).toMatchObject([{ words: true }]);
  expect(jobs[0]!.conversation).toBeUndefined();
  await shot(ben, "agents-talk-codex");

  // Under Nobody the program hears why, and so does whoever reads. (Under Ask me first, as it is at first, it waits: b59-agents-card.)
  await api.call("rooms.mine", { access: { of: (await api.call("rooms.mine", {})).version!, here: { is: "off", rules: [], rest: "off" } } });
  expect(await one("rooms_write", { room: "general", text: "@my Gemini CLI and @my Codex, let us divide the board." })).toMatch(/@my Gemini CLI isn't called: Ben hasn't let their agents call each other/);
  await expect(room).toContainText("your agents may not call each other. You can let them in Your account, under Your agents.");
  expect(jobs).toHaveLength(1);
  await shot(ben, "agents-talk-off");

  await ben.getByRole("button", { name: "Settings", exact: true }).click();
  await ben.getByRole("tab", { name: "Your account" }).click();
  await ben.getByRole("button", { name: "Open your account" }).click();
  const row = ben.getByRole("region", { name: "Your agents" }).getByRole("radiogroup", { name: "Who may call your agents in Qixi's shared chats" });
  await expect(row.getByRole("radio", { name: "Nobody" })).toBeChecked();
  await row.scrollIntoViewIfNeeded();
  await shot(ben, "agents-talk-account-no");
  await row.getByRole("radio", { name: "All" }).click();
  await expect(row.getByRole("radio", { name: "All" })).toBeChecked();
  await expect(ben.getByRole("region", { name: "Your agents" })).toContainText("at most 12 times until you write in a room again");
  await shot(ben, "agents-talk-account-yes");
  // Ben's OK to his own agents, as his page asks for it when he calls one himself.
  const own = await api.call("rooms.write", { room: "general", text: "@my Gemini CLI, plan it with the others." });
  expect(own.calls).toMatchObject([{ program: "Gemini CLI", state: "yes" }]);

  // One calls the other and the Codex on the computer, and both answer.
  expect(await one("rooms_write", { room: "general", text: "@my Gemini CLI and @my Codex, who takes what?" })).toMatch(/^Written in room general/);
  await expect(room.locator(".room-msg", { hasText: "The regulator first" })).toHaveCount(2);
  const told = await two("rooms_read", {});
  expect(told).toMatch(/Another agent of your person's \(program Claude Code\) calls you/);
  expect(await two("rooms_write", { room: "general", text: "I take the connector." })).toMatch(/^Written/);
  await expect(room.locator(".room-msg", { hasText: "I take the connector." })).toBeVisible();
  expect(jobs).toHaveLength(2);
  await shot(ben, "agents-talk-on");

  // Mei, on a phone, reads it all and calls neither.
  await goTo(mei, "Chat");
  await pick(mei, "Which chat", /General/);
  await expect(hers).toContainText("I take the connector.");
  await her.fill("@Ben");
  await expect(hers.getByRole("option", { name: /^@?Ben/ }).first()).toBeVisible();
  await expect(hers.getByRole("option", { name: /Codex/ })).toHaveCount(0);
  await her.fill("@Ben's Codex and you?");
  await hers.getByRole("button", { name: "Send" }).tap();
  await expect(hers.locator(".room-msg", { hasText: "Codex and you?" })).toBeVisible();
  expect(jobs).toHaveLength(2);
  await shot(mei, "agents-talk-phone-room");
  // Her own setting is hers, and asks first; the row fits a phone.
  await yourAis(mei);
  const theirs = mei.getByRole("region", { name: "Your agents" }).getByRole("radiogroup", { name: "Who may call your agents in Qixi's shared chats" });
  await expect(theirs.getByRole("radio", { name: "Ask me first" })).toBeChecked();
  await theirs.getByRole("radio", { name: "All" }).tap();
  await expect(theirs.getByRole("radio", { name: "All" })).toBeChecked();
  expect(await theirs.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await theirs.scrollIntoViewIfNeeded();
  await shot(mei, "agents-talk-phone-account");
});
