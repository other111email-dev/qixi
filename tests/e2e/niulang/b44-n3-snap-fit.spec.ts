/**
 * A snap fit by hand (batch 44 n3, Niulang 0252): find a command → Snap fit, the two faces by name (the closed lid hides
 * both), the sizes, Enter; both halves are made, one card shows the numbers and the estimate, and a change on it moves both.
 * The part is this spec's own; the snap fit is taken out in afterEach.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6125 npx playwright test -c niulang/playwright.config.ts --workers=1 b44-n3-snap-fit.spec.ts
 * Screenshots: NIULANG_SHOTS=<dir>.
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const item = "e2e-b44-n3";
type Tree = { features: { feature: { id: string; feature: string; length?: number; through?: boolean }; status: { status: string } }[] };
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
async function on<T>(f: (c: Call) => Promise<T>): Promise<T> {
  const c = (await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never)) as unknown as Call;
  try { return await f(c); } finally { c.close(); }
}
const box = (x: number, y: number, w: number, h: number) => ([[x, y], [x + w, y], [x + w, y + h], [x, y + h]] as const).map((a, i, l) => ({ id: `s${i}`, type: "line", from: a, to: l[(i + 1) % 4] }));
const flat = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
const shot = async (page: Page, name: string) => { if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/${name}.png` }); };
let lid = "", base = "";
const half = async (body: string, kind: string) => (await on((c) => c.call("niulang.body.get", { body })) as Tree).features.find((f) => f.feature.feature === kind);

test.beforeAll(async () => {
  await on(async (c) => {
    const add = async (feature: object, more: object = {}) => (await c.call("niulang.feature.add", { item, itemTitle: "Case", feature, ...more })) as { body: { id: string } };
    base = (await add({ feature: "pad", title: "Box", sketch: { title: "Box outline", plane: flat(0), elements: box(0, 0, 40, 30) }, length: 20 })).body.id;
    await add({ feature: "pocket", title: "Hollow", sketch: { title: "Hollow outline", plane: flat(20), elements: box(2, 2, 36, 26) }, length: 18 });
    lid = (await add({ feature: "pad", title: "Lid", sketch: { title: "Lid outline", plane: flat(20), elements: box(0, 0, 40, 30) }, length: 2 }, { newBody: true })).body.id;
    await c.call("niulang.params.set", { item, material: "pc" });
  });
});
test.afterEach(async () => {
  const clip = await half(lid, "snap-clip");
  if (clip) await on((c) => c.call("niulang.feature.delete", { feature: clip.feature.id }));
});

for (const theme of ["light", "dark"] as const) test(`Niulang: a snap fit, by hand (${theme})`, async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript((t) => localStorage.setItem("niulang.theme", t), theme);
  await page.goto(`/?item=${item}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.evaluate(() => (window as unknown as { niulangTest: { setCamera(c: unknown): void } }).niulangTest.setCamera({ position: [100, -70, -45], target: [20, 15, 12], up: [0, 0, 1], fov: 40 }));
  await page.getByTestId("viewer").click({ position: { x: 8, y: 8 } });
  await page.keyboard.press("Shift+?");
  const index = page.getByRole("dialog", { name: "Hotkeys" });
  await index.getByLabel("Type what you want").fill("snap fit");
  await index.locator('[role="option"]', { hasText: "Snap fit: a clip on one body" }).first().click();
  const form = page.getByTestId("feature-form");
  await expect(form).toHaveAttribute("data-kind", "snap");
  const choose = async (label: string, want: RegExp) => {
    const box = form.getByLabel(label), names = await box.locator("option").allTextContents();
    await box.selectOption({ label: names.find((x) => want.test(x))! });
  };
  const names = await form.getByLabel("Clip on").locator("option").allTextContents();
  expect(names.length, names.join(" | ")).toBeGreaterThan(8);
  await choose("Clip on", /Lid.*start/i);
  await choose("Hooks into", /Hollow.*s3/i);
  for (const [k, v] of [["Length (mm)", 12], ["Thickness (mm)", 1.2], ["Width (mm)", 6], ["Hook depth (mm)", 1], ["Gap (mm)", 0.2], ["Lead-in angle (°)", 30]] as const) await form.getByLabel(k, { exact: true }).fill(String(v));
  await expect(page.getByTestId("snap-says")).toContainText("about 1 % strain");
  await expect(page.getByTestId("snap-says")).toContainText("Polycarbonate allows 4 %");
  await expect(form.getByLabel("Along the wall (mm)", { exact: true })).toHaveValue("15");
  await shot(page, `form-${theme}`);
  await form.getByRole("button", { name: /^Snap fit/ }).click();
  await expect(form).toHaveCount(0, { timeout: 60_000 });
  const card = page.getByTestId("feature-details");
  await expect(card.getByTestId("snap-estimate")).toContainText("about 1 % of 4 % allowed once");
  await expect(card.getByTestId("snap-problem")).toHaveCount(0);
  await expect(card.getByTestId("snap-pair")).toContainText("Snap catch");
  for (const [b, k] of [[lid, "snap-clip"], [base, "snap-catch"]] as const) expect((await half(b, k))?.status.status).toBe("ok");
  await card.getByTestId("snap-estimate").scrollIntoViewIfNeeded();
  await shot(page, `card-${theme}`);
  // A shorter clip strains more; the catch goes right through.
  await card.getByLabel("length", { exact: true }).fill("6");
  await card.getByLabel("length", { exact: true }).press("Enter");
  await expect(card.getByTestId("snap-estimate")).toHaveAttribute("data-verdict", "once", { timeout: 60_000 });
  await card.getByRole("button", { name: "Through it" }).click();
  await expect(card.getByRole("button", { name: "Through it" })).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
  expect((await half(base, "snap-catch"))?.feature.through).toBe(true);
  expect((await half(lid, "snap-clip"))?.feature.length).toBe(6);
  await shot(page, `through-${theme}`);
});
