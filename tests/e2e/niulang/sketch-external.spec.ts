/**
 * Batch 16 item 8 (Niulang D0093–D0095): three holes on one shared midline. A midline sketch and a holes sketch are
 * made through the command API; in the sketcher the person uses the midline (External geometry → Use from a
 * sketch), it draws dashed in its own colour and is listed with where it comes from; the holes are put on it; the
 * midline moves and the holes follow on screen; one pocket cuts all three.
 * Run (the coordinator, at night): cd tests/e2e && NIULANG_E2E_PORT=5270 npx playwright test -c niulang/playwright.config.ts --workers=1 sketch-external.spec.ts
 */
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Client = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const ben = () => connectSession<never>(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never) as unknown as Promise<Client>;
const item = "e2e-ext-pick";

test("Niulang: a sketch uses another sketch's midline; the holes follow it; one pocket cuts three holes", async ({ page }) => {
  test.setTimeout(150_000);
  const c = await ben();
  await c.call("niulang.feature.add", { item, itemTitle: "E2E floss pick", feature: { feature: "pad", title: "Plate", length: 4, sketch: { plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
    { id: "b", type: "line", from: [0, 0], to: [60, 0] }, { id: "r", type: "line", from: [60, 0], to: [60, 20] },
    { id: "t", type: "line", from: [60, 20], to: [0, 20] }, { id: "l", type: "line", from: [0, 20], to: [0, 0] },
  ] } } });
  await c.call("niulang.sketch.edit", { sketch: `${item}-mid`, item, title: "Midline", ops: [
    { op: "add", infer: false, element: { id: "m", type: "line", from: [0, 10], to: [60, 10], construction: true } },
    { op: "constrain", constraint: { type: "horizontal", refs: ["m"] } },
    { op: "constrain", constraint: { type: "distanceX", refs: ["origin", "m.start"], value: 0 } },
    { op: "constrain", constraint: { id: "off", type: "distanceY", refs: ["origin", "m.start"], value: 10 } },
    { op: "constrain", constraint: { type: "distance", refs: ["m"], value: 60 } },
  ] });
  await c.call("niulang.sketch.edit", { sketch: `${item}-holes`, item, title: "Lightening holes", ops: [1, 2, 3].flatMap((i) => [
    { op: "add", infer: false, element: { id: `c${i}`, type: "circle", center: [15 * i, 12], radius: 2 } },
    { op: "constrain", constraint: { type: "diameter", refs: [`c${i}`], value: 4 } },
    { op: "constrain", constraint: { type: "distanceX", refs: ["origin", `c${i}.center`], value: 15 * i } },
  ]) });

  await page.goto(`/?item=${item}`);
  await page.locator(".nl-sk-item", { hasText: "Lightening holes" }).click();
  const sk = page.getByTestId("sketcher");
  await expect(sk).toBeVisible();
  await expect(page.getByTestId("sketch-badge")).toHaveText("3 free");

  // External geometry → Use from a sketch: the midline's line.
  const use = sk.getByLabel("Use an element of another sketch");
  await use.focus();
  await expect(use.locator("option", { hasText: "m (line, construction)" })).toHaveCount(1);
  await use.selectOption({ label: "m (line, construction)" });
  const ext = sk.locator("svg [data-external=x1]");
  await expect(ext).toHaveClass(/\bext\b/);
  await expect(sk.locator("[data-external-row=x1]")).toContainText("x1 line, from m of Midline");
  // Dashed in the palette's third accent, not the sketch's own colour.
  expect(await ext.evaluate((e) => getComputedStyle(e).strokeDasharray)).not.toBe("none");

  // The holes on it (point on, through the command API), then the midline moves: on screen they follow.
  await c.call("niulang.sketch.edit", { sketch: `${item}-holes`, ops: [1, 2, 3].map((i) => ({ op: "constrain", constraint: { type: "pointOn", refs: [`c${i}.center`, "x1"] } })) });
  await expect(page.getByTestId("sketch-badge")).toHaveText("Fully constrained");
  const cy = () => sk.locator("svg circle[data-element=c2]").evaluate((e) => Number(e.getAttribute("cy")));
  const before = await cy();
  await c.call("niulang.sketch.edit", { sketch: `${item}-mid`, ops: [{ op: "set", constraint: "off", value: 13 }] });
  await expect.poll(cy, { timeout: 30_000 }).toBeLessThan(before - 1); // up on screen (y is down)

  // One pocket, three holes (the sketch is on the plate's bottom, so it cuts upward).
  const p = (await c.call("niulang.feature.add", { item, feature: { feature: "pocket", title: "Lightening holes", sketch: `${item}-holes`, type: "through-all", length: 0, reversed: true } })) as { tree: { result?: { volume?: number } } };
  expect(p.tree.result?.volume).toBeCloseTo(4800 - 3 * Math.PI * 4 * 4, 3);
  c.close();
});
