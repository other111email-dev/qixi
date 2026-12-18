/**
 * The review lens (batch 22 item B, Niulang D0192–D0194): after an agent changed the open part, Review (I) is on the
 * strip; I tints the faces its features made and says what it did; Shift+I shows the part as it was before; Esc goes
 * back, then leaves. An assembly whose last clash check by an agent found a clash opens with those parts lit red
 * and a line on the view. A person's own change ends the agent's run: Review leaves the strip.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5410 npx playwright test -c niulang/playwright.config.ts --workers=1 review-lens.spec.ts
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
// Taken out again after, so the other specs see the fixture as it was.
test.afterAll(() => {
  for (const id of ["e2e-rv-plate", "e2e-rv-a", "e2e-rv-b", "e2e-rv-pair"]) rmSync(join(root(), "projects", id), { recursive: true, force: true });
});
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Call>;
const rect = (title: string, w: number, h: number, at: [number, number] = [0, 0], z = 0): unknown => {
  const [x, y] = at;
  return { title, plane: { origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
    { id: "b", type: "line", from: [x, y], to: [x + w, y] }, { id: "r", type: "line", from: [x + w, y], to: [x + w, y + h] },
    { id: "t", type: "line", from: [x + w, y + h], to: [x, y + h] }, { id: "l", type: "line", from: [x, y + h], to: [x, y] },
  ] };
};
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
const strip = (page: Page) => page.getByTestId("key-strip");
const lit = (page: Page, tone: string) => page.evaluate((t) => (window as unknown as { niulangTest: { litFaces(t: string): number } }).niulangTest.litFaces(t), tone);

test("Review shows what the agent just did: faces tinted, before / after, Esc; a person's change ends it", async ({ page }) => {
  test.setTimeout(240_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const agent = await session({ kind: "agent", id: "chat-e2e", model: "claude-opus-5-5", provider: "e2e (not an AI)", onBehalfOf: "Ben" });
  await ben.call("niulang.feature.add", { item: "e2e-rv-plate", itemTitle: "Review plate", feature: { feature: "pad", title: "Plate", sketch: rect("Plate", 40, 20), length: 4 } });
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=e2e-rv-plate");
  await loaded(page);
  await expect(strip(page)).toContainText("Fit view");
  await expect(strip(page)).not.toContainText("Review");

  // The agent adds a boss while the part is open: Review comes onto the strip.
  await agent.call("niulang.feature.add", { item: "e2e-rv-plate", feature: { feature: "pad", title: "Boss", sketch: rect("Boss", 6, 6, [5, 5], 4), length: 3 } });
  await expect(strip(page)).toContainText("Review", { timeout: 30_000 });
  await loaded(page);

  await page.getByTestId("viewer").click({ position: { x: 8, y: 8 } });
  await page.keyboard.press("i");
  await expect(strip(page)).toContainText("Review: Claude added Boss");
  await expect.poll(() => lit(page, "review")).toBeGreaterThan(0);
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/review-after.png` });

  // Before: the plate as Ben left it, drawn instead of the part now.
  await page.keyboard.press("Shift+I");
  await expect(page.getByTestId("viewer")).toHaveAttribute("data-before", "1", { timeout: 30_000 });
  await expect(strip(page)).toContainText("Before: Claude added Boss");
  await expect(strip(page)).toContainText("After");
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/review-before.png` });
  // Esc: back to after, then out of the lens.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("viewer")).toHaveAttribute("data-before", "");
  await expect.poll(() => lit(page, "review")).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(strip(page)).not.toContainText("Review:");
  await expect.poll(() => lit(page, "review")).toBe(0);

  // Ben changes the part: the agent's run is over, Review leaves the strip.
  const tree = (await ben.call("niulang.body.get", { item: "e2e-rv-plate" })) as { features: { feature: { id: string; title: string } }[] };
  await ben.call("niulang.feature.edit", { feature: tree.features.find((f) => f.feature.title === "Plate")!.feature.id, set: { length: 5 } });
  await expect(strip(page)).not.toContainText("Review", { timeout: 30_000 });
  ben.close();
  agent.close();
});

test("an assembly opens with the parts of the agent's last clash check lit, and a line saying so", async ({ page }) => {
  test.setTimeout(240_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const agent = await session({ kind: "agent", id: "chat-e2e", model: "claude-opus-5-5", provider: "e2e (not an AI)", onBehalfOf: "Ben" });
  await ben.call("niulang.feature.add", { item: "e2e-rv-a", itemTitle: "Clash A", feature: { feature: "pad", title: "A", sketch: rect("A", 20, 20), length: 10 } });
  await ben.call("niulang.feature.add", { item: "e2e-rv-b", itemTitle: "Clash B", feature: { feature: "pad", title: "B", sketch: rect("B", 20, 20, [10, 10]), length: 10 } });
  // Both at the origin, so they overlap (assembly.create would put B beside A, D0087).
  const dir = join(root(), "projects", "e2e-rv-pair", "e2e-rv-pair");
  mkdirSync(join(dir, "views", "assembly"), { recursive: true });
  writeFileSync(join(dir, "README.md"), "---\nid: e2e-rv-pair\nkind: cell\nschemaVersion: 3\ntitle: Clash pair\n---\n");
  const at0 = { translate: [0, 0, 0], rotate: [0, 0, 0, 1] };
  writeFileSync(join(dir, "views", "assembly", "assembly.json"), JSON.stringify({ id: "asm-e2e-rv-pair", kind: "assembly", schemaVersion: 1, instances: [{ id: "a", item: "e2e-rv-a", alias: "Clash A", transform: at0 }, { id: "b", item: "e2e-rv-b", alias: "Clash B", transform: at0 }] }, null, 2));
  await agent.call("niulang.clash.check", { assembly: "e2e-rv-pair", mesh: false });
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));

  await page.goto("/?item=e2e-rv-pair");
  await loaded(page);
  await expect(page.getByTestId("view-problem")).toContainText("Claude's clash check: Clash A and Clash B", { timeout: 30_000 });
  await expect.poll(() => lit(page, "clash")).toBeGreaterThan(0);
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/review-clash.png` });
  // Review is on the strip (the agent's clash answer is something to look at); I lights the same, with its words.
  await expect(strip(page)).toContainText("Review");
  await page.getByTestId("viewer").click({ position: { x: 8, y: 8 } });
  await page.keyboard.press("i");
  await expect(strip(page)).toContainText("Review: Claude's clash check");
  ben.close();
  agent.close();
});
