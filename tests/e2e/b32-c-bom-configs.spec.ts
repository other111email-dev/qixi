/**
 * BOM & configs (Qixi Q0022, batch 32 g10; mockup apps/zhinu/docs/mockups/config-view-batch-32.html v3) in a real
 * browser, on the workstation fixture with the configs demo (packages/server/src/cards-fixture.ts): the cell pill's
 * menu ends with BOM & configs…; the window's tree (As drawn; WS-A with WS-B, WS-0 and low-cost under it;
 * post-layout); Changes from WS-A; Compare adds WS-A / WS-B columns; the screws' card replaces stainless with brass;
 * Export BOM… writes today's CSV for WS-A and refuses post-layout; board-1's pill shows low-cost with R7 crossed; the
 * Simulation window's Config chip switches the setup's config and Also run gives two columns in Results (ngspice).
 * afterEach puts back what a test changed: the configs it edited, board-1's setup, Recent and the Workspace.
 * ZHINU_SHOTS=<dir> writes the report's screenshots.
 */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, bomCsvOf, type CellRow, connectSession, JLC_DRAWN_IN_PLACE, type Methods, type Prefs, type SessionClient } from "@zhinu/core";
import { buildCardsKb, buildConfigsDemo } from "../../packages/server/src/cards-fixture.ts";
import { addonsOn, offReason } from "./features.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const SHOTS = process.env["ZHINU_SHOTS"];
const ben: Actor = { kind: "human", id: "Ben" };

// The workstation is a system (system.placeBlock, the System add-on's, D0127).
test.skip(!addonsOn("system"), offReason("system"));
// Room for the window beside the schematic (the screenshots are the report's).
test.use({ viewport: { width: 1600, height: 1000 } });

let c: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
/** Configs a test changes, as they were: put back after it. */
let rowsBefore: { cell: string; row: CellRow }[] = [];
let setupBefore: string | null | undefined;
test.afterEach(async () => {
  if (c) {
    for (const r of rowsBefore) await c.call("cell.setRow", { cell: r.cell, row: r.row }).catch(() => undefined);
    if (setupBefore !== undefined) {
      await c.call("cell.open", { id: "board-1" }).catch(() => undefined);
      await c.call("sim.setup.edit", { ops: [{ op: "config.set", config: setupBefore }] }).catch(() => undefined);
    }
    if (prefsBefore) await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  }
  c?.close();
  c = undefined;
  prefsBefore = undefined;
  rowsBefore = [];
  setupBefore = undefined;
});

async function setUp(page: Page, cell = "workstation") {
  c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  const call = <M extends keyof Methods>(m: M, p: Methods[M]["params"]) => c!.call(m, p);
  const cells = (await c.call("cells.list", {}).catch(() => [])) as { id: string }[];
  if (!cells.some((d) => d.id === "workstation")) await buildCardsKb(call);
  if (!cells.some((d) => d.id === "screw-m3x8")) await buildConfigsDemo(call);
  await c.call("cell.open", { id: cell });
  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app[data-design="${cell}"]`)).toBeVisible({ timeout: 15_000 });
}

/** Open BOM & configs from the cell pill's menu (its last entry). */
async function openWindow(page: Page) {
  const pill = page.locator("button.win-cell").first();
  await pill.click();
  const item = page.getByRole("option", { name: "BOM & configs…" });
  await expect(item).toBeVisible();
  await item.click();
  const w = page.locator('.bc[aria-label="BOM & configs"]');
  await expect(w).toBeVisible();
  // It opens at What's in it since batch 54 (Qixi Q0115; b54-whole-bom.spec.ts).
  await w.getByRole("button", { name: "Edit variants" }).click();
  return w;
}

test("the window: the tree, Changes from WS-A, Compare, the screws' card, Export BOM…", async ({ page }) => {
  test.setTimeout(180_000);
  await setUp(page);
  const t = (await c!.call("cell.table", {})).table!;
  rowsBefore = [{ cell: "workstation", row: t.rows.find((r) => r.row === "WS-A")! }];
  const w = await openWindow(page);

  // The tree: As drawn at the root; WS-B, WS-0 and low-cost under WS-A; post-layout Simulation only.
  const tree = w.getByRole("navigation", { name: "Configs" });
  const rows = tree.locator(".bc-cfg");
  await expect(rows).toHaveCount(6);
  expect(await rows.evaluateAll((els) => els.map((e) => `${(e as HTMLElement).dataset.depth}:${(e as HTMLElement).dataset.config}`))).toEqual(["0:As drawn", "1:WS-A", "2:WS-B", "2:WS-0", "2:low-cost", "1:post-layout"]);
  await expect(tree.locator('[data-config="post-layout"]')).toContainText("Simulation only");
  await expect(tree.locator('[data-config="WS-A"]')).toContainText("default");

  // low-cost: Changes from WS-A lists its changes (board-1's own config, brass screws), the old value struck.
  await tree.locator('[data-config="low-cost"]').click();
  await expect(w).toHaveAttribute("data-config", "low-cost");
  await expect(w.getByRole("button", { name: "Changes from WS-A" })).toHaveAttribute("aria-pressed", "true");
  const table = w.locator("table").first();
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await expect(table.locator("tbody tr", { hasText: "H1–H4" })).toContainText("brass");
  await expect(table.locator("tbody tr", { hasText: "H1–H4" }).locator(".was")).toHaveText("M3x8");
  await expect(w.getByLabel("Why this config")).toContainText("brass screws");
  if (SHOTS) await w.screenshot({ path: `${SHOTS}/2-window-low-cost-changes.png` });

  // Compare… adds a column per config, filled only where it differs.
  await w.getByRole("button", { name: /^Compare…/ }).click();
  const cmp = w.getByRole("group", { name: "Compare with" });
  await cmp.getByRole("button", { name: "WS-A", exact: true }).click();
  await cmp.getByRole("button", { name: "WS-B", exact: true }).click();
  await cmp.getByRole("button", { name: "Done" }).click();
  await expect(table.locator("thead th", { hasText: /^WS-A/ })).toBeVisible();
  await expect(table.locator("thead th", { hasText: /^WS-B/ })).toBeVisible();
  await expect(table.locator("tbody tr", { hasText: "H1–H4" })).toContainText("M3x8");
  if (SHOTS) await w.screenshot({ path: `${SHOTS}/3-window-compare.png` });

  // WS-A, All parts: the screws' card replaces stainless with brass (the screw cell's own configs).
  await tree.locator('[data-config="WS-A"]').click();
  await w.getByRole("button", { name: "All parts" }).click();
  await table.locator("tbody tr", { hasText: "H1–H4" }).click();
  const card = w.getByRole("group", { name: "Part card H1–H4" });
  await expect(card.getByRole("group", { name: "Replace" }).getByRole("button")).toHaveText(["stainless", "brass", "nylon", "Other part…"]);
  await card.getByRole("group", { name: "Replace" }).getByRole("button", { name: "brass" }).click();
  await expect.poll(async () => (await c!.call("cell.table", {})).table!.rows.find((r) => r.row === "WS-A")!.changes?.["H1"]?.config).toBe("brass");
  await expect(card.getByRole("group", { name: "Replace" }).getByRole("button", { name: "brass" })).toHaveAttribute("aria-pressed", "true");
  if (SHOTS) await w.screenshot({ path: `${SHOTS}/4-window-screws-card.png` });
  await card.getByRole("button", { name: "Back to the drawing" }).click();
  await expect.poll(async () => (await c!.call("cell.table", {})).table!.rows.find((r) => r.row === "WS-A")!.changes?.["H1"]).toBeUndefined();

  // Export BOM… CSV for WS-A: the same file as today's BOM.
  await w.getByRole("button", { name: "Export BOM…" }).click();
  const pop = w.getByRole("dialog", { name: "Export BOM" });
  await pop.getByRole("button", { name: "CSV" }).click();
  const [dl] = await Promise.all([page.waitForEvent("download"), pop.getByRole("button", { name: "Export", exact: true }).click()]);
  const got = readFileSync((await dl.path())!, "utf8");
  const state = (await c!.call("state.get", {}))!.project;
  expect(got).toBe(bomCsvOf(state, (await c!.call("cell.table", {})).table!, "WS-A"));
  // Release check for a Build config; both refuse post-layout.
  await w.getByRole("button", { name: "Release check" }).click();
  await expect(w.getByLabel("Export and release")).toContainText(/WS-A: (ready|\d+ blockers?)/);
  if (SHOTS) await w.screenshot({ path: `${SHOTS}/5-window-ws-a-all-parts.png` });
  await tree.locator('[data-config="post-layout"]').click();
  await expect(w.getByRole("button", { name: "Export BOM…" })).toBeDisabled();
  await expect(w.getByRole("button", { name: "Release check" })).toBeDisabled();
  await expect(w.getByLabel("Export and release")).toContainText("post-layout is Simulation only");
  if (SHOTS) await w.screenshot({ path: `${SHOTS}/6-window-post-layout.png` });

  // The Workspace's row: BOM & configs with its configs and lines.
  const item = page.getByRole("treeitem", { name: /^BOM & configs/ }).first();
  if (await item.count()) await expect(item).toContainText("5 configs");
  if (SHOTS && (await item.count())) await page.locator(".items-panel").screenshot({ path: `${SHOTS}/1-workspace-row.png` }).catch(() => undefined);
});

test("what to check goes beside the CSV; Other part… drops the last part's number; JLC's files for a block still as drawn wait for a yes (batch 52)", async ({ page }) => {
  test.setTimeout(120_000);
  // The answers of fab.jlc are made up here (packages/server/src/fab-config-parts.test.ts has the real ones): the window's question is what is tested.
  const asked: { row?: string; placeAsDrawn?: boolean }[] = [];
  await page.routeWebSocket(/\/rpc/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      const x = typeof m === "string" && m.includes('"fab.jlc"') ? (JSON.parse(m) as { id: number; method: string; params: { row?: string; placeAsDrawn?: boolean } }) : undefined;
      if (x?.method !== "fab.jlc") return server.send(m);
      asked.push(x.params);
      const result = { dir: "exports/jlc-tmp", bomLines: 1, placements: 1, unfitted: [], notInConfig: [], markedOnBoardOnly: [], problems: [] };
      ws.send(JSON.stringify({ jsonrpc: "2.0", id: x.id, ...(x.params.placeAsDrawn ? { result } : { error: { code: -32000, message: `${JLC_DRAWN_IN_PLACE} A1 is other here, but the board has board-1's layout in its place, and JLC would place board-1's parts: A1/R1.` } }) }));
    });
  });
  await setUp(page);
  const base = (await c!.call("cell.table", {})).table!.rows.find((r) => r.row === "WS-A")!;
  rowsBefore = [{ cell: "workstation", row: base }];
  const h1 = async () => (await c!.call("cell.table", {})).table!.rows.find((r) => r.row === "tmp")!.changes?.["H1"];
  try {
    await c!.call("cell.setRow", { row: { ...base, changes: { ...base.changes, H1: { fields: { MPN: "SCREW-8" } } } } });
    await c!.call("cell.setRow", { row: { row: "tmp", basedOn: "WS-A", changes: { H1: { fields: { Value: "M3x10" } } } } });
    const w = await openWindow(page);
    await w.locator('[data-config="tmp"]').click();
    const said = "H1: Value M3x8 → M3x10, but still ordered as MPN SCREW-8, the number of config WS-A: check it, or give the config its own";
    await expect(w.getByRole("list", { name: "Check before ordering" })).toContainText(said);
    const files = new Map<string, string>();
    page.on("download", async (d) => files.set(d.suggestedFilename(), readFileSync((await d.path())!, "utf8")));
    const open = async (format: string) => {
      await w.getByRole("button", { name: "Export BOM…" }).click();
      const pop = w.getByRole("dialog", { name: "Export BOM" });
      await pop.getByRole("button", { name: format }).click();
      await pop.getByRole("button", { name: "Export", exact: true }).click();
    };
    await open("CSV");
    await expect.poll(() => [...files.keys()].filter((f) => /BOM tmp( check\.txt|\.csv)$/.test(f)).length).toBe(2);
    expect([...files].find(([f]) => f.endsWith("check.txt"))![1]).toContain(`- ${said}`);

    page.once("dialog", (d) => void d.dismiss());
    await open("JLC");
    await expect(page.getByRole("status").filter({ hasText: "No JLC package written for tmp." })).toBeVisible();
    expect(asked).toEqual([{ row: "tmp" }]);
    await w.getByRole("dialog", { name: "Export BOM" }).getByRole("button", { name: "Cancel" }).click({ timeout: 2000 }).catch(() => undefined);
    let question = "";
    page.once("dialog", (d) => void ((question = d.message()), d.accept()));
    await open("JLC");
    await expect(page.getByRole("status").filter({ hasText: "JLC package for tmp" })).toBeVisible();
    expect(question).toContain("A1/R1");
    expect(asked.slice(1)).toEqual([{ row: "tmp" }, { row: "tmp", placeAsDrawn: true }]);

    await c!.call("cell.setRow", { row: { row: "tmp", basedOn: "WS-A", changes: { H1: { fields: { MPN: "SCREW-10" } } } } });
    await c!.call("cell.setRow", { row: { row: "tmp", basedOn: "WS-A", changes: { H1: { fields: { Tolerance: "1%", MPN: "SCREW-10" } } } } });
    await w.getByRole("button", { name: "All parts" }).click();
    // The number was given before the tolerance changed: the part's card says so, and a person's yes settles it.
    await w.locator("table").first().locator("tbody tr", { hasText: "SCREW-10" }).click();
    const told = w.getByRole("group", { name: "Part card H1" }).getByRole("note", { name: "Its part number" });
    await expect(told).toContainText("Tolerance (not given) → 1%");
    await told.getByRole("button", { name: "The number is right" }).click();
    await expect(told).toHaveCount(0);
    expect((await c!.call("cell.table", {})).table!.rows.find((r) => r.row === "tmp")!.changes!["H1"]!.givenFor!["MPN"]!.checked).toMatchObject({ kind: "person" });
    await w.locator("table").first().locator("tbody tr", { hasText: "SCREW-10" }).click();
    page.once("dialog", (d) => void d.accept("board-1"));
    await w.getByRole("group", { name: "Part card H1" }).getByRole("button", { name: "Other part…" }).click();
    await expect.poll(h1).toEqual({ fields: { Tolerance: "1%" }, replace: "board-1" });

    // So does another config of the part's own cell, and another choice of an option.
    const tmp = async () => (await c!.call("cell.table", {})).table!.rows.find((r) => r.row === "tmp")!;
    await c!.call("cell.setRow", { row: { row: "tmp", basedOn: "WS-A", changes: { H1: { fields: { MPN: "SCREW-10" } }, A2: { fields: { MPN: "CARD-1" } } } } });
    await w.locator("table").first().locator("tbody tr", { hasText: "SCREW-10" }).click();
    await w.getByRole("group", { name: "Part card H1" }).getByRole("button", { name: "brass" }).click();
    await expect.poll(h1).toEqual({ config: "brass" });
    await w.locator("table").first().locator("tbody tr", { hasText: "CARD-1" }).click();
    await w.getByRole("group", { name: "Part card A2" }).getByRole("button", { name: "card-b" }).click();
    await expect.poll(async () => [Object.values((await tmp()).choices ?? {}), (await tmp()).changes]).toEqual([["card-b"], { H1: { config: "brass" } }]);
  } finally {
    await c!.call("cell.removeRow", { row: "tmp" }).catch(() => undefined);
  }
});

test("board-1's pill switches to low-cost: R7 is crossed on the schematic", async ({ page }) => {
  test.setTimeout(120_000);
  await setUp(page, "board-1");
  const pill = page.locator("button.win-cell").first();
  await pill.click();
  await page.getByRole("option", { name: /^Config low-cost/ }).click();
  await expect(pill.locator(".win-cell-row")).toHaveText(" · low-cost");
  await expect(page.locator('.schematic canvas[data-unfitted="R7"]').first()).toBeAttached();
  if (SHOTS) await page.locator(".schematic").first().screenshot({ path: `${SHOTS}/7-schematic-low-cost-r7.png` });
  await pill.click();
  await page.getByRole("option", { name: /^Config full/ }).click();
  await expect(page.locator('.schematic canvas[data-unfitted=""]').first()).toBeAttached();
});

test("Simulation: the Config chip switches the setup's config; Also run gives a column per config in Results", async ({ page }) => {
  test.setTimeout(180_000);
  await setUp(page, "board-1");
  await c!.call("dispatch", { commands: { type: "sim.file.write", args: { name: "op", text: "Board 1\n.include ../schematic/derived/circuit.cir\n.op\n.end\n" } } });
  const before = await c!.call("sim.setup.get", {});
  setupBefore = before.setup.config ?? null;
  if (!before.setup.tests.some((x) => x.name === "op")) await c!.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "op" } }] });
  await page.getByRole("button", { name: "Simulate", exact: true }).click();
  const w = page.locator(".simw");
  const bar = w.getByRole("toolbar", { name: "Run" });
  const cfg = bar.getByLabel("Config", { exact: true });
  await expect(cfg).toBeVisible();
  await cfg.selectOption("low-cost");
  await expect.poll(async () => (await c!.call("sim.setup.get", {})).setup.config).toBe("low-cost");
  await cfg.selectOption("full");
  await expect.poll(async () => (await c!.call("sim.setup.get", {})).setup.config).toBe("full");
  const status = await c!.call("sim.status", {});
  test.skip(!status.available, "ngspice isn't installed: Also run needs it");
  await bar.getByRole("button", { name: /^Also run/ }).click();
  await bar.getByRole("group", { name: "Also run" }).getByRole("button", { name: "low-cost" }).click();
  await bar.getByRole("group", { name: "Also run" }).getByRole("button", { name: "Done" }).click();
  await expect(bar.getByRole("button", { name: /^Also run: low-cost/ })).toBeVisible();
  await bar.getByRole("button", { name: "Run", exact: true }).click();
  await w.getByRole("tab", { name: "Results" }).click();
  const results = w.getByRole("table", { name: "Results" });
  await expect(results.locator('thead th[data-config="full"]')).toBeVisible({ timeout: 60_000 });
  await expect(results.locator('thead th[data-config="low-cost"]')).toBeVisible({ timeout: 60_000 });
  if (SHOTS) await w.screenshot({ path: `${SHOTS}/8-simulation-also-run.png` });
});
