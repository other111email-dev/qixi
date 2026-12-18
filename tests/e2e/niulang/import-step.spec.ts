/**
 * Niulang's Add a cell and cards, the rest (batch 17 item 4, Niulang D0120; since batch 26 d14 the form, not the
 * dropdown): **Import a STEP file** in Add a cell brings a STEP file in as a new part (opened, in the open item's project); an edge card renames its two faces
 * (an edge's name is its faces' names, D0032).
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5327 npx playwright test -c niulang/playwright.config.ts --workers=1 import-step.spec.ts
 */
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { cellRow, showWorkspace } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Call>;
const LID = fileURLToPath(new URL("../../../fixtures/niulang/ecc83-kb/projects/ecc83-pp/ecc83-enclosure/views/3d/imported/lid.step", import.meta.url));
const rect = { title: "Rectangle 20 × 20", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "b", type: "line", from: [-10, -10], to: [10, -10] }, { id: "r", type: "line", from: [10, -10], to: [10, 10] },
  { id: "t", type: "line", from: [10, 10], to: [-10, 10] }, { id: "l", type: "line", from: [-10, 10], to: [-10, -10] },
] };
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
const CAMERA = { position: [42, -64, 56], target: [0, 0, 8], up: [0, 0, 1], fov: 40 };
async function clickAt(page: Page, p: [number, number, number]) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const xy = await page.evaluate((q) => (window as unknown as { niulangTest: { project(p: number[]): { x: number; y: number } } }).niulangTest.project(q), p);
  await page.mouse.move(box.x + xy.x, box.y + xy.y);
  await page.mouse.click(box.x + xy.x, box.y + xy.y);
}

test("Niulang: Import a STEP file in Add a cell makes a new part in the open item's project, in the Workspace; its row opens it", async ({ page }) => {
  test.setTimeout(180_000);
  // In a project of its own (a new project name makes it, Niulang D0133), so the ECC83 project's item list stays
  // as items-project.spec.ts expects; there is no item delete to clean up with.
  const ben = await session({ kind: "human", id: "Ben" });
  await ben.call("niulang.feature.add", { item: "e2e-import-host", itemTitle: "Import host", project: "e2e-import-step", feature: { feature: "pad", title: "Block", sketch: rect, length: 5 } });
  ben.close();
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=e2e-import-host");
  await loaded(page);
  const tree = await showWorkspace(page);
  await tree.getByRole("button", { name: "Add a cell…" }).click();
  const form = page.getByRole("form", { name: "Add a cell" });
  await form.getByRole("radio", { name: "Import a STEP file" }).click();
  await form.getByLabel("STEP file to import").setInputFiles(LID);
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue("lid");
  await form.getByRole("button", { name: "Import", exact: true }).click();
  // It joins the Workspace without opening (batch 30 e6, Niulang 0228); its row opens it.
  await expect(form).toHaveCount(0, { timeout: 60_000 });
  await expect(page).toHaveURL(/item=e2e-import-host/);
  await cellRow(page, "lid").click();
  await expect(page).toHaveURL(/item=lid/, { timeout: 60_000 });
  await expect(page.getByTestId("cell-pill")).toContainText("lid");
  await loaded(page);
  const c = await session({ kind: "human", id: "Ben" });
  try {
    const items = (await c.call("niulang.items.list", {})) as { id: string; project?: { folder: string } }[];
    const host = items.find((i) => i.id === "e2e-import-host")?.project?.folder;
    expect(host).toBeTruthy();
    expect(host).not.toBe("ecc83-pp");
    expect(items.find((i) => i.id === "lid")?.project?.folder).toBe(host);
  } finally { c.close(); }
});

test("Niulang: an edge card renames its faces (and names one with no name)", async ({ page }) => {
  test.setTimeout(180_000);
  const ben = await session({ kind: "human", id: "Ben" });
  await ben.call("niulang.feature.add", { item: "e2e-edge-rename", itemTitle: "Edge rename block", feature: { feature: "pad", title: "Block", sketch: rect, length: 20 } });
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=e2e-edge-rename");
  await loaded(page);
  await page.getByRole("button", { name: "See through" }).click(); // solid
  await page.evaluate((c) => (window as unknown as { niulangTest: { setCamera(c: unknown): void } }).niulangTest.setCamera(c), CAMERA);
  await page.keyboard.press("l");
  await clickAt(page, [10, 0, 20]);
  const edge = page.getByTestId("edge-card");
  await expect(edge.getByTestId("card-title")).toContainText(/^Edge: .+ \| .+$/);
  const names = edge.getByTestId("edge-names");
  const first = names.locator(".nl-ref").first();
  const old = (await first.textContent())!.replace(/Rename$/, "").trim();
  await first.getByRole("button", { name: "Rename" }).click();
  await names.getByLabel(`New name for ${old}`).fill("Lid seat");
  await names.locator("form").getByRole("button", { name: "Rename" }).click();
  await expect(edge.getByTestId("card-title")).toContainText("Lid seat", { timeout: 30_000 });
  type Body = { refs?: { name: string }[] };
  await expect.poll(async () => JSON.stringify((await ben.call("niulang.item.get", { item: "e2e-edge-rename" })) as Body)).toContain("Lid seat");
  ben.close();
});
