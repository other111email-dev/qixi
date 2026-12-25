/**
 * An Arduino program, its circuit and an arm in one run (batch 46 item 10, Q0066): the example Knob arm, in Motion. Play
 * moves the arm on screen, the knob lifts it, back and again; with a heavier weight it stalls, and the row and the plot
 * say so; the Code window shows the same run in words.
 *
 * The program is fixtures/firmware/servo-tone, committed built, so this runs without the Arduino tools and Servo library.
 * Run: cd tests/e2e && ZHINU_SAFE_MEM=4G NIULANG_E2E_PORT=6310 ../../scripts/safe-run.sh npx playwright test -c niulang/playwright.config.ts --workers=1 b46-10-servo-arm.spec.ts
 * Pictures (light and dark) with B10_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { cellRow, showWorkspace } from "./workspace.ts";

const ROOT = join(import.meta.dirname, "../../.."), SHOTS = process.env.B10_SHOTS;
const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203) + 1, URL_ = `http://localhost:${PORT}`;
let server: ChildProcess, dir: string;
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  test.setTimeout(90_000);
  dir = mkdtempSync(join(tmpdir(), "servo-arm-"));
  const { ZHINU_WORKSPACE: _w, ...env } = process.env;
  const out = openSync(join(dir, "server.log"), "w");
  server = spawn("node", ["apps/qixi/src/main.ts"], { cwd: ROOT, env: { ...env, QIXI_DEV: "1", QIXI_PORT: String(PORT), ZHINU_KB: join(dir, "kb"), ZHINU_CONFIG_DIR: join(dir, "config") }, stdio: ["ignore", out, out], detached: true });
  closeSync(out);
  await expect.poll(() => fetch(`${URL_}/niulang/`).then((r) => r.ok, () => false), { timeout: 60_000 }).toBe(true);
});
test.afterEach(({}, info) => {
  if (info.status !== info.expectedStatus) console.log(`server: ${server.exitCode ?? server.signalCode ?? "running"}\n${readFileSync(join(dir, "server.log"), "utf8").slice(-3000)}`);
});
test.afterAll(async () => {
  try { process.kill(-server.pid!, "SIGTERM"); } catch { /* it has ended */ }
  await expect.poll(() => fetch(URL_).then(() => true, () => false), { timeout: 20_000 }).toBe(false);
  rmSync(dir, { recursive: true, force: true });
});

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
/** How far a part is turned where it is drawn (deg). */
const turned = async (page: Page, inst: string) => {
  const p = await page.evaluate((i) => (window as unknown as { niulangTest: { pose(i: string): Pose | undefined } }).niulangTest.pose(i), inst);
  return Math.abs((2 * Math.atan2(Math.hypot(...p!.rotate.slice(0, 3)), Math.abs(p!.rotate[3]!)) * 180) / Math.PI);
};

// First: for a person who has never kept a Workspace in Niulang, opening a cell by its address fills it with the whole project.
test("added from Find a cell…, only Knob arm joins the Workspace; its parts are cells, found from the assembly and opened by name", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(`${URL_}/niulang/`);
  await showWorkspace(page);
  const find = page.getByRole("combobox", { name: "Find a cell" }), list = page.locator('[role="listbox"][aria-label="Find a cell: matches"]');
  await find.click();
  await list.getByRole("option", { name: "Knob arm" }).click();
  await expect(page).toHaveURL(/item=knob-arm(&|$)/, { timeout: 60_000 });
  const c = await connectSession(`${URL_.replace("http", "ws")}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never, 10_000);
  await expect.poll(async () => (await c.call("prefs.get", {})).workspace?.niulang).toEqual(["knob-arm"]);
  c.close();

  await page.goto(`${URL_}/niulang/?item=knob-arm`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  const parts = page.getByTestId("assembly-tree").locator("[data-instance]");
  await expect(parts.locator(".nl-g")).toHaveText(["Stand", "Arm", "Weight", "Servo"]);
  // Each is a cell of its own, not a body of this one.
  await expect(parts.locator(".nl-type")).toHaveText(["part", "part", "part", "part"]);
  await parts.first().dblclick();
  await expect(page.getByTestId("breadcrumb")).toContainText("Stand");
  await expect(page.locator("[data-in-place]")).toHaveCount(3); // post, foot and the servo's seat
  await page.keyboard.press("Escape");
  await showWorkspace(page);
  await shots(page, "opened");

  await find.click();
  await find.fill("Weight");
  await list.getByRole("option", { name: /^Weight/ }).first().click();
  await cellRow(page, "Weight").click();
  await expect(page).toHaveURL(/item=knob-arm-weight/, { timeout: 30_000 });
  await expect(page.getByTestId("item-header")).toHaveAttribute("data-cell", "Weight");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await shots(page, "part");
});

test("the knob lifts the arm through the program; a heavier weight stalls it, and the current shows it", async ({ page, context }) => {
  test.setTimeout(240_000);
  const main = await connectSession(`${URL_.replace("http", "ws")}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never, 10_000);
  const { designId } = await main.call("examples.add", { id: "knob-arm" });
  const code = join(dir, "kb/projects/knob-arm/knob-arm/views/code/knob-arm"), FW = join(ROOT, "fixtures/firmware");
  // The Servo library doesn't ship: the test's own program, with its committed build, in the example's place.
  copyFileSync(join(FW, "servo-tone.ino"), join(code, "knob-arm.ino"));
  mkdirSync(join(code, "build"));
  for (const e of ["hex", "elf"]) copyFileSync(join(FW, `servo-tone.${e}`), join(code, "build", `knob-arm.${e}`));
  const c = await connectSession(`${URL_.replace("http", "ws")}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never, 10_000, undefined, { cell: designId });
  const hash = (await c.call("code.list", {})).programs[0]!.sourceHash, j = JSON.parse(readFileSync(join(code, "code.json"), "utf8")) as object;
  writeFileSync(join(code, "code.json"), JSON.stringify({ ...j, build: { ok: true, at: "2026-12-25T00:00:00.000Z", sourceHash: hash, tool: "committed with the test", hex: "build/knob-arm.hex", elf: "build/knob-arm.elf", problems: [] } }));

  await page.goto(`${URL_}/niulang/?item=knob-arm`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const asm = (await (main as any).call("niulang.assembly.get", { item: "knob-arm" })).instances as { id: string }[], arm = asm[1]!.id;
  if (!(await page.getByTestId("item-card").count())) await page.getByTestId("item-header").click();
  await page.getByTestId("motion-link").getByRole("button", { name: "Simulate…" }).click();
  const form = page.getByTestId("motion-form"), row = form.getByTestId("servo-arms");
  await expect(row).toContainText("M1 of", { timeout: 60_000 });
  await shots(page, "set-up");
  await row.getByRole("button", { name: "Play", exact: true }).click();
  await expect(row.getByTestId("servo-arm-says")).toContainText("M1", { timeout: 60_000 });
  expect(await turned(page, arm)).toBeLessThan(5);

  const knob = row.getByRole("slider", { name: "Turn RV1" });
  // What the run itself says of the servo. The knob is at 1300 us, 40 deg, but this program's pulses are 16 to 29 us
  // longer: it asks for 41.6 to 42.9 deg, and the servo follows each change of more than its dead band, 1 deg.
  const says = async () => (await c.call("live.state", {})).state!.parts["M1"]!.servo!;
  const drawnAsRun = () => expect.poll(async () => Math.abs((await turned(page, arm)) - Math.abs((await says()).angle!))).toBeLessThan(0.01);
  await knob.fill("0.4");
  await expect(row.getByTestId("servo-arm-events")).toContainText(/reached 4[23]°/, { timeout: 60_000 });
  await row.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(row.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  const held = await says();
  expect(held.command!).toBeGreaterThan(41.5);
  expect(held.command!).toBeLessThan(43);
  // Its dead band, and a change it is just following.
  expect(Math.abs(held.angle! - held.command!)).toBeLessThan(1.5);
  await drawnAsRun();
  await row.getByRole("button", { name: "Current (mA)" }).click();
  await shots(page, "lifted");
  // Back to the start and forth again: the arm goes along, to the same place.
  const there = await turned(page, arm), time = row.getByRole("slider", { name: "Time in the run" }), end = await time.inputValue();
  await time.fill("0"); // not a moment later: how soon the knob was turned depends on how fast the computer is
  await expect.poll(() => turned(page, arm)).toBeLessThan(5);
  await time.fill(end);
  await expect.poll(() => turned(page, arm)).toBeCloseTo(there, 3);
  // What happened is a way back too: at that moment the arm was where the words say.
  await row.getByTestId("servo-arm-events").getByRole("button").first().click();
  await expect.poll(() => time.inputValue()).not.toBe(end);
  await drawnAsRun();
  const then = (await says()).angle!, words = /reached (\d+)°/.exec((await row.getByTestId("servo-arm-events").innerText()).trim())!;
  expect(Math.abs(then - Number(words[1]))).toBeLessThan(1.5); // within 1 deg of an angle rounded in the words
  await row.getByRole("button", { name: "Stop", exact: true }).click();

  // The weight by hand: click it, type, Enter.
  await form.getByRole("button", { name: /^Weight.*50 g/ }).click();
  const mass = form.getByRole("textbox", { name: /^Mass of Weight/ });
  await mass.fill("250");
  await mass.press("Enter");
  await expect(form.getByRole("button", { name: /^Weight.*250 g/ })).toBeVisible();
  await row.getByRole("button", { name: /^Play/ }).click();
  // It is stalled twice: 250 g pulls it down from level at once, it swings back up from -48 deg at 0.41 s, and at 0.84 s it
  // stands for good where its load is all it has. Only that second time is it still stalled once Pause is pressed.
  await expect(row.getByTestId("servo-arm-events").locator("p").first()).toContainText(/stalled at -2\d°/, { timeout: 90_000 });
  await expect(row.getByTestId("servo-arm-says").locator("[data-doing=stalled]")).toContainText(/stalled at -\d+°.*draws 7\d\d mA/, { timeout: 90_000 });
  await row.getByRole("button", { name: "Pause", exact: true }).click();
  await shots(page, "stalled");
  await row.getByRole("button", { name: "Torque (N·mm)" }).click();
  await shots(page, "stalled-torque");

  // The same run in Zhinü's Code window.
  const z = await context.newPage();
  await z.goto(`${URL_}/?design=${encodeURIComponent(designId)}`);
  const tree = z.getByRole("tree", { name: "Workspace" });
  await expect(z.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await z.getByRole("tab", { name: "Workspace" }).click();
  await tree.getByRole("treeitem", { name: /^Code(,|$)/ }).first().click();
  await expect(z.getByTestId("code-arms")).toContainText("stalled at", { timeout: 30_000 });
  await shots(z, "code");
  // The Code window's Stop ends it for Motion too, and the arm stands as designed.
  await c.call("live.do", { do: "stop" });
  await expect.poll(() => turned(page, arm)).toBeLessThan(0.01);

  // An assembly that is gone doesn't keep the program from playing: the refusal has a button beside it.
  const armsFile = join(code, "..", "servo-arms.json"), good = readFileSync(armsFile, "utf8");
  writeFileSync(armsFile, good.replace('"assembly": "knob-arm"', '"assembly": "gone"'));
  await z.getByRole("toolbar", { name: "Code" }).getByRole("button", { name: /^Run/ }).click();
  const line = z.getByTestId("code-arms");
  await expect(line.getByRole("alert")).toContainText("isn't in this knowledge base any more", { timeout: 30_000 });
  await shots(z, "without");
  await line.getByRole("button", { name: "Play without the arm" }).click();
  await expect.poll(async () => { const s = (await c.call("live.state", {})).state; return s && [s.status, s.assemblies?.length ?? 0]; }, { timeout: 30_000 }).toEqual(["playing", 0]);
  await expect(line.getByRole("alert")).toHaveCount(0);
  await c.call("live.do", { do: "stop" });
  writeFileSync(armsFile, good);
  c.close();
  main.close();
});
