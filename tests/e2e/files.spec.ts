/**
 * Files in the explorer and the file viewer (D0139) in a real browser
 * (Simulate's first test file, D0140, is the Simulation window's Add… since batch 31 f12, D0504:
 * b31-u-simulation-window.spec.ts); text files open as tabs of one viewer window
 * (one tab can go to its own window); the explorer shows the workspace once
 * with the open design revealed in it, roots are added, reordered, removed,
 * and the open design can be its own root again; open folders have indent
 * guides. By default the knowledge base is the only root (D0448); with the
 * open product added, it is the top root, with its units, the knowledge
 * base collapsed below, following the open design; Markdown files open
 * rendered, with Preview / Source, links between files and local images
 * (D0156, D0157). Needs no ngspice.
 */
import { byCell } from "./cell-id.ts";
import { cellRow, openFolders, showCellFiles } from "./cell-row.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, cellInkFileName, connectSession } from "@zhinu/core";
import { pickDesign } from "./design-picker.ts";
import { addonsOn } from "./features.ts";
import { e2eTmp } from "./run-tmp.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

async function openDesign(page: Page, id: string) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id });
  await page.goto(`/?design=${id}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", id)}`)).toBeVisible({ timeout: 15_000 });
  await page.locator('[data-files-tab="files"]').click(); // a page starts on the Workspace
  return c;
}
/** An edit saved, so the design has its folder in the workspace (an untouched import has none yet). */
async function saveOnce(c: Awaited<ReturnType<typeof connectSession>>, id: string) {
  await c.call("cell.open", { id });
  const p = (await c.call("state.get", {}))!.project;
  const r1 = Object.values(p.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]?.reference === "R1")!;
  await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: r1.uuid, name: "Description", value: `files test ${Date.now()}` } } });
}
/** The roots before D0448's default (just the knowledge base): the open project first, for the specs about the product root. */
const PRODUCT_ROOTS = { schemaVersion: 4, roots: [{ kind: "product" }, { kind: "kb" }, { kind: "source" }] } as const;
/** rc_filter with an edit saved; `before` runs (e.g. writes files into the workspace) before the page loads it; `roots` is Ben's own list for the explorer. */
async function openSaved(page: Page, before?: (workspace: string) => void, roots?: typeof PRODUCT_ROOTS) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  if (roots) await c.call("explorer.roots.set", { roots: roots as never });
  await saveOnce(c, "fixture/rc_filter");
  await c.call("cell.open", { id: "fixture/reused_sheet" });
  before?.((await c.call("files.list", {})).workspace!);
  c.close();
  return openDesign(page, "fixture/rc_filter");
}
// Ben's own explorer list goes back to the default after every test, so one spec's roots never leak into the next.
test.afterEach(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("explorer.roots.set", { roots: null });
  c.close();
});
const fileRow = (page: Page, name: string) => page.locator(".explorer .tree-file").filter({ has: page.locator(".tree-name", { hasText: new RegExp(`(^| )${name.replace(/\./g, "\\.")}$`) }) });
const fileWindows = (page: Page) => page.locator(".dv-groupview", { has: page.locator(".code, .file-edit") });

test("text files open as tabs of one viewer window; reopening focuses its tab; one tab goes to its own window (D0139)", async ({ page }) => {
  const c = await openSaved(page);
  const schematic = page.locator(".dv-groupview", { has: page.locator(".schematic") });
  const before = (await schematic.boundingBox())!;

  // Design format v25 (D0482): the schematic, its KiCad copy, this month's history (no source.json since Qixi Q0008).
  const month = `${new Date().toISOString().slice(0, 7)}.jsonl`;
  const tree = page.locator('.tree-group[data-root="kb"]');
  await showCellFiles(tree, "rc_filter");
  await openFolders(tree, "views", "schematic", "derived", "history", "kicad");
  for (const name of ["schematic.jsonl", "rc_filter.kicad", month, "netlist.json"]) await fileRow(page, name).first().click();
  await expect(fileWindows(page)).toHaveCount(1);
  await expect(fileWindows(page).locator(".dv-tab")).toHaveCount(4);
  // The schematic keeps a usable size (one viewer beside it, not four).
  const after = (await schematic.boundingBox())!;
  expect(after.width * after.height).toBeGreaterThan(before.width * before.height * 0.35);

  // Reopening a file focuses its tab.
  await fileRow(page, "schematic.jsonl").first().click();
  await expect(fileWindows(page).locator(".dv-tab.dv-active-tab")).toHaveText(/schematic\.jsonl/);
  await expect(fileWindows(page).locator(".dv-tab")).toHaveCount(4);

  // One tab to its own window, to see two files side by side.
  await fileWindows(page).getByRole("button", { name: "Own window" }).click();
  await expect(fileWindows(page)).toHaveCount(2);
  c.close();
});

test("Add a folder…: the folder filled in is selected, so typing replaces it (batch 46)", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await page.locator('[data-files-tab="files"]').click();
  await page.locator(".explorer-blank").getByRole("button", { name: "Add a folder…" }).click();
  const box = page.getByLabel("Folder path");
  await expect(box).not.toHaveValue(""); // the server's own folder came
  await expect(box).toBeFocused();
  await page.keyboard.type("/tmp/typed");
  await expect(box).toHaveValue("/tmp/typed");
});

test("explorer: the workspace once with the open design revealed; add, reorder, remove roots; the design as its own root; indent guides (D0139)", async ({ page }) => {
  const deep = e2eTmp("deep-");
  mkdirSync(join(deep, "a/b/c/d/e/f/g"), { recursive: true });
  writeFileSync(join(deep, "a/b/c/d/e/f/g/deepest.txt"), "deep\n");
  const c = await openSaved(page);
  const roots = page.locator(".explorer .tree-root");
  await expect(roots.first()).toBeVisible();
  // The default is one root, the knowledge base, as in Niulang (D0448); the line under it is just its path.
  await expect(roots).toHaveCount(1);
  await expect(roots.first()).toHaveText(/Knowledge base$/);
  await expect(page.locator(".explorer .tree-group").first()).toHaveAttribute("data-root", "kb");
  const ws = (await c.call("files.list", {})).workspace!;
  const hint = page.locator(".explorer .tree-hint").first();
  await expect(hint).toHaveText(ws.replace(/^\/home\/[^/]+|^\/Users\/[^/]+/, "~"));
  await expect(hint).toHaveAttribute("title", /the knowledge base/);
  // The knowledge base's technologies (D0449): seeded when the server started, with the layout add-on on.
  if (addonsOn("layout")) await expect(page.locator('.tree-group[data-root="kb"] .tree-dir', { hasText: /^. technologies$/ })).toBeVisible();
  // The open project and the KiCad original are a right-click away, and Default roots goes back to one root.
  await page.locator(".explorer-blank").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: /Add the KiCad original/ })).toBeVisible();
  await page.getByRole("menuitem", { name: /Add the open project/ }).click();
  await expect(page.locator(".explorer .tree-group").first()).toHaveAttribute("data-root", "product");
  await page.locator(".explorer-blank").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Default roots" }).click();
  await expect(roots).toHaveCount(1);
  // No "Design folder" root: the design is revealed in the workspace's tree.
  await expect(roots.filter({ hasText: "Cell folder" })).toHaveCount(0);
  await expect(page.locator(".explorer .tree-dir.tree-revealed")).toBeVisible();

  // Add a folder as a root.
  await page.locator(".explorer-blank").getByRole("button", { name: "Add a folder…" }).click();
  await page.getByLabel("Folder path").fill(deep);
  await page.locator(".folder-picker").getByRole("button", { name: "Open", exact: true }).click();
  const deepRoot = page.locator(`.tree-group[data-root="folder:${deep}"]`);
  await expect(deepRoot).toBeVisible();
  // Guides at every level of the open folders, seven deep.
  await expect(deepRoot.locator(".tree-children")).toHaveCount(7);
  await fileRow(page, "deepest.txt").click();
  await expect(deepRoot.locator(".tree-children.guide-active")).toHaveCount(1);

  // Drag it to the top.
  const dt = await page.evaluateHandle(() => new DataTransfer());
  await deepRoot.locator(".tree-head").dispatchEvent("dragstart", { dataTransfer: dt });
  const top = page.locator(".explorer .tree-group").first();
  await top.dispatchEvent("dragover", { dataTransfer: dt });
  await top.dispatchEvent("drop", { dataTransfer: dt });
  await expect(page.locator(".explorer .tree-group").first()).toHaveAttribute("data-root", `folder:${deep}`);
  expect((await c.call("explorer.roots.get", {})).person?.roots[0]).toEqual({ kind: "folder", dir: deep });

  // The setting brings back the design's own root.
  await page.locator(".explorer-blank").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Show the open cell as its own root" }).click();
  await expect(roots.filter({ hasText: "Cell folder" })).toHaveCount(1);
  await page.locator(".explorer-blank").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Show the open cell as its own root" }).click();
  await expect(roots.filter({ hasText: "Cell folder" })).toHaveCount(0);

  // Remove the folder root (nothing deleted).
  await deepRoot.locator(".tree-head").click({ button: "right" });
  await page.getByRole("menuitem", { name: /Remove from the explorer/ }).click();
  await expect(deepRoot).toHaveCount(0);
  await c.call("explorer.roots.set", { roots: null });
  c.close();
});

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");

test("a Markdown file opens rendered in the text viewer: Preview / Source remembered, links open files in Zhinü, local images, open_file at a line shows Source (D0157)", async ({ page }) => {
  const c = await openSaved(page, (ws) => {
    const k = join(ws, "projects/rc_filter.cell/knowledge");
    mkdirSync(join(k, "moved"), { recursive: true });
    writeFileSync(join(k, "notes.md"), [
      "# Filter notes", "", "The corner is $f_c = \\frac{1}{2\\pi RC}$.", "",
      "| Part | Value |", "| --- | --- |", "| R1 | 10k |", "",
      "See [the other notes](other.md), [the old place](old/target.md \"filter-target\") and [a site](https://example.com).", "",
      "![scope shot](pic.png)", "", "```", "code block", "```", "",
    ].join("\n"));
    writeFileSync(join(k, "other.md"), "# Other notes\n\nNothing else.\n");
    writeFileSync(join(k, "moved/target.md"), "---\nid: filter-target\nkind: note\n---\n# The target\n");
    writeFileSync(join(k, "pic.png"), PNG);
  }, PRODUCT_ROOTS);
  await c.call("prefs.set", { prefs: { markdownView: "preview" } });
  const product = page.locator('.tree-group[data-root="product"]');
  // Two knowledge folders since Qixi Q0008 (batch 27, S): the cell's own (first, beside views/) and the schematic view's.
  await openFolders(product, "knowledge");
  await fileRow(page, "notes.md").first().click();
  const view = page.locator(".md-view");
  await expect(view.locator("h1")).toHaveText("Filter notes");
  await expect(view.locator("table td").first()).toHaveText("R1");
  await expect(view.locator(".katex").first()).toBeVisible();
  await expect(view.locator("pre code")).toContainText("code block");
  await expect(view.locator("img.md-img")).toHaveAttribute("src", /^blob:/);
  await expect.poll(() => view.locator("img.md-img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1);
  // Outside links still go to the browser; links to files stay in Zhinü.
  await expect(view.getByRole("link", { name: "a site" })).toHaveAttribute("target", "_blank");

  // Source and back; the choice is remembered for the person.
  await view.getByRole("button", { name: "Source", exact: true }).click();
  const code = page.locator(".code:not(.md-view)");
  await expect(code.locator(".cm-line").first()).toContainText("# Filter notes");
  await expect(code.locator(".cm-lineNumbers .cm-gutterElement", { hasText: /^1$/ }).first()).toHaveText("1");
  await expect.poll(async () => (await c.call("prefs.get", {})).markdownView).toBe("source");
  await code.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(view.locator("h1")).toHaveText("Filter notes");
  await expect.poll(async () => (await c.call("prefs.get", {})).markdownView).toBe("preview");

  // A relative link opens the other file as a tab of the same viewer.
  await view.getByRole("link", { name: "the other notes" }).click();
  await expect(fileWindows(page).locator(".dv-tab.dv-active-tab")).toHaveText(/other\.md/);
  await expect(page.locator(".md-view h1")).toHaveText("Other notes");
  // A D0108 link whose path is stale is followed by its id.
  await fileRow(page, "notes.md").first().click();
  await page.locator(".md-view").getByRole("link", { name: "the old place" }).click();
  await expect(fileWindows(page).locator(".dv-tab.dv-active-tab")).toHaveText(/target\.md/);
  await expect(page.locator(".md-view h1")).toHaveText("The target");
  await expect(fileWindows(page)).toHaveCount(1);

  // An agent pointing at a line opens Source there.
  await c.call("view.openFile", { file: "projects/rc_filter.cell/knowledge/notes.md", root: "kb", line: 5, lines: [5, 7] });
  await expect(fileWindows(page).locator(".dv-tab.dv-active-tab")).toHaveText(/notes\.md/);
  await expect(page.locator(".code .code-mark").first()).toContainText("| Part | Value |");
  await expect(page.locator(".code .code-mark")).toHaveCount(3);
  c.close();
});

test("explorer: the open project is the top root with its items and units, the knowledge base collapsed below; switching design switches it (D0156, D0366)", async ({ page }) => {
  const c0 = await connectSession(RPC, ben, WebSocket as never);
  await saveOnce(c0, "fixture/reused_sheet");
  c0.close();
  const unit = (ws: string, serial: string, about: string) => {
    mkdirSync(join(ws, "production", "units", serial), { recursive: true });
    writeFileSync(join(ws, "production", "units", serial, "record.md"), `---\nid: unit-${serial}\nkind: unit\ntitle: board ${serial}\nserial: ${serial}\ntype: board\nabout:\n  - design: ${about}\n---\n`);
  };
  const c = await openSaved(page, (ws) => {
    mkdirSync(join(ws, "projects/rc_filter.cell/knowledge"), { recursive: true });
    writeFileSync(join(ws, "projects/rc_filter.cell/knowledge/README.md"), "# rc_filter knowledge\n");
    unit(ws, "RCF-1", "projects/rc_filter.cell");
    unit(ws, "RS-9", "projects/reused_sheet.cell");
  }, PRODUCT_ROOTS);
  const groups = page.locator(".explorer .tree-group");
  const product = page.locator('.tree-group[data-root="product"]');
  await expect(groups.first()).toHaveAttribute("data-root", "product");
  await expect(product.locator(".tree-root")).toHaveText(/rc_filter$/);
  await expect(product.locator(".tree-root")).toHaveAttribute("aria-expanded", "true");
  // A cell straight under projects/ is the open project itself (Qixi Q0585): the root shows its folders, closed.
  await expect(product.locator(".tree-dir", { hasText: /^▸ views$/ })).toBeVisible();
  for (const dir of ["views", "knowledge", "Units"]) await expect(product.locator(".tree-dir:not(.tree-root)", { hasText: new RegExp(`^. ${dir}$`) }).first()).toBeVisible();
  await product.locator(".tree-dir", { hasText: /^. Units$/ }).click();
  await expect(product.locator(".tree-dir", { hasText: /RCF-1/ })).toBeVisible();
  await expect(product.locator(".tree-dir", { hasText: /RS-9/ })).toHaveCount(0);
  // The whole knowledge base below it, collapsed.
  const kb = page.locator('.tree-group[data-root="kb"]');
  await expect(kb.locator(".tree-root")).toHaveAttribute("aria-expanded", "false");
  await expect(kb.locator(".tree-file, .tree-dir:not(.tree-root)")).toHaveCount(0);
  await kb.locator(".tree-root").click();
  await expect(kb.locator(".tree-dir", { hasText: /^. projects$/ })).toBeVisible();
  // There the cell is one closed row (Qixi Q0578); its arrow shows its files.
  await openFolders(kb, "projects");
  await expect(cellRow(kb, "rc_filter")).toHaveText(/🧬 rc_filter\.cell$/);
  await expect(kb.locator(".tree-dir", { hasText: /^. views$/ })).toHaveCount(0);

  // Switching design (in this window: each window has its own, D0189) switches the root.
  await pickDesign(page, "fixture/reused_sheet");
  await expect(page.locator('.app:is([data-design="fixture/reused_sheet"], [data-design="reused_sheet"])')).toBeVisible({ timeout: 15_000 });
  await expect(product.locator(".tree-root")).toHaveText(/reused_sheet$/);
  await product.locator(".tree-dir", { hasText: /^. Units$/ }).click();
  await expect(product.locator(".tree-dir", { hasText: /RS-9/ })).toBeVisible();
  await expect(product.locator(".tree-dir", { hasText: /RCF-1/ })).toHaveCount(0);
  c.close();
});

test("explorer: a cell's whiteboard in its views/whiteboard/ opens as the whiteboard; Open as text says where its drawing is; each file once (D0185, D0186, Q0031)", async ({ page }) => {
  const dupes: string[] = [];
  page.on("console", (m) => /same key/i.test(m.text()) && dupes.push(m.text()));
  const wave = "t,v\n0,0\n1e-3,1\n2e-3,0\n3e-3,1\n";
  const c = await openSaved(page, (ws) => {
    mkdirSync(join(ws, "projects/rc_filter.cell/views/schematic/derived/exports"), { recursive: true });
    for (const n of ["wave-a.csv", "wave-b.csv"]) writeFileSync(join(ws, "projects/rc_filter.cell/views/schematic/derived/exports", n), wave);
  }, PRODUCT_ROOTS);
  const name = `Hub ${Date.now().toString(36)}`;
  await c.call("dispatch", { commands: [{ type: "sketch.create", args: { id: `wb-${name}`, name } }] as never });
  const space = { type: "scratch", page: `wb-${name}`, name } as const;
  const stroke = { id: "s1", points: [{ x: 10, y: 10 }, { x: 60, y: 40 }], width: 0.5, color: "ink" };
  await c.call("dispatch", { commands: [{ type: "overlay.add", args: { kind: "ink", anchor: { type: "scratch", page: space.page, at: { x: 35, y: 25 } }, lifetime: "persisted", group: "ink", ink: { strokes: [stroke], space } } }] as never });
  const product = page.locator('.tree-group[data-root="product"]');
  // A cell's whiteboards are its whiteboard view (Qixi Q0031, batch 35 t8): projects/rc_filter.cell/views/whiteboard/.
  const kb = page.locator('.tree-group[data-root="kb"]');
  const unfold = async (dir: ReturnType<Page["locator"]>) => {
    await expect(dir).toBeVisible({ timeout: 15_000 });
    if ((await dir.getAttribute("aria-expanded")) !== "true") await dir.click();
  };
  await unfold(kb.locator(".tree-root"));
  await unfold(kb.locator(".tree-dir", { hasText: /^. projects$/ }).last());
  await showCellFiles(kb, "rc_filter");
  for (const d of ["views", "whiteboard"]) await unfold(kb.locator(".tree-dir", { hasText: new RegExp(`^. ${d}$`) }).last());
  const row = kb.locator(".tree-file", { hasText: `${name}.json` });
  await expect(row).toHaveCount(1);
  await expect(row.locator(".tree-kind", { hasText: "whiteboard" })).toBeVisible();
  // Left click: the whiteboard itself, on this whiteboard.
  await row.click();
  await expect(page.locator(".whiteboard-panel")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("tab", { name: `Whiteboard: ${name}` })).toBeVisible();
  // Right click: Open as whiteboard, and Open as text, which says the drawing is ink, kept in the knowledge base's
  // chat/ink/ (Q0024: one file per place, <project>_<cell>--<place>.json), and Show the ink opens that file.
  await row.click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Open as whiteboard" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Open as text" }).click();
  const note = page.locator(".file-note", { hasText: "whiteboard's file" });
  await expect(note).toContainText("1 stroke");
  await expect(note).toContainText("chat/ink/");
  await note.getByRole("button", { name: "Show the ink" }).click();
  await expect(page.locator(".dv-tab", { hasText: cellInkFileName(`scratch:${space.page}`) })).toBeVisible();
  // A plot opens from Files; its Open… is the shared dialog (D0505, Q0017), which lists the knowledge base once.
  for (const d of ["views", "schematic", "derived"]) {
    const row = product.locator(".tree-dir", { hasText: new RegExp(`^. ${d}$`) });
    if (await row.count()) await unfold(row.first());
  }
  const exportsDir = product.locator(".tree-dir", { hasText: /^. exports$/ });
  if ((await exportsDir.getAttribute("aria-expanded")) !== "true") await exportsDir.click();
  const csv = product.locator(".tree-file", { hasText: "wave-a.csv" });
  await expect(csv).toHaveCount(1);
  await csv.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open as a plot" }).click();
  const openButton = page.locator(".plot-panel").getByRole("button", { name: "Open…" });
  await expect(openButton).toBeVisible({ timeout: 15_000 });
  await openButton.click();
  await expect(page.getByRole("dialog", { name: "Open a run or file" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Open a run or file" })).toHaveCount(0);
  expect(dupes).toEqual([]);
  c.close();
});
