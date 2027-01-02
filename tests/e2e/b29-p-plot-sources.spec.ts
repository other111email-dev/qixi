/**
 * What the Plot window lists (batch 29 f2, D0497). Ben, 2026-12-08: "plot window issue: it's showing boms that
 * aren't plottable". A cell with a BOM export, a JLC BOM and CPL, and a scope capture lists only the capture; an
 * agent asked to plot the BOM still opens it, and the window and the agent are told why there's nothing to plot.
 * Since D0505 the list is the shared Open… dialog: Recent runs lists runs and units' captures (every cell's,
 * newest first), a cell in Cells its own; BOMs and exports are in neither.
 *
 * The e2e server's knowledge base is shared by every spec, so this one uses a cell no other spec looks at the files
 * or facts of (orientations), and takes away what it wrote: its files, its fact, the other cell's folder. (On
 * rc_filter its exports folder and fact on R1 showed in files.spec, delete-select.spec and stale-quiet.spec.)
 */
import { existsSync, mkdirSync, readdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, type FolderListing, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
/** The listing once autosave has saved the cell in the knowledge base (D0108, D0364). */
async function saved(c: SessionClient): Promise<FolderListing> {
  for (let i = 0; i < 200; i++) {
    const l = await c.call("files.list", {});
    if (l.design?.exists && l.design.cell) return l;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("The cell was never saved in the knowledge base");
}

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "plot-sources-e2e", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

/** Files and folders this spec wrote, taken away at its end (files first, then the folders it made, if empty). */
const wrote: string[] = [];
const made: string[] = [];
const put = (abs: string, text: string) => {
  let d = dirname(abs);
  const fresh: string[] = [];
  while (!existsSync(d)) fresh.push(d), (d = dirname(d));
  made.push(...fresh);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text);
  wrote.push(abs);
};
const tidy = () => {
  for (const f of wrote.splice(0)) rmSync(f, { force: true });
  // Deepest first: a folder is removed only when nothing else was written into it.
  for (const d of made.splice(0).sort((a, b) => b.length - a.length)) if (existsSync(d) && readdirSync(d).length === 0) rmdirSync(d);
};
const OTHER = "projects/b29p-plot-other";

test("the Plot window lists only what can be plotted, the open cell's first; a BOM opened anyway says why", async ({ page }) => {
  // The cell saved in the knowledge base (knowledge on it saves it, D0108), then its files written beside it.
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/orientations" });
  const { anchors } = await c.call("query.resolve", { target: "R1" });
  const fact = (await c.call("dispatch", { commands: { type: "knowledge.add", args: { target: { type: "symbol", id: (anchors[0] as { id: string }).id }, kind: "role", text: "A resistor" } } })).created[0]!;
  try {
    const l = await saved(c);
    const kb = l.workspace!;
    const cell = l.design!.cell!;
    expect(cell).toMatch(/orientations\.cell$/);
    put(join(kb, cell, "derived/exports/b29p-bom.csv"), "Refs,Value,Footprint,Qty,DNP\nR1,10k,R_0603,1,\nC1,100n,C_0603,1,\n");
    put(join(kb, cell, "derived/fab/orientations-BOM-JLC.csv"), 'Comment,Designator,Footprint,JLCPCB Part #\r\n10k,"R1",0603,C25804\r\n100n,"C1",0603,C14663\r\n');
    put(join(kb, cell, "derived/fab/orientations-CPL-JLC.csv"), "Designator,Mid X,Mid Y,Layer,Rotation\r\nR1,95.05mm,40.1mm,T,90\r\nC1,97mm,40.1mm,T,0\r\n");
    put(join(kb, cell, "production/units/RC-9/captures/2026-12-08T10-00-00-000-scope.csv"), "time (s),CH1 [V]\n0,0\n1e-6,0.5\n2e-6,1\n3e-6,1.2\n");
    // A BOM in the design's own exports (views/schematic/derived/exports, "exports/…" to the agent): not listed either; the agent opens it below.
    put(join(l.design!.dir, "derived/exports/b29p-bom.csv"), "Refs,Value,Footprint,Qty,DNP\nR1,10k,R_0603,1,\nC1,100n,C_0603,1,\n");
    // Another cell's capture (a cell as Qixi makes them: a .cell folder with a README and views/, Q0578): listed too.
    put(join(kb, `${OTHER}/other.cell/views/readme.txt`), "a cell for b29-p-plot-sources.spec\n");
    put(join(kb, `${OTHER}/other.cell/README.md`), "---\nid: b29p-other\nkind: cell\nschemaVersion: 3\ntitle: other\n---\n\n# other\n\nA cell for b29-p-plot-sources.spec.\n");
    put(join(kb, `${OTHER}/other.cell/production/units/OT-1/captures/2026-12-08T09-00-00-000-scope.csv`), "t,v\n0,1\n1,2\n2,3\n");

    await page.goto("/?design=fixture/orientations");
    await expect(page.locator('.app:is([data-design="fixture/orientations"], [data-design="orientations"])')).toBeVisible({ timeout: 15_000 });
    await page.locator(".bar-left").getByRole("button", { name: "Plot", exact: true }).click();
    // Open… (D0505): Recent runs lists the units' captures beside the runs, newest first.
    await page.locator(".plot-panel.plot-empty").getByRole("button", { name: "Open…" }).click();
    const dialog = page.getByRole("dialog", { name: "Open a run or file" });
    const list = dialog.getByRole("listbox", { name: "Files" });
    const mine = `${cell}/production/units/RC-9/captures/2026-12-08T10-00-00-000-scope.csv`;
    const theirs = `${OTHER}/other.cell/production/units/OT-1/captures/2026-12-08T09-00-00-000-scope.csv`;
    await expect(list.locator(`[data-path="${mine}"]`)).toContainText("capture · 10:00 · RC-9 · orientations");
    const paths = await list.getByRole("option").evaluateAll((els) => els.map((e) => e.getAttribute("data-path")));
    // Newest first (other specs may have left runs or captures of their own).
    expect(paths.indexOf(mine)).toBeGreaterThanOrEqual(0);
    expect(paths.indexOf(theirs)).toBeGreaterThan(paths.indexOf(mine));
    await expect(list).not.toContainText("bom.csv");
    await expect(list).not.toContainText("BOM-JLC");
    await expect(list).not.toContainText("CPL-JLC");
    // A cell in Cells lists its own capture.
    await dialog.getByRole("tab", { name: "Cells" }).click();
    await dialog.getByLabel("Filter").fill("orientations");
    await list.locator(`[data-path="${cell}"]`).click();
    await expect(list.locator(`[data-path="${mine}"]`)).toBeVisible();
    await expect(list.locator(`[data-path="${theirs}"]`)).toHaveCount(0);
    await expect(list).not.toContainText("bom.csv");
    await page.screenshot({ path: "shots/batch-29/P-shots/plot-list.png" });

    // A pick opens the capture.
    await list.locator(`[data-path="${mine}"]`).click();
    await expect(page.locator(".plot-panel[data-traces='1']")).toBeVisible();

    // An agent asked to plot the BOM: it opens, and the window says why (the tool's answer: workbench-tools.test.ts).
    const bot = await connectSession(RPC, agent, WebSocket as never);
    await bot.call("view.openTab", { tab: "plot", file: "exports/b29p-bom.csv" });
    bot.close();
    const why = page.locator(".plot-panel .wb-message.error");
    await expect(why).toHaveText("Nothing to plot in b29p-bom.csv: only 1 numeric column: this looks like a BOM.");
    await page.screenshot({ path: "shots/batch-29/P-shots/plot-bom-why.png" });
  } finally {
    tidy();
    await c.call("dispatch", { commands: { type: "knowledge.remove", args: { uuid: fact } } }).catch(() => undefined);
    c.close();
  }
});
