/**
 * Exploding sub-sheets in place (D0081, D0187): right-clicking a sub-sheet box gives one
 * Explode / Collapse toggle (always every level; no levels dropdown, no header dropdowns); the
 * optional hotkey toggles the box under the cursor; an exploded box stays exploded when you
 * descend into it and back up; a double-click inside an exploded box opens that sheet to edit;
 * an agent's view.explode does the same from outside.
 */
import { byCell } from "./cell-id.ts";
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, rebind } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

const explodedOf = async (page: Page) => ((await page.locator(".schematic").first().getAttribute("data-exploded")) ?? "").split(" ").filter(Boolean);
const shownPath = async (page: Page) => (await page.locator(".schematic").first().getAttribute("data-path")) ?? "";

/** Where a sheet point lands on the page. */
const toPage = async (page: Page, p: { x: number; y: number }) => {
  const canvas = page.locator("canvas.viewer").first();
  const r = (await canvas.boundingBox())!;
  const v = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: r.x + p.x * v.scale + v.ox, y: r.y + p.y * v.scale + v.oy };
};

const openDemo = async (page: Page, id: string, timeout = 30_000) => {
  await page.goto(`/?design=${id}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", id)}`)).toBeVisible({ timeout });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  const c = await connectSession(RPC, ben, WebSocket as never);
  const project = (await c.call("state.get", {}))!.project;
  c.close();
  return project;
};

test("explode sub-sheets: one toggle per box, hotkey, agent, double-click to open", async ({ page }) => {
  test.skip(!existsSync("/usr/share/kicad/demos/complex_hierarchy"), "KiCad demos not installed");
  const project = await openDemo(page, "demo/complex_hierarchy");

  // The root sheet's two sub-sheet boxes (ampli_ht used twice).
  const root = project.sheets[project.rootFile]!;
  const rootPath = `/${root.uuid}`;
  const boxes = root.sheets.map((s) => ({ path: `${rootPath}/${s.uuid}`, at: s.at, size: s.size }));
  expect(boxes.length).toBe(2);

  // No header dropdowns.
  await expect(page.getByRole("group", { name: "Explode sub-sheets" })).toHaveCount(0);
  expect(await explodedOf(page)).toEqual([]);
  const centre = (b: (typeof boxes)[number]) => toPage(page, { x: b.at.x + b.size.x / 2, y: b.at.y + b.size.y / 2 });

  // Right-click the first box: one toggle, no levels dropdown; Esc closes without changing anything.
  const first = await centre(boxes[0]!);
  await page.mouse.click(first.x, first.y, { button: "right" });
  const menu = page.getByRole("dialog", { name: /Sub-sheet/ });
  await expect(menu).toBeVisible();
  await expect(menu.getByLabel("Levels to explode")).toHaveCount(0);
  await expect(menu.locator("select")).toHaveCount(0);
  await expect(menu.getByRole("button", { name: "Explode" })).toHaveAttribute("aria-pressed", "false");
  await expect(menu.getByRole("button", { name: "Explode" })).toHaveClass(/chip/);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  expect(await explodedOf(page)).toEqual([]);

  // Explode: the menu closes, the box is exploded, the other isn't.
  await page.mouse.click(first.x, first.y, { button: "right" });
  await menu.getByRole("button", { name: "Explode" }).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(() => explodedOf(page)).toEqual(expect.arrayContaining([boxes[0]!.path]));
  expect(await explodedOf(page)).not.toContain(boxes[1]!.path);

  // The second one through an agent's view.explode: any levels above 0 means on, and levels may be left out.
  const ai = await connectSession(RPC, { kind: "agent", id: "e2e-explode", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" }, WebSocket as never);
  await ai.call("view.explode", { sheet: boxes[1]!.path, levels: 1 });
  await expect.poll(() => explodedOf(page)).toEqual(expect.arrayContaining([boxes[0]!.path, boxes[1]!.path]));
  await ai.call("view.explode", { sheet: boxes[1]!.path, levels: 0 });
  await expect.poll(() => explodedOf(page)).not.toContain(boxes[1]!.path);
  await ai.call("view.explode", { sheet: boxes[1]!.path });
  await expect.poll(() => explodedOf(page)).toContain(boxes[1]!.path);

  // Net highlight crosses into the boxes (D0081): an agent's highlight of GND (global) lights it inside both boxes.
  const added = await ai.call("dispatch", { commands: { type: "overlay.add", args: { kind: "highlight", anchor: { type: "net", name: "GND" } } } });
  const innerTint = async () => ((await page.locator(".schematic").first().getAttribute("data-inner-tint")) ?? "").split(" ").filter(Boolean);
  await expect.poll(innerTint).toEqual(expect.arrayContaining(boxes.map((b) => b.path)));
  await ai.call("dispatch", { commands: { type: "overlay.remove", args: { uuid: added.created[0]! } } });
  ai.close();
  await expect.poll(innerTint).toEqual([]);

  // Right-click → Collapse (the chip shows it is on).
  await page.mouse.click(first.x, first.y, { button: "right" });
  await expect(menu.getByRole("button", { name: "Collapse" })).toHaveAttribute("aria-pressed", "true");
  await menu.getByRole("button", { name: "Collapse" }).click();
  await expect.poll(() => explodedOf(page)).not.toContain(boxes[0]!.path);
  expect(await explodedOf(page)).toContain(boxes[1]!.path);

  // The optional hotkey toggles the box under the cursor (bound here for the test, then put back).
  const c = await connectSession(RPC, ben, WebSocket as never);
  const before = await c.call("prefs.get", {});
  try {
    await c.call("prefs.set", { prefs: { ...before, keymap: rebind(before.keymap ?? {}, "explodeSheet", ["e"]).overrides } });
    await page.reload();
    await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
    const at = await centre(boxes[0]!);
    await page.mouse.move(at.x, at.y);
    await page.keyboard.press("e");
    await expect.poll(() => explodedOf(page)).toContain(boxes[0]!.path);
    await page.mouse.move(at.x + 1, at.y);
    await page.keyboard.press("e");
    await expect.poll(() => explodedOf(page)).not.toContain(boxes[0]!.path);
  } finally {
    await c.call("prefs.set", { prefs: before });
    c.close();
  }

  // Double-click inside an exploded box: that sheet opens, to edit.
  await page.mouse.click(first.x, first.y, { button: "right" });
  await menu.getByRole("button", { name: "Explode" }).click();
  await expect.poll(() => explodedOf(page)).toContain(boxes[0]!.path);
  await page.mouse.dblclick(first.x, first.y);
  await expect(page.locator('.win-bar[data-kind="schematic"] .win-now').first()).toHaveText(/ampli_ht/); // the page is in the cell pill (D0470)
});

test("explode is inherited when you descend, and kept when you go back up (Ben's Module B)", async ({ page }) => {
  // root ⊃ Module B ⊃ C ⊃ D, each sheet with a wire so it has something to draw.
  const c = await connectSession(RPC, ben, WebSocket as never);
  const { designId } = await c.call("cell.create", { name: `explode inherit ${Date.now().toString(36)}` });
  const project0 = await openDemo(page, designId);
  const root = project0.rootFile;
  const box = { at: { x: 101.6, y: 76.2 }, size: { x: 101.6, y: 76.2 } };
  const add = async (parent: string, name: string) =>
    (await c.call("dispatch", { commands: [{ type: "sheet.add", args: { parent, name, file: `${name}.kicad_sch`, ...box } }] as never })).created[0]!;
  const wire = (sheet: string) => ({ type: "wire.add", args: { sheet, a: { x: 25.4, y: 25.4 }, b: { x: 254, y: 25.4 } } });
  const b = await add(root, "Module_B");
  const cc = await add("Module_B.kicad_sch", "Module_C");
  const d = await add("Module_C.kicad_sch", "Module_D");
  await c.call("dispatch", { commands: [wire("Module_B.kicad_sch"), wire("Module_C.kicad_sch"), wire("Module_D.kicad_sch")] as never });
  const project = (await c.call("state.get", {}))!.project;
  c.close();
  const rootPath = `/${project.sheets[root]!.uuid}`;
  const bPath = `${rootPath}/${b}`, cPath = `${bPath}/${cc}`, dPath = `${cPath}/${d}`;
  const centre = () => toPage(page, { x: box.at.x + box.size.x / 2, y: box.at.y + box.size.y / 2 });
  const menu = page.getByRole("dialog", { name: /Sub-sheet/ });

  // Explode B with a right-click: it and everything inside it, every level.
  await expect.poll(async () => (await page.locator(".schematic").first().getAttribute("data-path")) ?? "").toBe(rootPath);
  let at = await centre();
  await page.mouse.click(at.x, at.y, { button: "right" });
  await menu.getByRole("button", { name: "Explode" }).click();
  await expect.poll(() => explodedOf(page)).toEqual(expect.arrayContaining([bPath, cPath, dPath]));

  // Descend into B: double-click B's own wire, drawn inside it (outside C), as Ben did. B's contents
  // (its wire and box C) are scaled into B's box with a 6% margin, centred (scene.ts emitSheet).
  const bb = { min: { x: 25.4, y: 25.4 }, max: { x: 254, y: box.at.y + box.size.y } };
  const k = Math.min((box.size.x * 0.88) / (bb.max.x - bb.min.x), (box.size.y * 0.88) / (bb.max.y - bb.min.y), 1);
  const ox = box.at.x + (box.size.x - (bb.max.x - bb.min.x) * k) / 2 - bb.min.x * k, oy = box.at.y + (box.size.y - (bb.max.y - bb.min.y) * k) / 2 - bb.min.y * k;
  const edge = await toPage(page, { x: 40 * k + ox, y: 25.4 * k + oy });
  await page.mouse.dblclick(edge.x, edge.y);
  await expect.poll(() => shownPath(page)).toBe(bPath);
  await expect.poll(() => explodedOf(page)).toEqual(expect.arrayContaining([cPath, dPath]));

  // Collapse C in here (right-click its own wire: at its centre, D inside it is the innermost box),
  // then go back up: B is still exploded; C, inside it, is closed.
  const cEdge = await toPage(page, { x: 40 * k + ox, y: 25.4 * k + oy });
  await page.mouse.click(cEdge.x, cEdge.y, { button: "right" });
  await expect(menu).toHaveAccessibleName(/Module_C/);
  await expect(menu.getByRole("button", { name: "Collapse" })).toHaveAttribute("aria-pressed", "true");
  await menu.getByRole("button", { name: "Collapse" }).click();
  await expect.poll(() => explodedOf(page)).toEqual([]);
  // Up: the cell pill's list shows the pages above the one shown (batch 26 d17, D0470; the crumbs went).
  await page.locator('.win-bar[data-kind="schematic"] .win-now').first().click();
  await page.locator(`[role="listbox"][aria-label="Cells and pages"] [role="option"][data-value="page:${designId}:${rootPath}"]`).click();
  await expect.poll(() => shownPath(page)).toBe(rootPath);
  await expect.poll(() => explodedOf(page)).toEqual([bPath]);

  // Right-click → Collapse closes B (on B's own wire: at its centre, collapsed C inside it is the innermost box);
  // Explode again opens every level (C's collapse is forgotten: always all levels).
  const bEdge = await toPage(page, { x: 40 * k + ox, y: 25.4 * k + oy });
  await page.mouse.click(bEdge.x, bEdge.y, { button: "right" });
  await expect(menu).toHaveAccessibleName(/Module_B/);
  await menu.getByRole("button", { name: "Collapse" }).click();
  await expect.poll(() => explodedOf(page)).toEqual([]);
  at = await centre();
  await page.mouse.click(at.x, at.y, { button: "right" });
  await expect(menu).toHaveAccessibleName(/Module_B/);
  await menu.getByRole("button", { name: "Explode" }).click();
  await expect.poll(() => explodedOf(page)).toEqual(expect.arrayContaining([bPath, cPath, dPath]));
});
