/**
 * Connector housings in the standard hardware (batch 33 n3, Niulang D0230): the Library's Connectors, a PHR-2
 * (JST PH housing, cable side) previewed with what it mates with and which numbers are FITTED, its B2B-PH-K-S
 * header beside it, and Place puts the housing into an assembly. With N3_SHOTS=1, screenshots for the report go
 * to tests/e2e/shots/batch-33/n3-shots/. Every project the spec makes is removed after each test.
 * Run: cd tests/e2e && [N3_SHOTS=1] NIULANG_E2E_PORT=5840 npx playwright test -c niulang/playwright.config.ts --workers=1 library-connectors.spec.ts
 */
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const ben: Actor = { kind: "human", id: "Ben" };
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
const connect = () => connectSession(`ws://localhost:${PORT}/rpc`, ben, WebSocket as never, 30_000, { app: "niulang" });
const call = <T,>(c: Awaited<ReturnType<typeof connect>>, m: string, p: unknown) => c.call(m as never, p as never) as Promise<T>;
// Screenshots for the report only when asked (N3_SHOTS=1), so full runs never write into docs/.
const shots = process.env.N3_SHOTS ? fileURLToPath(new URL("../shots/batch-33/n3-shots/", import.meta.url)) : undefined;

// Tall enough that the output pane (preview and caption) is whole in the screenshots.
test.use({ viewport: { width: 1360, height: 1200 } });

/** The projects there were before the test: anything new is the spec's and is removed after it. */
let before = new Set<string>();
test.beforeEach(async () => {
  before = new Set(readdirSync(join(root(), "projects")));
  const c = await connect();
  const sq = [{ id: "b", type: "line", from: [0, 0], to: [20, 0] }, { id: "r", type: "line", from: [20, 0], to: [20, 20] }, { id: "t", type: "line", from: [20, 20], to: [0, 20] }, { id: "l", type: "line", from: [0, 20], to: [0, 0] }];
  await call(c, "niulang.feature.add", { item: "e2e-conn-board", itemTitle: "Connector board", feature: { feature: "pad", title: "Pad 1", sketch: { title: "s", elements: sq }, length: 1.6 } });
  await call(c, "niulang.assembly.create", { title: "Connectors (e2e)", id: "e2e-connectors", parts: [{ item: "e2e-conn-board" }] });
  c.close();
});
test.afterEach(() => {
  for (const p of readdirSync(join(root(), "projects"))) if (!before.has(p)) rmSync(join(root(), "projects", p), { recursive: true, force: true });
});

test("Niulang: a PHR-2 in the Library says it mates with B2B-PH-K-S, its header beside it; Place builds the housing", async ({ page }) => {
  await page.goto("/?item=e2e-connectors");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.locator("header.bar").getByRole("button", { name: "Library", exact: true }).click();
  const lib = page.getByLabel("Library view");
  await lib.getByLabel("Cell", { exact: true }).locator('[data-cell="JST-PH-Housing"]').click();
  const preview = lib.locator('[data-recipe="conn-phr-2"]');
  await expect(preview).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  const card = lib.getByLabel("3D preview", { exact: true });
  await expect(card).toContainText("JST PH housing 2-pin PHR-2 (JST PH, cable side)");
  await expect(card.locator("[data-mates]")).toHaveText(/^PHR-2 \(JST PH, cable side, 2 pins, 2 mm\) mates with B2B-PH-K-S, S2B-PH-K-S \(side entry, not modelled\); contacts SPH-002T-P0\.5S/);
  await expect(card).toContainText("FITTED: housing width A + 2.5");
  await card.scrollIntoViewIfNeeded();
  if (shots) await card.screenshot({ path: join(shots, "library-phr-2.png") });

  // The board side: KiCad's measured header body, its pins.
  await lib.getByLabel("Cell", { exact: true }).locator('[data-cell="JST-PH-Header"]').click();
  await expect(lib.locator('[data-recipe="conn-b2b-ph-k-s"]')).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  await expect(card.locator("[data-mates]")).toHaveText(/^B2B-PH-K-S \(JST PH, board side, 2 pins, 2 mm\) mates with PHR-2\./);
  await expect(card).toContainText("Board-side numbers: KiCad 9 library's 3D model JST_PH_B<n>B-PH-K");
  await card.scrollIntoViewIfNeeded();
  if (shots) await card.screenshot({ path: join(shots, "library-b2b-ph-k-s.png") });

  // Back to the housing, Place: built into the assembly, the answer says what it mates with.
  await lib.getByLabel("Cell", { exact: true }).locator('[data-cell="JST-PH-Housing"]').click();
  await expect(preview).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  await lib.getByRole("button", { name: "Place in Connectors (e2e)" }).click();
  await expect(lib.getByRole("status", { name: "Placed" })).toContainText("JST PH housing 2-pin PHR-2 (JST PH, cable side): built", { timeout: 120_000 });
  const c = await connect();
  try {
    const asm = await call<{ instances: { view: { item: { id: string } } }[] }>(c, "niulang.assembly.get", { item: "e2e-connectors" });
    expect(asm.instances.map((i) => i.view.item.id)).toContain("conn-phr-2");
  } finally {
    c.close();
  }
});
