/**
 * On a Qixi server (Q0059) its owner picks a coding agent of their own too, and "this server's own" is the server's
 * (Q0081 points 7, 9), in both apps. Port: QIXI_E2E_PORT + 18. Needs the built pages: pnpm --filter @qixi/server-app build:pages
 */
import { request } from "node:https";
import { expect, test } from "@playwright/test";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";
import { pick } from "../phone-menus.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 18, SHOTS = process.env.QIXI_SHOTS;
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");

let q: ServerBehindProxy | undefined;
test.beforeAll(async () => {
  test.setTimeout(180_000);
  q = await serverBehindProxy(PORT, { ZHINU_CLAUDE_BIN: "/nowhere/claude" }); // a server without Claude Code
});
test.afterAll(async () => q?.stop());

test("the owner's list has their own coding agent, and says whose computer the other one is", async () => {
  test.setTimeout(180_000);
  const ben = await (await q!.browser.newContext({ viewport: { width: 1360, height: 820 }, ignoreHTTPSErrors: true })).newPage();
  await ben.goto(q!.invite("Ben", "owner"));
  await ben.getByRole("button", { name: "Sign in as Ben" }).click();
  await expect(ben.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  const chat = ben.locator(".chat"), list = chat.getByRole("combobox", { name: "AI", exact: true });
  await chat.locator(".chat-model").click();
  await expect(list).toHaveValue("computer");
  await expect(list.locator("option:checked")).toHaveText("This server's own, as set below");
  await expect(list.locator('optgroup[label="Your own"] option')).toHaveText(["This server's own, as set below", "My own coding agent (Claude Code, Codex…)"]);
  // How the list looks when it is open: a browser's own pop-up isn't in a picture of the page.
  if (SHOTS) await list.evaluate((l: HTMLSelectElement) => (l.size = 10));
  if (SHOTS) await ben.locator(".chat").screenshot({ path: `${SHOTS}/list-on-a-server.png` });
  if (SHOTS) await ben.locator('.chat select[aria-label="AI"]').evaluate((l: HTMLSelectElement) => (l.size = 0)); // a listbox while it is open
  await list.selectOption({ label: "My own coding agent (Claude Code, Codex…)" });
  const own = chat.getByRole("group", { name: "Your own coding agent" }), command = own.getByLabel("Command", { exact: true });
  // Short (Ben, 2026-12-28: "very wordy"): what it may do is behind More.
  await expect(own).toContainText("It connects itself and shows you round.");
  await expect(own).not.toContainText("You are the server admin");
  await expect(chat.locator(".chat-input textarea")).toHaveAttribute("placeholder", /^You chat in your own coding agent/);
  if (SHOTS) await ben.screenshot({ path: `${SHOTS}/agent-before.png` });

  // The agent first, then its key, which is named after it.
  const chip = (name: string) => own.getByRole("group", { name: "Which agent" }).getByRole("button", { name, exact: true });
  await own.getByRole("button", { name: "More", exact: true }).click();
  await expect(own).toContainText("You are the server admin, but it may do here only what an editor may");
  await chip("GitHub Copilot").click();
  await own.getByRole("button", { name: "Make a key and show me how" }).click();
  await expect(command).toHaveValue(/^copilot mcp add --transport http --header "Authorization: Bearer [\w-]{43}" qixi https:\/\/\S+\/mcp$/);
  const programs = own.getByRole("list", { name: "Your connected programs" }).getByRole("listitem");
  await expect(programs).toHaveCount(1);
  await expect(programs).toContainText("GitHub Copilot");
  const key = /Bearer ([\w-]{43})/.exec(await command.inputValue())![1]!, at = `${q!.base}/mcp`;

  // Another agent: the same key in its form, and no second one.
  await chip("Claude Code").click();
  await expect(command).toHaveValue(`claude mcp add --transport http qixi ${at} --header "Authorization: Bearer ${key}"`);
  await chip("Antigravity").click();
  await expect(command).toHaveValue(`agy mcp add --type http -H "Authorization: Bearer ${key}" qixi ${at}`);
  await expect(own.getByLabel("Header", { exact: true })).toHaveValue(`Authorization: Bearer ${key}`);
  if (SHOTS) await ben.screenshot({ path: `${SHOTS}/agent-antigravity.png` });
  await chip("Codex").click();
  await expect(own.getByLabel("Lines for config.toml", { exact: true })).toHaveValue(`[mcp_servers.qixi]\nurl = "${at}"\nhttp_headers = { "Authorization" = "Bearer ${key}" }`);
  if (SHOTS) await ben.screenshot({ path: `${SHOTS}/agent-codex.png` });
  await chip("Another").click();
  await expect(own.getByLabel("Address", { exact: true })).toHaveValue(at);
  await ben.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await own.getByRole("button", { name: "Copy: Header" }).click();
  await expect(own.getByRole("button", { name: "Copy: Header" })).toHaveText("Copied");
  expect(await ben.evaluate(() => navigator.clipboard.readText())).toBe(`Authorization: Bearer ${key}`);
  await expect(programs).toHaveCount(1);

  // The key is shown once: not after Done, and not in a page loaded again.
  await own.getByRole("button", { name: "Done" }).click();
  const shown = () => ben.evaluate(() => document.documentElement.outerHTML + [...document.querySelectorAll("input, textarea")].map((i) => (i as HTMLInputElement).value).join());
  expect(await shown()).not.toContain(key);
  await ben.reload();
  await chat.locator(".chat-model").click({ timeout: 60_000 });
  await expect(programs).toHaveCount(1);
  expect(await shown()).not.toContain(key);
  await own.getByRole("button", { name: "More", exact: true }).click();
  // As narrow as a phone nothing of it is cut off. The Chat is a window there, and the whole list of AIs the last row of "Which AI answers" (Q0280).
  await ben.setViewportSize({ width: 360, height: 780 });
  await pick(ben, "Which AI answers", "Manage AIs…");
  await own.getByRole("button", { name: "More", exact: true }).click(); // opened anew, so folded again
  for (const name of ["Antigravity", "Codex"]) {
    await chip(name).click();
    expect(await own.evaluate((e) => e.scrollWidth - e.clientWidth), name).toBeLessThanOrEqual(0);
    if (SHOTS) await ben.screenshot({ path: `${SHOTS}/agent-360-${name}.png` });
    // Its last line can be scrolled to, over the message box and not under it.
    const last = own.locator(":scope > *").last();
    await last.scrollIntoViewIfNeeded();
    const [a, b] = [await last.boundingBox(), await chat.locator(".chat-input").boundingBox()];
    expect(a!.y + a!.height, name).toBeLessThanOrEqual(b!.y);
  }
  await ben.setViewportSize({ width: 1360, height: 820 });
  await chat.locator(".chat-model").click();
  await programs.getByRole("button", { name: "End" }).click();
  await expect(programs).toHaveCount(0);

  await list.selectOption({ value: "computer" });
  // This server's own Claude Code isn't there: what is said is about the server, and names the other choice.
  const form = chat.getByRole("group", { name: "Chat and models" });
  await form.getByRole("combobox").first().selectOption("claude-code");
  await expect(form).toContainText("Claude Code isn't installed on this server");
  await form.getByRole("button", { name: "Save" }).click();
  // Saved: the chat has begun anew with it. (A message sent before that is lost with the old one.)
  await expect(form).toHaveCount(0);
  await expect(chat.locator(".chat-model")).toContainText("Claude Code");
  await chat.locator("textarea").last().fill("hello");
  await chat.locator("textarea").last().press("Enter");
  await expect(chat).toContainText("Couldn't start Claude Code on this server (spawn /nowhere/claude ENOENT)", { timeout: 30_000 });
  await expect(chat).toContainText('pick "My own coding agent"');
  if (SHOTS) await ben.screenshot({ path: `${SHOTS}/no-claude-on-the-server.png` });

  await ben.goto(`${q!.base}/niulang/`);
  const nl = ben.locator(".nl-chat"), theirs = nl.getByRole("combobox", { name: "AI", exact: true });
  await nl.locator(".chat-model").click({ timeout: 60_000 });
  await expect(theirs.locator("option:checked")).toHaveText("This server's own, as set below");
  await expect(theirs).toContainText("My own coding agent (Claude Code, Codex…)");
});

/** What a program on somebody's computer sends first. */
const call = (key: string) => new Promise<number>((ok, no) => {
  const r = request({ host: "127.0.0.1", port: PORT + 1, path: "/mcp", method: "POST", rejectUnauthorized: false, headers: { host: new URL(q!.base).host, authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream" } }, (a) => (a.resume(), ok(a.statusCode ?? 0)));
  r.on("error", no);
  r.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } } }));
});

for (const [who, level] of [["Eve", "editor"], ["Vic", "viewer"]] as const)
  test(`with no AI, ${level === "editor" ? "an editor" : "a viewer"} finds the choice under the box, in both apps, and hears when it can't be loaded`, async () => {
    test.setTimeout(180_000);
    const page = await (await q!.browser.newContext({ viewport: { width: 1360, height: 820 }, ignoreHTTPSErrors: true })).newPage();
    // The session's answers about whose AI it is, refused while `broken`.
    let broken = false;
    await page.routeWebSocket(/\/rpc/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((m) => {
        const asked = JSON.parse(String(m)) as { id: number; method: string };
        if (broken && (asked.method === "chat.status" || asked.method === "ai.mine")) ws.send(JSON.stringify({ id: asked.id, error: { message: "ai.json can't be read" } }));
        else server.send(m);
      });
    });
    await page.goto(q!.invite(who, level));
    await page.getByRole("button", { name: `Sign in as ${who}` }).click();
    await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });

    for (const [app, box] of [["", ".chat"], ["niulang/", ".nl-chat"]] as const) {
      if (app) await page.goto(`${q!.base}/${app}`);
      const chat = page.locator(box), under = chat.locator(".chat-model"), choice = chat.getByRole("group", { name: "Which AI answers" }), list = choice.getByRole("combobox", { name: "AI", exact: true });
      const typed = chat.locator(".chat-input textarea");
      // No AI: open from the start, named under the box; it closes and opens there.
      await expect(under).toHaveText("Choose an AI", { timeout: 60_000 });
      await expect(list).toHaveValue("none");
      await expect(typed).toHaveAttribute("placeholder", /^First choose an AI, under this box/);
      await expect(chat).toContainText("Choose one in the list at the top of this chat (Choose an AI under the message box opens and closes it)");
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/no-ai-${level}-${app ? "niulang" : "zhinu"}.png` });
      await under.click();
      await expect(choice).toHaveCount(0);
      await under.click();

      // An agent of their own: it stays open to be set up, and the chat says where they chat then.
      await list.selectOption({ value: "program" });
      const own = choice.getByRole("group", { name: "Your own coding agent" }), programs = own.getByRole("list", { name: "Your connected programs" });
      // Behind More since the words were shortened (Ben, 2026-12-28).
      await own.getByRole("button", { name: "More", exact: true }).click();
      await expect(own).toContainText("It may do here what you may");
      await expect(under).toHaveText("Your own coding agent");
      await expect(typed).toHaveAttribute("placeholder", /^You chat in your own coding agent, not here: this box needs a server AI or a key/);
      await expect(chat).toContainText("You chat in your own coding agent, not here: it works in this Qixi with you.");
      if (!app) {
        await own.getByRole("button", { name: "Antigravity" }).click();
        await own.getByRole("button", { name: "Make a key and show me how" }).click();
        await expect(programs).toContainText("not connected yet");
        const key = /Bearer ([\w-]{43})/.exec(await own.getByLabel("Header", { exact: true }).inputValue())![1]!;
        expect(await call(key)).toBe(200);
        await expect(programs).toContainText("last here", { timeout: 15_000 });
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/connected-${level}.png` });
        // Ended, its key is good for nothing and goes from the page.
        await programs.getByRole("button", { name: "End" }).click();
        await expect(programs).toHaveCount(0);
        await expect(own.getByLabel("Header", { exact: true })).toHaveCount(0);
        await expect(own.getByRole("button", { name: "Make a key and show me how" })).toBeVisible();
      }
      // With one, it is closed the next time.
      await page.reload();
      await expect(under).toHaveText("Your own coding agent", { timeout: 60_000 });
      await expect(choice).toHaveCount(0);

      // It can't be loaded: said, with a way to ask again.
      broken = true;
      await page.reload();
      await expect(choice.getByRole("alert")).toContainText("Which AIs you can use couldn't be loaded.", { timeout: 60_000 });
      await expect(choice.getByRole("alert")).toContainText("ai.json can't be read");
      await expect(under).toHaveText("Choose an AI");
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/not-loaded-${level}-${app ? "niulang" : "zhinu"}.png` });
      broken = false;
      await choice.getByRole("button", { name: "Try again" }).click();
      await expect(under).toHaveText("Your own coding agent");
      await list.selectOption({ value: "none" }); // for the other app
      await expect(under).toHaveText("Choose an AI");
    }
  });
