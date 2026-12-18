/**
 * Batch 22 item I (Niulang D0196): a sketch dimension bound to a parameter. A 40 × 30 plate sketch, padded 3 mm, and
 * the part's parameter `plate_w = 40 mm` (made through the commands). In the sketcher, the Width row's value is typed
 * as `plate_w`, Enter: the dimension is bound (stored as an expression, drawn "plate_w = 40"). Then one parameter
 * change (plate_w = 45 mm, as the agent's "make it 5 mm wider" does it) resizes the sketch on screen and the pad.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5490 npx playwright test -c niulang/playwright.config.ts --workers=1 sketch-params.spec.ts
 */
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

/** A line's ends, or a circle's centre, to 6 decimals (the solver stops within 1e-9 of exact). */
const r6 = (v: number) => +v.toFixed(6) + 0;
const ends = (e: unknown) => { const l = e as { from: number[]; to: number[] }; return [...l.from, ...l.to].map(r6); };
const centre = (e: unknown) => (e as { center: number[] }).center.map(r6);

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Client = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession<never>(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Client>;
const item = "e2e-sketch-params";
type Got = { sketch: { elements: { id: string; from?: number[]; to?: number[] }[]; constraints: { id: string; expr?: string; value?: number }[] } };
type Tree = { tree: { result?: { volume?: number } } };

test("Niulang sketcher: a dimension typed as a parameter's name is bound; changing the parameter resizes the sketch and the pad", async ({ page }) => {
  test.setTimeout(180_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const sketch = `${item}-s`;
  await ben.call("niulang.sketch.edit", { sketch, item, itemTitle: "E2E sketch parameters", title: "Plate", ops: [
    { op: "box", from: [0, 0], to: [40, 30], id: "b", infer: false },
    { op: "constrain", constraint: { type: "coincident", refs: ["b-bottom.start", "origin"] } },
    { op: "constrain", constraint: { id: "kw", type: "distanceX", refs: ["b-bottom.start", "b-bottom.end"], value: 40, name: "Width" } },
    { op: "constrain", constraint: { id: "kh", type: "distanceY", refs: ["b-right.start", "b-right.end"], value: 30, name: "Height" } },
  ] });
  await ben.call("niulang.feature.add", { item, feature: { feature: "pad", title: "Plate", sketch, length: 3 } });
  await ben.call("niulang.params.set", { item, set: { plate_w: "40 mm" } });
  const get = async () => (await ben.call("niulang.sketch.get", { sketch })) as Got;
  const volume = async () => ((await ben.call("niulang.body.get", { item })) as Tree).tree.result?.volume ?? 0;

  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  // The padded sketch sits under its pad in Items: unfold the pad, click the sketch.
  await page.getByRole("button", { name: "Unfold Plate" }).click();
  await page.getByTestId("sketch-nested").filter({ hasText: "Plate" }).click();
  const sk = page.getByTestId("sketcher");
  await expect(sk).toBeVisible();

  // The Width row: type the parameter's name, Enter.
  const width = sk.locator("[data-constraint=kw] input");
  await width.fill("plate_w");
  await width.press("Enter");
  await expect.poll(async () => (await get()).sketch.constraints.find((c) => c.id === "kw")?.expr, { timeout: 30_000 }).toBe("plate_w");
  await expect(sk.locator("[data-dim=kw] text")).toHaveText("plate_w = 40");
  await expect(width).toHaveValue("plate_w");

  // An unknown name is refused in words; the dimension stays as it was.
  const height = sk.locator("[data-constraint=kh] input");
  await height.fill("plate_q");
  await height.press("Enter");
  await expect(page.getByText(/"plate_q" isn't a parameter of this part/).first()).toBeVisible({ timeout: 30_000 });
  expect((await get()).sketch.constraints.find((c) => c.id === "kh")).toMatchObject({ value: 30 });

  // One parameter change: the sketch on screen and the pad follow.
  await ben.call("niulang.params.set", { item, set: { plate_w: "45 mm" } });
  await expect(sk.locator("[data-dim=kw] text")).toHaveText("plate_w = 45", { timeout: 30_000 });
  expect(ends((await get()).sketch.elements.find((e) => e.id === "b-right"))).toEqual([45, 0, 45, 30]);
  await expect.poll(volume, { timeout: 60_000 }).toBeCloseTo(45 * 30 * 3, 3);
  ben.close();
});
