/**
 * Flat ink over Niulang's 3D window, when it is asked for (Qixi Q0030's flat Draw; Q0088, batch 50: Draw itself is in 3D
 * there now). With the Ink bar's Flat on, a stroke stays flat at its camera (read into nothing, no "In 3D:" reading);
 * the top bar's Draw and the 3D window's own Ink (the key strip's Ink) both lie a stroke on the faces (Niulang D0220).
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5820 npx playwright test -c niulang/playwright.config.ts --workers=1 b35-t9-flat-draw.spec.ts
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
const item = "e2e-t9-flat";
const plane = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });

let ben: Call;
const marks = async () => {
  const out: Mark[] = [];
  for (const s of ((await ben.call("kb.ink.list", {})) as { spaces: { space: string }[] }).spaces) if (s.space.startsWith(`view:${item}@`)) out.push(...((await ben.call("kb.ink.get", { space: s.space })) as { ink: Mark[] }).ink);
  return out;
};
const kinds = async () => (await marks()).flatMap((m) => (m.world ?? []).map((w) => w.kind));

test.beforeEach(async () => {
  ben = await session();
});
// What this spec changes: the item's 3D view ink.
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

test("Flat makes a flat stroke over the 3D window; the 3D window's own Ink still lies on the faces", async ({ page }) => {
  test.setTimeout(180_000);
  const rect = { plane: plane(0), elements: [
    { id: "b", type: "line", from: [-30, -20], to: [30, -20] }, { id: "r", type: "line", from: [30, -20], to: [30, 20] },
    { id: "t", type: "line", from: [30, 20], to: [-30, 20] }, { id: "l", type: "line", from: [-30, 20], to: [-30, -20] },
  ] };
  await ben.call("niulang.feature.add", { item, itemTitle: "E2E t9 plate", feature: { feature: "pad", title: "Plate", sketch: rect, length: 10 } });
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  for (let i = 0; i < 2; i++) {
    await page.waitForTimeout(400);
    await page.evaluate(() => (window as unknown as { niulangTest: T }).niulangTest.setCamera({ position: [40, -70, 90], target: [0, 0, 5], up: [0, 0, 1] }));
  }
  const wavy: V3[] = Array.from({ length: 16 }, (_, i) => [-22 + (44 * i) / 15, -12 + 2 * Math.sin(i / 2), 10]);

  // The top bar's Draw with Flat on: a wavy line on the top face is kept flat at this camera.
  await page.getByRole("button", { name: "Draw", exact: true }).click();
  await page.getByRole("toolbar", { name: "Ink" }).getByRole("button", { name: /^Flat/ }).click();
  await stroke(page, wavy);
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["flat"]);
  await expect(page.getByTestId("ink-read")).toHaveCount(0);
  if (process.env.ZHINU_SHOTS) await page.screenshot({ path: `${process.env.ZHINU_SHOTS}/t9-niulang-flat.png` });
  await page.keyboard.press("d");
  await expect(page.locator(".uink[data-drawing=on]")).toHaveCount(0);

  // The 3D window's own Ink (key strip): on the face, as before.
  await inkOnFaces(page);
  await stroke(page, wavy.map(([x, y, z]) => [x, y + 20, z] as V3));
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["flat", "surface"]);
  await expect(page.getByTestId("ink-read")).toContainText("drawn on the part");
  await page.keyboard.press("d");
  await expect(page.locator(".uink[data-drawing=on]")).toHaveCount(0);
});
