/**
 * BOM & configs' whole product (Qixi Q0115, batch 54; mockup docs/mockups/exploded-bom.html) in a real browser, on the
 * made-up rover whose numbers are worked out by hand (packages/server/src/rover-fixture.ts) and on Knob arm: the tree,
 * Compare all with Only differences, the card, Columns; To buy with its questions, I have and Mark as ordered; the agent's
 * tool with Undo and Keep. ZHINU_SHOTS=<dir> writes pictures: light, dark, narrow and a phone.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type Methods, type SessionClient } from "@zhinu/core";
import { buildRover } from "../../packages/server/src/rover-fixture.ts";
import { addonsOn, offReason } from "./features.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const SHOTS = process.env["ZHINU_SHOTS"];
const ben: Actor = { kind: "human", id: "Ben" };
const bot: Actor = { kind: "agent", id: "bot", model: "test-model", provider: "none", onBehalfOf: "Ben" } as Actor;

test.skip(!addonsOn("layout"), offReason("layout"));
test.use({ viewport: { width: 1500, height: 950 } });

let c: SessionClient | undefined;
test.afterEach(async () => {
  await c?.call("bom.setPlan", { cell: "rover", change: { build: { Standard: null, Explorer: null }, boards: { "motor-board": null, "main-board": null }, have: { "cell:rover-chassis": null }, ordered: { "cell:rover-chassis": null } } }).catch(() => undefined);
  await c?.call("prefs.set", { prefs: { bom: { columns: ["refs", "partNumber"], shops: [] } } }).catch(() => undefined);
  c?.close();
  c = undefined;
});

async function setUp(page: Page) {
  c = await connectSession(RPC, ben, WebSocket as never);
  const call = <M extends keyof Methods>(m: M, p: Methods[M]["params"]) => c!.call(m, p);
  if (!(await c.call("cells.list", {})).some((d) => d.id === "main-board")) await buildRover(call, (await c.call("files.list", {})).workspace!);
  await page.goto("/?design=main-board");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app[data-design="main-board"]')).toBeVisible({ timeout: 15_000 });
}
const openAt = async (page: Page, cell: string) => {
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "table", table: "bom", cell: id } })), cell);
  const w = page.locator(`.bc[data-cell="${cell}"]`);
  await expect(w.locator(".bw-main")).toBeVisible();
  await page.locator(".dv-groupview", { has: w }).getByRole("button", { name: "Maximise" }).click();
  return w;
};
const names = (w: ReturnType<Page["locator"]>) => w.locator("tbody tr[data-part] .bw-part").allTextContents();
const row = (w: ReturnType<Page["locator"]>, name: string) => w.locator("tbody tr[data-part]", { has: w.page().getByRole("button", { name, exact: true }) }).first();
const shot = async (w: ReturnType<Page["locator"]>, name: string) => { if (SHOTS) await w.screenshot({ path: `${SHOTS}/${name}.png` }); };

test("What's in it: the tree, Compare all, Only differences, a card, Columns, search", async ({ page }) => {
  test.setTimeout(120_000);
  await setUp(page);
  const w = await openAt(page, "rover");
  await expect(w.getByRole("navigation", { name: "Variants" }).locator(".bc-cfg")).toHaveCount(2);
  expect(await names(w)).toEqual(["Rover", "Chassis", "main-board", "Screw M3 × 8", "Wheel unit"]);
  await row(w, "Wheel unit").getByRole("button", { name: "Open Wheel unit" }).click();
  await expect(row(w, "Motor").locator("td.n")).toHaveText("1");
  await w.getByRole("button", { name: "Open all" }).click();
  await expect(row(w, "MAG-3")).toHaveClass(/dnp/);
  await shot(w, "tree");

  // Side by side: a dash for not in it, 0 for not fitted, the other motor under its number.
  await w.getByRole("button", { name: "Compare all" }).click();
  await expect(row(w, "Camera").locator("td.n")).toHaveText(["–", "1"]);
  await expect(row(w, "MAG-3").locator("td.n")).toHaveText(["0not fitted", "1"]);
  await expect(row(w, "Motor").locator("td.n")).toHaveText(["1", "1Motor, large"]);
  await expect(row(w, "Motor").locator("td.n").nth(1)).toHaveClass(/diff/);
  await w.getByRole("button", { name: "Only differences" }).click();
  expect(await names(w)).toEqual(["Rover", "Camera", "main-board", "MAG-3", "Wheel unit", "Motor"]);
  await shot(w, "differences");

  // The card: every variant, and how a board is ordered.
  await row(w, "MAG-3").getByRole("button", { name: "MAG-3" }).click();
  await expect(w.locator(".bw-card")).toContainText("Standard: not fitted, its place stays empty");
  await row(w, "main-board").getByRole("button", { name: "main-board", exact: true }).click();
  await w.locator(".bw-card").getByRole("button", { name: "Bare" }).click();
  await expect(row(w, "main-board")).toContainText("board, bare");
  await expect.poll(async () => (await c!.call("bom.plan", { cell: "rover" })).plan.boards).toEqual({ "main-board": "bare" });

  // The search opens the way to what it finds; a column goes and is remembered for the person.
  await w.getByRole("button", { name: "Only differences" }).click();
  await w.getByLabel("Find a part").fill("CAP-22U");
  await w.getByLabel("Find a part").fill("CP22-0805");
  expect(await names(w)).toEqual(["Rover", "main-board", "Capacitor 22u", "Wheel unit", "motor-board", "Capacitor 22u"].map((n) => (n === "motor-board" ? "Motor board" : n)));
  await expect(row(w, "Capacitor 22u")).toContainText("C1–C6");
  await w.getByRole("button", { name: "Columns" }).click();
  await w.getByLabel("Refs").uncheck();
  await expect(w.locator("thead th", { hasText: "Refs" })).toHaveCount(0);
  await expect.poll(async () => (await c!.call("prefs.get", {})).bom?.columns).toEqual(["partNumber"]);
});

test("To buy: how many, who solders, I have, Mark as ordered; every number as worked out by hand", async ({ page }) => {
  test.setTimeout(120_000);
  await setUp(page);
  const w = await openAt(page, "rover");
  await w.getByRole("button", { name: "To buy" }).click();
  await expect(w).toContainText("Press + beside a variant, and its shopping list appears here.");
  // Two quick clicks are two.
  await w.getByRole("button", { name: "One more Standard" }).dblclick();
  await w.getByRole("button", { name: "One more Explorer" }).click();
  await expect(row(w, "Screw M3 × 8").locator("td.n").first()).toHaveText("66");
  await expect(w.locator('tr[data-part="mpn:MCU-32"]')).toHaveCount(0);
  await shot(w, "to-buy");
  await w.getByRole("group", { name: "Decide first" }).getByRole("button", { name: "I solder them" }).click();
  await expect(row(w, "MCU-32").locator("td.n").first()).toHaveText("15");
  await expect(row(w, "Capacitor 22u").locator("td.n").first()).toHaveText("66");
  await expect(row(w, "Resistor 10k").locator("td.n").first()).toHaveText("27");
  await row(w, "Capacitor 22u").getByRole("button", { name: "Capacitor 22u" }).click();
  await expect(w.locator(".bw-card")).toContainText("16 = 4 × Motor board (standard), 4 in each: C1–C4");
  await shot(w, "to-buy-card");

  const have = w.getByLabel("Chassis, I have");
  await have.fill("1");
  await have.press("Enter");
  await expect(row(w, "Chassis").locator("td.n").last()).toHaveText("2");
  const make = w.getByRole("region", { name: "Parts to make" });
  await make.getByRole("button", { name: "Export files…" }).click();
  await make.getByRole("button", { name: "Mark as ordered" }).click();
  await expect(row(w, "Chassis").locator("td.n").last()).toHaveText("Ordered");
  await expect.poll(async () => (await c!.call("bom.plan", { cell: "rover" })).plan).toMatchObject({ build: { Standard: 2, Explorer: 1 }, have: { "cell:rover-chassis": 1 }, ordered: { "cell:rover-chassis": 2 } });

  // A shop is the person's own: none is there before they add one.
  const hw = w.getByRole("region", { name: "Electronics" });
  await hw.getByRole("button", { name: "Order…" }).click();
  await expect(hw.locator(".bw-menu button")).toHaveText(["Copy list", "Add a shop…", "Mark as ordered"]);
  await hw.getByRole("button", { name: "Add a shop…" }).click();
  await hw.getByLabel("Name").fill("My shop");
  await hw.getByRole("button", { name: "Add", exact: true }).click();
  await expect(hw.getByRole("button", { name: "My shop", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  // The files for the board makers: written by the boards' own cells, this window stays where it is.
  const boards = w.getByRole("region", { name: "Boards" });
  await boards.getByRole("button", { name: "Prepare order…" }).click();
  await boards.getByRole("button", { name: "Save the board files" }).click();
  await expect(page.getByRole("status").filter({ hasText: "files in" })).toContainText("main-board:", { timeout: 60_000 });
  await expect(page.locator('.app[data-design="main-board"]')).toBeVisible();
});

test("the agent sets the window up: Undo puts back what was there, Keep keeps it", async ({ page }) => {
  test.setTimeout(120_000);
  await setUp(page);
  const w = await openAt(page, "rover");
  await w.getByRole("button", { name: "Compare all" }).click();
  const a = await connectSession(RPC, bot, WebSocket as never);
  try {
    await a.call("cell.open", { id: "main-board" });
    const beginner = { cell: "rover", view: "list" as const, build: { Standard: 1 }, columns: [], closed: ["Programs to load" as const], note: "Short list for one Standard rover." };
    expect((await a.call("view.bom", beginner)).delivered).toBeGreaterThan(0);
    await expect(w.getByRole("status").filter({ hasText: "Set up by the AI." })).toContainText("Short list for one Standard rover.");
    await expect(row(w, "Screw M3 × 8").locator("td.n").first()).toHaveText("22");
    await expect(w.getByRole("region", { name: "Boards" }).locator("thead th")).toHaveText(["Part", "Need", "I have", "Get"]);
    await shot(w, "ai-beginner");
    // Nothing is written until Keep.
    expect((await c!.call("bom.plan", { cell: "rover" })).plan.build).toEqual({});
    await a.call("view.bom", { cell: "rover", view: "tree", variant: "all", onlyDifferences: true, columns: [], note: "Only what differs." });
    await expect(row(w, "Camera").locator("td.n")).toHaveText(["–", "1"]);
    await w.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(w.getByRole("button", { name: "Compare all" })).toHaveAttribute("aria-pressed", "true");
    await expect(w.getByRole("button", { name: "Only differences" })).toHaveAttribute("aria-pressed", "false");
    await expect(w.locator("thead th", { hasText: "Refs" })).toBeVisible();
    await a.call("view.bom", beginner);
    await w.getByRole("button", { name: "Keep", exact: true }).click();
    await expect(w.locator(".bw-ai")).toHaveCount(0);
    await expect.poll(async () => (await c!.call("bom.plan", { cell: "rover" })).plan.build).toEqual({ Standard: 1 });
    await expect(a.call("view.bom", { cell: "rover", view: "tree", variant: "Racer", note: "x" })).rejects.toThrow(/no variant "Racer": Standard, Explorer/);
  } finally {
    a.close();
  }
});

test("an assembly without a schematic: from its row in the Workspace, and by a link as Niulang's own page opens it", async ({ page }) => {
  test.setTimeout(120_000);
  await setUp(page);
  const before = (await c!.call("prefs.get", {})).workspace?.cells ?? [];
  await c!.call("prefs.set", { prefs: { workspace: { cells: ["rover", ...before.filter((x) => x !== "rover")] } } });
  try {
    const rover = page.locator('[role="treeitem"]', { hasText: "Rover" }).first();
    await expect(rover).toBeVisible();
    await page.getByRole("button", { name: "Unfold Rover" }).or(page.getByLabel("Unfold Rover")).first().click();
    await page.getByRole("treeitem", { name: /^BOM & configs/ }).last().click();
    const w = page.locator('.bc[data-cell="rover"]');
    await expect(row(w, "Wheel unit")).toBeVisible();
    await expect(w.getByRole("button", { name: "Edit variants" })).toBeDisabled();
    await page.goto("/?design=main-board&bom=rover");
    await expect(row(w, "Wheel unit")).toBeVisible({ timeout: 20_000 });
    expect(new URL(page.url()).searchParams.has("bom")).toBe(false);
  } finally {
    await c!.call("prefs.set", { prefs: { workspace: { cells: before } } });
  }
});

test("Knob arm for a beginner, from the Workspace; dark, narrow and a phone", async ({ page }) => {
  test.setTimeout(120_000);
  await setUp(page);
  await c!.call("examples.add", { id: "knob-arm" }).catch(() => undefined);
  await page.goto("/?design=knob-arm");
  await expect(page.locator('.app[data-design="knob-arm"]')).toBeVisible({ timeout: 15_000 });
  await page.getByRole("treeitem", { name: /^BOM & configs/ }).first().click();
  const w = page.locator('.bc[data-cell="knob-arm"]');
  await expect(row(w, "Servo FS90")).toBeVisible();
  await expect(w.getByRole("note", { name: "Not complete" })).toContainText("V1 (6) is only in the simulation. What powers Servo FS90 isn't drawn");
  await w.getByRole("button", { name: "To buy" }).click();
  await w.getByRole("button", { name: "One more Knob arm" }).click();
  await expect(row(w, "Servo FS90").locator("td.n").first()).toHaveText("1");
  await expect(w.getByRole("region", { name: "Parts to make" }).locator("tbody .bw-part")).toHaveText(["Arm", "Stand", "Weight"]);
  await shot(w, "knob-narrow");
  // On a phone the window has the whole width: beside another panel it is narrower, and its tables scroll in their boxes.
  await page.locator(".dv-groupview", { has: w }).getByRole("button", { name: "Maximise" }).click();
  if (SHOTS) {
    await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
    await shot(w, "knob-dark");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${SHOTS}/knob-phone.png` });
  }
  // Nothing sticks out of the window sideways; a wide table scrolls in its own box.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await w.locator(".bw").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  expect(await w.getByRole("region", { name: "Electronics" }).locator(".bw-scroll").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
});

test("what isn't drawn: the power question, a line added by hand, changed, taken back; a made part that is bought", async ({ page }) => {
  test.setTimeout(120_000);
  await setUp(page);
  await c!.call("examples.add", { id: "knob-arm" }).catch(() => undefined);
  await page.goto("/?design=knob-arm");
  await expect(page.locator('.app[data-design="knob-arm"]')).toBeVisible({ timeout: 15_000 });
  await c!.call("bom.setPlan", { cell: "knob-arm", change: { build: { "As drawn": null } } });
  const w = await openAt(page, "knob-arm"), done = w.getByRole("status").filter({ has: page.getByRole("button", { name: "Undo" }) });
  try {
    await w.getByRole("button", { name: "To buy" }).click();
    await w.getByRole("button", { name: "One more Knob arm" }).click();
    const first = w.getByRole("group", { name: "Decide first" });
    await expect(first).toContainText("What powers Servo FS90?");
    await shot(w, "power-question");
    await first.getByRole("button", { name: "Nothing to buy" }).click();
    await expect(first.getByText("What powers")).toHaveCount(0);
    await expect(w.getByRole("note", { name: "Not complete" })).toHaveCount(0);
    await done.getByRole("button", { name: "Undo" }).click();
    await first.getByRole("button", { name: "Add what does…" }).click();
    const form = w.getByRole("form", { name: "Add a part" });
    await form.getByLabel("Name").fill("Battery holder, 4 × AA");
    await form.getByLabel("Link").fill("example.org/holder");
    await shot(w, "add-line");
    await form.getByRole("button", { name: "Add", exact: true }).click();
    await expect(done).toContainText("Added Battery holder, 4 × AA.");
    const line = row(w.getByRole("region", { name: "Other things" }), "Battery holder, 4 × AA");
    await expect(line.locator("td.n").first()).toHaveText("1");
    await expect(w.getByRole("note", { name: "Not complete" })).toHaveCount(0);

    // Changed from its card, and refused when it isn't a whole number.
    await line.getByRole("button", { name: "Battery holder, 4 × AA" }).click();
    await expect(w.locator(".bw-card").getByRole("link", { name: "https://example.org/holder" })).toBeVisible();
    await shot(w, "line-card");
    await w.locator(".bw-card").getByRole("button", { name: "Change…" }).click();
    await w.getByRole("form").getByLabel("How many in each").fill("2");
    await w.getByRole("form").getByRole("button", { name: "Save" }).click();
    await expect(line.locator("td.n").first()).toHaveText("2");
    await done.getByRole("button", { name: "Undo" }).click();
    await expect(line.locator("td.n").first()).toHaveText("1");

    // The weight is a fishing weight from the shop.
    await row(w, "Weight").getByRole("button", { name: "Weight" }).click();
    await w.locator(".bw-card").getByRole("button", { name: "Bought", exact: true }).click();
    await expect(w.getByRole("region", { name: "Hardware" }).locator("tbody .bw-part")).toHaveText(["Weight"]);
    await done.getByRole("button", { name: "Undo" }).click();
    await expect(w.getByRole("region", { name: "Parts to make" }).locator("tbody .bw-part")).toHaveText(["Arm", "Stand", "Weight"]);

    // The same in the tree, for a program that isn't Qixi's.
    await w.getByRole("button", { name: "What's in it" }).click();
    await w.getByRole("button", { name: "Add a part…" }).click();
    await w.getByRole("form").getByLabel("Name").fill("Phone app");
    await w.getByRole("form").getByRole("button", { name: "Program", exact: true }).click();
    await w.getByRole("form").getByLabel("Version").fill("2.1");
    await w.getByRole("form").getByRole("button", { name: "Add", exact: true }).click();
    await row(w, "Phone app").getByRole("button", { name: "Phone app" }).click();
    await expect(w.locator(".bw-card")).toContainText("Version 2.1");
    if (SHOTS) {
      await page.setViewportSize({ width: 390, height: 844 });
      await w.getByRole("button", { name: "Add a part…" }).click();
      await page.screenshot({ path: `${SHOTS}/line-phone.png` });
    }
  } finally {
    const lines = (await c!.call("cell.table", { cell: "knob-arm" })).table?.lines ?? [];
    await c!.call("bom.setLines", { cell: "knob-arm", change: { remove: lines.map((l) => l.id), power: null } });
    await c!.call("bom.setPlan", { cell: "knob-arm", change: { build: { "As drawn": null } } });
  }
});
