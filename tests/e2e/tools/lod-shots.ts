/**
 * Frame times and screenshots of a big design at several zooms (D0149), against a running Zhinü:
 *
 *   node fixtures/ic-design/build.ts /tmp/ic4 4
 *   node packages/cli/src/main.ts import /tmp/ic4/ic_array.kicad_sch $WS/ic_array
 *   ZHINU_KB=$WS ZHINU_CONFIG_DIR=$(mktemp -d) pnpm --filter @zhinu/web dev --port 5370
 *   cd tests/e2e && node tools/lod-shots.ts http://localhost:5370 my/ic_array <out-dir>
 *
 * Explodes every level, then at each zoom draws frames with the level-of-detail rule and with
 * everything drawn (`window.zhinuDrawAll`, as before D0149) and prints the canvas time of each.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { icDesign } from "../../../fixtures/ic-design/generate.ts";
import { buildScene } from "../../../packages/render/src/index.ts";

const [base = "http://localhost:5370", design = "my/ic_array", out = "lod-shots"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const ben: Actor = { kind: "human", id: "Ben" };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.goto(`${base}/?design=${encodeURIComponent(design)}`);
await page.locator(`.app[data-design="${design}"]`).waitFor({ timeout: 300_000 });
// Room for the schematic: close the side panels.
for (const name of ["Chat", "Files"]) {
  const close = page.locator(".panel", { hasText: name }).getByRole("button", { name: "Close" }).first();
  if (await close.isVisible().catch(() => false)) await close.click().catch(() => {});
}
const canvas = page.locator("canvas.viewer").first();
await canvas.waitFor();
const c = await connectSession(`${base.replace(/^http/, "ws")}/rpc`, ben, WebSocket as never, 180_000);
await c.call("view.explode", { levels: "all" });
c.close();
await page.waitForFunction(() => (document.querySelector(".schematic")?.getAttribute("data-exploded") ?? "").length > 0, null, { timeout: 300_000 });
await page.waitForTimeout(2000);
const box = (await canvas.boundingBox())!;

/** Canvas time of `n` redraws (tiny zoom steps there and back), median, ms. */
async function frames(n: number, all: boolean): Promise<{ ms: number; drawn: number }> {
  await page.evaluate((a) => ((window as unknown as { zhinuDrawAll: boolean }).zhinuDrawAll = a), all);
  const times: number[] = [];
  let drawn = 0;
  await page.mouse.move(box.x + box.width - 5, box.y + 5);
  for (let i = 0; i < n; i++) {
    await page.mouse.wheel(0, i % 2 ? 1 : -1);
    await page.waitForTimeout(30);
    times.push(Number(await canvas.getAttribute("data-frame-ms")));
    drawn = Number(await canvas.getAttribute("data-drawn"));
  }
  times.sort((a, b) => a - b);
  return { ms: times[Math.floor(n / 2)]!, drawn };
}

// Where the top-left bit-cell column lands (the same generator the design was built from).
const depth = Number(process.env.IC_DEPTH ?? 4);
const scene = buildScene(icDesign({ depth }), undefined, { all: Infinity });
const deepest = scene.exploded!.filter((e) => e.level === depth).sort((a, b) => a.box.min.x + a.box.min.y - (b.box.min.x + b.box.min.y))[0]!;
const ref = scene.prims.find((p) => p.inner?.path === deepest.path && p.role === "reference")!;
const tgt = ref.t === "text" ? ref.at : { x: 0, y: 0 };
const colW = deepest.box.max.x - deepest.box.min.x;
const view = async () => JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
/** Zoom about the target to `scale` px/mm (wheel steps, as a person would). */
async function zoomTo(scale: number) {
  for (let k = 0; k < 12; k++) {
    const v = await view();
    const f = scale / v.scale;
    if (Math.abs(Math.log(f)) < 0.02) break;
    await page.mouse.move(box.x + tgt.x * v.scale + v.ox, box.y + tgt.y * v.scale + v.oy);
    await page.mouse.wheel(0, Math.max(-700, Math.min(700, -Math.log(f) / 0.0015)));
    await page.waitForTimeout(150);
  }
}
const zooms: [string, number | undefined][] = [
  ["fit", undefined],
  ["column-150px", 150 / colW],
  ["column-1000px", 1000 / colW],
  ["text-readable", 9 / (ref.t === "text" ? ref.size : 1)],
];
const results: unknown[] = [];
for (const [i, [label, scale]] of zooms.entries()) {
  if (scale) await zoomTo(scale);
  const lod = await frames(9, false);
  const all = await frames(5, true);
  await page.evaluate(() => ((window as unknown as { zhinuDrawAll: boolean }).zhinuDrawAll = false));
  await page.mouse.wheel(0, 1);
  await page.mouse.move(2, 2); // off the canvas: no hover highlight in the picture
  await page.waitForTimeout(300);
  const file = join(out, `${i + 1}-${label}.png`);
  await canvas.screenshot({ path: file });
  results.push({ zoom: label, scale: (await view()).scale.toFixed(2), lodMs: lod.ms, drawnItems: lod.drawn, drawAllMs: all.ms, screenshot: file });
}
// Hover a part too small to read: its name next to the pointer.
await zoomTo(150 / colW);
{
  const v = await view();
  await page.mouse.move(box.x + tgt.x * v.scale + v.ox, box.y + tgt.y * v.scale + v.oy);
  await page.mouse.move(box.x + tgt.x * v.scale + v.ox - 3, box.y + tgt.y * v.scale + v.oy);
  await page.waitForTimeout(300);
  const tip = await page.locator(".lod-tip").textContent().catch(() => null);
  const file = join(out, "5-hover-name.png");
  await page.screenshot({ path: file });
  results.push({ hover: tip, screenshot: file });
}
console.log(JSON.stringify(results, null, 1));
await browser.close();
