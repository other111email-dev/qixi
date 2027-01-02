/**
 * The breadboard and the arm in one picture (batch 47 items 1a, 1, 1b, 3): the example Knob arm opens on its assembly with
 * the breadboard beside it, the servo that is wired is the one that holds the arm, and with one Play the potentiometer
 * under the mouse moves it. On the breadboard alone a hole and a leg are clicked and heard as their net and pin, and a pin
 * picked elsewhere lights its hole. No library here, so all but the servo is drawn plain: that is what must turn (1a).
 *
 * The program is fixtures/firmware/servo-tone, committed built, so this runs without the Arduino tools and Servo library.
 * Run: cd tests/e2e && ZHINU_SAFE_MEM=4G NIULANG_E2E_PORT=6320 ../../scripts/safe-run.sh npx playwright test -c niulang/playwright.config.ts --workers=1 b47-a-breadboard.spec.ts
 * Pictures (light and dark) with B47_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Anchor, connectSession } from "@zhinu/core";

type XY = { x: number; y: number };
type W = {
  __niulangWired: { viewer: { project(p: number[]): XY; depthAt(x: number, y: number): number | undefined }; scene: { screenOf(ref: string, body?: string): XY | undefined; screenOfPoint(ref: string, point: string): XY | undefined; spotsLit(): number; drawsOf(): { ref: string }[]; arms(): Record<string, number>; angles(): Record<string, number> } };
  niulangTest: { pose(i: string): { rotate: number[] } | undefined };
};
const ROOT = join(import.meta.dirname, "../../.."), SHOTS = process.env.B47_SHOTS;
const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203) + 1, URL_ = `http://localhost:${PORT}`;
let server: ChildProcess, dir: string;
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  test.setTimeout(90_000);
  dir = mkdtempSync(join(tmpdir(), "b47-a-"));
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
  mkdirSync(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.evaluate((s) => { document.documentElement.dataset["theme"] = s; }, scheme);
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(SHOTS, `${name}-${scheme}.png`) });
  }
}
/** How far a part of the assembly is turned where it is drawn (deg). */
const turned = async (page: Page, inst: string) => {
  const p = await page.evaluate((i) => (window as unknown as W).niulangTest.pose(i), inst);
  return Math.abs((2 * Math.atan2(Math.hypot(...p!.rotate.slice(0, 3)), Math.abs(p!.rotate[3]!)) * 180) / Math.PI);
};

test("one picture, one servo, one Play: the potentiometer on the breadboard moves the arm; holes and legs are the schematic's nets and pins", async ({ page }) => {
  test.setTimeout(300_000);
  const ws = `${URL_.replace("http", "ws")}/rpc`, join_ = (cell?: string) => connectSession(ws, { kind: "human", id: "Ben" }, WebSocket as never, 10_000, undefined, cell ? { cell } : undefined);
  const main = await join_(), { designId } = await main.call("examples.add", { id: "knob-arm" });
  const code = join(dir, "kb/projects/knob-arm/knob-arm.cell/views/code/knob-arm"), FW = join(ROOT, "fixtures/firmware");
  copyFileSync(join(FW, "servo-tone.ino"), join(code, "knob-arm.ino"));
  mkdirSync(join(code, "build"));
  for (const e of ["hex", "elf"]) copyFileSync(join(FW, `servo-tone.${e}`), join(code, "build", `knob-arm.${e}`));
  const c = await join_(designId);
  const hash = (await c.call("code.list", {})).programs[0]!.sourceHash, j = JSON.parse(readFileSync(join(code, "code.json"), "utf8")) as object;
  writeFileSync(join(code, "code.json"), JSON.stringify({ ...j, build: { ok: true, at: "2026-12-25T00:00:00.000Z", sourceHash: hash, tool: "committed with the test", hex: "build/knob-arm.hex", elf: "build/knob-arm.elf", problems: [] } }));

  // ---------- 3: the assembly, with the breadboard beside it ----------
  await page.goto(`${URL_}/niulang/?item=knob-arm`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  // The servo's horn is the breadboard's to turn, once its own cell's shape is read: one servo, the assembly's.
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__niulangWired?.scene.drawsOf().map((x) => x.ref)), { timeout: 90_000 }).toEqual(["M1"]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const asm = (await (main as any).call("niulang.assembly.get", { item: "knob-arm" })).instances as { id: string; alias: string }[], arm = asm.find((x) => x.alias === "Arm")!.id;
  await expect(page.getByTestId("run-row")).toHaveCount(1);
  await shots(page, "assembly");
  const horn = () => page.evaluate(() => (window as unknown as W).__niulangWired.scene.angles()["M1"]!), hornAtRest = await horn();
  // The picture and the place of the run's words: they stay when it begins and the words change, so a knob aimed at is still there.
  const sizes = async () => [(await page.locator(".nl-canvas").first().boundingBox())!.height, (await page.getByTestId("run-clock").boundingBox())!.width], atRest = await sizes();
  await page.getByTestId("run-play").click();
  await expect.poll(async () => (await c.call("live.state", {})).state?.status, { timeout: 60_000 }).toBe("playing");
  await expect(page.getByTestId("run-clock")).toContainText("playing");
  expect(await sizes()).toEqual(atRest);
  const at = async (ref: string, body?: string) => { const box = (await page.locator(".nl-canvas").first().boundingBox())!, p = (await page.evaluate(([r, b]) => (window as unknown as W).__niulangWired.scene.screenOf(r!, b), [ref, body] as const))!; return { x: box.x + p.x, y: box.y + p.y }; };
  const knob = await at("RV1", "knob"), before = (await c.call("live.state", {})).state!.parts["RV1"]!.position!;
  await page.mouse.move(knob.x, knob.y + 2);
  await page.mouse.down();
  await page.mouse.move(knob.x + 60, knob.y + 2, { steps: 10 });
  await page.mouse.up();
  // Said when it fails: a picture that moved under the hand, or a turn that never reached the run.
  const after = await at("RV1", "knob"), clock = await page.getByTestId("run-clock").innerText();
  await expect.poll(async () => (await c.call("live.state", {})).state!.parts["RV1"]!.position!, { message: `the knob was pressed at ${knob.x.toFixed(0)}, ${knob.y.toFixed(0)} and is at ${after.x.toFixed(0)}, ${after.y.toFixed(0)}; the page's run says "${clock}"` }).toBeGreaterThan(before + 0.2);
  const says = async () => (await c.call("live.state", {})).state!.parts["M1"]!.servo!;
  await expect.poll(async () => Math.abs((await says()).angle!), { timeout: 60_000 }).toBeGreaterThan(20);
  await page.getByTestId("run-play").click(); // Pause
  await expect.poll(async () => (await c.call("live.state", {})).state?.status).toBe("paused");
  // The arm stands where the run says.
  await expect.poll(async () => Math.abs((await turned(page, arm)) - Math.abs((await says()).angle!))).toBeLessThan(0.1);
  await shots(page, "assembly-turned");
  // Motion's rows show the same run, and then only they have a Play.
  if (!(await page.getByTestId("item-card").count())) await page.getByTestId("item-header").click();
  await page.getByTestId("motion-link").getByRole("button", { name: "Simulate…" }).click();
  await expect(page.getByTestId("servo-arms")).toContainText("M1 of", { timeout: 60_000 });
  await expect(page.getByTestId("run-row")).toHaveCount(1);
  await c.call("live.do", { do: "stop" });
  await expect.poll(() => turned(page, arm)).toBeLessThan(0.01);
  await expect.poll(horn).toBe(hornAtRest); // the horn goes back with it
  await page.locator(".nl-strength-close").click(); // the Close of Motion's own rows; the card with the other one makes way for them

  // Moved as one piece, and kept.
  const was = await at("RV1");
  await page.getByRole("button", { name: "Breadboard…" }).click();
  const form = page.getByTestId("breadboard-place"), y = form.getByRole("textbox", { name: "y (mm)" });
  await y.fill(String(Number(await y.inputValue()) - 40));
  await y.press("Enter");
  await expect(form).toHaveCount(0);
  await expect.poll(async () => { const now = await at("RV1"); return Math.hypot(now.x - was.x, now.y - was.y); }).toBeGreaterThan(8);
  expect(JSON.parse(readFileSync(join(dir, "kb/projects/knob-arm/knob-arm.cell/views/breadboard/place.json"), "utf8"))).toMatchObject({ schemaVersion: 1, saved: { by: { id: "Ben" } } });

  // A click on the arm is the assembly's own: what the person has selected elsewhere stays.
  const rv1 = (await c.call("wiring.get", {})).parts.find((p) => p.ref === "RV1")!, pin2 = { type: "pin", id: rv1.symbol!.uuid, pin: "2", path: rv1.symbol!.path } as Anchor;
  await c.call("selection.set", { origin: "schematic", anchors: [pin2], board: [] });
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__niulangWired.scene.spotsLit())).toBe(2);
  const onArm = await page.evaluate(() => (window as unknown as W).__niulangWired.viewer.project([20, -18, 88]));
  // The cell's card, open since Motion, lies over the arm (and has a Remove button for each mate): away with it first.
  await page.getByTestId("item-card").getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByTestId("item-card")).toHaveCount(0);
  const nowBox = (await page.locator(".nl-canvas").first().boundingBox())!, armXY = { x: nowBox.x + onArm.x, y: nowBox.y + onArm.y };
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, armXY)).toBe("CANVAS");
  await page.mouse.click(armXY.x, armXY.y);
  await page.waitForTimeout(500);
  expect((await c.call("selection.get", {}))?.anchors).toMatchObject([{ type: "pin", pin: "2" }]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mates = async () => (await (main as any).call("niulang.mates.get", { assembly: "knob-arm" })).mates.length as number;
  expect(await mates()).toBe(9);
  // Space plays the run from the picture; not while a joint is driven (both would move the same parts).
  const status = async () => (await c.call("live.state", {})).state?.status;
  await page.keyboard.press("Space");
  await expect.poll(status, { timeout: 60_000 }).toBe("playing");
  await c.call("live.do", { do: "stop" });
  await expect.poll(status).not.toBe("playing");
  const drives = page.getByRole("combobox", { name: "What to drive" });
  await drives.selectOption({ index: 1 });
  await expect(page.getByTestId("drive-play")).toBeVisible();
  await page.locator(".nl-canvas").first().focus();
  await page.keyboard.press("Space");
  await page.waitForTimeout(1000);
  expect(await status()).not.toBe("playing");
  await page.getByRole("button", { name: "Stop driving" }).click();
  // Paused, a joint may be driven; the same run going on takes the parts back.
  await page.getByTestId("run-play").click();
  await expect.poll(status, { timeout: 60_000 }).toBe("playing");
  await c.call("live.do", { do: "pause" });
  await expect.poll(status).toBe("paused");
  await drives.selectOption({ index: 1 });
  await expect(page.getByTestId("drive-play")).toBeVisible();
  await c.call("live.do", { do: "play" });
  await expect(page.getByTestId("drive-play")).toHaveCount(0);
  await c.call("live.do", { do: "stop" });

  // Without a program it can still be moved and taken out; and a place that is refused says why.
  const servoCell = join(dir, "kb/projects/knob-arm/knob-arm-servo.cell/views/3d/connect.json"), away = (f: string) => renameSync(f, `${f}.away`), back = (f: string) => renameSync(`${f}.away`, f);
  away(code);
  await page.goto(`${URL_}/niulang/?item=knob-arm`);
  const move = page.getByRole("button", { name: "Breadboard…" });
  await expect(move).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("run-row")).toHaveCount(0);
  await move.click();
  // Its place forgotten: it still stands in the assembly, beside the parts, by itself (Q0072).
  await page.getByRole("button", { name: "Back beside it" }).click();
  await expect.poll(async () => (await c.call("wiring.get", {})).place).toBeUndefined();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__niulangWired?.scene.screenOf("RV1") !== undefined)).toBe(true);
  await move.click();
  away(servoCell);
  await page.getByRole("combobox", { name: "Which part M1 is" }).selectOption({ label: "Servo" });
  await page.getByTestId("breadboard-place").getByRole("button", { name: "Save" }).click();
  await expect(page.locator(".nl-wired-foot")).toContainText("Servo doesn't say where its wires go");
  await shots(page, "refused");
  back(servoCell);
  await page.getByTestId("breadboard-place").getByRole("button", { name: "Save" }).click();
  await expect(move).toBeVisible();
  await expect(page.locator(".nl-wired-foot")).not.toContainText("Servo doesn't say");
  back(code);
  expect(await mates()).toBe(9);

  // ---------- 1: the breadboard alone, its holes and legs ----------
  // From the assembly and back; the Workspace has one Assembly, with nothing under it.
  await page.goto(`${URL_}/niulang/?item=knob-arm`);
  await page.getByRole("button", { name: "Breadboard…" }).click({ timeout: 90_000 });
  await page.getByRole("button", { name: "Show it alone" }).click();
  await expect(page.getByTestId("breadboard-pane")).toBeVisible();
  await page.getByRole("button", { name: "Whole assembly" }).click();
  await expect(page.getByTestId("breadboard-pane")).toHaveCount(0);
  const tree = page.getByRole("tree", { name: "Workspace" });
  await expect(tree.getByRole("treeitem", { name: /^Assembly(,|$)/ })).toHaveCount(1);
  await expect(tree.getByRole("treeitem", { name: /^Breadboard(,|$)/ })).toHaveCount(0);
  await page.goto(`${URL_}/niulang/?item=knob-arm&view=breadboard`);
  await expect(page.getByTestId("breadboard-pane")).toContainText("M1", { timeout: 60_000 });
  // The same servo here.
  await expect(page.getByTestId("breadboard-pane").locator('[data-ref="M1"]')).toContainText("Servo", { timeout: 60_000 });
  await expect(page.getByTestId("wired-reading")).toHaveCount(0, { timeout: 60_000 });
  let heard: Anchor[] = [];
  c.on("selection", (s) => { heard = [...(s?.anchors ?? [])]; });
  const v = await c.call("wiring.get", {}), used = new Set(v.wiring.wires.flatMap((w) => [w.from, w.to]).filter((e) => e.ref === "BB1").map((e) => e.point));
  // The free holes of the wired rows; a wire's end in a rail has none of its own row to try.
  const free = v.wiring.wires.flatMap((w) => [w.from, w.to].flatMap((e) => {
    const row = e.ref === "BB1" ? /^([a-j])(\d+)$/.exec(e.point) : null;
    return row ? [...(row[1]! <= "e" ? "abcde" : "fghij")].map((l) => ({ net: w.net, point: `${l}${row[2]}` })).filter((h) => !used.has(h.point)) : [];
  }));
  const view = (await page.locator(".nl-canvas").first().boundingBox())!;
  const spot = async (ref: string, point: string) => { const p = (await page.evaluate(([r, q]) => (window as unknown as W).__niulangWired.scene.screenOfPoint(r!, q!), [ref, point] as const))!; return { x: view.x + p.x, y: view.y + p.y }; };
  let hit: string | undefined;
  for (const { net, point: p } of free) {
    const to = await spot("BB1", p);
    await page.mouse.move(to.x, to.y);
    await page.waitForTimeout(150);
    if (!((await page.getByTestId("wired-tip").textContent({ timeout: 500 }).catch(() => "")) ?? "").includes(p)) continue; // something stands before it
    await page.mouse.click(to.x, to.y);
    hit = net;
    break;
  }
  expect(hit).toBeDefined();
  await expect.poll(() => heard).toMatchObject([{ type: "net", name: hit }]);
  expect(await page.evaluate(() => (window as unknown as W).__niulangWired.scene.spotsLit())).toBeGreaterThan(3);
  await shots(page, "breadboard-hole");
  // Picked in the schematic's window: the wiper's pin lights its leg and hole here, not the whole net.
  const rv = v.parts.find((p) => p.ref === "RV1")!;
  await c.call("selection.set", { origin: "schematic", anchors: [{ type: "pin", id: rv.symbol!.uuid, pin: "2", path: rv.symbol!.path } as Anchor], board: [] });
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__niulangWired.scene.spotsLit())).toBe(2);
  await shots(page, "breadboard-pin");
  c.close();
  main.close();
});
