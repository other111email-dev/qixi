/**
 * Natural frequencies by hand (batch 46 item 11, Niulang 0261): from the part's card, hold a face, Run, read the list,
 * see a shape swing, stop it, compare with a motor's speed; still at once where the computer asks for less motion. The
 * runs need Gmsh and CalculiX (skipped without). B11_SHOTS=<folder> keeps pictures.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6146 npx playwright test -c niulang/playwright.config.ts --workers=1 b46-11-vibration.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Ses = { call(m: string, p: unknown): Promise<never>; close(): void };
const ben = () => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never) as unknown as Promise<Ses>;
const hook = (page: Page, f: string, x?: unknown) => page.evaluate(([k, a]) => (window as unknown as { niulangTest: Record<string, (v: unknown) => unknown> }).niulangTest[k as string]!(a), [f, x] as const) as Promise<never>;
const shot = async (page: Page, name: string) => { if (process.env.B11_SHOTS) await page.screenshot({ path: `${process.env.B11_SHOTS}/${name}.png` }); };
let c: Ses;
test.beforeEach(async () => { c = await ben(); });
test.afterEach(async () => { await c.call("niulang.strength.stop", {}).catch(() => undefined); c.close(); });

/** A sheet of aluminium standing on its short side, 60 × 20 × 3 mm. */
async function blade(item: string) {
  const line = (id: string, from: number[], to: number[]) => ({ id, type: "line", from, to });
  const sketch = { title: "Blade", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [line("a", [0, 0], [20, 0]), line("b", [20, 0], [20, 3]), line("c", [20, 3], [0, 3]), line("d", [0, 3], [0, 0])] };
  await c.call("niulang.feature.add", { item, itemTitle: "Blade", feature: { feature: "pad", sketch, length: 60 } });
  await c.call("niulang.params.set", { item, material: "aluminium" });
}
async function open(page: Page, item: string, theme = "light") {
  await page.addInitScript((t) => localStorage.setItem("niulang.theme", t), theme);
  await page.goto(`/?item=${item}`);
  await expect.poll(() => page.evaluate(() => !!(window as unknown as { niulangTest?: unknown }).niulangTest), { timeout: 30_000 }).toBe(true);
  await expect.poll(async () => Number(await page.getByTestId("viewer").getAttribute("data-loaded"))).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await page.getByTestId("item-header").click();
  await page.getByTestId("strength-link").getByRole("button", { name: "Natural frequencies…" }).click();
  await expect(page.getByTestId("vibration-material")).toContainText("stiffness", { timeout: 30_000 }); // the first call finds the programs
  return page.getByTestId("vibration-form");
}
const camera = (page: Page, position: number[], target = [10, 1.5, 30]) => hook(page, "setCamera", { position, target, up: [0, 0, 1], fov: 35 });
const picture = (page: Page) => page.getByTestId("viewer").locator("canvas.viewer").screenshot();

for (const theme of ["light", "dark"]) test(`hold a face, run it, see a shape swing (${theme})`, async ({ page }) => {
  test.setTimeout(400_000);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const item = `blade-${theme}`, errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await blade(item);
  const form = await open(page, item, theme);
  await expect(form).toContainText("Nothing holds it, so it is taken as floating free");
  // Its foot, held.
  await camera(page, [35, -30, -50], [10, 1.5, 0]); // near, in the middle: it is only 3 mm wide
  await page.waitForTimeout(300);
  const box = (await page.getByTestId("viewer").boundingBox())!, q = (await hook(page, "project", [10, 1.5, 0])) as { x: number; y: number };
  await page.mouse.click(box.x + q.x, box.y + q.y);
  await expect(form.getByTestId("vibration-setup")).toContainText("1 face picked");
  await form.getByRole("button", { name: "Hold still" }).click();
  await expect(form.locator("[data-strength=hold-1]")).toContainText("held still");
  await camera(page, [90, -110, 60]);
  await shot(page, `vibration-set-up-${theme}`);
  if (await form.getByTestId("vibration-missing").count()) return; // no programs: said, and set up all the same
  await form.getByRole("button", { name: "Run", exact: true }).click();
  await expect(form.getByTestId("vibration-running")).toContainText(/mesh|answer|Starting/);
  const said = form.getByTestId("vibration-result");
  await expect(said).toContainText(/1: [\d.]+ Hz, moves along Y, most at/, { timeout: 300_000 });
  await expect(said).toContainText("Struck and let go, the part rings at these frequencies");
  await expect(said).toContainText("drawn much larger and slower than it is");
  await expect(said).not.toContainText("a minute:"); // no speed is compared until one is given
  // The first shape swings by itself; stopped, it stands still.
  await expect(page.locator("[data-swing='1']")).toBeAttached();
  const one = await picture(page);
  await page.waitForTimeout(700);
  expect((await picture(page)).equals(one)).toBe(false);
  await said.getByRole("button", { name: "Stop moving" }).click();
  await expect(page.locator("[data-swing='1']")).toHaveCount(0);
  await page.waitForTimeout(200);
  const still = await picture(page);
  await page.waitForTimeout(700);
  expect((await picture(page)).equals(still)).toBe(true);
  await shot(page, `vibration-shape-1-${theme}`);
  await said.getByRole("button", { name: /^Shape 3,/ }).click();
  await page.waitForTimeout(300);
  await shot(page, `vibration-shape-3-${theme}`);
  await said.getByRole("textbox", { name: "Speed (turns a minute)" }).fill("12000");
  await said.getByRole("textbox", { name: "What turns" }).fill("the fan");
  await said.getByRole("textbox", { name: "What turns" }).press("Enter");
  await expect(said).toContainText(/the fan, 12000 turns a minute: something out of balance on it pushes 200 Hz, once a turn\. Of those worked out it builds up most at frequency 1/);
  await shot(page, `vibration-speed-${theme}`);
  // The part again, then the other study and back: the same held face.
  await said.getByRole("button", { name: "Part", exact: true }).click();
  await expect(page.locator("[data-strength=move]")).toHaveCount(0);
  await form.getByRole("button", { name: "Strength", exact: true }).click();
  await expect(page.getByTestId("strength-form").locator("[data-strength=hold-1]")).toContainText("held still");
  await page.getByTestId("strength-form").getByRole("button", { name: "Vibration", exact: true }).click();
  await expect(said).toContainText("Hz");
  await c.call("niulang.params.set", { item, material: "steel" });
  await expect(said).toHaveAttribute("data-stale", "1", { timeout: 15_000 });
  await expect(said).toContainText("OUT OF DATE");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("less motion asked for: the shape stands still until it is told to move; Stop", async ({ page }) => {
  test.setTimeout(300_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await blade("blade-still");
  const form = await open(page, "blade-still");
  if (await form.getByTestId("vibration-missing").count()) return;
  await form.getByRole("button", { name: "Run", exact: true }).click();
  await form.getByTestId("vibration-running").getByRole("button", { name: "Stop" }).click();
  await expect(form.getByTestId("vibration-ended")).toContainText("The last run was stopped.", { timeout: 30_000 });
  await form.getByRole("button", { name: "Run", exact: true }).click();
  const said = form.getByTestId("vibration-result");
  await expect(said).toContainText("Left out, because nothing springs back: the 6 motions of the whole body", { timeout: 200_000 });
  await expect(page.locator("[data-strength=move]")).toBeAttached();
  await expect(page.locator("[data-swing='1']")).toHaveCount(0);
  await said.getByRole("button", { name: "Move it" }).click();
  await expect(page.locator("[data-swing='1']")).toBeAttached();
});
