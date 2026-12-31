/**
 * "Add an AI" (Qixi Q0320): which one do you use, its ways, its steps. A key on a narrow phone; on a computer a key that is refused,
 * a service with several models, a program that comes in by itself, and Codex through Qixi Connect. Google, Anthropic, the service
 * and the programs are stand-ins; OpenAI is never asked. Pictures with ZHINU_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import type { PairReply } from "../../../packages/core/src/connect-protocol.ts";
import { type GeminiStub, stubGemini } from "../../../packages/server/src/ai/gemini-stub.ts";
import { type Stub, STUB_KEY, stubAi } from "../../../packages/server/src/ai/stub.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";
import { addAi, says, yourAis } from "../phone-menus.ts";
import { ask } from "../ask.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 12, BASE = `http://localhost:${PORT}`, SHOTS = process.env.ZHINU_SHOTS;
let server: ChildProcess | undefined, google: GeminiStub | undefined, ai: Stub | undefined, owner: Page | undefined, link = "", live = true;

test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  google = await stubGemini();
  ai = await stubAi();
  const tmp = e2eTmp("add-ai-"), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1", QIXI_CONNECT_FOR: "*", QIXI_CONNECT_CLAUDE_FOR: "Cleo", QIXI_GEMINI_URL: google.url, ANTHROPIC_BASE_URL: ai.anthropic, ANTHROPIC_API_KEY: "", QIXI_OWN_AI_ADDRESSES: ai.url }, stdio: ["ignore", "pipe", "inherit"] });
  link = await new Promise<string>((ok, no) => {
    let said = "";
    server!.stdout!.on("data", (d) => {
      said += d;
      const m = /\/sign-in#([\w-]{43})/.exec(said);
      if (m) ok(`${BASE}/sign-in#${m[1]}`);
    });
    server!.on("exit", (c) => no(new Error(`the server ended (${c})`)));
  });
});
test.afterAll(async () => {
  live = false;
  await endServer(server);
  google?.close();
  ai?.close();
});

const signIn = async (browser: Browser, url: string, phone: boolean): Promise<Page> => {
  const context = await browser.newContext(phone ? { viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true } : { viewport: { width: 1360, height: 900 } });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(url);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  return page;
};
const shot = async (p: Page, name: string) => {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(250);
    await p.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
};
const invited = async (browser: Browser, name: string) => {
  if (!owner) {
    owner = await signIn(browser, link, false);
    await expect(owner.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
    await owner.getByRole("button", { name: "Settings", exact: true }).click();
    await owner.getByRole("tab", { name: /^Server/ }).click();
  }
  await owner.getByRole("button", { name: "Invite someone…" }).click();
  const invite = owner.getByRole("group", { name: "Invite someone" });
  await invite.getByLabel("Their name").fill(name);
  await invite.getByLabel("Permissions").selectOption({ label: "Editor" });
  await invite.getByRole("button", { name: "Make a link" }).click();
  const url = await invite.getByLabel("Their link").inputValue();
  await invite.getByRole("button", { name: "Done" }).click();
  return url;
};
const add = (p: Page) => p.getByRole("dialog", { name: "Add an AI" });
const names = (p: Page) => add(p).locator(".pick-list b:not([role])").allTextContents();
/** Nothing is wider than the window it is in. */
const fits = (p: Page) => add(p).evaluate((e) => [e, ...e.querySelectorAll("*")].filter((x) => x.getBoundingClientRect().right > innerWidth + 0.5 || (x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).display !== "inline" && !x.matches("input, textarea"))).map((x) => `${x.tagName} ${x.textContent?.slice(0, 40)}`));
const post = async (path: string, body: object, secret?: string) => {
  const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(secret ? { authorization: `Bearer ${secret}` } : {}) }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
};

test("on a phone: Gemini with a free key, from the first question to the answer", async ({ browser }) => {
  test.setTimeout(180_000);
  const p = await signIn(browser, await invited(browser, "Mei"), true), d = add(p);
  await expect(p.getByRole("button", { name: /^Windows:/ })).toBeVisible({ timeout: 60_000 });
  await expect((await yourAis(p)).getByRole("combobox")).toHaveCount(0); // nothing to choose from yet
  await addAi(p);
  await expect(d.getByRole("heading", { name: "Which one do you use?" })).toBeVisible();
  expect(await names(p)).toEqual(["Gemini", "ChatGPT", "Claude", "GitHub Copilot", "Another AI"]);
  expect(await fits(p)).toEqual([]);
  await shot(p, "phone-1-which");

  // What needs a computer comes last, and says where to go.
  await d.getByRole("button", { name: /^Claude/ }).tap();
  expect(await names(p)).toEqual(["With an Anthropic key", "With my Claude plan, in Claude Code's window"]);
  await expect(d.getByRole("button", { name: /Claude plan/ })).toHaveAccessibleName(/Yes: Chat on your phone, in the Claude app ?No: Works with your computer off/);
  expect(await fits(p)).toEqual([]);
  await shot(p, "phone-2-claude");
  await d.getByRole("button", { name: /Claude plan/ }).tap();
  await expect(d).toContainText(`Open localhost:${PORT} on your computer and choose this there.`);
  await expect(d.getByRole("button", { name: "Copy the message" })).toHaveCount(0);
  await shot(p, "phone-3-on-your-computer");
  await d.getByRole("button", { name: "Back" }).tap();
  await expect(d.getByRole("heading", { name: "Claude", exact: true })).toBeFocused();
  await d.getByRole("button", { name: "Back" }).tap();
  // Codex: a phone can't know the computer.
  await d.getByRole("button", { name: /^ChatGPT/ }).tap();
  await d.getByRole("button", { name: /ChatGPT plan, in Qixi's chat/ }).tap();
  await expect(d.getByRole("group", { name: "Which computer is it for?" }).locator("[aria-pressed=true]")).toHaveCount(0);
  await d.getByRole("button", { name: "Mac", exact: true }).tap();
  await expect(d).toContainText("Qixi Connect runs on Linux only for now.");
  expect(await fits(p)).toEqual([]);
  await shot(p, "phone-4-codex-mac");
  await d.getByRole("button", { name: "Back" }).tap();
  await d.getByRole("button", { name: "Back" }).tap();

  await d.getByRole("button", { name: /^Gemini/ }).tap();
  await d.getByRole("button", { name: /free Google key/ }).tap();
  await expect(d).toContainText('people of 18 and over, "for professional or business purposes, not for consumer use"');
  expect(await fits(p)).toEqual([]);
  await shot(p, "phone-5-gemini");
  // The phone let go of the page while they were at Google's.
  await p.context().route("https://aistudio.google.com/**", (r) => r.fulfill({ contentType: "text/html", body: "<h1>Keys</h1>" }));
  const [theirs] = await Promise.all([p.waitForEvent("popup"), d.getByRole("link", { name: "Open Google's page" }).tap()]);
  await theirs.close();
  await p.reload();
  const paste = d.getByRole("button", { name: "Paste", exact: true }), copy = (t: string) => p.evaluate((x) => navigator.clipboard.writeText(x), t);
  await expect(paste).toBeVisible({ timeout: 60_000 });
  await copy("half-of-somebodys-key");
  await paste.tap();
  await expect(d.getByRole("alert")).toHaveText(/^Google doesn't know this key/);
  const good = `${STUB_KEY}-as-long-as-a-real-one`;
  google!.ai.keys.add(good);
  await copy(good);
  await paste.tap();
  await expect(d.getByRole("status")).toHaveText("Gemini is ready");
  expect(await p.content()).not.toContain(good);
  await shot(p, "phone-6-ready");
  await d.getByRole("button", { name: "Start chatting" }).tap();
  await expect(d).toHaveCount(0);
  await p.getByRole("textbox", { name: "Message" }).filter({ visible: true }).fill(ask("hello there"));
  await p.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(p.locator(".chat .msg-ai", { hasText: "heard:" })).toContainText("hello there", { timeout: 30_000 });
  // Closed for good: it doesn't open again by itself.
  await p.reload();
  await expect(says(p)).toHaveAttribute("placeholder", /^Only me: ask, or/, { timeout: 60_000 });
  await expect(d).toHaveCount(0);
});

test("on a computer: a refused key, a service with several models, a program that comes in, and Codex", async ({ browser }) => {
  test.setTimeout(240_000);
  const p = await signIn(browser, await invited(browser, "Ann"), false), d = add(p), noAi = p.locator(".chat-call", { hasText: "No AI yet." }), choice = p.getByRole("region", { name: "Your AIs" }).getByRole("combobox", { name: "Answers in your chat" });
  await expect(noAi).toBeVisible({ timeout: 60_000 });
  const open = async (maker: RegExp, way?: RegExp) => {
    if (!(await d.isVisible())) await addAi(p);
    await d.getByRole("button", { name: maker }).click();
    if (way) await d.getByRole("button", { name: way }).click();
  };
  await addAi(p);
  await expect(d.getByRole("heading", { name: "Which one do you use?" })).toBeVisible();
  await shot(p, "computer-1-which");
  await open(/^ChatGPT/);
  expect(await names(p)).toEqual(["With my ChatGPT plan, in Qixi's chat", "With my ChatGPT plan, in Codex's window", "With an OpenAI key"]);
  await expect(d.getByRole("button", { name: /in Qixi's chat/ })).toContainText("Recommended");
  await shot(p, "computer-2-chatgpt");
  await d.getByRole("button", { name: /OpenAI key/ }).click();
  await expect(d.getByLabel("Your key", { exact: true })).toHaveAttribute("type", "password");
  await d.getByRole("button", { name: "Back" }).click();
  await d.getByRole("button", { name: "Back" }).click();

  // Refused, in plain words, without the key or the service's own words.
  await open(/^Claude/, /Anthropic key/);
  await d.getByLabel("Your key", { exact: true }).fill("not-a-key-they-know");
  await d.getByRole("button", { name: "Use it" }).click();
  await expect(d.getByRole("alert")).toHaveText("Anthropic doesn't accept this key. Copy it again there, so that all of it comes along, or make a new one.");
  await shot(p, "computer-3-refused");
  await d.getByLabel("Your key", { exact: true }).fill(STUB_KEY);
  await d.getByText("More about the key").click();
  await d.getByRole("button", { name: "Remember the key for next time" }).click();
  await expect(d).toContainText("Forgotten when you sign out.");
  await d.getByRole("button", { name: "Use it" }).click();
  await expect(d.getByRole("status")).toHaveText("Claude is ready");
  await expect(d).toContainText("It uses Opus 5.6.");
  await d.getByRole("button", { name: "Start chatting" }).click();
  await expect(d).toHaveCount(0);
  await expect(p.locator(".chat-model")).toContainText("Your own Anthropic key");

  // Another service: its list says which models, and the person which one.
  await open(/^Another AI/, /service with a key/);
  await d.getByLabel("Address of the service").fill(ai!.compat);
  await d.getByLabel("Your key", { exact: true }).fill(STUB_KEY);
  await d.getByRole("button", { name: "Use it" }).click();
  await d.getByLabel("Model", { exact: true }).selectOption("small-model");
  await d.getByRole("button", { name: "Use this one" }).click();
  await expect(d.getByRole("status")).toHaveText("Your model is ready");
  await expect(d).toContainText("It uses small-model.");
  await d.getByRole("button", { name: "Back" }).click();
  await d.getByRole("button", { name: "Back" }).click();
  // The two are kept in one place, which is said before one takes the other's.
  await open(/^ChatGPT/, /OpenAI key/);
  await expect(d).toContainText(`This takes the place of your key for ${ai!.compat}`);
  await d.getByRole("button", { name: "Back" }).click();
  await d.getByRole("button", { name: "Back" }).click();

  // A program connects itself, and the page says so by itself. The AI chosen for the chat stays.
  await open(/^GitHub Copilot/);
  await d.getByRole("button", { name: "Copy the message" }).click();
  await expect(d.getByRole("status")).toContainText("Waiting for your agent…");
  await shot(p, "computer-4-copilot");
  const text = await p.evaluate(() => navigator.clipboard.readText()), code = /([a-z0-9]{5}-){4}[a-z0-9]{5}/.exec(text)![0];
  const key = (await (await fetch(`${BASE}/connect`, { method: "POST", body: new URLSearchParams({ code, name: "Copilot" }) })).text()).split("\n")[0]!;
  await expect(d.getByRole("status")).toContainText("Your agent is nearly there.", { timeout: 15_000 });
  await fetch(`${BASE}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "copilot", version: "1" } } }) });
  await expect(d.getByRole("status")).toHaveText("GitHub Copilot is ready", { timeout: 15_000 });
  await d.getByRole("button", { name: "Take the tour" }).click();
  await expect(d).toContainText("in Copilot: Start the Qixi tour");
  await shot(p, "computer-5-copilot-ready");
  await d.getByRole("button", { name: "Back" }).click();

  // Codex: Windows gets the message; Linux the line, then it answers in this chat.
  await open(/^ChatGPT/, /in Qixi's chat/);
  await d.getByRole("button", { name: "Windows", exact: true }).click();
  await expect(d).toContainText("On Windows");
  await d.getByRole("button", { name: "Use its own window" }).click();
  await expect(d.getByRole("button", { name: "Copy the message" })).toBeVisible();
  await shot(p, "computer-6-codex-window");
  await d.getByRole("button", { name: "Back" }).click();
  await d.getByRole("button", { name: /in Qixi's chat/ }).click();
  await d.getByRole("button", { name: "Linux", exact: true }).click();
  await d.getByRole("button", { name: "Copy the line" }).click();
  await expect(d.getByRole("status")).toContainText("Waiting for your computer…");
  // From a checkout that wasn't built there is no program to hand out: said, and never half a line. Built, the line has the code that the short one has.
  const whole = d.getByRole("textbox", { name: "The line for the terminal" }), none = d.getByText("This Qixi can't hand out its program for your computer yet");
  await expect(whole.or(none)).toBeVisible();
  await shot(p, "computer-7-codex-linux");
  await d.getByText("I have Qixi Connect already").click();
  const line = await d.getByRole("textbox", { name: "The line for Qixi Connect" }).inputValue();
  if (await whole.count()) expect(await whole.inputValue()).toContain(`QIXI_CONNECT_LINE='${line}' sh`);
  expect(line).toMatch(new RegExp(`^${BASE}/computer#`));
  const paired = (await post("/computer/pair", { v: 1, code: line.split("#")[1], name: "Laptop" })) as PairReply;
  void (async () => {
    while (live) if (!(await post("/computer/next", { v: 1, run: "run-1", program: "9.0.0", ais: [{ ai: "codex", state: "ready", model: "gpt-test" }], jobs: [] }, paired.link).catch(() => undefined))) return;
  })();
  await expect(d.getByRole("status")).toHaveText("ChatGPT is ready", { timeout: 20_000 });
  await expect(d).toContainText("Through Codex on Laptop.");
  await shot(p, "computer-8-codex-ready");
  await d.getByRole("button", { name: "Start chatting" }).click();
  await expect(p.locator(".chat-model")).toContainText("Codex (gpt-test) on my computer");
  // One click there leads to Your account, which has all of them to pick from (Q0450).
  await p.locator(".chat-model").click();
  await expect(choice.locator("option")).toHaveText(["Codex on Laptop", "Anthropic", "Your own model", /^(GitHub )?Copilot, in its own window/, "No AI"]);
  await expect(choice).toHaveValue("connect:codex");
  await expect((await yourAis(p)).getByRole("listitem").filter({ hasText: "Codex on Laptop" })).toContainText("Ready", { timeout: 2000 });
  await shot(p, "computer-9-the-chats-list");
  // Changed and taken away in Your account; gone from there, it is gone from the list.
  const ais = await yourAis(p), row = ais.getByRole("listitem").filter({ hasText: "Anthropic" });
  await row.getByRole("button", { name: "Manage Anthropic" }).click();
  await expect(row.getByRole("combobox", { name: "Model" })).toHaveValue(/opus/);
  await shot(p, "computer-10-manage");
  await row.getByRole("button", { name: "Remove the key" }).click();
  await expect(row).toHaveCount(0);
  await expect(choice.locator("option", { hasText: "Anthropic" })).toHaveCount(0);
});

test("Claude Code in Qixi's chat: only for whom the server names, through Qixi Connect (Q0470)", async ({ browser }) => {
  test.setTimeout(180_000);
  const p = await signIn(browser, await invited(browser, "Cleo"), false), d = add(p);
  await expect(p.getByRole("group", { name: "Which AI answers" })).toBeVisible({ timeout: 60_000 }); // Open by itself for one without an AI; a click before that would close it.
  await addAi(p);
  await d.getByRole("button", { name: /^Claude/ }).click();
  await expect.poll(() => names(p)).toEqual(["With my Claude plan, in Qixi's chat", "With my Claude plan, in Claude Code's window", "With an Anthropic key"]);
  await expect(d).not.toContainText("Recommended");
  expect(await fits(p)).toEqual([]);
  await d.getByRole("button", { name: /in Qixi's chat/ }).click();
  await d.getByRole("button", { name: "Copy the line" }).click();
  await expect(d).toContainText("from there to Anthropic.");
  await shot(p, "claude-1-line");
  await d.getByText("I have Qixi Connect already").click();
  const code = (await d.getByRole("textbox", { name: "The line for Qixi Connect" }).inputValue()).split("#")[1];
  const paired = (await post("/computer/pair", { v: 1, code, name: "Desk" })) as PairReply;
  expect(paired.more).toEqual(["claude"]);
  let ais = [{ ai: "codex", state: "missing" }];
  void (async () => {
    while (live) if (!(await post("/computer/next", { v: 1, run: "run-2", program: "0.4.0", ais, jobs: [] }, paired.link).catch(() => undefined))) return;
  })();
  await expect(d.getByRole("status").first()).toContainText("says nothing of Claude Code", { timeout: 20_000 });
  ais = [...ais, { ai: "claude", state: "ready" }];
  await expect(d.getByRole("status")).toHaveText("Claude Code is ready", { timeout: 60_000 });
  await shot(p, "claude-2-ready");
  await d.getByRole("button", { name: "Start chatting" }).click();
  await expect(p.locator(".chat-model")).toContainText("Claude Code on my computer");
});
