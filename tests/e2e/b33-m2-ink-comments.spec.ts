/**
 * m2 (batch 33, Qixi Q0024): a cell's ink is kept in the knowledge base's chat/ink/ by place, its review comments as
 * knowledge nodes; both still show and work as before (the ink on the sheet, the 💬 marker, /review, resolving).
 * Everything the test makes in the (throwaway, shared) knowledge base is deleted again, and Recent and the Workspace
 * are put back, in afterEach.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, chatInkFileName, connectSession, type Prefs, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["ZHINU_M2_SHOTS"];

let c: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
const made: string[] = [];
test.afterEach(async () => {
  if (c && made.length) await c.call("files.delete", { paths: [...made], root: "kb", why: "b33-m2 spec cleanup", confirm: true }).catch(() => undefined);
  made.length = 0;
  if (c && prefsBefore) await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  c?.close();
  c = undefined;
  prefsBefore = undefined;
});

async function goto(page: Page, cell: string) {
  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app[data-design="${cell}"]`)).toBeVisible({ timeout: 30_000 });
}

test("ink in chat/ink/ and comments as knowledge; both still on the sheet, in /review, resolvable", async ({ page }) => {
  c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  const name = `m2-ink-${Date.now().toString(36)}`;
  const { designId } = await c.call("cell.create", { name });
  const cellDir = (await c.call("sim.model.entries", { cell: designId })).dir;
  made.push(cellDir);
  // The ink names its cell by its path under projects/ (M review fix 1), without `.cell` (Qixi Q0577).
  const cell = cellDir.replace(/^projects\/|\.cell$/g, "");
  await goto(page, designId);

  // Ben draws on the sheet; an agent asks a question on a spot of it (the root sheet's instance path: "/<its uuid>").
  const root = Object.values((await c.call("state.get", {}))!.project.sheets)[0]!;
  const path = `/${root.uuid}`;
  const strokes = [{ id: "m2-s1", points: [{ x: 40, y: 40 }, { x: 80, y: 60 }, { x: 100, y: 40 }], width: 0.5, color: "ink", tool: "pen" }];
  await c.call("dispatch", { commands: { type: "overlay.add", args: { kind: "ink", anchor: { type: "point", at: { x: 40, y: 40 }, path }, lifetime: "persisted", group: "ink", ink: { strokes, space: { type: "sheet", path } } } } as never });
  const agent = await connectSession(RPC, { kind: "agent", id: "e2e-m2", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" }, WebSocket as never);
  await agent.call("dispatch", { commands: { type: "comment.add", args: { text: "Is this the right spot for the filter?", anchor: { type: "point", at: { x: 70, y: 50 }, path } } } as never });
  agent.close();
  const inkFile = `chat/ink/${chatInkFileName(cell, `sheet:${path}`)}`;
  made.push(inkFile);

  // On disk: the ink in chat/ink/ naming the cell; the comment a question node in the cell's knowledge; no old files.
  const kbText = (path: string) => c!.call("files.read", { root: "kb", path }).then((r) => r.text, () => "");
  await expect.poll(() => kbText(inkFile), { timeout: 20_000 }).toContain('"m2-s1"');
  expect(JSON.parse(await kbText(inkFile))).toMatchObject({ format: "zhinu-cell-ink", item: cell, space: `sheet:${path}` });
  const knowledge = `${cellDir}/knowledge/notes.jsonl`; // a review comment's file (Qixi Q0042)
  await expect.poll(() => kbText(knowledge), { timeout: 20_000 }).toContain('"kind":"question"');
  expect(await kbText(knowledge)).toContain('"state":"open"');
  expect(await kbText(`${cellDir}/views/schematic/comments.json`)).toBe("");
  expect(await kbText(`${cellDir}/views/schematic/overlays.json`)).toBe("");

  // On the sheet: the comment's 💬 marker; the ink is in the cell's overlays as before.
  await expect(page.locator('button.note-min[title*="Is this the right spot for the filter?"]')).toBeVisible({ timeout: 15_000 });
  const st = await c.call("state.get", {});
  expect(Object.values(st!.project!.overlays).some((o) => o.ink?.strokes.some((s) => s.id === "m2-s1"))).toBe(true);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/m2-sheet-ink-and-comment.png` });

  // /review lists it (Ctrl+Alt+R); resolving it marks the node resolved.
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+Alt+R");
  const chat = page.locator(".chat");
  const last = () => chat.locator(".msg.msg-ai:not(.chat-welcome)").last();
  await expect(last()).toContainText("Is this the right spot for the filter?");
  if (SHOTS) await chat.screenshot({ path: `${SHOTS}/m2-review.png` });
  const thread = /comment (#[0-9a-f]{8})[^\n]*right spot/.exec((await last().textContent())!)?.[1];
  expect(thread).toBeTruthy();
  const box = chat.getByLabel("Message");
  await box.fill(`/resolve ${thread}`);
  await box.press("Enter");
  await expect(chat.locator(".msg-info").last()).toHaveText("Resolved.");
  await expect.poll(() => kbText(knowledge), { timeout: 20_000 }).toContain('"state":"resolved"');
});
