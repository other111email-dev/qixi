/**
 * Strength simulation by hand (batch 44 n2, Niulang 0251): from the part's card, hold a face, push another, Run, read
 * the answer and see it in colour; out of date after a change; Stop. The runs need Gmsh and CalculiX (skipped without).
 * N2_SHOTS=<folder> keeps pictures. Run: cd tests/e2e && NIULANG_E2E_PORT=6130 npx playwright test -c niulang/playwright.config.ts --workers=1 b44-n2-strength.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Ses = { call(m: string, p: unknown): Promise<never>; close(): void };
const ben = () => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never) as unknown as Promise<Ses>;
const hook = (page: Page, f: string, x?: unknown) => page.evaluate(([k, a]) => (window as unknown as { niulangTest: Record<string, (v: unknown) => unknown> }).niulangTest[k as string]!(a), [f, x] as const) as Promise<never>;
const shot = async (page: Page, name: string) => { if (process.env.N2_SHOTS) await page.screenshot({ path: `${process.env.N2_SHOTS}/${name}.png` }); };
let c: Ses;
test.beforeEach(async () => { c = await ben(); });
test.afterEach(async () => { await c.call("niulang.strength.stop", {}).catch(() => undefined); c.close(); });

/** An L with a rounded inside corner, 60 × 60 × 20 mm. */
async function bracket(item: string, r = 3) {
  const line = (id: string, from: number[], to: number[]) => ({ id, type: "line", from, to });
  const sketch = { title: "Bracket", plane: { origin: [0, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] }, elements: [
    line("a", [0, 0], [60, 0]), line("b", [60, 0], [60, 6]), line("c", [60, 6], [6 + r, 6]),
    { id: "r", type: "arc", from: [6 + r, 6], to: [6, 6 + r], center: [6 + r, 6 + r], ccw: false },
    line("d", [6, 6 + r], [6, 60]), line("e", [6, 60], [0, 60]), line("f", [0, 60], [0, 0]),
  ] };
  await c.call("niulang.feature.add", { item, itemTitle: "Bracket", feature: { feature: "pad", sketch, length: 20 } });
  await c.call("niulang.params.set", { item, material: "aluminium" });
}
async function open(page: Page, item: string, theme = "light") {
  await page.addInitScript((t) => localStorage.setItem("niulang.theme", t), theme);
  await page.goto(`/?item=${item}`);
  await expect.poll(() => page.evaluate(() => !!(window as unknown as { niulangTest?: unknown }).niulangTest), { timeout: 30_000 }).toBe(true);
  await expect.poll(async () => Number(await page.getByTestId("viewer").getAttribute("data-loaded"))).toBeGreaterThan(0);
  await page.waitForTimeout(500);
}
const click = async (page: Page, at: number[]) => {
  const box = (await page.getByTestId("viewer").boundingBox())!, q = (await hook(page, "project", at)) as { x: number; y: number };
  await page.mouse.click(box.x + q.x, box.y + q.y);
};
const camera = (page: Page, position: number[]) => hook(page, "setCamera", { position, target: [30, -10, 25], up: [0, 0, 1], fov: 35 });

for (const theme of ["light", "dark"]) test(`hold a face, push another, run it and see it in colour (${theme})`, async ({ page }) => {
  test.setTimeout(400_000);
  const item = `bracket-${theme}`, errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await bracket(item);
  await open(page, item, theme);
  await page.getByTestId("item-header").click();
  await page.getByTestId("strength-link").getByRole("button", { name: "Simulate…" }).click();
  const form = page.getByTestId("strength-form");
  await expect(form.getByTestId("strength-blocked").or(form.getByTestId("strength-missing"))).toContainText(/nothing holds it|Gmsh/, { timeout: 30_000 }); // the first call finds the programs
  // The part's card steps aside while faces are picked, and so does the clicked face's (batch 44 fx3).
  await expect(page.getByTestId("item-card")).toHaveCount(0);
  // The back, held; the shelf's top, pushed on.
  await camera(page, [-120, -110, 90]);
  await page.waitForTimeout(300);
  await click(page, [0, -10, 30]);
  await expect(form.getByTestId("strength-add")).toContainText("1 face picked");
  await form.getByRole("button", { name: "Hold still" }).click();
  await expect(form.locator("[data-strength=hold-1]")).toContainText("held still");
  await expect(page.getByTestId("face-card")).toHaveCount(0);
  await camera(page, [150, -120, 110]);
  await page.waitForTimeout(300);
  await click(page, [40, -10, 6]);
  await expect(form.getByTestId("strength-add")).toContainText("1 face picked");
  await form.getByRole("textbox", { name: "Force (N)" }).fill("100");
  await form.getByRole("button", { name: "Add force" }).click();
  // Into the top is down.
  await expect(form.locator("[data-strength=load-1]")).toContainText("100 N, (0, 0, -100)");
  await expect(page.locator("[data-load-arrows='1']")).toBeAttached();
  await shot(page, `set-up-${theme}`);
  if (await form.getByTestId("strength-missing").count()) return; // no programs: said, and set up all the same
  await form.getByRole("button", { name: "Run", exact: true }).click();
  await expect(form.getByTestId("strength-running")).toContainText(/mesh|answer|Starting/);
  await shot(page, `running-${theme}`);
  const said = form.getByTestId("strength-result");
  await expect(said).toContainText("An estimate, not a proof the part is safe.", { timeout: 300_000 });
  await expect(said).toContainText(/Largest stress.*: [\d.]+ MPa/);
  await expect(said).toContainText(/Safety factor: \d/);
  await expect(page.locator("[data-strength=stress]")).toBeAttached();
  await expect(said.getByTestId("strength-scale")).toContainText("MPa");
  await page.waitForTimeout(300);
  await shot(page, `stress-${theme}`);
  await said.getByRole("button", { name: "Movement" }).click();
  await expect(said.getByTestId("strength-scale")).toContainText(/mm · drawn [\d,]+ times larger/);
  await expect(page.getByTestId("face-card")).toHaveCount(0); // out of the part's way
  await page.waitForTimeout(300);
  await shot(page, `movement-${theme}`);
  // Another material: marked out of date, there and in words.
  await c.call("niulang.params.set", { item, material: "steel" });
  await expect(said).toHaveAttribute("data-stale", "1", { timeout: 15_000 });
  await expect(said).toContainText("OUT OF DATE");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(page.locator("[data-strength=move]")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Stop, and what is refused, by hand", async ({ page }) => {
  test.setTimeout(200_000);
  await bracket("bracket-stop");
  await open(page, "bracket-stop");
  await page.getByTestId("item-header").click();
  await page.getByTestId("strength-link").getByRole("button", { name: "Simulate…" }).click();
  const form = page.getByTestId("strength-form");
  await expect(form.getByTestId("strength-material")).toContainText("stiffness", { timeout: 30_000 }); // run alone, this is the call that finds the programs
  await expect(form.getByRole("button", { name: "Hold still" })).toBeDisabled();
  // The card is aside: back when the simulation is closed, by its button or by Esc, and there meanwhile when asked for.
  const card = page.getByTestId("item-card");
  await expect(card).toHaveCount(0);
  await form.getByRole("button", { name: "Close", exact: true }).click();
  await expect(card).toBeVisible();
  await page.getByTestId("strength-link").getByRole("button", { name: "Simulate…" }).click();
  await expect(card).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(card).toBeVisible();
  await page.getByTestId("strength-link").getByRole("button", { name: "Simulate…" }).click();
  await page.getByTestId("item-header").click();
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(card).toHaveCount(0);
  await expect(form).toBeVisible();
  // The material's values, given by hand, with where they are from.
  await form.getByRole("button", { name: "Its values…" }).click();
  await form.getByRole("textbox", { name: "Yield strength (MPa)" }).fill("200");
  await form.getByRole("textbox", { name: "Where the values are from" }).fill("made up for this test");
  await form.getByTestId("strength-values").getByRole("button", { name: "Save" }).click();
  await expect(form.getByTestId("strength-material")).toContainText("yield strength 200 MPa");
  await expect(form.getByTestId("strength-material")).toHaveAttribute("title", /made up for this test/);
  if (await form.getByTestId("strength-missing").count()) return;
  const { faces } = (await c.call("niulang.body.faces", { body: "bracket-stop-body" })) as { faces: { face: number; at: number[] }[] };
  const nearest = (p: number[]) => faces.reduce((x, y) => (Math.hypot(...y.at.map((v, k) => v - p[k]!)) < Math.hypot(...x.at.map((v, k) => v - p[k]!)) ? y : x)).face;
  await c.call("niulang.strength.set", { item: "bracket-stop", hold: { faces: [nearest([0, -10, 30])] }, load: { faces: [nearest([60, -10, 3])], force: [0, 0, -100] } });
  await expect(form.locator("[data-strength=load-1]")).toBeVisible({ timeout: 15_000 }); // set elsewhere: shown here
  // The mesh size (fx2): automatic says which; a wrong one is refused; one just typed counts when Run is clicked.
  const size = form.getByRole("textbox", { name: "Mesh size (mm)" });
  const setSize = async () => ((await c.call("niulang.strength.get", { item: "bracket-stop" })) as { setup: { size?: number } }).setup.size;
  await expect(size).toHaveAttribute("placeholder", /^auto [\d.]+$/);
  await expect(form.getByTestId("strength-most")).toContainText(/Takes at most .*30 min/);
  await size.fill("-2");
  await size.press("Enter");
  await expect(page.getByText(/mesh size is a number of mm, larger than 0/)).toBeVisible();
  await size.fill("1.5");
  await form.getByRole("button", { name: "Run", exact: true }).click();
  await form.getByTestId("strength-running").getByRole("button", { name: "Stop" }).click();
  await expect(form.getByTestId("strength-ended")).toContainText("The last run was stopped.", { timeout: 30_000 });
  await expect(form.getByRole("button", { name: "Run", exact: true })).toBeEnabled();
  expect(await setSize()).toBe(1.5);
  await expect(size).toHaveValue("1.5");
  await size.fill("");
  await size.press("Enter");
  await expect.poll(setSize).toBeUndefined();
  await expect(size).toHaveAttribute("placeholder", /^auto/);
});
