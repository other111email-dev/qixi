/**
 * Batch 17 item 12 (Zhinü D0375, Niulang D0129): a message carries only the ink drawn in the open item since the
 * last message, the newest stroke for sure, folded to one row in the chat; and item 13 (Niulang D0128) is in
 * workbench.spec.ts. Ben, 2026-11-28: "noticed in chat a lot of things got pasted, including whiteboard stuff i
 * wasn't meaning to show chat".
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5326 npx playwright test -c niulang/playwright.config.ts ink-to-chat --workers=1
 */
import { createServer } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { showWorkspace } from "./workspace.ts";
import { ask } from "../ask.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const loaded = async (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

test("a message from item B carries only B's line, drawn just before Send, folded; item A's and the whiteboard's ink stay out", async ({ page }) => {
  // A scripted model (hard rule 1: nothing here needs a real one): records what each message carried.
  const asked: string[] = [];
  const server = createServer((req, res) => {
    if (req.url?.endsWith("/models")) return void res.end(JSON.stringify({ data: [{ id: "scripted" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { messages } = JSON.parse(body) as { messages: { role: string; content: unknown }[] };
      asked.push(JSON.stringify([...messages].reverse().find((m) => m.role === "user")?.content ?? ""));
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Seen." }, finish_reason: "stop" }] }));
    });
  });
  const url = await new Promise<string>((ok) => server.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${(server.address() as { port: number }).port}/v1`)));
  const c = await connectSession(RPC, ben, WebSocket as never);
  const boardsBefore = new Set((await c.call("kb.whiteboard.list", { item: "ecc83-enclosure-bad" })).whiteboards.map((w) => w.id));
  page.on("pageerror", (e) => console.log(`[page error] ${e.message}`));
  try {
    for (const s of (await c.call("kb.ink.list", {})).spaces) await c.call("kb.ink.remove", { space: s.space, ids: (await c.call("kb.ink.get", { space: s.space })).ink.map((i) => i.id) });
    await page.goto("/?item=ecc83-enclosure-bad");
    await loaded(page);
    const chat = page.locator(".nl-chat");
    await chat.locator(".chat-model").click();
    const form = page.getByRole("form", { name: "Model settings" });
    await form.getByPlaceholder("e.g. qwen3:8b").fill("scripted");
    await form.getByPlaceholder("http://localhost:11434/v1").fill(url);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(chat.locator(".chat-model")).toHaveText("scripted"); // the model sits under the box (D0444)

    const draw = page.getByRole("button", { name: "Draw", exact: true });
    const stroke = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 10 });
      await page.mouse.up();
    };
    const middle = async (sel: string) => {
      const b = (await page.locator(sel).first().boundingBox())!;
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const kept = async (prefix: string) => (await c.call("kb.ink.list", {})).spaces.filter((s) => s.space.startsWith(prefix)).reduce((n, s) => n + s.count, 0);

    // Item A: a scribble on its 3D view.
    let mid = await middle("[data-testid=viewer]");
    await draw.click();
    await stroke({ x: mid.x - 80, y: mid.y }, { x: mid.x - 20, y: mid.y + 40 });
    await page.getByRole("button", { name: "Done" }).click();
    await expect.poll(() => kept("view:ecc83-enclosure-bad@"), { timeout: 10_000 }).toBe(1);
    // …and on its whiteboard. Whiteboards are a view of the cell, made only on purpose, with no tab at start (batch 35
    // t8, Qixi Q0031): Add a view… › Whiteboard on its Workspace row makes and opens it (taken out again at the end).
    const tree = await showWorkspace(page);
    const cellRow = tree.locator('[role="none"]:has(> [role="treeitem"][aria-level="1"][aria-label^="ECC83 enclosure (bad)"])').first();
    const wbRow = cellRow.getByRole("treeitem", { name: /^Whiteboard(,|$)/ });
    if (await wbRow.count()) await wbRow.click();
    else {
      await cellRow.getByTestId("tree-link-add-view").click();
      await page.locator(".ctx-menu").getByRole("menuitem", { name: "Whiteboard" }).click();
    }
    await expect(page.locator(".nl-whiteboard canvas.scratch-canvas")).toBeVisible({ timeout: 10_000 });
    const wb = await middle(".nl-whiteboard");
    await draw.click();
    await stroke({ x: wb.x - 40, y: wb.y }, { x: wb.x + 40, y: wb.y + 30 });
    await page.getByRole("button", { name: "Done" }).click();
    await expect.poll(async () => (await c.call("kb.ink.list", {})).spaces.filter((s) => !s.space.startsWith("view:")).length, { timeout: 10_000 }).toBe(1);
    await page.getByRole("tab", { name: "3D", exact: true }).click();

    // Item B in the same page (as the Item dropdown does): a straight line, then Send straight away, typed.
    await page.evaluate(() => {
      history.pushState(null, "", "/?item=ecc83-in-bad-enclosure");
      dispatchEvent(new PopStateEvent("popstate"));
    });
    await loaded(page);
    await expect.poll(() => page.evaluate(() => location.search)).toContain("ecc83-in-bad-enclosure");
    await page.waitForTimeout(1500);
    mid = await middle("[data-testid=viewer]");
    await draw.click();
    await stroke({ x: mid.x - 60, y: mid.y - 40 }, { x: mid.x + 60, y: mid.y + 40 });
    // No wait for the store: the stroke is still on its way (the 18:39 case).
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill(ask("show me this measurement from vertex to vertex"));
    await box.press("Enter");

    const mine = chat.locator(".msg-user").last();
    await expect(mine).toContainText("show me this measurement");
    // One ink row, folded, B's 3D view; nothing from A or the whiteboard.
    const rows = mine.locator("details.chat-ink-fold");
    await expect(rows).toHaveCount(1);
    await expect(rows.first().locator("summary")).toContainText("✎ Ink:");
    await expect(rows.first().locator("summary")).toContainText("ECC83 board in the bad enclosure");
    await expect(rows.first()).not.toHaveAttribute("open", "");
    await expect(mine.locator("img")).toHaveCount(0);
    // ▸ unfolds the picture and the words; the raw strokes never show.
    await rows.first().locator("summary").evaluate((el) => (el as HTMLElement).click()); // Draw is still on (its surface covers the chat)
    await expect(rows.first().locator("img")).toHaveCount(1);
    await expect(rows.first()).not.toContainText("Raw strokes");
    await expect(chat.locator(".msg-ai").last()).toContainText("Seen.", { timeout: 30_000 });
    // The person's own part, after Qixi's note (Q0091): the note says what B is made of, and A is a part of it.
    const [note, sent, ...more] = asked.at(-1)!.split("[End of Qixi's note]") as [string, string, ...string[]];
    expect(more).toEqual([]);
    expect(note).not.toContain("Shown to you with this message");
    expect(note).not.toContain("Raw strokes");
    expect(sent).toContain("ECC83 board in the bad enclosure");
    expect(sent).not.toContain("ECC83 enclosure (bad)");
    expect(sent).not.toContain("whiteboard");
    expect(sent).toContain("niulang_draw_read"); // the raw strokes went to the agent
    expect(sent).not.toContain("Part of one drawing");

    // The next message carries nothing (that line went already).
    await box.fill(ask("and the other side?"));
    await box.press("Enter");
    await expect(chat.locator(".msg-user").last()).toContainText("and the other side?");
    await expect(chat.locator(".msg-user").last().locator("details.chat-ink-fold")).toHaveCount(0);

    // Show the chat clicked right after a stroke: that stroke is in (it waits for the store).
    await stroke({ x: mid.x + 20, y: mid.y - 60 }, { x: mid.x + 90, y: mid.y - 10 });
    await page.getByRole("button", { name: "Show the chat", exact: true }).click();
    await expect(chat.locator(".chat-attach figure")).toHaveCount(1);
    await expect(chat.locator(".chat-attach figcaption")).toContainText("ECC83 board in the bad enclosure");
    await expect(chat.locator(".chat-attach figure").first()).not.toHaveAttribute("title", /Raw strokes/);
    await page.getByRole("button", { name: "Done" }).click();
  } finally {
    await c.call("chat.reset", {}).catch(() => undefined);
    // Leave no model for the other specs (workbench.spec.ts wants "no model chosen"). Until batch 41 the leftover
    // "scripted" went unseen: chat.status took seconds (Claude Code's check), so the next page showed "no model chosen"
    // until it answered; s2 made it answer at once (batch 41 fx1).
    await c.call("chat.configure", { config: { provider: "openai-compatible", model: "", baseUrl: "http://localhost:11434/v1" } }).catch(() => undefined);
    // What this spec made: the whiteboard (batch 35: a cell view now, Q0031) and the ink it drew.
    for (const w of (await c.call("kb.whiteboard.list", { item: "ecc83-enclosure-bad" }).catch(() => ({ whiteboards: [] as { id: string }[] }))).whiteboards) {
      if (!boardsBefore.has(w.id)) await c.call("kb.whiteboard.remove", { id: w.id, item: "ecc83-enclosure-bad" }).catch(() => undefined);
    }
    for (const sp of (await c.call("kb.ink.list", {}).catch(() => ({ spaces: [] as { space: string }[] }))).spaces) {
      await c.call("kb.ink.remove", { space: sp.space, ids: (await c.call("kb.ink.get", { space: sp.space })).ink.map((i) => i.id) }).catch(() => undefined);
    }
    c.close();
    server.close();
  }
});
