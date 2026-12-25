/**
 * Can it be made? by hand (batch 44 n1, Niulang 0250): on the part's card, 3D printing, JLC3DP's limits, Check: the thin
 * lid is found and lit in 3D, its fix is one button, and the answer after it is clean; then CNC milling, one side only,
 * and the hole from the side is out of reach. A change to the part drops the answer. The part is this spec's own; how it
 * is made and its size are put back in afterEach.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6120 npx playwright test -c niulang/playwright.config.ts --workers=1 b44-n1-make.spec.ts
 * Screenshots: NIULANG_SHOTS=<dir>.
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const item = "e2e-b44-n1";
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
async function on<T>(f: (c: Call) => Promise<T>): Promise<T> {
  const c = (await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never)) as unknown as Call;
  try { return await f(c); } finally { c.close(); }
}
const box = (x: number, y: number, w: number, h: number) => ([[x, y], [x + w, y], [x + w, y + h], [x, y + h]] as const).map((a, i, l) => ({ id: `s${i}`, type: "line", from: a, to: l[(i + 1) % 4] }));
const flat = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
const shot = async (page: Page, name: string) => { if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/${name}.png` }); };
let sheet = "";

test.beforeAll(async () => {
  await on(async (c) => {
    const add = async (feature: object) => ((await c.call("niulang.feature.add", { item, itemTitle: "Make check part", feature })) as { changed: string[] }).changed[0]!;
    await add({ feature: "pad", title: "Block", sketch: { title: "Block outline", plane: flat(0), elements: box(0, 0, 30, 30) }, length: 14 });
    sheet = await add({ feature: "pad", title: "Tab", sketch: { title: "Tab outline", plane: flat(0), elements: box(29, 0, 21, 30) }, length: 0.8 });
    await add({ feature: "pocket", title: "Side hole", type: "through-all", sketch: { title: "Side hole outline", plane: { origin: [0, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] }, elements: [{ id: "c", type: "circle", center: [15, 7], radius: 2 }] } });
  });
});
test.afterEach(async () => {
  await on(async (c) => {
    await c.call("niulang.params.set", { item, making: null, material: null }).catch(() => undefined);
    await c.call("niulang.feature.edit", { feature: sheet, set: { length: 0.8 } });
  });
});

for (const theme of ["light", "dark"] as const) test(`Niulang: can it be made, by hand (${theme})`, async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript((t) => localStorage.setItem("niulang.theme", t), theme);
  await page.goto(`/?item=${item}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.evaluate(() => (window as unknown as { niulangTest: { setCamera(c: unknown): void } }).niulangTest.setCamera({ position: [95, -75, 70], target: [24, 14, 4], up: [0, 0, 1], fov: 40 }));
  const make = page.getByTestId("make");
  await page.getByTestId("item-header").click(); // the part's card
  await expect(make).toBeVisible();
  await expect(page.getByTestId("make-check")).toHaveCount(0); // nothing to check by yet
  await make.getByRole("button", { name: "3D printing" }).click();
  await make.getByLabel("Whose limits").selectOption("jlc3dp-fdm");
  await expect(make.getByLabel("Whose limits")).toHaveValue("jlc3dp-fdm");
  // As drawn the side hole's roof hangs over nothing; stood on its end (+Y up) only the thin tab is left.
  await make.getByRole("button", { name: "+Y", exact: true }).click();
  await expect(make.getByRole("button", { name: "+Y", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("make-check").click();
  const found = make.locator(".nl-finding");
  await expect(found).toHaveCount(1, { timeout: 60_000 });
  await expect(found).toContainText("A wall 0.8 mm thick");
  await expect(make.getByTestId("make-not")).toContainText("no limit set");
  await expect(make.getByTestId("make-source").getByRole("link").first()).toHaveAttribute("href", /^https:\/\/jlc3dp\.com\//);
  await found.click();
  await expect(found).toHaveClass(/\bon\b/);
  // The card keeps only that finding, so its face can be seen; Show all brings the rest back (batch 44 fx3).
  const card = page.getByTestId("item-card");
  await expect(make.getByTestId("make-source")).toHaveCount(0);
  await expect(card.getByTestId("strength-link")).toHaveCount(0);
  const small = (await card.boundingBox())!.height;
  await make.getByTestId("make-all").click();
  await expect(make.getByTestId("make-source")).toBeVisible();
  expect((await card.boundingBox())!.height).toBeGreaterThan(small + 100);
  await found.click();
  await make.scrollIntoViewIfNeeded();
  await shot(page, `printing-${theme}`);
  // The fix is the pad's own length; the check runs again by itself.
  await page.getByTestId("make-fix").click();
  await expect(page.getByTestId("make-status")).toContainText("Nothing found", { timeout: 60_000 });
  await expect(found).toHaveCount(0);
  // Another change: the answer no longer holds.
  await on((c) => c.call("niulang.feature.edit", { feature: sheet, set: { length: 1.5 } }));
  await expect(page.getByTestId("make-report")).toHaveCount(0, { timeout: 30_000 });
  // Milling: from every side it is reached; only from above and below the hole isn't.
  await make.getByRole("button", { name: "CNC milling" }).click();
  await make.getByLabel("Whose limits").selectOption("jlccnc-cnc-milling");
  for (const d of ["+X", "−X", "+Y", "−Y"]) {
    await make.getByRole("button", { name: d, exact: true }).click();
    await expect(make.getByRole("button", { name: d, exact: true })).toHaveAttribute("aria-pressed", "false");
  }
  await page.getByTestId("make-check").click();
  await expect(make.locator("[data-check=reach]").first()).toContainText("No cutter reaches", { timeout: 60_000 });
  await expect(make.getByTestId("make-not").filter({ hasText: "set the part's material" })).toHaveCount(1);
  await shot(page, `milling-${theme}`);
});

test("Niulang: quick choices all stay, however slow the save", async ({ page }) => {
  await page.goto(`/?item=${item}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  const make = page.getByTestId("make");
  await page.getByTestId("item-header").click();
  await make.getByRole("button", { name: "CNC milling" }).click();
  await expect(make.getByLabel("Whose limits")).toBeVisible();
  // All in one go, faster than any save can answer: the maker, two sides off, Check.
  await make.evaluate(async (el) => {
    const pick = el.querySelector<HTMLSelectElement>('[aria-label="Whose limits"]')!;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(pick, "jlccnc-cnc-milling");
    pick.dispatchEvent(new Event("change", { bubbles: true }));
    for (const d of ["+X", "+Y"]) {
      await Promise.resolve();
      [...el.querySelectorAll("button")].find((b) => b.textContent === d)!.click();
    }
    await Promise.resolve();
    el.querySelector<HTMLButtonElement>('[data-testid="make-check"]')!.click();
  });
  await expect(page.getByTestId("make-report")).toBeVisible({ timeout: 60_000 });
  await expect(make.getByLabel("Whose limits")).toHaveValue("jlccnc-cnc-milling");
  for (const [d, on] of [["+X", "false"], ["+Y", "false"], ["\u2212X", "true"], ["+Z", "true"]] as const) await expect(make.getByRole("button", { name: d, exact: true })).toHaveAttribute("aria-pressed", on);
  await on((c) => c.call("niulang.make.get", { item }).then((g) => {
    const m = (g as { making?: { technology?: string; sides?: unknown[] } }).making;
    expect(m?.technology).toBe("jlccnc-cnc-milling");
    expect(m?.sides).toHaveLength(4);
  }));
});
