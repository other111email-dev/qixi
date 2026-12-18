/**
 * Drive and clash (batch 17 item 2, Niulang D0118, D0119): the test hinge (blade A with a stop block, blade B on
 * A's top, open 60°, as @niulang/engine test-hinge.ts) mated as a hinge with no angle mate, so B's free turn is
 * what the Drive row drives. Its limits are stored on the joint (given to the drive, as niulang_drive does), the
 * Drive row's "Clashes?" sweeps From → To and says where B meets the stop (60° − 18.92° ≈ 41.08° of turn);
 * clicking that puts the slider there. X checks clashes at the stored positions (open: none).
 * Run: cd tests/e2e && npx playwright test -c niulang/playwright.config.ts --workers=1 drive-clash.spec.ts
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const helper: Actor = { kind: "human", id: "E2E helper" };
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
const IDS = ["e2e-dc-blade-a", "e2e-dc-blade-b", "e2e-dc-hinge"];
const CONTACT = 60 - (2 * Math.atan(1 / 6) * 180) / Math.PI; // ≈ 41.08° of turn from 60° open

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
/** Blade B `deg` open: on A's top (z 2), turned about the pivot (5, 5) (test-hinge.ts bladeB). */
function bladeB(deg: number) {
  const h = (deg * Math.PI) / 360, c = Math.cos(2 * h), s = Math.sin(2 * h);
  return { rotate: [0, 0, Math.sin(h), Math.cos(h)], translate: [5 - (c * 5 - s * 5), 5 - (s * 5 + c * 5), 2] };
}

let c: Awaited<ReturnType<typeof connectSession>>;
let sign = 1;
test.beforeAll(async () => {
  c = await connectSession(RPC, helper, WebSocket as never, 30_000, { app: "niulang" });
  const call = (m: string, p: unknown) => c.call(m as never, p as never) as Promise<unknown>;
  const add = (item: string, itemTitle: string | undefined, title: string, sketch: unknown, length: number) =>
    call("niulang.feature.add", { item, ...(itemTitle ? { itemTitle } : {}), feature: { feature: "pad", title, sketch, length } });
  await add("e2e-dc-blade-a", "DC blade A", "Plate", rect(40, 10, [0, 0], [{ center: [5, 5], diameter: 4 }]), 2);
  await add("e2e-dc-blade-a", undefined, "Stop", rect(5, 10, [35, 0], [], { origin: [0, 0, 2], normal: [0, 0, 1], xDir: [1, 0, 0] }), 2);
  await add("e2e-dc-blade-b", "DC blade B", "Plate", rect(40, 10, [0, 0], [{ center: [5, 5], diameter: 4 }]), 2);
  const dir = join(root(), "projects", "e2e-dc-hinge", "e2e-dc-hinge");
  mkdirSync(join(dir, "views", "assembly"), { recursive: true });
  writeFileSync(join(dir, "README.md"), "---\nid: e2e-dc-hinge\nkind: cell\nschemaVersion: 3\ntitle: Drive-clash hinge\n---\n");
  writeFileSync(join(dir, "views", "assembly", "assembly.json"), JSON.stringify({ id: "asm-e2e-dc-hinge", kind: "assembly", schemaVersion: 1, instances: [
    { id: "a", item: "e2e-dc-blade-a", alias: "Blade A", transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] } },
    { id: "b", item: "e2e-dc-blade-b", alias: "Blade B", transform: bladeB(60) },
  ] }, null, 2));
  const end = (instance: string, ref: string) => ({ instance, ref });
  await call("niulang.mate.add", { assembly: "e2e-dc-hinge", mate: { mate: "concentric", title: "Pivot", a: end("b", "Plate side hole1"), b: end("a", "Plate side hole1") } });
  await call("niulang.mate.add", { assembly: "e2e-dc-hinge", mate: { mate: "coincident", title: "B on A", a: end("b", "Plate start face"), b: end("a", "Plate end face") } });
  // Which way closes it (the turn's sign follows the solve's axis): the sweep that meets the stop.
  const closing = (await call("niulang.clash.sweep", { assembly: "e2e-dc-hinge", instance: "Blade B", from: 0, to: 60, count: 7 })) as { pairs: unknown[] };
  sign = closing.pairs.length ? 1 : -1;
  // Limits given to the drive are stored on the joint (Ben's scissor test): From / To in the app start from them.
  await call("niulang.drive", { assembly: "e2e-dc-hinge", instance: "Blade B", value: 0, min: sign > 0 ? 0 : -60, max: sign > 0 ? 60 : 0 });
});

test.afterAll(() => {
  c?.close();
  for (const id of IDS) rmSync(join(root(), "projects", id), { recursive: true, force: true });
});

test("Niulang: the Drive row's Clashes? says where the free turn meets the stop; X checks clashes", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/?item=e2e-dc-hinge");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  const row = page.getByTestId("drive-row");
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.getByLabel("What to drive").selectOption({ label: "Blade B: turn about Plate side hole1's axis" });
  // From / To are the stored ones.
  await expect(row.getByLabel("From (°)")).toHaveValue(sign > 0 ? "0" : "-60");
  await expect(row.getByLabel("To (°)")).toHaveValue(sign > 0 ? "60" : "0");

  await row.getByTestId("drive-sweep").click();
  const found = row.getByTestId("drive-contact");
  // Opening → closing (From 0 to 60): first contact; closed → open (−60 to 0): where it comes clear. The same place.
  await expect(found).toContainText(sign > 0 ? /^Clash at 4\d\.\d+° \(Blade A and Blade B\)$/ : /^Clash until -4\d\.\d+° \(Blade A and Blade B\)$/, { timeout: 90_000 });
  const at = Number(await found.getAttribute("data-value"));
  expect(Math.abs(Math.abs(at) - CONTACT)).toBeLessThan(0.6);
  await found.click();
  await expect.poll(async () => Number(await row.getByTestId("drive-value").getAttribute("data-value"))).toBeCloseTo(at, 3);

  // X: Check clashes at the stored positions (60° open): none; the card's Clashes section says so.
  await page.getByTestId("viewer").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("x");
  if (!(await page.getByTestId("item-card").count())) await page.getByTestId("item-header").click();
  await expect(page.getByTestId("clash-status")).toContainText("✓ No clashes", { timeout: 60_000 });
});
