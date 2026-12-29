/**
 * Two people on one cell (batch 43 s3, D0524), each signed in, in a browser of their own: who is here, each other's
 * selection and pointer on the schematic and the layout, and both dragging one part (the later drop wins, the first is
 * told). Its own Qixi with sign-in on (port QIXI_E2E_PORT + 1) over a throwaway copy, thrown away at the end.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { cpSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type Project, type SessionClient } from "@zhinu/core";
import { openBoardViewer } from "../open-window.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "../standalone.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 1;
const BASE = `http://localhost:${PORT}`;
const REPO = join(import.meta.dirname, "../../..");
const SHOTS = process.env.QIXI_SHOTS ?? "shots/batch-43-s3";
const CELL = "demo/ecc83";
type Pt = { x: number; y: number };
let server: ChildProcess | undefined, link = "", rpc: SessionClient | undefined;

test.beforeAll(async () => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(120_000);
  const tmp = e2eTmp("two-people-"), ws = join(tmp, "Qixi Designs");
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
/** Screen place of a point on a canvas that says its view (sheet or board mm). */
async function at(page: Page, selector: string, p: Pt): Promise<Pt> {
  const c = page.locator(selector).first();
  const v = JSON.parse((await c.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  const b = (await c.boundingBox())!;
  return { x: b.x + p.x * v.scale + v.ox, y: b.y + p.y * v.scale + v.oy };
}
const SHEET = "canvas.viewer", BOARD = ".layout-editor canvas.board-2d";

test("two people on one cell see each other, and the later of two moves wins", async ({ browser }) => {
  test.setTimeout(300_000);
  const ben = await signIn(browser, link);
  await ben.getByRole("button", { name: "Settings", exact: true }).click();
  await ben.getByRole("tab", { name: "Server", exact: true }).click();
  await ben.getByRole("button", { name: "Invite someone…" }).click();
  await ben.getByLabel("Their name").fill("Mei");
  await ben.getByRole("group", { name: "Invite someone" }).getByLabel("Permissions").selectOption({ label: "Editor" });
  await ben.getByRole("button", { name: "Make a link" }).click();
  const invite = await ben.getByLabel("Their link").inputValue();

  await ben.goto(`${BASE}/?design=${encodeURIComponent(CELL)}`);
  await expect(ben.locator(SHEET).first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
  // Alone: nothing about people anywhere.
  await expect(ben.locator(".people-here, .people-layer")).toHaveCount(0);

  const mei = await signIn(browser, invite);
  await mei.goto(`${BASE}/?design=${encodeURIComponent(CELL)}`);
  await expect(mei.locator(SHEET).first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
  const here = ben.locator(".people-here");
  await expect(here.getByRole("button")).toHaveText("2 here");
  await expect(mei.locator(".people-here").getByRole("button")).toHaveText("2 here");

  // The cell as it is, read with Ben's own cookie.
  const cookie = (await ben.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const Socket = class extends WebSocket {
    constructor(url: string) {
      super(url, { headers: { cookie, origin: BASE } } as never);
    }
  };
  rpc = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" } as Actor, Socket as never, 20_000);
  await rpc.call("cell.open", { id: CELL });
  const benIs = rpc.hello.access!.person;
  const part = async (ref: string) => {
    const p = (await rpc!.call("state.get", {}))!.project as Project;
    return p.sheets[p.rootFile]!.symbols.find((s) => s.annotations[0]?.reference === ref)!;
  };
  const r1 = await part("R1"), r2 = await part("R2");

  // Each picks a part: the other sees it with a name, and keeps their own selection.
  const bp = await at(ben, SHEET, r2.at), mp = await at(mei, SHEET, r1.at);
  await ben.mouse.click(bp.x, bp.y);
  await mei.mouse.click(mp.x, mp.y);
  await expect(ben.locator('[data-person-selection="Mei"]')).toHaveCount(1);
  await expect(mei.locator(`[data-person-selection="${benIs}"]`)).toHaveCount(1);
  await expect(ben.locator('[data-person-selection="Mei"] path')).toHaveCount(1);
  // Mei's pointer, where she has it on the sheet.
  const spot = { x: r1.at.x + 12, y: r1.at.y + 5 };
  const sp = await at(mei, SHEET, spot), there = await at(ben, SHEET, spot);
  await mei.mouse.move(sp.x, sp.y, { steps: 3 });
  const pointer = ben.locator('[data-person-pointer="Mei"]');
  await expect(pointer).toBeVisible();
  await expect.poll(async () => { const b = (await pointer.boundingBox())!; return Math.hypot(b.x - there.x, b.y - there.y); }).toBeLessThan(3);
  await here.getByRole("button").click();
  await expect(here.getByRole("group", { name: "Who is here" })).toContainText("Mei");
  await expect(here.getByRole("listitem").filter({ hasText: "Mei" })).toContainText("on sheet");
  await both(ben, "1-schematic");
  await ben.keyboard.press("Escape");
  await expect(here.getByRole("group", { name: "Who is here" })).toHaveCount(0);

  // Both pick R1 up; Mei drops first, Ben after: it is where Ben put it, and Mei is told.
  const from = await at(ben, SHEET, r1.at), to = await at(ben, SHEET, { x: r1.at.x, y: r1.at.y - 10.16 });
  await ben.mouse.move(from.x, from.y);
  await ben.mouse.down();
  await ben.mouse.move(from.x, (from.y + to.y) / 2, { steps: 4 });
  const mFrom = await at(mei, SHEET, r1.at), mTo = await at(mei, SHEET, { x: r1.at.x + 7.62, y: r1.at.y });
  await mei.mouse.move(mFrom.x, mFrom.y);
  await mei.mouse.down();
  await mei.mouse.move(mTo.x, mTo.y, { steps: 4 });
  await mei.mouse.up();
  await expect.poll(async () => (await part("R1")).at.x).toBeCloseTo(r1.at.x + 7.62, 3);
  await ben.mouse.move(to.x, to.y, { steps: 4 });
  await ben.mouse.up();
  await expect.poll(async () => (await part("R1")).at).toMatchObject({ x: r1.at.x, y: Math.round((r1.at.y - 10.16) * 1e4) / 1e4 });
  await expect(mei.locator(".toast")).toContainText(`${benIs} moved R1 after you did.`);
  await expect(ben.locator(".toast").filter({ hasText: "after you did" })).toHaveCount(0);
  await both(mei, "2-moved-after-you");

  // Dragging it selected it.
  const meis = async () => (await rpc!.call("people.list", {})).find((p) => p.person === "Mei")?.selection;
  expect((await meis())?.anchors.length).toBe(1);

  // The layout: Mei's part ringed on Ben's board, her pointer there too.
  await rpc.call("layout.start", { from: "board", replace: true });
  await openBoardViewer(ben);
  await openBoardViewer(mei);
  for (const p of [ben, mei]) await expect(p.locator(BOARD).first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
  const layout = (await rpc.call("layout.get", {})).layout!;
  const fp = layout.cells.find((c) => c.name === layout.top)!.instances.find((i) => i.name === "C1") ?? layout.cells.find((c) => c.name === layout.top)!.instances[0]!;
  const lp = await at(mei, BOARD, { x: fp.at.x / 1e6, y: fp.at.y / 1e6 });
  await mei.mouse.click(lp.x, lp.y);
  await mei.mouse.move(lp.x + 30, lp.y + 20, { steps: 3 });
  await expect.poll(async () => (await meis())?.board ?? []).toContainEqual({ type: "footprint", refdes: fp.name });
  await here.getByRole("button").click();
  await expect(here.getByRole("listitem").filter({ hasText: "Mei" })).toContainText("on the layout");
  console.log("Mei on the layout:", JSON.stringify(await meis()));
  await both(ben, "3-layout");
  await ben.keyboard.press("Escape");

  // Niulang: the list only, for the item each has open.
  const nb = await ben.context().newPage(), nm = await mei.context().newPage();
  for (const n of [nb, nm]) await n.goto(`${BASE}/niulang/?item=ecc83-enclosure`);
  await expect(nb.locator(".people-here").getByRole("button")).toHaveText("2 here", { timeout: 60_000 });
  await nb.locator(".people-here").getByRole("button").click();
  await expect(nb.getByRole("group", { name: "Who is here" })).toContainText("Mei");
  await both(nb, "4-niulang");
  await nm.close();
  await expect(nb.locator(".people-here")).toHaveCount(0);

  // Mei leaves: Ben's page is as it was alone.
  await mei.close();
  await expect(ben.locator(".people-here, .people-layer")).toHaveCount(0);
});
