/**
 * The breadboard in Zhinü's layout window (batch 47 item 2), on the example Knob arm: a click on Breadboard in the
 * Workspace shows it there, alone though it stands in the cell's assembly; what is clicked on it is selected in the
 * schematic and the other way round; the PCB / Breadboard choice; and a run started elsewhere is followed. With the
 * Niulang add-on off it is still there, drawn plain.
 *
 * The program is fixtures/firmware/servo-tone, committed built, so this runs without the Arduino tools and Servo library.
 * Run: cd tests/e2e && ZHINU_SAFE_MEM=4G NIULANG_E2E_PORT=6320 ../../scripts/safe-run.sh npx playwright test -c niulang/playwright.config.ts --workers=1 b47-a-layout-breadboard.spec.ts
 * Pictures (light and dark) with B47_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Anchor, connectSession, findSymbols, symbolBox } from "@zhinu/core";

type XY = { x: number; y: number };
type W = { __zhinuBreadboard: { scene: { screenOf(ref: string, body?: string): XY | undefined; screenOfPoint(ref: string, point: string): XY | undefined; spotsLit(): number; lights(): Record<string, number>; arms(): Record<string, number> } } };
const ROOT = join(import.meta.dirname, "../../.."), SHOTS = process.env.B47_SHOTS;
const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203) + 2, URL_ = `http://localhost:${PORT}`;
let server: ChildProcess, dir: string;
test.use({ actionTimeout: 15_000 });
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
test("Zhinü's layout window shows the breadboard, probes both ways with the schematic and follows the run", async ({ page }) => {
  test.setTimeout(300_000);
  const ws = `${URL_.replace("http", "ws")}/rpc`, join_ = (cell?: string) => connectSession(ws, { kind: "human", id: "Ben" }, WebSocket as never, 10_000, undefined, cell ? { cell } : undefined);
  const main = await join_(), { designId } = await main.call("examples.add", { id: "knob-arm" });
  const code = join(dir, "kb/projects/knob-arm/knob-arm/views/code/knob-arm"), FW = join(ROOT, "fixtures/firmware");
  copyFileSync(join(FW, "servo-tone.ino"), join(code, "knob-arm.ino"));
  mkdirSync(join(code, "build"));
  for (const e of ["hex", "elf"]) copyFileSync(join(FW, `servo-tone.${e}`), join(code, "build", `knob-arm.${e}`));
  const c = await join_(designId);
  const hash = (await c.call("code.list", {})).programs[0]!.sourceHash, j = JSON.parse(readFileSync(join(code, "code.json"), "utf8")) as object;
  writeFileSync(join(code, "code.json"), JSON.stringify({ ...j, build: { ok: true, at: "2026-12-25T00:00:00.000Z", sourceHash: hash, tool: "committed with the test", hex: "build/knob-arm.hex", elf: "build/knob-arm.elf", problems: [] } }));
  const v = await c.call("wiring.get", {}), rv = v.parts.find((p) => p.ref === "RV1")!;
  const scripts: string[] = [];
  page.on("request", (r) => { if (/Breadboard3D|wired\/scene/.test(r.url())) scripts.push(r.url()); });

  // ---------- Opened in the layout window ----------
  const openLayout = async () => { await page.reload(); await expect(page.locator(".schematic canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 }); await page.locator('button.icon[aria-label="Layout"]').click(); const search = page.getByRole("combobox", { name: "Open a cell's layout in this window" }); await expect(search).toBeFocused(); await search.pressSequentially("Knob arm"); await expect(page.locator(`[role="listbox"] [data-value="${designId}"]`).first()).toBeVisible(); await page.keyboard.press("Enter"); };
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
  const board = page.getByTestId("layout-breadboard"), says = page.getByTestId("breadboard-run");
  await expect(says).toContainText(`${v.wiring.parts.length} parts`, { timeout: 60_000 });
  expect(scripts.length).toBeGreaterThan(0);
  await expect(says).toContainText("No run");
  await expect(page.getByRole("button", { name: "Open in Niulang" })).toBeVisible();
  await expect(page.getByTestId("assembly-rest")).toBeVisible();
  await expect(page.locator(".breadboard-says")).not.toContainText("Making the real", { timeout: 60_000 });

  // Its size and its view as it opened, printed below beside those after F.
  const look0 = () => page.evaluate(() => { const g = (window as unknown as W).__zhinuBreadboard.scene, e = document.querySelector('[data-testid="layout-breadboard"]')!, p = g.screenOf("RV1")!; return `${e.clientWidth} x ${e.clientHeight}, RV1 at ${p.x.toFixed(1)}, ${p.y.toFixed(1)}`; });
  const opened = await look0();
  // ---------- Probing, both ways ----------
  const spot = async (f: "screenOf" | "screenOfPoint", ref: string, b?: string) => { const box = (await board.boundingBox())!, p = (await page.evaluate(([g, r, q]) => (window as unknown as W).__zhinuBreadboard.scene[g as "screenOf"](r!, q), [f, ref, b] as const))!; return { x: box.x + p.x, y: box.y + p.y }; };
  const lit = () => page.evaluate(() => (window as unknown as W).__zhinuBreadboard.scene.spotsLit());
  const picked = async () => (await c.call("selection.get", {}))?.anchors ?? [];
  const pot = await spot("screenOf", "RV1", "knob");
  await page.mouse.move(pot.x, pot.y + 2);
  await expect(page.getByTestId("breadboard-tip")).toContainText("RV1");
  await page.mouse.click(pot.x, pot.y + 2);
  await expect.poll(picked).toMatchObject([{ type: "symbol", id: rv.symbol!.uuid }]);
  await expect(board).toHaveAttribute("data-picked", "RV1");
  await shots(page, "layout-part");
  // Picked in the schematic: a pin lights its leg and hole, a net all it touches.
  await c.call("selection.set", { origin: "schematic", anchors: [{ type: "pin", id: rv.symbol!.uuid, pin: "2", path: rv.symbol!.path } as Anchor], board: [] });
  await expect.poll(lit).toBe(2);
  // The person's own click on the symbol there.
  const canvas = page.locator(".schematic canvas.viewer").first();
  const project = (await c.call("state.get", {}))!.project, at = findSymbols(project, "A1")[0]!, doc = project.sheets[at.file]!, b = symbolBox(doc, doc.symbols.find((x) => x.uuid === at.id)!);
  const look = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number }, on = (await canvas.boundingBox())!;
  await page.mouse.click(on.x + ((b.min.x + b.max.x) / 2) * look.scale + look.ox, on.y + ((b.min.y + b.max.y) / 2) * look.scale + look.oy);
  await expect(board).toHaveAttribute("data-picked", "A1");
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
    if (!((await page.getByTestId("breadboard-tip").textContent({ timeout: 500 }).catch(() => "")) ?? "").includes(point)) continue; // something stands before it
    await page.mouse.click(to.x, to.y);
    hit = net;
    break;
  }
  expect(hit).toBeDefined();
  await expect.poll(picked).toMatchObject([{ type: "net", name: hit }]);
  expect(await lit()).toBeGreaterThan(3);
  await shots(page, "layout-hole");

  // ---------- A run started elsewhere ----------
  const arms = async () => (await page.evaluate(() => (window as unknown as W).__zhinuBreadboard.scene.arms()))["M1"]!;
  const rest = await arms(), start = v.parts.find((p) => p.ref === "M1")!.start ?? 0;
  const { id: run } = await c.call("live.start", { program: "knob-arm" });
  await expect(says).toContainText("Run playing", { timeout: 60_000 });
  await c.call("live.input", { ref: "RV1", input: { kind: "position", value: 0.95 }, run });
  await expect.poll(async () => Math.abs((await c.call("live.state", {})).state!.parts["M1"]!.servo!.angle ?? 0), { timeout: 60_000 }).toBeGreaterThan(20);
  await c.call("live.do", { do: "pause" });
  await expect(says).toContainText("Run paused");
  const angle = (await c.call("live.state", {})).state!.parts["M1"]!.servo!.angle!;
  await expect.poll(async () => Math.abs(Math.abs(((((await arms()) - rest) % 360) + 540) % 360 - 180) - Math.abs(angle - start))).toBeLessThan(0.1);
  await expect(page.getByRole("button", { name: "Play", exact: true })).toHaveCount(0); // it only follows
  await shots(page, "layout-run");
  await c.call("live.do", { do: "stop" });
  await expect(says).toContainText("No run");

  // ---------- The bar's Find, and the Fit key ----------
  const find = async (ref: string) => {
    const box = page.locator(".layout-row").getByRole("textbox", { name: "Find a part, pin or net in this cell" });
    await box.fill(ref);
    await box.press("Enter");
    await expect(board).toHaveAttribute("data-picked", ref); // still on the breadboard
  };
  await find("M1");
  // From F to F: the fit takes in the servo's horn, which the run has turned since it opened.
  const drag = async () => {
    const at = await spot("screenOf", "RV1");
    await page.mouse.move(at.x - 60, at.y);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(at.x, at.y + 30, { steps: 4 });
    await page.mouse.up({ button: "right" });
  };
  await drag(); // also takes the keys away from the Find field
  await page.keyboard.press("f");
  await page.waitForTimeout(500);
  console.log(`Layout breadboard as opened: ${opened}; after F: ${await look0()}`);
  const near = await spot("screenOf", "RV1"), off = async () => { const p = await spot("screenOf", "RV1"); return Math.hypot(p.x - near.x, p.y - near.y); };
  await drag();
  await expect.poll(off).toBeGreaterThan(20);
  await page.keyboard.press("f");
  await expect.poll(off).toBeLessThan(3);

  // ---------- Another arrangement kept meanwhile: said, and drawn on a click ----------
  const servoAt = await spot("screenOf", "M1");
  const other = await c.call("wiring.get", {});
  await c.call("wiring.write", { wiring: { ...other.wiring, parts: other.wiring.parts.map((p) => (p.ref === "M1" ? { ...p, at: [p.at[0], p.at[1] + 30, p.at[2]] as [number, number, number] } : p)) }, ...(other.hash ? { baseHash: other.hash } : {}), why: "the servo further back" });
  const differs = page.getByTestId("breadboard-differs");
  await expect(differs).toContainText("Ben kept another arrangement");
  expect(await spot("screenOf", "M1")).toEqual(servoAt);
  await differs.getByRole("button", { name: "Show the new one" }).click();
  await expect(differs).toHaveCount(0);
  await expect.poll(async () => { const now = await spot("screenOf", "M1"); return Math.hypot(now.x - servoAt.x, now.y - servoAt.y); }).toBeGreaterThan(5);
  const [niulang] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "Open in Niulang" }).click()]);
  await niulang.waitForURL(/\/niulang\/\?item=knob-arm$/, { waitUntil: "commit" });
  await niulang.close(); // the page itself is b47-a-breadboard.spec.ts's; both at once need more than 4 GB

  // ---------- The choice ----------
  const choice = page.getByRole("group", { name: "PCB or assembly" });
  await choice.getByRole("button", { name: "PCB" }).click();
  await expect(board).toHaveCount(0);
  await expect(page.locator(".board-panel")).toHaveAttribute("data-mode", "2d");
  await choice.getByRole("button", { name: "Assembly" }).click();
  await expect(says).toBeVisible();
  // No PCB: opened anew the window shows the breadboard by itself; with one, the PCB, a click away from the breadboard.
  await openLayout();
  await expect(says).toContainText("parts", { timeout: 60_000 });
  await c.call("layout.start", { from: "schematic" });
  await openLayout();
  await expect(page.locator(".board-panel")).toHaveAttribute("data-mode", "2d", { timeout: 60_000 });
  await choice.getByRole("button", { name: "Assembly" }).click();
  await expect(says).toBeVisible();

  // Its rows in the Workspace turn the window that is there, though it isn't the page's own.
  const tree = page.getByRole("tree", { name: "Workspace" });
  await page.getByRole("tab", { name: "Workspace" }).click();
  await find("RV1");
  await tree.getByRole("treeitem", { name: /^Layout(,|$)/ }).first().click();
  await expect(page.locator(".board-panel")).toHaveCount(1);
  await expect(page.locator(".board-panel")).toHaveAttribute("data-mode", "2d");
  await row.click();
  await expect(says).toBeVisible();
  await expect(page.locator(".board-panel")).toHaveCount(1);

  // ---------- Niulang's add-on off ----------
  const addons = async () => (await c.call("features.list", {})).on;
  // Those that need it first: each pass turns off what nothing needs any more.
  const its = (await c.call("features.list", {})).modules.filter((m) => m.id === "niulang" || m.app === "niulang").map((m) => m.id);
  for (let i = 0; i < 5 && (await addons()).includes("niulang"); i++) for (const id of its) if ((await addons()).includes(id)) await c.call("features.set", { id, on: false }).catch(() => undefined);
  expect(await addons()).not.toContain("niulang");
  await openLayout(); // a window of its own, not the page's
  await choice.getByRole("button", { name: "Assembly" }).click({ timeout: 60_000 });
  await expect(page.getByTestId("breadboard-plain")).toContainText("Niulang's add-on, which is off", { timeout: 60_000 });
  await expect(says).toContainText(`${v.wiring.parts.length} parts`);
  await shots(page, "layout-plain");
  c.close();
  main.close();
});
