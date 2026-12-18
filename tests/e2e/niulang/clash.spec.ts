/**
 * The clash check in the app (batch 16 item 3, Niulang D0090–D0092): the test hinge (blade A with a stop block,
 * blade B on A's top face, a pin through both; as @niulang/engine test-hinge.ts) is made through the session,
 * closed so B sits in the stop block's layer. "Check clashes" on the item's card: one clash, Blade A and Blade B by
 * 100 mm³, lit red in the 3D view; B on A and the pin are listed as touching, not clashes. The hinge's files go
 * into the throwaway workspace and are taken out again after, so the other specs see the fixture as it was.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
const IDS = ["e2e-blade-a", "e2e-blade-b", "e2e-pin", "e2e-hinge"];

const rect = (w: number, h: number, at: [number, number] = [0, 0], holes: { center: [number, number]; diameter: number }[] = [], plane?: unknown) => ({
  title: `Rectangle ${w} × ${h}`,
  ...(plane ? { plane } : {}),
  elements: [
    { id: "bottom", type: "line", from: at, to: [at[0] + w, at[1]] },
    { id: "right", type: "line", from: [at[0] + w, at[1]], to: [at[0] + w, at[1] + h] },
    { id: "top", type: "line", from: [at[0] + w, at[1] + h], to: [at[0], at[1] + h] },
    { id: "left", type: "line", from: [at[0], at[1] + h], to: at },
    ...holes.map((x, i) => ({ id: `hole${i + 1}`, type: "circle", center: x.center, radius: x.diameter / 2 })),
  ],
});

test.beforeAll(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never, 30_000, { app: "niulang" });
  const add = (item: string, itemTitle: string | undefined, title: string, sketch: unknown, length: number) =>
    c.call("niulang.feature.add" as never, { item, ...(itemTitle ? { itemTitle } : {}), feature: { feature: "pad", title, sketch, length } } as never);
  await add("e2e-blade-a", "Blade A", "Plate", rect(40, 10, [0, 0], [{ center: [5, 5], diameter: 4 }]), 2);
  await add("e2e-blade-a", undefined, "Stop", rect(5, 10, [35, 0], [], { origin: [0, 0, 2], normal: [0, 0, 1], xDir: [1, 0, 0] }), 2);
  await add("e2e-blade-b", "Blade B", "Plate", rect(40, 10, [0, 0], [{ center: [5, 5], diameter: 4 }]), 2);
  await add("e2e-pin", "Pin", "Pin", { title: "Pin", elements: [{ id: "c", type: "circle", center: [5, 5], radius: 2 }] }, 4);
  c.close();
  // The assembly, closed (0°): B on A's top face, in the stop block's layer.
  const dir = join(root(), "projects", "e2e-hinge", "e2e-hinge");
  mkdirSync(join(dir, "views", "assembly"), { recursive: true });
  writeFileSync(join(dir, "README.md"), "---\nid: e2e-hinge\nkind: cell\nschemaVersion: 3\ntitle: Test hinge (clash e2e)\n---\n");
  const at = (z: number) => ({ translate: [0, 0, z], rotate: [0, 0, 0, 1] });
  writeFileSync(join(dir, "views", "assembly", "assembly.json"), JSON.stringify({ id: "asm-e2e-hinge", kind: "assembly", schemaVersion: 1, instances: [
    { id: "a", item: "e2e-blade-a", alias: "Blade A", transform: at(0) },
    { id: "b", item: "e2e-blade-b", alias: "Blade B", transform: at(2) },
    { id: "pin", item: "e2e-pin", alias: "Pin", transform: at(0) },
  ] }, null, 2));
});

test.afterAll(() => {
  for (const id of IDS) rmSync(join(root(), "projects", id), { recursive: true, force: true });
});

test("Niulang: Check clashes on the closed hinge: one clash in red, touching listed apart", async ({ page }) => {
  await page.goto("/?item=e2e-hinge");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  // The Clashes section is on the item's card (niulang-cards replaced the Details window): open it from the header.
  if (!(await page.getByTestId("item-card").count())) await page.getByTestId("item-header").click();
  await page.getByTestId("clash-check").click();
  await expect(page.getByTestId("clash-status")).toContainText("✕ 1 clash", { timeout: 60_000 });
  const row = page.locator('[data-clash="a/b"]');
  await expect(row).toContainText("Blade A and Blade B overlap by 100 mm³ (2.00 mm deep)");
  // The card's status line says it too (problems() in cards.tsx), so it shows without the Clashes section.
  await expect(page.getByTestId("item-card").getByTestId("card-status")).toContainText("✕ Clash: Blade A and Blade B");
  await expect(page.getByTestId("clash-touching")).toContainText("Blade A and Pin");
  await expect(page.getByTestId("clash-touching")).toContainText("Blade B and Pin");
  await expect.poll(() => page.evaluate(() => (window as unknown as { niulangTest: { clashes(): number } }).niulangTest.clashes())).toBe(1);
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/clash.png` });
});
