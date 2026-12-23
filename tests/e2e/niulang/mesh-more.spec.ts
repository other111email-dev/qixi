/**
 * The rest of mesh editing by hand (batch 43 m1b, Niulang 0249): right-click an imported STL with a side open, Mend mesh says
 * what it found, a hole size closes it; then the whole body moved, and fewer triangles refused in words where none can go.
 * M1_SHOTS=<folder> keeps pictures. Run: cd tests/e2e && NIULANG_E2E_PORT=6047 npx playwright test -c niulang/playwright.config.ts --workers=1 mesh-more.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Ses = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const ben = () => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never) as unknown as Promise<Ses>;
type V3 = [number, number, number];
const hook = (page: Page, f: "project" | "setCamera", x: unknown) => page.evaluate(([k, a]) => (window as unknown as { niulangTest: Record<string, (v: unknown) => unknown> }).niulangTest[k as string]!(a), [f, x] as const) as Promise<{ x: number; y: number }>;

/** A 40 × 20 × 5 plate as a binary STL, one triangle of its floor missing. */
function broken(): Buffer {
  const p = (i: number): V3 => [i & 1 ? 40 : 0, i & 2 ? 20 : 0, i & 4 ? 5 : 0];
  const tris = ([[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]] as const).flatMap(([a, b, c, d]) => [[p(a), p(b), p(c)], [p(a), p(c), p(d)]]).slice(1);
  const b = Buffer.alloc(84 + 50 * tris.length);
  b.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.forEach((v, j) => v.forEach((x, k) => b.writeFloatLE(x, 84 + 50 * i + 12 + 12 * j + 4 * k))));
  return b;
}
const shot = async (page: Page, n: string) => { if (process.env.M1_SHOTS) await page.screenshot({ path: `${process.env.M1_SHOTS}/${n}.png` }); };

test("an open STL mended from the right-click menu, then moved whole", async ({ page }) => {
  test.setTimeout(240_000);
  const c = await ben();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const p = (await c.call("niulang.step.import", { file: "Open plate.stl", data: broken().toString("base64"), unit: "mm" })) as { item: string; body: string };
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${p.item}`);
  const viewer = page.getByTestId("viewer");
  await expect(viewer).toBeVisible({ timeout: 60_000 });
  await page.waitForFunction(() => !!(window as unknown as { niulangTest?: unknown }).niulangTest);
  await page.waitForTimeout(2000);
  await hook(page, "setCamera", { position: [55, -45, 60], target: [20, 10, 2], up: [0, 0, 1], fov: 35 });
  await page.waitForTimeout(500);
  const box = (await viewer.boundingBox())!, at = await hook(page, "project", [20, 10, 5]);
  await page.mouse.move(box.x + at.x, box.y + at.y);
  await page.mouse.click(box.x + at.x, box.y + at.y, { button: "right" });
  const menu = page.getByTestId("face-menu");
  await expect(menu.getByRole("menuitem", { name: "Fewer triangles…" })).toBeVisible();
  await shot(page, "mesh-menu");
  await menu.getByRole("menuitem", { name: "Mend mesh…" }).click();
  const form = page.getByTestId("feature-form");
  await expect(form).toHaveAttribute("data-kind", "mend");
  await expect(form.getByTestId("mesh-look")).toContainText("Still open: a hole 44.8 mm across", { timeout: 60_000 });
  await form.getByLabel("Fill holes up to (mm)").fill("44.8");
  await expect(form.getByTestId("mesh-look")).toContainText("It would then be closed.", { timeout: 60_000 });
  await shot(page, "mend-form");
  await form.getByRole("button", { name: "Mend mesh" }).click();
  const mend = page.locator(".nl-feat", { hasText: "Mend mesh" });
  await expect(mend).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await shot(page, "mended");
  // From the step's own menu: the whole body, 10 mm along x.
  await mend.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Whole body…" }).click();
  await expect(form).toHaveAttribute("data-kind", "body");
  await form.getByRole("button", { name: /^Move Enter/ }).click();
  await expect(page.locator(".nl-feat", { hasText: "Move body" })).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  const v = (await c.call("niulang.body.get", { body: p.body })) as { tree: { result: { volume: number; bbox: [V3, V3] } } };
  expect(v.tree.result.volume).toBeCloseTo(4000, 2);
  expect(v.tree.result.bbox[0][0]).toBeCloseTo(10, 3);
  await shot(page, "moved");
  expect(errors).toEqual([]);
  c.close();
});
