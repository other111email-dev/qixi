/**
 * Make exact by hand (batch 43 m2, Niulang 0248): an imported STL's right-click menu, the row that says how close the
 * exact shape is before it is kept, the exact body beside the mesh; and a mesh that can't be, its areas coloured.
 * M2_SHOTS=<folder> keeps pictures. Run: cd tests/e2e && NIULANG_E2E_PORT=6048 npx playwright test -c niulang/playwright.config.ts --workers=1 mesh-exact.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { plateWithHole, stlBinary, type Tri, turnedShape } from "../../../packages/step/src/testing/meshes.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Ses = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const ben = () => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never) as unknown as Promise<Ses>;
const hook = (page: Page, f: string, x?: unknown) => page.evaluate(([k, a]) => (window as unknown as { niulangTest: Record<string, (v: unknown) => unknown> }).niulangTest[k as string]!(a), [f, x] as const) as Promise<never>;
const shot = async (page: Page, name: string) => { if (process.env.M2_SHOTS) await page.screenshot({ path: `${process.env.M2_SHOTS}/${name}.png` }); };

async function open(page: Page, c: Ses, name: string, tris: Tri[], camera: unknown, at: number[], theme = "light") {
  const p = (await c.call("niulang.step.import", { file: `${name}.stl`, another: true, data: Buffer.from(stlBinary(tris)).toString("base64"), unit: "mm" })) as { item: string; body: string };
  await page.addInitScript((t) => localStorage.setItem("niulang.theme", t), theme);
  await page.goto(`/?item=${p.item}`);
  await expect(page.getByTestId("viewer")).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!(window as unknown as { niulangTest?: unknown }).niulangTest), { timeout: 30_000 }).toBe(true);
  await page.waitForTimeout(1000);
  await hook(page, "setCamera", camera);
  await page.waitForTimeout(500);
  const box = (await page.getByTestId("viewer").boundingBox())!, q = (await hook(page, "project", at)) as { x: number; y: number };
  await page.mouse.click(box.x + q.x, box.y + q.y, { button: "right" });
  await page.getByTestId("face-menu").getByRole("menuitem", { name: "Make exact…" }).click();
  return p;
}

test("a mesh made exact from its right-click menu: shown first, then kept beside the mesh", async ({ page }) => {
  test.setTimeout(240_000);
  const c = await ben(), errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const p = await open(page, c, "Exact plate", plateWithHole(40, 5, 3.99, 48), { position: [50, -60, 70], target: [0, 0, 2], up: [0, 0, 1], fov: 35 }, [13, -8, 5]);
  const row = page.getByTestId("exact-form");
  await expect(row.getByTestId("exact-words")).toContainText(/6 flat, 1 round faces\. At most .* mm from the mesh/, { timeout: 60_000 });
  await expect(page.getByTestId("viewer").locator("[data-before='1']").or(page.locator("[data-before='1']")).first()).toBeAttached();
  await shot(page, "make-exact-row");
  const bodies = async () => ((await c.call("niulang.item.get", { item: p.item })) as { bodies: unknown[] }).bodies.length;
  expect(await bodies()).toBe(1);
  await row.getByRole("button", { name: /^Keep/ }).click();
  await expect(row).toHaveCount(0, { timeout: 60_000 });
  expect(await bodies()).toBe(2);
  await page.getByRole("button", { name: "Show the features" }).click(); // folded while the cell had one entry
  await expect(page.locator(".nl-feat", { hasText: "Made exact from" })).toBeVisible({ timeout: 30_000 });
  // The two are one part: its card says which is counted.
  await page.getByTestId("item-header").click();
  await expect(page.getByTestId("mass-left").first()).toContainText(/The mesh .* is left out: .* was made from it/, { timeout: 30_000 });
  await shot(page, "made-exact");
  expect(errors).toEqual([]);
  c.close();
});

test("a sculpted mesh is refused, its areas coloured, nothing kept", async ({ page }) => {
  test.setTimeout(240_000);
  const c = await ben();
  const egg = turnedShape(Array.from({ length: 25 }, (_, i) => [i === 0 || i === 24 ? 0 : 10 * Math.sin((i * Math.PI) / 24), -15 * Math.cos((i * Math.PI) / 24)] as [number, number]), 48);
  const p = await open(page, c, "Egg", egg, { position: [60, -60, 20], target: [0, 0, 0], up: [0, 0, 1], fov: 35 }, [7.07, -7.07, 0]);
  const row = page.getByTestId("exact-form");
  await expect(row.getByTestId("exact-words")).toContainText("can't be made exact", { timeout: 60_000 });
  await expect(row.getByTestId("exact-words")).toContainText("Nothing was made");
  await expect(row.getByRole("button", { name: /^Keep/ })).toHaveCount(0);
  await expect.poll(() => hook(page, "litFaces", "fail") as Promise<number>).toBeGreaterThan(0);
  await shot(page, "not-recognised");
  await page.keyboard.press("Escape");
  await expect(row).toHaveCount(0);
  expect(((await c.call("niulang.item.get", { item: p.item })) as { bodies: unknown[] }).bodies.length).toBe(1);
  c.close();
});

test("a bar of 16 flat sides: said before it is kept; the row fits a narrow, dark window; Cancel leaves nothing (rm2)", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 760, height: 700 });
  const c = await ben();
  const p = await open(page, c, "Sixteen", turnedShape([[10, 0], [10, 100]], 16), { position: [150, -150, 90], target: [0, 0, 50], up: [0, 0, 1], fov: 35 }, [7, -7, 50], "dark");
  const row = page.getByTestId("exact-form");
  await expect(row.getByTestId("exact-words")).toContainText("only 16 flat sides a turn", { timeout: 60_000 });
  await shot(page, "few-sides-narrow-dark");
  for (const b of await row.getByRole("button").all()) { const q = (await b.boundingBox())!; expect(q.x).toBeGreaterThanOrEqual(0); expect(q.x + q.width).toBeLessThanOrEqual(760); }
  await expect(page.locator("[data-before='1']").first()).toBeAttached();
  await row.getByRole("button", { name: "Cancel" }).click();
  await expect(row).toHaveCount(0);
  await expect(page.locator("[data-before='1']")).toHaveCount(0);
  expect(((await c.call("niulang.item.get", { item: p.item })) as { bodies: unknown[] }).bodies.length).toBe(1);
  c.close();
});

test("a round end that runs smoothly into its shaft isn't recognised: its share is said and it is coloured before it is kept, and named on the body after (batch 45 E, Niulang 0256)", async ({ page }) => {
  test.setTimeout(240_000);
  const c = await ben();
  const rim = Array.from({ length: 7 }, (_, i): [number, number] => [8.5 + 1.5 * Math.cos((i * Math.PI) / 12), 18.5 + 1.5 * Math.sin((i * Math.PI) / 12)]);
  const p = await open(page, c, "Rounded", turnedShape([[10, 0], ...rim], 48), { position: [45, -45, 50], target: [0, 0, 10], up: [0, 0, 1], fov: 35 }, [7.07, -7.07, 8]);
  const row = page.getByTestId("exact-form");
  await expect(row.getByTestId("exact-words")).toContainText(/2 flat, 1 round faces\. \d+ % of the surface isn't exact: it stays as \d+ flat triangles, marked on the part\. At most/, { timeout: 60_000 });
  await expect(page.locator("[data-before='1']").first()).toBeAttached();
  await shot(page, "kept-before");
  await row.getByRole("button", { name: /^Keep/ }).click();
  await expect(row).toHaveCount(0, { timeout: 60_000 });
  await page.getByRole("button", { name: "Show the features" }).click();
  await page.locator(".nl-feat", { hasText: "Made exact from" }).click();
  await expect(page.getByTestId("exact-kept")).toContainText(/% of the surface, kept as \d+ flat triangles/, { timeout: 30_000 });
  await expect(page.getByText(/Kept as triangles split into/)).toHaveCount(0); // named as many faces from the start: nothing split it
  await expect.poll(() => hook(page, "litFaces", "picked") as Promise<number>).toBeGreaterThan(10);
  await shot(page, "kept-after");
  expect(((await c.call("niulang.item.get", { item: p.item })) as { bodies: unknown[] }).bodies.length).toBe(2);
  c.close();
});
