/**
 * Draw text can be edited again, like a sticky (D0175): with Draw's Text tool a click on text already
 * there opens it in place (with Select, a double-click), in its own colour and size; Enter saves as one
 * undoable edit by the person, Esc cancels, empty deletes it. On a sheet, on the board and on a whiteboard
 * (there with Draw off too); an agent's text too (it becomes the person's); overlapping texts are moved
 * apart with Select.
 */
import { byCell } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, agentStrokes, connectSession, inkAnchor, type InkSpace, type Project, type SessionClient } from "@zhinu/core";
import { openBoardViewer, openWhiteboards } from "./open-window.ts";

const PORT = Number(process.env["ZHINU_E2E_PORT"] ?? 5190);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-agent", model: "e2e-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const state = async (c: SessionClient): Promise<Project> => (await c.call("state.get", {}))!.project;
/** Every Draw text in a kind of place, as words. */
const texts = async (c: SessionClient, place: string) =>
  Object.values((await state(c)).overlays).flatMap((o) => (o.ink?.space.type === place ? o.ink.strokes.filter((s) => s.shape === "text").map((s) => s.text) : [])).sort();

async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", design)}`)).toBeVisible({ timeout: 15_000 });
}
const ink = (page: Page) => page.getByRole("toolbar", { name: "Ink" });

/** Write words with the Text tool at a screen point. */
async function write(page: Page, x: number, y: number, words: string) {
  await ink(page).getByRole("button", { name: "Text", exact: true }).click();
  await page.mouse.click(x, y);
  await page.getByLabel("Text to write").fill(words);
  await page.keyboard.press("Enter");
}

test("on a sheet and on the board: click Draw text with the Text tool (or double-click with Select), change it, Enter; undo; empty deletes", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const { designId } = await c.call("cell.create", { name: `draw text ${Date.now().toString(36)}` });
  await open(page, designId);
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  const sheet = (await page.locator("canvas.viewer").first().boundingBox())!;
  const x = sheet.x + sheet.width * 0.4, y = sheet.y + sheet.height * 0.4;
  await page.locator("header.bar").getByRole("button", { name: "Draw", exact: true }).click();
  await write(page, x, y, "fdsafdsaf");
  await expect.poll(() => texts(c, "sheet")).toEqual(["fdsafdsaf"]);

  // The Text tool on the text: it opens with its words, in its colour and size.
  await page.mouse.click(x + 10, y + 6);
  const edit = page.getByLabel("Edit text");
  await expect(edit).toHaveValue("fdsafdsaf");
  await expect(edit).toHaveCSS("font-size", "16px");
  await edit.fill("buck 12 V");
  await page.keyboard.press("Enter");
  await expect.poll(() => texts(c, "sheet")).toEqual(["buck 12 V"]);
  const by = Object.values((await state(c)).overlays).find((o) => o.ink?.space.type === "sheet")!.ink!.strokes[0]!.by;
  expect(by).toMatchObject({ kind: "human", id: "Ben" });
  // One undoable edit.
  await page.keyboard.press("Control+Z");
  await expect.poll(() => texts(c, "sheet")).toEqual(["fdsafdsaf"]);
  await page.keyboard.press("Control+Shift+Z");
  await expect.poll(() => texts(c, "sheet")).toEqual(["buck 12 V"]);

  // Esc cancels.
  await page.mouse.click(x + 10, y + 6);
  await page.getByLabel("Edit text").fill("never kept");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  expect(await texts(c, "sheet")).toEqual(["buck 12 V"]);

  // With Select: a double-click opens it; emptied, it's deleted.
  await ink(page).getByRole("button", { name: "Select", exact: true }).click();
  await page.mouse.dblclick(x + 10, y + 6);
  await page.getByLabel("Edit text").fill("");
  await page.keyboard.press("Enter");
  await expect.poll(() => texts(c, "sheet")).toEqual([]);
  await ink(page).getByRole("button", { name: "Done" }).click();

  // On the board (no board yet: the blank grid, Board shapes off so it's ink).
  await openBoardViewer(page);
  const panel = page.locator(".board-panel");
  await expect(panel.locator("canvas.board-2d")).toHaveAttribute("data-view", /scale/);
  const b = (await panel.locator("canvas.board-2d").boundingBox())!;
  await page.locator("header.bar").getByRole("button", { name: "Draw", exact: true }).click();
  const shapes = page.getByRole("button", { name: "Board shapes", exact: true });
  if ((await shapes.count()) && (await shapes.getAttribute("aria-pressed")) === "true") await shapes.click();
  const bx = b.x + b.width * 0.4, byy = b.y + b.height * 0.4;
  await write(page, bx, byy, "J1 here");
  await expect.poll(() => texts(c, "board")).toEqual(["J1 here"]);
  await page.mouse.click(bx + 8, byy + 6);
  await page.getByLabel("Edit text").fill("J1 on this edge");
  await page.keyboard.press("Enter");
  await expect.poll(() => texts(c, "board")).toEqual(["J1 on this edge"]);
  c.close();
});

test("text edited right after writing, before it's back from a slow server, replaces it there too", async ({ page }) => {
  // Everything the server sends this page arrives 1.5 s late, as on a busy machine (the second full run: the board's
  // "J1 here" stayed beside its edit): the edit comes before the written text is back in the page.
  await page.routeWebSocket(/\/rpc$/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((m) => void setTimeout(() => ws.send(m), 1500));
    ws.onMessage((m) => server.send(m));
  });
  const c = await connectSession(RPC, ben, WebSocket as never);
  const { designId } = await c.call("cell.create", { name: `draw text slow ${Date.now().toString(36)}` });
  await open(page, designId);
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  const sheet = (await page.locator("canvas.viewer").first().boundingBox())!;
  const x = sheet.x + sheet.width * 0.4, y = sheet.y + sheet.height * 0.4;
  await page.locator("header.bar").getByRole("button", { name: "Draw", exact: true }).click();
  await write(page, x, y, "J1 here");
  await expect.poll(() => texts(c, "sheet")).toEqual(["J1 here"]); // on the server; the page doesn't know yet
  await page.mouse.click(x + 8, y + 6);
  await page.getByLabel("Edit text").fill("J1 on this edge");
  await page.keyboard.press("Enter");
  await expect.poll(() => texts(c, "sheet")).toEqual(["J1 on this edge"]);
  // Undo and redo, each before the page has heard of the one before (batch 46 item 1: the redo named a mark that was
  // gone, "No overlay …", and did nothing). The text can be clicked all along: it opens, not an empty box beside it.
  await page.keyboard.press("Control+Z");
  await expect.poll(() => texts(c, "sheet")).toEqual(["J1 here"]);
  await page.mouse.click(x + 8, y + 6);
  await expect(page.getByLabel("Edit text")).toHaveValue("J1 here");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Shift+Z");
  await expect.poll(() => texts(c, "sheet")).toEqual(["J1 on this edge"]);
  await page.mouse.click(x + 8, y + 6);
  await expect(page.getByLabel("Edit text")).toHaveValue("J1 on this edge");
  await page.keyboard.press("Escape");
  // And it stays so once the page has caught up.
  await page.waitForTimeout(2000);
  expect(await texts(c, "sheet")).toEqual(["J1 on this edge"]);
  c.close();
});

test("on a whiteboard: an agent's text edited with Draw off becomes the person's; two texts on top of each other are moved apart", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const c = await connectSession(RPC, ben, WebSocket as never);
  for (const k of Object.values((await state(c)).sketches)) await c.call("dispatch", { commands: [{ type: "sketch.remove", args: { sketch: k.id } }] as never });
  await c.call("dispatch", { commands: [{ type: "overlay.clear", args: { kind: "ink" } }] as never });
  await c.call("prefs.set", { prefs: { agentInk: { hidden: false, playback: "instant" } } });
  // The boards an earlier spec left on rc_filter are gone, so the Workspace has no Whiteboard row for them (batch 36
  // fixT: a stale row was clicked, or vanished under the click, in two full runs); opening makes Whiteboard 1.
  await page.locator('[data-files-tab="workspace"]').click();
  const tree = page.getByRole("tree", { name: "Workspace" });
  await expect(tree.getByRole("treeitem", { name: /^Schematic/ }).first()).toBeVisible({ timeout: 20_000 });
  await expect(tree.getByRole("treeitem", { name: /^Whiteboard(,|$)/ })).toHaveCount(0);
  await openWhiteboards(page);
  const panel = page.locator(".whiteboard-panel");
  await expect(panel.getByRole("button", { name: "Whiteboard 1: rename" })).toBeVisible();
  const wb = Object.values((await state(c)).sketches)[0]!;
  const space: InkSpace = { type: "scratch", page: wb.id, name: wb.name };
  // The agent writes two texts at the same spot (as in Ben's screenshot); the view starts at (-10, -10) mm, 4 px/mm.
  const bot = await connectSession(RPC, agent, WebSocket as never);
  const strokes = agentStrokes([{ kind: "text", at: { x: 20, y: 20 }, text: "fdsafdsaf", size: 4 }, { kind: "text", at: { x: 20, y: 20 }, text: "jlkjfl;ksdlfs", size: 4 }], { width: 0.35, textSize: 4, idPrefix: "t" });
  await bot.call("dispatch", { commands: [{ type: "overlay.add", args: { kind: "ink", anchor: inkAnchor(space, { points: strokes.flatMap((s) => s.points) }), lifetime: "persisted", group: "agent-sketch:e2e", ink: { strokes, space } } }] as never });
  bot.close();
  await expect.poll(() => texts(c, "scratch")).toEqual(["fdsafdsaf", "jlkjfl;ksdlfs"]);
  const area = (await panel.locator(".scratch-area").boundingBox())!;
  const at = { x: area.x + 30 * 4 + 12, y: area.y + 30 * 4 + 8 };

  // Draw off: a double-click on the agent's text that stayed opens it; the change is the person's.
  await page.mouse.dblclick(at.x, at.y);
  const edit = page.getByLabel("Edit text");
  await expect(edit).toBeVisible();
  const before = await edit.inputValue();
  await edit.fill(`${before} (checked)`);
  await page.keyboard.press("Enter");
  await expect.poll(() => texts(c, "scratch")).toContain(`${before} (checked)`);
  const p = await state(c);
  const o = Object.values(p.overlays).find((x) => x.ink?.strokes.some((s) => s.text === `${before} (checked)`))!;
  expect(o.ink!.strokes.find((s) => s.text === `${before} (checked)`)!.by).toMatchObject({ kind: "human", id: "Ben" });
  // The edit is one undoable step of the design: Undo brings back the agent's words, as the agent's.
  await c.call("undo", {});
  await expect.poll(() => texts(c, "scratch")).toContain(before);
  const back = Object.values((await state(c)).overlays).flatMap((x) => x.ink?.strokes ?? []).find((s) => s.text === before)!;
  expect(back.by).toMatchObject({ kind: "agent" });
  // Draw on, Select: drag the top text away (Select-drag), so the two no longer overlap.
  await page.locator("header.bar").getByRole("button", { name: "Draw", exact: true }).click();
  await ink(page).getByRole("button", { name: "Select", exact: true }).click();
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 20, at.y + 40);
  await page.mouse.move(at.x + 40, at.y + 80);
  await page.mouse.up();
  await expect.poll(async () => {
    const all = Object.values((await state(c)).overlays).flatMap((o) => (o.ink?.space.type === "scratch" ? o.ink.strokes : []));
    return new Set(all.map((s) => `${Math.round(s.points[0]!.x)},${Math.round(s.points[0]!.y)}`)).size;
  }).toBe(2);
  await ink(page).getByRole("button", { name: "Done" }).click();

  c.close();
});
