/**
 * Signal names as paths from the simulated cell (batch 30 e8, D0502). Ben, 2026-12-08: "i like spectre and
 * virtuoso's approach of hierarchical naming ... the folder tree in the side tab organizes so that they can appear
 * with just their short name"; on the net card titled /IN: "seemed like the agent directly named the net on the
 * schematic with the slash /".
 *
 * Checked here, on sim_rc's signals (IN and OUT, its labels): the Plot tree lists IN and OUT under Nets with V
 * beside them and /IN on hover; the chips say V(IN) / V(OUT); Export… writes "/IN (V)" headers; the schematic's net
 * card is titled IN (not /IN) with the path on hover. The data is a CSV of the run's trace names (no ngspice
 * needed); the e2e server's knowledge base is shared, so this writes only under its own folder and removes it.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, type FolderListing, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DIR = "projects/b30n-names";

async function kbOf(c: SessionClient): Promise<string> {
  for (let i = 0; i < 200; i++) {
    const l: FolderListing = await c.call("files.list", {});
    if (l.workspace) return l.workspace;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("No knowledge base");
}

test("the Plot tree shows /IN and /OUT with a V badge (a file outside any cell, D0505), /IN on hover and on chips, /IN in the CSV; the net card says IN", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const dir = join(await kbOf(c), DIR);
  try {
    mkdirSync(dir, { recursive: true });
    const t = Array.from({ length: 21 }, (_, i) => i * 1e-4);
    writeFileSync(join(dir, "rc-step.csv"), ["time (s),V(/IN) [V],V(/OUT) [V]", ...t.map((x) => `${x},${x > 0 ? 5 : 0},${(5 * (1 - Math.exp(-x / 1e-3))).toFixed(5)}`)].join("\n"));
    const fileId = `disk:workspace:${DIR}/rc-step.csv`;

    await page.goto("/?design=fixture/sim_rc");
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator('.app:is([data-design="fixture/sim_rc"], [data-design="sim_rc"])')).toBeVisible({ timeout: 15_000 });

    // The schematic's net card: IN, the path on hover (D0502 §4).
    await page.keyboard.press("Control+f");
    await page.locator(".win-find-field input:focus").fill("IN");
    const find = page.locator('[role="listbox"][aria-label="Matches"]');
    await expect(find.getByRole("option").first()).toBeVisible();
    await find.getByRole("option", { name: /IN/ }).filter({ hasText: /net/ }).first().click();
    const card = page.locator(".panel.info", { has: page.locator("h2", { hasText: /^IN$/ }) });
    await expect(card).toBeVisible();
    await expect(card.locator("h2")).toHaveAttribute("title", /^\/IN\ntop sheet\nKiCad: \/IN$/);
    await page.screenshot({ path: "shots/batch-31/P-shots/b30n-1-net-card.png" });
    await card.getByRole("button", { name: "Close" }).click();

    await page.evaluate((fileId) => window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "plot", fileId, title: "rc-step.csv" } })), fileId);
    const plot = page.locator(".plot-panel");
    await expect(plot).toHaveAttribute("data-traces", "2", { timeout: 15_000 });
    await page.locator(".dv-groupview", { has: plot }).getByRole("button", { name: "Maximise" }).click();

    // The tree (D0505): the file is in no cell, so it isn't named against the open one (sim_rc): flat names with a V
    // badge; the hover is the path, what it is and ngspice's name.
    const tree = plot.getByRole("tree", { name: "Signals" });
    await expect(tree.getByRole("treeitem", { name: "Collapse Nets" })).toHaveCount(0);
    const inRow = tree.locator(".sig-leaf", { has: page.locator(".tree-name", { hasText: /^\/IN$/ }) });
    const outRow = tree.locator(".sig-leaf", { has: page.locator(".tree-name", { hasText: /^\/OUT$/ }) });
    await expect(inRow).toHaveCount(1);
    await expect(outRow).toHaveCount(1);
    await expect(inRow.locator(".sig-badge")).toHaveText("V");
    await expect(inRow).toHaveAttribute("title", /^\/IN\nnet IN, top sheet · voltage\nngspice: v\(\/in\)/);

    // Chips: /IN, /OUT with a V badge, no V(…); the full path on the chip's hover.
    const chip = plot.locator('.plot-chip[data-signal="V(/IN)"]');
    await expect(chip.locator(".plot-path")).toHaveText("/IN");
    await expect(chip).not.toContainText("V(");
    await expect(chip).toHaveAttribute("title", /^\/IN\n/);
    await expect(plot.locator('.plot-chip[data-signal="V(/OUT)"] .plot-path')).toHaveText("/OUT");
    await page.screenshot({ path: "shots/batch-31/P-shots/b30n-2-plot-tree-chips.png" });

    // Export…: the columns are paths from the simulated cell.
    const [download] = await Promise.all([page.waitForEvent("download"), plot.getByRole("button", { name: "Export…" }).click()]);
    const csv = readFileSync((await download.path())!, "utf8");
    expect(csv).toContain("time (s),/IN (V),/OUT (V)");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    c.close();
  }
});
