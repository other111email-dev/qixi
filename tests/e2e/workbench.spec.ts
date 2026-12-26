/**
 * Workbench tabs (PLAN §5.9, D0088) in a real browser: a PDF with page
 * navigation, zoom, find and selectable text; a part's datasheet opened by an
 * agent with the part's pins beside it; a datasheet the person clicks, which
 * opens in the PDF tab, web address or not (D0092), with a card and Open in
 * browser when it can't be loaded; the BOM table, where editing a cell
 * edits the design (undoable) and CSVs are read-only; a plot with traces and
 * cursors; and, with no browser tile in a plain web browser (D0146), product
 * links going to the Parts panel with a part bar that sets the selected
 * part's distributor field (D0104), and other pages to the person's browser.
 */
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { openBomTable } from "./open-window.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const FOLDER = join(import.meta.dirname, "../../fixtures/workbench");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "wb-e2e", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

async function openDesign(page: Page) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/rc_filter" });
  // The fixtures folder in the explorer (Open folder, D0072).
  await page.addInitScript((dir) => localStorage.setItem("zhinu-folders", JSON.stringify([dir])), FOLDER);
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  await page.locator('[data-files-tab="files"]').click();
  return c;
}
const fileButton = (page: Page, name: string) => page.locator(".explorer .tree-file", { hasText: name });
/** Back to the tiled layout, if a window is maximised. */
const restore = async (page: Page) => {
  const r = page.locator('button[aria-label="Maximise"][aria-pressed="true"]');
  if (await r.count()) await r.first().click();
};
const maximise = (page: Page, panel: string) => page.locator(".dv-groupview", { has: page.locator(panel) }).getByRole("button", { name: "Maximise" }).click();

test("PDF tab: pages, zoom, find, selectable text", async ({ page }) => {
  const c = await openDesign(page);
  await fileButton(page, "sample-datasheet.pdf").click();
  const pdf = page.locator(".pdf-panel");
  await expect(pdf).toHaveAttribute("data-pages", "2", { timeout: 20_000 });
  await maximise(page, ".pdf-panel");
  await expect(pdf.locator(".textLayer").first()).toContainText("ZX100 Dual Op-Amp");

  await pdf.getByRole("button", { name: "Next", exact: true }).click();
  await expect(pdf).toHaveAttribute("data-page", "2");
  await pdf.getByRole("button", { name: "Previous", exact: true }).click();
  await expect(pdf).toHaveAttribute("data-page", "1");

  const zoom = pdf.getByLabel("Zoom", { exact: true });
  const before = await zoom.textContent();
  await pdf.getByRole("button", { name: "Zoom in" }).click();
  await expect(zoom).not.toHaveText(before!);

  // Find jumps to the match on page 2 and highlights it.
  await pdf.getByLabel("Find in PDF").fill("INA+");
  await expect(pdf.locator(".wb-matches")).toHaveText("1 of 1");
  await expect(pdf).toHaveAttribute("data-page", "2");
  await expect(pdf.locator(".textLayer .highlight").first()).toBeVisible();
  await pdf.getByLabel("Find in PDF").fill("no such words");
  await expect(pdf.locator(".wb-matches")).toHaveText("Not found");

  // Text can be selected (the text layer is real text).
  const selected = await page.evaluate(() => {
    const span = [...document.querySelectorAll(".pdf-panel .textLayer span")].find((s) => s.textContent?.includes("negative supply"))!;
    const r = document.createRange();
    r.selectNodeContents(span);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
    return getSelection()!.toString();
  });
  expect(selected).toContain("negative supply");
  c.close();
});

test("an agent opens a datasheet from a web address, with the part's pins beside it", async ({ page }) => {
  const c = await openDesign(page);
  const bot = await connectSession(RPC, agent, WebSocket as never);
  // Served by the test's own dev server: nothing leaves this computer.
  const url = `http://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/@fs${FOLDER}/sample-datasheet.pdf`;
  expect((await bot.call("view.openTab", { tab: "pdf", url, part: "R1", find: "Pin Configuration", title: "R1 datasheet" })).delivered).toBeGreaterThanOrEqual(1);
  const pdf = page.locator(".pdf-panel");
  await expect(pdf).toHaveAttribute("data-pages", "2", { timeout: 20_000 });
  await expect(page.locator(".dv-tab", { hasText: "R1 datasheet" })).toBeVisible();
  await expect(pdf).toHaveAttribute("data-page", "2"); // went to the find
  await expect(pdf.getByRole("navigation", { name: "R1 pins" }).getByRole("button")).toHaveCount(2);
  // A pin: found in the datasheet, and selected on the schematic.
  await pdf.getByRole("navigation", { name: "R1 pins" }).getByRole("button").first().click();
  await expect(pdf.getByLabel("Find in PDF")).toHaveValue("1");
  await expect.poll(async () => (await c.call("selection.get", {}))?.anchors[0]).toMatchObject({ type: "pin" });
  bot.close();
  c.close();
});

/** Select a part with Find (Ctrl+F); returns its info card. */
async function selectPart(page: Page, ref: string) {
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+f");
  // Ctrl+F focuses the find in the front window's bar (D0458); its matches list under it.
  const find = page.locator('[role="listbox"][aria-label="Matches"]');
  await page.locator(".win-find-field input:focus").fill(ref);
  await expect(find.getByRole("option").first()).toContainText(ref);
  await page.keyboard.press("Enter");
  return page.locator(".panel.info", { has: page.locator("h2", { hasText: ref }) });
}
const symbolOf = async (c: Awaited<ReturnType<typeof openDesign>>, ref: string) =>
  Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.fields.Reference === ref)!;

test("a box clicked right after Ctrl+F keeps the cursor: what is typed goes there, not into Find", async ({ page }) => {
  const c = await openDesign(page);
  const card = await selectPart(page, "R1");
  await card.getByRole("button", { name: /^Fields/ }).click();
  const value = card.getByLabel("Value", { exact: true });
  const find = page.getByLabel("Find a part, pin or net in this cell").first();
  const before = await value.inputValue();
  // Past the first Ctrl+F's own tries to get the cursor (the last at 200 ms), so only the second one's are looked at.
  await page.waitForTimeout(300);
  await page.keyboard.press("Control+f");
  await expect(find).toBeFocused();
  await value.click();
  await page.waitForTimeout(400);
  await expect(value).toBeFocused();
  await page.keyboard.type("7");
  await expect(find).toHaveValue("");
  await expect(value).not.toHaveValue(before);
  // Escape drops what was typed: the box and the cell keep the old value.
  await page.keyboard.press("Escape");
  await expect(value).not.toBeFocused();
  await page.waitForTimeout(500);
  expect((await symbolOf(c, "R1")).fields.Value).toBe(before);
  await expect(value).toHaveValue(before);
  // Escape in Find leaves it, too.
  await page.keyboard.press("Control+f");
  await expect(find).toBeFocused();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  await expect(find).not.toBeFocused();
  c.close();
});

test("clicking a part's Datasheet opens the PDF tab, web address or design file; no new browser tab (D0092)", async ({ page }) => {
  const c = await openDesign(page);
  const r1 = await symbolOf(c, "R1");
  const setDatasheet = (value: string) => c.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: r1.uuid, name: "Datasheet", value } }] as never });
  let popups = 0;
  page.on("popup", () => popups++);
  // Served by the test's own dev server: nothing leaves this computer.
  const url = `http://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/@fs${FOLDER}/sample-datasheet.pdf`;
  await setDatasheet(url);

  const card = await selectPart(page, "R1");
  const button = card.getByRole("button", { name: "Datasheet", exact: true });
  await expect(button).toHaveAttribute("title", `Open the datasheet (${url})`);

  // A web address: downloaded by the Qixi server into the PDF tab, with R1's pins beside it and Open in browser ↗.
  await button.click();
  const pdf = page.locator(".pdf-panel");
  await expect(pdf).toHaveAttribute("data-pages", "2", { timeout: 20_000 });
  await expect(page.locator(".dv-tab", { hasText: "R1 datasheet" })).toBeVisible();
  await expect(pdf.getByRole("navigation", { name: "R1 pins" }).getByRole("button")).toHaveCount(2);
  const own = pdf.getByRole("link", { name: "Open in browser ↗" });
  await expect(own).toHaveAttribute("href", url);
  await expect(own).toHaveAttribute("target", "_blank");
  expect(popups).toBe(0);

  // A web page, not a PDF: a card that says so, with Open in browser ↗ (no browser tile on the web, D0146); nothing pops up.
  const pageUrl = `http://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/`;
  await setDatasheet(pageUrl);
  await expect(button).toHaveAttribute("title", `Open the datasheet (${pageUrl})`);
  await button.click();
  const failed = page.locator(".pdf-panel .pdf-failed"); // a second PDF tab: one per address
  await expect(failed).toContainText("Couldn't open this address as a PDF here", { timeout: 20_000 });
  await maximise(page, ".pdf-panel:has(.pdf-failed)");
  await expect(failed).toContainText("didn't send a PDF");
  await expect(failed.getByRole("link", { name: "Open in browser ↗" })).toHaveAttribute("href", pageUrl);
  await expect(failed.getByRole("button", { name: "Browser tile" })).toHaveCount(0);
  expect(popups).toBe(0);
  await restore(page);

  // A PDF in the design's folder: the PDF tab too.
  await setDatasheet("datasheets/sample-datasheet.pdf");
  // The edit made Zhinü save the design in its workspace folder; put the PDF there.
  await expect.poll(async () => (await c.call("files.list", {})).design?.exists ?? false, { timeout: 15_000 }).toBe(true);
  const dir = (await c.call("files.list", {})).design!.dir;
  mkdirSync(join(dir, "datasheets"), { recursive: true });
  copyFileSync(join(FOLDER, "sample-datasheet.pdf"), join(dir, "datasheets/sample-datasheet.pdf"));
  await expect(button).toHaveAttribute("title", "Open the datasheet (datasheets/sample-datasheet.pdf)");
  await button.click();
  await expect(page.locator(".pdf-panel[data-pages='2']")).toHaveCount(2, { timeout: 20_000 });
  expect(popups).toBe(0);
  c.close();
});

test("table tab: the BOM edits the design (undoable); CSV files are read-only", async ({ page }) => {
  const c = await openDesign(page);
  await openBomTable(page);
  const table = page.locator(".table-panel");
  await expect(table).toHaveAttribute("data-kind", "bom");
  await maximise(page, ".table-panel");
  await expect(table.locator("tbody tr")).toHaveCount(2);

  // Sort by Refs, descending: R1 first.
  await table.getByRole("button", { name: "Refs" }).click();
  await table.getByRole("button", { name: "Refs" }).click();
  await expect(table.locator("tbody tr").first()).toContainText("R1");

  // Edit R1's value: the design changes, through the command API, and Undo puts it back. Back to what it was:
  // rc_filter is shared with earlier specs in the run (delete-select.spec.ts leaves R1 at 4k7).
  const valueOfR1 = async () => {
    const s = await c.call("state.get", {});
    return Object.values(s!.project.sheets).flatMap((x) => x.symbols).find((x) => x.fields["Reference"] === "R1")?.fields["Value"];
  };
  const before = await valueOfR1();
  // The BOM & configs window (batch 32 g10, Qixi Q0022): As drawn edits the design; its column is "Value / config".
  const valueCol = (await table.locator("thead th").allTextContents()).findIndex((t) => t.startsWith("Value"));
  expect(valueCol).toBeGreaterThanOrEqual(0);
  await table.locator("tbody tr", { hasText: "R1" }).locator("td").nth(valueCol).dblclick();
  await table.getByLabel("Value / config of R1").fill("22k");
  await table.getByLabel("Value / config of R1").press("Enter");
  await expect(table.locator("tbody tr", { hasText: "R1" })).toContainText("22k");
  await expect.poll(valueOfR1).toBe("22k");
  await table.getByRole("button", { name: "Undo" }).click();
  await expect.poll(valueOfR1).toBe(before);

  // Parts: one row per part with every field; since g10 the BOM's Fields button opens it as its own tab.
  await table.getByRole("button", { name: "Fields" }).click();
  const parts = page.locator('.table-panel[data-kind="parts"]');
  await expect(parts).toBeVisible();
  await expect(parts.locator("thead")).toContainText("Footprint");

  // A CSV file: read-only, filterable.
  await restore(page);
  await fileButton(page, "parts.csv").click();
  const csv = page.locator('.table-panel[data-kind="csv"]');
  await expect(csv.locator("tbody tr")).toHaveCount(3);
  await expect(csv).toContainText("Read-only");
  await csv.getByLabel("Filter rows").fill("lcsc");
  await expect(csv.locator("tbody tr")).toHaveCount(1);
  await csv.locator("tbody td").first().dblclick();
  await expect(csv.locator("tbody input")).toHaveCount(0);
  c.close();
});

test("plot tab: an agent's traces, a measurement (M); a CSV opened as a plot", async ({ page }) => {
  const c = await openDesign(page);
  const bot = await connectSession(RPC, agent, WebSocket as never);
  const t = Array.from({ length: 50 }, (_, i) => i * 1e-4);
  await bot.call("view.openTab", { tab: "plot", title: "RC step", data: { schemaVersion: 1, x: { name: "time", unit: "s", values: t }, traces: [{ name: "V(in)", unit: "V", y: t.map(() => 1) }, { name: "V(out)", unit: "V", y: t.map((x) => 1 - Math.exp(-x / 1e-3)) }] } });
  const plot = page.locator(".plot-panel");
  await expect(plot).toHaveAttribute("data-traces", "2");
  await maximise(page, ".plot-panel");
  const over = plot.locator(".u-over");
  const box = (await over.boundingBox())!;
  // Measure (D0501, replacing cursors A and B): M, click a dot, Ctrl+click a second; kept under Measurements.
  const at = (x: number, y: number) => plot.evaluate((el, [x, y]) => {
    const u = (el.querySelector(".plot-box") as HTMLElement & { zhinuPlot: { scales: Record<string, unknown>; valToPos(v: number, k: string): number } }).zhinuPlot;
    const k = Object.keys(u.scales).find((s) => s.includes("|"))!;
    return { x: u.valToPos(x!, "x"), y: u.valToPos(y!, k) };
  }, [x, y]);
  await plot.focus();
  await page.keyboard.press("m");
  await expect(plot).toHaveAttribute("data-measuring", "1");
  const a = await at(t[10]!, 1 - Math.exp(-t[10]! / 1e-3)), b = await at(t[30]!, 1 - Math.exp(-t[30]! / 1e-3));
  await over.click({ position: { x: a.x + 1, y: a.y + 1 } });
  await over.click({ position: { x: b.x + 1, y: b.y + 1 }, modifiers: ["Control"] });
  const measurements = plot.getByRole("treeitem", { name: /Measurements/ });
  await expect(measurements).toContainText("Δt 2ms");
  await plot.focus();
  await page.keyboard.press("Escape");
  await expect(plot).toHaveAttribute("data-measuring", "0");
  // A drag box-zooms (D0531: right-drag pans), then back.
  await page.mouse.move(box.x + box.width * 0.2, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + 40, { steps: 5 });
  await page.mouse.up();
  const span = () => plot.evaluate((el) => {
    const u = (el.querySelector(".plot-box") as HTMLElement & { zhinuPlot: { scales: { x: { min: number; max: number } } } }).zhinuPlot;
    return u.scales.x.max - u.scales.x.min;
  });
  expect(await span()).toBeLessThan(49e-4 * 0.6);
  await plot.getByRole("button", { name: /^Fit/ }).click();
  // Fit rounds out to ticks (D0464): 0 … 4.9 ms shows as 0 … 5 ms.
  expect(await span()).toBeCloseTo(5e-3, 9);
  await restore(page);

  // A CSV from the explorer, as a plot (right-click).
  await fileButton(page, "step-response.csv").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open as a plot" }).click();
  await expect(page.locator(".plot-panel[data-traces]").last()).toHaveAttribute("data-traces", "2");
  // A settings file isn't plot data: no "Open as a plot" (Ben, 2026-11-19, on kb.json).
  // The whole knowledge base starts collapsed below the product root (D0156), and its folders too, like VS Code (D0139).
  const wsRoot = page.locator('.tree-group[data-root="kb"] .tree-root[aria-expanded="false"]');
  if (await wsRoot.count()) await wsRoot.click();
  const kb = page.locator('.tree-group[data-root="kb"] .tree-dir', { hasText: /^▸ _kb$/ });
  if (await kb.count()) await kb.click();
  await fileButton(page, "kb.json").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: /Open as (JSON|text)/ })).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(page.getByRole("menuitem", { name: "Open as a plot" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  bot.close();
  c.close();
});

test("no browser tile in the web app (D0146): no Browser button; an agent's links go to the Parts panel, the PDF tab, or a note", async ({ page }) => {
  const c = await openDesign(page);
  await expect(page.getByRole("button", { name: "Draw", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Browser", exact: true })).toHaveCount(0);
  let popups = 0;
  page.on("popup", () => popups++);

  // The Parts panel's own buttons for the distributors' sites: links to the person's own browser, with what's typed.
  // Part search at distributors is reached from the library view (D0216; it replaced the Parts button).
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await page.getByRole("button", { name: "Search distributors" }).click();
  const parts = page.locator(".parts-panel");
  await parts.getByLabel("Search parts").fill("NE5532");
  const shops = parts.getByRole("group", { name: "Search at a distributor's site" });
  for (const [name, url] of [["Digi-Key ↗", "https://www.digikey.com/en/products/result?keywords=NE5532"], ["Mouser ↗", "https://www.mouser.com/c/?q=NE5532"], ["LCSC ↗", "https://www.lcsc.com/search?q=NE5532"]]) {
    const a = shops.getByRole("link", { name: name! });
    await expect(a).toHaveAttribute("href", url!);
    await expect(a).toHaveAttribute("target", "_blank");
    await expect(a).toHaveAttribute("rel", /noopener/);
  }

  // An agent opens a product page: the Parts panel with its part bar, not a tile.
  const bot = await connectSession(RPC, agent, WebSocket as never);
  const dk = "https://www.digikey.com/en/products/detail/yageo/RC0603FR-0710KL/727212";
  await bot.call("view.openTab", { tab: "browser", url: dk });
  await expect(parts.locator(".parts-link")).toHaveAttribute("data-url", dk);
  await expect(parts.getByRole("region", { name: "Part on this page" })).toContainText("Digi-Key part: RC0603FR-0710KL");
  await expect(parts.locator(".parts-link").getByRole("link", { name: "Open ↗" })).toHaveAttribute("href", dk);
  // A datasheet address: the PDF tab.
  await bot.call("view.openTab", { tab: "browser", url: "https://www.ti.com/lit/ds/symlink/ne5532.pdf" });
  await expect(page.locator(".pdf-panel")).toHaveCount(1, { timeout: 15_000 });
  // Any other page: a note with a link, never a pop-up.
  await bot.call("view.openTab", { tab: "browser", url: "https://www.eevblog.com/forum/" });
  const note = page.locator(".toast");
  await expect(note).toContainText("A web page to open in your browser");
  await expect(note.getByRole("link")).toHaveAttribute("href", "https://www.eevblog.com/forum/");
  await expect(page.locator(".browser-panel")).toHaveCount(0);
  expect(popups).toBe(0);
  bot.close();
  c.close();
});

test("part bar in the Parts panel: a pasted or shared product link goes on the selected part, undoable (D0104, D0146)", async ({ page }) => {
  const c = await openDesign(page);
  const field = async (name: string) => (await symbolOf(c, "R1")).fields[name];
  const paste = (selector: string, text: string) =>
    page.locator(selector).first().evaluate((el, t) => {
      const data = new DataTransfer();
      data.setData("text/plain", t);
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, text);

  // A product link pasted into the Parts panel's search box: its part bar; nothing is selected yet.
  // Part search at distributors is reached from the library view (D0216; it replaced the Parts button).
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await page.getByRole("button", { name: "Search distributors" }).click();
  const parts = page.locator(".parts-panel");
  const lcsc = "https://www.lcsc.com/product-detail/Chip-Resistor-Surface-Mount_UNI-ROYAL-Uniroyal-Elec-0603WAF1002T5E_C25804.html";
  await paste(".parts-panel input[aria-label='Search parts']", `10k 0603 resistor ${lcsc}`);
  const bar = parts.getByRole("region", { name: "Part on this page" });
  await expect(bar).toContainText("LCSC part: C25804");
  await expect(bar).toContainText("Select a part on the schematic");

  // Select R1: the bar offers to add it; one click sets the LCSC field through a command, with the page as provenance.
  await selectPart(page, "R1");
  await bar.getByRole("button", { name: "Add C25804 to R1" }).click();
  await expect.poll(() => field("LCSC")).toBe("C25804");
  await expect(bar.getByRole("button", { name: "R1 has it" })).toBeDisabled();
  const last = (await c.call("query.history", {})).at(-1)!;
  expect(JSON.stringify(last)).toContain(`From the LCSC product page ${lcsc}`);
  await c.call("undo", {});
  await expect.poll(() => field("LCSC")).toBeUndefined();

  // A Digi-Key link pasted on the schematic: the Parts panel's bar follows it; its MPN goes to the MPN field.
  const dk = "https://www.digikey.com/en/products/detail/yageo/RC0603FR-0710KL/727212";
  await paste("canvas.viewer", dk);
  await expect(parts.locator(".parts-link")).toHaveAttribute("data-url", dk);
  await expect(bar).toContainText("Digi-Key part: RC0603FR-0710KL");
  await bar.getByRole("button", { name: "Add RC0603FR-0710KL to R1" }).click();
  await expect.poll(() => field("MPN")).toBe("RC0603FR-0710KL");
  await c.call("undo", {});

  // Shared to the installed app (Android share target): the Parts panel opens with that part.
  const mouser = "https://www.mouser.com/ProductDetail/Texas-Instruments/NE5532P?qs=abc";
  await page.goto(`/?design=fixture/rc_filter&share-title=NE5532&share-text=${encodeURIComponent(`Look at this ${mouser}`)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(".parts-panel .parts-link")).toHaveAttribute("data-url", mouser, { timeout: 15_000 });
  await expect(page.locator(".parts-panel").getByRole("region", { name: "Part on this page" })).toContainText("Mouser part");
  expect(page.url()).not.toContain("share-");
  await expect(page.locator(".browser-panel")).toHaveCount(0);
  c.close();
});
