/**
 * A part as a library cell (batch 24 item 7, Niulang D0216): a 40 × 20 bracket padded `length`; = opens its
 * parameters, Save as library cell… with length 20, 30, 40 → r1; in an assembly, the Library window lists the cell
 * with its 3D preview, Place at 20 and at 30 builds two parts pinned to r1; a hole added to the bracket's tree and
 * the cell saved again → r2, "would change" naming both placed parts. The spec's library and projects are removed after.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5230 npx playwright test -c niulang/playwright.config.ts --workers=1 library-cell.spec.ts
 */
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const ben: Actor = { kind: "human", id: "Ben" };
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
const connect = () => connectSession(`ws://localhost:${PORT}/rpc`, ben, WebSocket as never, 30_000, { app: "niulang" });
const call = <T,>(c: Awaited<ReturnType<typeof connect>>, m: string, p: unknown) => c.call(m as never, p as never) as Promise<T>;
const rect = (holes: boolean) => ({ title: "Bracket outline", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "b", type: "line", from: [0, 0], to: [40, 0] }, { id: "r", type: "line", from: [40, 0], to: [40, 20] },
  { id: "t", type: "line", from: [40, 20], to: [0, 20] }, { id: "l", type: "line", from: [0, 20], to: [0, 0] },
  ...(holes ? [{ id: "h", type: "circle", center: [10, 10], radius: 2.5 }] : []),
] });
const ITEM = "e2e-cell-bracket";
const LIB = "e2e-cells";
const CELL = "E2E Bracket";
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

test.beforeAll(async () => {
  const c = await connect();
  await call(c, "niulang.feature.add", { item: ITEM, itemTitle: "E2E bracket", feature: { feature: "pad", title: "Plate", sketch: rect(false), length: 5 } });
  await call(c, "niulang.params.set", { item: ITEM, set: { length: "20 mm" } });
  await call(c, "niulang.feature.edit", { feature: `${ITEM}-pad-1`, set: { length: "length" } });
  await call(c, "niulang.assembly.create", { title: "Cells (e2e)", id: "e2e-cells-asm", parts: [{ item: ITEM }] });
  c.close();
});
test.afterAll(() => {
  rmSync(join(root(), "libraries", LIB), { recursive: true, force: true });
  for (const p of [ITEM, "e2e-cells-asm"]) rmSync(join(root(), "projects", p), { recursive: true, force: true });
});

async function saveCell(page: Page) {
  await page.goto(`/?item=${ITEM}`);
  await loaded(page);
  await page.keyboard.press("=");
  const table = page.getByTestId("params-table");
  await expect(table).toBeVisible();
  await table.getByTestId("cell-open").click();
  const form = table.getByRole("group", { name: "Save as library cell" });
  await form.getByLabel("Expose length").check();
  await form.getByLabel("length values").fill("20, 30, 40");
  await form.getByLabel("Cell name").fill(CELL);
  await form.getByLabel("Library", { exact: true }).fill(LIB);
  await form.getByRole("button", { name: "Save cell" }).click();
  return form.getByRole("status", { name: "Library cell" });
}

test("Niulang: a bracket saved as a library cell, placed at two lengths, then r2 says both would change", async ({ page }) => {
  test.setTimeout(300_000);
  await expect(await saveCell(page)).toContainText(`Saved E2E bracket as ${CELL} r1`, { timeout: 60_000 });

  // The assembly's Library window: the cell, its preview, Place at 20 and 30.
  await page.goto("/?item=e2e-cells-asm");
  await loaded(page);
  await page.locator("header.bar").getByRole("button", { name: "Library", exact: true }).click();
  const lib = page.getByLabel("Library view");
  await lib.getByLabel("Library", { exact: true }).locator(`[data-library="${LIB}"]`).click();
  await lib.getByLabel("Cell", { exact: true }).locator(`[data-cell="${CELL}"]`).click();
  const preview = lib.locator(`[data-step^="libraries/${LIB}/models/E2E_Bracket-"][data-step$="-r1.step"]`);
  await expect(preview).toHaveAttribute("data-state", "ready", { timeout: 30_000 });
  const inputs = lib.getByLabel("Inputs", { exact: true });
  const placed = lib.getByRole("status", { name: "Placed" });
  for (const len of ["20", "30"]) {
    await inputs.getByRole("group", { name: "length", exact: true }).getByRole("button", { name: len, exact: true }).click();
    await lib.getByRole("button", { name: "Place in Cells (e2e)" }).click();
    await expect(placed).toContainText(`${CELL} length ${len} (${CELL} r1 from ${LIB}): built`, { timeout: 120_000 });
  }
  const c = await connect();
  try {
    const asm = await call<{ instances: { view: { item: { id: string } } }[] }>(c, "niulang.assembly.get", { item: "e2e-cells-asm" });
    expect(asm.instances.map((i) => i.view.item.id)).toEqual(expect.arrayContaining(["e2e-bracket-20", "e2e-bracket-30"]));
    // The tree changes: a Ø5 hole in the outline.
    await call(c, "niulang.feature.edit", { feature: `${ITEM}-pad-1`, set: { sketch: rect(true) } });
  } finally {
    c.close();
  }
  const said = await saveCell(page);
  await expect(said).toContainText(`Saved ${CELL} r2`, { timeout: 60_000 });
  await expect(said).toContainText(`Would change with r2: ${CELL} length 20 (r1, length 20, in Cells (e2e)); ${CELL} length 30 (r1, length 30, in Cells (e2e))`);
});
