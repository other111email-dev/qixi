/**
 * Mechanisms (batch 43 n1, Niulang 0243): two wheels on a plate's pins, coupled by hand with the arrow's own card: the
 * readings offer "gear", the card asks for the teeth (never guessed), Keep stores it; the Drive row then turns both, 20 : 40,
 * and its "Clashes?" finds where wheel B's peg meets the plate's post. In a machine that uses the gearbox, the same row
 * offers the wheels inside it. Everything is removed again. Screenshots (light and dark) with N1_SHOTS=<folder>.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6050 npx playwright test -c niulang/playwright.config.ts --workers=1 b43-n1-mechanisms.spec.ts
 */
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const SHOTS = process.env.N1_SHOTS;
const helper: Actor = { kind: "human", id: "E2E helper" };
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
const IDS = ["e2e-n1-plate", "e2e-n1-wheel-a", "e2e-n1-wheel-b", "e2e-n1-gearbox", "e2e-n1-machine"];
const on = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
const circle = (id: string, x: number, y: number, d: number) => ({ id, type: "circle", center: [x, y], radius: d / 2 });
const line = (id: string, from: [number, number], to: [number, number]) => ({ id, type: "line", from, to });

let c: Awaited<ReturnType<typeof connectSession>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (m: string, p: unknown) => c.call(m as never, p as never) as Promise<any>;
let gear: string | undefined;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  c = await connectSession(`ws://localhost:${PORT}/rpc`, helper, WebSocket as never, 30_000, { app: "niulang" });
  const pad = (item: string, itemTitle: string | undefined, title: string, elements: unknown[], length: number, plane?: unknown) =>
    call("niulang.feature.add", { item, ...(itemTitle ? { itemTitle } : {}), feature: { feature: "pad", title, sketch: { title, elements, ...(plane ? { plane } : {}) }, length } });
  await pad(IDS[0]!, "Base plate", "Plate", [line("b", [-20, -30], [60, -30]), line("r", [60, -30], [60, 30]), line("t", [60, 30], [-20, 30]), line("l", [-20, 30], [-20, -30]), circle("hole1", 0, 0, 4), circle("hole2", 30, 0, 4)], 2);
  await pad(IDS[0]!, undefined, "Post", [circle("post", 45, 0, 4)], 10, on(2));
  await pad(IDS[1]!, "Wheel A", "Wheel", [circle("rim", 0, 0, 20), circle("hole1", 0, 0, 4), circle("mark", 6, 0, 3)], 4);
  await pad(IDS[2]!, "Wheel B", "Wheel", [circle("rim", 0, 0, 40), circle("hole1", 0, 0, 4)], 4);
  await pad(IDS[2]!, undefined, "Peg", [circle("peg", 0, 15, 4)], 4, on(-4));
  await call("niulang.assembly.create", { title: "Gearbox", id: IDS[3], parts: [{ item: IDS[0] }, { item: IDS[1] }, { item: IDS[2] }] });
  const [p, a, b] = (await call("niulang.assembly.get", { item: IDS[3] })).instances.map((i: { id: string }) => i.id);
  const add = (mate: unknown) => call("niulang.mate.add", { assembly: IDS[3], mate });
  const end = (instance: string, ref: string) => ({ instance, ref });
  await add({ mate: "concentric", title: "A's pin", a: end(a, "Wheel side hole1"), b: end(p, "Plate side hole1") });
  await add({ mate: "coincident", title: "A on the plate", a: end(a, "Wheel start face"), b: end(p, "Plate end face") });
  await add({ mate: "concentric", title: "B's pin", a: end(b, "Wheel side hole1"), b: end(p, "Plate side hole2") });
  await add({ mate: "distance", title: "B over the plate", offset: 12, a: end(b, "Wheel start face"), b: end(p, "Plate end face") });
});
test.afterEach(async () => {
  if (gear) await call("niulang.mate.remove", { assembly: IDS[3], mate: gear }).catch(() => undefined);
  gear = undefined;
});
test.afterAll(() => {
  c?.close();
  for (const id of IDS) rmSync(join(root(), "projects", id), { recursive: true, force: true });
});

async function open(page: Page, item: string) {
  await page.goto(`/?item=${item}`);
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
/** Where a point of the assembly is on the page. */
async function onPage(page: Page, at: number[]) {
  const p = await hook(page, (t, x) => t.project(x), at), box = (await page.getByTestId("viewer").boundingBox())!;
  return { x: box.x + p.x, y: box.y + p.y };
}
/** How far a part is turned about z where it is drawn (°). */
const spun = async (page: Page, inst: string) => { const q = (await hook(page, (t, x) => t.pose(x), inst))!.rotate; return (2 * Math.atan2(q[2]!, q[3]!) * 180) / Math.PI; };

test("Niulang: an arrow between two wheels offers gear and asks for a belt's teeth; the Drive row turns both and finds the clash", async ({ page }) => {
  test.setTimeout(240_000);
  await open(page, IDS[3]!);
  const inst = (await call("niulang.assembly.get", { item: IDS[3] })).instances as { id: string; alias: string }[];
  const [, a, b] = inst.map((i) => i.id) as [string, string, string];
  // From the front, both rims in sight: the arrow goes from wheel A's to wheel B's.
  for (let i = 0; i < 2; i++) {
    await page.waitForTimeout(400);
    await hook(page, (t) => t.setCamera({ position: [15, -150, 70], target: [15, 0, 5], up: [0, 0, 1] }));
  }
  const from = await onPage(page, [0, -10, 4]), to = await onPage(page, [30, -20, 16]);
  await page.getByTestId("viewer").hover();
  await page.keyboard.press("j");
  await expect(page.getByTestId("mate-capture")).toBeVisible();
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2 + 10, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId("mate-hud")).toContainText("Wheel side rim", { timeout: 20_000 });
  if (!(await page.getByTestId("item-card").count())) await page.getByTestId("item-header").click();
  const prop = page.getByTestId("mate-proposal");
  // A belt's teeth aren't known from the wheels: the card asks.
  await prop.getByRole("button", { name: "belt", exact: true }).click();
  await expect(page.getByTestId("mate-question")).toContainText("How many teeth has each pulley", { timeout: 20_000 });
  await expect(prop.getByLabel("Teeth or Ø, first : second")).toHaveValue("");
  // The two rims touch, so as gears they say their ratio themselves; other teeth are typed over it.
  await prop.getByRole("button", { name: "gear", exact: true }).click();
  const teeth = prop.getByLabel("Teeth, first : second");
  await expect(teeth).toHaveValue("20 : 40", { timeout: 20_000 });
  await expect(page.getByTestId("mate-question")).toHaveCount(0);
  await teeth.fill("18:36");
  await teeth.press("Enter");
  await expect(page.getByTestId("mate-after")).toContainText("18 : 36 (gear)", { timeout: 20_000 });
  await shots(page, "gear-proposal");
  await prop.getByRole("button", { name: /Keep/ }).click();
  const row = page.getByTestId("mates").locator(".nl-mate", { hasText: "gear" });
  await expect(row).toHaveCount(1, { timeout: 20_000 });
  gear = (await row.getAttribute("data-mate"))!;
  await expect(row.getByLabel("Teeth, first : second")).toHaveValue("18 : 36");
  await page.getByTestId("item-card").getByRole("button", { name: "Close" }).click();

  // The Drive row: wheel A 60° turns wheel B 30° the other way.
  const drive = page.getByTestId("drive-row");
  const label = `${inst[1]!.alias}: turn about`;
  const option = await drive.getByLabel("What to drive").locator("option", { hasText: label }).first().getAttribute("value");
  await drive.getByLabel("What to drive").selectOption(option!);
  await drive.getByTestId("drive-slider").fill("60");
  await expect(drive.getByTestId("drive-status")).toContainText("ms a frame");
  // "ms a frame" is there from the first frame, at 0°: wait for this one, then for the wheels to be drawn there.
  await expect(drive.getByTestId("drive-value")).toHaveAttribute("data-value", "60");
  await expect.poll(async () => Math.abs(await spun(page, a))).toBeCloseTo(60, 1);
  const ta = await spun(page, a), tb = await spun(page, b);
  expect(Math.abs(ta)).toBeCloseTo(60, 1);
  expect(tb / ta).toBeCloseTo(-0.5, 2);
  await shots(page, "gear-drive");
  // "Clashes?": the peg meets the post one way round.
  await drive.getByTestId("drive-sweep").click();
  await expect(drive.getByTestId("drive-contact")).toContainText(/^Clash (at|until) -?1\d\d(\.\d+)?° \(.*Base plate.* and .*Wheel B.*\)$/, { timeout: 120_000 });
  await shots(page, "gear-clash");
});

/** Wheel A driven to 60° from its row, with the gear in place. */
async function driveTo60(page: Page, a: string) {
  const drive = page.getByTestId("drive-row");
  await drive.getByLabel("What to drive").selectOption(`free:${a}:0`);
  await drive.getByTestId("drive-slider").fill("60");
  await expect(drive.getByTestId("drive-value")).toHaveAttribute("data-value", "60");
  await expect.poll(async () => Math.abs(await spun(page, a))).toBeCloseTo(60, 1);
}
/** The model the window has now is marked, and `other` waits until it has been read again. */
const marked = (page: Page) => hook(page, (t) => { (window as unknown as { was: unknown }).was = (t as unknown as { model(): unknown }).model(); });
const other = (page: Page) => expect.poll(() => hook(page, (t) => (t as unknown as { model(): unknown }).model() !== (window as unknown as { was: unknown }).was), { timeout: 30_000 }).toBe(true);
const wheelGear = async () => {
  const [, a, b] = (await call("niulang.assembly.get", { item: IDS[3] })).instances.map((i: { id: string }) => i.id) as [string, string, string];
  gear = (await call("niulang.mate.add", { assembly: IDS[3], mate: { mate: "gear", title: "Gears", a: { instance: a, ref: "Wheel side hole1" }, b: { instance: b, ref: "Wheel side hole1" }, ratio: [20, 40] } })).mate.id;
  return [a, b] as const;
};

test("Niulang: a joint driven before the assembly has been read again after a mate's change stays where it was put", async ({ page }) => {
  test.setTimeout(180_000);
  // The answers to the assembly's readings are held while `holding`: a slow server.
  const held: (() => void)[] = [];
  let holding = false;
  await page.routeWebSocket(/\/rpc/, (ws) => {
    const there = ws.connectToServer();
    ws.onMessage((m) => { if (holding && (JSON.parse(String(m)) as { method?: string }).method === "niulang.open") held.push(() => there.send(m)); else there.send(m); });
  });
  const [a, b] = await wheelGear();
  await open(page, IDS[3]!);
  if (!(await page.getByTestId("item-card").count())) await page.getByTestId("item-header").click();
  const teeth = page.getByTestId("mates").locator(".nl-mate", { hasText: "gear" }).getByLabel("Teeth, first : second");
  await expect(teeth).toHaveValue("20 : 40", { timeout: 20_000 });
  holding = true;
  await teeth.fill("20:60");
  await teeth.press("Enter");
  // The mates are the new ones, the parts not read again yet: the row can be used.
  await expect.poll(() => held.length, { timeout: 20_000 }).toBeGreaterThan(0);
  await expect(teeth).toHaveValue("20 : 60");
  await page.getByTestId("item-card").getByRole("button", { name: "Close" }).click();
  await driveTo60(page, a);
  await marked(page);
  holding = false;
  for (const f of held.splice(0)) f();
  await other(page);
  await expect(page.getByTestId("drive-value")).toHaveAttribute("data-value", "60");
  await expect.poll(async () => Math.abs(await spun(page, a))).toBeCloseTo(60, 1);
  expect((await spun(page, b)) / (await spun(page, a))).toBeCloseTo(-1 / 3, 2);
});

test("Niulang: a part changed while a joint is driven comes in where the joint has it", async ({ page }) => {
  test.setTimeout(180_000);
  const [a] = await wheelGear();
  await open(page, IDS[3]!);
  await driveTo60(page, a);
  // Wheel A gets thicker, and its new shape comes late: after the row is back at 60°.
  let go = () => {}, asked = 0;
  const later = new Promise<void>((r) => { go = r; });
  await page.route((u) => decodeURIComponent(u.href).includes(IDS[1]!), async (r) => { asked++; await later; await r.continue(); });
  await marked(page);
  const wheel = Object.values((await call("niulang.item.get", { item: IDS[1] })).bodies as { body: { id: string } }[])[0]!.body.id;
  const pad = (await call("niulang.body.get", { body: wheel })).features[0].feature.id as string;
  await call("niulang.feature.edit", { feature: pad, set: { length: 5 } });
  await other(page);
  await expect.poll(() => asked, { timeout: 20_000 }).toBeGreaterThan(0);
  await expect(page.getByTestId("drive-value")).toHaveAttribute("data-value", "60");
  const loaded = await page.getByTestId("viewer").getAttribute("data-loaded");
  go();
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", loaded!, { timeout: 30_000 });
  await expect.poll(async () => Math.abs(await spun(page, a))).toBeCloseTo(60, 1);
  await expect(page.getByTestId("drive-value")).toHaveAttribute("data-value", "60");
  await call("niulang.feature.edit", { feature: pad, set: { length: 4 } });
});

test("Niulang: in a machine, the gearbox's own wheels turn from the same Drive row", async ({ page }) => {
  test.setTimeout(180_000);
  const g = await call("niulang.assembly.get", { item: IDS[3] });
  const [, a, b] = g.instances.map((i: { id: string }) => i.id);
  gear = (await call("niulang.mate.add", { assembly: IDS[3], mate: { mate: "gear", title: "Gears", a: { instance: a, ref: "Wheel side hole1" }, b: { instance: b, ref: "Wheel side hole1" }, ratio: [20, 40] } })).mate.id;
  if (!(await call("niulang.items.list", {})).some((i: { id: string }) => i.id === IDS[4])) await call("niulang.assembly.create", { title: "Machine", id: IDS[4], parts: [{ item: IDS[1] }, { item: IDS[3] }] });
  const gb = (await call("niulang.assembly.get", { item: IDS[4] })).instances[1].id as string;
  await open(page, IDS[4]!);
  const drive = page.getByTestId("drive-row");
  await expect(drive).toBeVisible({ timeout: 30_000 });
  await drive.getByLabel("What to drive").selectOption(`free:${gb}/${a}:0`);
  await drive.getByTestId("drive-slider").fill("60");
  await expect(drive.getByTestId("drive-status")).toContainText("ms a frame");
  expect((await spun(page, `${gb}/${b}`)) / (await spun(page, `${gb}/${a}`))).toBeCloseTo(-0.5, 2);
  await shots(page, "nested-drive");
});
