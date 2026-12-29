/**
 * Roles in the web app (D0069): a technician sees the same schematic, chat and
 * review list, can select and browse, but the page offers no editing, and a
 * drag doesn't move anything. `?role=technician` asks the session for the
 * lower role, as a technician's roles.json entry would give.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { openPicker } from "./design-picker.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

async function toPage(page: Page, p: { x: number; y: number }) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * view.scale + view.ox, y: box.y + p.y * view.scale + view.oy };
}

test("technician: browses and selects, but no editing tools and edits don't happen", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/rc_filter" });
  await page.goto("/?design=fixture/rc_filter&role=technician");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".app")).toHaveAttribute("data-role", "technician");
  await expect(page.locator(".role-badge")).toHaveText("Technician");
  // Same workspace: files, chat, the schematic.
  await expect(page.locator(".dv-tab", { hasText: "Files" })).toBeVisible();
  await expect(page.locator(".dv-tab", { hasText: "Chat" })).toBeVisible();
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  // No creating or importing designs.
  const options = await openPicker(page);
  await expect(options.and(page.locator('[data-value="__add__"]'))).toHaveCount(0);
  // Closed again before the keys below: with the search open, its field has the focus and Home moves its caret, so
  // the schematic kept the zoom it was left at (batch 32 e2e fixes 2: zoomed in when probe-pills and probe-placement ran just before).
  await page.keyboard.press("Escape");
  await expect(options).toHaveCount(0);

  const canvas = page.locator("canvas.viewer").first();
  const b = (await canvas.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.keyboard.press("Home");
  // R1's place on the page is read from the view once Home's fit has landed (it was read the moment after Home).
  let view = "";
  await expect.poll(async () => {
    const v = (await canvas.getAttribute("data-view")) ?? "";
    const same = v === view;
    view = v;
    return same;
  }, { intervals: [250] }).toBe(true);
  const r1 = Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.fields.Reference === "R1")!;

  // Selecting still works: R1's details show.
  const at = await toPage(page, r1.at);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator("aside.panel h2")).toHaveText("R1");

  // Editing hotkeys do nothing (no label prompt), and a drag doesn't move R1.
  await page.keyboard.press("Control+l");
  await expect(page.getByLabel("Label name")).toHaveCount(0);
  const to = await toPage(page, { x: r1.at.x + 5.08, y: r1.at.y - 7.62 });
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const after = Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.uuid === r1.uuid)!;
  expect(after.at).toEqual(r1.at);
  c.close();
});

test("engineer (the default): no role badge, editing offered", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(".app")).toHaveAttribute("data-role", "engineer");
  await expect(page.locator(".role-badge")).toHaveCount(0);
  await expect((await openPicker(page)).and(page.locator('[data-value="__add__"]'))).toHaveCount(1);
});
