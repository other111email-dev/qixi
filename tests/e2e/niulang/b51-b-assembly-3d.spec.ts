/**
 * A cell's assembly from Zhinü (batch 47 item 2, batch 49 item 1; in the 3D window since Qixi Q0099), on the example Knob
 * arm: a click on Assembly in the Workspace opens the 3D window with its stand, arm, weight and servo, solid, and the
 * breadboard beside them; what is clicked on the breadboard is selected in the schematic and the other way round, a
 * mechanical part says its name, selects nothing in the schematic and stays where it is; Find; a run started elsewhere
 * turns the arm. The Layout window is the PCB's only. With the Niulang add-on off it is said, and where to turn it on.
 *
 * The program is fixtures/firmware/servo-tone, committed built, so this runs without the Arduino tools and Servo library.
 * Run: cd tests/e2e && ZHINU_SAFE_MEM=4G NIULANG_E2E_PORT=6320 ../../scripts/safe-run.sh npx playwright test -c niulang/playwright.config.ts --workers=1 b51-b-assembly-3d.spec.ts
 * Pictures (light and dark) with B47_SHOTS=<folder>. B47_SLOW=6 runs the first test with the page's CPU six times slower.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Anchor, connectSession, findSymbols, symbolBox } from "@zhinu/core";

type XY = { x: number; y: number };
type Pose = { translate: number[]; rotate: number[] };
type V = { bodyKeys(): string[]; poseOf(instance: string): Pose | undefined; project(p: number[]): XY | undefined; pickPoint(x: number, y: number): { instance: string } | undefined; getCamera(): { position: number[]; target: number[] }; setCamera(c: { position: number[]; target: number[] }): void; canvas: HTMLCanvasElement };
type W = { __niulangWired: { scene: { screenOf(ref: string, body?: string): XY | undefined; screenOfPoint(ref: string, point: string): XY | undefined; spotsLit(): number; lights(): Record<string, number>; angles(): Record<string, number> }; viewer: V } };
const ROOT = join(import.meta.dirname, "../../.."), SHOTS = process.env.B47_SHOTS;
const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203) + 1, URL_ = `http://localhost:${PORT}`;
let server: ChildProcess, dir: string;
// Tall enough for the schematic and the 3D window below it, with a card open over the picture.
test.use({ actionTimeout: 15_000, viewport: { width: 1360, height: 1200 } });
test.beforeAll(async () => {
  test.setTimeout(90_000);
  dir = mkdtempSync(join(tmpdir(), "b47-a2-"));
  const { ZHINU_WORKSPACE: _w, ...env } = process.env;
  const out = openSync(join(dir, "server.log"), "w");
  server = spawn("node", ["apps/qixi/src/main.ts"], { cwd: ROOT, env: { ...env, QIXI_DEV: "1", QIXI_PORT: String(PORT), ZHINU_KB: join(dir, "kb"), ZHINU_CONFIG_DIR: join(dir, "config") }, stdio: ["ignore", out, out], detached: true });
  closeSync(out);
  await expect.poll(() => fetch(`${URL_}/`).then((r) => r.ok, () => false), { timeout: 60_000 }).toBe(true);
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
test("Assembly opens in the 3D window, probes both ways with the schematic and follows the run; the Layout window is the PCB's", async ({ page }) => {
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
  const v = await c.call("wiring.get", {}), rv = v.parts.find((p) => p.ref === "RV1")!;
  const scripts: string[] = [];
  page.on("request", (r) => { if (/three-d\/ThreeDWindow|wired\/scene/.test(r.url())) scripts.push(r.url()); });

  // ---------- Opened in the layout window ----------
  const openLayout = async () => { await page.reload(); await expect(page.locator(".schematic canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 }); await page.locator('button.icon[aria-label="Layout"]').click(); const search = page.getByRole("combobox", { name: "Open a cell's layout in this window" }); await expect(search).toBeFocused(); await search.pressSequentially("Knob arm"); await expect(page.locator(`[role="listbox"] [data-value="${designId}"]`).first()).toBeVisible(); await page.keyboard.press("Enter"); };
  if (process.env.B47_SLOW) await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.B47_SLOW) });
  await page.goto(`${URL_}/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".schematic canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
  await page.getByRole("tab", { name: "Workspace" }).click();
  const row = page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: /^Assembly(,|$)/ });
  // One Assembly (Q0072), opened here for cross-probing.
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  await expect(row).not.toContainText("in Niulang");
  const named = (name: RegExp) => page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name });
  await expect(named(/^Breadboard(,|$)/)).toHaveCount(0);
  expect(scripts).toEqual([]); // loaded on first use
  await row.click();
  const view = page.getByTestId("view-window"), board = view.locator(".nl-canvas").first(), says = view.getByTestId("breadboard-count"), foot = view.locator(".nl-wired-foot"), run_ = view.getByTestId("run-row");
  await expect(page.locator(".board-panel")).toHaveCount(0);
  await expect(says).toContainText(`${v.wiring.parts.length} parts`, { timeout: 60_000 });
  expect(scripts.length).toBeGreaterThan(0);
  await expect(says).toContainText(`${v.wiring.wires.length} wires`);
  await expect(view.getByTestId("run-play")).toBeVisible();
  // Solid, not see-through (Q0099).
  await expect(view.getByRole("button", { name: "See through" })).toHaveAttribute("aria-pressed", "false");
  // Everything of the assembly beside the breadboard, where Niulang has it (batch 49 item 1).
  const placed = (await c.call("niulang.assembly.get" as never, { item: "knob-arm" } as never)) as unknown as { instances: { id: string; alias: string; transform: Pose }[] };
  const poses = (ids: string[]) => page.evaluate((x) => Object.fromEntries(x.map((i) => [i, (window as unknown as W).__niulangWired.viewer.poseOf(i)])), ids);
  await expect(says).toContainText(`${placed.instances.length} mechanical`, { timeout: 60_000 });
  expect(placed.instances.map((i) => i.alias).join(" ")).toMatch(/Stand|Arm|Servo/);
  const asDesigned = async () => { const now = await poses(placed.instances.map((i) => i.id)); for (const i of placed.instances) for (const k of ["translate", "rotate"] as const) i.transform[k].forEach((x, n) => expect(now[i.id]![k][n]).toBeCloseTo(x, 4)); };
  // The mechanical parts stand before the breadboard is laid out ("Laying the parts out…"), and only then are the real
  // shapes read: without the first line, a busy computer was looked at in between (batch 49).
  await expect.poll(() => page.evaluate(() => !!(window as unknown as W).__niulangWired.scene.screenOf("RV1")), { timeout: 60_000 }).toBe(true);
  await expect(view.getByTestId("wired-reading")).toHaveCount(0, { timeout: 60_000 });
  await asDesigned();
  await shots(page, "layout-assembly");

  // Its size and its view as it opened, printed below beside those after F.
  const look0 = () => page.evaluate(() => { const g = (window as unknown as W).__niulangWired.scene, e = document.querySelector('.nl-canvas')!, p = g.screenOf("RV1")!; return `${e.clientWidth} x ${e.clientHeight}, RV1 at ${p.x.toFixed(1)}, ${p.y.toFixed(1)}`; });
  const opened = await look0();
  // ---------- Probing, both ways ----------
  const spot = async (f: "screenOf" | "screenOfPoint", ref: string, b?: string) => { const box = (await board.boundingBox())!, p = (await page.evaluate(([g, r, q]) => (window as unknown as W).__niulangWired.scene[g as "screenOf"](r!, q), [f, ref, b] as const))!; return { x: box.x + p.x, y: box.y + p.y }; };
  const lit = () => page.evaluate(() => (window as unknown as W).__niulangWired.scene.spotsLit());
  const picked = async () => (await c.call("selection.get", {}))?.anchors ?? [];
  /** Close to the breadboard: with the whole assembly in the picture its holes are a pixel apart. */
  const closer = () => page.evaluate(() => {
    const { scene, viewer } = (window as unknown as W).__niulangWired, box = viewer.canvas.getBoundingClientRect(), cam = viewer.getCamera(), k = scene.screenOf("RV1")!;
    // Along the ray to the potentiometer, found by where it is on the screen: a third of the way each time.
    const d = cam.target.map((x, i) => x - cam.position[i]!), l = Math.hypot(...d), f = d.map((x) => x / l);
    const right = [f[1]!, -f[0]!, 0], rl = Math.hypot(...right), r = right.map((x) => x / rl), u = [r[1]! * f[2]! - r[2]! * f[1]!, r[2]! * f[0]! - r[0]! * f[2]!, r[0]! * f[1]! - r[1]! * f[0]!];
    const per = (2 * l * Math.tan((20 * Math.PI) / 180)) / box.height, sx = (k.x - box.width / 2) * per, sy = (box.height / 2 - k.y) * per;
    const to = cam.target.map((x, i) => x + r[i]! * sx + u[i]! * sy);
    viewer.setCamera({ target: to, position: to.map((x, i) => x - f[i]! * l * 0.45) });
  });
  for (let i = 0; i < 3; i++) await closer();
  const pot = await spot("screenOf", "RV1", "knob");
  await page.mouse.move(pot.x, pot.y + 2);
  await expect(page.getByTestId("wired-tip")).toContainText("RV1");
  await page.mouse.click(pot.x, pot.y + 2);
  await expect.poll(picked).toMatchObject([{ type: "symbol", id: rv.symbol!.uuid }]);
  await expect(foot).toHaveAttribute("data-picked", "RV1");
  await shots(page, "layout-part");
  // Picked in the schematic: a pin lights its leg and hole, a net all it touches.
  await c.call("selection.set", { origin: "schematic", anchors: [{ type: "pin", id: rv.symbol!.uuid, pin: "2", path: rv.symbol!.path } as Anchor], board: [] });
  await expect.poll(lit).toBe(2);
  // The person's own click on the symbol there.
  const canvas = page.locator(".schematic canvas.viewer").first();
  const project = (await c.call("state.get", {}))!.project, at = findSymbols(project, "A1")[0]!, doc = project.sheets[at.file]!, b = symbolBox(doc, doc.symbols.find((x) => x.uuid === at.id)!);
  const look = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number }, on = (await canvas.boundingBox())!;
  await page.mouse.click(on.x + ((b.min.x + b.max.x) / 2) * look.scale + look.ox, on.y + ((b.min.y + b.max.y) / 2) * look.scale + look.oy);
  await expect(foot).toHaveAttribute("data-picked", "A1");
  // A hole says its net, and is selected as it.
  let hit: string | undefined;
  const used = new Set(v.wiring.wires.flatMap((w) => [w.from, w.to]).filter((e) => e.ref === "BB1").map((e) => e.point));
  const free = v.wiring.wires.flatMap((w) => [w.from, w.to].flatMap((e) => {
    const r = e.ref === "BB1" ? /^([a-j])(\d+)$/.exec(e.point) : null;
    return r ? [...(r[1]! <= "e" ? "abcde" : "fghij")].map((l) => ({ net: w.net, point: `${l}${r[2]}` })).filter((h) => !used.has(h.point)) : [];
  }));
  for (const { net, point } of free) {
    const to = await spot("screenOfPoint", "BB1", point);
    await page.mouse.move(to.x, to.y);
    await page.waitForTimeout(150);
    if (!((await page.getByTestId("wired-tip").textContent({ timeout: 500 }).catch(() => "")) ?? "").includes(point)) continue; // something stands before it
    await page.mouse.click(to.x, to.y);
    hit = net;
    break;
  }
  expect(hit).toBeDefined();
  await expect.poll(picked).toMatchObject([{ type: "net", name: hit }]);
  expect(await lit()).toBeGreaterThan(3);
  await shots(page, "layout-hole");

  // ---------- A mechanical part: its name, no selection, and it stays where it is ----------
  await view.getByRole("button", { name: "Fit view" }).first().click();
  const arm = placed.instances.find((i) => /^Arm/.test(i.alias))!, stand = placed.instances.find((i) => /^Stand/.test(i.alias))!;
  const onPart = (id: string) => page.evaluate((want) => {
    const { viewer } = (window as unknown as W).__niulangWired, r = viewer.canvas.getBoundingClientRect();
    for (let y = r.top + 4; y < r.bottom - 4; y += 5) for (let x = r.left + 4; x < r.right - 4; x += 5) if ([[0, 0], [3, 0], [0, 3], [-3, 0], [0, -3]].every(([a, b]) => viewer.pickPoint(x + a!, y + b!)?.instance === want)) return { x, y };
    return undefined;
  }, id);
  const at0 = (await onPart(stand.id))!;
  expect(at0).toBeDefined();
  await page.mouse.move(at0.x, at0.y);
  await expect(page.getByTestId("hover-tip")).toContainText(stand.alias);
  await page.mouse.click(at0.x, at0.y);
  await expect.poll(picked).toEqual([]);
  await expect(foot).toHaveAttribute("data-picked", "");
  await page.mouse.down();
  await page.mouse.move(at0.x + 40, at0.y + 10, { steps: 4 });
  await page.mouse.up();
  await asDesigned();

  // ---------- A run started elsewhere ----------
  const horns = () => page.evaluate(() => (window as unknown as W).__niulangWired.scene.angles()), hornsAtRest = await horns();
  const turned = async () => { const q = (await poses([arm.id]))[arm.id]!.rotate, p = arm.transform.rotate; return (2 * Math.acos(Math.min(1, Math.abs(q.reduce((n, x, i) => n + x * p[i]!, 0)))) * 180) / Math.PI; };
  const { id: run } = await c.call("live.start", { program: "knob-arm" });
  await expect(run_).toContainText("playing", { timeout: 60_000 });
  await c.call("live.input", { ref: "RV1", input: { kind: "position", value: 0.95 }, run });
  // The run starts at the servo's 0°, below where the horn stands at rest (the middle of its range), and passes that angle
  // on its way up: paused there, the horn looks as if it never turned. So it is paused only once well past it.
  await expect.poll(async () => (await c.call("live.state", {})).state!.parts["M1"]!.servo!.angle ?? 0, { timeout: 60_000 }).toBeGreaterThan(hornsAtRest["M1"]! + 20);
  await c.call("live.do", { do: "pause" });
  await expect(run_).toContainText("paused");
  // The arm is where the run has it, and what isn't on the servo stays.
  const has = (await c.call("live.state", {})).state!.assemblies!.find((x) => x.assembly === "knob-arm")!;
  expect(has.groups.some((g) => g.parts.includes(arm.id))).toBe(true);
  await expect.poll(turned).toBeGreaterThan(20);
  expect(Math.abs((await horns())["M1"]! - hornsAtRest["M1"]!)).toBeGreaterThan(5);
  expect((await poses([stand.id]))[stand.id]!.rotate).toEqual(stand.transform.rotate.map((x) => expect.closeTo(x, 4)));
  await shots(page, "layout-run");
  await c.call("live.do", { do: "stop" });
  await expect(run_).not.toContainText("paused");
  await expect.poll(turned).toBeLessThan(0.01); // as designed again
  await expect.poll(horns).toEqual(hornsAtRest); // and the horn with it

  // ---------- The white row's Find, and the Fit key ----------
  const find = async (ref: string) => {
    const box = view.getByTestId("cell-row").getByRole("textbox", { name: "Find a part, pin or net in this cell" });
    await box.fill(ref);
    await box.press("Enter");
    await expect(foot).toHaveAttribute("data-picked", ref); // still on the breadboard
  };
  await find("M1");
  // From F to F: the fit takes in the servo's horn, which the run has turned since it opened.
  const drag = async () => {
    // From a place where nothing lies over the picture (the view cube's arrows, a card, the companion).
    const from = await page.evaluate(() => {
      const c = (window as unknown as W).__niulangWired.viewer.canvas, r = c.getBoundingClientRect();
      for (let y = r.top + 12; y < r.bottom - 50; y += 10) for (let x = r.right - 80; x > r.left + 12; x -= 10) if ([0, 20, 40, 60].every((d) => document.elementFromPoint(x + d, y + d / 2) === c)) return { x, y };
      return undefined;
    });
    expect(from).toBeDefined();
    await page.mouse.move(from!.x, from!.y);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(from!.x + 60, from!.y + 30, { steps: 4 });
    await page.mouse.up({ button: "right" });
  };
  await drag(); // also takes the keys away from the Find field
  await page.keyboard.press("f");
  await page.waitForTimeout(500);
  console.log(`Assembly as opened: ${opened}; after F: ${await look0()}`);
  const near = await spot("screenOf", "RV1"), off = async () => { const p = await spot("screenOf", "RV1"); return Math.hypot(p.x - near.x, p.y - near.y); };
  await drag();
  await expect.poll(off).toBeGreaterThan(20);
  await page.keyboard.press("f");
  await expect.poll(off).toBeLessThan(3);

  // ---------- Another arrangement kept meanwhile: said, and drawn on a click ----------
  const boardAt = await spot("screenOf", "A1");
  const other = await c.call("wiring.get", {});
  await c.call("wiring.write", { wiring: { ...other.wiring, parts: other.wiring.parts.map((p) => (p.ref === "A1" ? { ...p, at: [p.at[0], p.at[1] + 30, p.at[2]] as [number, number, number] } : p)) }, ...(other.hash ? { baseHash: other.hash } : {}), why: "the Arduino further back" });
  const differs = page.getByTestId("wired-differs");
  await expect(differs).toContainText("Ben kept another arrangement");
  expect(await spot("screenOf", "A1")).toEqual(boardAt);
  await differs.getByRole("button", { name: "Update" }).click();
  await expect(differs).toHaveCount(0);
  await expect.poll(async () => { const now = await spot("screenOf", "A1"); return Math.hypot(now.x - boardAt.x, now.y - boardAt.y); }).toBeGreaterThan(3);

  // ---------- Ctrl+F finds in the 3D window in front ----------
  await page.mouse.click((await spot("screenOf", "RV1", "knob")).x, (await spot("screenOf", "RV1", "knob")).y + 2);
  await page.keyboard.press("Control+f");
  await expect(view.getByTestId("cell-row").getByRole("textbox", { name: "Find a part, pin or net in this cell" })).toBeFocused();
  await page.keyboard.press("Escape");

  // ---------- The Layout window is the PCB's only ----------
  const pcbOnly = async () => {
    await expect(page.locator(".board-panel")).toHaveAttribute("data-mode", "2d", { timeout: 60_000 });
    await expect(page.locator(".board-panel").getByRole("button", { name: "Assembly" })).toHaveCount(0);
    await expect(page.locator(".board-panel").getByRole("button", { name: "Open in 3D" })).toHaveCount(0);
  };
  await openLayout(); // no PCB: still not the assembly
  await pcbOnly();
  await c.call("layout.start", { from: "schematic" });
  await openLayout();
  await pcbOnly();
  // Its rows in the Workspace: Layout turns to that window, Assembly to the 3D window, each once.
  const tree = page.getByRole("tree", { name: "Workspace" });
  await page.getByRole("tab", { name: "Workspace" }).click();
  await row.click();
  await expect(says).toContainText("parts", { timeout: 60_000 });
  await tree.getByRole("treeitem", { name: /^Layout(,|$)/ }).first().click();
  await expect(page.locator(".board-panel")).toHaveCount(1);
  await pcbOnly();
  await row.click();
  await expect(says).toBeVisible();
  await expect(view).toHaveCount(1);
  await expect(page.locator(".board-panel")).toHaveCount(1);

  // ---------- An assembly made or taken away meanwhile, by whoever ----------
  const made = join(dir, "kb/projects/knob-arm/knob-arm.cell/views/assembly"), away = join(dir, "assembly-away");
  renameSync(made, away);
  await expect(view.getByTestId("breadboard-pane")).toBeVisible({ timeout: 30_000 });
  await expect(says).not.toContainText("mechanical");
  await expect(says).toContainText(`${v.wiring.parts.length} parts`); // the list is folded in this narrow window
  // The picture has none of them either: the breadboard alone.
  const bodies = () => page.evaluate(() => (window as unknown as W).__niulangWired?.viewer.bodyKeys().length ?? -1); // -1: the view is being made
  await expect.poll(bodies).toBe(0);
  await expect.poll(() => page.evaluate(() => !!(window as unknown as W).__niulangWired.scene.screenOf("RV1"))).toBe(true);
  renameSync(away, made);
  await expect(says).toContainText(`${placed.instances.length} mechanical`, { timeout: 30_000 });
  await asDesigned();
  const all = await bodies();
  expect(all).toBeGreaterThan(placed.instances.length - 1);

  // One shape that can't be read: it is named, the others are there.
  const standFiles = /kb-file\/.*-stand-body\.step/;
  await page.route(standFiles, (x) => x.abort());
  const again = async () => { await page.reload(); await page.getByRole("tab", { name: "Workspace" }).click(); await row.click(); };
  await again();
  await expect(page.getByTestId("assembly-unread")).toContainText(`Couldn't be drawn: ${stand.alias} (`, { timeout: 60_000 });
  await expect.poll(async () => { const n = await bodies(); return n > 0 && n < all; }).toBe(true);
  await page.unroute(standFiles);

  // ---------- Niulang's add-on off ----------
  const addons = async () => (await c.call("features.list", {})).on;
  // Those that need it first: each pass turns off what nothing needs any more.
  const its = (await c.call("features.list", {})).modules.filter((m) => m.id === "niulang" || m.app === "niulang").map((m) => m.id);
  for (let i = 0; i < 5 && (await addons()).includes("niulang"); i++) for (const id of its) if ((await addons()).includes(id)) await c.call("features.set", { id, on: false }).catch(() => undefined);
  expect(await addons()).not.toContain("niulang");
  // Asked for with the add-on off: why there is nothing to see, and the place to turn it on.
  await again();
  await expect(page.locator(".toast, [role=status], [role=alert]").filter({ hasText: "comes with the Niulang add-on. It is off" }).first()).toBeVisible({ timeout: 60_000 });
  await expect(view).toHaveCount(0);
  await expect(page.locator(".settings")).toBeVisible();
  await shots(page, "assembly-addon-off");
  await c.call("features.set", { id: "niulang", on: true });
  await page.getByRole("tab", { name: "Workspace" }).click();
  await row.click();
  await expect(says).toContainText(`${placed.instances.length} mechanical`, { timeout: 60_000 });
  await expect.poll(bodies).toBe(all);
  c.close();
  main.close();
});

test("an arrangement saved with the assembly in a Layout window comes back with the 3D window there", async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connectSession(`${URL_.replace("http", "ws")}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never), { designId } = await c.call("examples.add", { id: "blink" });
  await page.addInitScript(() => localStorage.setItem("zhinu.e2e.dockMemory", "on"));
  await page.goto(`${URL_}/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".schematic canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
  await page.locator('button.icon[aria-label="Layout"]').click();
  const search = page.getByRole("combobox", { name: "Open a cell's layout in this window" });
  await search.pressSequentially("Blink");
  await expect(page.locator(`[role="listbox"] [data-value="${designId}"]`).first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator(".board-panel")).toHaveCount(1);
  // Saved with the cell picked in it, not while it was still empty.
  await expect.poll(async () => JSON.stringify((await c.call("prefs.get", {})).dockLayouts ?? {}), { timeout: 15_000 }).toMatch(new RegExp(`"contentComponent":"board"[^}]*"params":{[^}]*"cell":"${designId}"`));
  // As it was saved before the Layout window was the PCB's only: without the word a layout saved now has.
  const saved = async () => (await c.call("prefs.get", {})).dockLayouts!["zhinu"]![designId]!;
  await page.goto("about:blank"); // nothing saves meanwhile
  const { layoutIsPcb, ...old } = (await saved()).layout;
  expect(layoutIsPcb).toBe(true);
  await c.call("prefs.set", { prefs: { dockLayouts: { zhinu: { [designId]: { at: new Date().toISOString(), layout: old } } } } } as never);
  await page.goto(`${URL_}/?design=${encodeURIComponent(designId)}`);
  const view = page.getByTestId("view-window");
  await expect(view.getByTestId("cell-pill")).toContainText("Blink", { timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => !!(window as unknown as W).__niulangWired?.scene.screenOf("D1")), { timeout: 60_000 }).toBe(true);
  await expect(page.locator(".board-panel")).toHaveCount(0);

  // A Layout window opened now is the PCB's, to start one in: it is there after a reload, and no 3D window in its place.
  await page.locator(".dv-groupview").filter({ has: view }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(view).toHaveCount(0);
  await page.locator('button.icon[aria-label="Layout"]').click();
  await expect(page.locator(".board-panel")).toHaveCount(1);
  await expect.poll(async () => { const l = JSON.stringify((await saved()).layout); return [/"contentComponent":"board"/.test(l), /"contentComponent":"view"/.test(l), /"layoutIsPcb":true/.test(l)]; }, { timeout: 15_000 }).toEqual([true, false, true]);
  await page.reload();
  await expect(page.locator(".board-panel")).toHaveCount(1, { timeout: 60_000 });
  await page.waitForTimeout(3000); // the cell's views are asked for after the windows are back
  await expect(page.locator(".board-panel")).toHaveCount(1);
  await expect(view).toHaveCount(0);
  c.close();
});

for (const size of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }])
  test(`an assembly just opened has a picture to work in at ${size.width}×${size.height}`, async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize(size);
    const c = await connectSession(`${URL_.replace("http", "ws")}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never), { designId } = await c.call("examples.add", { id: "knob-arm" });
    await page.goto(`${URL_}/?design=${encodeURIComponent(designId)}`);
    await expect(page.locator(".schematic canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
    await page.getByRole("tab", { name: "Workspace" }).click();
    await page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: /^Assembly(,|$)/ }).first().click();
    const view = page.getByTestId("view-window"), picture = view.getByTestId("viewer");
    await expect(view.getByTestId("breadboard-count")).toContainText("mechanical", { timeout: 60_000 });
    const high = async () => (await picture.boundingBox())!.height;
    await expect.poll(high).toBeGreaterThanOrEqual(250);
    await expect(page.locator(".schematic canvas.viewer").first()).toBeVisible();
    // All of it is in the picture, and so is the cube with its arrows.
    const inside = () => page.evaluate(() => {
      const w = (window as unknown as W).__niulangWired, el = document.querySelector(".nl-canvas")!, r = el.getBoundingClientRect();
      const at = ["RV1", "A1", "M1"].map((ref) => w.scene.screenOf(ref));
      const cube = [...el.querySelectorAll(".nl-cube .mini")].map((b) => b.getBoundingClientRect());
      return at.every((p) => p && p.x > 0 && p.y > 0 && p.x < r.width && p.y < r.height) && cube.length > 0 && cube.every((b) => b.top >= r.top && b.bottom <= r.bottom && b.left >= r.left);
    });
    await expect.poll(inside).toBe(true);
    await expect(view.locator(".nl-run-row")).toBeVisible();
    await page.waitForTimeout(3000); // the companions have come
    await shots(page, `assembly-${size.width}`);
    // Looked at from near enough: 105 px apart at most in the low picture before Fit went by the corners; 140 now, 119 with the Arduino where the first test put it.
    const wide = await page.evaluate(() => { const g = (window as unknown as W).__niulangWired.scene, a = g.screenOf("A1")!, b = g.screenOf("M1")!; return Math.hypot(a.x - b.x, a.y - b.y); });
    console.log(`${size.width}x${size.height}: picture ${await high()} px high, Arduino to servo ${wide.toFixed(0)} px`);
    expect(wide).toBeGreaterThan(110);
    // The view cube is the small one in the low window, and a click on it turns the view as on the large one.
    const canvas = page.locator(".nl-canvas"), side = size.height < 800 ? 64 : 104;
    await expect(canvas).toHaveAttribute("data-cube", side === 64 ? "small" : "");
    const pins = () => page.evaluate(() => { const g = (window as unknown as W).__niulangWired.scene; return ["A1", "M1"].map((r) => { const q = g.screenOf(r)!; return [Math.round(q.x), Math.round(q.y)]; }).join(); });
    const was = await pins(), r = (await canvas.boundingBox())!;
    await page.mouse.click(r.x + 26 + side * 0.4, r.y + r.height - 26 - side * 0.4);
    await expect.poll(pins, { timeout: 10_000 }).not.toBe(was);
    // In a low window Niulang stays out, and Zhinü stands beside it.
    const p = (await view.boundingBox())!;
    if (await view.getByTestId("low-rows").count()) {
      for (const her of await page.locator(".companion-her").all()) {
        const b = (await her.boundingBox())!;
        expect(b.x + b.width - 12 <= p.x || b.x + 12 >= p.x + p.width || b.y + b.height - 12 <= p.y || b.y >= p.y + p.height, JSON.stringify({ b, p })).toBe(true);
      }
      // A word each for the rows, and the list on its strip; what is unfolded stays so after a reload.
      const row = view.getByTestId("routes-row");
      await expect(row).toBeHidden();
      await view.getByTestId("low-rows").getByRole("button", { name: "Cables" }).click();
      await expect(row).toBeVisible();
      await expect(view.getByTestId("feature-pane")).toHaveAttribute("data-open", "false");
      await view.getByRole("button", { name: "Show the features" }).click();
      await expect(view.getByTestId("feature-pane")).toHaveAttribute("data-open", "true");
      await page.reload();
      await page.getByRole("tab", { name: "Workspace" }).click();
      await page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: /^Assembly(,|$)/ }).first().click();
      await expect(row).toBeVisible({ timeout: 60_000 });
      await expect(view.getByTestId("feature-pane")).toHaveAttribute("data-open", "true");
    } else expect(size.height).toBeGreaterThan(1000);
    c.close();
  });

const plane = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
const corners = [[-20, -10], [20, -10], [20, 10], [-20, 10]];
const lowPlate = { title: "Plate 40 × 20", plane: plane(0), elements: ["bottom", "right", "top", "left"].map((id, i) => ({ id, type: "line", from: corners[i], to: corners[(i + 1) % 4] })) };

// Ben's own arrangement: the schematic over the 3D window, the Code window and the chat beside them.
for (const { high, night } of [{ high: 1000, night: false }, { high: 900, night: true }])
  test(night ? "in a lower one he stays out, and Zhinü doesn't sleep in it either (1920×900)" : "in the 3D window under the schematic Niulang stands, on nothing (1920×1000)", async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 1920, height: high });
    const c = await connectSession(`${URL_.replace("http", "ws")}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never), { designId } = await c.call("examples.add", { id: "knob-arm" });
    const before = (await c.call("prefs.get", {})).companion, hour = await page.evaluate(() => new Date().getHours());
    // Night from now on, or never: this runs at any hour.
    await c.call("prefs.set", { prefs: { companion: { breakEvery: 60, breakLength: 5, nightFrom: hour, nightTo: night ? (hour + 3) % 24 : hour, weather: false, animate: true, sky: true, roam: true, hemisphere: "auto" } } });
    // At night a part without the run's row: the window's strip is then where the schematic's was, so nothing comes up where she sleeps.
    if (night) {
      await c.call("niulang.feature.add" as never, { item: "low-plate", itemTitle: "Low plate", feature: { feature: "pad", title: "Plate", sketch: lowPlate, length: 5 } } as never);
    }
    try {
      await page.goto(`${URL_}/?design=${encodeURIComponent(designId)}`);
      const schematic = page.locator(".dv-groupview").filter({ has: page.locator(".schematic") }).first(), group = page.locator(".dv-groupview").filter({ has: page.getByTestId("view-window") });
      const her = page.locator('.companion-her[data-character="zhinu"]'), him = page.locator('.companion-her[data-character="niulang"]');
      await expect(page.locator(".schematic canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-code", { detail: { line: 1, v: Date.now() } })));
      await expect(page.locator(".dv-groupview").filter({ has: page.locator(".cm-editor") })).toBeVisible({ timeout: 30_000 });
      if (night) await expect(her).toHaveAttribute("data-act", "rest", { timeout: 20_000 }); // where the 3D window will open
      if (night) await page.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-3d", { detail: { cell: "low-plate" } })));
      else {
        await page.getByRole("tab", { name: "Workspace" }).click();
        await page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: /^Assembly(,|$)/ }).first().click();
        await expect(page.getByTestId("view-window").getByTestId("breadboard-count")).toContainText("mechanical", { timeout: 60_000 });
      }
      await expect(page.getByTestId("viewer")).toBeVisible({ timeout: 60_000 });
      const g = (await group.boundingBox())!, s = (await schematic.boundingBox())!;
      expect(g.y).toBeGreaterThan(s.y + s.height - 5); // under the schematic
      // The middle of a companion, and whether it is in this window.
      const inside = async (who: typeof her) => { const b = (await who.boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2; return x > g.x && x < g.x + g.width && y > g.y && y < g.y + g.height; };
      if (night) {
        await expect.poll(() => inside(her), { timeout: 15_000 }).toBe(false);
        await expect(her).toHaveAttribute("data-act", "rest", { timeout: 15_000 }); // asleep again, by the schematic
        expect(await inside(her)).toBe(false);
        await expect(him).toHaveCount(0);
      } else {
        await expect(him).toBeAttached({ timeout: 20_000 });
        await expect.poll(() => inside(him), { timeout: 15_000 }).toBe(true);
        await expect(him).toHaveAttribute("data-act", "stand", { timeout: 15_000 });
        // On no button, and not on the view cube at the lower left.
        const b = (await him.boundingBox())!;
        for (const el of await group.locator("button:visible, input:visible").all()) {
          const r = await el.boundingBox();
          if (r) expect(r.x + r.width <= b.x + 12 || r.x >= b.x + b.width - 12 || r.y + r.height <= b.y || r.y >= b.y + b.height, JSON.stringify({ r, b })).toBe(true);
        }
        expect(b.x).toBeGreaterThan(g.x + g.width / 2);
      }
      await shots(page, `assembly-1920x${high}`);
    } finally {
      await c.call("prefs.set", { prefs: { companion: before } } as never);
      c.close();
    }
  });
