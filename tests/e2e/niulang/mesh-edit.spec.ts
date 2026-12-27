/**
 * Cutting into an imported mesh by hand (batch 43 m1, Niulang 0247), with the tools an exact body has: an STL brought in,
 * a sketch on its top face, "Cut" in the sketcher. The mesh is cut, its history shows, and the view draws the pocket.
 * M1_SHOTS=<folder> keeps a picture. Run: cd tests/e2e && NIULANG_E2E_PORT=6047 npx playwright test -c niulang/playwright.config.ts --workers=1 mesh-edit.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Ses = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const ben = () => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never) as unknown as Promise<Ses>;
type V3 = [number, number, number];
type Hook = { project(p: number[]): { x: number; y: number }; setCamera(c: unknown): void };
const hook = (page: Page, f: "project" | "setCamera", x: unknown) => page.evaluate(([k, a]) => (window as unknown as { niulangTest: Record<string, (v: unknown) => unknown> }).niulangTest[k as string]!(a), [f, x] as const) as Promise<ReturnType<Hook["project"]>>;

/** A 40 × 20 × 5 plate as a binary STL. */
function plate(): Buffer {
  const p = (i: number): V3 => [i & 1 ? 40 : 0, i & 2 ? 20 : 0, i & 4 ? 5 : 0];
  const tris = ([[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]] as const).flatMap(([a, b, c, d]) => [[p(a), p(b), p(c)], [p(a), p(c), p(d)]]);
  const b = Buffer.alloc(84 + 50 * tris.length);
  b.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.forEach((v, j) => v.forEach((x, k) => b.writeFloatLE(x, 84 + 50 * i + 12 + 12 * j + 4 * k))));
  return b;
}

test("a pocket cut into an imported STL from the sketcher", async ({ page }) => {
  test.setTimeout(240_000);
  const c = await ben();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const p = (await c.call("niulang.step.import", { file: "Got plate.stl", data: plate().toString("base64"), unit: "mm" })) as { item: string; body: string };
  const { faces } = (await c.call("niulang.body.faces", { body: p.body })) as { faces: { face: number; at: V3; dir?: V3 }[] };
  const ref = (await c.call("niulang.ref.name", { body: p.body, name: "Top", faces: [faces.find((f) => (f.dir?.[2] ?? 0) > 0.99)!.face] })) as { id: string };
  // The sketch on that face (its middle is the origin): 20 × 10.
  await c.call("niulang.sketch.edit", { sketch: `${p.item}-window`, item: p.item, title: "Window", support: { kind: "face", ref: ref.id }, ops: [{ op: "box", from: [-10, -5], to: [10, 5] }] });
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${p.item}`);
  await page.getByTestId("sketch-home").filter({ hasText: "Window" }).click();
  const side = page.getByTestId("sketcher");
  await side.getByLabel("Pad length (mm)").fill("2");
  await side.getByRole("button", { name: "Cut", exact: true }).click();
  await side.getByRole("button", { name: "Cut in", exact: true }).click();
  await expect(side.getByTestId("sketch-pad")).toContainText("volume 3600.0", { timeout: 60_000 });
  await page.getByRole("tab", { name: "3D" }).click();
  await expect(page.locator(".nl-feat", { hasText: "Pocket 1" })).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(page.locator(".nl-feat", { hasText: "Imported STL" })).toBeVisible();
  // The pocket's floor is a face of its own in the view: 2 mm down.
  const box = (await page.getByTestId("viewer").boundingBox())!;
  // The view may still be turning back from the sketch: the camera is set until it stays where it was put.
  let at = { x: 0, y: 0 };
  await expect(async () => {
    await hook(page, "setCamera", { position: [55, -45, 60], target: [20, 10, 2], up: [0, 0, 1], fov: 35 });
    const put = await hook(page, "project", [20, 10, 3]);
    await page.waitForTimeout(500);
    at = await hook(page, "project", [20, 10, 3]);
    expect(at).toEqual(put);
  }).toPass({ timeout: 20_000 });
  if (process.env.M1_SHOTS) await page.screenshot({ path: `${process.env.M1_SHOTS}/pocket-in-an-stl.png` });
  await page.mouse.move(box.x + at.x, box.y + at.y);
  await page.mouse.click(box.x + at.x, box.y + at.y);
  await expect(page.getByTestId("face-card")).toContainText("Pocket 1 end face", { timeout: 30_000 });
  if (process.env.M1_SHOTS) await page.screenshot({ path: `${process.env.M1_SHOTS}/pocket-floor-picked.png` });
  // What needs an exact shape is greyed there, with the reason (it was offered, then refused by the server).
  const strip = page.getByTestId("key-strip");
  for (const w of ["Push/pull", "Move faces", "Delete face", "Fillet"]) await expect(strip.locator("button").filter({ hasText: new RegExp(`^${w}`) })).toBeDisabled();
  expect(errors).toEqual([]);
  c.close();
});
