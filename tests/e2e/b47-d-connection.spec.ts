/**
 * Batch 47 item 7: when the connection goes and comes back, and when an answer is no.
 *  - a popped-out window says that the connection is gone and that Qixi is back, and stays open until the person reloads;
 *  - a window layout that couldn't be saved is said, until a save works;
 *  - what was typed stays in its box until the answer is in, and the box says why when it is refused: a sheet note, a
 *    sticky note and Draw's text on a whiteboard, Draw's text on the sheet, Talk, a chat message.
 * The line is the test's (cut-line.ts); no server is stopped.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5790 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test b47-d-connection.spec.ts --workers=1
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { lineOf } from "./cut-line.ts";
import { openWhiteboards } from "./open-window.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const FULL = "The disk is full";
const SHOTS = process.env["B47D_SHOTS"];

let c: SessionClient, cell = "", folder = "";
test.use({ actionTimeout: 15_000 });
test.beforeEach(async () => {
  c = await connectSession(RPC, ben, WebSocket as never, 20_000);
  cell = (await c.call("cell.create", { name: `b47 d ${Date.now().toString(36)}` })).designId;
  await c.call("cell.open", { id: cell });
  folder = (await c.call("knowledge.wiki", {})).dir;
});
test.afterEach(async () => {
  await c.call("files.delete", { paths: [folder.split("/").slice(0, 2).join("/")], root: "kb", why: "b47-d spec cleanup", confirm: true }).catch(() => undefined);
  c.close();
});

const project = async () => (await c.call("state.get", {}))!.project;
async function open(page: Page) {
  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(`.app[data-design="${cell}"]`)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
}
const says = (page: Page) => page.getByTestId("connection-note");
const refused = (page: Page) => page.getByTestId("box-refused");

test("a popped-out window says that the connection is gone, then that Qixi is back, and stays until Reload", async ({ page }) => {
  const line = await lineOf(page);
  await open(page);
  const popup = page.waitForEvent("popup");
  await page.locator(".dv-groupview", { has: page.locator("canvas.viewer") }).first().getByRole("button", { name: "Pop out", exact: true }).click();
  const pop = await popup;
  await expect(pop.locator("canvas.viewer")).toBeVisible({ timeout: 15_000 });
  await expect(says(pop)).toHaveCount(0);

  await line.cut();
  await expect(says(pop)).toContainText("Connection lost. Trying again…", { timeout: 5_000 });
  await expect(says(page)).toContainText("Connection lost. Trying again…");
  // Above the window's own content, which moves down for it.
  const note = (await says(pop).boundingBox())!;
  await expect.poll(async () => (await pop.locator(".dv-groupview").first().boundingBox())!.y).toBeGreaterThanOrEqual(note.y + note.height - 1);
  const size = await pop.evaluate(() => innerHeight), group = (await pop.locator(".dv-groupview").first().boundingBox())!;
  expect(group.y + group.height).toBeLessThanOrEqual(size + 1);
  if (SHOTS) await pop.screenshot({ path: `${SHOTS}/popout-lost.png` });

  line.back();
  await expect(says(pop)).toContainText("Qixi is back", { timeout: 40_000 });
  await page.waitForTimeout(2_500); // it doesn't go by itself a little later either
  expect(pop.isClosed()).toBe(false);
  if (SHOTS) await pop.screenshot({ path: `${SHOTS}/popout-back.png` });
  await says(pop).getByRole("button", { name: "Reload" }).click();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await expect(says(page)).toHaveCount(0);
});

test("a window layout that isn't saved is said, with why, until a save works", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("zhinu.e2e.dockMemory", "on"));
  const line = await lineOf(page);
  await open(page);
  await page.waitForTimeout(1_500); // the layout as it opened is saved
  line.refuse.set("prefs.set", FULL);
  const chat = page.locator("header.bar").getByRole("button", { name: "Chat", exact: true });
  await chat.click();
  await expect(page.getByTestId("not-saved")).toContainText("Not saved: the window layout.", { timeout: 5_000 });
  await expect(page.getByTestId("not-saved")).toContainText(FULL);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/layout-not-saved.png` });
  line.refuse.clear();
  await chat.click();
  await expect(page.getByTestId("not-saved")).toHaveCount(0, { timeout: 5_000 });
  // The connection's own line under the bar moves the windows a little: not a layout the person made.
  await line.cut();
  await expect(says(page)).toContainText("Connection lost");
  await page.waitForTimeout(1_500);
  await expect(page.getByTestId("not-saved")).toHaveCount(0);
});

test("a sheet note, Draw's text and a whiteboard's notes stay in their boxes until the answer is in, with why when refused", async ({ page }) => {
  test.setTimeout(120_000);
  const at = { x: 98, y: 85 };
  await c.call("dispatch", { commands: { type: "note.add", args: { text: "A note to change", place: { page: (await project()).rootFile, at, style: { size: 2.54 } } } } as never });
  const line = await lineOf(page);
  await open(page);
  const canvas = page.locator("canvas.viewer").first();

  // The sheet note.
  const note = page.getByLabel("Edit sheet note");
  await expect(async () => {
    const box = (await canvas.boundingBox())!, v = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
    await page.mouse.dblclick(box.x + (at.x + 3) * v.scale + v.ox, box.y + (at.y - 0.8) * v.scale + v.oy);
    await expect(note).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  line.refuse.set("dispatch", FULL);
  await note.fill("Better words");
  await page.keyboard.press("Enter");
  await expect(refused(page)).toContainText(FULL);
  await expect(note).toHaveValue("Better words");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/note-refused.png` });
  line.refuse.clear();
  await note.press("Enter");
  await expect(note).toHaveCount(0);

  // Draw's text on the sheet.
  await page.locator("header.bar").getByRole("button", { name: "Draw", exact: true }).click();
  await page.getByRole("toolbar", { name: "Ink" }).getByRole("button", { name: "Text", exact: true }).click();
  const box = (await canvas.boundingBox())!;
  line.refuse.set("dispatch", FULL);
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.3);
  const words = page.getByLabel("Text to write");
  await words.fill("12 V here");
  await words.press("Enter");
  await expect(refused(page)).toContainText(FULL);
  await expect(words).toHaveValue("12 V here");
  line.refuse.clear();
  await words.press("Enter");
  await expect(words).toHaveCount(0);
  const drawn = async () => Object.values((await project()).overlays).flatMap((o) => o.ink?.strokes.map((s) => s.text) ?? []);
  await expect.poll(drawn).toEqual(["12 V here"]);
  await page.keyboard.press("Escape"); // leaves Draw, whose surface lies over the bar
  await expect(page.locator('.uink[data-drawing="on"]')).toHaveCount(0);

  // A sticky note on a whiteboard: slow, then refused, then kept.
  await openWhiteboards(page);
  const panel = page.locator(".whiteboard-panel"), area = panel.locator(".scratch-area");
  // Room for two notes, as in whiteboard.spec.ts: tiled under the schematic, the area can be under 300 px high.
  await page.locator(".dv-groupview", { has: panel }).getByRole("button", { name: "Maximise" }).click({ timeout: 5_000 }).catch(() => undefined);
  await page.waitForTimeout(300);
  /** Right-click at fractions of the area, always inside it. */
  const rightClick = async (fx: number, fy: number) => {
    const r = (await area.boundingBox())!;
    await area.click({ button: "right", position: { x: r.width * fx, y: r.height * fy } });
  };
  await rightClick(0.1, 0.15);
  await page.getByRole("menuitem", { name: "Text note" }).click();
  const sticky = page.getByLabel("Sticky note");
  await sticky.fill("Ask about the fuse");
  line.hold("dispatch");
  await sticky.press("Control+Enter");
  await page.waitForTimeout(500);
  await expect(sticky).toHaveValue("Ask about the fuse");
  line.release("dispatch");
  await expect(sticky).toHaveCount(0);
  await rightClick(0.6, 0.6); // clear of the first note
  await page.getByRole("menuitem", { name: "Text note" }).click();
  await sticky.fill("And the relay");
  line.refuse.set("dispatch", FULL);
  await sticky.press("Control+Enter");
  await expect(refused(page)).toContainText(FULL);
  await expect(sticky).toHaveValue("And the relay");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/sticky-refused.png` });
  line.refuse.clear();
  await sticky.press("Control+Enter");
  await expect(sticky).toHaveCount(0);
  const stickies = async () => Object.values((await project()).sketches ?? {}).flatMap((s) => s.shapes.flatMap((x) => (x.kind === "sticky" ? [x.text] : [])));
  await expect.poll(stickies).toEqual(["Ask about the fuse", "And the relay"]);
});

test("Talk and the chat keep what was typed when it is refused, and when the connection is gone", async ({ page }) => {
  const line = await lineOf(page);
  await open(page);
  // The chat: nothing of it was sent, so it is still the person's to send, once.
  const message = page.locator(".chat-input textarea");
  line.refuse.set("chat.note", FULL); // no AI is set up here: what is written is a note
  await message.fill("What limits the current here?");
  await message.press("Enter");
  await expect(page.locator(".chat")).toContainText(FULL);
  await expect(message).toHaveValue("What limits the current here?");
  await expect(page.locator(".msg-user")).toHaveCount(0);

  await page.locator('[data-files-tab="workspace"]').click();
  await page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: /Knowledge/ }).first().click();
  const wiki = page.locator(".wiki");
  await wiki.getByRole("tab", { name: "Talk" }).click();
  const topic = wiki.getByLabel("New topic");
  line.refuse.set("knowledge.talk", FULL);
  await topic.fill("Is 10k right here?");
  await wiki.getByRole("button", { name: "Post" }).click();
  await expect(wiki.getByTestId("box-refused")).toContainText(FULL);
  await expect(topic).toHaveValue("Is 10k right here?");
  line.refuse.clear();
  await wiki.getByRole("button", { name: "Post" }).click();
  await expect(topic).toHaveValue("");
  await expect(wiki.locator(".wiki-post")).toContainText("Is 10k right here?");
  const reply = wiki.getByLabel("Reply");
  await reply.fill("Yes, for now");
  await line.cut();
  await wiki.getByRole("button", { name: "Reply", exact: true }).click();
  await expect(wiki.getByTestId("box-refused")).toContainText("no connection");
  await expect(reply).toHaveValue("Yes, for now");
  await message.press("Enter");
  await expect(page.locator(".chat")).toContainText("Not kept");
  await expect(message).toHaveValue("What limits the current here?");
});

test("two sheet notes: one that was refused stays when another is opened, and neither closes the other", async ({ page }) => {
  const rows = [{ text: "First note", at: { x: 60, y: 60 } }, { text: "Second note", at: { x: 60, y: 110 } }];
  const file = (await project()).rootFile;
  for (const n of rows) await c.call("dispatch", { commands: { type: "note.add", args: { text: n.text, place: { page: file, at: n.at, style: { size: 2.54 } } } } as never });
  const line = await lineOf(page);
  await open(page);
  const canvas = page.locator("canvas.viewer").first(), box = page.getByLabel("Edit sheet note");
  const edit = async (at: { x: number; y: number }, count: number) => expect(async () => {
    const b = (await canvas.boundingBox())!, v = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
    await page.mouse.dblclick(b.x + (at.x + 3) * v.scale + v.ox, b.y + (at.y - 0.8) * v.scale + v.oy);
    await expect(box).toHaveCount(count, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await edit(rows[0]!.at, 1);
  line.refuse.set("dispatch", FULL);
  await box.fill("First, better");
  await box.press("Enter");
  await expect(refused(page)).toContainText(FULL);
  await edit(rows[1]!.at, 2);
  await expect(box.first()).toHaveValue("First, better");
  // Back to the first: the second, left as it was, closes. The first one's yes comes while the second is typed in again.
  const first = page.locator(`[data-note-edit="${await box.first().getAttribute("data-note-edit")}"]`);
  line.refuse.clear();
  line.hold("dispatch");
  await first.press("Enter");
  await expect(first).not.toBeEditable();
  await expect(box).toHaveCount(1);
  await edit(rows[1]!.at, 2);
  await page.locator(`[data-note-edit]:not([data-note-edit="${await first.getAttribute("data-note-edit")}"])`).fill("Second, half typed");
  line.release("dispatch");
  await expect(box).toHaveCount(1);
  await expect(box).toHaveValue("Second, half typed");
  await box.press("Escape");
  await expect(box).toHaveCount(0);

  // A box that waits is not in the way: its note can be dragged from under it.
  await edit(rows[0]!.at, 1);
  await box.fill("First, slow");
  line.hold("dispatch");
  await box.press("Enter");
  await expect(box).not.toBeEditable();
  const r = (await box.boundingBox())!;
  await page.mouse.move(r.x + 15, r.y + r.height / 2);
  await page.mouse.down();
  await page.mouse.move(r.x + 60, r.y + r.height / 2 + 40, { steps: 4 });
  await expect(page.getByRole("status", { name: "Moving sheet note" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  line.release("dispatch");
  await expect(box).toHaveCount(0);
});

test("Draw's text that was refused opens again only in the cell it is for", async ({ page }) => {
  const before = (await c.call("prefs.get", {})).workspace?.cells ?? [], name = `b47 d other ${Date.now().toString(36)}`;
  const other = (await c.call("cell.create", { name })).designId;
  await c.call("prefs.set", { prefs: { workspace: { cells: [cell, other] } } });
  let otherDir = "";
  try {
    await c.call("cell.open", { id: other });
    otherDir = (await c.call("knowledge.wiki", {})).dir;
    await c.call("cell.open", { id: cell });
    const line = await lineOf(page);
    await open(page);
    const draw = page.locator("header.bar").getByRole("button", { name: "Draw", exact: true }), on = page.locator('.uink[data-drawing="on"]');
    const words = page.getByLabel("Text to write"), box = (await page.locator("canvas.viewer").first().boundingBox())!;
    const go = async (id: string, label: string) => {
      await page.locator('[data-files-tab="workspace"]').click();
      await page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: new RegExp(`^${label}(,|$)`) }).first().click();
      await expect(page.locator(`.app[data-design="${id}"]`)).toBeVisible({ timeout: 30_000 });
    };
    await draw.click();
    await page.getByRole("toolbar", { name: "Ink" }).getByRole("button", { name: "Text", exact: true }).click();
    line.refuse.set("dispatch", FULL);
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.3);
    await words.fill("Only here");
    await words.press("Enter");
    await expect(refused(page)).toContainText(FULL);
    // Out of the box, then out of Draw: the words wait.
    await words.evaluate((e) => (e as HTMLElement).blur());
    await expect(refused(page)).toContainText(FULL);
    await page.keyboard.press("Escape");
    await expect(on).toHaveCount(0);
    line.refuse.clear();
    await go(other, name);
    await draw.click();
    await expect(on).not.toHaveCount(0);
    await expect(words).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(on).toHaveCount(0);
    const first = (await c.call("cells.list", {})).find((d) => d.id === cell)!.label;
    await go(cell, first);
    await draw.click();
    await expect(words).toHaveValue("Only here");
  } finally {
    await c.call("prefs.set", { prefs: { workspace: { cells: before } } }).catch(() => undefined);
    if (otherDir) await c.call("files.delete", { paths: [otherDir.split("/").slice(0, 2).join("/")], root: "kb", why: "b47-d spec cleanup", confirm: true }).catch(() => undefined);
  }
});

test("a whiteboard note moved, then deleted, while its new words are refused: it stays where it is, and isn't made again", async ({ page }) => {
  const sketch = (await c.call("dispatch", { commands: { type: "sketch.create", args: { name: "Ideas" } } as never })).created[0]!;
  const note = { id: "b47d-note", kind: "sticky", at: { x: 20, y: 20 }, text: "Fuse", w: 40, h: 30, color: "yellow", strokes: [], source: "typed" };
  await c.call("dispatch", { commands: { type: "sketch.shapes.put", args: { sketch, shapes: [note] } } as never });
  const shapes = async () => Object.values((await project()).sketches ?? {}).flatMap((k) => k.shapes.flatMap((x) => (x.kind === "sticky" ? [{ text: x.text, x: x.at.x }] : [])));
  const line = await lineOf(page);
  await open(page);
  await openWhiteboards(page);
  const panel = page.locator(".whiteboard-panel"), box = page.getByLabel("Sticky note");
  await page.locator(".dv-groupview", { has: panel }).getByRole("button", { name: "Maximise" }).click({ timeout: 5_000 }).catch(() => undefined);
  await page.waitForTimeout(300);
  /** The view starts at (-10, -10) mm, 4 px/mm: inside the note whose left edge is at `x` mm. */
  const change = async (x: number, text: string) => {
    await panel.locator(".scratch-area").dblclick({ position: { x: (x + 10) * 4 + 20, y: 140 } });
    line.refuse.set("dispatch", FULL);
    await box.fill(text);
    await box.press("Control+Enter");
    await expect(refused(page)).toContainText(FULL);
  };
  await change(20, "Fuse 2 A");
  await c.call("dispatch", { commands: { type: "sketch.shapes.move", args: { sketch, ids: [note.id], dx: 10, dy: 0 } } as never });
  await page.waitForTimeout(500); // the page has heard of it
  line.refuse.clear();
  await box.press("Control+Enter");
  await expect(box).toHaveCount(0);
  await expect.poll(shapes).toEqual([{ text: "Fuse 2 A", x: 30 }]);

  await change(30, "Fuse 3 A");
  await c.call("dispatch", { commands: { type: "sketch.shapes.remove", args: { sketch, ids: [note.id] } } as never });
  await page.waitForTimeout(500);
  line.refuse.clear();
  await box.press("Control+Enter");
  await expect(refused(page)).toContainText("deleted meanwhile");
  await expect(box).toHaveValue("Fuse 3 A");
  expect(await shapes()).toEqual([]);
});
