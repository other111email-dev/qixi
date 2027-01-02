/**
 * A part's own 3D on the board, both apps (Qixi Q0593; Ben, 2027-01-01: "this way we can get model for any weird part").
 * LOOP-EX1, a made-up test point KiCad has no model for, is drawn in Niulang (../made-up-loop.ts) and saved on its library
 * cell. Placed twice, one turned on the top and one on the bottom, both show it in the layout's 3D view; the
 * library's 3D view has it on its pad, and a Turn there reaches the board; the board stands in a Niulang assembly with it.
 * Run: cd tests/e2e && npx playwright test -c qixi/playwright.config.ts --workers=1 b60-part-shape.spec.ts
 */
import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { NiulangSessionMethods } from "../../../packages/niulang-core/src/index.ts";
import { type Actor, connectSession, genericLibrary, type Methods } from "@zhinu/core";
import { openBoardViewer } from "../open-window.ts";
import { drawLoop } from "../made-up-loop.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208);
const ben: Actor = { kind: "human", id: "Ben" };
const mm = (v: number) => v * 1e6;

test("a part drawn in Niulang stands on the board, on both sides, and in its assembly", async ({ page }) => {
  test.setTimeout(240_000);
  const connect = (a: Actor) => connectSession<Methods & NiulangSessionMethods>(`ws://localhost:${PORT}/rpc`, a, WebSocket as never, 30_000);
  const c = await connect(ben), shots = process.env["ZHINU_SHOTS"] ?? test.info().outputPath("pictures"); // kept by the GitHub run
  mkdirSync(shots, { recursive: true });
  try {
    const R = genericLibrary().cells["R"]!;
    await c.call("libraries.create", { name: "probe", title: "Probe points (test)" });
    const cell = (await c.call("libraries.putCell", { library: "probe", cell: {
      ...R, name: "LOOP-EX1", role: "family", description: "Made-up test point (test data)", parameters: { package: { type: "choice", choices: ["LOOP-EX1"], default: "LOOP-EX1" } }, table: undefined, formulas: undefined, rules: undefined, fields: {},
      symbol: { ...R.symbol, libId: "probe:LOOP-EX1", referencePrefix: "TP", pins: [{ ...R.symbol.pins[0]!, number: "1", name: "1" }] },
      views: { footprint: { byPackage: { "LOOP-EX1": { footprint: "TestPoint:TestPoint_Pad_4.0x4.0mm" } }, generator: { id: "zhinu.ipc7351b", version: 1, settings: { packages: { "LOOP-EX1": { maker: { page: 1, pads: [{ number: "1", x: 0, y: 0, w: 5.6, h: 4 }], body: { L: 4.6, W: 3.3 } } } } } } } },
      source: { kind: "datasheet", ref: "made-up part (test data)" }, revision: 1, revisions: [],
    } as never })).cell;
    await drawLoop(c, cell.id!);

    const board = (await c.call("cell.create", { name: "probe board" })).designId;
    const put = async (x: number) => (await c.call("libraries.place", { library: "probe", cell: "LOOP-EX1", at: { x, y: 50.8 } })).reference!;
    const top = await put(50.8), bottom = await put(76.2);
    await c.call("layout.start", { from: "schematic", size: { w: 20, h: 12 } });
    await c.call("layout.edit", { ops: [{ op: "move_to", name: top, at: { x: mm(5.5), y: mm(6) }, rotation: 60 }, { op: "move_to", name: bottom, at: { x: mm(14), y: mm(6) }, rotation: 0 }, { op: "flip", names: [bottom] }] });
    const fps = (await c.call("layout.file", {}))!.board.footprints;
    const ask = async () => {
      const now = () => c.call("models3d.chosenFor", { parts: fps.map((f) => ({ footprint: f.libId!, mpns: [], ref: f.refdes })) });
      await expect.poll(async () => (await now()).reading ?? 0, { timeout: 60_000 }).toBe(0); // read for the first time
      return (await now()).chosen;
    };
    for (const m of await ask()) expect(m).toMatchObject({ own: true, line: expect.stringMatching(/as drawn.*1 of 1 pads/), placement: { offset: { x: 0, y: 0, z: 0 }, rotate: { x: 0, y: 0, z: 0 } } });

    await page.goto(`/?design=${encodeURIComponent(board)}`);
    await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
    const gl = await page.evaluate(() => { const v = document.createElement("canvas"); return !!(v.getContext("webgl2") ?? v.getContext("webgl")); });
    test.skip(!gl, "needs WebGL");
    await openBoardViewer(page);
    const panel = page.locator(".board-panel");
    await panel.getByRole("button", { name: "3D", exact: true }).click();
    const view = page.locator(".board-3d");
    await expect(view).toHaveAttribute("data-models", /"shown":2,"parts":2,"reading":0/, { timeout: 60_000 });
    await view.screenshot({ path: `${shots}/board-top.png` });
    // Seen from below: the other one hangs there.
    const box = (await view.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y - box.height * 0.45, { steps: 12 });
    await page.mouse.up();
    await view.screenshot({ path: `${shots}/board-below.png` });

    // The library's 3D view: on its pad, and turned there it turns on the board.
    await page.getByRole("button", { name: "Library", exact: true }).click();
    const lib = page.getByLabel("Library view"), col = (name: string) => lib.getByLabel(name, { exact: true });
    await col("Library").locator('[data-library="probe"]').click();
    await col("Cell").locator('[data-cell="LOOP-EX1"]').click();
    const said = lib.locator("[data-shape]");
    await lib.locator('[data-view="model3d"]').click();
    await expect(said).toHaveAttribute("data-shape", "as-drawn", { timeout: 30_000 });
    await expect(lib.locator(".fp-3d")).toHaveAttribute("data-state", "model", { timeout: 30_000 });
    await lib.locator(".fp-3d").screenshot({ path: `${shots}/library.png` });
    await lib.getByRole("button", { name: "Turn", exact: true }).click();
    await expect(said).toHaveAttribute("data-shape", "set");
    expect((await ask())[0]!.placement!.rotate.z).toBe(90);
    await lib.locator(".fp-3d").screenshot({ path: `${shots}/library-turned.png` });
    await lib.getByRole("button", { name: "Fit to the pads" }).click();
    await expect(said).toHaveAttribute("data-shape", "as-drawn");

    // In Niulang: the board's body has both loops, so an assembly of it does.
    const id = (await c.call("niulang.items.list", {})).find((i) => i.title === "probe board")!.id;
    await c.call("niulang.assembly.create", { title: "Probe box", parts: [{ item: id }] });
    await page.goto("/niulang/?item=probe-box");
    await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
    await page.screenshot({ path: `${shots}/niulang.png` });
  } finally {
    c.close();
  }
});
