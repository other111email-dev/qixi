/**
 * The companion keeps clear of buttons and words (batch 45 K), in Zhinü (light) and Niulang (dark): wherever she stands
 * or walks for two minutes of the page's clock, no visible control or run of text is under her square.
 * Its own server, one port up: a whole Qixi, for both apps.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6320 npx playwright test -c niulang/playwright.config.ts --workers=1 b45-k-companion-clear.spec.ts
 * COMPANION_SHOTS=<dir> saves screenshots.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203) + 1, URL_ = `http://localhost:${PORT}`;
const SHOTS = process.env.COMPANION_SHOTS;
let server: ChildProcess, dir: string;
test.beforeAll(async () => {
  test.setTimeout(90_000);
  dir = mkdtempSync(join(tmpdir(), "companion-"));
  const { ZHINU_WORKSPACE: _w, ...env } = process.env;
  server = spawn("node", ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...env, QIXI_DEV: "1", QIXI_PORT: String(PORT), ZHINU_KB: join(dir, "kb"), ZHINU_CONFIG_DIR: join(dir, "config"), ZHINU_FEATURES: "all" }, stdio: "ignore", detached: true });
  await expect.poll(() => fetch(`${URL_}/niulang/`).then((r) => r.ok, () => false), { timeout: 60_000 }).toBe(true);
});
test.afterAll(async () => {
  try { process.kill(-server.pid!, "SIGTERM"); } catch { /* it has ended */ }
  await expect.poll(() => fetch(URL_).then(() => true, () => false), { timeout: 20_000 }).toBe(false);
  rmSync(dir, { recursive: true, force: true });
});

/** What is visible under her now (its words or its label), read on its own, not with the companion's code. */
const under = (page: Page) => page.evaluate(() => {
  const el = document.querySelector<HTMLElement>(".companion-her")!;
  const act = el.dataset.act!, x = Number(el.dataset.x), y = Number(el.dataset.y);
  if (act === "fly" || act === "hop" || act === "spin" || act === "point") return { act, x, y, found: [] as string[] };
  const own = ".companion-her, .companion-helper";
  const hit = (r: DOMRect, of: Element) => {
    // 2 px in from her edges: she may stand right on a button's top edge.
    const x0 = Math.max(r.left, x - 42), x1 = Math.min(r.right, x + 42), y0 = Math.max(r.top, y - 78), y1 = Math.min(r.bottom, y - 2);
    if (x1 <= x0 || y1 <= y0) return false;
    const at = document.elementsFromPoint((x0 + x1) / 2, (y0 + y1) / 2).find((e) => !e.closest(own));
    return !!at && (at === of || of.contains(at) || at.contains(of));
  };
  const found: string[] = [], range = document.createRange(), walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const n = walk.currentNode, p = n.parentElement!;
    if (!n.nodeValue!.trim() || p.closest(`${own}, script, style`)) continue;
    range.selectNodeContents(n);
    if (hit(range.getBoundingClientRect(), p)) found.push(n.nodeValue!.trim().slice(0, 40));
  }
  for (const c of document.querySelectorAll("button, input, textarea, select")) if (!c.closest(own) && hit(c.getBoundingClientRect(), c)) found.push(`${c.tagName} ${c.getAttribute("aria-label") ?? c.textContent}`);
  return { act, x, y, found };
});

async function watch(page: Page, name: string) {
  await expect(page.locator(".companion-her")).toBeAttached({ timeout: 30_000 });
  await page.clock.runFor(4000);
  const stood = new Set<string>();
  for (let i = 0; i < 240; i++) {
    await page.clock.runFor(500);
    const u = await under(page);
    if (u.found.length && SHOTS) await page.screenshot({ path: join(SHOTS, `${name}-covers.png`) });
    expect(u.found, `${name}: under her at ${u.x},${u.y} (${u.act})`).toEqual([]);
    if (u.act === "stand") stood.add(`${u.x},${u.y}`);
  }
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  expect(stood.size, "she still wanders").toBeGreaterThan(3);
}
const at11 = () => { const d = new Date(); d.setHours(11, 0, 0, 0); return d; };

test("Zhinü, light: she covers no button and no words while she stands or walks", async ({ page }) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ colorScheme: "light" });
  await page.clock.install({ time: at11() });
  await page.goto(`${URL_}/?design=${encodeURIComponent("fixture/rc_filter")}`);
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
  await watch(page, "zhinu-light");
});

test("Niulang, dark, a breadboard: he covers no button (the timeline's end) and no words", async ({ page }) => {
  test.setTimeout(120_000);
  await page.clock.install({ time: at11() });
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "dark"));
  // The breadboard is a view of its cell in the 3D window (Niulang 0257); its run row ends beside where he stands.
  const main = (await connectSession(`${URL_.replace("http", "ws")}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never, 10_000)) as unknown as { call(m: string, p: unknown): Promise<unknown>; close(): void };
  await main.call("examples.add", { id: "knob-dimmer" });
  let item = "";
  await expect.poll(async () => (item = ((await main.call("niulang.items.list", {})) as { id: string }[]).find((i) => /knob-dimmer/.test(i.id))?.id ?? ""), { timeout: 30_000 }).not.toBe("");
  main.close();
  await page.goto(`${URL_}/niulang/?item=${encodeURIComponent(item)}&view=breadboard`);
  await expect(page.getByTestId("run-row")).toBeVisible({ timeout: 30_000 });
  await watch(page, "niulang-dark");
});
