/**
 * Screenshots for next-batch items 10 and 21 (probe-glyph session), against a running Zhinü:
 *
 *   ZHINU_KB=$(mktemp -d) ZHINU_CONFIG_DIR=$(mktemp -d) pnpm --filter @zhinu/web dev --port 5183
 *   cd tests/e2e && node tools/probe-zoom-shots.ts http://localhost:5183 <out-dir>
 *
 * Item 10: the red/black probe pair on C1 of fixture/rc_filter on the light and dark schematic, and
 * on TP1/TP2 of the example board in 2D and 3D. Item 21: fixture/reused_sheet's sub-sheet names at
 * three zooms.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { openBoardViewer } from "../open-window.ts";

const [base = "http://localhost:5183", out = "probe-zoom-shots"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const ben: Actor = { kind: "human", id: "Ben" };
const rpc = `${base.replace(/^http/, "ws")}/rpc`;
const browser = await chromium.launch();

async function open(theme: "light" | "dark", design: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: theme });
  await ctx.addInitScript((t) => localStorage.setItem("zhinu.theme", t), theme);
  const page = await ctx.newPage();
  await page.goto(`${base}/?design=${design}`);
  await page.locator(`.app[data-design="${design}"]`).waitFor({ timeout: 60_000 });
  await page.locator("canvas.viewer").first().waitFor();
  await page.waitForTimeout(800);
  return page;
}

// The probes: red on C1.1 (VOUT), black on C1.2 (GND), once the design is open.
await (await open("light", "fixture/rc_filter")).context().close();
const c = await connectSession(rpc, { kind: "agent", id: "shots", model: "test-model", provider: "screenshot script (not an AI)", onBehalfOf: "Ben" }, WebSocket as never);
const p = (await c.call("state.get", {}))!.project;
const c1 = Object.values(p.sheets).flatMap((s) => s.symbols).find((s) => s.fields.Reference === "C1")!;
await c.call("dispatch", {
  commands: { type: "probe.show", args: { red: { anchor: { type: "pin", id: c1.uuid, pin: "1" } }, black: { anchor: { type: "pin", id: c1.uuid, pin: "2" } }, instrument: "dc_volts", expected: { value: 2.5, tolerance: 0.05, unit: "V" } } },
}).catch(async (e: Error) => {
  console.log(`probe.show with expected failed (${e.message}); without`);
  await c.call("dispatch", { commands: { type: "probe.show", args: { red: { anchor: { type: "pin", id: c1.uuid, pin: "1" } }, black: { anchor: { type: "pin", id: c1.uuid, pin: "2" } }, instrument: "dc_volts" } } });
});

/** Zoom the schematic so that sheet point `at` is centred at `scale` px/mm. */
async function zoomTo(page: Page, at: { x: number; y: number }, scale: number) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  for (let k = 0; k < 20; k++) {
    const v = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
    const f = scale / v.scale;
    if (Math.abs(Math.log(f)) < 0.01) break;
    await page.mouse.move(box.x + at.x * v.scale + v.ox, box.y + at.y * v.scale + v.oy);
    await page.mouse.wheel(0, Math.max(-500, Math.min(500, -Math.log(f) / 0.0015)));
    await page.waitForTimeout(120);
  }
  // Pan the point to the middle.
  const v = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  const from = { x: box.x + at.x * v.scale + v.ox, y: box.y + at.y * v.scale + v.oy };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up({ button: "middle" });
  await page.waitForTimeout(1500); // the zoom readout fades
}

const pinAt = (pin: string) => {
  const lib = Object.values(p.sheets).find((s) => s.symbols.includes(c1))!.libSymbols[c1.libId]!;
  const q = lib.pins.find((x) => x.number === pin)!;
  return { x: c1.at.x + q.at.x, y: c1.at.y - q.at.y };
};
const mid = { x: (pinAt("1").x + pinAt("2").x) / 2, y: (pinAt("1").y + pinAt("2").y) / 2 };
for (const theme of ["light", "dark"] as const) {
  const page = await open(theme, "fixture/rc_filter");
  await zoomTo(page, mid, 14);
  await page.locator("canvas.viewer").first().screenshot({ path: join(out, `10-schematic-${theme}.png`) });
  console.log(`10-schematic-${theme}.png`);
  if (theme === "dark") {
    // The board: the example, with the same red/black pair on TP1 (VOUT) and TP2 (GND), as link-viewer.ts sets them.
    await openBoardViewer(page);
    const panel = page.locator(".board-panel");
    await panel.getByRole("button", { name: "show the example board" }).click();
    await page.locator(".dv-groupview", { has: panel }).getByRole("button", { name: "Maximise" }).click();
    await page.locator("canvas.board-2d").waitFor();
    await page.evaluate(() =>
      (window as unknown as { zhinuBoard: { setMarkers(s: string, m: unknown[]): void } }).zhinuBoard.setMarkers("probes", [
        { id: "r", at: { pad: "TP1.1" }, color: "#dc2626", style: "probe", polarity: "red", lean: "right", label: "DC V 2.5 V ±5 %" },
        { id: "b", at: { pad: "TP2.1" }, color: "#1f2937", style: "probe", polarity: "black", lean: "left", label: "COM" },
      ]),
    );
    await page.waitForTimeout(800);
    await panel.screenshot({ path: join(out, "10-board-2d.png") });
    console.log("10-board-2d.png");
    await panel.getByRole("button", { name: "3D", exact: true }).click();
    await page.waitForTimeout(3000);
    await panel.screenshot({ path: join(out, "10-board-3d.png") });
    console.log("10-board-3d.png");
  }
  await page.context().close();
}
await c.call("dispatch", { commands: { type: "probe.clear", args: {} } }).catch(() => {});
c.close();

// Item 21: sub-sheet names at three zooms.
const page = await open("light", "fixture/reused_sheet");
const c2 = await connectSession(rpc, ben, WebSocket as never);
const rs = (await c2.call("state.get", {}))!.project;
c2.close();
const root = rs.sheets[rs.rootFile]!;
const s = root.sheets[0]!;
const centre = { x: s.at.x + s.size.x / 2, y: s.at.y + s.size.y / 2 };
for (const [name, scale] of [["near", 12], ["middle", 4.5], ["far", 0.9]] as const) {
  await zoomTo(page, centre, scale);
  await page.locator("canvas.viewer").first().screenshot({ path: join(out, `21-sheet-names-${name}-${scale}pxmm.png`) });
  console.log(`21-sheet-names-${name}-${scale}pxmm.png`);
}
await browser.close();
