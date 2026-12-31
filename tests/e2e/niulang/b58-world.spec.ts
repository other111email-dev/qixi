/**
 * A world to drive in (batch 58, Niulang 0270): the example "Toy car in a yard" opens with its yard around it, Drive, the
 * arrow keys and a held button move it on screen, the view goes along or through its camera, and the design stays as it is;
 * then a box is added to the yard by hand. The second test steers with a finger on a phone. Pictures with W58_SHOTS=<folder>.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5790 npx playwright test -c niulang/playwright.config.ts --workers=1 b58-world.spec.ts
 */
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devices, expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203), SHOTS = process.env.W58_SHOTS, ID = "toy-car";
const helper: Actor = { kind: "human", id: "E2E helper" };
let c: Awaited<ReturnType<typeof connectSession>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (m: string, p: unknown) => c.call(m as never, p as never) as Promise<any>;
const clean = () => rmSync(join(readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim(), "projects", ID), { recursive: true, force: true });
test.beforeAll(async () => { clean(); c = await connectSession(`ws://localhost:${PORT}/rpc`, helper, WebSocket as never, 30_000, { app: "niulang" }); });
test.afterAll(async () => { await call("niulang.motion.park", {}).catch(() => undefined); c?.close(); clean(); });
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(700); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); } };
const x = async (page: Page) => Number((await page.getByTestId("drive-state").getAttribute("data-at"))!.split(",")[0]);
async function opened(page: Page) {
  await page.goto("/");
  await call("examples.add", { id: ID });
  await page.goto(`/?item=${ID}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.getByTestId("motion-here").getByRole("button", { name: "Simulate…" }).click();
  await expect(page.getByTestId("drive-start")).toBeEnabled({ timeout: 60_000 });
  await expect(page.getByTestId("world-row")).toHaveAttribute("data-drawn", "true", { timeout: 60_000 });
}

test.use({ actionTimeout: 15_000 });
test("Niulang: the toy car is driven in its yard with the keys and a held button, seen from its camera, and a box is added", async ({ page }) => {
  test.setTimeout(240_000);
  await opened(page);
  await shot(page, "opened");
  const before = (await call("niulang.assembly.get", { item: ID })).instances;
  await page.getByTestId("drive-start").click();
  await expect(page.getByTestId("steer")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("look-along")).toHaveAttribute("aria-pressed", "true");
  const x0 = await x(page);
  await page.keyboard.down("ArrowUp");
  await expect(page.getByTestId("steer").getByRole("button", { name: "Forward" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => x(page), { timeout: 30_000 }).toBeGreaterThan(x0 + 60);
  await shot(page, "along");
  await page.keyboard.up("ArrowUp");
  // Let go, it stands.
  await expect(page.getByTestId("drive-state")).toContainText(/^[0-2] mm\/s/, { timeout: 30_000 });
  const x1 = await x(page);
  await page.getByTestId("look-camera").click();
  await shot(page, "camera");
  const back = (await page.getByTestId("steer").getByRole("button", { name: "Back" }).boundingBox())!;
  await page.mouse.move(back.x + back.width / 2, back.y + back.height / 2);
  await page.mouse.down();
  await expect.poll(() => x(page), { timeout: 30_000 }).toBeLessThan(x1 - 30);
  await page.mouse.up();
  await page.getByTestId("look-outside").click();
  await shot(page, "outside");
  await page.getByTestId("drive-stop").click();
  await expect(page.getByTestId("steer")).toHaveCount(0);
  expect((await call("niulang.assembly.get", { item: ID })).instances).toEqual(before);

  // The yard by hand: a box, then it is one of its parts.
  await page.goto(`/?item=${ID}-yard`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.getByTestId("motion-here").getByRole("button", { name: "Simulate…" }).click();
  const add = page.getByTestId("motion-add");
  await add.getByLabel("What to add").selectOption("shape", { timeout: 60_000 });
  for (const [label, value] of [["long (x) (mm)", "50"], ["wide (y) (mm)", "60"], ["high (mm)", "70"], ["at (mm)", "100, 200, 0"], ["called", "New box"]] as const) await add.getByLabel(label, { exact: true }).fill(value);
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(async () => (await call("niulang.assembly.get", { item: `${ID}-yard` })).instances.map((i: { alias: string }) => i.alias), { timeout: 60_000 }).toContain("New box");
  await page.waitForTimeout(1000);
  await shot(page, "yard");
});

test.describe("on a phone", () => {
  const { defaultBrowserType: _, ...phone } = devices["Pixel 7"];
  test.use(phone);
  test("Niulang: a finger held on Forward drives the toy car, and letting go stops it", async ({ page }) => {
    test.setTimeout(240_000);
    await opened(page);
    await page.getByTestId("drive-start").tap();
    const forward = page.getByTestId("steer").getByRole("button", { name: "Forward" });
    await expect(forward).toBeVisible({ timeout: 60_000 });
    await forward.scrollIntoViewIfNeeded();
    const b = (await forward.boundingBox())!, x0 = await x(page), cdp = await page.context().newCDPSession(page);
    expect(b.height).toBeGreaterThanOrEqual(44);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: b.x + b.width / 2, y: b.y + b.height / 2 }] });
    await expect.poll(() => x(page), { timeout: 30_000 }).toBeGreaterThan(x0 + 60);
    await shot(page, "phone");
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(page.getByTestId("drive-state")).toContainText(/^[0-2] mm\/s/, { timeout: 30_000 });
    await page.getByTestId("drive-stop").tap();
  });
});
