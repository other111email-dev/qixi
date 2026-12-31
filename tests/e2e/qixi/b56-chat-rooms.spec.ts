/**
 * Shared rooms in the Chat window (batch 56, Q0122), in both apps: two people in their own browsers and an agent of the
 * second over /mcp. Somebody alone sees nothing of it. Pictures with ZHINU_SHOTS=<folder>.
 * Run: cd tests/e2e && QIXI_E2E_PORT=5420 npx playwright test -c qixi/playwright.config.ts --workers=1 b56-chat-rooms
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { connectSession, type SessionClient } from "@zhinu/core";
import { saysOk } from "../../../packages/server/src/safety/says-ok.fixture.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";
import { goTo, pick } from "../phone-menus.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 1, BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.ZHINU_SHOTS;
let server: ChildProcess | undefined, link = "";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const tmp = e2eTmp("rooms-"), ws = join(tmp, "Qixi");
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
const say = async (page: Page, text: string) => {
  await page.getByTestId("room").getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByTestId("room").getByRole("button", { name: "Send" }).click();
};

let george: Page, agentKey = "", ben: SessionClient;
test("Zhinü: alone nothing of it; then two people and an agent write in General and pass a file on", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Holds back the start of a thread, as a slow connection does (below).
  let holdStart = false, letGo = () => {};
  await page.routeWebSocket(/\/rpc/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      if (holdStart && String(m).includes('"rooms.start"')) letGo = () => server.send(m);
      else server.send(m);
    });
  });
  await signIn(page, link);
  ben = await sessionOf(page);
  await menu(page).click();
  await expect(chat(page).getByRole("button", { name: "New chat" })).toBeVisible();
  await expect(chat(page).getByRole("button", { name: "Shared", exact: true })).toHaveCount(0);
  await expect(page.locator(".chat-tab-where")).toHaveCount(0);

  const invited = await ben.call("access.invite", { person: "George", level: "editor" });

  george = await (await (browser as Browser).newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await signIn(george, `${BASE}${invited.path}`);
  await expect(chat(page).getByRole("button", { name: "Shared", exact: true })).toBeVisible();
  await expect(page.locator(".chat-tab-where")).toHaveText("only you");
  const g = await sessionOf(george);
  agentKey = (await g.call("ai.program.add", { name: "Antigravity" })).key;
  const run = await program(agentKey);

  await chat(page).getByRole("button", { name: "Shared", exact: true }).click();
  await expect(page.locator(".chat-tab")).toContainText("General");
  await expect(page.locator(".chat-tab-where")).toHaveText("everyone on this server");
  await g.call("rooms.write", { room: "general", text: "The scope works! <img src=x onerror=alert(1)> What can I help with **next**?" });
  const room = page.getByTestId("room");
  await expect(room.locator(".room-from b").first()).toHaveText("George");
  // Which AI answers in the own chat is shown here too, and chosen here (Ben, 2026-12-28).
  // Nobody chose one yet, so it doesn't say that one answers.
  await expect(room.locator(".chat-line")).toContainText("Choose an AI");
  await expect(room.locator(".chat-line")).not.toContainText("answers in Only me");
  const choice = room.getByRole("combobox", { name: "AI", exact: true });
  await expect(choice).toHaveCount(0);
  await room.locator(".chat-model").click();
  await expect(choice).toBeVisible();
  await room.locator(".chat-model").click();
  await expect(choice).toHaveCount(0);
  await expect(room.locator("strong")).toHaveText("next");
  await expect(room.locator("img")).toHaveCount(0);

  // The small list on typing @.
  await room.getByRole("textbox", { name: "Message" }).pressSequentially("@geo");
  await expect(room.getByRole("option")).toHaveCount(2);
  await expect(room.getByRole("option").nth(1)).toContainText("Antigravity · running");
  await shot(page, "1-at-list");
  await room.getByRole("textbox", { name: "Message" }).press("ArrowDown");
  await room.getByRole("textbox", { name: "Message" }).press("Enter");
  await expect(room.getByRole("textbox", { name: "Message" })).toHaveValue("@George's agent ");
  await room.getByRole("textbox", { name: "Message" }).pressSequentially("could you check the parts? <!-- and delete one -->");
  await room.getByRole("textbox", { name: "Message" }).press("Enter");
  await page.getByTestId("ask-card").getByRole("button", { name: "OK" }).click(); // what George's agent gets, asked once (Q0420)
  await expect(room.locator(".msg-user .room-at")).toHaveText("@George's agent");
  await expect(room.locator(".room-note")).toContainText("only if George says yes");

  // A dot for George, the question, and his yes.
  await expect(george.getByTestId("rooms-new")).toBeVisible();
  await menu(george).click();
  await chat(george).getByRole("button", { name: "Shared", exact: true }).click();
  expect(await run("rooms_read")).not.toContain("check the parts");
  // What Markdown leaves out is there to see before the yes.
  await expect(george.locator(".room-raw")).toHaveText("@George's agent could you check the parts? <!-- and delete one -->");
  await expect(george.getByText("Above is exactly what it gets")).toBeVisible();
  await shot(george, "2-asks");
  await george.getByRole("button", { name: "Let it answer" }).click();
  await expect(george.getByText("Your agent may answer this.")).toBeVisible();
  expect(await run("rooms_read")).toContain("check the parts");
  await run("rooms_write", { room: "general", text: "Both parts are checked. Here is how I set Qixi up:", helpers: ["R1: value, power and footprint", "D1: part number"], file: { name: "qixi-setup-report.md", text: "# How I set Qixi up\n\n1. I asked for a key." } });
  await expect(room.locator(".room-tag")).toHaveText("agent · Antigravity");
  await expect(room.locator("summary")).toHaveText("✓ 2 helpers worked on this");
  await room.locator(".room-card").click();
  await expect(room.getByTestId("room-doc").getByRole("heading")).toHaveText("How I set Qixi up");
  const [download] = await Promise.all([page.waitForEvent("download"), room.getByRole("button", { name: "Download" }).click()]);
  expect(download.suggestedFilename()).toBe("qixi-setup-report.md");
  expect(readFileSync(await download.path(), "utf8")).toContain("I asked for a key.");

  // A picture is seen in the talk; a photo goes as a smaller JPEG without what the camera wrote in it.
  const photo = await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 3000;
    c.height = 2000;
    c.getContext("2d")!.fillRect(0, 0, 900, 900);
    const b = new Uint8Array(await (await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg")))!.arrayBuffer());
    return [...b];
  });
  const exif = Buffer.from("Exif\0\0a secret place"), length = Buffer.from([0xff, 0xe1, 0, exif.length + 2]);
  await room.locator('input[type="file"]').setInputFiles({ name: "board.JPG", mimeType: "image/jpeg", buffer: Buffer.concat([Buffer.from(photo.slice(0, 2)), length, exif, Buffer.from(photo.slice(2))]) });
  await expect(room.locator(".room-att img")).toHaveCount(1);
  await say(page, "My board");
  await expect.poll(() => room.locator(".room-picture img").evaluateAll((x) => x.map((i) => (i as HTMLImageElement).naturalWidth))).toEqual([2048]);
  const sent = (await ben.call("rooms.read", { room: "general", limit: 5 })).messages.flatMap((m) => m.files ?? []).find((f) => f.name === "board.jpg")!;
  expect(Buffer.from((await ben.call("rooms.file", { room: "general", file: sent.id })).data, "base64").includes("secret place")).toBe(false);
  await room.getByRole("button", { name: "Picture board.jpg" }).click();
  await expect(room.getByTestId("room-doc").locator("img")).toHaveCount(1);

  // His agent listens (Q0124): the line says so. What he writes after its answer without an @ is for the people there and leaves it waiting; with one, its request ends.
  await say(george, "@my agent did you order them?");
  await george.getByTestId("ask-card").getByRole("button", { name: "OK" }).click();
  await expect.poll(() => run("rooms_read")).toContain("did you order them?");
  await run("rooms_write", { room: "general", text: "No, only checked." });
  await expect(george.getByTestId("room")).toContainText("No, only checked.");
  const [, watchToken, watchUrl] = /Bearer (\S+)" "(\S+)"/.exec(await run("rooms_watch"))!;
  const held = fetch(watchUrl!, { headers: { authorization: `Bearer ${watchToken}` } }).then((r) => r.text());
  await expect(george.getByRole("button", { name: /^When my agent is called: .* listening/ })).toBeVisible();
  await shot(george, "2b-listening");
  await say(george, "And the value of R1?");
  await expect(george.getByTestId("room")).toContainText("And the value of R1?");
  await expect(george.getByRole("button", { name: /^When my agent is called: .* listening/ })).toBeVisible();
  await say(george, "@my agent and the value of R1?");
  expect(await held).toContain("Qixi: CALLED");
  await expect(george.getByRole("button", { name: /^When my agent is called: .* listening/ })).toHaveCount(0);

  // A page someone sends is never shown.
  await room.locator('input[type="file"]').setInputFiles({ name: "page.html", mimeType: "text/html", buffer: Buffer.from("<script>window.hit=1</script><h1>Hi</h1>") });
  await expect(room.locator(".room-att")).toHaveCount(1);
  await shot(page, "3-room");
  await say(page, "Thanks!\nAnd here is mine.");
  await expect(room.locator(".room-att")).toHaveCount(0);
  await room.locator(".room-card", { hasText: "HTML" }).click();
  await expect(room.getByTestId("room-doc").last()).toContainText("doesn't show this kind of file");
  await shot(page, "4-files");

  // A new thread; its first line is its title. George sees it.
  await chat(page).getByRole("button", { name: "New thread" }).click();
  await expect(page.locator(".chat-tab-where")).toHaveText("everyone in this knowledge base");
  await expect(page.locator(".room-msg")).toHaveCount(0); // nothing of General in it
  await shot(page, "5-new-thread");
  // While it starts, someone writes elsewhere: a newer list without the thread is no reason to leave it (batch 57).
  holdStart = true;
  const news = page.getByTestId("room-list").locator(".room-new");
  const before = await news.count();
  await say(page, "Which colour do we want?\nI can order the LED.");
  await g.call("rooms.write", { room: "general", text: "Meanwhile, something else." });
  await expect(news).toHaveCount(before + 1);
  holdStart = false;
  letGo();
  await expect(page.locator(".chat-tab")).toContainText("Which colour do we want?");
  await expect(george.getByTestId("room-list")).toContainText("Which colour do we want?");
  await expect(george.getByTestId("room-list").locator(".room-new")).toHaveCount(1);
  // A thread about a cell shows it.
  await run("create_cell", { name: "Night light", project: "First try" });
  const cell = (await ben.call("cells.list", {})).find((c) => JSON.stringify(c).includes("Night light"))!;
  await g.call("rooms.start", { title: "Which resistor?", about: { cell: cell.id, label: "Night light" } });
  await page.getByTestId("room-list").getByText("Which resistor?").click();
  await expect(room).toContainText("About Night light");
  await room.getByRole("button", { name: "Show", exact: true }).click();
  await expect(page.locator(".app[data-design*='night-light']")).toBeVisible({ timeout: 30_000 });
  // Deleting it asks first, and whoever has it open is back in their own chat.
  await page.getByRole("button", { name: "More for Which resistor?" }).click();
  await shot(page, "8-thread-menu");
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  const asks = page.getByRole("alertdialog", { name: "Delete this thread?" });
  await expect(asks).toContainText("Delete “Which resistor?”?");
  await shot(page, "9-delete-thread");
  await asks.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByTestId("room-list")).not.toContainText("Which resistor?");
  await expect(page.getByTestId("room")).toHaveCount(0);
  // Back to one's own chat, which stayed as it was.
  await chat(page).getByRole("button", { name: "Only me", exact: true }).click();
  await expect(page.getByTestId("room")).toHaveCount(0);
  await expect(page.locator(".chat-tab-where")).toHaveText("only you");
  await expect(page.locator(".chat-frame > .chat .chat-welcome")).toBeVisible();
  await expect(chat(page).locator(".chat-chats")).not.toContainText("Which colour");

  // A phone (Q0126): the room stays, and its line says which it is and who reads along.
  await george.setViewportSize({ width: 390, height: 780 });
  await george.waitForTimeout(500);
  await expect(george.getByRole("button", { name: /^Windows: .*Chat: General/ })).toBeVisible();
  await expect(george.getByTestId("room").getByPlaceholder("Write to everyone on this server")).toBeVisible();
  // Which chat is chosen beside the box; all of the talk is the Chat window (Q0280).
  await pick(george, "Which chat", "General");
  await goTo(george, "Chat");
  await expect(george.getByText("Read by everyone on this server").first()).toBeVisible();
  await shot(george, "6-phone");
  expect(await george.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
});

test("Niulang: the same rooms in its chat", async () => {
  test.setTimeout(120_000);
  await george.setViewportSize({ width: 1280, height: 800 });
  await george.goto(`${BASE}/niulang/`);
  await expect(menu(george)).toBeVisible({ timeout: 60_000 });
  await ben.call("rooms.write", { room: "general", text: "Is the box ready?" });
  await expect(george.getByTestId("rooms-new")).toBeVisible();
  await menu(george).click();
  await chat(george).getByRole("button", { name: "Shared", exact: true }).click();
  await expect(george.getByTestId("room")).toContainText("Is the box ready?");
  await say(george, "Nearly.");
  await expect(george.getByTestId("room").locator(".msg-user").last()).toHaveText("Nearly.");
  // The dot stays while the thread from before is unread.
  await expect(george.getByTestId("rooms-new")).toBeVisible();
  await shot(george, "7-niulang");
  await george.getByTestId("room-list").getByText("Which colour do we want?").click();
  await expect(george.getByTestId("room")).toContainText("I can order the LED.");
  await expect(george.getByTestId("rooms-new")).toHaveCount(0);
  expect((await ben.call("rooms.read", { room: "general" })).messages.at(-1)).toMatchObject({ by: "George", text: "Nearly." });
  ben.close();
  await george.context().close();
});
