/**
 * Fasteners get material and strength class (batch 18 item 14, Niulang D0135): ISO 4762 with Material
 * stainless A2 and class A2-70 (the default), steel offers 8.8 / 10.9 / 12.9 only; Place → the instance's part
 * is "Socket head cap screw M3 × 10 A2-70 (ISO 4762)" and its pin says A2-70. The spec's project is removed after.
 * Written in the daytime of batch 18, run at the merge.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5272 npx playwright test -c niulang/playwright.config.ts --workers=1 library-grade.spec.ts
 */
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const ben: Actor = { kind: "human", id: "Ben" };
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
const connect = () => connectSession(`ws://localhost:${PORT}/rpc`, ben, WebSocket as never, 30_000, { app: "niulang" });
const call = <T,>(c: Awaited<ReturnType<typeof connect>>, m: string, p: unknown) => c.call(m as never, p as never) as Promise<T>;

test.beforeAll(async () => {
  const c = await connect();
  const sq = [{ id: "b", type: "line", from: [0, 0], to: [20, 0] }, { id: "r", type: "line", from: [20, 0], to: [20, 20] }, { id: "t", type: "line", from: [20, 20], to: [0, 20] }, { id: "l", type: "line", from: [0, 20], to: [0, 0] }];
  await call(c, "niulang.feature.add", { item: "e2e-grade-plate", itemTitle: "Grade plate", feature: { feature: "pad", title: "Pad 1", sketch: { title: "s", elements: sq }, length: 3 } });
  await call(c, "niulang.assembly.create", { title: "Graded (e2e)", id: "e2e-graded", parts: [{ item: "e2e-grade-plate" }] });
  c.close();
});
/** Where the placed part's pin is (the part goes into the assembly's project). */
const pinPath = () => readdirSync(join(root(), "projects"), { recursive: true, encoding: "utf8" }).find((f) => f.replace(/\\/g, "/").endsWith("iso4762-m3x10-a2-70.cell/views/3d/library.json"));
const made = new Set(["e2e-grade-plate", "e2e-graded"]);
test.afterAll(() => {
  for (const p of made) rmSync(join(root(), "projects", p), { recursive: true, force: true });
});

test("Niulang: ISO 4762 in stainless A2, A2-70: the part, its name and its pin say A2-70", async ({ page }) => {
  await page.goto("/?item=e2e-graded");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.locator("header.bar").getByRole("button", { name: "Library", exact: true }).click();
  const lib = page.getByLabel("Library view");
  await lib.getByLabel("Cell", { exact: true }).locator('[data-cell="ISO4762"]').click();
  const inputs = lib.getByLabel("Inputs", { exact: true });
  const group = (n: string) => inputs.getByRole("group", { name: n, exact: true });
  await group("Size").getByRole("button", { name: "M3", exact: true }).click();
  await inputs.getByLabel("Length", { exact: true }).selectOption("10");
  // Steel: only its classes; A2-70 is faint with why. Seven classes (with "none") are more than CHIPS_MAX: a dropdown.
  await group("Material").getByRole("button", { name: "steel", exact: true }).click();
  const strength = inputs.getByLabel("Strength class", { exact: true });
  await expect(strength.locator('option[value="A2-70"]')).toHaveAttribute("data-ok", "0");
  await expect(strength.locator('option[value="A2-70"]')).toHaveAttribute("title", "steel comes in 8.8, 10.9, 12.9");
  for (const k of ["8.8", "10.9", "12.9"]) await expect(strength.locator(`option[value="${k}"]`)).toHaveAttribute("data-ok", "1");
  // Stainless A2: the class moves to A2-70, said in a line.
  await group("Material").getByRole("button", { name: "stainless A2", exact: true }).click();
  await expect(strength).toHaveValue("A2-70");
  await expect(inputs.getByRole("status", { name: "Inputs moved" })).toContainText("Stainless A2 comes in A2-70: strength class moved to A2-70.");
  const preview = lib.locator('[data-recipe="iso4762-m3x10-a2-70"]');
  await expect(preview).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  await expect(preview).toHaveAttribute("data-material", "stainless A2");
  await expect(lib.getByLabel("3D preview", { exact: true })).toContainText("Socket head cap screw M3 × 10 A2-70 (ISO 4762)");
  await lib.getByRole("button", { name: "Place in Graded (e2e)" }).click();
  await expect(lib.getByRole("status", { name: "Placed" })).toContainText("Socket head cap screw M3 × 10 A2-70 (ISO 4762): built", { timeout: 120_000 });
  const c = await connect();
  try {
    const asm = await call<{ instances: { view: { item: { id: string; title?: string } } }[] }>(c, "niulang.assembly.get", { item: "e2e-graded" });
    expect(asm.instances.map((i) => i.view.item.id)).toContain("iso4762-m3x10-a2-70");
  } finally {
    c.close();
  }
  const at = pinPath();
  expect(at).toBeDefined();
  made.add(at!.replace(/\\/g, "/").split("/")[0]!);
  const pin = JSON.parse(readFileSync(join(root(), "projects", at!), "utf8")) as { grade: string; inputs: Record<string, string>; version: number };
  expect(pin).toMatchObject({ grade: "A2-70", version: 2, inputs: { material: "stainless A2", class: "A2-70" } });
});
