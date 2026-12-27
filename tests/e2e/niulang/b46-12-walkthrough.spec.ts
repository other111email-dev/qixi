/**
 * A walkthrough of an assembly by hand (batch 46 item 12, Niulang 0260): drafted from the mates, played with the buttons
 * and the arrow keys, the whole assembly in view at every step also in a small window; changed by hand; an agent plays
 * it here; what changed under a step is said; driving a joint ends it; closing puts parts and view back; the design stays.
 * Pictures (light and dark) with W12_SHOTS=<folder>.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5712 npx playwright test -c niulang/playwright.config.ts --workers=1 b46-12-walkthrough.spec.ts
 */
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const SHOTS = process.env.W12_SHOTS;
const ASM = "walk-box";
const CELLS = [ASM, "walk-base", "walk-lid", "walk-screw"];
const helper: Actor = { kind: "human", id: "E2E helper" };
let c: Awaited<ReturnType<typeof connectSession>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (m: string, p: unknown) => c.call(`niulang.${m}` as never, p as never) as Promise<any>;
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
const dirs = new Set<string>();
const clean = () => { for (const d of dirs) rmSync(join(root(), d), { recursive: true, force: true }); };

type P = [number, number];
const rect = (x0: number, y0: number, x1: number, y1: number) => ([[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]] as [P, P][]).map(([from, to], i) => ({ id: "abcd"[i], type: "line", from, to }));
const circle = (id: string, x: number, y: number, r: number) => ({ id, type: "circle", center: [x, y], radius: r });
const plane = (z = 0) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
const add = (item: string, itemTitle: string, title: string, elements: unknown[], length: number, z = 0) => call("feature.add", { item, itemTitle, feature: { feature: "pad", title, sketch: { title, plane: plane(z), elements }, length } });

test.beforeAll(async () => {
  test.setTimeout(240_000);
  c = await connectSession(`ws://localhost:${PORT}/rpc`, helper, WebSocket as never, 30_000, { app: "niulang" });
  await add("walk-base", "Base", "Base", rect(0, 0, 60, 40), 12);
  await add("walk-lid", "Lid", "Lid", [...rect(0, 0, 60, 40), circle("h1", 8, 8, 1.7), circle("h2", 52, 32, 1.7)], 3);
  await add("walk-screw", "Screw", "Shank", [circle("o", 0, 0, 1.5)], 12);
  await add("walk-screw", "Screw", "Head", [circle("o", 0, 0, 2.8)], 2, 12);
  await call("assembly.create", { id: ASM, title: "Box with a lid", parts: [{ item: "walk-base" }, { item: "walk-lid" }, { item: "walk-screw", qty: 2 }] });
  const at = (await call("assembly.get", { item: ASM })).instances as { id: string; alias: string }[];
  const i = (a: string) => at.find((x) => x.alias === a)!.id;
  const mate = (m: unknown) => call("mate.add", { assembly: ASM, mate: m });
  await mate({ mate: "ground", title: "Base stays", a: { instance: i("Base"), ref: "Base start face" } });
  await mate({ mate: "coincident", title: "Lid on the base", a: { instance: i("Lid"), ref: "Lid start face" }, b: { instance: i("Base"), ref: "Base end face" } });
  await mate({ mate: "coincident", title: "Lid flush at the front", a: { instance: i("Lid"), ref: "Lid side a" }, b: { instance: i("Base"), ref: "Base side a" }, flip: true });
  await mate({ mate: "coincident", title: "Lid flush at the side", a: { instance: i("Lid"), ref: "Lid side d" }, b: { instance: i("Base"), ref: "Base side d" }, flip: true });
  for (const [s, h] of [["Screw", "h1"], ["Screw 2", "h2"]] as const) {
    await mate({ mate: "concentric", title: `${s} in the lid`, a: { instance: i(s), ref: "Shank side o" }, b: { instance: i("Lid"), ref: `Lid side ${h}` } });
    await mate({ mate: "coincident", title: `${s}'s head on the lid`, a: { instance: i(s), ref: "Head start face" }, b: { instance: i("Lid"), ref: "Lid end face" } });
  }
  for (const r of await call("items.list", {}) as { id: string; dir: string }[]) if (CELLS.includes(r.id)) dirs.add(r.dir);
});
test.afterAll(async () => { c?.close(); clean(); });

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(700);
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.evaluate((s) => { document.documentElement.dataset["theme"] = s; }, scheme);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SHOTS, `${name}-${scheme}.png`) });
  }
}
type T = { pose(i: string): { translate: [number, number, number] } | undefined; project(p: number[]): { x: number; y: number } | undefined; camera(): { position: number[]; target: number[] } };
const hook = <R,>(page: Page, f: (t: T, a: never) => R, a?: unknown) => page.evaluate(([src, x]) => (new Function("t", "a", `return (${src})(t, a)`))((window as unknown as { niulangTest: T }).niulangTest, x) as never, [f.toString(), a] as const) as Promise<R>;

/** Every corner of every part, where it is drawn, inside the picture. */
const SIZE: Record<string, [number, number, number, number, number, number]> = { Base: [0, 0, 0, 60, 40, 12], Lid: [0, 0, 0, 60, 40, 3], Screw: [-2.8, -2.8, 0, 2.8, 2.8, 14], "Screw 2": [-2.8, -2.8, 0, 2.8, 2.8, 14] };
async function allInView(page: Page, ids: Record<string, string>) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThan(80); // there is a picture
  const out = await hook(page, (t, a: { ids: Record<string, string>; size: Record<string, number[]>; w: number; h: number }) => {
    const bad: string[] = [];
    for (const [name, id] of Object.entries(a.ids)) {
      const at = t.pose(id)!.translate, s = a.size[name]!;
      for (const x of [s[0]!, s[3]!]) for (const y of [s[1]!, s[4]!]) for (const z of [s[2]!, s[5]!]) {
        const p = t.project([at[0] + x, at[1] + y, at[2] + z]);
        if (!p || p.x < 0 || p.y < 0 || p.x > a.w || p.y > a.h) bad.push(`${name}: ${JSON.stringify(p)}`);
      }
    }
    return bad;
  }, { ids, size: SIZE, w: box.width, h: box.height });
  expect(out).toEqual([]);
}

/** Standing still for ten frames on end: right after a step's words change, its move hasn't begun yet (a slow machine saw that moment, 2026-12-25). */
const stillFor = (page: Page) => page.waitForFunction(() => {
  const w = window as unknown as { stillFrames?: number }, f = document.querySelector("[data-testid=walk-form]");
  w.stillFrames = f?.getAttribute("data-moving") === "0" ? (w.stillFrames ?? 0) + 1 : 0;
  if (w.stillFrames < 10) return false;
  w.stillFrames = 0;
  return true;
}, undefined, { polling: "raf", timeout: 15_000 });

test.use({ actionTimeout: 15_000 });
test("Niulang: a walkthrough drafted, played, changed, played by an agent, and the design stays", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto(`/?item=${ASM}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  const design = (await call("assembly.get", { item: ASM })).instances as { id: string; alias: string; transform: { translate: number[] } }[];
  const ids = Object.fromEntries(design.map((i) => [i.alias, i.id]));
  const z = async (a: string) => (await hook(page, (t, i: string) => t.pose(i), ids[a]))!.translate[2];
  const zOf = (a: string) => design.find((i) => i.alias === a)!.transform.translate[2]!;
  if (!(await page.getByTestId("item-card").count())) await page.getByTestId("item-header").click();
  const camera = await hook(page, (t) => t.camera());
  await page.getByTestId("walkthrough-link").getByRole("button", { name: "Open…" }).click();
  const form = page.getByTestId("walk-form");
  await form.getByRole("button", { name: "Draft from the mates" }).click();

  // The draft: said to be one, only what the mates say.
  await expect(form.getByText("Step 1 of 3")).toBeVisible({ timeout: 25_000 }); // the first use starts the geometry engine and loads the parts (measured 8 s cold, 1 s after)
  await expect(form.getByTestId("walk-proposed")).toContainText("Proposed from the mates, not checked");
  await expect(page.getByTestId("item-card")).toHaveCount(0);
  const x = async (a: string) => (await hook(page, (t, i: string) => t.pose(i), ids[a]))!.translate[0];
  const still = () => stillFor(page);
  // It builds up (batch 49 item 9): the parts to come lie on the floor beside the base.
  expect(await z("Lid")).toBeCloseTo(0, 3);
  expect(Math.abs(await x("Lid")) + Math.abs(await z("Lid") - zOf("Lid"))).toBeGreaterThan(5);
  const beside = await x("Screw 2");
  await shots(page, "draft-1");
  await form.getByRole("button", { name: "Next" }).click();
  await expect(form).toContainText(/Mated to Base: .*Lid on the base \(coincident\)/);
  await still();
  expect(await z("Lid")).toBeCloseTo(zOf("Lid"), 3);
  expect(await x("Screw 2")).toBeCloseTo(beside, 3); // its turn hasn't come
  await allInView(page, ids);
  await shots(page, "draft-2");
  await page.keyboard.press("ArrowRight");
  await expect(form.getByText("Step 3 of 3")).toBeVisible();
  await expect(form).toContainText("Screw × 2");
  await still();
  expect(await z("Screw 2")).toBeCloseTo(zOf("Screw 2"), 3);
  await allInView(page, ids);
  await shots(page, "draft-3");
  await page.keyboard.press("ArrowRight"); // the last: stays
  await page.keyboard.press("ArrowLeft");
  await expect(form.getByText("Step 2 of 3")).toBeVisible();
  await still();
  expect(await x("Screw 2")).toBeCloseTo(beside, 3); // taken out again
  await page.keyboard.press("ArrowRight");

  // A small window, wide and then narrow: still the whole of it at every step.
  const win = page.locator(".dv-groupview", { has: page.getByTestId("view-window") });
  await win.getByRole("button", { name: "Maximise" }).click();
  for (const [width, height] of [[700, 420], [400, 560]] as const) {
    await page.setViewportSize({ width, height });
    for (const n of [2, 1, 3]) {
      while (Number(await form.getAttribute("data-step")) !== n) await page.keyboard.press(Number(await form.getAttribute("data-step")) > n ? "ArrowLeft" : "ArrowRight");
      await page.waitForTimeout(700);
      await still();
      await allInView(page, ids);
      await expect(form.getByRole("button", { name: "Back" })).toBeInViewport({ ratio: 0.9 });
    }
    await shots(page, `small-${width}`);
  }
  await page.setViewportSize({ width: 1360, height: 820 });
  const restore = win.getByRole("button", { name: "Restore" });
  if (await restore.count()) await restore.click();

  // By hand: words, an angle, a click on a part, together or apart.
  await form.getByRole("button", { name: "Keep" }).click();
  await expect(form.getByTestId("walk-proposed")).toHaveCount(0);
  await form.getByRole("button", { name: "Edit" }).click();
  // The other kind, a finished assembly explained: its steps stand their parts apart, or not.
  await form.getByRole("button", { name: "Explains it finished" }).click();
  await expect(form.getByRole("button", { name: "Explains it finished" })).toHaveAttribute("aria-pressed", "true");
  await form.getByRole("textbox", { name: "What the step says" }).fill("Put both screws in from above.");
  await form.getByRole("textbox", { name: "What the step says" }).press("Enter");
  await expect.poll(async () => (await call("walkthrough.get", { item: ASM })).walkthroughs[0].walkthrough.steps[2].text).toBe("Put both screws in from above.");
  await form.getByRole("textbox", { name: "How far apart (mm)" }).fill("30");
  await form.getByRole("textbox", { name: "How far apart (mm)" }).press("Enter");
  await expect.poll(() => z("Screw")).toBeCloseTo(zOf("Screw") + 30, 3);
  await form.getByRole("button", { name: "Use the angle now" }).click();
  await expect(form.getByRole("button", { name: "Any angle" })).toBeVisible();
  await page.waitForTimeout(600);
  const lid = (await hook(page, (t, p: number[]) => t.project(p), [30, 20, 15]))!, canvas = (await page.getByTestId("viewer").boundingBox())!;
  await page.mouse.click(canvas.x + lid.x, canvas.y + lid.y);
  await expect(form.getByTestId("walk-parts").getByRole("button", { name: "Lid" })).toBeVisible();
  await shots(page, "editor");
  await form.getByTestId("walk-parts").getByRole("button", { name: "Lid" }).click();
  await expect(form.getByTestId("walk-parts").getByRole("button", { name: "Lid" })).toHaveCount(0);
  // Someone else saves the same words while they are typed here: the typed ones stay, and are saved.
  const says = form.getByRole("textbox", { name: "What the step says" });
  await says.fill("Put both screws in, ");
  await call("walkthrough.set", { item: ASM, edit: { step: 3, text: "Ada's words" } });
  await page.waitForTimeout(800);
  await says.press("End");
  await page.keyboard.type("heads up.");
  await expect(says).toHaveValue("Put both screws in, heads up.");
  await says.press("Enter");
  await expect.poll(async () => (await call("walkthrough.get", { item: ASM })).walkthroughs[0].walkthrough.steps[2].text).toBe("Put both screws in, heads up.");
  // Two clicks in the same instant are two changes.
  await form.getByTestId("walk-parts").evaluate((el) => { for (const b of [...el.querySelectorAll<HTMLButtonElement>("button.chip.on")]) b.click(); });
  await expect(form.getByTestId("walk-parts").locator("button.chip.on")).toHaveCount(0);
  await call("walkthrough.set", { item: ASM, edit: { step: 3, parts: [ids["Screw"], ids["Screw 2"]], state: "apart" } });
  await expect(form.getByTestId("walk-parts").locator("button.chip.on")).toHaveCount(2);
  // Gone closer to look: a change leaves the view there; the next step has it all again.
  const eye = async () => { const k = await hook(page, (t) => t.camera()); return Math.hypot(...k.position.map((x, i) => x - k.target[i]!)); };
  await page.waitForTimeout(600);
  const far = await eye(), mid = (await page.getByTestId("viewer").boundingBox())!;
  await page.mouse.move(mid.x + mid.width * 0.6, mid.y + mid.height * 0.4);
  for (let k = 0; k < 12; k++) await page.mouse.wheel(0, -240);
  await expect.poll(eye).toBeLessThan(far * 0.6);
  await page.waitForTimeout(500);
  const near = await eye();
  await form.getByRole("button", { name: "Together" }).click();
  await expect.poll(() => z("Screw")).toBeCloseTo(zOf("Screw"), 3);
  await page.waitForTimeout(700);
  expect(Math.abs(await eye() - near)).toBeLessThan(near * 0.02);
  await form.getByRole("button", { name: "Apart" }).click();
  await form.getByRole("button", { name: "Back" }).click();
  await page.waitForTimeout(800);
  await allInView(page, ids);
  await form.getByRole("button", { name: "Next" }).click();
  await form.getByRole("button", { name: "Play" }).click();

  // Closed with Esc: parts and view as they were.
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect.poll(() => z("Screw")).toBeCloseTo(zOf("Screw"), 6);
  const back = await hook(page, (t) => t.camera());
  back.position.forEach((x, k) => expect(x).toBeCloseTo(camera.position[k]!, 3));

  // The part changes: the step says so. An agent plays it in this window.
  await call("feature.edit", { feature: "walk-lid-pad-1", set: { length: 4 } });
  const bot = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "agent", id: "e2e-agent", model: "test-model", provider: "playwright (not an AI)" }, WebSocket as never, 30_000);
  await expect.poll(async () => ((await bot.call("niulang.walkthrough.play" as never, { item: ASM, step: 1 } as never)) as { delivered: number }).delivered).toBe(1);
  await expect(form.getByText("Step 2 of 3")).toBeVisible();
  await expect(form.getByTestId("walk-issues")).toContainText("Lid has another shape now.");
  await shots(page, "changed");
  await form.getByRole("button", { name: "Still right" }).click();
  await expect(form.getByTestId("walk-issues")).toHaveCount(0);
  bot.close();

  // The exploded view takes the parts: the walkthrough ends.
  await page.getByTestId("viewer").focus().catch(() => undefined);
  await page.keyboard.press("Shift+E");
  await expect(form).toHaveCount(0);
  await expect.poll(async () => Math.abs((await z("Screw")) - zOf("Screw")) + Math.abs((await z("Lid")) - zOf("Lid"))).toBeGreaterThan(1);
  // And opening it ends the exploded view.
  await page.getByTestId("walkthrough-link").getByRole("button", { name: "Open…" }).click();
  await expect(form.getByText("Step 1 of 3")).toBeVisible();
  await expect.poll(() => z("Lid")).toBeCloseTo(zOf("Lid"), 1);
  await form.getByRole("button", { name: "Close walkthrough" }).click();
  const after = (await call("assembly.get", { item: ASM })).instances as typeof design;
  after.forEach((i, k) => { if (!i.alias.startsWith("Screw")) expect(i.transform).toEqual(design[k]!.transform); });
});

test("Niulang: the example with a walkthrough; it and Motion end each other", async ({ page }) => {
  test.setTimeout(180_000);
  dirs.add("projects/box-with-pins");
  expect(await c.call("examples.add" as never, { id: "box-with-pins" } as never) as unknown).toMatchObject({ item: "box-with-pins", made: true });
  await page.goto("/?item=box-with-pins");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  const parts = (await call("assembly.get", { item: "box-with-pins" })).instances as { id: string; alias: string; transform: { translate: number[] } }[];
  const lid = parts.find((i) => i.alias === "Lid")!, up = async () => (await hook(page, (t, i: string) => t.pose(i), lid.id))!.translate[2] - lid.transform.translate[2]!;
  const card = async () => { if (!(await page.getByTestId("item-card").count())) await page.getByTestId("item-header").click(); };
  const form = page.getByTestId("walk-form"), motion = page.getByTestId("motion-form");
  await card();
  await page.getByTestId("walkthrough-link").getByRole("button", { name: "Open…" }).click();
  await expect(form.getByText("Step 1 of 5")).toBeVisible();
  await expect(form.getByTestId("walk-issues")).toHaveCount(0);
  await shots(page, "example-1");
  await expect.poll(up).toBeCloseTo(-30, 3); // beside the box, on its floor
  // Motion starts: the walkthrough ends, the lid is back.
  await card();
  await page.getByTestId("motion-link").getByRole("button", { name: "Simulate…" }).click();
  await expect(motion).toBeVisible();
  await expect(form).toHaveCount(0);
  await expect.poll(up).toBeCloseTo(0, 3);
  // The walkthrough starts: Motion ends, and its closing doesn't put the parts back under the step.
  await card();
  await page.getByTestId("walkthrough-link").getByRole("button", { name: "Open…" }).click();
  await expect(motion).toHaveCount(0);
  await expect.poll(up).toBeCloseTo(-30, 3);
  await page.waitForTimeout(600);
  expect(await up()).toBeCloseTo(-30, 3);
});
