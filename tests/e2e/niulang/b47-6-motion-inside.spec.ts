/**
 * A placed part with a joint inside it (batch 47 item 6): a panel with two of the same knob, each shaft on its own motor.
 * The Motion window names both joints in full, Run, Play: both shafts turn on screen, each its own way, the first with the
 * arm on it, and the cases stay. Pictures with M47_SHOTS=<folder>.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5790 npx playwright test -c niulang/playwright.config.ts --workers=1 b47-6-motion-inside.spec.ts
 */
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { buildInside } from "../../../packages/kb-niulang/src/motion-inside-parts.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const SHOTS = process.env.M47_SHOTS;
const helper: Actor = { kind: "human", id: "E2E helper" };
let c: Awaited<ReturnType<typeof connectSession>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (m: string, p: unknown) => c.call(m as never, p as never) as Promise<any>;
test.beforeAll(async () => { c = await connectSession(`ws://localhost:${PORT}/rpc`, helper, WebSocket as never, 30_000, { app: "niulang" }); });
test.afterAll(async () => {
  await call("niulang.motion.stop", {}).catch(() => undefined);
  c?.close();
  const root = readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
  for (const x of ["knob", "panel", "rig", "plate", "arm", "base", "boom"]) for (const d of ["projects", "."]) rmSync(join(root, d, x), { recursive: true, force: true });
});

type Pose = { translate: number[]; rotate: number[] };
/** Degrees turned about z where it is drawn. */
const turned = async (page: Page, inst: string) => {
  const p = await page.evaluate((i) => (window as unknown as { niulangTest: { pose(i: string): Pose | undefined } }).niulangTest.pose(i), inst);
  return (2 * Math.atan2(p!.rotate[2]!, p!.rotate[3]!) * 180) / Math.PI;
};

test.use({ actionTimeout: 15_000 });
test("Niulang: two of the same knob in a panel turn each on their own in Motion", async ({ page }) => {
  test.setTimeout(240_000);
  const { p, inKnob: { case: kase, shaft } } = await buildInside(c as never);
  const joints = (await call("niulang.motion.get", { item: "panel" })).joints as { id: string }[], of = (i: string) => joints.find((j) => j.id.startsWith(`${i}/`))!.id;
  await call("niulang.motion.set", { item: "panel", seconds: 1, motor: { joint: of(p.one), drive: "angle", value: [[0, 0], [1, 60]] } });
  await call("niulang.motion.set", { item: "panel", motor: { joint: of(p.two), drive: "angle", value: [[0, 0], [1, -30]] } });
  await page.goto("/?item=panel");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  if (!(await page.getByTestId("item-card").count())) await page.getByTestId("item-header").click();
  await page.getByTestId("motion-link").getByRole("button", { name: "Simulate…" }).click();
  const form = page.getByTestId("motion-form");
  await expect(form).toContainText(/Knob › .*Shaft.* turns on Knob › .*Case/, { timeout: 60_000 });
  await expect(form).toContainText(/Knob 2 › .*Shaft.* turns on Knob 2 › .*Case/);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "two-knobs-set-up.png") });
  await form.getByTestId("motion-run").click();
  await expect(form.getByTestId("motion-play")).toBeVisible({ timeout: 90_000 });
  const parts = { one: `${p.one}/${shaft}`, arm: p.arm, two: `${p.two}/${shaft}`, case: `${p.two}/${kase}` };
  const was = Object.fromEntries(await Promise.all(Object.entries(parts).map(async ([k, id]) => [k, await turned(page, id)] as const)));
  const moved = async (k: keyof typeof parts) => (await turned(page, parts[k])) - was[k]!;
  await form.getByTestId("motion-play").click();
  await expect.poll(async () => Math.abs(await moved("one")), { timeout: 15_000 }).toBeGreaterThan(5);
  await form.getByTestId("motion-play").click();
  await form.getByTestId("motion-time").fill("1");
  await expect.poll(async () => Math.abs(await moved("one"))).toBeCloseTo(60, 0);
  expect(Math.abs(await moved("arm"))).toBeCloseTo(60, 0);
  expect(Math.abs(await moved("two"))).toBeCloseTo(30, 0);
  expect(Math.sign(await moved("two"))).toBe(-Math.sign(await moved("one")));
  expect(await moved("case")).toBeCloseTo(0, 6);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "two-knobs-turned.png") });
});
