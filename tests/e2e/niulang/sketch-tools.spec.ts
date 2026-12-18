/**
 * Batch 20 item B (Niulang D0159, D0161, D0162): trim and text in the sketcher, by the keys. A box with a line sticking
 * out of it (made through the commands) is opened; T, then a click on the piece outside: it is cut back to the box's
 * edge and held on it. W, a click, "Hi" at 5 mm, Enter: the text's outline is drawn and stored; undo-free, one command
 * each. The strip shows the new tools with their keys, and Offset / Mirror / Pattern when something is selected.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5322 npx playwright test -c niulang/playwright.config.ts --workers=1 sketch-tools.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Client = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const ben = () => connectSession<never>(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never) as unknown as Promise<Client>;
const item = "e2e-sketch-tools";
type Got = { sketch: { elements: { id: string; type: string; from?: number[]; to?: number[]; text?: string }[]; texts: { id: string; text: string; size: number }[]; constraints: { type: string; refs: string[] }[] } };

/** The page position of a sketch point (mm), from the canvas' view (data-scale, data-cx, data-cy). */
async function at(page: Page, [x, y]: [number, number]): Promise<[number, number]> {
  const svg = page.getByTestId("sketcher").locator("svg");
  const box = (await svg.boundingBox())!;
  const v = await svg.evaluate((el) => ({ s: Number(el.dataset.scale), cx: Number(el.dataset.cx), cy: Number(el.dataset.cy) }));
  return [box.x + box.width / 2 + (x - v.cx) * v.s, box.y + box.height / 2 - (y - v.cy) * v.s];
}
const click = async (page: Page, p: [number, number]) => { const [x, y] = await at(page, p); await page.mouse.click(x, y); };

test("Niulang sketcher: T trims a line back to the box, W writes text", async ({ page }) => {
  test.setTimeout(180_000);
  const c = await ben();
  // No night for the companion (as sheet-metal.spec.ts): after 23:00 her bedtime bubble sat over the canvas' clicks.
  await c.call("prefs.set", { prefs: { companion: { nightFrom: 0, nightTo: 0 } } });
  const sketch = `${item}-s`;
  await c.call("niulang.sketch.edit", { sketch, item, itemTitle: "E2E sketch tools", title: "Tools", ops: [
    { op: "box", from: [0, 0], to: [40, 20], id: "b", infer: false },
    { op: "add", infer: false, element: { id: "m", type: "line", from: [10, -10], to: [10, 30] } },
  ] });
  const get = async () => (await c.call("niulang.sketch.get", { sketch })) as Got;

  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await page.locator(".nl-sk-item", { hasText: "Tools" }).click();
  const sk = page.getByTestId("sketcher");
  await expect(sk).toBeVisible();
  // The sketch read (its box and line), not the empty view the sketcher shows until then: clicks are placed from the
  // view, and in a long run the empty one's fit "settled" first and the trim click landed on nothing.
  await expect(sk.getByRole("complementary", { name: "Sketch details" })).toContainText("5 lines", { timeout: 30_000 });
  await page.locator(".dv-groupview", { has: sk }).getByRole("button", { name: "Maximise" }).click();
  const strip = sk.getByLabel("Sketch keys");
  for (const w of ["Trim T", "Extend X", "Fillet R", "Chamfer H", "Ellipse E", "Text W"]) await expect(strip).toContainText(w);
  // Let the maximised view's fit settle before clicking by coordinates.
  const scale = () => sk.locator("svg").evaluate((el) => el.dataset.scale);
  await expect.poll(async () => { const a = await scale(); await page.waitForTimeout(300); return a === (await scale()); }, { timeout: 10_000 }).toBe(true);

  // T, then the piece of m above the box: cut back to the top edge (y = 20), held on it.
  await sk.locator(".nl-sketch-canvas").focus();
  await page.keyboard.press("t");
  await click(page, [10, 26]);
  await expect.poll(async () => (await get()).sketch.elements.find((e) => e.id === "m")?.to?.[1], { timeout: 30_000 }).toBe(20);
  expect((await get()).sketch.constraints.some((k) => k.type === "pointOn" && k.refs.join() === "m.end,b-top")).toBe(true);
  // The piece below: cut back to the bottom edge.
  await click(page, [10, -6]);
  await expect.poll(async () => (await get()).sketch.elements.find((e) => e.id === "m")?.from?.[1], { timeout: 30_000 }).toBe(0);

  // Select the line: Offset, Mirror and Pattern join the strip.
  await page.keyboard.press("Escape");
  await click(page, [10, 10]);
  for (const w of ["Offset O", "Mirror M", "Pattern N"]) await expect(strip).toContainText(w);
  await page.keyboard.press("Escape");

  // W, a click inside the box, the words and size typed in place.
  await page.keyboard.press("w");
  await click(page, [14, 6]);
  const ask = sk.getByTestId("sketch-text-ask");
  await expect(ask).toBeVisible();
  await ask.getByLabel("Text", { exact: true }).fill("Hi");
  await ask.getByLabel("Text size").fill("5");
  await ask.getByLabel("Text", { exact: true }).press("Enter");
  await expect.poll(async () => (await get()).sketch.texts.map((t) => `${t.text} ${t.size}`), { timeout: 30_000 }).toEqual(["Hi 5"]);
  const pieces = (await get()).sketch.elements.filter((e) => e.text === "t1");
  expect(pieces.length).toBeGreaterThan(10);
  await expect(sk.locator("svg [data-text=t1]")).toHaveCount(pieces.length);
  c.close();
});
