/**
 * Motion by hand (batch 46 item 9, Niulang 0258): the example "Arm on a motor" is added from Find a cell…, its card opens
 * Motion, Run, Play, and the arm moves on screen while the design stays; Pause, drag, Reset; then without its motor it
 * falls onto the foot. Pictures (light and dark) with M9_SHOTS=<folder>.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5790 npx playwright test -c niulang/playwright.config.ts --workers=1 b46-9-motion.spec.ts
 */
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const SHOTS = process.env.M9_SHOTS;
const ID = "swing-arm";
const helper: Actor = { kind: "human", id: "E2E helper" };
let c: Awaited<ReturnType<typeof connectSession>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (m: string, p: unknown) => c.call(m as never, p as never) as Promise<any>;
const clean = () => rmSync(join(readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim(), "projects", ID), { recursive: true, force: true });
test.beforeAll(async () => { clean(); c = await connectSession(`ws://localhost:${PORT}/rpc`, helper, WebSocket as never, 30_000, { app: "niulang" }); });
test.afterAll(async () => { await call("niulang.motion.stop", {}).catch(() => undefined); c?.close(); clean(); });

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.evaluate((s) => { document.documentElement.dataset["theme"] = s; }, scheme);
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(SHOTS, `${name}-${scheme}.png`) });
  }
}
type Pose = { translate: number[]; rotate: number[] };
/** How far the arm is turned about y where it is drawn (°). */
const turned = async (page: Page, inst: string) => {
  const p = await page.evaluate((i) => (window as unknown as { niulangTest: { pose(i: string): Pose | undefined } }).niulangTest.pose(i), inst);
  return Math.abs((2 * Math.atan2(Math.hypot(...p!.rotate.slice(0, 3)), Math.abs(p!.rotate[3]!)) * 180) / Math.PI);
};

test.use({ actionTimeout: 15_000 });
test("Niulang: the example arm runs, Play moves it on screen, and without its motor it falls onto the foot", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/");
  const r = await call("examples.add", { id: ID });
  expect(r).toMatchObject({ item: ID, made: true });
  await page.goto(`/?item=${ID}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  const before = (await call("niulang.assembly.get", { item: ID })).instances as { id: string; transform: unknown }[], arm = before[1]!.id;
  // In sight as the cell opens, before Drive, which would pull the parts along their mates (batch 49).
  await expect(page.getByTestId("item-card")).toHaveCount(0);
  await expect(page.getByTestId("drive-row")).toContainText(/^Motion Simulate…Drive/);
  await shots(page, "opened");
  await page.getByTestId("motion-here").getByRole("button", { name: "Simulate…" }).click();
  await expect(page.getByTestId("motion-run")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("item-header").click();
  await page.getByTestId("motion-link").getByRole("button", { name: "Close" }).click();
  await page.getByTestId("motion-link").getByRole("button", { name: "Simulate…" }).click();
  const form = page.getByTestId("motion-form");
  await expect(form.locator("[data-motion=motor-1]")).toContainText("at most 200 N·mm", { timeout: 60_000 });
  await expect(form.getByTestId("motion-left-out")).toContainText("Friction and damping in the joints aren't given");
  await expect(page.getByTestId("item-card")).toHaveCount(0); // it would cover the parts
  await shots(page, "set-up");
  await form.getByTestId("motion-run").click();
  await expect(form.getByTestId("motion-play")).toBeVisible({ timeout: 90_000 });
  expect(await turned(page, arm)).toBeLessThan(0.01);

  await form.getByTestId("motion-play").click();
  await expect(form.getByTestId("motion-play")).toContainText("Pause");
  await expect.poll(() => turned(page, arm), { timeout: 15_000 }).toBeGreaterThan(20);
  await form.getByTestId("motion-play").click();
  const clock = form.getByTestId("motion-clock"), at = await clock.getAttribute("data-value");
  await page.waitForTimeout(300);
  expect(await clock.getAttribute("data-value")).toBe(at); // paused
  await form.getByTestId("motion-time").fill("1.5");
  await expect.poll(() => turned(page, arm)).toBeCloseTo(60, 0);
  await expect(form.getByTestId("motion-plot")).toBeVisible();
  await shots(page, "held-up");
  await form.getByRole("button", { name: "Motor torque (N·mm)" }).click();
  // The course has corners, so the most the motor gives there can't be told: said, with no number.
  await expect(form).toContainText("Each point is the mean over 1/50 s. For a moment it was more than it shows");
  await form.getByText("All values").click();
  await expect(form.locator("table")).toContainText("can't be told: it is too short, or depends on the step");
  await form.getByText("All values").click();
  await shots(page, "torque");
  // On the plot: a click goes to that time.
  const area = (await form.locator(".nl-motion-area").boundingBox())!;
  await page.mouse.click(area.x + area.width * 0.75, area.y + area.height / 2);
  expect(Number(await clock.getAttribute("data-value"))).toBeCloseTo(3, 1);
  await page.mouse.move(5, 5);
  await form.getByTestId("motion-reset").click();
  await expect.poll(() => turned(page, arm)).toBeLessThan(0.01);
  // The design stayed as it is.
  expect((await call("niulang.assembly.get", { item: ID })).instances.map((i: { transform: unknown }) => i.transform)).toEqual(before.map((i) => i.transform));

  // Without the motor it falls, and the foot stops it before it hangs straight down.
  await form.getByRole("button", { name: "Set up" }).click();
  await form.getByRole("button", { name: /^Remove: Motor/ }).click();
  await expect(form.getByTestId("motion-result")).toHaveAttribute("data-stale", "1");
  await form.getByTestId("motion-run").click();
  await expect(form.getByTestId("motion-lines")).not.toContainText("OUT OF DATE", { timeout: 90_000 });
  await expect(form.getByTestId("motion-lines")).toContainText("convex piece");
  await form.getByTestId("motion-time").fill("4");
  await expect.poll(() => turned(page, arm)).toBeGreaterThan(30);
  expect(await turned(page, arm)).toBeLessThan(80);
  await shots(page, "on-the-foot");
  await form.getByRole("button", { name: "Close" }).click();
  await expect(form).toHaveCount(0);
  await expect.poll(() => turned(page, arm)).toBeLessThan(0.01);
});
