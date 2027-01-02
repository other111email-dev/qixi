/**
 * Claude Code in the chat (Qixi Q0015, batch 30 e10), with the e2e servers' stand-in `claude` (never a real one): a
 * Bash request shows its card with Allow / Allow for this chat / Always for this folder / Deny; the session map says
 * "1 waiting"; Settings → Agents shows the two settings apart (Design changes: auto / propose; Claude Code: ask /
 * accept edits / auto / plan, auto by default) and lists an "Always for this folder" answer, which stops later prompts
 * for that folder and can be removed. Screenshots for the batch report go to tests/e2e/shots/batch-30/A-shots/.
 */
import { byCell, cellIdRe } from "./cell-id.ts";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type ChatConfig, connectSession, type Prefs, type SessionClient } from "@zhinu/core";
import { addonsOn } from "./features.ts";
import { ask } from "./ask.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const SHOTS = join(import.meta.dirname, "shots/batch-30/A-shots");
const shoot = process.env["ZHINU_E2E_SHOTS"] === "1";

const DESIGN = "fixture/rc_filter";
let c: SessionClient;
let before: ChatConfig;
let beforeMode: Prefs["claudeCodeMode"];
let beforeAlways: string[];
let beforeChats: Set<string>;

/** The chats that touched the design (Qixi Q0019: one list, none filed under a cell), by id. */
async function designChats(): Promise<{ id: string }[]> {
  const w = await connectSession(RPC, { kind: "human", id: "Ben" }, WebSocket as never);
  try {
    await w.call("cell.open", { id: DESIGN });
    return (await w.call("chat.list", { chatIndex: 4 })).chats.filter((ch) => ch.cells?.some((x) => !!x.id && cellIdRe(DESIGN).test(x.id))).map((ch) => ({ id: ch.id }));
  } finally {
    w.close();
  }
}
const ruleKey = (r: { folder: string; scope: string }) => `${r.folder}\0${r.scope}`;

test.beforeEach(async () => {
  c = await connectSession(RPC, { kind: "human", id: "Ben" }, WebSocket as never);
  before = (await c.call("chat.status", {})).config;
  beforeMode = (await c.call("prefs.get", {})).claudeCodeMode;
  beforeAlways = (await c.call("agents.always", {})).map(ruleKey);
  beforeChats = new Set((await designChats()).map((x) => x.id));
  await c.call("chat.configure", { config: { provider: "claude-code", model: "claude-opus-5-5" } });
  await c.call("safety.ai.ok", { id: "anthropic", name: "Anthropic" }); // said long ago (Q0420)
});
// Leave the shared e2e server as found: later specs (copy-text, two-designs) expect rc_filter's chat empty.
test.afterEach(async ({ page }) => {
  await page.close().catch(() => undefined);
  for (const x of await designChats().catch(() => [])) {
    if (!beforeChats.has(x.id)) await c.call("chat.delete", x).catch(() => undefined);
  }
  for (const r of await c.call("agents.always", {}).catch(() => [])) {
    if (!beforeAlways.includes(ruleKey(r))) await c.call("agents.always", { remove: { folder: r.folder, scope: r.scope } }).catch(() => undefined);
  }
  await c.call("chat.configure", { config: before }).catch(() => undefined);
  await c.call("prefs.set", { prefs: { claudeCodeMode: beforeMode ?? "auto" } }).catch(() => undefined);
  c.close();
});

async function send(page: Page, text: string) {
  // Enter sends only once the last answer has ended (while answering it waits for Ctrl+Enter to queue).
  await expect(page.locator(".chat .chat-ring.running")).toHaveCount(0, { timeout: 30_000 });
  const box = page.getByLabel("Message");
  await box.fill(ask(text));
  await box.press("Enter");
}

test("a Bash request is a card in the chat; the map says 1 waiting; Always for this folder is listed in Settings → Agents and stops later prompts", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(`/?design=${DESIGN}`);
  await expect(page.locator(`.app${byCell("data-design", DESIGN)}`)).toBeVisible({ timeout: 15_000 });
  const chat = page.locator(".chat");

  await send(page, 'ask Bash {"command":"git status"}');
  const card = chat.getByRole("group", { name: "Claude Code asks: Run git status" });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText("waiting for you");
  for (const b of ["Allow", "Allow for this chat", "Deny"]) await expect(card.getByRole("button", { name: b, exact: true })).toBeVisible();
  // A command isn't in a folder: no "Always for this folder" for Bash (Q0015 review fix 1).
  await expect(card.getByRole("button", { name: "Always for this folder", exact: true })).toHaveCount(0);
  // Claude Code's mode is in the panel that opens from the model's name (Q0087), not in the line under the box, which
  // names it only while this chat lets more through than new chats do.
  const line = chat.locator(".chat-line");
  await expect(line).not.toContainText("Claude Code:");
  await chat.locator(".chat-model").click();
  const mode = chat.getByRole("combobox", { name: "Claude Code mode" });
  await expect(mode).toHaveValue("auto");
  await mode.selectOption("acceptEdits");
  await expect(line).toContainText("Claude Code: Accept edits");
  // Only for Claude Code: another provider in the form has no such setting.
  const provider = chat.getByRole("combobox", { name: "Provider" });
  await provider.selectOption("anthropic");
  await expect(mode).toHaveCount(0);
  await provider.selectOption("claude-code");
  await mode.selectOption("manual");
  await expect(line).not.toContainText("Claude Code:");
  await mode.selectOption("auto");
  await expect(line).not.toContainText("Claude Code:");
  // The line is right whatever changed the mode: the person's usual mode, and the session map (Q0087).
  await c.call("prefs.set", { prefs: { claudeCodeMode: "manual" } });
  await expect(line).toContainText("Claude Code: Auto");
  if (addonsOn("session-map")) {
    const window = (await c.call("session.map", {})).nodes.find((n) => n.id === "agent:chat")!.chats![0]!.window;
    await c.call("chat.agent", { mode: "manual", window });
    await expect(line).not.toContainText("Claude Code:");
    await c.call("chat.agent", { mode: "auto", window });
    await expect(line).toContainText("Claude Code: Auto");
  }
  await c.call("prefs.set", { prefs: { claudeCodeMode: "auto" } });
  await expect(line).not.toContainText("Claude Code:");
  if (shoot) await chat.screenshot({ path: join(SHOTS, "mode-in-model-panel.png") });
  await chat.locator(".chat-model").click();
  await expect(chat.getByRole("button", { name: "Design changes" })).toHaveText(/Design changes:/);
  if (shoot) await chat.screenshot({ path: join(SHOTS, "card.png") });

  // The session map: the chat agent's box says "Claude Code · auto · 1 waiting".
  if (addonsOn("session-map")) {
    const map = await c.call("session.map", {});
    expect(map.nodes.find((n) => n.id === "agent:chat")!.lines.join("\n")).toMatch(/Claude Code · auto · 1 waiting/);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const panel = page.getByLabel("Zhinü settings", { exact: true });
    await panel.getByRole("tab", { name: /^Session map/ }).click();
    const node = page.locator('.session-map [data-node="agent:chat"]');
    await expect(node).toContainText("1 waiting");
    await node.click();
    await expect(page.locator(".sm-detail").getByRole("button", { name: "1 waiting" })).toBeVisible();
    if (shoot) await page.locator(".session-map").screenshot({ path: join(SHOTS, "session-map.png") });
  }

  // Allow for this chat: answered, the stand-in hears allow; the same git subcommand doesn't ask again.
  await card.getByRole("button", { name: "Allow for this chat", exact: true }).click();
  await expect(card).toContainText("Allow for this chat (Ben)");
  await expect(chat.locator(".msg-ai").last()).toContainText("Permission: allow");
  await send(page, 'ask Bash {"command":"git status --short"}');
  await expect(chat.locator(".msg-ai", { hasText: "Permission: allow" })).toHaveCount(2, { timeout: 30_000 });
  await expect(chat.getByRole("group", { name: "Claude Code asks: Run git status --short" })).toHaveCount(0);

  // Always for this folder, on a file in scratch/: listed in Settings → Agents, and a later write there doesn't ask.
  await send(page, 'ask Write {"file_path":"scratch/notes/a.txt","content":"x"}');
  const write = chat.getByRole("group", { name: "Claude Code asks: Write scratch/notes/a.txt" });
  await write.getByRole("button", { name: "Always for this folder", exact: true }).click();
  await expect(write).toContainText("Always for this folder (Ben)");
  await send(page, 'ask Write {"file_path":"scratch/notes/b.txt","content":"y"}');
  await expect(chat.locator(".msg-ai", { hasText: "Permission: allow" })).toHaveCount(4, { timeout: 30_000 });
  await expect(chat.getByRole("group", { name: "Claude Code asks: Write scratch/notes/b.txt" })).toHaveCount(0);

  // Deny still works for something else.
  await send(page, 'ask Bash {"command":"rm -rf build"}');
  const rm = chat.getByRole("group", { name: "Claude Code asks: Run rm -rf build" });
  await rm.getByRole("button", { name: "Deny", exact: true }).click();
  await expect(chat.locator(".msg-ai").last()).toContainText("Permission: deny");

  // Settings → Agents: the two settings apart, auto by default, the always-folder listed and removable.
  const panel = page.getByLabel("Zhinü settings", { exact: true });
  if (!(await panel.isVisible())) await page.getByRole("button", { name: "Settings", exact: true }).click();
  await panel.getByRole("tab", { name: /^Agents$/ }).click();
  const design = panel.getByRole("combobox", { name: "Design changes" });
  await expect(design.locator("option")).toHaveText([/^Auto:/, /^Propose:/]);
  const cc = panel.getByRole("combobox", { name: "Claude Code mode for new chats" });
  await expect(cc).toHaveValue("auto");
  await expect(cc.locator("option")).toHaveText([/^Ask:/, /^Accept edits:/, /^Auto:/, /^Plan:/]);
  const always = panel.getByRole("list", { name: "Always allowed folders" });
  await expect(always).toContainText("Write");
  await expect(always).toContainText("scratch/notes/");
  if (shoot) await panel.screenshot({ path: join(SHOTS, "settings-agents.png") });
  await always.getByRole("button", { name: /^Remove Write/ }).click();
  await expect(panel.getByText("None yet.")).toBeVisible();
  expect(await c.call("agents.always", {})).toEqual([]);
});
