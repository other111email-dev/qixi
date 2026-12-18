/**
 * D inside a focused 3D window (Qixi Q0035, batch 36 AA). Ben, 2026-12-12: "in future might have problem where user
 * inside 3d window focus presses D but meant to draw global, but we can work that out later". D is always the global
 * Draw (flat over the 3D view), whatever window has the focus; while drawing, Shift+D switches to on the faces and
 * back; the 3D window's Ink (key strip) still starts on the faces. The Ink bar shows which (Flat / On the faces), and
 * find a command lists both.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5840 npx playwright test -c niulang/playwright.config.ts --workers=1 b36-aa-draw-keys.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { inkOnFaces } from "./ink-faces.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = () => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never) as unknown as Promise<Call>;
type V3 = [number, number, number];
type T = { project(p: V3): { x: number; y: number }; setCamera(c: unknown): void };
type Mark = { id: string; world?: { kind: string }[] };
const item = "e2e-aa-draw-keys";
const plane = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });

let ben: Call;
const marks = async () => {
  const out: Mark[] = [];
  for (const s of ((await ben.call("kb.ink.list", {})) as { spaces: { space: string }[] }).spaces) if (s.space.startsWith(`view:${item}@`)) out.push(...((await ben.call("kb.ink.get", { space: s.space })) as { ink: Mark[] }).ink);
  return out;
};
const kinds = async () => (await marks()).flatMap((m) => (m.world ?? []).map((w) => w.kind)).sort();

test.beforeEach(async () => {
  ben = await session();
});
// What this spec changes: the item's 3D view ink (the item itself is a throwaway in the e2e knowledge base).
test.afterEach(async () => {
  for (const s of ((await ben.call("kb.ink.list", {})) as { spaces: { space: string }[] }).spaces) {
    if (!s.space.startsWith(`view:${item}@`)) continue;
    const ids = ((await ben.call("kb.ink.get", { space: s.space })) as { ink: Mark[] }).ink.map((m) => m.id);
    if (ids.length) await ben.call("kb.ink.remove", { space: s.space, ids });
  }
  ben.close();
});

async function stroke(page: Page, pts: V3[]) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const ps = await page.evaluate((p) => p.map((q) => (window as unknown as { niulangTest: T }).niulangTest.project(q)), pts);
  await page.mouse.move(box.x + ps[0]!.x, box.y + ps[0]!.y);
  await page.mouse.down();
  for (const p of ps.slice(1)) await page.mouse.move(box.x + p.x, box.y + p.y, { steps: 2 });
  await page.mouse.up();
}

test("D in a focused 3D window is the flat Draw; Shift+D and the 3D window's Ink lie strokes on the faces", async ({ page }) => {
  test.setTimeout(180_000);
  const rect = { plane: plane(0), elements: [
    { id: "b", type: "line", from: [-30, -20], to: [30, -20] }, { id: "r", type: "line", from: [30, -20], to: [30, 20] },
    { id: "t", type: "line", from: [30, 20], to: [-30, 20] }, { id: "l", type: "line", from: [-30, 20], to: [-30, -20] },
  ] };
  await ben.call("niulang.feature.add", { item, itemTitle: "E2E AA plate", feature: { feature: "pad", title: "Plate", sketch: rect, length: 10 } });
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  const viewer = page.getByTestId("viewer");
  await expect(viewer).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  for (let i = 0; i < 2; i++) {
    await page.waitForTimeout(400);
    await page.evaluate(() => (window as unknown as { niulangTest: T }).niulangTest.setCamera({ position: [40, -70, 90], target: [0, 0, 5], up: [0, 0, 1] }));
  }
  const wavy = (dy: number): V3[] => Array.from({ length: 16 }, (_, i) => [-22 + (44 * i) / 15, -14 + dy + 2 * Math.sin(i / 2), 10]);
  const uink = page.locator(".uink");
  const bar = page.getByRole("toolbar", { name: "Ink" });

  // Find a command lists both Draws (and the switch), with the 3D window focused.
  await viewer.click({ position: { x: 8, y: 8 } });
  await page.keyboard.press("Shift+?");
  const index = page.getByRole("dialog", { name: "Hotkeys" });
  await expect(index).toBeVisible();
  await index.getByLabel("Type what you want").fill("draw");
  await expect(index.locator('[role="option"]', { hasText: "Draw anywhere" }).first()).toBeVisible();
  await expect(index.locator('[role="option"]', { hasText: "Ink on the part" }).first()).toBeVisible();
  await index.getByLabel("Type what you want").fill("on the part's faces");
  await expect(index.locator('[role="option"]', { hasText: "flat (switch)" }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(index).toHaveCount(0);

  // 1. The 3D window focused, D: the global Draw, a flat stroke kept at this camera.
  await viewer.click({ position: { x: 8, y: 8 } });
  await page.keyboard.press("d");
  await expect(uink).toHaveAttribute("data-drawing", "on");
  await expect(uink).toHaveAttribute("data-scope", "global");
  await expect(bar.getByRole("button", { name: "Flat", exact: true })).toHaveAttribute("aria-pressed", "true");
  await stroke(page, wavy(0));
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["flat"]);
  if (process.env.ZHINU_SHOTS) await page.screenshot({ path: `${process.env.ZHINU_SHOTS}/aa-d-flat.png` });

  // 2. Shift+D while drawing: on the faces; a stroke lies on the top face.
  await page.keyboard.press("Shift+D");
  await expect(uink).toHaveAttribute("data-scope", "faces");
  await expect(uink).toHaveAttribute("data-drawing", "on");
  await expect(bar.getByRole("button", { name: /^On the faces/ })).toHaveAttribute("aria-pressed", "true");
  await stroke(page, wavy(10));
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["flat", "surface"]);
  if (process.env.ZHINU_SHOTS) await page.screenshot({ path: `${process.env.ZHINU_SHOTS}/aa-shift-d-faces.png` });
  // Shift+D again: flat; the Flat chip says so. D turns Draw off whichever it is.
  await page.keyboard.press("Shift+D");
  await expect(uink).toHaveAttribute("data-scope", "global");
  await page.keyboard.press("Shift+D");
  await expect(uink).toHaveAttribute("data-scope", "faces");
  await page.keyboard.press("d");
  await expect(uink).toHaveAttribute("data-drawing", "off");

  // 3. The 3D window's own Ink (the key strip): on the faces; the Flat chip switches it to the global Draw.
  await inkOnFaces(page);
  await expect(uink).toHaveAttribute("data-scope", "faces");
  await stroke(page, wavy(20));
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["flat", "surface", "surface"]);
  await bar.getByRole("button", { name: "Flat", exact: true }).click();
  await expect(uink).toHaveAttribute("data-scope", "global");
  await page.keyboard.press("d");
  await expect(uink).toHaveAttribute("data-drawing", "off");
});
