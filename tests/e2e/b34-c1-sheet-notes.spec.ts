/**
 * c1 (batch 34, Qixi Q0028): the schematic window to the approved mockup (schematic-window-notes-batch-34.html).
 *  - The bar is one row: the **Sheet notes N** chip, no Collapsed / Expand all.
 *  - A sheet note is edited in place (double-click, the same kind of box as Draw's Text; Enter saves, Esc cancels) and
 *    dragged to move; no form, no "For" dropdown. In View only it stays put.
 *  - Sheet notes hides the notes but not the agent's callout cards.
 *  - Right-click Draw ink → Make it a sheet note; right-click the note → Back to ink.
 *  - New notes start ticked for KiCad and unticked for PDF and the fab package (Export…).
 * Runs on the e2e server's throwaway knowledge base; the Sheet notes layer setting is put back in afterEach.
 * ZHINU_C1_SHOTS=<dir> saves screenshots.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type Project, type SessionClient, shownNotes } from "@zhinu/core";
import { pickDesign } from "./design-picker.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["ZHINU_C1_SHOTS"];

let c: SessionClient | undefined;
let pageRef: Page | undefined;
/** The cell the test made (batch 35 r1: removed afterwards, as the w1 spec does, instead of left in the e2e knowledge base). */
let madeDir: string | undefined;
test.afterEach(async () => {
  await pageRef?.evaluate(() => localStorage.removeItem("zhinu.notesLayer")).catch(() => undefined);
  pageRef = undefined;
  if (c && madeDir) await c.call("files.delete", { paths: [madeDir], root: "kb", why: "b34-c1 spec cleanup", confirm: true }).catch((e: unknown) => console.warn(`b34-c1 cleanup: couldn't remove ${madeDir}: ${(e as Error).message}`));
  madeDir = undefined;
  c?.close();
  c = undefined;
});

const state = async (): Promise<Project> => (await c!.call("state.get", {}))!.project;
const notes = async () => shownNotes(await state());
const pick = async (target: string) => ((await state()).knowledgeNodes?.[`export-notes-${target}`] as { notes?: string[] } | undefined)?.notes;

/** A sheet point (mm) on the page, from the canvas's data-view. */
async function onSheet(page: Page, p: { x: number; y: number }) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const v = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * v.scale + v.ox, y: box.y + p.y * v.scale + v.oy };
}

/** Drawn (non-background) pixels in a page area (mm). */
const inked = (page: Page, r: { x0: number; x1: number; y0: number; y1: number }) =>
  page.evaluate((r) => {
    const c = document.querySelector<HTMLCanvasElement>("canvas.viewer")!;
    const v = JSON.parse(c.dataset.view!) as { scale: number; ox: number; oy: number };
    const k = c.width / c.getBoundingClientRect().width;
    const x0 = Math.round((r.x0 * v.scale + v.ox) * k), x1 = Math.round((r.x1 * v.scale + v.ox) * k);
    const y0 = Math.round((r.y0 * v.scale + v.oy) * k), y1 = Math.round((r.y1 * v.scale + v.oy) * k);
    const d = c.getContext("2d")!.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)).data;
    const bg = [d[0]!, d[1]!, d[2]!];
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i]! - bg[0]!) + Math.abs(d[i + 1]! - bg[1]!) + Math.abs(d[i + 2]! - bg[2]!) > 60) n++;
    return n;
  }, r);

test.setTimeout(120_000);

test("sheet notes: one bar row, edit in place, drag, Sheet notes hides notes not callouts, Make it a sheet note and back, export ticks", async ({ page }) => {
  pageRef = page;
  c = await connectSession(RPC, ben, WebSocket as never);
  const { designId } = await c.call("cell.create", { name: `c1-notes-${Date.now().toString(36)}` });
  madeDir = (await c.call("sim.model.entries", { cell: designId })).dir;
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app[data-design="${designId}"]`)).toBeVisible({ timeout: 30_000 });
  const st0 = await state();
  const file = st0.rootFile;
  const path = `/${st0.sheets[file]!.uuid}`;

  // Two wires frame the page so the fitted view shows the note, the ink and the callout (zoom-out is limited by the design's size).
  for (const [a, b] of [[{ x: 40.64, y: 45.72 }, { x: 40.64, y: 96.52 }], [{ x: 139.7, y: 45.72 }, { x: 139.7, y: 96.52 }]]) await c.call("dispatch", { commands: { type: "wire.add", args: { sheet: file, a, b } } as never });
  // A note, an agent-style callout card and Draw ink with written words.
  await c.call("dispatch", { commands: { type: "note.add", args: { text: "Y harness test note", place: { page: file, at: { x: 60, y: 60 }, style: { size: 2.54 } } } } as never });
  await c.call("dispatch", { commands: { type: "overlay.add", args: { kind: "callout", anchor: { type: "point", at: { x: 120, y: 60 }, path }, color: "auto", lifetime: "session", text: "W1 is the Y harness" } } as never });
  const strokes = [{ id: "c1-t1", points: [{ x: 60, y: 85 }], width: 0.3, color: "red", tool: "pen", shape: "text", text: "is A3's branch long enough?", size: 2.54 }];
  await c.call("dispatch", { commands: { type: "overlay.add", args: { kind: "ink", anchor: { type: "point", at: { x: 60, y: 85 }, path }, lifetime: "persisted", group: "ink", ink: { strokes, space: { type: "sheet", path } } } } as never });
  await expect.poll(async () => (await notes()).length).toBe(1);
  const note = (await notes())[0]!;

  // New notes: ticked for KiCad, not for the PDF or the fab package.
  expect(await pick("kicad")).toEqual([note.id]);
  expect(await pick("pdf")).toBeUndefined();
  expect(await pick("fab")).toBeUndefined();

  // One bar row: Sheet notes 1, no Collapsed / Expand all.
  const chip = page.locator("button[data-notes-layer]");
  await expect(chip).toHaveText("Sheet notes 1");
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Expand all" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Collapsed", exact: true })).toHaveCount(0);
  const callout = page.locator(".note", { hasText: "W1 is the Y harness" });
  await expect(callout).toBeVisible();
  const noteArea = { x0: 58, x1: 100, y0: 55, y1: 61 };
  await expect.poll(() => inked(page, noteArea), { timeout: 10_000 }).toBeGreaterThan(20);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/1-bar-and-notes.png` });

  // Double-click: the in-place box; Esc cancels.
  const on = await onSheet(page, { x: note.place.at.x + 3, y: note.place.at.y - 0.8 });
  await page.mouse.dblclick(on.x, on.y);
  const editor = page.getByLabel("Edit sheet note");
  await expect(editor).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Note" })).toHaveCount(0); // no form
  await expect(page.getByLabel("Who it is for")).toHaveCount(0); // no "For" dropdown
  await editor.fill("not this");
  await editor.press("Escape");
  await expect(editor).toHaveCount(0);
  await page.waitForTimeout(400);
  expect((await notes())[0]!.text).toBe("Y harness test note");
  // Enter saves.
  await page.mouse.dblclick(on.x, on.y);
  await expect(editor).toBeVisible();
  await editor.fill("Y harness test note: W1 splits A1's signals to A3 and A4.");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/2-edit-in-place.png` });
  await editor.press("Enter");
  await expect.poll(async () => (await notes())[0]!.text).toBe("Y harness test note: W1 splits A1's signals to A3 and A4.");

  // Drag to move: 20 mm right, 10 mm down (snapped to the 1.27 mm grid).
  const to = await onSheet(page, { x: note.place.at.x + 3 + 20, y: note.place.at.y - 0.8 + 10 });
  await page.mouse.move(on.x, on.y);
  await page.mouse.down();
  await page.mouse.move((on.x + to.x) / 2, (on.y + to.y) / 2, { steps: 4 });
  await expect(page.getByRole("status", { name: "Moving sheet note" })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/3-dragging.png` });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await notes())[0]!.place.at.x, { timeout: 10_000 }).toBeCloseTo(80.01, 1);
  expect((await notes())[0]!.place.at.y).toBeCloseTo(69.85, 1);
  const moved = (await notes())[0]!;

  // Sheet notes off: the note goes, the agent's callout card stays.
  const movedArea = { x0: moved.place.at.x - 2, x1: moved.place.at.x + 40, y0: moved.place.at.y - 5, y1: moved.place.at.y + 1 };
  await expect.poll(() => inked(page, movedArea), { timeout: 10_000 }).toBeGreaterThan(20);
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => inked(page, movedArea), { timeout: 10_000 }).toBeLessThan(5);
  await expect(callout).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/4-sheet-notes-off.png` });
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");

  // Right-click the ink's words → Make it a sheet note: a second note, ticked for KiCad.
  const inkAt = await onSheet(page, { x: 62, y: 86 });
  await page.mouse.click(inkAt.x, inkAt.y, { button: "right" });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/5-ink-menu.png` });
  await page.getByRole("menuitem", { name: "Make it a sheet note" }).click();
  await expect.poll(async () => (await notes()).map((n) => n.text).sort()).toEqual(["Y harness test note: W1 splits A1's signals to A3 and A4.", "is A3's branch long enough?"]);
  const promoted = (await notes()).find((n) => n.text === "is A3's branch long enough?")!;
  await expect.poll(() => pick("kicad")).toEqual([moved.id, promoted.id].sort());
  await expect(chip).toHaveText("Sheet notes 2");

  // Right-click that note → Back to ink: the words are ink again, out of every export.
  const pAt = await onSheet(page, { x: promoted.place.at.x + 3, y: promoted.place.at.y + 1.5 });
  await page.mouse.click(pAt.x, pAt.y, { button: "right" });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/6-note-menu.png` });
  await expect(page.getByRole("menuitem", { name: "Hide from the sheet" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Back to ink" }).click();
  await expect.poll(async () => (await notes()).length).toBe(1);
  await expect.poll(() => pick("kicad")).toEqual([moved.id]);
  // Retired, not deleted (Qixi Q0032, batch 35 r1): the node stays in the knowledge with who, when and why.
  expect((await state()).knowledgeNodes?.[promoted.id]).toMatchObject({ status: "retired", statusHistory: [{ status: "retired", by: "Ben", unpicked: ["kicad"] }] });
  const inkAgain = Object.values((await state()).overlays).find((o) => o.kind === "ink" && o.ink?.strokes.some((s) => s.text === "is A3's branch long enough?"));
  expect(inkAgain?.ink?.space).toEqual({ type: "sheet", path });

  // View only: no in-place box, no drag.
  const viewOnly = page.getByRole("button", { name: "View only" }).first();
  await viewOnly.click();
  await expect(viewOnly).toHaveAttribute("aria-pressed", "true");
  const mAt = await onSheet(page, { x: moved.place.at.x + 3, y: moved.place.at.y - 0.8 });
  await page.mouse.dblclick(mAt.x, mAt.y);
  await page.waitForTimeout(300);
  await expect(editor).toHaveCount(0);
  await viewOnly.click();

  // Export…: ticked for KiCad, not for the PDF or the fab package; no "For" filter.
  await pickDesign(page, "__export__");
  const picker = page.getByRole("dialog", { name: "Export" }).locator("[data-export-notes]");
  await expect(picker.locator("tr[data-note]")).toHaveCount(1);
  await expect(picker.getByRole("group", { name: "For" })).toHaveCount(0);
  await picker.getByRole("button", { name: "KiCad" }).click();
  await expect(picker.locator('input[type="checkbox"]:checked')).toHaveCount(1);
  await picker.getByRole("button", { name: "PDF" }).click();
  await expect(picker.locator('input[type="checkbox"]:checked')).toHaveCount(0);
  await picker.getByRole("button", { name: "Fab package" }).click();
  await expect(picker.locator('input[type="checkbox"]:checked')).toHaveCount(0);
  if (SHOTS) await page.getByRole("dialog", { name: "Export" }).screenshot({ path: `${SHOTS}/7-export-ticks.png` });
});
