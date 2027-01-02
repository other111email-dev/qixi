/**
 * Open… says at a glance what opens (D0587): the newest run of each simulation with its earlier ones folded under it,
 * failed runs behind one line at the end with why in a few words, and search finds all. The same in Cells.
 * ZHINU_SHOTS=<folder> keeps pictures, light and dark.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["ZHINU_SHOTS"];
const CELL = "projects/b60-list/plc-dc", OTHER = "projects/b60-list/divider";
let kb = "";

const put = (rel: string, text: string) => (mkdirSync(dirname(join(kb, rel)), { recursive: true }), writeFileSync(join(kb, rel), text));
/** One run of a cell, as the server writes it. `error`: it failed and left no waveforms. */
function run(cell: string, time: string, test: string, more: { error?: string; points?: number } = {}) {
  const dir = `${cell}/views/simulation/runs/2099-01-01_${time}`, at = `2099-01-01T${time.replaceAll("-", ":")}.000Z`, points = more.points ?? 1;
  put(`${dir}/run.json`, JSON.stringify({ runSchemaVersion: 2, kind: "run", at, by: "Ben", state: more.error ? "failed" : "done", mode: points > 1 ? "sweeps" : "single", tests: [test], points }));
  put(`${dir}/results.jsonl`, Array.from({ length: points }, (_, k) => `${JSON.stringify({ point: k + 1, dir: String(k + 1), values: points > 1 ? { R1: `${k + 1}k` } : {}, at, tests: { [test]: more.error ? { state: "failed", error: more.error } : { state: "done" } } })}\n`).join(""));
  for (let k = 1; k <= points; k++) put(`${dir}/points/${k}/${test}/${more.error ? "log.txt" : "out.raw"}`, more.error ?? "Title: t\nDate: -\nPlotname: Transient Analysis\nFlags: real\nNo. Variables: 2\nNo. Points: 3\nVariables:\n\t0\ttime\ttime\n\t1\tv(/out)\tvoltage\nValues:\n 0\t0\n\t0\n 1\t1e-3\n\t1\n 2\t2e-3\n\t2\n");
  return dir;
}

const SLOW = "ngspice took longer than 60 s and was stopped";

async function openList(page: Page) {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  if (!(await page.locator('[data-files-tab="files"]').isVisible())) await page.getByRole("button", { name: "Show files" }).click();
  await page.locator('[data-files-tab="files"]').click();
  await page.locator(".explorer .explorer-blank").click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Open a run or file…/ }).click();
  const dlg = page.getByRole("dialog", { name: "Open a run or file" });
  await expect(dlg.locator(".open-row").first()).toBeVisible({ timeout: 15_000 });
  return dlg;
}

test.beforeEach(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  kb = (await c.call("files.openPlaces", {})).kb;
  c.close();
  for (const cell of [CELL, OTHER]) put(`${cell}/views/schematic/schematic.jsonl`, "");
  for (const t of ["09-10-00", "09-40-00", "10-15-00"]) run(CELL, t, "tran-1khz");
  run(CELL, "10-20-00", "tran-5khz");
  run(CELL, "10-30-00", "tran-5khz", { error: SLOW });
  run(CELL, "10-35-00", "tran-5khz", { error: SLOW });
  run(OTHER, "08-00-00", "ac");
  run(OTHER, "08-05-00", "divider", { points: 3 });
});
test.afterEach(() => rmSync(join(kb, "projects/b60-list"), { recursive: true, force: true }));

test("failed runs stand apart with their reason, earlier runs are folded, search finds all", async ({ page }) => {
  const dlg = await openList(page), row = (path: string) => dlg.locator(`.open-row[data-path="${path}"]`);
  const at = (cell: string, time: string) => `${cell}/views/simulation/runs/2099-01-01_${time}`;
  // Recent runs: in front what opens.
  await expect(dlg.locator(".open-row").first()).toContainText("tran-5khz · 10:20 · plc-dc");
  await expect(row(at(CELL, "10-35-00"))).toHaveCount(0);
  await expect(row(at(CELL, "09-40-00"))).toHaveCount(0);
  await row(at(CELL, "10-15-00")).getByRole("button", { name: "2 earlier" }).click();
  await expect(row(at(CELL, "09-40-00"))).toBeVisible();
  await expect(row(at(CELL, "09-10-00"))).toBeVisible();
  const without = dlg.getByTestId("open-without");
  await expect(without).toContainText(/failed runs?.*: *show/);
  await without.click();
  await expect(row(at(CELL, "10-35-00"))).toContainText("failed: stopped after 60 s");
  // A click says the whole reason; nothing opens.
  await row(at(CELL, "10-35-00")).click();
  await expect(row(at(CELL, "10-35-00"))).toContainText(SLOW);
  await expect(dlg).toBeVisible();
  // Search: every one of them, in time order, the failed still marked.
  await dlg.getByRole("textbox", { name: "Filter" }).fill("plc-dc tran");
  await expect(dlg.locator(".open-row")).toHaveCount(6);
  await expect(dlg.locator(".open-row").first()).toContainText("failed: stopped after 60 s");
  await dlg.getByRole("textbox", { name: "Filter" }).fill("plc-dc failed");
  await expect(dlg.locator(".open-row")).toHaveCount(2);

  // The same in Cells.
  await dlg.getByRole("tab", { name: "Cells" }).click();
  await expect(row(CELL)).toContainText("4 runs, 2 failed runs");
  await row(CELL).click();
  // What was unfolded above is unfolded here too.
  await expect(dlg.locator(".open-run")).toHaveCount(6);
  await row(at(CELL, "10-15-00")).getByRole("button", { name: "2 earlier" }).click();
  await dlg.getByTestId("open-without").click();
  await expect(dlg.locator(".open-run")).toHaveCount(2);
  await expect(dlg.getByTestId("open-without")).toContainText("2 failed runs");
  // After those clicks the keys still work: → shows a run's earlier ones, Enter opens the run.
  await expect(dlg.getByRole("textbox", { name: "Filter" })).toBeFocused();
  await row(at(CELL, "10-15-00")).hover();
  await page.keyboard.press("ArrowRight");
  await expect(dlg.locator(".open-run")).toHaveCount(4);
  await page.keyboard.press("Enter");
  await expect(dlg).toHaveCount(0);
  await expect(page.locator(".plot-panel")).toBeVisible({ timeout: 15_000 });
});

/** Pictures only: also runs on the version before, to show both. */
test("pictures of the list", async ({ page }) => {
  test.skip(!SHOTS, "ZHINU_SHOTS says where");
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const dlg = await openList(page);
    await page.mouse.move(5, 5);
    await dlg.screenshot({ path: join(SHOTS!, `recent-${scheme}.png`) });
    const without = dlg.getByTestId("open-without");
    if (await without.count()) {
      await dlg.getByRole("button", { name: "2 earlier" }).first().click();
      await without.click();
      await page.mouse.move(5, 5);
      await dlg.screenshot({ path: join(SHOTS!, `recent-all-shown-${scheme}.png`) });
    }
    await dlg.getByRole("tab", { name: "Cells" }).click();
    await dlg.locator(`.open-row[data-path="${CELL}"]`).click();
    await expect(dlg.locator(".open-run").first()).toBeVisible();
    await dlg.screenshot({ path: join(SHOTS!, `cell-${scheme}.png`) });
  }
});
