/**
 * Pictures of the hobby parts (batch 45 H) in Niulang's 3D view of a running throwaway Qixi:
 *   cd tests/e2e && node hobby-shots.mjs <port> <out folder> <item[:name]> …   (three sides each: -a, -b, -top)
 */
import { chromium } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { mkdirSync } from "node:fs";

const [port, out, ...items] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const s = await connectSession(`ws://127.0.0.1:${port}/rpc`, { kind: "agent", id: "claude-opus-5-6", model: "claude-opus-5-6", provider: "anthropic" }, WebSocket);
const [width, height] = (process.env.HOBBY_WINDOW ?? "1500x1000").split("x").map(Number);
const page = await b.newPage({ viewport: { width, height } });
await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
for (const it of items) {
  const [item, name = item, only] = it.split(":");
  await page.goto(`http://localhost:${port}/niulang/?item=${item}`);
  const v = page.getByTestId("viewer");
  await page.waitForFunction(() => { const e = document.querySelector('[data-testid="viewer"]'); return e && e.getAttribute("data-loaded") && e.getAttribute("data-loaded") !== "0"; }, null, { timeout: 60_000 });
  const through = page.getByRole("button", { name: "See through" });
  if (await through.evaluate((e) => e.getAttribute("aria-pressed") === "true" || e.classList.contains("on"), null, { timeout: 3000 }).catch(() => false)) await through.click();
  await page.waitForTimeout(1500);
  const boxes = [];
  for (const x of (await s.call("niulang.item.get", { item })).bodies) boxes.push((await s.call("niulang.body.get", { body: x.body.id })).tree.result?.bbox);
  // An assembly has no bodies of its own: say its size, HOBBY_BOX='[[x,y,z],[x,y,z]]'.
  const box = boxes.length ? [0, 1].map((e) => [0, 1, 2].map((k) => Math[e ? "max" : "min"](...boxes.filter(Boolean).map((q) => q[e][k])))) : JSON.parse(process.env.HOBBY_BOX);
  const c = [0, 1, 2].map((k) => (box[0][k] + box[1][k]) / 2);
  const size = Math.hypot(...[0, 1, 2].map((k) => box[1][k] - box[0][k]));
  const views = { a: [-0.62, -0.9, 0.75], b: [0.95, 0.75, 0.6], top: [0, -0.02, 1.2] };
  for (const [k, d] of Object.entries(views)) {
    if (only && only !== k) continue;
    const l = Math.hypot(...d), r = size * (size > 95 && boxes.length ? 1.75 : boxes.length ? 1.45 : 1.55); // a wide part needs more room
    await page.evaluate((q) => window.niulangTest.setCamera(q), { position: c.map((x, i) => x + (d[i] / l) * r), target: c, up: [0, 0, 1], fov: 40 });
    await page.waitForTimeout(600);
    await v.screenshot({ path: `${out}/${name}-${k}.png` });
  }
  console.log(name, JSON.stringify(box), await v.getAttribute("data-loaded"));
}
await b.close();
process.exit(0);
