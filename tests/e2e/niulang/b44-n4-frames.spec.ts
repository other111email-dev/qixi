/**
 * A frame by hand (batch 44 n4, Niulang 0254): the table's top sketch selected in the Workspace, find a command → Frame, the
 * legs' sketches added, Enter: eight bars and their cut list on the card; another corner changes the list.
 * The part is this spec's own; its frames are taken out in afterEach.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6135 npx playwright test -c niulang/playwright.config.ts --workers=1 b44-n4-frames.spec.ts
 * Screenshots: NIULANG_SHOTS=<dir>.
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const item = "e2e-b44-n4";
type Tree = { features: { feature: { id: string; feature: string }; status: { status: string } }[] };
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
async function on<T>(f: (c: Call) => Promise<T>): Promise<T> {
  const c = (await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never)) as unknown as Call;
  try { return await f(c); } finally { c.close(); }
}
const line = (id: string, from: number[], to: number[]) => ({ id, type: "line", from, to });
const shot = async (page: Page, name: string) => { if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/${name}.png` }); };
const frames = () => on(async (c) => {
  const { bodies } = (await c.call("niulang.item.get", { item })) as { bodies: { body: { id: string } }[] };
  const trees = await Promise.all(bodies.map((b) => c.call("niulang.body.get", { body: b.body.id }) as Promise<Tree>));
  return trees.flatMap((t) => t.features).filter((f) => f.feature.feature === "frame");
});

test.beforeAll(async () => {
  await on(async (c) => {
    // A failed test starts a new worker, and this again: the part is there already.
    if (((await c.call("niulang.items.list", {})) as { id: string }[]).some((x) => x.id === item)) return;
    const draw = (id: string, title: string, support: object, lines: object[]) => c.call("niulang.sketch.edit", { sketch: `${item}-${id}`, item, itemTitle: "Table", title, support, ops: lines.map((element) => ({ op: "add", element, infer: false })) });
    await draw("top", "Table top", { kind: "datum", plane: "XY", offset: 700 }, [line("front", [0, 0], [1000, 0]), line("right", [1000, 0], [1000, 600]), line("back", [1000, 600], [0, 600]), line("left", [0, 600], [0, 0])]);
    // The XZ plane looks along −Y: 600 behind it is an offset of −600.
    for (const [id, title, offset] of [["front", "Front legs", 0], ["rear", "Back legs", -600]] as const) await draw(id, title, { kind: "datum", plane: "XZ", offset }, [line("l", [0, 0], [0, 700]), line("r", [1000, 0], [1000, 700])]);
  });
});
test.afterEach(async () => {
  for (const f of await frames()) await on((c) => c.call("niulang.feature.delete", { feature: f.feature.id }));
});

for (const theme of ["light", "dark"] as const) test(`Niulang: a table frame, by hand (${theme})`, async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript((t) => localStorage.setItem("niulang.theme", t), theme);
  await page.goto(`/?item=${item}`);
  // A part whose body has no feature yet (the first test's, taken out) opens with the list folded.
  const list = page.getByRole("button", { name: "Show the features" }), top = page.getByText("Table top", { exact: true }).first();
  await expect(list.or(top).first()).toBeVisible({ timeout: 60_000 });
  if (await list.isVisible()) await list.click();
  await page.getByText("Table top", { exact: true }).first().click({ timeout: 60_000 });
  await page.keyboard.press("Shift+?");
  const index = page.getByRole("dialog", { name: "Hotkeys" });
  await index.getByLabel("Type what you want").fill("frame");
  await index.locator('[role="option"]', { hasText: "Frame: bars of one profile" }).first().click();
  const form = page.getByTestId("feature-form");
  await expect(form).toHaveAttribute("data-kind", "frame");
  await form.getByLabel("Also along").selectOption({ label: "Front legs" });
  await form.getByLabel("And along").selectOption({ label: "Back legs" });
  await expect(form.getByLabel("Size (mm)", { exact: true })).toHaveValue("40x40x2.6");
  await shot(page, `form-${theme}`);
  await form.getByRole("button", { name: /^Frame/ }).click();
  await expect(form).toHaveCount(0, { timeout: 60_000 });
  const card = page.getByTestId("feature-details"), cuts = card.getByTestId("frame-cuts").locator("tbody tr");
  await expect(cuts).toHaveText([/2\s*1040 mm\s*45° \/ 45°/, /4\s*680 mm\s*square/, /2\s*640 mm\s*45° \/ 45°/]);
  await expect(card).toContainText("8 bars, 6.08 m in all");
  expect((await frames()).map((f) => f.status.status)).toEqual(["ok"]);
  await expect(page.getByTestId("feature-pane")).not.toContainText("split into"); // mitred ends lie on each other: still one face each
  await page.evaluate(() => (window as unknown as { niulangTest: { setCamera(c: unknown): void } }).niulangTest.setCamera({ position: [2300, -1900, 1500], target: [500, 300, 330], up: [0, 0, 1], fov: 40 }));
  await card.getByTestId("frame-cuts").scrollIntoViewIfNeeded();
  await shot(page, `card-${theme}`);
  await card.getByRole("button", { name: "Butted" }).click();
  await expect(cuts).toHaveText([/2\s*1040 mm\s*square/, /4\s*680 mm\s*square/, /2\s*560 mm\s*square/], { timeout: 60_000 });
  const file = page.waitForEvent("download");
  await card.getByRole("button", { name: "Save as CSV" }).click();
  expect((await file).suggestedFilename()).toBe(`${item}-parts.csv`);
  // A T-slot's drawn webs are simplified: the card says where its mass comes from, and shows no number of the drawn shape.
  await card.getByLabel("Profile", { exact: true }).selectOption({ label: "T-slot aluminium" });
  await expect(card).toContainText("5.6 cm² published. Webs and corners are drawn simplified: mass comes from the published area.", { timeout: 60_000 });
  await expect(card).not.toContainText("cm² drawn");
});
