/**
 * Deleting and selecting in the schematic (batch 14 item 12, D0328, D0329), and deleting files from the
 * explorer (item 10, D0327): right-click → Delete and Ctrl+Z; Delete after clicking the toolbar; a box
 * left-to-right selects what is inside and Delete removes it in one undo step; right-to-left selects what it
 * touches; Ctrl+Shift takes away; Esc clears; middle-drag pans; the explorer deletes exports to the trash and
 * the Trash dialog restores them. Written in daytime (no Playwright then); the coordinator runs it.
 */
import { openFolders } from "./cell-row.ts";
import { byCell, cellIdRe } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const session = () => connectSession(RPC, ben, WebSocket as never);

async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  const watcher = await session();
  await expect.poll(async () => (await watcher.call("state.get", {}))?.designId, { timeout: 15_000 }).toMatch(cellIdRe(design));
  watcher.close();
  await expect(page.locator(`.app${byCell("data-design", design)}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
}
async function toPage(page: Page, p: { x: number; y: number }) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * view.scale + view.ox, y: box.y + p.y * view.scale + view.oy };
}
const symbols = async (c: SessionClient) => Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols);
const refs = async (c: SessionClient) => (await symbols(c)).map((s) => s.annotations[0]?.reference ?? s.fields["Reference"]).sort();
const part = async (c: SessionClient, ref: string) => (await symbols(c)).find((s) => (s.annotations[0]?.reference ?? s.fields["Reference"]) === ref)!;

/**
 * The sheet with the parts. Not simply the first: the design is shared with earlier specs in the run, and
 * app.spec leaves an empty "Power supply" sub-sheet in rc_filter, which can come first (batch 17 item 7).
 */
const partsSheet = async (c: SessionClient) => Object.values((await c.call("state.get", {}))!.project.sheets).find((d) => d.symbols.length)!;

/** The parts' and wires' extent on the page, from the session. */
async function extent(page: Page, c: SessionClient) {
  const d = await partsSheet(c);
  const pts = [...d.symbols.map((s) => s.at), ...d.wires.flatMap((w) => [w.a, w.b])];
  const a = await toPage(page, { x: Math.min(...pts.map((p) => p.x)), y: Math.min(...pts.map((p) => p.y)) });
  const b = await toPage(page, { x: Math.max(...pts.map((p) => p.x)), y: Math.max(...pts.map((p) => p.y)) });
  return { a, b };
}

test.describe.configure({ mode: "serial" });

test("right-click a part → Delete removes it, Ctrl+Z brings it back; Delete after clicking the toolbar", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const c = await session();
  const before = await refs(c);
  expect(before).toContain("R1");
  const r1 = await toPage(page, (await part(c, "R1")).at);
  await page.mouse.click(r1.x, r1.y, { button: "right" });
  await page.getByRole("menuitem", { name: /^Delete/ }).click();
  await expect.poll(() => refs(c)).not.toContain("R1");
  await page.keyboard.press("Control+z");
  await expect.poll(() => refs(c)).toEqual(before);

  // Select R1, click the schematic window's title bar (its tab), press Delete: still the schematic's.
  // (The session has R1 back before this window has redrawn it: click again until it's there to select.)
  await expect(async () => {
    await page.mouse.click(r1.x, r1.y);
    await expect(page.locator("aside.panel h2")).toHaveText("R1", { timeout: 500 });
  }).toPass({ timeout: 5_000 });
  // The window's white row (batch 26 d7, D0470): a click on the cell pill opens the search (where Delete is the
  // field's), so click the row's blank gap between the pill and the find field.
  const winBar = page.locator('.win-bar[data-kind="schematic"]').first();
  const path = (await winBar.locator(".win-cell").boundingBox())!;
  const find = (await winBar.locator(".win-find").boundingBox())!;
  await page.mouse.click((path.x + path.width + find.x) / 2, path.y + path.height / 2);
  await page.keyboard.press("Delete");
  await expect.poll(() => refs(c)).not.toContain("R1");
  await page.keyboard.press("Control+z");
  await expect.poll(() => refs(c)).toEqual(before);
  c.close();
});

test("a box left to right selects what's inside; Delete removes it in one undo step; right to left selects what it touches", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const c = await session();
  const before = await refs(c);
  const wiresBefore = (await partsSheet(c)).wires.length;
  const canvas = page.locator("canvas.viewer").first();
  const viewBefore = (await canvas.getAttribute("data-view"))!;
  const { a, b } = await extent(page, c);
  const pad = 60;
  // Left to right, around everything: solid box, all inside.
  await page.mouse.move(a.x - pad, a.y - pad);
  await page.mouse.down();
  await page.mouse.move(b.x + pad, b.y + pad, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator("aside.panel h2")).toHaveText(/items selected \(\d+ parts?/);
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await symbols(c)).length).toBe(0);
  await page.keyboard.press("Control+z");
  await expect.poll(() => refs(c)).toEqual(before);
  expect((await partsSheet(c)).wires.length).toBe(wiresBefore);
  // The session has the parts back before this window does: on the infinite page the view fits the circuit again
  // (Viewer.tsx, `if (!userMoved.current) fit()`) in an effect after the parts are drawn, from the empty sheet's fit.
  // Page positions read before that refit are off once it lands (the long-run flake at the Ctrl+Shift step, batches
  // 15, 17, 30, 31, 33): wait for the view the box was dragged in.
  // And that it stays: read at once, it can still be that view from before the empty sheet's fit.
  await expect(async () => {
    await expect(canvas).toHaveAttribute("data-view", viewBefore, { timeout: 1000 });
    await page.waitForTimeout(500);
    expect(await canvas.getAttribute("data-view")).toBe(viewBefore);
  }).toPass({ timeout: 20_000 });

  // Right to left over just R1's middle: it touches R1 only (dashed box).
  let r1 = await toPage(page, (await part(c, "R1")).at);
  await page.mouse.move(r1.x + 4, r1.y + 4);
  await page.mouse.down();
  await page.mouse.move(r1.x - 4, r1.y - 4, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator("aside.panel h2")).toHaveText("R1");
  // Esc clears it (with nothing selected the details card goes away).
  await page.keyboard.press("Escape");
  await expect(page.locator("aside.panel h2", { hasText: /^R1$/ })).toHaveCount(0);

  // Everything, then Ctrl+Shift takes R1 away.
  await page.mouse.move(a.x - pad, a.y - pad);
  await page.mouse.down();
  await page.mouse.move(b.x + pad, b.y + pad, { steps: 10 });
  await page.mouse.up();
  const all = await page.locator("aside.panel h2").textContent();
  r1 = await toPage(page, (await part(c, "R1")).at);
  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  await page.mouse.move(r1.x + 4, r1.y + 4);
  await page.mouse.down();
  await page.mouse.move(r1.x - 4, r1.y - 4, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");
  await expect(page.locator("aside.panel h2")).not.toHaveText(all ?? "");
  await page.keyboard.press("Escape");
  c.close();
});

test("middle-drag pans; a left-drag on empty space doesn't", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const canvas = page.locator("canvas.viewer").first();
  // Windows can still be opening and the view refitting (it panned 88 px of 100 in a full run): wait until the
  // window and view stay the same for a moment, as app.spec does.
  const layout = async () => JSON.stringify([await canvas.boundingBox(), await canvas.getAttribute("data-view")]);
  let last = "";
  await expect.poll(async () => {
    const now = await layout();
    const same = now === last;
    last = now;
    return same;
  }, { intervals: [400], timeout: 20_000 }).toBe(true);
  const box = (await canvas.boundingBox())!;
  const view = async () => JSON.parse((await canvas.getAttribute("data-view"))!) as { ox: number; oy: number };
  const v0 = await view();
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(box.x + 120, box.y + 80, { steps: 8 });
  await page.mouse.up({ button: "middle" });
  // The view is drawn (and data-view written) after React renders the last move, which on a loaded machine
  // can be after mouse.up returns: 88 px = 7 of the 8 steps, read one render early (the second full run).
  await expect.poll(async () => Math.round((await view()).ox - v0.ox)).toBe(100);
  const v1 = await view();
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 40, { steps: 4 });
  await page.mouse.up();
  expect(await view()).toEqual(v1);
});

test("the explorer deletes a design's exports to the trash, and the Trash dialog restores them", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const c = await session();
  // An edit, so the design has its folder with exports.
  const r1 = await part(c, "R1");
  await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: r1.uuid, name: "Value", value: "4k7" } } as never });
  await c.call("kb.check", {});
  await page.locator('[data-files-tab="files"]').click();
  // rc_filter's own exports: with the knowledge base the only root (D0448), other designs' folders (and their exports) show too.
  const design = page.locator(".explorer div:has(> .tree-dir.tree-revealed)").first();
  // The cell's row is shown, its files only once its arrow is opened (Qixi Q0578).
  const files = design.locator(".tree-arrow").first();
  if ((await files.getAttribute("aria-expanded")) !== "true") await files.click();
  await openFolders(design, "views", "schematic", "derived");
  const dir = design.locator(".tree-dir", { hasText: /^▸ exports$|^▾ exports$/ }).first();
  await expect(dir).toBeVisible({ timeout: 15_000 });
  await dir.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete folder… (Del)" }).click();
  await expect(design.locator(".tree-dir", { hasText: /exports$/ })).toHaveCount(0);
  const trash = await c.call("files.trash", {});
  const entry = trash.entries.find((e) => e.paths.some((p) => /rc_filter\.cell\/.*exports$/.test(p)))!;
  expect(entry).toMatchObject({ by: "Ben", origin: "human", derived: true });
  // Trash… from the menu on empty space.
  await page.locator('[data-files-tab="files"]').click();
  // The empty space under the roots: with the knowledge base the only root (D0448) the design is revealed deep in its tree, so the top of the explorer may be scrolled to a file row.
  await page.locator(".explorer .explorer-blank").click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Trash…/ }).click();
  const dialog = page.getByRole("dialog", { name: "Trash" });
  await expect(dialog).toContainText(entry.paths[0]!);
  await dialog.getByRole("button", { name: "Restore" }).first().click();
  await expect(design.locator(".tree-dir", { hasText: /exports$/ }).first()).toBeVisible({ timeout: 15_000 });
  c.close();
});
