/**
 * Qixi on a phone (batch 43 s4, D0050): 390 px wide and by touch, over the server a phone reaches (behind-proxy.ts:
 * HTTPS, a proxy, sign-in). Open a cell, pan, zoom, select, move a part, draw a wire, undo, read a note. The fingers are
 * emulated (Chromium's touch events, each tap with the small wander a real one has); no real phone.
 * Ports as the server spec's (QIXI_E2E_PORT + 2 and + 3; one spec runs at a time).
 */
import { type CDPSession, expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type Project, type SessionClient } from "@zhinu/core";
import { readServerPort, socketWith } from "../../../packages/mcp/src/find-qixi.ts";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";
import { pageWidth } from "../page-width.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 2;
const SHOTS = process.env.QIXI_SHOTS ?? "shots/batch-43-s4";
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");
type Pt = { x: number; y: number };

let q: ServerBehindProxy | undefined, rpc: SessionClient | undefined, cell = "";
let page: Page, finger: CDPSession;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  q = await serverBehindProxy(PORT, { ZHINU_AGENT_EDITS: "auto" });
  // An agent on the server's computer (its token in server.json) makes the cell and its notes.
  const owner = { kind: "agent", id: "e2e", model: "e2e", provider: "e2e" } as Actor;
  rpc = await connectSession(`ws://127.0.0.1:${PORT}/rpc`, owner, socketWith(readServerPort(q.config)?.token) as never, 20_000);
  await rpc.call("cell.open", { id: "fixture/rc_filter" });
  const project = (await rpc.call("state.get", {}))!.project;
  cell = (await rpc.call("cell.importProject", { name: "rc for the phone", project, ref: "b43-s4 e2e" })).designId;
  const r1 = part(await now(), "R1");
  await rpc.call("dispatch", { commands: [
    { type: "overlay.add", args: { kind: "callout", text: "R1 and C1 set the corner at 1.6 kHz. Keep both close to the connector.", color: "attention", anchor: { type: "symbol", id: r1.uuid! } } },
    { type: "note.add", args: { text: "fit C1 last", place: { page: project.rootFile, at: { x: 100, y: 100 } } } },
  ] as never });
  const context = await q.browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, ignoreHTTPSErrors: true });
  page = await context.newPage();
  finger = await context.newCDPSession(page);
});
test.afterAll(async () => {
  rpc?.close();
  await q?.stop();
});
// Everything is changed in the server's throwaway copy; each test puts back what it moved or drew with Undo.

const now = async () => (await rpc!.call("state.get", {}))!.project as Project;
const sheet = (p: Project) => p.sheets[p.rootFile]!;
const part = (p: Project, ref: string) => sheet(p).symbols.find((s) => s.annotations[0]?.reference === ref)!;

const send = (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", at: Pt[]) =>
  finger.send("Input.dispatchTouchEvent", { type, touchPoints: at.map((p, id) => ({ x: p.x, y: p.y, id })) });
/** A tap as a finger does it: a little wander before it lifts. */
async function tap(p: Pt) {
  await send("touchStart", [p]);
  await send("touchMove", [{ x: p.x + 2, y: p.y + 1 }]);
  await send("touchMove", [{ x: p.x + 3, y: p.y - 2 }]);
  await send("touchEnd", []);
}
async function swipe(from: Pt, to: Pt) {
  await send("touchStart", [from]);
  for (let i = 1; i <= 8; i++) await send("touchMove", [{ x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 }]);
  await send("touchEnd", []);
}
/** Two fingers from `d0` to `d1` px apart, their middle going from `m0` to `m1`. */
async function pinch(m0: Pt, d0: number, m1: Pt, d1: number) {
  const pair = (m: Pt, d: number) => [{ x: m.x - d / 2, y: m.y }, { x: m.x + d / 2, y: m.y }];
  await send("touchStart", [pair(m0, d0)[0]!]);
  await send("touchStart", pair(m0, d0));
  for (let i = 1; i <= 8; i++) await send("touchMove", pair({ x: m0.x + ((m1.x - m0.x) * i) / 8, y: m0.y + ((m1.y - m0.y) * i) / 8 }, d0 + ((d1 - d0) * i) / 8));
  await send("touchEnd", []);
}
const canvas = () => page.locator("canvas.viewer").first();
const view = async () => JSON.parse((await canvas().getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
/** Where a point of the sheet (mm) is on the screen. */
async function at(p: Pt): Promise<Pt> {
  const v = await view(), b = (await canvas().boundingBox())!;
  return { x: b.x + p.x * v.scale + v.ox, y: b.y + p.y * v.scale + v.oy };
}
async function both(name: string) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

const close = (a: { scale: number; ox: number; oy: number }, b: typeof a) => Math.abs(a.scale / b.scale - 1) + Math.abs(a.ox - b.ox) + Math.abs(a.oy - b.oy) < 0.01;

/** What the window's row and the Edit toolbar held is under the second button at the bottom (Q0126). */
async function toolsMenu() {
  const b = page.getByRole("button", { name: /^Tools:/ });
  if (await b.getAttribute("aria-expanded", { timeout: 60_000 }) !== "true") await b.tap();
}

async function signInAndOpen() {
  await page.goto(q!.invite("Ben", "owner"));
  await both("1-sign-in");
  await page.getByRole("button", { name: /^Sign in/ }).tap();
  await expect(page.locator(".conn-live")).toBeAttached({ timeout: 60_000 });
  // From another cell, by the cell's name above the sheet: the list of cells, a tap.
  await page.goto(`${q!.base}/?design=${encodeURIComponent("fixture/rc_filter")}`);
  // Its row and the edit tools are under the tool button since Q0126.
  await toolsMenu();
  const pill = page.locator(".win-cell").first();
  await expect(pill).toContainText("rc_filter", { timeout: 60_000 });
  // The name is whole (it was cut to two letters at this width).
  await expect.poll(async () => {
    const name = (await pill.locator(".win-cell-name").boundingBox())!, box = (await pill.boundingBox())!;
    return box.x + box.width - name.x - name.width;
  }).toBeGreaterThanOrEqual(0);
  await pill.tap();
  const row = page.locator(`[role="option"][data-value="${cell}"]`).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await both("2-cells");
  await row.tap();
  await expect(page.locator(".app[data-design]")).toHaveAttribute("data-design", cell, { timeout: 30_000 });
  await expect(canvas()).toHaveAttribute("data-view", /scale/);
  await expect(canvas()).toBeVisible();
  await page.waitForTimeout(500);
}
/** Each test starts on the open cell, also after a failed one (Playwright starts over with a new server then). */
test.beforeEach(async () => {
  test.setTimeout(180_000);
  if (!(await canvas().isVisible())) await signInAndOpen();
});

test("sign in, and open a cell", async () => {
  // Nothing wider than the phone: the page itself never scrolls sideways.
  expect(await pageWidth(page)).toBeLessThanOrEqual(390);
  await both("3-cell");
  // The tools stay inside the phone too.
  await toolsMenu();
  const tools = (await page.getByRole("toolbar", { name: "Edit" }).boundingBox())!;
  expect(tools.x + tools.width).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: /^Tools:/ }).tap();
});

test("one finger pans, also from a part; two pinch, and carry the sheet with them", async () => {
  const before = await now(), v0 = await view(), r1 = await at(part(before, "R1").at);
  await swipe(r1, { x: r1.x + 40, y: r1.y + 60 });
  const v1 = await view();
  // The first few px tell a pan from a tap.
  expect(Math.abs(v1.ox - v0.ox - 40)).toBeLessThan(9);
  expect(Math.abs(v1.oy - v0.oy - 60)).toBeLessThan(9);
  expect(sheet(await now()).symbols).toEqual(sheet(before).symbols);

  const b = (await canvas().boundingBox())!, m0 = { x: b.x + 150, y: b.y + 350 }, m1 = { x: m0.x + 30, y: m0.y - 40 };
  const under = { x: (m0.x - b.x - v1.ox) / v1.scale, y: (m0.y - b.y - v1.oy) / v1.scale };
  await pinch(m0, 80, m1, 160);
  const v2 = await view(), there = await at(under);
  expect(v2.scale / v1.scale).toBeCloseTo(2, 1);
  expect(Math.hypot(there.x - m1.x, there.y - m1.y)).toBeLessThan(2);
  await pinch(m1, 160, m0, 80);
  // Two fingers down and up at once pick nothing.
  await expect(page.locator(".panel")).toHaveCount(0);
});

test("tap a part, drag it with its wires, undo; a second finger or a lost touch takes the drag back", async () => {
  const start = sheet(await now()), r1 = part(await now(), "R1");
  await tap(await at(r1.at));
  await expect(page.locator(".panel").first()).toContainText("R1");
  await both("4-selected");
  const from = await at(r1.at), step = (await view()).scale * 2.54;

  await send("touchStart", [from]);
  await send("touchMove", [{ x: from.x, y: from.y - 40 }]);
  await send("touchStart", [{ x: from.x, y: from.y - 40 }, { x: from.x + 90, y: from.y }]);
  await send("touchEnd", []);
  await send("touchStart", [from]);
  await send("touchMove", [{ x: from.x, y: from.y - 40 }]);
  await send("touchCancel", []);
  await page.waitForTimeout(500);
  expect(sheet(await now()).symbols).toEqual(start.symbols);

  const a = await at(r1.at);
  await swipe(a, { x: a.x, y: a.y - 4 * step });
  await expect.poll(async () => part(await now(), "R1").at.y).toBeCloseTo(r1.at.y - 10.16, 2);
  await both("5-moved");
  await page.getByRole("button", { name: "Undo", exact: true }).tap();
  await expect.poll(async () => part(await now(), "R1").at).toEqual(r1.at);
  expect(sheet(await now()).wires.length).toBe(start.wires.length);
});

test("draw a wire tap by tap, looking around on the way; a double tap ends it; undo", async () => {
  const wires = sheet(await now()).wires.length;
  // A part selected: its card is away while the wire tool is in hand.
  await tap(await at(part(await now(), "R1").at));
  await expect(page.locator(".panel").first()).toContainText("R1");
  await toolsMenu();
  await page.getByRole("button", { name: "Wire", exact: true }).tap();
  await expect(page.locator(".panel")).toHaveCount(0);
  const c1 = part(await now(), "C1").at;
  // Free sheet, under the circuit.
  const a = { x: c1.x - 20.32, y: c1.y + 20.32 }, b = { x: c1.x - 5.08, y: a.y }, c = { x: b.x, y: a.y + 10.16 };
  await tap(await at(a));
  const p = await at(b);
  await swipe(p, { x: p.x, y: p.y - 50 });
  await page.waitForTimeout(400);
  await tap(await at(b));
  await page.waitForTimeout(400);
  await both("6-wire");
  expect(sheet(await now()).wires.length).toBe(wires);
  const end = await at(c);
  await tap(end);
  await tap(end);
  await expect.poll(async () => sheet(await now()).wires.length).toBe(wires + 2);
  await toolsMenu();
  await page.getByRole("button", { name: "Select", exact: true }).tap();
  await page.getByRole("button", { name: "Undo", exact: true }).tap();
  await expect.poll(async () => sheet(await now()).wires.length).toBe(wires);
});

test("read a note: the card, and the sheet's own", async () => {
  const card = page.getByLabel(/^Note: R1 and C1/);
  await expect(card).toBeVisible();
  const r = (await card.boundingBox())!;
  expect(r.x).toBeGreaterThanOrEqual(0);
  expect(r.x + r.width).toBeLessThanOrEqual(390);
  await both("7-note");
  await card.getByRole("button", { name: "Minimise note" }).tap();
  await page.getByRole("button", { name: "Show note" }).tap();
  await expect(card).toBeVisible();
  // A finger on a sheet note pans; it doesn't carry the note off.
  const p = await at({ x: 102, y: 100 }), v = await view(), notes = JSON.stringify((await now()).knowledgeNodes ?? {});
  await swipe(p, { x: p.x + 40, y: p.y });
  expect(close(v, await view())).toBe(false);
  await page.waitForTimeout(400);
  expect(JSON.stringify((await now()).knowledgeNodes ?? {})).toBe(notes);
});
