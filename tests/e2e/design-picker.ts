/**
 * Driving the top bar's design dropdown (@qixi/workbench DesignPicker, Zhinü D0294) in e2e specs: it is a
 * button that opens a listbox, not a native <select>, so specs pick entries by their id (`data-value`); since
 * batch 16 item 12 (D0361) it has sections, each option also says its `data-section`.
 */
import { byCell, cellIdRe } from "./cell-id.ts";
import { expect, type Page } from "@playwright/test";

/**
 * Zhinü has no cell pill since batch 25 L7 (D0456): a schematic window's title is its search. With no pill on the page,
 * these helpers drive the first schematic window's title search instead (rows carry the cell id as `data-value`, the
 * group as `data-section`: "workspace", "all", "page", "actions"; actions keep the old ids "__new__", "__import__"…).
 * Picking a cell there opens it in that window, and the page follows the window (`.app[data-design]`).
 */
const pillOf = (page: Page, label: string) => page.locator(`button[aria-haspopup="listbox"][aria-label="${label}"]`);
const TITLE_LIST = '[role="listbox"][aria-label="Cells and pages"]';
/**
 * Niulang still has its Cell pill; Zhinü has the window bar. Wait until one of them is on the page before choosing:
 * counting the pill right after a load or reload (before the app has drawn its bar) picked the window-bar way in
 * Niulang, which has none.
 */
async function hasPill(page: Page, label: string) {
  await openRows(page);
  const pill = pillOf(page, label);
  await expect(pill.or(page.locator('.win-bar[data-kind="schematic"]')).or(page.locator(NL_ROW)).first()).toBeVisible({ timeout: 15_000 });
  return (await pill.count()) > 0;
}

/**
 * Niulang since batch 26 d14 (Niulang 0221): no Cell pill in the top bar; each 3D window has a white row with its cell
 * as a pill, and clicking it opens Find a cell (the shared CellFinder: rows carry the cell id as `data-value`, the group
 * as `data-section`: "workspace", "all", "actions"). These helpers drive the 3D window in front.
 */
// (On a phone, Qixi Q0126, the row of the window shown is in the menu at the bottom.)
const NL_ROW = '[data-testid="view-window"][data-front="true"] [data-testid="cell-row"], .phone-sheet [data-testid="cell-row"]';
const NL_LIST = '[role="listbox"][aria-label="Open a cell in this window: matches"]';
const isNiulang = async (page: Page) => (await page.locator(NL_ROW).count()) > 0;
/** On a phone, and in a page at most 700 px wide, a window's row is under the second button at the bottom (Qixi Q0126): opened if it isn't. */
export async function openRows(page: Page) {
  // Either the bar or the phone's row: both are drawn whether the page is connected, offline or refused.
  await expect(page.locator("header.bar, .phone-foot").first()).toBeVisible({ timeout: 30_000 });
  const tools = page.getByRole("button", { name: /^Tools:/ });
  if (await page.locator(".phone-foot").count() && await tools.getAttribute("aria-expanded") !== "true") await tools.click();
}
/** Niulang: the front 3D window's cell search, opened. */
export async function openCellRowSearch(page: Page) {
  await openRows(page);
  const row = page.locator(NL_ROW);
  await expect(row).toBeVisible();
  const box = row.getByRole("combobox", { name: "Open a cell in this window" });
  if (!(await box.isVisible())) await row.getByTestId("cell-pill").click();
  await expect(box).toBeFocused();
  return box;
}
/** The first schematic window's cell search, opened (the cell pill in its white row since batch 26 d7, D0470; its field is at the top of the list). */
export async function openTitleSearch(page: Page) {
  await openRows(page);
  const bar = page.locator('.win-bar[data-kind="schematic"]').first();
  await expect(bar).toBeVisible();
  const box = page.getByRole("combobox", { name: /Open a cell/ }).first();
  if (!(await box.isVisible())) await bar.locator(".win-now").click();
  await expect(box).toBeFocused();
  return box;
}

/** Open the dropdown named `label` ("Cell" in both apps, D0452) and pick the entry with this id (a design, an item, or an action like "__new__"). */
export async function pickDesign(page: Page, value: string, label = "Cell") {
  if (!(await hasPill(page, label)) && (await isNiulang(page))) {
    const box = await openCellRowSearch(page);
    await box.fill(value);
    await page.locator(`${NL_LIST} [role="option"]${byCell("data-value", value)}`).first().click();
    return;
  }
  if (!(await hasPill(page, label))) {
    const box = await openTitleSearch(page);
    // By the name a person types: a KiCad file's old address isn't found once the file is a cell (Qixi Q0084).
    if (!value.startsWith("__")) await box.fill(/^(?:my|demo|fixture)\//.test(value) ? value.split("/").pop()! : value);
    await page.locator(`${TITLE_LIST} [role="option"]${byCell("data-value", value)}`).first().click();
    return;
  }
  await openPicker(page, label);
  // All shows a few rows per group (D0361): filter by the id so the entry is listed, then take the first (an entry
  // can be in This project, Recent and All).
  await page.getByRole("searchbox", { name: `Find ${label.toLowerCase()}` }).fill(value);
  await page.locator(`[role="listbox"][aria-label="${label}"] [role="option"]${byCell("data-value", value)}`).first().click();
}

/** Zhinü: the import wizard, through the cell search's Add a cell… and the form's "Import from another tool" (d9, D0471). */
export async function openImport(page: Page) {
  await pickDesign(page, "__add__");
  const form = page.getByRole("form", { name: "Add a cell" });
  await form.getByRole("radio", { name: "Import from another tool" }).click();
  await form.getByRole("button", { name: "Choose files…" }).click();
}

/**
 * The ids listed in one section of the open dropdown ("project", "recent", "all", "actions"), in order. In a cell
 * search (Zhinü's title search, Niulang's Find a cell…) "project" is its Workspace group; Recent is its own group
 * again since batch 30 e5 (D0500).
 */
export async function sectionIds(page: Page, section: string, label = "Cell") {
  if (!(await hasPill(page, label)) && (await isNiulang(page))) return page.locator(`${NL_LIST} [role="option"][data-section="${section === "project" ? "workspace" : section}"]`).evaluateAll((els) => els.map((e) => e.getAttribute("data-value") ?? ""));
  if (!(await hasPill(page, label))) return page.locator(`${TITLE_LIST} [role="option"][data-section="${section === "project" ? "workspace" : section}"]`).evaluateAll((els) => els.map((e) => e.getAttribute("data-value") ?? ""));
  return page.locator(`[role="listbox"][aria-label="${label}"] [role="option"][data-section="${section}"]`).evaluateAll((els) => els.map((e) => e.getAttribute("data-value") ?? ""));
}

/** Open it (if closed) and give the entries' locator, to count or read them. */
export async function openPicker(page: Page, label = "Cell") {
  if (!(await hasPill(page, label)) && (await isNiulang(page))) {
    await openCellRowSearch(page);
    return page.locator(`${NL_LIST} [role="option"]`);
  }
  if (!(await hasPill(page, label))) {
    await openTitleSearch(page);
    return page.locator(`${TITLE_LIST} [role="option"]`);
  }
  const pill = pillOf(page, label);
  if ((await pill.getAttribute("aria-expanded")) !== "true") await pill.click();
  return page.locator(`[role="listbox"][aria-label="${label}"] [role="option"]`);
}

/** The design the window has open (what the old <select>'s value said): the app root's `data-design`, which the pill shows too. */
export async function expectDesign(page: Page, id: string) {
  await expect(page.locator(".app").first()).toHaveAttribute("data-design", cellIdRe(id));
}

/**
 * The open dropdown really shows (batch 23 item 3): not only in the DOM but on screen. Batch 22's sideways-scrolling
 * bar clipped the list to the bar's height and only the filter box showed, while the options were all in the DOM.
 * Checks: the list's box is inside the window and taller than the filter box plus a few rows; each section header
 * and the last action, scrolled into view inside the list, is the element actually under its centre (not clipped
 * by an ancestor, not covered). `sections`: the headers expected ("This project", "All").
 */
export async function expectPickerOnScreen(page: Page, sections: string[], label = "Cell") {
  await openPicker(page, label);
  const listbox = page.locator(`[role="listbox"][aria-label="${label}"]`);
  const pop = page.locator(".picker-pop").filter({ has: listbox });
  await expect(pop).toBeVisible();
  const vp = page.viewportSize()!;
  const box = (await pop.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 0.5);
  expect(box.y + box.height).toBeLessThanOrEqual(vp.height + 0.5);
  expect(box.height, "the list shows more than its filter box").toBeGreaterThan(150);
  const targets = [...sections.map((h) => listbox.locator(".picker-section", { hasText: h }).first()), listbox.locator('[role="option"][data-section="actions"]').last()];
  for (const t of targets) {
    await t.scrollIntoViewIfNeeded();
    const hit = await t.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const at = el.ownerDocument.elementFromPoint(r.left + Math.min(r.width / 2, 40), r.top + r.height / 2);
      return { inside: !!at && (el === at || el.contains(at)), h: r.height };
    });
    expect(hit.h).toBeGreaterThan(0);
    expect(hit.inside, "the row is on screen, not clipped or covered").toBe(true);
  }
}
