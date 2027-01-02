/**
 * The first visit to somebody's Qixi (batch 49, Q0074): a server of its own with sign-in, an empty knowledge base and no
 * KiCad libraries. Mei adds an example; Ann starts on nobody's cell, finds the example and opens the one that is there (Q0092), makes a
 * cell that opens and isn't in Mei's project, and places a resistor with A. Pictures with M49_SHOTS=<folder>.
 */
import { byCell } from "../cell-id.ts";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { connectSession, type SessionClient } from "@zhinu/core";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 1, BASE = `http://localhost:${PORT}`;
const REPO = join(import.meta.dirname, "../../.."), SHOTS = process.env.M49_SHOTS;
test.use({ actionTimeout: 20_000 });
let server: ChildProcess | undefined, link = "";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const tmp = e2eTmp("own-start-"), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  const none = join(tmp, "no-kicad-here");
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: REPO, env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1", KICAD9_SYMBOL_DIR: none, KICAD9_FOOTPRINT_DIR: none }, stdio: ["ignore", "pipe", "inherit"] });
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
test.afterAll(() => endServer(server));
// Their pages aren't the test's own, so a failure's picture is taken here.
test.afterEach(async ({ browser }, info) => {
  if (info.status === info.expectedStatus) return;
  for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: info.outputPath(`page-${i}.png`) }).catch(() => undefined);
});

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(SHOTS, `${name}-${colorScheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}
async function signIn(browser: Browser, url: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 820 } })).newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(url);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  return page;
}
async function rpc(page: Page): Promise<SessionClient> {
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const Socket = class extends WebSocket { constructor(url: string) { super(url, { headers: { cookie, origin: BASE } } as never); } };
  return connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" }, Socket as never, 20_000);
}
const on = (page: Page, cell: string) => expect(page.locator(`.app${byCell("data-design", cell)}`)).toBeVisible({ timeout: 30_000 });
const find = async (page: Page, typed: string) => {
  await page.locator('[data-files-tab="workspace"]').click();
  const field = page.getByRole("combobox", { name: "Find a cell" });
  await field.click();
  await field.fill(typed);
};

test("a new person starts with their own things, and A finds the generic parts without KiCad", async ({ browser }) => {
  test.setTimeout(240_000);
  const ben = await signIn(browser, link);
  await expect(ben.locator(".chat-welcome, .chat-list").first()).toContainText("drop KiCad or Altium files");
  await expect(ben.locator(".app")).not.toContainText("~/Downloads");
  // Files on an empty server, before any cell: the knowledge base alone, with what is in it (Ben on app.qixi.app, 2026-12-28).
  const onlyKb = async (page: Page) => {
    await page.locator('[data-files-tab="files"]').click();
    await expect(page.locator(".explorer .tree-group")).toHaveCount(1);
    await expect(page.locator('.explorer .tree-group[data-root="kb"]')).toContainText("Knowledge base");
    await expect(page.locator(".explorer")).toContainText("projects");
    await page.locator('[data-files-tab="workspace"]').click();
  };
  await onlyKb(ben);
  const owner = await rpc(ben);
  const invite = async (person: string) => `${BASE}${(await owner.call("access.invite", { person, level: "editor" })).path}`;

  const mei = await signIn(browser, await invite("Mei"));
  await find(mei, "blink");
  await mei.locator('[data-value="__example__blink"]').click();
  await on(mei, "blink");

  // Ann: the start, though Mei has a cell open.
  const ann = await signIn(browser, await invite("Ann"));
  await expect(ann.getByText(/No cell is open\./)).toBeVisible();
  await expect(ann.locator('[data-files-tab="workspace"]')).toHaveAttribute("aria-selected", "true");
  await shot(ann, "ann-first-page");
  // Shown for now: the tab she uses later is her own.
  expect(await ann.evaluate(() => localStorage.getItem("zhinu.filesTab"))).toBeNull();
  await onlyKb(ann);
  // Its two links are Add a cell's own ways.
  const form = ann.getByRole("dialog", { name: "Add a cell" });
  await ann.getByRole("button", { name: "start from an example" }).click();
  await expect(form.getByRole("radio", { name: "Example", exact: true })).toBeChecked();
  await expect(form.getByRole("radio", { name: "Knob dimmer" })).toBeVisible();
  await ann.keyboard.press("Escape");
  await ann.getByRole("button", { name: "add your own" }).click();
  await expect(form.getByLabel("Cell name")).toBeVisible();
  await ann.keyboard.press("Escape");
  // Niulang's page with nothing open has them too.
  const cad = await ann.context().newPage();
  await cad.goto(`${BASE}/niulang/`);
  await expect(cad.getByText(/Nothing open: pick a cell/)).toBeVisible({ timeout: 60_000 });
  await shot(cad, "ann-first-page-niulang");
  await cad.getByRole("button", { name: "start from an example" }).click();
  await expect(cad.getByRole("radio", { name: "Pendulum" })).toBeVisible();
  await cad.close();
  await find(ann, "blink");
  await expect(ann.locator('[data-value="blink"]')).toContainText("Mei's");
  // The one that is there is hers too: no second one is offered.
  await expect(ann.locator('[data-value="__example__blink"]')).toHaveCount(0);
  await shot(ann, "ann-finds-the-example");
  // Picked in the Workspace's search it only joins her Workspace (D0500); her click on its row opens it.
  await ann.locator('[data-value="blink"]').click();
  await ann.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: /^Blink(,|$)/ }).first().click();
  await on(ann, "blink");

  // On Mei's cell, a new one: not in Mei's project, and it opens.
  const hers = await rpc(ann);
  await ann.goto(`${BASE}/?design=${encodeURIComponent("my/blink")}`);
  await on(ann, "blink");
  await ann.locator('[data-files-tab="workspace"]').click();
  await ann.getByRole("button", { name: "Add a cell…" }).first().click();
  await form.getByLabel("Cell name").fill("RC filter");
  // Mei's blink stands by itself under projects/ (Qixi Q0577): there is no project of hers to put it in.
  await expect(form.getByLabel("Project").locator("option", { hasText: "(Mei's)" })).toHaveCount(0);
  await expect(form.getByLabel("Project")).toHaveValue("");
  await shot(ann, "ann-new-cell");
  await form.getByRole("button", { name: "Create" }).click();
  await on(ann, "rc-filter");

  // A, with no KiCad libraries on the server.
  const sheet = ann.locator("canvas.viewer").first();
  await expect(sheet).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
  const box = (await sheet.boundingBox())!;
  await ann.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await ann.keyboard.press("a");
  const chooser = ann.getByRole("dialog", { name: "Add a part" }), items = chooser.locator(".chooser-item");
  for (const [typed, first] of [["ground", /^(GND|Chassis|Earth)/], ["C", /^C /], ["supply", /^V /], ["resistor", /^R /]] as const) {
    await chooser.getByLabel("Search parts").fill(typed);
    await expect(items.first()).toContainText(first);
  }
  await expect(chooser.locator(".chooser-foot")).toContainText("This Qixi doesn't have KiCad's parts.");
  await expect(chooser).not.toContainText("Setup");
  await shot(ann, "ann-adds-a-resistor");
  await chooser.getByLabel("Search parts").fill("lm358");
  await expect(chooser.locator(".chooser-foot")).toContainText("Nothing here is called “lm358”");
  await chooser.getByLabel("Search parts").fill("R");
  await expect(items.first()).toContainText(/^R /);
  await chooser.getByLabel("Search parts").press("Enter");
  await ann.mouse.move(box.x + box.width / 2 + 5, box.y + box.height / 2 + 5);
  await ann.mouse.click(box.x + box.width / 2 + 5, box.y + box.height / 2 + 5);
  await hers.call("cell.open", { id: "rc-filter" });
  const placed = async () => Object.values((await hers.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols);
  await expect.poll(async () => (await placed()).length).toBe(1);
  expect(Object.values((await hers.call("libraries.stack", {})).bindings)).toMatchObject([{ library: "generic", cell: "R" }]);

  // Again: what she had last, herself.
  hers.close();
  await ann.goto(BASE);
  await on(ann, "rc-filter");
  owner.close();
});
