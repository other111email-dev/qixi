/**
 * Generated machine parts (batch 43 n2, Niulang 0244) by hand, in the windows that are there: the Library's SpurGear with
 * its inputs, its picture and what it says; Place puts it into the open assembly. An arrow from one gear's bore to the
 * other's offers "gear" first with the teeth filled in and nothing to ask; Keep, and the Drive row turns both in mesh.
 * The rack, the pulley and the spring are looked at in the Library. Everything is removed again. Screenshots (light and
 * dark) with N2_SHOTS=<folder>.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6052 npx playwright test -c niulang/playwright.config.ts --workers=1 b43-n2-machine-parts.spec.ts
 */
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const SHOTS = process.env.N2_SHOTS;
const helper: Actor = { kind: "human", id: "E2E helper" };
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
const PLATE = "e2e-n2-plate", ASM = "e2e-n2-gears";
const line = (id: string, from: [number, number], to: [number, number]) => ({ id, type: "line", from, to });
const circle = (id: string, x: number, y: number, d: number) => ({ id, type: "circle", center: [x, y], radius: d / 2 });

let c: Awaited<ReturnType<typeof connectSession>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (m: string, p: unknown) => c.call(m as never, p as never) as Promise<any>;
let before = new Set<string>();
test.beforeEach(async () => {
  test.setTimeout(180_000);
  before = new Set(readdirSync(join(root(), "projects")));
  c = await connectSession(`ws://localhost:${PORT}/rpc`, helper, WebSocket as never, 30_000, { app: "niulang" });
  await call("niulang.feature.add", { item: PLATE, itemTitle: "Gear plate", feature: { feature: "pad", title: "Plate", sketch: { title: "Plate", elements: [line("b", [-20, -25], [50, -25]), line("r", [50, -25], [50, 25]), line("t", [50, 25], [-20, 25]), line("l", [-20, 25], [-20, -25]), circle("hole1", 0, 0, 5), circle("hole2", 25, 0, 5)] }, length: 2 } });
  await call("niulang.assembly.create", { title: "Gears (e2e)", id: ASM, parts: [{ item: PLATE }] });
});
test.afterEach(() => {
  c?.close();
  for (const p of readdirSync(join(root(), "projects"))) if (!before.has(p)) rmSync(join(root(), "projects", p), { recursive: true, force: true });
});

async function open(page: Page) {
  await page.goto(`/?item=${ASM}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
}
async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.evaluate((s) => { document.documentElement.dataset["theme"] = s; }, scheme);
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(SHOTS, `${name}-${scheme}.png`) });
  }
}
type Hook = { project(p: number[]): { x: number; y: number }; setCamera(c: unknown): void; pose(i: string): { translate: number[]; rotate: number[] } | undefined };
const hook = <T,>(page: Page, f: (t: Hook, a: never) => T, a?: unknown) => page.evaluate(([src, x]) => (0, eval)(`(${src})`)((window as unknown as { niulangTest: Hook }).niulangTest, x), [f.toString(), a] as const) as Promise<T>;
async function onPage(page: Page, at: number[]) {
  const p = await hook(page, (t, x) => t.project(x), at), box = (await page.getByTestId("viewer").boundingBox())!;
  return { x: box.x + p.x, y: box.y + p.y };
}
const spun = async (page: Page, inst: string) => { const q = (await hook(page, (t, x) => t.pose(x), inst))!.rotate; return (2 * Math.atan2(q[2]!, q[3]!) * 180) / Math.PI; };

test("Niulang: gears, a rack, a pulley and a spring in the Library; Place puts a gear into the assembly", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1500, height: 1000 });
  await open(page);
  await page.locator("header.bar").getByRole("button", { name: "Library", exact: true }).click();
  const lib = page.getByLabel("Library view"), cell = (n: string) => lib.getByLabel("Cell", { exact: true }).locator(`[data-cell="${n}"]`).click();
  const inputs = lib.getByLabel("Inputs", { exact: true }), card = lib.getByLabel("3D preview", { exact: true });
  const ready = (id: string) => expect(lib.locator(`[data-recipe="${id}"]`)).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  for (const [name, id, says] of [["GearRack", "rack-m1-z20-w10-h10", "62.8319 mm long"], ["TimingPulley", "pulley-xl-z20-w10-b5", "For XL belts (5.08 mm pitch): pitch Ø 32.3403 mm"], ["CompressionSpring", "spring-d1-od10-l30-n6", "solid at 8 mm"]] as const) {
    await cell(name);
    await ready(id);
    await expect(card.locator("[data-about]")).toContainText(says);
    await card.scrollIntoViewIfNeeded();
    await shots(page, `library-${id.split("-")[0]}`);
  }
  await cell("SpurGear");
  await ready("gear-m1-z20-w10-b5");
  await inputs.getByLabel("Teeth", { exact: true }).fill("24");
  await ready("gear-m1-z24-w10-b5");
  await expect(card.locator("[data-about]")).toContainText("Pitch Ø 24 mm, outside Ø 26 mm");
  await card.scrollIntoViewIfNeeded();
  await shots(page, "library-gear");
  // Too few teeth: said in words, nothing to place.
  await inputs.getByLabel("Teeth", { exact: true }).fill("5");
  await expect(lib.getByRole("alert", { name: "Not in the domain" })).toContainText("at least 9");
  await expect(lib.getByRole("button", { name: "Place in Gears (e2e)" })).toBeDisabled();
  await inputs.getByLabel("Teeth", { exact: true }).fill("24");
  await ready("gear-m1-z24-w10-b5");
  await lib.getByRole("button", { name: "Place in Gears (e2e)" }).click();
  await expect(lib.getByRole("status", { name: "Placed" })).toContainText("Spur gear module 1, 24 teeth, 10 wide, bore 5: built", { timeout: 120_000 });
  expect((await call("niulang.assembly.get", { item: ASM })).instances.map((i: { view: { item: { id: string } } }) => i.view.item.id)).toContain("gear-m1-z24-w10-b5");
});

test("Niulang: an arrow between two generated gears says their teeth itself; the Drive row turns them in mesh", async ({ page }) => {
  test.setTimeout(240_000);
  const place = (teeth: string) => call("niulang.library.place", { cell: "SpurGear", inputs: { module: "1", teeth, width: "6", bore: "5" }, assembly: ASM });
  const a = (await place("20")).instance as string, b = (await place("30")).instance as string;
  const plate = (await call("niulang.assembly.get", { item: ASM })).instances[0].id;
  const end = (instance: string, ref: string) => ({ instance, ref });
  for (const [i, h] of [[a, "hole1"], [b, "hole2"]] as const) {
    await call("niulang.mate.add", { assembly: ASM, mate: { mate: "concentric", flip: true, title: `${h} shaft`, a: end(i, "axis"), b: end(plate, `Plate side ${h}`) } });
    await call("niulang.mate.add", { assembly: ASM, mate: { mate: "coincident", title: `${h} flat`, a: end(i, "bottom face"), b: end(plate, "Plate end face") } });
  }
  await open(page);
  // From the front and above: the far wall of each bore is in sight.
  for (let i = 0; i < 2; i++) {
    await page.waitForTimeout(400);
    await hook(page, (t) => t.setCamera({ position: [12.5, -55, 75], target: [12.5, 0, 5], up: [0, 0, 1] }));
  }
  const from = await onPage(page, [0, 2.5, 7]), to = await onPage(page, [25, 2.5, 7]);
  await page.getByTestId("viewer").hover();
  await page.keyboard.press("j");
  await expect(page.getByTestId("mate-capture")).toBeVisible();
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2 + 10, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId("mate-hud")).toContainText(/axis|bore/, { timeout: 20_000 });
  if (!(await page.getByTestId("item-card").count())) await page.getByTestId("item-header").click();
  const prop = page.getByTestId("mate-proposal");
  await expect(prop.getByLabel("Teeth, first : second")).toHaveValue("20 : 30", { timeout: 20_000 });
  await expect(page.getByTestId("mate-question")).toHaveCount(0);
  await shots(page, "gears-proposal");
  await prop.getByRole("button", { name: /Keep/ }).click();
  await expect(page.getByTestId("mates").locator(".nl-mate", { hasText: "gear" }).first()).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("item-card").getByRole("button", { name: "Close" }).click();
  const drive = page.getByTestId("drive-row");
  const option = await drive.getByLabel("What to drive").locator("option", { hasText: "20 teeth" }).first().getAttribute("value");
  await drive.getByLabel("What to drive").selectOption(option!);
  await drive.getByTestId("drive-slider").fill("40");
  await expect(drive.getByTestId("drive-status")).toContainText("ms a frame");
  const ta = await spun(page, a), tb = await spun(page, b);
  // A tooth of one stands in a space of the other.
  const off = (((tb + (ta * 20) / 30 - 180) / 12 - 0.5) % 1 + 1) % 1;
  expect(Math.min(off, 1 - off)).toBeLessThan(0.01);
  await shots(page, "gears-drive");
  await drive.getByTestId("drive-sweep").click();
  await expect(drive.getByTestId("drive-contact")).toContainText(/No clash/i, { timeout: 120_000 });
});
