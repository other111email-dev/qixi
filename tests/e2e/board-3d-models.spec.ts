/**
 * The 3D board shows each part's own 3D model (D0379, batch 17 item 16), in a real browser: the example board
 * opened as a board file with KiCad's models named on its parts (U1 the rotated SOIC-8, R1 an 0603 on top,
 * C1 an 0603 on the bottom, J1 a model file that isn't on this computer). U1 is drawn as its model (meshes,
 * bounds turned by its 90°), C1 hangs under the board, J1 stays a box and the foot says so.
 * A second test opens a 300-part board (half of them on the bottom, 12 model files) and records how long the
 * models take and how smooth orbiting is (the report's numbers; loose bounds only).
 * Needs KiCad's 3D model library (skips without it) and WebGL.
 */
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { openBoardViewer } from "./open-window.ts";

const KICAD = existsSync("/usr/share/kicad/3dmodels/Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm.step") || !!process.env["KICAD9_3DMODEL_DIR"];
const M = (lib: string, name: string) => `\${KICAD9_3DMODEL_DIR}/${lib}.3dshapes/${name}.step`;
const model = (path: string) => ({ path, offset: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } });
const panel = (page: Page) => page.locator(".board-panel");

type PartInfo = { as: "model" | "box" | "see-through box" | "none"; colours?: string[]; meshes: number; triangles: number; min: number[]; max: number[] };
const parts = (page: Page) => page.locator(".board-3d").evaluate((el) => (el as HTMLElement & { partsIn3d(): Record<string, PartInfo> }).partsIn3d());

async function openBoard(page: Page, make: string, arg: unknown) {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await openBoardViewer(page);
  await panel(page).getByRole("button", { name: "show the example board" }).click();
  await expect(panel(page).locator(".board-status")).toContainText("6 parts");
  await page.locator(".dv-groupview", { has: page.locator(".board-panel") }).getByRole("button", { name: "Maximise" }).click();
  const gl = await page.evaluate(() => {
    const cv = document.createElement("canvas");
    return !!(cv.getContext("webgl2") ?? cv.getContext("webgl"));
  });
  test.skip(!gl, "needs WebGL");
  // Opened through the viewer's API, not the file input: a file would be attached to the fixture design (D0071)
  // and later specs expect rc_filter without a board.
  const name = await page.evaluate(
    ({ make, arg }) => {
      const w = window as unknown as { zhinuBoard: { get(): { board: unknown }; openBoard(b: unknown, o: unknown): void } };
      const b = new Function("b", "arg", make)(structuredClone(w.zhinuBoard.get().board), arg) as { source: { files: string[] } };
      w.zhinuBoard.openBoard(b, { from: "file", title: b.source.files[0] });
      return b.source.files[0]!;
    },
    { make, arg },
  );
  await expect(panel(page).locator(".board-status")).toContainText(name);
  await panel(page).getByRole("button", { name: "3D", exact: true }).click();
  await expect(page.locator(".board-3d")).toHaveAttribute("data-models", /"reading":0/, { timeout: 120_000 });
}

test("3D board: each part's own model, bottom parts under the board, a box where there's none, counted in the foot", async ({ page }) => {
  test.skip(!KICAD, "needs KiCad's 3D model library");
  test.setTimeout(150_000);
  // The models come as meshes made on the server (batch 41 m1, Niulang 0238): the page never loads occt-import-js.
  const occt: string[] = [];
  page.on("request", (r) => { if (/occt-import-js|\.wasm(\?|$)/.test(r.url())) occt.push(r.url()); });
  await openBoard(
    page,
    `const by = (r) => b.footprints.find((f) => f.refdes === r);
     by("U1").models = [arg.soic]; by("R1").models = [arg.r]; by("C1").models = [arg.c]; by("J1").models = [arg.gone];
     b.source.files = ["models-board.json"];
     return b;`,
    { soic: model(M("Package_SO", "SOIC-8_3.9x4.9mm_P1.27mm")), r: model(M("Resistor_SMD", "R_0603_1608Metric")), c: model(M("Capacitor_SMD", "C_0603_1608Metric")), gone: model(M("Connector_Nowhere", "Gone_1x02")) },
  );
  expect(occt, "no occt-import-js (script or WebAssembly) on the page").toEqual([]);
  const p = await parts(page);
  // U1: its model, not a box: its STEP's triangles, on the top face, as tall as a SOIC-8 (1.75 mm), turned 90°:
  // the lead span (6 mm, x in the model) runs along the board's y, the body length (4.9 mm) along x.
  expect(p["U1"]!.as).toBe("model");
  expect(p["U1"]!.meshes).toBeGreaterThanOrEqual(1);
  expect(p["U1"]!.triangles).toBeGreaterThan(100); // a box has 12
  const size = (i: PartInfo) => i.max.map((v, k) => v - i.min[k]!);
  const [ux, uy, uz] = size(p["U1"]!);
  expect(ux).toBeGreaterThan(4.7);
  expect(ux).toBeLessThan(5.2);
  expect(uy).toBeGreaterThan(5.8);
  expect(uy).toBeLessThan(6.3);
  expect(uz).toBeGreaterThan(1.3);
  expect(p["U1"]!.min[2]).toBeGreaterThanOrEqual(0.79);
  expect((p["U1"]!.min[0]! + p["U1"]!.max[0]!) / 2).toBeCloseTo(25, 0);
  expect((p["U1"]!.min[1]! + p["U1"]!.max[1]!) / 2).toBeCloseTo(-18, 0);
  // R1 on top, C1 under the board (KiCad flips bottom parts: its top face is at −0.8 mm, the body below it).
  expect(p["R1"]!.as).toBe("model");
  // Its model's own colours (batch 19 item 7, D0391): KiCad's 0603 resistor has a body and terminal tones, so more than one.
  expect(p["R1"]!.colours?.length ?? 0).toBeGreaterThanOrEqual(2);
  expect(p["C1"]!.as).toBe("model");
  expect(p["C1"]!.max[2]).toBeLessThanOrEqual(-0.79);
  expect(p["C1"]!.min[2]).toBeLessThan(-1.3);
  // J1's model file isn't here: no solid box any more (D0392): see-through when its height is known, else nothing
  // drawn (an unseen pick box); the foot still counts it.
  expect(["see-through box", "none"]).toContain(p["J1"]!.as);
  await expect(panel(page).locator(".board-status")).toContainText("1 part without a 3D model (model file not here)");
  await expect(page.locator(".board-3d")).toHaveAttribute("data-models", /"shown":3,"parts":4/);
  await page.locator(".board-3d").screenshot({ path: test.info().outputPath("models-top.png") });

  // Picking hits the model like the box: a click on U1's body highlights U1.
  const u1 = await page.evaluate(() => (window as unknown as { zhinuBoard: { screenOf(a: unknown): { x: number; y: number } | undefined } }).zhinuBoard.screenOf({ point: { x: 25, y: 18 } }));
  await page.mouse.click(u1!.x, u1!.y);
  await expect(panel(page)).toHaveAttribute("data-highlight", "U1");

  // From below: C1's model is there.
  await panel(page).getByRole("button", { name: "Flip board" }).click();
  await expect(page.locator(".board-3d")).toHaveAttribute("data-side", "bottom");
  await page.locator(".board-3d").screenshot({ path: test.info().outputPath("models-bottom.png") });
});

test("3D board: a 300-part board's models load lazily and orbit smoothly (numbers for the report)", { tag: "@perf" }, async ({ page }) => {
  test.skip(!KICAD, "needs KiCad's 3D model library");
  test.setTimeout(300_000);
  const paths = [
    M("Resistor_SMD", "R_0603_1608Metric"), M("Resistor_SMD", "R_0805_2012Metric"), M("Capacitor_SMD", "C_0603_1608Metric"), M("Capacitor_SMD", "C_0805_2012Metric"),
    M("Capacitor_SMD", "C_1206_3216Metric"), M("Package_SO", "SOIC-8_3.9x4.9mm_P1.27mm"), M("Package_TO_SOT_SMD", "SOT-23"), M("Package_DFN_QFN", "QFN-32-1EP_5x5mm_P0.5mm_EP3.45x3.45mm"),
    M("Package_SO", "TSSOP-20_4.4x6.5mm_P0.65mm"), M("Diode_SMD", "D_SOD-123"), M("LED_SMD", "LED_0603_1608Metric"), M("Connector_PinHeader_2.54mm", "PinHeader_1x02_P2.54mm_Vertical"),
  ];
  const t0 = Date.now();
  await openBoard(
    page,
    `const tpl = { R: b.footprints.find((f) => f.refdes === "R1"), U: b.footprints.find((f) => f.refdes === "U1") };
     const fps = [];
     for (let i = 0; i < 300; i++) {
       const col = i % 20, row = Math.floor(i / 20), big = i % 6 === 5;
       const src = big ? tpl.U : tpl.R, at = { x: 5 + col * 8, y: 5 + row * 8 };
       const dx = at.x - src.at.x, dy = at.y - src.at.y;
       const path = arg.paths[big ? 5 + (Math.floor(i / 6) % 4) : [0, 1, 2, 3, 4, 9, 10, 11][i % 8]];
       fps.push({ ...structuredClone(src), id: "P" + i, refdes: (big ? "U" : "R") + (i + 1), at, rotation: (i * 45) % 360, side: i % 2 ? "bottom" : "top",
         pads: src.pads.map((p) => ({ ...p, at: { x: p.at.x + dx, y: p.at.y + dy }, outline: undefined })), graphics: [], models: [arg.model(path)] });
     }
     b.footprints = fps; b.tracks = []; b.vias = []; b.zones = [];
     b.outline = [[0, 0, 165, 0], [165, 0, 165, 125], [165, 125, 0, 125], [0, 125, 0, 0]].map(([x1, y1, x2, y2]) => ({ type: "segment", a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, width: 0.1 }));
     b.source.files = ["big-board.json"];
     return b;`.replace("arg.model(path)", "{ path, offset: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } }"),
    { paths },
  );
  const loaded = Date.now() - t0;
  const state = JSON.parse((await page.locator(".board-3d").getAttribute("data-models"))!) as { shown: number; parts: number; files: number; readMs: number };
  expect(state).toMatchObject({ shown: 300, parts: 300, files: 12 });
  const p = await parts(page);
  const meshes = Object.values(p).reduce((n, i) => n + i.meshes, 0);
  // Bottom parts under the board.
  expect(p["R2"]!.max[2]).toBeLessThanOrEqual(-0.79);

  const withModels = await orbit(page);
  const triangles = Object.values(p).reduce((n, i) => n + i.triangles, 0);
  const gpu = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2") as WebGL2RenderingContext | null;
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    return ext ? String(gl!.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "unknown";
  });
  await page.locator(".board-3d").screenshot({ path: test.info().outputPath("big-board.png") });
  // The same board as boxes (no models named), for comparison.
  await page.evaluate(() => {
    const w = window as unknown as { zhinuBoard: { get(): { board: { footprints: { models: unknown[] }[]; source: { files: string[] } } }; openBoard(b: unknown, o: unknown): void } };
    const b = structuredClone(w.zhinuBoard.get().board);
    for (const f of b.footprints) f.models = [];
    b.source.files = ["big-boxes.json"];
    w.zhinuBoard.openBoard(b, { from: "file", title: "big-boxes.json" });
  });
  await expect(panel(page).locator(".board-status")).toContainText("big-boxes.json");
  const boxes = await orbit(page);
  const numbers = { loadedMs: loaded, stepReadMs: Math.round(state.readMs), parts: 300, files: 12, meshes, triangles, gpu, withModels, boxes };
  test.info().annotations.push({ type: "numbers", description: JSON.stringify(numbers) });
  console.log("300-part board:", JSON.stringify(numbers));
  // Loose: it orbits at all (no multi-second stalls).
  expect(withModels.p95).toBeLessThan(1000);
});

/** Orbit for a while with the mouse; frame intervals measured in the page (ms). */
async function orbit(page: Page) {
  const box = (await page.locator(".board-3d canvas.board-canvas").boundingBox())!;
  await page.evaluate(() => {
    const w = window as unknown as { frames: number[]; stop: boolean };
    w.frames = [];
    w.stop = false;
    let last = performance.now();
    const tick = (t: number) => {
      w.frames.push(t - last);
      last = t;
      if (!w.stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let i = 0; i < 120; i++) await page.mouse.move(cx + Math.sin(i / 10) * 200, cy + Math.cos(i / 15) * 80);
  await page.mouse.up();
  const frames = await page.evaluate(() => {
    const w = window as unknown as { frames: number[]; stop: boolean };
    w.stop = true;
    return w.frames.slice(2);
  });
  const sorted = [...frames].sort((a, b) => a - b);
  const r = (n: number) => Math.round(n * 10) / 10;
  return { frames: frames.length, median: r(sorted[Math.floor(sorted.length / 2)]!), p95: r(sorted[Math.floor(sorted.length * 0.95)]!) };
}
