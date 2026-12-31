/**
 * A car driven by its circuit and program (batch 58, Niulang 0270): the example Knob motor's own Arduino program and DRV8833
 * turn all four wheels of the toy car, which rolls through its yard on screen as far as the knob says, and stands when it is
 * at its end. The program comes built, so no compiler is needed. A picture with W58_SHOTS=<folder>.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5790 npx playwright test -c niulang/playwright.config.ts --workers=1 b58-chain.spec.ts
 */
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { runTool } from "@zhinu/agent";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203), SHOTS = process.env.W58_SHOTS, URL_ = `ws://localhost:${PORT}/rpc`;
// The page's own person: a run is worked by who started it.
const helper: Actor = { kind: "human", id: "Ben" };
const clean = () => { for (const id of ["toy-car", "knob-motor"]) rmSync(join(readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim(), "projects", id), { recursive: true, force: true }); };
let cell: SessionClient | undefined;
test.beforeAll(clean);
test.afterAll(() => { cell?.close(); clean(); });

test("Niulang: a circuit's motors drive the toy car through its yard, by the knob", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/");
  const c = await connectSession(URL_, helper, WebSocket as never, 30_000);
  await c.call("examples.add", { id: "toy-car" });
  const { designId } = await c.call("examples.add", { id: "knob-motor" });
  c.close();
  const s = (cell = await connectSession(URL_, helper, WebSocket as never, 30_000, undefined, { cell: designId }));
  const ctx = { call: ((m: never, p: never) => s.call(m, p)) as never, project: async () => (await s.call("state.get", {}))?.project };
  const tool = async (name: string, args: object) => { const r = await runTool(name, args as never, ctx as never); expect(r.isError, `${name}: ${r.text}`).toBe(false); return r.text; };
  // Three motors more beside the example's, with its numbers and on its nets.
  const project = (await ctx.project())!, m1 = Object.values(project.sheets).flatMap((d) => d.symbols).find((x) => x.annotations[0]?.reference === "M1")!;
  const nets = await Promise.all(["1", "2"].map(async (n) => /→ \/?([^;\s]+)/.exec((await tool("get_part", { ref: "M1" })).split("\n").find((l) => l.startsWith(`  ${n} `))!)![1]!));
  for (const [i, ref] of ["M2", "M3", "M4"].entries()) {
    await tool("place_part", { part: "Motor:Motor_DC", kicad: true, reference: ref, at: { x: 40.64 + 30.48 * i, y: 170.18 } });
    for (const f of ["Rated voltage", "No-load speed", "No-load current", "Stall current", "Stall torque", "Figures from"]) await tool("set_field", { ref, field: f, value: m1.fields[f]! });
    for (const [k, name] of nets.entries()) await tool("add_label", { pin: `${ref}.${k + 1}`, name });
  }
  for (const [i, j] of ["front-left", "front-right", "rear-left", "rear-right"].entries()) await tool("servo_arm", { ref: `M${i + 1}`, assembly: "toy-car", joint: `mate-toy-car-${j}-axle` });

  await page.goto("/?item=toy-car");
  await page.getByTestId("motion-here").getByRole("button", { name: "Simulate…" }).click({ timeout: 60_000 });
  const rows = page.getByTestId("servo-arms");
  await rows.getByRole("button", { name: "Play", exact: true }).click({ timeout: 60_000 });
  const car = async () => (await s.call("live.state", {})).state?.assemblies?.[0]?.where, x = async () => (await car())?.at[0] ?? NaN;
  await expect.poll(x, { timeout: 60_000 }).toBeLessThan(1e4);
  // The knob starts in its middle; at its other end the motors stand, and the car with them.
  await s.call("live.input", { ref: "RV1", input: { kind: "position", value: 1 } });
  const from = await x();
  await expect.poll(x, { timeout: 60_000 }).toBeGreaterThan(from + 200);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "chain-knob.png") });
  await s.call("live.input", { ref: "RV1", input: { kind: "position", value: 0 } });
  await expect.poll(async () => (await car())!.speed, { timeout: 30_000 }).toBeLessThan(3);
  expect(Math.abs((await car())!.heading)).toBeLessThan(10);
  expect(await tool("live_run", { action: "state" })).toMatch(/Toy car in a yard is at \(\d+, -?\d+, \d+\) mm in its world/);
  await rows.getByRole("button", { name: "Stop", exact: true }).click();
});
