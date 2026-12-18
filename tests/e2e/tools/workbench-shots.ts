/**
 * Screenshots of Zhinü's chat, explorer, ink (on a sheet, on a panel) and a whiteboard, for comparing before
 * and after the workbench move (batch 9, D0227). Against a running throwaway Zhinü:
 *
 *   ZHINU_KB=$(mktemp -d) ZHINU_CONFIG_DIR=$(mktemp -d) pnpm --filter @zhinu/web dev --port 5186
 *   cd tests/e2e && node tools/workbench-shots.ts http://localhost:5186 <out-dir>
 *
 * Compare two runs with `node tools/workbench-shots.ts --compare <before-dir> <after-dir> [x0,y0,x1,y1 …]`: pixels that
 * differ, outside the boxes given (the explorer shows the throwaway workspace's random folder name; the
 * companion is animated).
 */
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const ben: Actor = { kind: "human", id: "Ben" };

if (process.argv[2] === "--compare") {
  const [, , , a, b, ...masks] = process.argv;
  const boxes = masks.map((m) => m.split(",").map(Number) as [number, number, number, number]);
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const f of readdirSync(a!).filter((x) => x.endsWith(".png"))) {
    const one = readFileSync(join(a!, f)).toString("base64");
    const two = readFileSync(join(b!, f)).toString("base64");
    // Pixel diff in the browser (no image library): count pixels that differ by more than a little.
    const r = await page.evaluate(async ([x, y, m]) => {
      const load = async (s: string) => { const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); return i; };
      const [i, j] = [await load(x!), await load(y!)];
      if (i.width !== j.width || i.height !== j.height) return { size: `${i.width}x${i.height} vs ${j.width}x${j.height}`, diff: -1, boxes: "" };
      const data = (im: HTMLImageElement) => { const c = new OffscreenCanvas(im.width, im.height); const g = c.getContext("2d")!; g.drawImage(im, 0, 0); return g.getImageData(0, 0, im.width, im.height).data; };
      const [p, q] = [data(i), data(j)];
      let diff = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
      for (let k = 0; k < p.length; k += 4) {
        if (Math.abs(p[k]! - q[k]!) + Math.abs(p[k + 1]! - q[k + 1]!) + Math.abs(p[k + 2]! - q[k + 2]!) > 24) {
          const px = (k / 4) % i.width, py = Math.floor(k / 4 / i.width);
          if ((m as unknown as number[][]).some(([a0, b0, a1, b1]) => px >= a0! && px <= a1! && py >= b0! && py <= b1!)) continue;
          diff++;
          x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py);
        }
      }
      return { size: `${i.width}x${i.height}`, diff, boxes: diff ? `${x0},${y0}–${x1},${y1}` : "" };
    }, [one, two, f.startsWith("02-") ? [] : boxes] as never);
    console.log(`${f}: ${r.size}, ${r.diff} px differ ${r.boxes}`);
  }
  await browser.close();
  process.exit(0);
}

const [base = "http://localhost:5186", out = "workbench-shots"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const rpc = `${base.replace(/^http/, "ws")}/rpc`;
const design = "fixture/rc_filter";
const c = await connectSession(rpc, ben, WebSocket as never, 60_000);
await c.call("cell.open", { id: design });
await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });
const project = (await c.call("state.get", {}))!.project;
for (const k of Object.values(project.sketches ?? {})) await c.call("dispatch", { commands: [{ type: "sketch.remove", args: { sketch: k.id } }] as never });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const shot = async (name: string, el?: string) => {
  await page.waitForTimeout(600);
  await (el ? page.locator(el).first().screenshot({ path: join(out, `${name}.png`), animations: "disabled", caret: "hide" }) : page.screenshot({ path: join(out, `${name}.png`), animations: "disabled", caret: "hide" }));
};
async function drag(p: Page, pts: { x: number; y: number }[]) {
  await p.mouse.move(pts[0]!.x, pts[0]!.y);
  await p.mouse.down();
  for (const q of pts.slice(1)) await p.mouse.move(q.x, q.y);
  await p.mouse.up();
}
const loop = (cx: number, cy: number, r: number, n = 40) => Array.from({ length: n + 1 }, (_, i) => ({ x: cx + r * Math.cos((i / n) * 2.1 * Math.PI), y: cy + r * 0.8 * Math.sin((i / n) * 2.1 * Math.PI) }));

await page.goto(`${base}/?design=${encodeURIComponent(design)}`);
await page.locator(".conn-live").waitFor();
await page.locator(`.app[data-design="${design}"]`).waitFor({ timeout: 30_000 });
await page.locator("canvas.viewer").first().waitFor();
await page.waitForTimeout(1500);
await shot("01-app");
await shot("02-explorer", ".explorer");

// Chat: a slash command (no model needed) and its answer.
const box = page.getByRole("textbox", { name: "Message" });
await box.fill("/help");
await box.press("Enter");
await page.waitForTimeout(1200);
await shot("03-chat", ".chat");
await box.fill("what is R1?");
await shot("04-chat-typing", ".chat");
await box.fill("");

// Ink on the sheet: Draw, a loop on the schematic.
await page.getByRole("button", { name: "Draw", exact: true }).first().click();
await page.getByRole("toolbar", { name: "Ink" }).waitFor();
const sch = (await page.locator("canvas.viewer").first().boundingBox())!;
await drag(page, loop(sch.x + sch.width * 0.45, sch.y + sch.height * 0.45, 60));
await page.waitForTimeout(800);
await shot("05-ink-sheet");
// Ink on a panel: a loop over the explorer.
const ex = (await page.locator(".explorer").first().boundingBox())!;
await drag(page, loop(ex.x + ex.width * 0.5, ex.y + 120, 40));
await page.waitForTimeout(800);
await shot("06-ink-panel");
await page.getByRole("toolbar", { name: "Ink" }).getByRole("button", { name: "Done" }).click();
await page.waitForTimeout(500);
await shot("07-ink-done");

// A whiteboard: open it, draw a rectangle and a pen stroke.
await page.getByRole("button", { name: "Draw", exact: true }).first().click();
await page.getByRole("button", { name: "Whiteboards", exact: true }).click();
await page.getByRole("button", { name: "Done" }).click();
const panel = page.locator(".whiteboard-panel");
await panel.waitFor();
await page.waitForTimeout(800);
const area = panel.locator(".scratch-area");
const r = (await area.boundingBox())!;
await panel.getByRole("button", { name: "✎ Draw" }).click();
const tools = page.getByRole("toolbar", { name: "Ink" });
await tools.locator('[aria-haspopup="menu"]').click();
await tools.getByRole("menuitemradio", { name: "Rectangle" }).click();
await drag(page, [{ x: r.x + r.width * 0.1, y: r.y + r.height * 0.1 }, { x: r.x + r.width * 0.3, y: r.y + r.height * 0.2 }, { x: r.x + r.width * 0.4, y: r.y + r.height * 0.3 }]);
await page.waitForTimeout(500);
await shot("08-whiteboard-drawing");
await tools.getByRole("button", { name: "Done" }).click();
await page.mouse.click(r.x + r.width * 0.25, r.y + r.height * 0.2, { button: "right" });
await page.waitForTimeout(400);
await shot("09-whiteboard-menu");
await page.getByRole("menu", { name: "Whiteboard" }).getByRole("menuitem", { name: "Make block…", exact: true }).click().catch(() => undefined);
await page.waitForTimeout(600);
await page.keyboard.type("Power");
await page.keyboard.press("Enter");
await page.waitForTimeout(800);
await shot("10-whiteboard-block");
await browser.close();
c.close();
console.log("shots in", out);
