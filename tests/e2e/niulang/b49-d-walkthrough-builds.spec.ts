/**
 * An assembly walkthrough builds up (batch 49 item 9), on the example Box with two pins: it starts with the parts beside
 * the box, each goes over and in at its step, Back takes it out the same way, the closed box comes last; again on a
 * press; from the middle of a move; an order that can't be built is named; with less motion nothing glides. On Knob arm:
 * the servo lies beside the stand with its horn, and the wires to its plug come with it.
 * Pictures (light and dark) of every step, before and after its parts go in, with W49D_SHOTS=<folder>.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6541 npx playwright test -c niulang/playwright.config.ts --workers=1 b49-d-walkthrough-builds.spec.ts
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203), SHOTS = process.env.W49D_SHOTS, ASM = "box-with-pins";
let c: Awaited<ReturnType<typeof connectSession>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (m: string, p: unknown) => c.call(`niulang.${m}` as never, p as never) as Promise<any>;
type T = { pose(i: string): { translate: [number, number, number] } | undefined };
let home: { id: string; alias: string; transform: { translate: [number, number, number] } }[] = [];

test.beforeAll(async () => {
  c = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "E2E helper" }, WebSocket as never, 30_000, { app: "niulang" });
  await c.call("examples.add" as never, { id: ASM } as never);
  home = (await call("assembly.get", { item: ASM })).instances;
});
test.afterAll(() => {
  c?.close();
  for (const p of [ASM, "knob-arm"]) rmSync(join(readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim(), "projects", p), { recursive: true, force: true });
});

/** Each part's shift from where the assembly has it, by its name. */
const shifts = (page: Page) => page.evaluate((list) => {
  const t = (window as unknown as { niulangTest: T }).niulangTest;
  return Object.fromEntries(list.map((i) => [i.alias, t.pose(i.id)!.translate.map((x, k) => Math.round((x - i.transform.translate[k]!) * 1000) / 1000 + 0)])) as Record<string, [number, number, number]>;
}, home);
const form = (page: Page) => page.getByTestId("walk-form");
/** Standing still for ten frames on end: right after a step's words change, its move hasn't begun yet (a slow machine saw that moment, 2026-12-25). */
const settled = (page: Page) => page.waitForFunction(() => {
  const w = window as unknown as { stillFrames?: number }, f = document.querySelector("[data-testid=walk-form]");
  w.stillFrames = f?.getAttribute("data-moving") === "0" ? (w.stillFrames ?? 0) + 1 : 0;
  if (w.stillFrames < 10) return false;
  w.stillFrames = 0;
  return true;
}, undefined, { polling: "raf", timeout: 15_000 });
const atStep = (page: Page, n: number) => expect(form(page).getByText(`Step ${n} of 5`)).toBeVisible();
async function open(page: Page) {
  await page.goto(`/?item=${ASM}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  if (!(await page.getByTestId("item-card").count())) await page.getByTestId("item-header").click();
  await page.getByTestId("walkthrough-link").getByRole("button", { name: "Open…" }).click();
  await atStep(page, 1);
}
async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(500);
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(SHOTS, `${name}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}
/** Every shift seen from now until nothing moves. */
const watch = (page: Page, alias: string) => page.evaluate(async ({ id, own }) => {
  const t = (window as unknown as { niulangTest: T }).niulangTest, out: number[][] = [], t0 = performance.now(), f = () => document.querySelector("[data-testid=walk-form]")!.getAttribute("data-moving") === "1";
  while (performance.now() - t0 < 6000 && (f() || performance.now() - t0 < 300)) { out.push(t.pose(id)!.translate.map((x, k) => x - own[k]!)); await new Promise((r) => requestAnimationFrame(r)); }
  return out;
}, { id: home.find((i) => i.alias === alias)!.id, own: home.find((i) => i.alias === alias)!.transform.translate });

test.use({ actionTimeout: 15_000 });
test("Niulang: a walkthrough builds the box up, and Back takes it down", async ({ page }) => {
  test.setTimeout(180_000);
  await open(page);
  // Not assembled: the lid and the pins lie on the floor beside the box, which stands.
  await settled(page);
  const laid = await shifts(page);
  expect(laid["Box"]).toEqual([0, 0, 0]);
  expect([laid["Lid"]![2], laid["Pin"]![2], laid["Pin 2"]![2]]).toEqual([-30, -20, -20]);
  for (const p of ["Lid", "Pin", "Pin 2"]) expect(Math.hypot(laid[p]![0], laid[p]![1]), p).toBeGreaterThan(20);
  await shots(page, "box-1");
  const next = form(page).getByRole("button", { name: "Next" }), back = form(page).getByRole("button", { name: "Back" });
  await next.click();
  await atStep(page, 2);
  await settled(page);
  expect(await shifts(page)).toEqual(laid);
  await shots(page, "box-2");

  // The lid: over the box, a moment above it, straight down.
  await next.click();
  const way = await watch(page, "Lid");
  expect(way.length).toBeGreaterThan(10);
  expect(Math.max(...way.map((p) => p[2]!))).toBeGreaterThan(3);
  for (const p of way) if (p[2]! < -0.5) expect(Math.hypot(p[0]!, p[1]!), `through the box at ${p}`).toBeGreaterThan(20);
  await settled(page);
  expect(await shifts(page)).toEqual({ ...laid, Lid: [0, 0, 0] });
  await shots(page, "box-3");
  // Seen again on a press: ends the same.
  await form(page).getByRole("button", { name: "Again", exact: true }).click();
  await expect(form(page)).toHaveAttribute("data-moving", "1");
  await settled(page);
  expect(await shifts(page)).toEqual({ ...laid, Lid: [0, 0, 0] });

  await page.keyboard.press("ArrowRight");
  await atStep(page, 4);
  await settled(page);
  expect(Object.values(await shifts(page)).flat().every((x) => x === 0)).toBe(true);
  await shots(page, "box-4");
  // Back: the pins come out, up first and then beside, and the lid stays.
  await back.click();
  const out = await watch(page, "Pin");
  expect(Math.max(...out.map((p) => p[2]!))).toBeGreaterThan(14);
  await settled(page);
  expect(await shifts(page)).toEqual({ ...laid, Lid: [0, 0, 0] });
  // Quicker than the parts: pressed three times while they move, it still ends where the step says.
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(400);
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(150);
  await page.keyboard.press("ArrowLeft");
  await atStep(page, 2);
  await settled(page);
  expect(await shifts(page)).toEqual(laid);
  for (let k = 0; k < 3; k++) await page.keyboard.press("ArrowRight");
  await atStep(page, 5);
  await settled(page);
  expect(Object.values(await shifts(page)).flat().every((x) => x === 0)).toBe(true);
  await expect(form(page).getByRole("button", { name: "Again", exact: true })).toHaveCount(0);
  await shots(page, "box-5");

  // Somebody moves the pins before the lid: named, nothing refused; and gone once it is put back.
  await call("walkthrough.set", { item: ASM, move: { step: 4, to: 3 } });
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(form(page).getByTestId("walk-order")).toContainText("Nothing there holds Pin yet: it is mated to Lid, and Lid comes only in step 4.");
  await form(page).getByRole("button", { name: "Edit" }).click();
  await expect(form(page).getByRole("combobox", { name: "Which side it comes from" })).toHaveValue("+Z");
  await shots(page, "box-editor");
  await form(page).getByRole("button", { name: "Move later" }).click();
  await expect(form(page).getByTestId("walk-order")).toHaveCount(0);
  await form(page).getByRole("button", { name: "Play" }).click();
  await page.keyboard.press("Escape");
  await expect(form(page)).toHaveCount(0);
  expect(Object.values(await shifts(page)).flat().every((x) => x === 0)).toBe(true);
});

test("Niulang: with less motion a step's parts are shown off their place, then in it, and nothing glides", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  const way = await watch(page, "Lid"), places = new Set(way.map((p) => p.map((x) => x.toFixed(2)).join()));
  expect(places.size).toBeLessThanOrEqual(3);
  await settled(page);
  expect((await shifts(page))["Lid"]).toEqual([0, 0, 0]);
});

test("Niulang: a way in that couldn't be checked says so, and Look again checks it", async ({ page }) => {
  // As the engine leaves it when it stops during a check.
  const at = join(readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim(), "projects", ASM, `${ASM}.cell`, "knowledge/answers.jsonl");
  writeFileSync(at, readFileSync(at, "utf8").split("\n").map((l) => {
    if (!l.includes("assembly-walkthrough")) return l;
    const n = JSON.parse(l) as { steps: { way?: { key: string; unchecked?: string } }[] };
    n.steps[2]!.way = { key: n.steps[2]!.way!.key, unchecked: "the engine stopped" };
    n.steps[3]!.way = { key: n.steps[3]!.way!.key, unchecked: "Pin has no solid to check" };
    return JSON.stringify(n);
  }).join("\n"));
  await open(page);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  const note = form(page).getByTestId("walk-unchecked");
  await expect(note).toContainText("Whether it can go in isn't checked: the engine stopped.");
  await shots(page, "box-unchecked");
  await note.getByRole("button", { name: "Look again" }).click();
  await expect(note).toHaveCount(0, { timeout: 25_000 });
  // Without a solid, looking again never helps: only the reason.
  await page.keyboard.press("ArrowRight");
  await expect(note).toContainText("Pin has no solid to check.");
  await expect(note.getByRole("button")).toHaveCount(0);
});

test("Niulang: a servo wired to a breadboard is laid out whole, and its wires are there once it is in", async ({ page }) => {
  test.setTimeout(150_000);
  await c.call("examples.add" as never, { id: "knob-arm" } as never);
  await call("walkthrough.set", { item: "knob-arm", title: "Arm", steps: [{ title: "The parts" }, { title: "Stand", parts: ["Stand"] }, { title: "Servo", parts: ["Servo"] }, { title: "Arm", parts: ["Arm"] }, { title: "Weight", parts: ["Weight"] }] });
  type Seen = { wires: number; held: string[] };
  const seen = () => page.evaluate(() => (window as unknown as { __niulangWired?: { scene: { seen(): Seen } } }).__niulangWired?.scene.seen());
  await page.goto("/?item=knob-arm");
  await expect.poll(async () => (await seen())?.held, { timeout: 90_000 }).toEqual(["M1"]);
  const all = (await seen())!.wires;
  if (!(await page.getByTestId("item-card").count())) await page.getByTestId("item-header").click();
  await page.getByTestId("walkthrough-link").getByRole("button", { name: "Open…" }).click();
  await expect(form(page).getByText("Step 1 of 5")).toBeVisible();
  // The window draws the horn where the servo lies; the three wires to its plug wait.
  await expect.poll(seen).toEqual({ wires: all - 3, held: [] });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(form(page).getByText("Step 3 of 5")).toBeVisible();
  await expect.poll(seen).toEqual({ wires: all, held: [] });
  await page.keyboard.press("Escape");
  await expect.poll(seen).toEqual({ wires: all, held: ["M1"] });
});
