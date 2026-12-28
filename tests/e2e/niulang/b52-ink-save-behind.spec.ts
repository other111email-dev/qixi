/**
 * A stroke on the 3D view stays in sight and turns with the part from the moment the pen lifts, however long its save
 * takes (Qixi Q0107, batch 52 item 4). Ben, 2026-12-27: "After you draw something, the stroke would disappear for upto
 * 10, 20 seconds. […] Previously it was instant. You'd draw something, and the moment you change camera angle you'd see
 * drawing move with 3d object, attached to 3d." Here the page's save is held back on its way to the server, or refused.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5405 npx playwright test -c niulang/playwright.config.ts --workers=1 b52-ink-save-behind.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

test.use({ viewport: { width: 1600, height: 820 } });
const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const SHOTS = process.env.ZHINU_SHOTS;
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
type V3 = [number, number, number];
type Pt = { x: number; y: number };
type T = { project(p: V3): Pt; setCamera(c: unknown): void };
type Mark = { id: string; strokes: { id: string; color: string }[]; world?: { kind: string }[] };
const plane = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
const FRONT = { position: [40, -70, 90] as V3, target: [0, 0, 5] as V3 };
const LEFT = { position: [-80, -30, 60] as V3, target: [0, 0, 5] as V3 };
const BACK = { position: [30, 90, 70] as V3, target: [0, 0, 5] as V3 };

let item = "", ben: Call;
/** The page's writes of ink: held until let go, or answered with an error. */
let held: (() => void)[] = [], hold = false, refuse = false;
const kept = async () => {
  const { spaces } = (await ben.call("kb.ink.list", { marks: true })) as { spaces: { space: string; ink: Mark[] }[] };
  return spaces.filter((s) => s.space.startsWith(`view:${item}@`)).flatMap((s) => s.ink);
};
const letGo = () => { for (const f of held.splice(0)) f(); };

test.beforeEach(async ({ page }, info) => {
  (held = []), (hold = false), (refuse = false);
  item = `e2e-b52-ink-${info.line}`;
  ben = (await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never)) as unknown as Call;
  await ben.call("niulang.feature.add", { item, itemTitle: "E2E b52 plate", feature: { feature: "pad", title: "Plate", length: 10, sketch: { plane: plane(0), elements: [
    { id: "b", type: "line", from: [-30, -20], to: [30, -20] }, { id: "r", type: "line", from: [30, -20], to: [30, 20] },
    { id: "t", type: "line", from: [30, 20], to: [-30, 20] }, { id: "l", type: "line", from: [-30, 20], to: [-30, -20] },
  ] } } });
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.routeWebSocket(/\/rpc/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      const q = typeof m === "string" && m.includes('"kb.ink.') ? (JSON.parse(m) as { id: number; method: string }) : undefined;
      if (!q || !["kb.ink.put", "kb.ink.remove"].includes(q.method)) return server.send(m);
      if (refuse) return ws.send(JSON.stringify({ id: q.id, error: { message: "the disk is full" } }));
      if (hold) return void held.push(() => server.send(m));
      server.send(m);
    });
  });
  await page.goto(`/?item=${item}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.waitForTimeout(400);
  await turn(page, FRONT);
  await page.waitForTimeout(400);
  await turn(page, FRONT);
});
test.afterEach(() => ben.close());

const turn = (page: Page, c: { position: V3; target: V3 }) => page.evaluate((cc) => (window as unknown as { niulangTest: T }).niulangTest.setCamera({ ...cc, up: [0, 0, 1] }), c);
const at = async (page: Page, p: V3): Promise<Pt> => {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const q = await page.evaluate((v) => (window as unknown as { niulangTest: T }).niulangTest.project(v), p);
  return { x: box.x + q.x, y: box.y + q.y };
};
async function line(page: Page, from: V3, to: V3) {
  const a = await at(page, from), b = await at(page, to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(a.x + ((b.x - a.x) * i) / 8, a.y + ((b.y - a.y) * i) / 8 + (i % 2 ? 2 : -2));
  await page.mouse.up();
}
const draw = async (page: Page, on: boolean) => {
  await page.keyboard.press("d");
  await expect(page.locator(".uink")).toHaveAttribute("data-drawing", on ? "on" : "off");
};
/** Strokes the 3D view draws in the model from here. */
const inModel = (page: Page) => page.getByTestId("faded-ink").getAttribute("data-in-model");
/** Inked pixels round a point of the model: is the stroke there, where the part is now? A thin red line over the orange part: redder than the part itself (its red is about 65 over its green). */
const redAt = async (page: Page, p: V3) => {
  await page.mouse.move(1400, 600); // off the part: its name would cover the stroke
  const c = await at(page, p), png = (await page.screenshot({ clip: { x: c.x - 14, y: c.y - 14, width: 28, height: 28 } })).toString("base64");
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const cv = document.createElement("canvas");
    (cv.width = img.width), (cv.height = img.height);
    const g = cv.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i]! - d[i + 1]! > 90) n++;
    return n;
  }, png);
};
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

test("while the save is still on its way the stroke turns with the part, from every side, and is there once when it lands", async ({ page }) => {
  hold = true;
  await draw(page, true);
  await line(page, [-20, 10, 10], [20, 10, 10]);
  // Turned at once, with Draw on: attached to the part, at both ends and in the middle.
  await turn(page, LEFT);
  await expect.poll(() => inModel(page), { timeout: 2000 }).toBe("1");
  for (const p of [[-18, 10, 10], [0, 10, 10], [18, 10, 10]] as V3[]) await expect.poll(() => redAt(page, p), { timeout: 3000 }).toBeGreaterThan(5);
  expect(await redAt(page, [0, -10, 10])).toBe(0); // no ink there yet
  await shot(page, "1-turned-unsaved");
  expect(held).toHaveLength(1);
  expect(await kept()).toEqual([]);
  // A second quick one from here, and turned again with Draw off.
  await line(page, [-20, -10, 10], [20, -10, 10]);
  await draw(page, false);
  await turn(page, BACK);
  await expect.poll(() => inModel(page), { timeout: 2000 }).toBe("2");
  for (const p of [[0, 10, 10], [0, -10, 10]] as V3[]) await expect.poll(() => redAt(page, p), { timeout: 3000 }).toBeGreaterThan(5);
  await shot(page, "2-turned-again-unsaved");
  // From here on the number of strokes drawn is watched: none goes, none is there twice, as they are saved.
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="faded-ink"]')!, seen = new Set([el.getAttribute("data-in-model")]);
    (window as unknown as { seen: Set<string | null> }).seen = seen;
    new MutationObserver(() => seen.add(el.getAttribute("data-in-model"))).observe(el, { attributes: true });
  });
  letGo();
  await expect.poll(async () => (await kept()).length, { timeout: 15_000 }).toBe(2);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen])).toEqual(["2"]);
  await shot(page, "3-saved");
});

test("undone, or kept flat, before it is saved: it is so at once and in the file", async ({ page }) => {
  hold = true;
  await draw(page, true);
  await line(page, [-20, 10, 10], [20, 10, 10]);
  await line(page, [-20, -10, 10], [20, -10, 10]);
  await page.keyboard.press("Control+z");
  await draw(page, false);
  await page.getByTestId("ink-keep-flat").click();
  await expect(page.getByTestId("ink-flat")).toContainText("1 flat stroke");
  await turn(page, LEFT);
  await expect.poll(() => inModel(page)).toBe("0");
  hold = false;
  letGo();
  await expect.poll(async () => (await kept()).map((m) => m.world?.map((w) => w.kind).join()), { timeout: 15_000 }).toEqual(["flat"]);
  expect(await inModel(page)).toBe("0");
});

test("Undo of a colour while Put it in 3D is still on its way: the old colour, in 3D", async ({ page }) => {
  await draw(page, true);
  await page.keyboard.press("Shift+D");
  await expect(page.locator(".uink")).toHaveAttribute("data-scope", "flat");
  await line(page, [-20, 10, 10], [20, 10, 10]);
  const is = async () => (await kept()).map((m) => `${m.strokes[0]!.color} ${m.world?.map((w) => w.kind).join()}`);
  await expect.poll(is, { timeout: 15_000 }).toEqual(["red flat"]);
  await page.keyboard.press("Shift+D");
  await page.keyboard.press("v");
  const on = await at(page, [0, 10, 10]);
  await page.mouse.click(on.x, on.y);
  await page.keyboard.press("2");
  await expect.poll(is, { timeout: 15_000 }).toEqual(["blue flat"]);
  await draw(page, false);
  hold = true;
  await page.getByTestId("ink-put-3d").click();
  await expect.poll(() => held.length).toBe(1);
  await draw(page, true);
  await page.keyboard.press("u");
  await page.waitForTimeout(300);
  hold = false;
  letGo();
  await expect.poll(async () => (await is()).map((x) => x.split(" ")[0]), { timeout: 15_000 }).toEqual(["red"]);
  await page.waitForTimeout(500);
  expect(await is()).toEqual(["red surface"]);
});

test("a save that fails is said and the stroke stays on the part; Try again saves it", async ({ page }) => {
  refuse = true;
  await draw(page, true);
  await line(page, [-20, 10, 10], [20, 10, 10]);
  await draw(page, false);
  await expect(page.getByTestId("ink-unsaved")).toContainText("1 stroke isn't saved yet: the disk is full");
  await turn(page, LEFT);
  await expect.poll(() => inModel(page)).toBe("1");
  await shot(page, "4-not-saved");
  expect(await kept()).toEqual([]);
  // Loaded again meanwhile: the stroke comes back with the page.
  page.on("dialog", (d) => void d.accept());
  await page.reload();
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await expect(page.getByTestId("ink-unsaved")).toBeVisible();
  refuse = false;
  await page.getByTestId("ink-save-again").click();
  await expect(page.getByTestId("ink-unsaved")).toHaveCount(0);
  await expect.poll(async () => (await kept()).length, { timeout: 15_000 }).toBe(1);
});
