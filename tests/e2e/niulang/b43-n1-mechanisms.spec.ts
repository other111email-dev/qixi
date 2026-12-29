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
import { inkOnFaces } from "./ink-faces.ts";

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

/** One of a wheel's pads, by its place in the tree. */
const padOf = async (item: string) => {
  const wheel = ((await call("niulang.item.get", { item })).bodies as { body: { id: string } }[])[0]!.body.id;
  return (await call("niulang.body.get", { body: wheel })).features[0].feature.id as string;
};
const thick = (feature: string, length: number) => call("niulang.feature.edit", { feature, set: { length } });
const at = (page: Page, value: string) => expect(page.getByTestId("drive-value")).toHaveAttribute("data-value", value, { timeout: 20_000 });
const shown = async (page: Page) => Number(await page.getByTestId("viewer").getAttribute("data-loaded"));
/** What `f` changes comes to the window: another model, drawn. */
async function readAgain(page: Page, f: () => Promise<unknown>) {
  const n = await shown(page);
  await marked(page);
  await f();
  await other(page);
  await expect.poll(() => shown(page), { timeout: 30_000 }).toBeGreaterThan(n);
}

test("Niulang: a part whose new shape comes after the joint was moved is put where the joint has it", async ({ page }) => {
  test.setTimeout(180_000);
  const [, a] = (await call("niulang.assembly.get", { item: IDS[3] })).instances.map((i: { id: string }) => i.id) as [string, string];
  const pad = await padOf(IDS[1]!);
  let go = () => {}, asked = 0;
  const later = new Promise<void>((r) => { go = r; });
  try {
    await open(page, IDS[3]!);
    await driveTo60(page, a);
    // Wheel A gets thicker, and its new shape comes late.
    await page.route((u) => decodeURIComponent(u.href).includes(IDS[1]!), async (r) => { asked++; await later; await r.continue(); });
    const n = await shown(page);
    await marked(page);
    await thick(pad, 5);
    await other(page);
    await expect.poll(() => asked, { timeout: 20_000 }).toBeGreaterThan(0);
    // Moved meanwhile by hand, so that only the view can lose it.
    await page.getByTestId("drive-slider").fill("25");
    await at(page, "25");
    await expect.poll(async () => Math.abs(await spun(page, a))).toBeCloseTo(25, 1);
    expect(await shown(page)).toBe(n);
    go();
    await expect.poll(() => shown(page), { timeout: 30_000 }).toBeGreaterThan(n);
    expect(Math.abs(await spun(page, a))).toBeCloseTo(25, 1);
  } finally {
    go();
    await thick(pad, 4);
  }
});

test("Niulang: ink on a part stays where it is in the file while a joint turns the part", async ({ page }) => {
  test.setTimeout(180_000);
  const [, a] = (await call("niulang.assembly.get", { item: IDS[3] })).instances.map((i: { id: string }) => i.id) as [string, string];
  const pad = await padOf(IDS[2]!);
  const spaces = async () => ((await call("kb.ink.list", {})).spaces as { space: string }[]).map((x) => x.space).filter((x) => x.startsWith(`view:${IDS[3]}@`));
  type Mark = { id: string; world?: { kind: string; points: number[][] }[] };
  const marks = async () => (await Promise.all((await spaces()).map(async (space) => (await call("kb.ink.get", { space })).ink as Mark[]))).flat();
  const places = async () => (await marks()).flatMap((m) => (m.world ?? []).filter((w) => w.kind !== "flat").map((w) => w.points));
  try {
    await open(page, IDS[3]!);
    for (let i = 0; i < 2; i++) {
      await page.waitForTimeout(400);
      await hook(page, (t) => t.setCamera({ position: [-10, -40, 90], target: [0, 0, 5], up: [0, 0, 1] }));
    }
    await inkOnFaces(page);
    // A line on wheel A's top, beside its axis.
    const from = await onPage(page, [-8, -2, 6]), to = await onPage(page, [-4, 2, 6]);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await places()).length, { timeout: 15_000 }).toBe(1);
    await page.keyboard.press("d");
    await expect(page.locator(".uink[data-drawing=on]")).toHaveCount(0);
    const drawn = await places();
    expect(drawn[0]!.length).toBeGreaterThan(0);
    expect(drawn[0]![0]![0]!).toBeCloseTo(-8, 0);
    await driveTo60(page, a);
    // Another part changes, so the assembly is read and drawn again with wheel A at 60°.
    await readAgain(page, () => thick(pad, 5));
    await at(page, "60");
    await expect.poll(async () => Math.abs(await spun(page, a))).toBeCloseTo(60, 1);
    await page.waitForTimeout(2000); // time for a write that mustn't come
    expect(await places()).toEqual(drawn);
  } finally {
    await thick(pad, 4);
    for (const space of await spaces()) await call("kb.ink.remove", { space, ids: ((await call("kb.ink.get", { space })).ink as Mark[]).map((m) => m.id) });
  }
});

test("Niulang: ink drawn on a part while a joint turns it stays on the part: shown with it, back with the slider, there after a reload", async ({ page }) => {
  test.setTimeout(180_000);
  const [, a] = (await call("niulang.assembly.get", { item: IDS[3] })).instances.map((i: { id: string }) => i.id) as [string, string];
  const spaces = async () => ((await call("kb.ink.list", {})).spaces as { space: string }[]).map((x) => x.space).filter((x) => x.startsWith(`view:${IDS[3]}@`));
  type Mark = { id: string; strokes: { points: { x: number; y: number }[] }[]; world?: { kind: string; lost?: boolean; points: number[][] }[] };
  const marks = async () => (await Promise.all((await spaces()).map(async (space) => (await call("kb.ink.get", { space })).ink as Mark[]))).flat();
  // On wheel A's top, in its own places (it stands on the origin): from the rim's middle inwards.
  const own = [[-8, -2, 6], [-4, 2, 6]];
  const turned = (p: number[], deg: number) => { const r = deg * Math.PI / 180; return [p[0]! * Math.cos(r) - p[1]! * Math.sin(r), p[0]! * Math.sin(r) + p[1]! * Math.cos(r), p[2]!]; };
  /** Pixels of the ink layer's canvas (draw mode off) near a point of the assembly. */
  const inked = async (p: number[]) => {
    const q = await onPage(page, p);
    return page.evaluate(({ x, y }) => [...document.querySelectorAll<HTMLCanvasElement>("canvas.uink-passive")].some((el) => {
      const r = el.getBoundingClientRect(), k = el.width / (r.width || 1);
      const d = el.width ? el.getContext("2d")!.getImageData((x - r.left - 4) * k, (y - r.top - 4) * k, 8 * k, 8 * k).data : [];
      return d.some((v, i) => i % 4 === 3 && v > 40);
    }), q);
  };
  const mid = [-6, 0, 6];
  const view = async () => {
    for (let i = 0; i < 2; i++) {
      await page.waitForTimeout(400);
      await hook(page, (t) => t.setCamera({ position: [-10, -40, 90], target: [0, 0, 5], up: [0, 0, 1] }));
    }
  };
  try {
    await open(page, IDS[3]!);
    await driveTo60(page, a);
    const angle = await spun(page, a);
    expect(Math.abs(angle)).toBeCloseTo(60, 1);
    await view();
    await inkOnFaces(page);
    const from = await onPage(page, turned(own[0]!, angle)), to = await onPage(page, turned(own[1]!, angle));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await marks()).length, { timeout: 15_000 }).toBe(1);
    await page.keyboard.press("d");
    await expect(page.locator(".uink[data-drawing=on]")).toHaveCount(0);
    // Kept where the wheel has it at rest, both the reading and the stroke.
    const kept = (await marks())[0]!;
    const w = kept.world![0]!;
    expect(w).toMatchObject({ kind: "surface" });
    expect(w.lost).toBeUndefined();
    for (const [i, p] of [w.points[0]!, w.points.at(-1)!].entries()) expect(Math.hypot(...p.map((v, k) => v - own[i]![k]!))).toBeLessThan(0.3);
    // On the wheel where it was drawn, and not where the wheel has it at rest.
    await expect.poll(() => inked(turned(mid, angle))).toBe(true);
    expect(await inked(mid)).toBe(false);
    // From another camera the 3D view draws it, on the wheel too: a right-click there is the ink's.
    await hook(page, (t) => t.setCamera({ position: [20, -50, 80], target: [0, 0, 5], up: [0, 0, 1] }));
    await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-in-model", "1");
    const menu = async (p: number[]) => { const q = await onPage(page, p); await page.mouse.click(q.x, q.y, { button: "right" }); };
    await menu(turned(mid, angle));
    await expect(page.getByTestId("ink-menu")).toBeVisible();
    await page.getByRole("menuitem", { name: "Clear the selection" }).click();
    await view();
    // The slider goes back: so does the ink, and on the way it is between.
    for (const v of ["20", "0"]) {
      await page.getByTestId("drive-slider").fill(v);
      await at(page, v);
      await expect.poll(async () => inked(turned(mid, await spun(page, a)))).toBe(true);
      expect(await inked(turned(mid, angle))).toBe(false);
    }
    await page.waitForTimeout(1500); // time for a write that mustn't come
    expect((await marks())[0]).toEqual(kept);
    await page.reload();
    await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
    await view();
    await expect.poll(() => inked(mid), { timeout: 15_000 }).toBe(true);
    expect(await inked(turned(mid, angle))).toBe(false);
    expect((await marks())[0]).toEqual(kept);
  } finally {
    for (const space of await spaces()) await call("kb.ink.remove", { space, ids: ((await call("kb.ink.get", { space })).ink as Mark[]).map((m) => m.id) });
  }
});

test("Niulang: an angle isn't taken over by another movement, nor by a joint that was gone meanwhile", async ({ page }) => {
  test.setTimeout(180_000);
  const g = await call("niulang.assembly.get", { item: IDS[3] });
  const [p, a] = g.instances.map((i: { id: string }) => i.id) as [string, string];
  const stood = g.instances[1].transform.translate as number[];
  const add = async (mate: unknown) => (await call("niulang.mate.add", { assembly: IDS[3], mate })).mate.id as string;
  const remove = (mate: string) => call("niulang.mate.remove", { assembly: IDS[3], mate });
  const face = ((await call("niulang.mates.get", { assembly: IDS[3] })).mates as { id: string; title: string }[]).find((m) => m.title === "A on the plate")!.id;
  let ground: string | undefined, off = false;
  const hold = async () => { ground = await add({ mate: "ground", title: "A held", a: { instance: a, ref: "Wheel start face" } }); };
  const free = async () => { const x = ground!; ground = undefined; await remove(x); };
  try {
    await open(page, IDS[3]!);
    const value = page.getByTestId("drive-value"), what = page.getByTestId("drive-row").getByLabel("What to drive");
    const joint = what.locator(`option[value="free:${a}:0"]`);
    // Held for a moment, wheel A can't be driven; free again, it starts from where it stands.
    await driveTo60(page, a);
    await hold();
    await expect(value).toHaveCount(0, { timeout: 20_000 });
    await free();
    await at(page, "0");
    expect(Math.abs(await spun(page, a))).toBeLessThan(0.1);
    // A walkthrough opened while it is held: the joint doesn't come back under it.
    await driveTo60(page, a);
    await hold();
    await expect(joint).toHaveCount(0, { timeout: 20_000 });
    await expect(value).toHaveCount(0);
    if (!(await page.getByTestId("item-card").count())) await page.getByTestId("item-header").click();
    await page.getByTestId("walkthrough-link").getByRole("button", { name: "Open…" }).click();
    await expect(page.getByTestId("walk-form")).toBeVisible();
    await free();
    await expect(joint).toHaveCount(1, { timeout: 20_000 });
    await expect(what).toHaveValue("");
    await page.getByTestId("walk-form").getByRole("button", { name: "Close" }).click();
    await page.getByTestId("item-card").getByRole("button", { name: "Close" }).click();
    // Off the plate's face the first movement is a slide along the pin: 60° doesn't become millimetres.
    await driveTo60(page, a);
    off = true;
    await remove(face);
    await expect(joint).toContainText("slide", { timeout: 20_000 });
    await at(page, "0");
    const now = (await hook(page, (t, x) => t.pose(x), a))!;
    now.translate.forEach((x, k) => expect(x).toBeCloseTo(stood[k]!, 2));
  } finally {
    if (ground) await remove(ground);
    if (off) await add({ mate: "coincident", title: "A on the plate", a: { instance: a, ref: "Wheel start face" }, b: { instance: p, ref: "Plate end face" } });
  }
});

test("Niulang: popped out and docked again, the parts stay where the slider says", async ({ page }) => {
  test.setTimeout(180_000);
  const [, a] = (await call("niulang.assembly.get", { item: IDS[3] })).instances.map((i: { id: string }) => i.id) as [string, string];
  await open(page, IDS[3]!);
  await driveTo60(page, a);
  type W = { niulangTest: unknown; old: unknown };
  const old = () => page.evaluate(() => { const w = window as unknown as W; w.old = w.niulangTest; });
  /** In the view made anew, once its parts are in. */
  const there = async () => {
    await expect.poll(() => page.evaluate((x) => { const w = window as unknown as W; return w.niulangTest !== w.old && !!(w.niulangTest as Hook).pose(x); }, a), { timeout: 30_000 }).toBe(true);
    expect(Math.abs(await spun(page, a))).toBeCloseTo(60, 1);
  };
  await old();
  const popup = page.waitForEvent("popup"), view = page.locator(".dv-groupview", { has: page.getByTestId("viewer") });
  await view.hover();
  await view.getByRole("button", { name: "Pop out", exact: true }).click();
  const pop = await popup;
  await expect(pop.getByTestId("viewer").locator("canvas.viewer")).toHaveCount(1, { timeout: 15_000 });
  await there();
  await expect(pop.getByTestId("drive-value")).toHaveAttribute("data-value", "60");
  await old();
  await pop.getByRole("button", { name: "Dock", exact: true }).click();
  await expect(page.getByTestId("viewer").locator("canvas.viewer")).toHaveCount(1, { timeout: 15_000 });
  await there();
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
