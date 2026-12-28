/**
 * Batch 47 item 7 in Niulang: a popped-out window says that the connection is gone and that Qixi is back; a setting that
 * couldn't be saved is said; a whiteboard note keeps its words when it is refused; and a command whose code doesn't load
 * says so in plain words, not the browser's; a walkthrough's words stay when they are refused. The line is the test's (../cut-line.ts).
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5795 npx playwright test -c niulang/playwright.config.ts --workers=1 b47-d-connection
 */
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { lineOf } from "../cut-line.ts";
import { showWorkspace } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const FULL = "The disk is full";
const ITEM = "ecc83-enclosure-bad";
const says = (page: Page) => page.getByTestId("connection-note");
async function open(page: Page) {
  await page.goto(`/?item=${ITEM}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
}
async function noBoards() {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    for (const w of (await c.call("kb.whiteboard.list", { item: ITEM })).whiteboards) await c.call("kb.whiteboard.remove", { id: w.id, item: ITEM });
  } finally {
    c.close();
  }
}
test.afterEach(noBoards);
test.use({ actionTimeout: 15_000 });

test("Niulang: a popped-out window says that the connection is gone, then that Qixi is back, and stays", async ({ page }) => {
  test.setTimeout(120_000);
  const line = await lineOf(page);
  await open(page);
  const popup = page.waitForEvent("popup");
  const view = page.locator(".dv-groupview", { has: page.getByTestId("viewer") });
  await view.hover();
  await view.getByRole("button", { name: "Pop out", exact: true }).click();
  const pop = await popup;
  await expect(pop.getByTestId("viewer").locator("canvas.viewer")).toHaveCount(1, { timeout: 15_000 });
  await line.cut();
  await expect(says(pop)).toContainText("Connection lost. Trying again…", { timeout: 5_000 });
  line.back();
  await expect(says(pop)).toContainText("Qixi is back", { timeout: 40_000 });
  await page.waitForTimeout(2_500);
  expect(pop.isClosed()).toBe(false);
});

test("Niulang: a setting that isn't saved is said; a command whose code doesn't load says so plainly", async ({ page }) => {
  const line = await lineOf(page);
  await page.route(/kb-niulang\/src\/tools\.ts/, (r) => r.abort());
  await open(page);
  line.refuse.set("prefs.set", FULL);
  // A setting of the person's, in the chat: how agents' changes are kept.
  const settings = page.getByLabel("Chat settings");
  await settings.locator("[aria-haspopup=menu]").first().click();
  await page.getByRole("menu").getByRole("menuitemradio", { checked: false }).first().click();
  await expect(page.getByTestId("not-saved")).toContainText("Not saved: how agents' changes are kept.", { timeout: 5_000 });
  await expect(page.getByTestId("not-saved")).toContainText(FULL);

  const message = page.getByRole("textbox", { name: "Message" });
  await message.fill("/items");
  await message.press("Enter");
  await expect(page.locator(".chat")).toContainText("reload the page", { timeout: 15_000 });
  await expect(page.locator(".chat")).not.toContainText("dynamically imported module");
});

test("Niulang: a whiteboard note keeps its words when it is refused, with why", async ({ page }) => {
  test.setTimeout(120_000);
  await noBoards();
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    await c.call("kb.whiteboard.put", { whiteboard: { id: "", name: "D board", strokes: [], shapes: [] }, item: ITEM });
  } finally {
    c.close();
  }
  const line = await lineOf(page);
  await open(page);
  const cell = (await showWorkspace(page)).locator('[role="none"]:has(> [role="treeitem"][aria-level="1"][aria-label^="ECC83 enclosure (bad)"])').first();
  await cell.getByRole("treeitem", { name: /^Whiteboard(,|$)/ }).click();
  const panel = page.locator(".nl-whiteboard"), note = panel.getByLabel("Sticky note");
  await expect(panel.locator("canvas.scratch-canvas")).toBeVisible({ timeout: 20_000 });
  await panel.locator(".scratch-area").dblclick({ position: { x: 120, y: 100 } });
  await note.fill("Too thin here");
  line.refuse.set("kb.whiteboard.put", FULL);
  await note.press("Control+Enter");
  await expect(panel.getByTestId("box-refused")).toContainText(FULL);
  await expect(note).toHaveValue("Too thin here");
  line.refuse.clear();
  await note.press("Control+Enter");
  await expect(note).toHaveCount(0);
});

test("Niulang: a walkthrough's words stay in their box when they are refused, with why", async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connectSession(RPC, ben, WebSocket as never, 30_000, { app: "niulang" });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = (m: string, p: unknown) => c.call(`niulang.${m}` as never, p as never) as Promise<any>;
  const asm = "b47-d-box", ids = [asm, "b47-d-disc"];
  try {
    const elements = [{ id: "o", type: "circle", center: [0, 0], radius: 5 }];
    await call("feature.add", { item: ids[1], itemTitle: "Disc", feature: { feature: "pad", title: "Disc", sketch: { title: "Disc", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements }, length: 3 } });
    await call("assembly.create", { id: asm, title: "D box", parts: [{ item: ids[1] }] });
    const line = await lineOf(page);
    await page.goto(`/?item=${asm}`);
    await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
    // An assembly of one part, no mates, opens with its features folded (one entry); the cell's card opens from their header.
    await page.getByRole("button", { name: "Show the features" }).click();
    await page.getByTestId("item-header").click();
    await expect(page.getByTestId("item-card")).toBeVisible();
    await page.getByTestId("walkthrough-link").getByRole("button", { name: "Open…" }).click();
    const form = page.getByTestId("walk-form");
    await form.getByRole("button", { name: "New", exact: true }).click();
    const words = form.getByLabel("What the step says"), title = form.getByLabel("Title of the step");
    await expect(words).toBeVisible();
    line.refuse.set("niulang.walkthrough.set", FULL);
    await words.fill("Put the disc down");
    await title.click(); // leaving the box saves it
    await expect(form.getByTestId("box-refused")).toContainText(FULL);
    // In and out of it again: still the person's words.
    await words.click();
    await title.click();
    await expect(words).toHaveValue("Put the disc down");
    await expect(words).toBeEditable(); // the second no is in: a box that waits takes no other try
    line.refuse.clear();
    await words.click();
    await title.click();
    await expect(form.getByTestId("box-refused")).toHaveCount(0);
    await expect(words).toHaveValue("Put the disc down");
    const kept = async () => JSON.stringify(await call("walkthrough.get", { item: asm }));
    await expect.poll(kept).toContain("Put the disc down");
  } finally {
    const rows = (await call("items.list", {})) as { id: string; dir: string }[], root = readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
    c.close();
    for (const r of rows) if (ids.includes(r.id)) rmSync(join(root, r.dir), { recursive: true, force: true });
  }
});
