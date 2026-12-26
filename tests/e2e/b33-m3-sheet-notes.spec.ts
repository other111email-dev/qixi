/**
 * m3 (batch 33, Qixi Q0026): notes are knowledge nodes with a place on a page, drawn on the Notes layer; the note card
 * edits the node; Export… picks which notes each export carries (nothing unless picked); Make it knowledge on Draw ink.
 * Everything the test makes in the (throwaway, shared) knowledge base is deleted again, and the Notes layer, Recent
 * and the Workspace are put back, in afterEach.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, chatInkFileName, connectSession, type Prefs, type SessionClient, shownNotes } from "@zhinu/core";
import { pickDesign } from "./design-picker.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["ZHINU_M3_SHOTS"];

let c: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
let pageRef: Page | undefined;
const made: string[] = [];
test.afterEach(async () => {
  await pageRef?.evaluate(() => localStorage.removeItem("zhinu.notesLayer")).catch(() => undefined);
  pageRef = undefined;
  // One by one: a file already gone (the ink's, after Make it knowledge) doesn't keep the rest.
  for (const p of made) await c?.call("files.delete", { paths: [p], root: "kb", why: "b33-m3 spec cleanup", confirm: true }).catch(() => undefined);
  made.length = 0;
  if (c && prefsBefore) await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { zhinu: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  c?.close();
  c = undefined;
  prefsBefore = undefined;
});

async function goto(page: Page, cell: string) {
  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app[data-design="${cell}"]`)).toBeVisible({ timeout: 30_000 });
}

test("notes on the sheet: Notes layer, edit in place, Export… picks per target, Make it knowledge", async ({ page }) => {
  pageRef = page;
  c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  const name = `m3-notes-${Date.now().toString(36)}`;
  const { designId } = await c.call("cell.create", { name });
  const cellDir = (await c.call("sim.model.entries", { cell: designId })).dir;
  made.push(cellDir);
  await goto(page, designId);
  const st0 = (await c.call("state.get", {}))!.project;
  const file = st0.rootFile;
  const root = st0.sheets[file]!;
  const path = `/${root.uuid}`;

  // Two notes: one for assembly, one internal; and ink with written words.
  const add = (text: string, x: number, y: number, audience: string) =>
    c!.call("dispatch", { commands: { type: "note.add", args: { text, place: { page: file, at: { x, y }, style: { size: 2.54 } }, audience } } as never });
  await add("Fit J1 after wash", 60, 60, "assembly");
  await add("ask about price", 60, 90, "internal");
  const strokes = [{ id: "m3-t1", points: [{ x: 60, y: 120 }], width: 0.3, color: "ink", tool: "pen", shape: "text", text: "5 V build: R5 not fitted", size: 2.54 }];
  await c.call("dispatch", { commands: { type: "overlay.add", args: { kind: "ink", anchor: { type: "point", at: { x: 60, y: 120 }, path }, lifetime: "persisted", group: "ink", ink: { strokes, space: { type: "sheet", path } } } } as never });
  made.push(`chat/ink/${chatInkFileName(cellDir.replace(/^projects\//, ""), `sheet:${path}`)}`); // its ink file (M review nit)

  // The Notes layer is on and draws the notes; the chip turns it off (nothing drawn there) and on again.
  const chip = page.locator("button[data-notes-layer]");
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  /** Drawn (non-background) pixels in the page area of the first note's words (55–100 mm across, 56–61 mm down). */
  const inked = () =>
    page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>("canvas.viewer")!;
      const v = JSON.parse(c.dataset.view!) as { scale: number; ox: number; oy: number };
      const k = c.width / c.getBoundingClientRect().width;
      const x0 = Math.round((55 * v.scale + v.ox) * k), x1 = Math.round((100 * v.scale + v.ox) * k);
      const y0 = Math.round((56 * v.scale + v.oy) * k), y1 = Math.round((61 * v.scale + v.oy) * k);
      const d = c.getContext("2d")!.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)).data;
      const bg = [d[0]!, d[1]!, d[2]!];
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i]! - bg[0]!) + Math.abs(d[i + 1]! - bg[1]!) + Math.abs(d[i + 2]! - bg[2]!) > 60) n++;
      return n;
    });
  await expect.poll(inked, { timeout: 10_000 }).toBeGreaterThan(20);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/m3-notes-layer.png` });
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await expect.poll(inked, { timeout: 10_000 }).toBeLessThan(5);
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await expect.poll(inked, { timeout: 10_000 }).toBeGreaterThan(20);

  // Make it knowledge (the command Draw's right-click sends): the ink's words become a third note.
  const ink = Object.values((await c.call("state.get", {}))!.project.overlays).find((o) => o.ink?.strokes.some((s) => s.id === "m3-t1"))!;
  await c.call("dispatch", { commands: { type: "note.fromInk", args: { overlay: ink.uuid } } as never });
  const notes = async () => shownNotes((await c!.call("state.get", {}))!.project);
  await expect.poll(async () => (await notes()).map((n) => n.text).sort()).toEqual(["5 V build: R5 not fitted", "Fit J1 after wash", "ask about price"]);

  // On disk: notes.jsonl (the cell's knowledge by kind, Qixi Q0042) v2 with the placed notes.
  const kbText = (p: string) => c!.call("files.read", { root: "kb", path: p }).then((r) => r.text, () => "");
  const knowledge = `${cellDir}/knowledge/notes.jsonl`;
  await expect.poll(() => kbText(knowledge), { timeout: 20_000 }).toContain('"place"');
  expect(JSON.parse((await kbText(knowledge)).split("\n")[0]!)).toMatchObject({ kind: "knowledge", schemaVersion: 2 });

  // Edit in place (batch 34 c1, Q0028; the card went): double-click the note on the sheet, type, Enter.
  const fit = (await notes()).find((n) => n.text === "Fit J1 after wash")!;
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const v = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  // KiCad's default note style: left, bottom; the text is just above-right of its place.
  await page.mouse.dblclick(box.x + (fit.place.at.x + 3) * v.scale + v.ox, box.y + (fit.place.at.y - 0.8) * v.scale + v.oy);
  const editor = page.getByLabel("Edit sheet note");
  await expect(editor).toBeVisible();
  await editor.fill("Fit J1 after wash and dry");
  await editor.press("Enter");
  await expect.poll(async () => (await notes()).find((n) => n.id === fit.id)?.text).toBe("Fit J1 after wash and dry");

  // Export…: the picker lists the three; nothing is ticked for the PDF; Propose for assembly leaves the internal one out.
  await pickDesign(page, "__export__");
  const form = page.getByRole("dialog", { name: "Export" });
  const picker = form.locator("[data-export-notes]");
  await expect(picker.locator("tr[data-note]")).toHaveCount(3);
  await picker.getByRole("button", { name: "PDF" }).click();
  await expect(picker.locator('input[type="checkbox"]:checked')).toHaveCount(0);
  await picker.getByLabel("What the export is for").fill("assembly notes only");
  await picker.getByRole("button", { name: "Propose" }).click();
  await expect(picker.locator(".export-notes-proposed")).toContainText("Fit J1 after wash and dry");
  await expect(picker.locator(".export-notes-proposed")).toContainText("marked internal");
  if (SHOTS) await form.screenshot({ path: `${SHOTS}/m3-export-notes.png` });
  await picker.getByRole("button", { name: "Use these" }).click();
  await expect.poll(async () => ((await c!.call("state.get", {}))!.project.knowledgeNodes?.["export-notes-pdf"] as { notes?: string[] } | undefined)?.notes).toEqual([fit.id]);
  const pdf = await c.call("cell.exportPdf", {});
  expect(pdf.notes).toBe("1 note: “Fit J1 after wash and dry”");
  made.push(pdf.dir);
});
