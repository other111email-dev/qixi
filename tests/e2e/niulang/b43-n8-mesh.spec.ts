/**
 * A part you got as an STL, in the browser (batch 43 n8, Niulang 0242): Import a file asks mm or inch and shows the size
 * in both; the part is drawn; its hole and a flat clicked say what was fitted and how well, and take a name; on a scanned
 * surface the card says the fit is a guess. Light and dark, with screenshots.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6044 npx playwright test -c niulang/playwright.config.ts --workers=1 b43-n8-mesh.spec.ts
 */
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { box, noisy, plateWithHole, stlBinary } from "../../../packages/step/src/testing/meshes.ts";
import { cellRow, setWorkspace, showWorkspace, keepInWorkspace } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const SHOTS = fileURLToPath(new URL("../shots/batch-43/n8-shots/", import.meta.url));
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = () => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never) as unknown as Promise<Call>;
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
const CAMERA = { position: [30, -45, 60], target: [0, 0, 3], up: [0, 0, 1], fov: 40 };
const shot = (page: Page, name: string) => (mkdirSync(SHOTS, { recursive: true }), page.screenshot({ path: `${SHOTS}${name}.png` }));
async function clickAt(page: Page, p: [number, number, number]) {
  const b = (await page.getByTestId("viewer").boundingBox())!;
  const xy = await page.evaluate((q) => (window as unknown as { niulangTest: { project(p: number[]): { x: number; y: number } } }).niulangTest.project(q), p);
  await page.mouse.move(b.x + xy.x, b.y + xy.y);
  await page.mouse.click(b.x + xy.x, b.y + xy.y);
}

let was: string[];
test.beforeEach(async () => { was = await keepInWorkspace([]); });
test.afterEach(async () => { await setWorkspace(was); });

for (const theme of ["light", "dark"] as const) test(`Niulang: an STL comes in with its unit asked, and its hole and flats are faces to work off (${theme})`, async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript((t) => localStorage.setItem("niulang.theme", t), theme);
  await page.goto("/");
  const tree = await showWorkspace(page);
  await tree.getByRole("button", { name: "Add a cell…" }).click();
  const form = page.getByRole("form", { name: "Add a cell" });
  await form.getByRole("radio", { name: "Import a file" }).click();

  // A file that isn't what its name says is refused in the form.
  await form.getByLabel("File to import").setInputFiles({ name: "broken.stl", mimeType: "model/stl", buffer: Buffer.from(stlBinary(plateWithHole(40, 6, 4, 48)).slice(0, 900)) });
  await expect(form).toContainText("cut short");
  await expect(form.getByRole("button", { name: "Import", exact: true })).toBeDisabled();

  const name = `Got ${theme}`;
  // A file of its own per theme: the very same bytes a second time open the cell that is there (Qixi Q0101).
  const own = (b: Buffer) => (b.write(theme, 40, "latin1"), b); // in the 80 bytes of header nobody reads
  const mine = own(Buffer.from(stlBinary(plateWithHole(40, 6, 4, 48))));
  await form.getByLabel("File to import").setInputFiles({ name: `${name}.stl`, mimeType: "model/stl", buffer: mine });
  await form.getByLabel("Name", { exact: true }).fill(name);
  await expect(form.getByRole("radio", { name: "mm: 40 × 40 × 6 mm" })).toBeVisible();
  await expect(form.getByRole("radio", { name: "inch: 1016 × 1016 × 152.4 mm" })).toBeVisible();
  await expect(form.getByRole("button", { name: "Import", exact: true })).toBeDisabled(); // no unit yet
  await form.getByRole("radio", { name: "mm: 40 × 40 × 6 mm" }).click();
  await shot(page, `form-${theme}`);
  await form.getByRole("button", { name: "Import", exact: true }).click();
  await expect(form).toHaveCount(0, { timeout: 60_000 });
  await cellRow(page, name).click({ timeout: 20_000 });
  await expect(page).toHaveURL(new RegExp(`item=got-${theme}`), { timeout: 60_000 });
  await loaded(page);
  await page.getByRole("button", { name: "See through" }).click(); // solid
  await page.evaluate((c) => (window as unknown as { niulangTest: { setCamera(c: unknown): void } }).niulangTest.setCamera(c), CAMERA);

  // The hole's far wall.
  await clickAt(page, [0, 4, 4.5]);
  const card = page.getByTestId("face-card");
  await expect(card).toContainText(/Ø8\b/);
  await expect(card).toContainText(/fitted to \d+ triangles, to under 0\.001 mm/);
  await shot(page, `hole-${theme}`);
  await card.getByText("Name…").click();
  await card.getByRole("textbox").first().fill("Got hole");
  await card.getByRole("textbox").first().press("Enter");
  await expect(card.getByTestId("card-title")).toContainText("Got hole", { timeout: 30_000 });

  // A scan: the card says it is a guess, and how far off.
  const c = await session();
  try {
    const scan = own(Buffer.from(stlBinary(noisy(box([-20, -15, 0], [20, 15, 6], 30), 0.02))));
    await c.call("niulang.step.import", { file: `Scan ${theme}.stl`, data: scan.toString("base64"), unit: "mm" });
    await page.goto(`/?item=scan-${theme}`);
    await loaded(page);
    await page.getByRole("button", { name: "See through" }).click();
    await page.evaluate((k) => (window as unknown as { niulangTest: { setCamera(c: unknown): void } }).niulangTest.setCamera(k), CAMERA);
    await clickAt(page, [5, 5, 6]);
    await expect(card).toContainText(/a guess on a rough surface, check it: \d+ triangles, off by 0\.\d+ mm at most/);
    await expect(page.getByTestId("hover-tip")).toContainText("flat");
    await shot(page, `scan-${theme}`);
    // Its name finds the face again, though its triangles aren't flat one by one.
    await card.getByText("Name…").click();
    await card.getByRole("textbox").first().fill("Scan top");
    await card.getByRole("textbox").first().press("Enter");
    await expect(card.getByTestId("card-title")).toContainText("Scan top", { timeout: 30_000 });
  } finally {
    c.close();
  }
  expect(errors).toEqual([]);
});
