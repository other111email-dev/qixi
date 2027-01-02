/**
 * Two people's pointers in every drawing and 3D window (Qixi Q0584): the layout in 3D, a part in 3D, a drawing. Each
 * signed in, in a browser of their own, on a Qixi of this file's own (port QIXI_E2E_PORT + 3) over a throwaway copy.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { cpSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { openBoardViewer } from "../open-window.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "../standalone.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 3;
const BASE = `http://localhost:${PORT}`;
const REPO = join(import.meta.dirname, "../../..");
const SHOTS = process.env.QIXI_SHOTS ?? "shots/b60-pointers";
const CELL = "demo/ecc83";
type Pt = { x: number; y: number };
let server: ChildProcess | undefined, link = "", rpc: SessionClient | undefined;

test.beforeAll(async () => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(120_000);
  const tmp = e2eTmp("pointers-"), ws = join(tmp, "Qixi Designs");
  cpSync(join(REPO, "fixtures/niulang/ecc83-kb"), ws, { recursive: true });
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: REPO, env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1" }, stdio: ["ignore", "pipe", "inherit"] });
  link = await new Promise<string>((ok, no) => {
    let said = "";
    server!.stdout!.on("data", (d) => {
      said += d;
      const m = /\/sign-in#([\w-]{43})/.exec(said);
      if (m) ok(`${BASE}/sign-in#${m[1]}`);
    });
    server!.on("exit", (c) => no(new Error(`the server ended (${c}): ${said}`)));
  });
});
// Everything the test changed is in the server's throwaway copy.
test.afterEach(() => {
  rpc?.close();
  rpc = undefined;
});
test.afterAll(() => endServer(server));

async function both(page: Page, name: string) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}
async function signIn(browser: Browser, url: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 820 } })).newPage();
  await page.goto(url);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  return page;
}
const invite = async (ben: Page) => {
  await ben.getByRole("button", { name: "Settings", exact: true }).click();
  await ben.getByRole("tab", { name: "Server", exact: true }).click();
  await ben.getByRole("button", { name: "Invite someone…" }).click();
  await ben.getByLabel("Their name").fill("Mei");
  await ben.getByRole("group", { name: "Invite someone" }).getByLabel("Permissions").selectOption({ label: "Editor" });
  await ben.getByRole("button", { name: "Make a link" }).click();
  return ben.getByLabel("Their link").inputValue();
};
const middle = async (p: Page, selector: string): Promise<Pt> => { const b = (await p.locator(selector).first().boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
const apart = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

test("two people see each other's pointer on the layout in 3D, a part in 3D, a sketch and a drawing", async ({ browser }) => {
  test.setTimeout(300_000);
  const ben = await signIn(browser, link), mei = await signIn(browser, await invite(ben));
  for (const p of [ben, mei]) {
    await p.goto(`${BASE}/?design=${encodeURIComponent(CELL)}`);
    await openBoardViewer(p);
  }
  await expect(ben.locator(".people-here").getByRole("button")).toHaveText("2 here", { timeout: 60_000 });

  // The layout: Mei in 3D, Ben still in 2D, then both in 3D.
  const to3d = (p: Page) => p.locator(".board-panel").getByRole("button", { name: "3D", exact: true }).click();
  const seen = async (p: Page, canvas: string): Promise<Pt | undefined> => { const q = JSON.parse((await p.locator(canvas).first().getAttribute("data-pointers")) ?? "{}")["Mei"] as [number, number] | undefined; return q && { x: q[0], y: q[1] }; };
  const D3 = ".board-3d canvas.board-overlay";
  await to3d(mei);
  await expect(mei.locator(D3)).toHaveAttribute("data-camera", /tx/, { timeout: 60_000 });
  const c = await middle(mei, D3);
  const over = async (p: Pt) => { await mei.mouse.move(p.x - 9, p.y - 7); await mei.mouse.move(p.x, p.y, { steps: 3 }); };
  await over(c);
  await expect.poll(() => ben.locator("canvas[data-pointers*=Mei]").count()).toBeGreaterThan(0);
  await to3d(ben);
  await expect(ben.locator(D3)).toHaveAttribute("data-camera", /tx/, { timeout: 60_000 });
  const spot = { x: c.x + 40, y: c.y + 25 };
  await over(spot);
  const box = (await ben.locator(D3).boundingBox())!, same = { x: spot.x - box.x, y: spot.y - box.y };
  await expect.poll(async () => { const q = await seen(ben, D3); return q ? apart(q, same) : 999; }).toBeLessThan(4);
  await both(ben, "1-layout-3d");
  // Ben turns his view: her pointer goes along with the board. She leaves: it goes.
  const b = await middle(ben, D3);
  await ben.mouse.move(b.x, b.y);
  await ben.mouse.down();
  await ben.mouse.move(b.x + 160, b.y - 90, { steps: 6 });
  await ben.mouse.up();
  await expect.poll(async () => { const q = await seen(ben, D3); return q ? apart(q, same) : 0; }).toBeGreaterThan(10);
  await mei.mouse.move(2, 2);
  await expect.poll(() => seen(ben, D3)).toBeUndefined();

  // Niulang: a part in 3D, its drawing, a sketch.
  const nb = await ben.context().newPage(), nm = await mei.context().newPage(), ITEM = "ecc83-enclosure";
  const V = "[data-testid=viewer]";
  for (const n of [nb, nm]) {
    await n.goto(`${BASE}/niulang/?item=${ITEM}`);
    await expect(n.locator(V).first()).not.toHaveAttribute("data-loaded", "0", { timeout: 90_000 });
  }
  for (const n of [nb, nm]) await expect(n.locator(".people-here").getByRole("button")).toHaveText("2 here", { timeout: 60_000 });
  const on = async (where: string, at: Pt, name: string) => {
    const mark = nb.locator(`${where} [data-person-pointer="Mei"]`);
    // A hand goes on moving: her window may hear a moment later that somebody else is here.
    await expect(async () => {
      await nm.mouse.move(at.x - 9, at.y - 7);
      await nm.mouse.move(at.x, at.y, { steps: 3 });
      await expect(mark).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    await expect.poll(async () => { const q = (await mark.boundingBox())!; return apart(q, at); }).toBeLessThan(5);
    // On top of the drawing, not only in the page (the 3D's canvas once lay over it).
    expect(await mark.locator("path").first().evaluate((el) => {
      (el as SVGElement).style.pointerEvents = "all";
      const b = el.getBoundingClientRect(), top = document.elementFromPoint(b.x + b.width * 0.3, b.y + b.height * 0.5);
      (el as SVGElement).style.pointerEvents = "";
      return top === el;
    }), name).toBe(true);
    await both(nb, name);
    return mark;
  };
  const v = await middle(nm, V), mark = await on(V, { x: v.x + 20, y: v.y + 10 }, "2-part-3d");
  await nb.mouse.move(v.x, v.y);
  const was = (await mark.boundingBox())!;
  await nb.mouse.down();
  await nb.mouse.move(v.x + 120, v.y + 40, { steps: 6 });
  await nb.mouse.up();
  await expect.poll(async () => apart((await mark.boundingBox()) ?? was, was)).toBeGreaterThan(5);
  // Her pointer leaves the view: it goes.
  await nm.mouse.move(2, 2);
  await expect(mark).toHaveCount(0);

  for (const n of [nb, nm]) {
    await n.locator(V).first().click({ position: { x: 5, y: 5 } });
    await n.keyboard.press("Shift+O");
    await expect(n.locator(".nl-drawing-paper svg").first()).toBeVisible({ timeout: 60_000 });
  }
  await on(".nl-drawing-stack", await middle(nm, ".nl-drawing-sheet"), "3-drawing");
  // A sketch, made as an agent or a script would.
  const cookie = (await ben.context().cookies()).map((k) => `${k.name}=${k.value}`).join("; ");
  const Socket = class extends WebSocket {
    constructor(url: string) {
      super(url, { headers: { cookie, origin: BASE } } as never);
    }
  };
  rpc = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" } as Actor, Socket as never, 20_000);
  const call = rpc.call.bind(rpc) as unknown as (m: string, p: unknown) => Promise<unknown>;
  const item = "pointer-plate", sketch = "pointer-plate-outline";
  await call("niulang.sketch.edit", { sketch, item, itemTitle: "Pointer plate", title: "Plate", ops: [{ op: "add", element: { id: "l1", type: "line", from: [0, 0], to: [40, 0] } }, { op: "add", element: { id: "l2", type: "line", from: [40, 0], to: [40, 25] } }] });
  for (const n of [nb, nm]) {
    await n.goto(`${BASE}/niulang/?item=${item}`);
    await n.locator('[data-testid="sketch-home"], [data-testid="sketch-nested"]').filter({ hasText: "Plate" }).first().click({ timeout: 60_000 });
    await expect(n.locator(".nl-sketch-canvas svg").first()).toBeVisible({ timeout: 60_000 });
  }
  await on(".nl-sketch-canvas", await middle(nm, ".nl-sketch-canvas"), "4-sketch");
  await nm.close();
  await expect(nb.locator("[data-person-pointer]")).toHaveCount(0);
});
