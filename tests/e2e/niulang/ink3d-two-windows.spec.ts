/**
 * 3D ink with two 3D windows (batch 26 review of N6 with N3, Niulang 0222): each window reads its own cell's new ink
 * into the model, whichever window was opened last, and after the other closes; two windows on the same cell each
 * draw on their own (their draw targets are keyed by window), and the ink followed after a change is written once.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5250 npx playwright test -c niulang/playwright.config.ts --workers=1 ink3d-two-windows.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { inkOnFaces } from "./ink-faces.ts";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Call>;
type V3 = [number, number, number];
type T = { project(p: V3): { x: number; y: number }; setCamera(c: unknown): void };
type World = { stroke: string; kind: string; points: number[][] };
type Mark = { id: string; space: { camera: { position: number[] } }; world?: World[] };
const win = (page: Page, slot: number) => page.locator(`[data-testid="view-window"][data-slot="${slot}"]`);
const plane = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
const rect = (w: number) => ({ plane: plane(0), elements: [
  { id: "b", type: "line", from: [-w, -20], to: [w, -20] }, { id: "r", type: "line", from: [w, -20], to: [w, 20] },
  { id: "t", type: "line", from: [w, 20], to: [-w, 20] }, { id: "l", type: "line", from: [-w, 20], to: [-w, -20] },
] });

/** Brings a window to the front (its test hooks become window.niulangTest) and sets its camera. */
async function front(page: Page, slot: number, position: V3) {
  await win(page, slot).getByTestId("cell-row").click();
  await expect(win(page, slot)).toHaveAttribute("data-front", "true");
  for (let i = 0; i < 2; i++) {
    await page.waitForTimeout(400);
    await page.evaluate((p) => (window as unknown as { niulangTest: T }).niulangTest.setCamera({ position: p, target: [0, 0, 5], up: [0, 0, 1] }), position);
  }
}
/** A short stroke along the top face (z = 10) in this window. */
async function drawOnTop(page: Page, slot: number) {
  const box = (await win(page, slot).getByTestId("viewer").boundingBox())!;
  const path: V3[] = Array.from({ length: 10 }, (_, i) => [-15 + 3 * i, -10, 10]);
  const ps = await page.evaluate((p) => p.map((q) => (window as unknown as { niulangTest: T }).niulangTest.project(q)), path);
  await page.mouse.move(box.x + ps[0]!.x, box.y + ps[0]!.y);
  await page.mouse.down();
  for (const p of ps.slice(1)) await page.mouse.move(box.x + p.x, box.y + p.y, { steps: 2 });
  await page.mouse.up();
}
// The 3D window's own Ink (Qixi Q0030): on the faces; off with D.
const draw = async (page: Page, on: boolean) => {
  if (on) return inkOnFaces(page);
  await page.keyboard.press("d");
  await expect(page.locator(".uink[data-drawing=on]")).toHaveCount(0);
};

test("3D ink: two 3D windows on two cells, and on the same cell (batch 26 review)", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1800, height: 900 });
  const ben = await session({ kind: "human", id: "Ben" });
  const A = "e2e-ink-two-a", B = "e2e-ink-two-b";
  const marks = async (item: string) => {
    const out: Mark[] = [];
    for (const s of ((await ben.call("kb.ink.list", {})) as { spaces: { space: string }[] }).spaces) if (s.space.startsWith(`view:${item}@`)) out.push(...((await ben.call("kb.ink.get", { space: s.space })) as { ink: Mark[] }).ink);
    return out;
  };
  const kinds = async (item: string) => (await marks(item)).map((m) => m.world?.[0]?.kind ?? "none");
  const clear = async () => {
    for (const item of [A, B]) for (const s of ((await ben.call("kb.ink.list", {})) as { spaces: { space: string }[] }).spaces) if (s.space.startsWith(`view:${item}@`)) await ben.call("kb.ink.remove", { space: s.space, ids: ((await ben.call("kb.ink.get", { space: s.space })) as { ink: { id: string }[] }).ink.map((i) => i.id) });
  };
  try {
    await ben.call("niulang.feature.add", { item: A, itemTitle: "Ink two windows plate", feature: { feature: "pad", title: "Plate", sketch: rect(30), length: 10 } });
    await ben.call("niulang.feature.add", { item: B, itemTitle: "Ink two windows lid", feature: { feature: "pad", title: "Lid", sketch: rect(25), length: 10 } });
    await clear();
    await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
    await page.goto(`/?item=${A}`);
    await expect(win(page, 0)).toHaveAttribute("data-cell", A, { timeout: 30_000 });
    await expect(win(page, 0).getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

    // 1. A second 3D window on B (mounted last): ink drawn in the first window, on A, is still read into A's model.
    await page.getByTestId("new-3d").click();
    await page.keyboard.type("ink two windows lid");
    await page.keyboard.press("Enter");
    await expect(win(page, 1)).toHaveAttribute("data-cell", B);
    await expect(win(page, 1).getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
    await front(page, 0, [30, -60, 110]);
    await draw(page, true);
    await drawOnTop(page, 0);
    await expect.poll(() => kinds(A), { timeout: 15_000 }).toEqual(["surface"]);
    // ... and B's in the second window into B's.
    await draw(page, false);
    await front(page, 1, [30, -60, 110]);
    await draw(page, true);
    await drawOnTop(page, 1);
    await expect.poll(() => kinds(B), { timeout: 15_000 }).toEqual(["surface"]);
    await draw(page, false);
    // Closing the second window leaves the first one's reader.
    await page.locator(".dv-groupview").filter({ has: win(page, 1) }).getByRole("button", { name: "Close", exact: true }).click();
    await expect(win(page, 1)).toHaveCount(0);
    await front(page, 0, [-40, -60, 110]);
    await draw(page, true);
    await drawOnTop(page, 0);
    await expect.poll(() => kinds(A), { timeout: 15_000 }).toEqual(["surface", "surface"]);
    await draw(page, false);

    // 2. Two windows on the same cell: each draws on its own (at its own camera), both read into the model.
    await page.getByTestId("new-3d").click();
    await page.keyboard.type("ink two windows plate");
    await page.keyboard.press("Enter");
    await expect(win(page, 1)).toHaveAttribute("data-cell", A);
    await expect(win(page, 1).getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
    await front(page, 1, [60, 40, 110]);
    await draw(page, true);
    await drawOnTop(page, 1);
    await expect.poll(async () => (await marks(A)).length, { timeout: 15_000 }).toBe(3);
    await draw(page, false);
    const third = (await marks(A)).find((m) => m.space.camera.position[0]! > 0 && m.space.camera.position[1]! > 0)!;
    expect(third, "drawn at window 1's own camera").toBeTruthy();
    expect(third.world?.[0]?.kind).toBe("surface");
    await front(page, 0, [-40, 60, 110]);
    await draw(page, true);
    await drawOnTop(page, 0);
    await expect.poll(async () => (await marks(A)).length, { timeout: 15_000 }).toBe(4);
    await draw(page, false);
    expect((await marks(A)).find((m) => m.space.camera.position[0]! < 0 && m.space.camera.position[1]! > 0)?.world?.[0]?.kind).toBe("surface");
    // Esc in one window doesn't reach into the other's drawing (each its own target): both windows still show A.
    await page.keyboard.press("Escape");
    await expect(win(page, 0)).toHaveAttribute("data-cell", A);
    await expect(win(page, 1)).toHaveAttribute("data-cell", A);

    // The plate gets thicker: the ink follows the top face, written back (once: same marks, same ids).
    const ids = (await marks(A)).map((m) => m.id).sort();
    await ben.call("niulang.feature.edit", { feature: `${A}-pad-1`, set: { length: 14 } });
    await expect.poll(async () => (await marks(A)).every((m) => m.world?.[0]?.points.every((p) => Math.abs(p[2]! - 14) < 0.01)), { timeout: 30_000 }).toBe(true);
    expect((await marks(A)).map((m) => m.id).sort()).toEqual(ids);
  } finally {
    await clear();
    ben.close();
  }
});
