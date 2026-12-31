/**
 * The shared task list in the Chat window (Q0125, mockup docs/mockups/chat-tasks.html), in both apps: two people in their
 * own browsers and an agent of the second over /mcp. Pictures with ZHINU_SHOTS=<folder>.
 * Run: cd tests/e2e && QIXI_E2E_PORT=5420 npx playwright test -c qixi/playwright.config.ts --workers=1 b57-tasks
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession, type SessionClient } from "@zhinu/core";
import { saysOk } from "../../../packages/server/src/safety/says-ok.fixture.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";
import { goTo } from "../phone-menus.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 1, BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.ZHINU_SHOTS;
let server: ChildProcess | undefined, link = "";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const tmp = e2eTmp("tasks-"), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1" }, stdio: ["ignore", "pipe", "inherit"] });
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
test.afterAll(() => endServer(server));

const signIn = async (page: Page, to: string) => {
  await page.goto(to);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
};
const sessionOf = async (page: Page): Promise<SessionClient> => {
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const Socket = class extends WebSocket { constructor(url: string) { super(url, { headers: { cookie, origin: BASE } } as never); } };
  return saysOk(await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" }, Socket as never, 20_000));
};
/** A program's own MCP session over HTTP: the words of each tool's answer. */
async function program(key: string): Promise<(name: string, args?: object) => Promise<string>> {
  let session = "", id = 0;
  const post = async (method: string, params: object, note = false) => {
    const r = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${key}`, ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", method, params, ...(note ? {} : { id: ++id }) }) });
    session ||= r.headers.get("mcp-session-id") ?? "";
    const text = await r.text();
    return note ? undefined : (JSON.parse(text.startsWith("{") ? text : /^data: (.*)$/m.exec(text)![1]!) as { result: { content: { text?: string }[] } }).result;
  };
  await post("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } });
  await post("notifications/initialized", {}, true);
  await post("tools/list", {});
  return async (name, args = {}) => (await post("tools/call", { name, arguments: args }))!.content.map((c) => c.text ?? "").join("\n");
}
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SHOTS, `${name}-${colorScheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
};
const chat = (page: Page) => page.locator(".chat-frame");
const menu = (page: Page) => page.locator(".chat-chats-button").first();
const tasks = (page: Page) => page.getByTestId("tasks");
const card = (page: Page, title: string) => tasks(page).locator(".task", { hasText: title });
const tab = (page: Page, name: string) => tasks(page).getByRole("button", { name: new RegExp(`^${name}`) });
const press = (page: Page, title: string, name: string) => card(page, title).getByRole("button", { name, exact: true }).click();
const openTasks = async (page: Page) => {
  await menu(page).click();
  await chat(page).getByRole("button", { name: "Shared", exact: true }).click();
  await chat(page).getByRole("button", { name: /^Tasks/ }).click();
  await expect(tasks(page)).toBeVisible();
};

test("a person adds, another gives it to their agent, it hands in, a person sends back and accepts", async ({ page, browser }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, link);
  const ben = await sessionOf(page);
  const george = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  george.on("pageerror", (e) => errors.push(e.message));
  await signIn(george, `${BASE}${(await ben.call("access.invite", { person: "George", level: "editor" })).path}`);
  const g = await sessionOf(george);
  const run = await program((await g.call("ai.program.add", { name: "Antigravity" })).key);
  await run("create_cell", { name: "Night light", project: "First try" });

  await openTasks(page);
  await expect(page.locator(".chat-tab")).toContainText("Tasks");
  await expect(tasks(page)).toContainText("Nothing here.");
  await tasks(page).getByRole("button", { name: "Add a task" }).click();
  const form = tasks(page).getByRole("form", { name: "Add a task" });
  await form.getByLabel("What", { exact: true }).fill("Check the resistor R1");
  await form.getByLabel("Where", { exact: true }).fill("Night light, R1");
  await form.getByLabel("Done when", { exact: true }).fill("Its value is right, or what is wrong is written down");
  await form.getByRole("button", { name: "Checking" }).click();
  await shot(page, "1-add");
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(card(page, "Check the resistor R1")).toContainText("From you");
  await ben.call("tasks.add", { title: "Print the stand and send a photo", where: "Knob arm", until: "The knob turns without rubbing", person: true });
  await run("tasks_suggest", { what: "Write how bright D1 is in the design notes", where: "Night light", kind: "look" });
  await expect(card(page, "Write how bright")).toContainText("Suggested by George's Antigravity");
  await expect(tab(page, "Open")).toHaveText("Open 3");
  // Ben has no agent here: nothing speaks of one.
  await card(page, "Check the resistor R1").locator(".task-open").click();
  await expect(card(page, "Check the resistor R1").getByRole("button", { name: "Give it to my agent" })).toHaveCount(0);
  await expect(tasks(page).getByText("My agent takes tasks")).toHaveCount(0);
  await shot(page, "2-open");
  await card(page, "Write how bright").locator(".task-open").click();
  await press(page, "Write how bright", "Drop it");
  await expect(card(page, "Write how bright")).toHaveCount(0);

  // George gives it to his agent, which had seen nothing of it before.
  await openTasks(george);
  expect(await run("tasks_read")).not.toContain("resistor");
  await card(george, "Check the resistor R1").locator(".task-open").click();
  await shot(george, "3-given-choices");
  await press(george, "Check the resistor R1", "Give it to my agent");
  await expect(card(george, "Check the resistor R1")).toContainText("Your agent is on it");
  const read = await run("tasks_read"), id = /Task (\S+), number 1/.exec(read)![1]!;
  expect(read).toContain("Check the resistor R1");
  const cell = (await ben.call("tasks.get", { task: id })).links[0]!.id;
  await run("open_cell", { id: cell });
  await run("place_part", { part: "Device:R", at: { x: 50, y: 50 }, reference: "R1", value: "1k" });
  await tab(page, "Being done").click();
  await expect(card(page, "Check the resistor R1")).toContainText("George's agent is on it");
  await card(page, "Check the resistor R1").locator(".task-open").click();
  // Show opens the cell, and there a notice in the bar says who is at it; before, there is none.
  await expect(page.locator(".task-here")).toHaveCount(0);
  await press(page, "Check the resistor R1", "Show");
  await expect(page.locator(".task-here")).toBeVisible();
  await expect(page.locator(".task-here")).toContainText("George's agent is working on R1");
  await expect(page.locator(".task-here")).toHaveAttribute("title", /George's agent is working on R1/);
  await shot(page, "4-being-done");

  await run("tasks_update", { task: id, number: 1, what: "done", text: "R1 was missing. I placed one with 1 kΩ." });
  await tab(page, "To check").click();
  const c = card(page, "Check the resistor R1");
  await c.locator(".task-open").click();
  await expect(c).toContainText("George's agent is finished");
  await expect(c).toContainText("I placed one with 1 kΩ.");
  await expect(c).toContainText(/Electrical rules: /);
  await expect(c).toContainText("Changed more than notes, though the task was checking.");
  await c.getByRole("button", { name: "Look at the changes" }).click();
  await expect(c.locator(".room-doc")).toContainText("R1");
  await shot(page, "5-to-check");
  await c.getByRole("button", { name: "Send back…" }).click();
  await c.getByRole("textbox", { name: "What is missing" }).fill("Which current flows then?");
  await c.getByRole("button", { name: "Send back", exact: true }).click();
  // Not his person's words: it waits until George gives it again.
  await tab(george, "Being done").click();
  await expect(card(george, "Check the resistor R1")).toContainText("sent back, waits for its person");
  expect(await run("tasks_read")).not.toContain("Which current");
  if (!(await card(george, "Check the resistor R1").getByRole("button", { name: "Give it to my agent again" }).isVisible())) await card(george, "Check the resistor R1").locator(".task-open").click();
  await press(george, "Check the resistor R1", "Give it to my agent again");
  await expect.poll(() => run("tasks_read")).toContain("Which current");
  const n = (await ben.call("tasks.get", { task: id })).lease;
  await run("tasks_update", { task: id, number: n, what: "done", text: "3 mA at 5 V." });
  await tab(page, "To check").click();
  if (!(await c.getByRole("button", { name: "Accept" }).isVisible())) await c.locator(".task-open").click();
  await c.getByRole("button", { name: "Accept" }).click();
  await expect(tab(page, "Done")).toHaveAttribute("aria-pressed", "true");
  await expect(card(page, "Check the resistor R1")).toContainText("George's agent");
  await expect(card(page, "Check the resistor R1")).toContainText("accepted by you");

  // Asking about one starts its thread; asked again it is the same one.
  await tab(page, "Open").click();
  await card(page, "Print the stand").locator(".task-open").click();
  await press(page, "Print the stand", "Ask about it");
  await expect(page.getByTestId("room")).toContainText("About a task");
  await expect(page.locator(".chat-tab")).toContainText("Print the stand");

  // George lets his agent choose.
  await george.getByRole("button", { name: /^My agent takes tasks/ }).click();
  await shot(george, "6-menu");
  await george.getByRole("menuitemradio", { name: /It may choose open tasks/ }).click();
  const box = george.getByRole("group", { name: "Your agent may choose open tasks by itself" });
  await box.getByRole("button", { name: "Changing circuits" }).click();
  await box.getByRole("button", { name: "1 a day", exact: true }).click();
  await shot(george, "7-choosing");
  await box.getByRole("button", { name: "OK", exact: true }).click();
  await expect(tasks(george)).toContainText("Your agent may choose: checking, looking things up, changing circuits, 1 a day");
  await g.call("tasks.add", { title: "Look up how hot D1 may get", kind: "look" });
  expect(await run("tasks_next")).toContain("how hot D1");
  await expect(card(george, "how hot D1")).toContainText("chose it itself");

  // A phone.
  await george.setViewportSize({ width: 390, height: 780 });
  // Tasks is in the Chat window's head there (Q0280).
  if (!await tasks(george).isVisible()) {
    await goTo(george, "Chat");
    await george.locator(".phone-chat-head").getByRole("button", { name: /^Tasks:/ }).click();
  }
  await expect(tasks(george)).toBeVisible();
  await card(george, "how hot D1").locator(".task-open").click();
  await shot(george, "8-phone");
  await tab(george, "Open").click();
  await tasks(george).getByRole("button", { name: "Add a task" }).click();
  await shot(george, "9-phone-add");
  expect(await george.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
});
