/**
 * What one person draws, the others on that cell see at once (batch 50 item 13; Ben, 2026-12-26: "let's have what each
 * other draw be viewable to others"), and a part one places is there for the other without a reload (an alpha tester's
 * report). Ben owns the Qixi; Mei has never been here: she signs in by her link, may only look, and goes to the cell by
 * typing its name. Ink on the schematic, a whiteboard, the layout, the 3D window and across windows, with whose it is;
 * a new colour, Undo and Clear by Ben; then the same after Mei's connection was cut and came back.
 * Its own Qixi with sign-in on (port QIXI_E2E_PORT + 1) over a throwaway knowledge base.
 * Run: cd tests/e2e && QIXI_E2E_PORT=5405 npx playwright test -c qixi/playwright.config.ts --workers=1 b50-c-two-people-ink.spec.ts
 */
import { type ChildProcess, spawn } from "node:child_process";
import { cpSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { lineOf } from "../cut-line.ts";
import { watchPage } from "../tell.ts";
import { openTitleSearch } from "../design-picker.ts";
import { endServer } from "../end-server.ts";
import { openBoardViewer } from "../open-window.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 1;
const BASE = `http://localhost:${PORT}`;
const REPO = join(import.meta.dirname, "../../..");
type Pt = { x: number; y: number };
type V3 = [number, number, number];
let server: ChildProcess | undefined, link = "", rpc: SessionClient | undefined;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const tmp = e2eTmp("two-people-ink-"), ws = join(tmp, "Qixi Designs");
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
test.afterAll(async () => {
  rpc?.close();
  await endServer(server);
});

async function person(browser: Browser): Promise<Page> {
  return (await browser.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
}
async function signIn(page: Page, url: string) {
  await page.goto(url);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
}
/** Screen place of a point on a canvas that says its view. */
async function at(page: Page, selector: string, p: Pt): Promise<Pt> {
  const c = page.locator(selector).first();
  const v = JSON.parse((await c.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  const b = (await c.boundingBox())!;
  return { x: b.x + p.x * v.scale + v.ox, y: b.y + p.y * v.scale + v.oy };
}
const SHEET = "canvas.viewer", BOARD = ".layout-editor canvas.board-2d";
async function stroke(page: Page, pts: Pt[]) {
  await page.mouse.move(pts[0]!.x, pts[0]!.y);
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y, { steps: 3 });
  await page.mouse.up();
}
const drawing = async (page: Page, on: boolean) => {
  await page.keyboard.press("d");
  await expect(page.locator(".uink").first()).toHaveAttribute("data-drawing", on ? "on" : "off");
};
/** The pointer on a place: whose ink is there (nobody's: ""). */
async function whose(page: Page, p: Pt): Promise<string> {
  await page.mouse.move(p.x + 40, p.y + 60);
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(150);
  const tag = page.locator("[data-ink-by]");
  return (await tag.count()) ? (await tag.first().getAttribute("data-ink-by"))! : "";
}
/** The picture round a place, with the pointer away and without the other's pointer and selection. */
async function look(page: Page, p: Pt): Promise<string> {
  await page.mouse.move(5, 5);
  await page.waitForTimeout(150);
  return (await page.screenshot({ clip: { x: p.x - 6, y: p.y - 6, width: 12, height: 12 }, style: ".people-layer { visibility: hidden !important; } .people-layer * { visibility: hidden !important; }" })).toString("base64");
}
const has = async (page: Page, reference: string) => {
  const box = page.getByLabel("Find a part, pin or net in this cell").first();
  await box.fill(reference);
  await expect(page.getByRole("option").filter({ hasText: reference }).first()).toBeVisible({ timeout: 15_000 });
  await box.fill("");
  await page.keyboard.press("Escape");
};

test("what Ben places and draws, Mei sees at once, also after her connection was cut", async ({ browser }, info) => {
  test.setTimeout(420_000);
  const ben = await person(browser), mei = await person(browser);
  const watch = watchPage(ben);
  await watch.ready;
  await signIn(ben, link);
  await ben.getByRole("button", { name: "Settings", exact: true }).click();
  await ben.getByRole("tab", { name: "Server", exact: true }).click();
  await ben.getByRole("button", { name: "Invite someone…" }).click();
  await ben.getByLabel("Their name").fill("Mei");
  await ben.getByRole("group", { name: "Invite someone" }).getByLabel("Permissions").selectOption("viewer");
  await ben.getByRole("button", { name: "Make a link" }).click();
  const invite = await ben.getByLabel("Their link").inputValue();

  // Ben's own second connection: it makes the cell and places parts as he would.
  const cookie = (await ben.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const Socket = class extends WebSocket {
    constructor(url: string) {
      super(url, { headers: { cookie, origin: BASE } } as never);
    }
  };
  const c = (rpc = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" } as Actor, Socket as never, 20_000));
  const any = c as unknown as { call(m: string, p: unknown): Promise<unknown> };
  const benIs = c.hello.access!.person;
  await c.call("cell.open", { id: "fixture/rc_filter" });
  const doc = Object.values((await c.call("state.get", {}))!.project.sheets)[0]!;
  const resistor = doc.libSymbols[doc.symbols.find((s) => s.annotations[0]?.reference === "R1")!.libId];
  const cell = (await c.call("cell.create", { name: "shared amp", project: "ecc83-pp" })).designId;
  await any.call("niulang.feature.add", { item: cell, itemTitle: "shared amp", feature: { feature: "pad", title: "Plate", length: 10, sketch: { plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
    { id: "b", type: "line", from: [-30, -20], to: [30, -20] }, { id: "r", type: "line", from: [30, -20], to: [30, 20] },
    { id: "t", type: "line", from: [30, 20], to: [-30, 20] }, { id: "l", type: "line", from: [-30, 20], to: [-30, -20] },
  ] } } });
  await c.call("cell.open", { id: cell });
  await c.call("layout.start", { from: "blank", size: { w: 50, h: 40 } });
  await c.call("dispatch", { commands: [{ type: "sketch.create", args: { id: "wb1", name: "Ideas" } }] as never });
  const place = async (reference: string, x: number, y = 76.2) => {
    const sheet = (await c.call("state.get", {}))!.project.rootFile;
    await c.call("dispatch", { commands: { type: "symbol.place", args: { sheet, libSymbol: resistor, at: { x, y }, reference } } as never });
  };
  // Two far apart, so that both views, fitted to what is there, show what lies between.
  await place("X8", 38.1, 50.8);
  await place("X9", 152.4, 139.7);
  await ben.goto(`${BASE}/?design=${encodeURIComponent(cell)}`);
  await expect(ben.locator(SHEET).first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });

  // Mei, as a new person goes there: her link, then the cell's name typed in the window's search.
  const line = await lineOf(mei);
  await signIn(mei, invite);
  const box = await openTitleSearch(mei);
  await box.pressSequentially("shared amp");
  await mei.locator(`[role="option"][data-value="${cell}"]`).first().click();
  await expect(mei.locator(`.app[data-design="${cell}"]`)).toBeVisible({ timeout: 30_000 });
  await expect(mei.locator(SHEET).first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
  let loads = 0;
  mei.on("load", () => loads++);

  await place("R1", 50.8);
  await has(mei, "R1");

  // The schematic: there, whose, another colour, away by Undo, back, away by Clear.
  const onSheet = async (page: Page, y: number) => [await at(page, SHEET, { x: 90, y }), await at(page, SHEET, { x: 120, y })];
  const mid = (l: Pt[]) => ({ x: (l[0]!.x + l[1]!.x) / 2, y: (l[0]!.y + l[1]!.y) / 2 });
  const spot = mid(await onSheet(mei, 100));
  const empty = await look(mei, spot);
  await drawing(ben, true);
  await stroke(ben, await onSheet(ben, 100));
  await expect.poll(() => whose(mei, spot), { timeout: 15_000 }).toBe(benIs);
  const red = await look(mei, spot);
  expect(red).not.toBe(empty);
  expect(await whose(ben, mid(await onSheet(ben, 100)))).toBe(""); // his own says nothing to him
  await ben.keyboard.press("v");
  const own = mid(await onSheet(ben, 100));
  await ben.mouse.click(own.x, own.y);
  await ben.keyboard.press("2");
  await expect.poll(async () => { const now = await look(mei, spot); return now !== red && now !== empty; }, { timeout: 15_000 }).toBe(true);
  await ben.keyboard.press("u");
  await expect.poll(() => look(mei, spot), { timeout: 15_000 }).toBe(red);
  await ben.keyboard.press("c");
  await expect.poll(() => look(mei, spot), { timeout: 15_000 }).toBe(empty);
  await ben.keyboard.press("u");
  await expect.poll(() => whose(mei, spot), { timeout: 15_000 }).toBe(benIs);
  await ben.keyboard.press("p");

  // Across two windows: from the schematic into the chat.
  const chat = (await ben.getByRole("region", { name: "Chat" }).boundingBox())!;
  const from = mid(await onSheet(ben, 110)), to = { x: chat.x + chat.width / 2, y: chat.y + chat.height / 2 };
  // What lies on its way, topmost first: a point under something that is no window counts for no place.
  const under = await ben.evaluate((pts) => pts.map((p) => document.elementsFromPoint(p.x, p.y).slice(0, 5).map((e) => `${e.tagName}.${e.getAttribute("class") ?? ""}`.slice(0, 60))), [0, 1 / 3, 2 / 3, 1].map((t) => ({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t })));
  await stroke(ben, [from, to]);
  try {
    await expect.poll(async () => (await c.call("kb.ink.across.list", {})).across.length, { timeout: 15_000 }).toBe(1);
  } catch (e) {
    const kept = Object.values((await c.call("state.get", {}))!.project.overlays).filter((o) => o.kind === "ink").map((o) => o.ink);
    await watch.tell(info, "stroke-not-across", { from, to, under, kept }); // red on GitHub (batch 50), found in batch 51: the P just before it came too late
    throw e;
  }
  await expect(mei.locator(".uink").first()).toHaveAttribute("data-across", /.+:/, { timeout: 15_000 });
  await expect.poll(async () => whose(mei, mid(await onSheet(mei, 110))), { timeout: 15_000 }).toBe(benIs);
  await ben.keyboard.press("u");
  await expect(mei.locator(".uink").first()).toHaveAttribute("data-across", "", { timeout: 15_000 });
  await drawing(ben, false);

  // The layout, found by typing in "find a command": a search, so it must not hold the reload back at the end.
  for (const p of [ben, mei]) {
    await openBoardViewer(p);
    await expect(p.locator(BOARD).first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
  }
  const onBoard = async (page: Page) => [await at(page, BOARD, { x: 10, y: 20 }), await at(page, BOARD, { x: 30, y: 20 })];
  await drawing(ben, true);
  await stroke(ben, await onBoard(ben));
  await expect.poll(async () => whose(mei, mid(await onBoard(mei))), { timeout: 15_000 }).toBe(benIs);
  await ben.keyboard.press("u");
  await expect.poll(async () => whose(mei, mid(await onBoard(mei))), { timeout: 15_000 }).toBe("");
  await drawing(ben, false);

  // A whiteboard.
  for (const p of [ben, mei]) {
    await p.evaluate(() => void window.dispatchEvent(new CustomEvent("zhinu-scratch", { detail: "wb1" })));
    await expect(p.locator(".whiteboard-panel canvas").first()).toBeVisible({ timeout: 30_000 });
  }
  const onWb = async (page: Page) => { const b = (await page.locator(".whiteboard-panel canvas").first().boundingBox())!; return [{ x: b.x + 60, y: b.y + 90 }, { x: b.x + 160, y: b.y + 90 }]; };
  await drawing(ben, true);
  await stroke(ben, await onWb(ben));
  await expect.poll(async () => whose(mei, mid(await onWb(mei))), { timeout: 15_000 }).toBe(benIs);
  await drawing(ben, false);

  // The 3D window, both from the same side.
  const threeD = async (page: Page) => {
    await page.evaluate(() => void window.dispatchEvent(new CustomEvent("zhinu-3d", { detail: {} })));
    await expect(page.getByTestId("viewer").first()).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
    for (let i = 0; i < 2; i++) {
      await page.waitForTimeout(400);
      await page.evaluate(() => (window as unknown as { niulangTest: { setCamera(c: unknown): void } }).niulangTest.setCamera({ position: [40, -70, 90], target: [0, 0, 5], up: [0, 0, 1] }));
    }
  };
  for (const p of [ben, mei]) await threeD(p);
  const in3d = async (page: Page, p: V3) => {
    const b = (await page.getByTestId("viewer").first().boundingBox())!;
    const q = await page.evaluate((v) => (window as unknown as { niulangTest: { project(p: V3): Pt } }).niulangTest.project(v), p);
    return { x: b.x + q.x, y: b.y + q.y };
  };
  const inked = async () => JSON.stringify(await any.call("kb.ink.list", {}));
  const before = await inked();
  const picture = await look(mei, await in3d(mei, [0, 0, 10]));
  await drawing(ben, true);
  await stroke(ben, [await in3d(ben, [-15, 0, 10]), await in3d(ben, [15, 0, 10])]);
  await expect.poll(inked, { timeout: 15_000 }).not.toBe(before);
  await expect.poll(async () => (await look(mei, await in3d(mei, [0, 0, 10]))) !== picture, { timeout: 15_000 }).toBe(true);
  await ben.keyboard.press("u");
  await expect.poll(async () => look(mei, await in3d(mei, [0, 0, 10])), { timeout: 15_000 }).toBe(picture);
  await drawing(ben, false);
  expect(loads).toBe(0);

  // Mei's connection is cut and comes back: what came meanwhile is there, and what comes after.
  await line.cut();
  await place("R2", 76.2);
  line.back();
  await expect.poll(() => loads, { timeout: 60_000 }).toBe(1);
  await expect(mei.locator(SHEET).first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
  await has(mei, "R2");
  await place("R3", 101.6);
  await has(mei, "R3");
  await expect.poll(async () => whose(mei, mid(await onSheet(mei, 100))), { timeout: 15_000 }).toBe(benIs);
  await drawing(ben, true);
  await stroke(ben, await onSheet(ben, 120));
  await expect.poll(async () => whose(mei, mid(await onSheet(mei, 120))), { timeout: 15_000 }).toBe(benIs);
  expect(loads).toBe(1);
});
