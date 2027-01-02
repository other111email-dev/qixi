/**
 * Niulang's workbench on Zhinü's session (batch 9 items 6–9, Niulang D0018, D0019): the chat with a scripted
 * model (an OpenAI-compatible stand-in that answers by script: no real AI) asks "does the board fit, and what's
 * on the other side of P5?" and answers from two Niulang tool calls; `/fit` with no model; the bad enclosure's
 * 3d.jsonl and its STEP from the explorer; ink on the 3D view kept with its camera (turn, back, reload); a
 * whiteboard kept in the knowledge base. NIULANG_SHOTS=<dir> also writes screenshots for the batch report.
 */
import { createServer, type Server } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import { openFolders, showCellFiles } from "../cell-row.ts";
import { type Actor, connectSession } from "@zhinu/core";
import { openFilesWindow, showWorkspace } from "./workspace.ts";
import { HAS_ECC83_BOARD, NO_ECC83_BOARD } from "../standalone.ts";
import { ask } from "../ask.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const shots = process.env.NIULANG_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const loaded = async (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
const light = (page: Page) => page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));

/**
 * The model, by script: to a question about fit and P5 it calls niulang_fit and niulang_across at once, then
 * answers with the first line of each result. Anything else: "I only know about fit and P5."
 */
function scriptedModel(): Promise<{ url: string; server: Server; offered: string[] }> {
  const offered: string[] = [];
  const server = createServer((req, res) => {
    if (req.url?.endsWith("/models")) return void res.end(JSON.stringify({ data: [{ id: "scripted" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { messages } = JSON.parse(body) as { messages: { role: string; content: string | null }[] };
      offered.push(messages[0]!.content ?? ""); // the instructions name the tools it can load
      const last = messages.at(-1)!;
      const user = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
      const asm = "ecc83-in-bad-enclosure";
      let message: unknown;
      if (last.role === "user" && /fit/i.test(String(user)) && /P5/.test(String(user))) {
        // Only a small set comes with a request; the others are loaded by name (Q0091).
        message = { role: "assistant", content: null, tool_calls: [{ id: "call-load", type: "function", function: { name: "find_tools", arguments: '{"names":["niulang_fit","niulang_across"]}' } }] };
      } else if (last.role === "tool" && /^(Already l|L)oaded: /.test(String(last.content))) {
        message = {
          role: "assistant", content: null, tool_calls: [
            { id: "call-fit", type: "function", function: { name: "niulang_fit", arguments: JSON.stringify({ assembly: asm }) } },
            { id: "call-across", type: "function", function: { name: "niulang_across", arguments: JSON.stringify({ assembly: asm, subject: "P5" }) } },
          ],
        };
      } else if (last.role === "tool") {
        const results = messages.filter((m) => m.role === "tool").map((m) => String(m.content).split("\n")[0]!).filter((r) => !/^(Already l|L)oaded: /.test(r));
        message = { role: "assistant", content: `From the tools: ${results.join(" | ")}` };
      } else message = { role: "assistant", content: "I only know about fit and P5." };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message, finish_reason: "stop" }] }));
    });
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, server, offered })));
}

test("Niulang chat: /fit with no model, then a scripted model answers fit and P5 from Niulang's tools", async ({ page }) => {
  test.skip(!HAS_ECC83_BOARD, NO_ECC83_BOARD);
  await light(page);
  await page.goto("/?item=ecc83-in-bad-enclosure");
  await expect(page.locator(".conn-live")).toHaveAccessibleName("Ben, your account"); // who, from the computer's user (hello), no "You" field
  const chat = page.locator(".nl-chat");
  await expect(chat.locator(".chat-model")).toHaveText("Choose an AI"); // the model sits under the box (D0444)
  // The item is open before /fit (it asks "Which assembly?" with nothing open).
  await loaded(page);
  const box = page.getByRole("textbox", { name: "Message" });

  // No model: the commands are plain code (hard rule 1).
  await box.fill("/fit");
  await box.press("Enter");
  await expect(chat.locator(".msg-ai").last()).toContainText("does NOT fit: 2 failures");
  await expect(chat.locator(".msg-ai").last()).toContainText("P6 on Standoff 3 of ECC83 enclosure (bad): 0.60 mm off the standoff's axis");
  await box.fill("/across P5");
  await box.press("Enter");
  await expect(chat.locator(".msg-ai").last()).toContainText("P5 sits on Standoff 2 of ECC83 enclosure (bad) (0.05 mm off, tolerance 0.20 mm).");
  await box.fill("/fit ecc83-in-enclosure");
  await box.press("Enter");
  await expect(chat.locator(".msg-ai").last()).toContainText(": fits");
  await shot(page, "chat-commands-no-model-light");

  // A model (scripted), set up in Model settings.
  const model = await scriptedModel();
  try {
    await chat.locator(".chat-model").click();
    const form = page.getByRole("form", { name: "Model settings" });
    await form.getByPlaceholder("e.g. qwen3:8b").fill("scripted");
    await form.getByPlaceholder("http://localhost:11434/v1").fill(model.url);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(chat.locator(".chat-model")).toHaveText("scripted"); // the model sits under the box (D0444)
    await box.fill(ask("does the board fit, and what's on the other side of P5?"));
    await box.press("Enter");
    const answer = chat.locator(".msg-ai").last();
    await expect(answer).toContainText("From the tools:", { timeout: 30_000 });
    await expect(answer).toContainText("does NOT fit: 2 failures");
    await expect(answer).toContainText("P5 sits on Standoff 2 of ECC83 enclosure (bad)");
    // Both answers came from tool calls the session ran (shown as steps), and the agent was given Niulang's tools.
    await expect(chat.locator("details.tool")).toHaveCount(3); // loading them is a step too
    await expect(chat.locator("details.tool").first()).toContainText("✓");
    for (const t of ["niulang_fit", "niulang_across", "niulang_cells"]) expect(model.offered[0]).toContain(t);
    await shot(page, "chat-scripted-model-light");
  } finally {
    const c = await connectSession(RPC, ben, WebSocket as never);
    await c.call("chat.reset", {}).catch(() => undefined);
    // Leave no model behind (batch 41 fx1: a leftover model now shows at once, see ink-to-chat.spec.ts).
    await c.call("chat.configure", { config: { provider: "openai-compatible", model: "", baseUrl: "http://localhost:11434/v1" } }).catch(() => undefined);
    c.close();
    model.server.close();
  }
});

test("Niulang explorer: the bad enclosure's 3d.jsonl as Preview and as text, its STEP opens the item in 3D", async ({ page }) => {
  await light(page);
  await page.goto("/");
  await openFilesWindow(page); // not open at first (batch 25 L9)
  await page.getByRole("tab", { name: "Files" }).click(); // "Files", as in Zhinü (batch 10, Niulang D0020)
  await showCellFiles(page.locator(".nl-explorer"), "ecc83-enclosure-bad"); // a cell starts closed (Qixi Q0578)
  await openFolders(page.locator(".nl-explorer"), "views", "3d");
  await page.locator('.nl-explorer button[title="projects/ecc83-pp/ecc83-enclosure-bad.cell/views/3d/3d.jsonl"]').click();
  const file = page.locator('[data-testid="file"][data-path="projects/ecc83-pp/ecc83-enclosure-bad.cell/views/3d/3d.jsonl"]');
  await expect(file).toContainText("read-only");
  // A .jsonl opens as its readable Preview (batch 31 f9, Q0017); Source shows its lines (Niulang keeps the choice per tab).
  await expect(file.locator(".nl-md")).toBeVisible();
  await file.getByRole("button", { name: "Source", exact: true }).click();
  await expect(file.locator(".nl-pre")).toContainText('"Standoff 2"');
  await shot(page, "explorer-refs-json-light");
  await openFolders(page.locator(".nl-explorer"), "imported");
  await page.locator('.nl-explorer button[title="projects/ecc83-pp/ecc83-enclosure-bad.cell/views/3d/imported/base.step"]').click();
  await expect(page.getByTestId("cell-pill")).toContainText("ECC83 enclosure (bad)"); // the 3D window's cell pill (batch 26 d14)
  await loaded(page);
  // "Named by you" is in the 3D window's feature pane (batch 25 L9).
  await expect(page.getByTestId("named-by-you")).toContainText("Standoff 2");
  await expect(page).toHaveURL(/item=ecc83-enclosure-bad/);
});

test("Niulang ink on the 3D view: kept with its camera, lighter when it turns, Back to this view, no snap on release, still there after reload; ink to chat", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const viewInk = async () => (await c.call("kb.ink.list", {})).spaces.filter((s) => s.space.startsWith("view:ecc83-in-bad-enclosure@"));
  try {
    // No ink anywhere to start with, before the page loads it: "Show the chat" sends all of Ben's ink this browser
    // hasn't shown yet (a new browser has shown none), and earlier specs on this server leave some
    // (draw-model.spec.ts's on the ECC83 enclosure's lid).
    for (const s of (await c.call("kb.ink.list", {})).spaces) await c.call("kb.ink.remove", { space: s.space, ids: (await c.call("kb.ink.get", { space: s.space })).ink.map((i) => i.id) });
    await light(page);
    await page.goto("/?item=ecc83-in-bad-enclosure");
    await loaded(page);
    const canvas = page.getByTestId("viewer");
    const box = (await canvas.boundingBox())!;
    const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

    // Draw a ring round the middle of the view, flat: what this test is about is ink that stays with its camera.
    await page.getByRole("button", { name: "Draw", exact: true }).click();
    await page.keyboard.press("Shift+D");
    await page.mouse.move(mid.x + 40, mid.y);
    await page.mouse.down();
    for (let i = 1; i <= 24; i++) await page.mouse.move(mid.x + 40 * Math.cos((i / 24) * 2 * Math.PI), mid.y + 30 * Math.sin((i / 24) * 2 * Math.PI), { steps: 2 });
    await page.mouse.up();
    // Kept in the knowledge base, filed with the item and the camera.
    await expect.poll(async () => (await viewInk()).length, { timeout: 10_000 }).toBe(1);
    const [space] = await viewInk();
    const [mark] = (await c.call("kb.ink.get", { space: space!.space })).ink;
    expect(mark).toMatchObject({ by: "Ben", origin: "human", space: { type: "view", item: "ecc83-in-bad-enclosure" } });

    // Show the chat: a picture of the ink waits for the next message.
    await page.getByRole("button", { name: "Show the chat", exact: true }).click();
    await expect(page.locator(".chat-attach figure")).toHaveCount(1);
    await expect(page.locator(".chat-attach figcaption")).toContainText("3D view");
    await page.getByRole("button", { name: "Done" }).click();
    await shot(page, "view-ink-drawn-light");
    // Asked flat (Qixi Q0088; Draw is in 3D there since batch 50, ink3d.spec.ts): kept at its camera, read into nothing,
    // so a 2D ghost from other cameras, as before L4.
    expect((await c.call("kb.ink.get", { space: space!.space })).ink[0]!.world?.map((w) => w.kind)).toEqual(["flat"]);
    await expect(page.getByTestId("ink-read")).toHaveCount(0);

    // Niulang D0128 (D0085's trial reversed): turned away, the drawing is still there, lighter, with the bar back to
    // its view; letting go never moves the camera by itself.
    const camNow = () => page.evaluate(() => (window as unknown as { niulangTest: { camera(): { position: number[]; target: number[] } } }).niulangTest.camera());
    const drawn = (mark as unknown as { space: { camera: { position: number[]; target: number[] } } }).space.camera;
    const atDrawn = async () => {
      const c = await camNow();
      return c.position.every((x, i) => Math.abs(x - drawn.position[i]!) < 0.01) && c.target.every((x, i) => Math.abs(x - drawn.target[i]!) < 0.01);
    };
    const orbit = async (dx: number) => {
      await page.mouse.move(mid.x - 60, mid.y + 60);
      await page.mouse.down();
      await page.mouse.move(mid.x - 60 + dx, mid.y + 60, { steps: 8 });
      await page.mouse.up();
    };
    // Far (about 60°): the ghost is drawn, the bar offers the way back.
    await orbit(120);
    await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-count", "1");
    await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-alpha", "0.18");
    await expect(page.getByTestId("back-views")).toContainText("Older ink from another view");
    await shot(page, "view-ink-turned-light");
    // A small turn and let go: no ease back (the camera stays where it was let go).
    await page.getByTestId("back-view").click(); // the pill, named by direction since Niulang 0222
    await expect.poll(atDrawn, { timeout: 3000 }).toBe(true);
    await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-count", "0");
    await orbit(6);
    const settled = await camNow();
    await page.waitForTimeout(600);
    expect(await camNow()).toEqual(settled);
    expect(await atDrawn()).toBe(false);
    await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-count", "1");

    // Reload: still there (from the knowledge base), still a ghost from the turned camera; Back returns to it.
    await page.reload();
    await loaded(page);
    await orbit(120);
    await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-count", "1", { timeout: 10_000 });
    await page.getByTestId("back-view").click(); // the pill, named by direction since Niulang 0222
    await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-count", "0");
    await page.getByRole("combobox", { name: "Theme" }).selectOption("dark"); // the shell's theme picker, as in Zhinü (batch 10, D0234)
    await shot(page, "view-ink-back-dark");
  } finally {
    c.close();
  }
});

test("Niulang talk while drawing: releasing the talk key sends the words, the chip and the ink at once (Zhinü D0356)", async ({ page }) => {
  // No microphone or transcriber in the test: the dev hook holds and releases the talk key with scripted words,
  // through the same release path (hard rule 1: nothing here needs a model; the scripted one only shows the agent got it).
  const asked: string[] = [];
  const server = createServer((req, res) => {
    if (req.url?.endsWith("/models")) return void res.end(JSON.stringify({ data: [{ id: "scripted" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { messages } = JSON.parse(body) as { messages: { role: string; content: unknown }[] };
      asked.push(JSON.stringify([...messages].reverse().find((m) => m.role === "user")?.content ?? ""));
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Got the drawing: an arrow." }, finish_reason: "stop" }] }));
    });
  });
  const url = await new Promise<string>((ok) => server.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${(server.address() as { port: number }).port}/v1`)));
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    for (const s of (await c.call("kb.ink.list", {})).spaces) await c.call("kb.ink.remove", { space: s.space, ids: (await c.call("kb.ink.get", { space: s.space })).ink.map((i) => i.id) });
    await light(page);
    await page.goto("/?item=ecc83-in-bad-enclosure");
    await loaded(page);
    const chat = page.locator(".nl-chat");
    await chat.locator(".chat-model").click();
    const form = page.getByRole("form", { name: "Model settings" });
    await form.getByPlaceholder("e.g. qwen3:8b").fill("scripted");
    await form.getByPlaceholder("http://localhost:11434/v1").fill(url);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(chat.locator(".chat-model")).toHaveText("scripted"); // the model sits under the box (D0444)

    const box = (await page.getByTestId("viewer").boundingBox())!;
    const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.getByRole("button", { name: "Draw", exact: true }).click();
    // Hold the talk key, draw an arrow while saying "this way", let go.
    await page.waitForFunction(() => !!(window as unknown as { qixiTalkTest?: unknown }).qixiTalkTest);
    await page.evaluate(() => (window as unknown as { qixiTalkTest: { start(): Promise<void> } }).qixiTalkTest.start());
    const t0 = await page.evaluate(() => performance.now());
    await page.mouse.move(mid.x - 60, mid.y);
    await page.mouse.down();
    const tDown = await page.evaluate(() => performance.now());
    await page.mouse.move(mid.x + 60, mid.y, { steps: 10 });
    await page.mouse.move(mid.x + 45, mid.y - 12, { steps: 3 });
    await page.mouse.move(mid.x + 60, mid.y, { steps: 3 });
    await page.mouse.move(mid.x + 45, mid.y + 12, { steps: 3 });
    await page.mouse.up();
    const t1 = await page.evaluate(() => performance.now());
    await expect.poll(async () => (await c.call("kb.ink.list", {})).spaces.filter((s) => s.space.startsWith("view:ecc83-in-bad-enclosure@")).length, { timeout: 10_000 }).toBe(1);
    // Word times (s from the start): "this way" said while the arrow was drawn, from the press to the release (batch 41
    // r1: timed from the press, not as fractions of the whole gesture: once the view stopped re-rendering the page on
    // every pointer move, the drawing got quick enough that the press's own delay was more than 30 % of it).
    const d = (t1 - t0) / 1000, down = (tDown - t0) / 1000, half = (down + d) / 2;
    const words = [{ word: " hole", start: 0, end: 0.01 }, { word: " this", start: down, end: half }, { word: " way", start: half, end: d }, { word: " through", start: d + 1.5, end: d + 1.8 }];
    await page.evaluate((w) => (window as unknown as { qixiTalkTest: { release(t: string, w: unknown): Promise<void> } }).qixiTalkTest.release("hole this way through", w), words);

    // One message, no other click: the words with the chip by "this", and the picture of the ink.
    const mine = chat.locator(".msg-user").last();
    await expect(mine).toContainText("🎤 hole this ⟨");
    await expect(mine).toContainText("⟩ way through");
    // The ink, folded to one row (D0375): ▸ shows the picture and the words, never the raw strokes.
    await expect(mine.locator("details.chat-ink-fold summary")).toContainText("✎ Ink:");
    await expect(mine.locator("img")).toHaveCount(0);
    await mine.locator("details.chat-ink-fold summary").evaluate((el) => (el as HTMLElement).click()); // Draw is still on (its surface covers the chat)
    await expect(mine.locator("details.chat-ink-fold img")).toHaveCount(1);
    await expect(mine).not.toContainText("Raw strokes");
    await expect(chat.locator(".chat-attach figure")).toHaveCount(0); // nothing left waiting
    await expect(page.getByRole("button", { name: "Show the chat", exact: true })).toBeVisible(); // still there for ink drawn without talking
    // The agent got the words, the description and the raw strokes with their camera, and answered.
    await expect(chat.locator(".msg-ai").last()).toContainText("Got the drawing", { timeout: 30_000 });
    expect(asked.at(-1)).toContain("hole this");
    expect(asked.at(-1)).toContain("niulang_draw_read");
    expect(asked.at(-1)).toMatch(/camera.{0,8}position/);
    await shot(page, "talk-send-light");

    // Talking again with nothing new drawn: the words alone (the arrow went already).
    await page.evaluate(() => (window as unknown as { qixiTalkTest: { start(): Promise<void>; release(t: string): Promise<void> } }).qixiTalkTest.start().then(() => (window as unknown as { qixiTalkTest: { release(t: string): Promise<void> } }).qixiTalkTest.release("and deeper")));
    await expect(chat.locator(".msg-user .said-words").last()).toHaveText("@scripted 🎤 and deeper");
    await page.getByRole("button", { name: "Done" }).click();
  } finally {
    await c.call("chat.reset", {}).catch(() => undefined);
    c.close();
    server.close();
  }
});

// The "ECC83 enclosure" cell's row, not "ECC83 enclosure (bad)"'s (a prefix match took whichever came first in the
// tree; batch 41 fx1: the board went to the bad enclosure and kb.whiteboard.list of ecc83-enclosure stayed empty).
const ENCLOSURE_ROW = '[role="none"]:has(> [role="treeitem"][aria-level="1"]:is([aria-label="ECC83 enclosure"], [aria-label^="ECC83 enclosure,"]))';
// Batch 35 t8 (Qixi Q0031): a whiteboard is a view of the open cell, reached from its Workspace row (no tab at start).
test("Niulang whiteboard: a page of the cell's whiteboard view, made, named, there after reload", async ({ page }) => {
  await light(page);
  const item = "ecc83-enclosure";
  const c = await connectSession(RPC, ben, WebSocket as never);
  const before = new Set((await c.call("kb.whiteboard.list", { item })).whiteboards.map((w) => w.id));
  try {
    await page.goto(`/?item=${item}`);
    await expect(page.getByRole("tab", { name: /^Whiteboard/ })).toHaveCount(0);
    const tree = await showWorkspace(page);
    const cell = tree.locator(ENCLOSURE_ROW).first();
    const wbRow = cell.getByRole("treeitem", { name: /^Whiteboard(,|$)/ });
    if (await wbRow.count()) await wbRow.click();
    else {
      await cell.getByTestId("tree-link-add-view").click();
      await page.locator(".ctx-menu").getByRole("menuitem", { name: "Whiteboard" }).click();
    }
    const panel = page.locator(".nl-whiteboard");
    await panel.getByRole("button", { name: "＋ Whiteboard" }).first().click();
    const name = panel.getByLabel("Whiteboard name");
    await expect(name).toBeVisible();
    await name.fill("Lid ideas");
    await name.press("Enter");
    await expect(panel.getByRole("button", { name: "Lid ideas: rename" })).toBeVisible();
    await expect.poll(async () => (await c.call("kb.whiteboard.list", { item })).whiteboards.map((w) => w.name)).toContain("Lid ideas");
    expect((await c.call("kb.whiteboard.list", {})).whiteboards).toEqual([]);
    await page.reload();
    await (await showWorkspace(page)).locator(ENCLOSURE_ROW).first().getByRole("treeitem", { name: /^Whiteboard(,|$)/ }).click();
    // Its chip when another board is in front (exact: "Lid ideas: rename" is the board in front, a click would rename it).
    const chip = page.locator(".nl-whiteboard").getByRole("button", { name: "Lid ideas", exact: true });
    const front = page.locator(".nl-whiteboard").getByRole("button", { name: "Lid ideas: rename" });
    // Which board is in front can change while the list loads after the reload: retried until Lid ideas is.
    // fixWB: Lid ideas can come to the front on its own between finding its chip and clicking it; the chip and the
    // rename button are one button (one React key), so that click lands on the rename button and opens its name
    // input. Fast runs (KiCad hidden, no board to load) hit this every time: the input is closed again (Escape keeps
    // the name) and the chip is only clicked while Lid ideas isn't in front.
    const naming = page.locator(".nl-whiteboard").getByLabel("Whiteboard name");
    await expect(async () => {
      if (await naming.isVisible()) await naming.press("Escape", { timeout: 1_000 });
      if (!(await front.isVisible()) && (await chip.isVisible())) await chip.click({ timeout: 1_000 });
      await expect(front).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
    await shot(page, "whiteboard-light");
  } finally {
    for (const w of (await c.call("kb.whiteboard.list", { item })).whiteboards) if (!before.has(w.id)) await c.call("kb.whiteboard.remove", { id: w.id, item }).catch(() => undefined);
    c.close();
  }
});
