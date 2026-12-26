/**
 * Steady heat by hand (batch 46 item 11, Niulang 0261): from the part's card, heat a face, cool the others by air, Run,
 * read hottest, coldest and the balance, see the colours. Needs Gmsh and CalculiX (without: set up only). B11_SHOTS=<folder> keeps pictures.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6146 npx playwright test -c niulang/playwright.config.ts --workers=1 b46-11-heat.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { ensureInWorkspace } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Ses = { call(m: string, p: unknown): Promise<never>; close(): void };
const hook = (page: Page, f: string, x?: unknown) => page.evaluate(([k, a]) => (window as unknown as { niulangTest: Record<string, (v: unknown) => unknown> }).niulangTest[k as string]!(a), [f, x] as const) as Promise<never>;
const shot = async (page: Page, name: string) => { if (process.env.B11_SHOTS) await page.screenshot({ path: `${process.env.B11_SHOTS}/${name}.png` }); };
let c: Ses;
test.beforeEach(async () => { c = (await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never)) as unknown as Ses; });
test.afterEach(async () => { await c.call("niulang.strength.stop", {}).catch(() => undefined); c.close(); });

for (const theme of ["light", "dark"]) test(`heat a face, cool the rest by air, run it (${theme})`, async ({ page }) => {
  test.setTimeout(400_000);
  const item = `sink-${theme}`, errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const line = (id: string, from: number[], to: number[]) => ({ id, type: "line", from, to });
  const sketch = { title: "Bar", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [line("a", [0, 0], [60, 0]), line("b", [60, 0], [60, 15]), line("c", [60, 15], [0, 15]), line("d", [0, 15], [0, 0])] };
  await c.call("niulang.feature.add", { item, itemTitle: "Bar", feature: { feature: "pad", sketch, length: 4 } });
  await c.call("niulang.params.set", { item, material: "steel" });
  await page.addInitScript((t) => localStorage.setItem("niulang.theme", t), theme);
  await page.goto(`/?item=${item}`);
  await expect.poll(() => page.evaluate(() => !!(window as unknown as { niulangTest?: unknown }).niulangTest), { timeout: 30_000 }).toBe(true);
  await expect.poll(async () => Number(await page.getByTestId("viewer").getAttribute("data-loaded"))).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await page.getByTestId("item-header").click();
  await page.getByTestId("strength-link").getByRole("button", { name: "Temperatures…" }).click();
  const form = page.getByTestId("heat-form");
  // Steel's conductivity isn't known here, and nothing is filled in; the usual cooling is explained, not typed.
  await expect(form.getByTestId("heat-material")).toContainText("conductivity not known here", { timeout: 30_000 });
  await expect(form.getByTestId("heat-air-ranges")).toContainText("Incropera");
  await expect(form.getByRole("textbox", { name: "Cooling by air (W/(m²·K))" })).toHaveValue("");
  await form.getByRole("button", { name: "Its values…" }).click();
  await form.getByRole("textbox", { name: "Thermal conductivity (W/(m·K))" }).fill("45");
  await form.getByRole("textbox", { name: "Where the value is from" }).fill("made up for this test");
  await form.getByTestId("heat-value").getByRole("button", { name: "Save" }).click();
  await expect(form.getByTestId("heat-material")).toContainText("conducts 45 W/(m·K)");
  // Its left end, heated.
  await hook(page, "setCamera", { position: [-40, -15, 25], target: [0, 7.5, 2], up: [0, 0, 1], fov: 35 }); // near: it is only 4 mm high
  await page.waitForTimeout(300);
  const box = (await page.getByTestId("viewer").boundingBox())!, q = (await hook(page, "project", [0, 7.5, 2])) as { x: number; y: number };
  await page.mouse.click(box.x + q.x, box.y + q.y);
  await expect(form.getByTestId("heat-add")).toContainText("1 face picked");
  await form.getByRole("textbox", { name: "Heat (W)" }).fill("3");
  await form.getByRole("button", { name: "Heat the face" }).click();
  await expect(form.locator("[data-strength=heat-1]")).toContainText("3 W of heat");
  await hook(page, "setCamera", { position: [-60, -90, 80], target: [30, 7.5, 2], up: [0, 0, 1], fov: 35 });
  if (!(await form.getByTestId("heat-missing").count())) await expect(form.getByTestId("heat-blocked")).toContainText("nothing takes the heat away");
  await form.getByRole("textbox", { name: "Cooling by air (W/(m²·K))" }).fill("30");
  await form.getByRole("textbox", { name: "The air's temperature (°C)" }).fill("25");
  await form.getByRole("button", { name: "Cool every other face" }).click();
  await expect(form.locator("[data-strength=air-1]")).toContainText("every other face: air at 25 °C, 30 W/(m²·K)");
  await shot(page, `heat-set-up-${theme}`);
  if (await form.getByTestId("heat-missing").count()) return;
  await form.getByRole("button", { name: "Run", exact: true }).click();
  const said = form.getByTestId("heat-result");
  await expect(said).toContainText(/Hottest: [\d.]+ °C at \(0, .*Coldest: [\d.]+ °C at \(60, /, { timeout: 300_000 });
  await expect(said).toContainText(/Heat in: 3 W .* Heat out: 3 W/);
  await expect(page.locator("[data-strength=heat]")).toBeAttached();
  await expect(said.getByTestId("heat-scale")).toContainText("°C");
  await page.waitForTimeout(300);
  await shot(page, `heat-result-${theme}`);
  await c.call("niulang.heat.set", { item, change: { id: "heat-1", watts: 6 } });
  await expect(said).toHaveAttribute("data-stale", "1", { timeout: 15_000 });
  await said.getByRole("button", { name: "Part", exact: true }).click();
  await expect(page.locator("[data-strength=heat]")).toHaveCount(0);
  // How it warms up: from what cools it, or from a temperature typed here, which stays when the tick goes off and on.
  const tick = form.getByTestId("heat-time"), from = form.getByRole("textbox", { name: "Temperature it starts at (°C)" }), time = async () => ((await c.call("niulang.heat.get", { item })) as { setup: { time?: object } }).setup.time;
  await expect(from).toHaveCount(0);
  await tick.click();
  await expect(from).toHaveAttribute("placeholder", "25");
  await from.fill("31.5");
  await from.press("Enter");
  await expect.poll(time).toEqual({ start: 31.5 });
  await shot(page, `heat-time-${theme}`);
  await tick.click();
  await expect.poll(time).toBeUndefined();
  await tick.click();
  await expect.poll(time).toEqual({ start: 31.5 });
  await from.fill("");
  await from.press("Enter");
  await expect.poll(time).toEqual({});
  await form.getByRole("button", { name: "Strength", exact: true }).click();
  await expect(page.getByTestId("strength-form")).toBeVisible();
  expect(errors).toEqual([]);
});

test("the temperature a part starts at is that part's own, also when its tick goes off and on", async ({ page }) => {
  const line = (id: string, from: number[], to: number[]) => ({ id, type: "line", from, to });
  for (const item of ["warm-one", "warm-two"]) {
    await c.call("niulang.feature.add", { item, itemTitle: item, feature: { feature: "pad", length: 4, sketch: { title: "Bar", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [line("a", [0, 0], [60, 0]), line("b", [60, 0], [60, 15]), line("c", [60, 15], [0, 15]), line("d", [0, 15], [0, 0])] } } });
    await c.call("niulang.params.set", { item, material: "aluminium" });
  }
  const time = async (item: string) => ((await c.call("niulang.heat.get", { item })) as { setup: { time?: object } }).setup.time;
  const form = page.getByTestId("heat-form"), tick = form.getByTestId("heat-time"), from = form.getByRole("textbox", { name: "Temperature it starts at (°C)" });
  const open = async (item: string) => {
    await expect(page.getByTestId("item-header")).toHaveAttribute("data-cell", item, { timeout: 30_000 });
    await expect.poll(async () => Number(await page.getByTestId("viewer").getAttribute("data-loaded"))).toBeGreaterThan(0);
    await page.getByTestId("item-header").click();
    await page.getByTestId("strength-link").getByRole("button", { name: "Temperatures…" }).click();
    await expect(tick).toBeVisible({ timeout: 30_000 });
  };
  await page.goto("/?item=warm-one");
  await open("warm-one");
  await tick.click();
  await from.fill("31.5");
  await from.press("Enter");
  await expect.poll(() => time("warm-one")).toEqual({ start: 31.5 });
  await tick.click();
  await expect.poll(() => time("warm-one")).toBeUndefined();
  // Without loading the page anew, or nothing would be remembered anyway.
  await page.evaluate(() => { (window as unknown as { same: boolean }).same = true; });
  await (await ensureInWorkspace(page, "warm-two")).click();
  await open("warm-two");
  await tick.click();
  await expect.poll(() => time("warm-two")).toEqual({});
  await expect(from).toHaveValue("");
  await (await ensureInWorkspace(page, "warm-one")).click();
  await open("warm-one");
  await tick.click();
  await expect.poll(() => time("warm-one")).toEqual({ start: 31.5 });
  expect(await page.evaluate(() => (window as unknown as { same?: boolean }).same)).toBe(true);
});
