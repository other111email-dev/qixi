/**
 * "My computer" (Qixi Q0270): connected once on a computer, then used from a phone. The program there and its AI are a
 * stand-in, over the same HTTP as the real one. With QIXI_CONNECT_PROGRAM=<apps/connect/src/main.ts> it is the real program,
 * with QIXI_CONNECT_CODEX=<a native stand-in for Codex> in a home folder of its own. Pictures with ZHINU_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import type { ConnectSaid, NextReply, PairReply } from "../../../packages/core/src/connect-protocol.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";
import { addAi, says, yourAis } from "../phone-menus.ts";
import { ask } from "../ask.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 27, BASE = `http://localhost:${PORT}`, SHOTS = process.env.ZHINU_SHOTS;
const PROGRAM = process.env.QIXI_CONNECT_PROGRAM, CODEX = process.env.QIXI_CONNECT_CODEX;
let server: ChildProcess | undefined, real: ChildProcess | undefined, link = "", live = true;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const tmp = e2eTmp("computer-"), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1", QIXI_CONNECT_FOR: "Mei" }, stdio: ["ignore", "pipe", "inherit"] });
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
  real?.kill("SIGTERM");
  await endServer(server);
});

const signIn = async (browser: Browser, url: string, phone: boolean): Promise<Page> => {
  const context = await browser.newContext(phone ? { viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true } : { viewport: { width: 1360, height: 900 } });
  if (!phone) await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(url);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  return page;
};
const shot = async (p: Page, name: string) => {
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` });
};
const post = async (path: string, body: object, secret?: string) => {
  const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(secret ? { authorization: `Bearer ${secret}` } : {}) }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json();
};
/** The AI's own conversation that each message was answered in. */
const talk = new Map<string, string>();
/** The program: answers "heard: …", and "long" only until it is stopped. */
async function program(p: PairReply) {
  const run = "run-1", ns = new Map<string, number>(), jobs: string[] = [];
  const tell = (job: string, said: ConnectSaid[]) => (ns.set(job, (ns.get(job) ?? 0) + 1), post("/computer/tell", { v: 1, run, job, n: ns.get(job), said }, p.link));
  while (live) {
    const r = (await post("/computer/next", { v: 1, run, program: "9.0.0", ais: [{ ai: "codex", state: "ready", model: "gpt-test" }, { ai: "antigravity", state: "signedOut" }], jobs }, p.link).catch(() => undefined)) as NextReply | undefined;
    if (!r) return;
    for (const id of r.stop) if (jobs.includes(id)) (await tell(id, [{ type: "error", kind: "stopped" }]), jobs.splice(jobs.indexOf(id), 1));
    for (const j of r.jobs) {
      if (jobs.includes(j.id)) continue;
      jobs.push(j.id);
      await tell(j.id, [{ type: "taken" }]);
      // Before the person's words Qixi says where they are.
      const [, words] = /^\[From Qixi: this is the person's own chat [^\n]*\]\n\n([^]*)$/.exec(j.text)!;
      const conversation = j.conversation ?? `talk-${talk.size + 1}`;
      talk.set(words!, conversation);
      await tell(j.id, [{ type: "conversation", id: conversation }, { type: "model", model: "gpt-test" }, { type: "text", text: `heard: ${words}` }]);
      if (!words!.startsWith("long")) (await tell(j.id, [{ type: "done" }]), jobs.splice(jobs.indexOf(j.id), 1));
    }
  }
}

/** The real program, as a person starts it: `pair` with the line and a yes, then `run`. */
async function realProgram(line: string) {
  const home = e2eTmp("computer-home-");
  mkdirSync(join(home, ".local/bin"), { recursive: true });
  mkdirSync(join(home, ".codex"));
  writeFileSync(join(home, ".codex/auth.json"), "a stand-in's");
  copyFileSync(CODEX!, join(home, ".local/bin/codex"));
  chmodSync(join(home, ".local/bin/codex"), 0o755);
  const go = (args: string[]) => {
    const c = spawn(process.execPath, [PROGRAM!, ...args], { env: { HOME: home, PATH: "/nowhere" }, stdio: ["pipe", "pipe", "pipe"] });
    for (const o of [c.stdout, c.stderr]) o.on("data", (d) => console.log(`[laptop] ${String(d).trimEnd()}`));
    return c;
  };
  const paired = go(["pair", line]);
  paired.stdin.end("yes\n");
  expect(await new Promise((ok) => paired.on("close", ok))).toBe(0);
  real = go(["run"]);
}

test("connected once on the computer, it answers on the phone, and Stop ends it", async ({ browser }) => {
  test.setTimeout(240_000);
  const owner = await signIn(browser, link, false);
  await expect(owner.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await owner.getByRole("button", { name: "Settings", exact: true }).click();
  await owner.getByRole("tab", { name: /^Server/ }).click();
  await owner.getByRole("button", { name: "Invite someone…" }).click();
  const invite = owner.getByRole("group", { name: "Invite someone" });
  await invite.getByLabel("Their name").fill("Mei");
  await invite.getByLabel("Permissions").selectOption({ label: "Editor" });
  await invite.getByRole("button", { name: "Make a link" }).click();
  const url = await invite.getByLabel("Their link").inputValue();
  await owner.context().close();

  const p = await signIn(browser, url, false);
  await expect(p.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  const list = p.locator(".chat-call", { hasText: "No AI yet." }), choice = p.getByRole("region", { name: "Your AIs" }).getByRole("combobox", { name: "Answers in your chat" }), add = p.getByRole("dialog", { name: "Add an AI" });
  await expect(list).toBeVisible({ timeout: 60_000 });
  await addAi(p);
  await add.getByRole("button", { name: /^ChatGPT/ }).click();
  await add.getByRole("button", { name: /ChatGPT plan, in Qixi's chat/ }).click();
  await add.getByRole("button", { name: "Linux", exact: true }).click();
  await shot(p, "computer-1");
  await add.getByRole("button", { name: "Copy the line" }).click();
  // Somebody has the program from before (Q0330): the short line connects it, and it may do nothing. The window has the button for the line that brings the new one.
  await add.getByText("I have Qixi Connect already").click();
  const short = add.getByRole("textbox", { name: "The line for Qixi Connect" });
  await expect(short).toHaveValue(new RegExp(`^${BASE}/computer#`));
  const old = (await post("/computer/pair", { v: 1, code: (await short.inputValue()).split("#")[1], name: "Old laptop" })) as PairReply;
  expect(await post("/computer/next", { v: 1, run: "run-0", program: "0.2.0", ais: [], jobs: [] }, old.link).catch((e: Error) => e.message)).toContain("426");
  await expect(add).toContainText("Qixi Connect on your computer is too old", { timeout: 20_000 });
  await expect(add.getByRole("button", { name: "Copy a new line" })).toBeVisible();
  await expect(short).toHaveCount(0);
  await shot(p, "computer-1b-too-old");
  await add.getByRole("button", { name: "Close" }).click();
  // Your account says so too, and the chat's list doesn't offer it.
  await expect((await yourAis(p)).getByRole("listitem").filter({ hasText: "Old laptop" })).toContainText("Needs a newer Qixi Connect", { timeout: 20_000 });
  await expect(choice).toHaveCount(0);
  await addAi(p);
  await add.getByRole("button", { name: /^ChatGPT/ }).click();
  await add.getByRole("button", { name: /ChatGPT plan, in Qixi's chat/ }).click();
  await add.getByRole("button", { name: "Copy a new line" }).click(); // Which computer isn't asked again: one is connected.
  await add.getByText("I have Qixi Connect already").click();
  const box = add.getByRole("textbox", { name: "The line for Qixi Connect" });
  await expect(box).toHaveValue(new RegExp(`^${BASE}/computer#`));
  await shot(p, "computer-2-line");
  const line = await box.inputValue(), code = line.split("#")[1]!;
  if (PROGRAM) await realProgram(line);
  else void program((await post("/computer/pair", { v: 1, code, name: "Laptop" })) as PairReply);
  await expect(add.getByRole("status").filter({ hasText: "ChatGPT is ready" })).toBeVisible({ timeout: 20_000 });
  await add.getByRole("button", { name: "Start chatting" }).click();
  const laptop = PROGRAM ? hostname().slice(0, 60) : "Laptop", computers = (await yourAis(p)).getByRole("listitem");
  await expect(choice.locator("option:checked")).toHaveText(`Codex on ${laptop}`, { timeout: 20_000 });
  // By its whole name: "Laptop" is found in "Old laptop" too.
  await expect(computers.filter({ hasText: `Codex on ${laptop}` })).toContainText("Ready");
  await shot(p, "computer-3-connected");
  await computers.getByRole("button", { name: "Disconnect AI on Old laptop" }).click();
  await computers.getByRole("button", { name: "Disconnect it" }).click();
  await expect(computers).toHaveCount(1);

  // The same person's phone: here with the computer's sign-in.
  const state = await p.context().storageState();
  const phone = await (await browser.newContext({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true, storageState: state })).newPage();
  phone.setDefaultTimeout(20_000);
  await phone.goto(BASE);
  const said = phone.getByRole("textbox", { name: "Message" }).filter({ visible: true });
  await expect(says(phone)).toHaveAttribute("placeholder", /^Only me: ask, or/, { timeout: 60_000 });
  await said.fill(ask("Make a lamp"));
  await phone.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(phone.getByTestId("ask-card")).toContainText("Your messages would go to OpenAI"); // through one's own computer too (Q0420)
  await phone.getByTestId("ask-card").getByRole("button", { name: "OK" }).tap();
  await expect(phone.locator(".chat .msg-ai", { hasText: "Make a lamp" }).last()).toContainText(PROGRAM ? "The cell is there. You said: Make a lamp" : "heard: Make a lamp", { timeout: 30_000 });
  await shot(phone, "phone-1-answered");
  await said.fill(ask("long work"));
  await phone.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(phone.locator(".chat .msg-ai", { hasText: "long work" })).toBeVisible({ timeout: 30_000 });
  // The page goes and comes back (Q0250): the computer worked on, and its chat is here again, once, with a Stop that reaches it.
  await phone.reload();
  await expect(phone.locator(".chat .msg-ai", { hasText: "long work" })).toHaveCount(1, { timeout: 60_000 });
  await expect(phone.locator(".chat .msg-user", { hasText: "long work" })).toHaveCount(1);
  await phone.getByRole("button", { name: "Stop", exact: true }).first().tap();
  await expect(phone.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0, { timeout: 20_000 });
  // It is over there too: the next one is answered.
  await said.fill(ask("Make a lamp again"));
  await phone.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(phone.locator(".chat .msg-ai", { hasText: "Make a lamp again" })).toBeVisible({ timeout: 30_000 });

  // Another page of theirs in the same chat shows what is asked here as it comes, without being loaded again, and the other way round.
  const other = await (await browser.newContext({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true, storageState: state })).newPage();
  other.setDefaultTimeout(20_000);
  await other.goto(BASE);
  await expect(other.locator(".chat .msg-ai", { hasText: "Make a lamp again" })).toHaveCount(1, { timeout: 60_000 });
  const askFrom = async (from: Page, to: Page, words: string) => {
    await from.getByRole("textbox", { name: "Message" }).filter({ visible: true }).fill(ask(words));
    await from.getByRole("button", { name: "Send", exact: true }).tap();
    for (const x of [from, to]) {
      await expect(x.locator(".chat .msg-user", { hasText: words })).toHaveCount(1, { timeout: 30_000 });
      await expect(x.locator(".chat .msg-ai", { hasText: words })).toHaveCount(1, { timeout: 30_000 });
      await expect(x.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0, { timeout: 20_000 });
    }
  };
  await askFrom(phone, other, "One from here");
  await askFrom(other, phone, "Two from there");
  await askFrom(phone, other, "Three back here");
  await shot(other, "phone-2-follows");
  // And the AI on the computer goes on with the one conversation.
  if (!PROGRAM) expect(new Set(["One from here", "Two from there", "Three back here"].map((w) => talk.get(w))).size).toBe(1);
  await other.context().close();
  await phone.context().close();

  await computers.getByRole("button", { name: /^Disconnect Codex on/ }).click();
  await computers.getByRole("button", { name: "Disconnect it" }).click();
  await expect(computers).toHaveCount(0);
  await expect(choice.locator("option", { hasText: "Codex on" })).toHaveCount(0);
});
