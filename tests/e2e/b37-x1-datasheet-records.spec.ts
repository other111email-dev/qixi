/**
 * X1 (batch 37, Qixi Q0036): a library cell's datasheet view as records in the Library view. A made-up part (ZQ2404,
 * D0135's test datasheets) is read into a library cell's datasheet view, a claim (with its page) and an issue are added
 * through the record tools; the Library window's Datasheet has two links and none of that: the part's Datasheet window,
 * and the maker's PDF (Qixi Q0585). Core only: reading a datasheet is core (D0127), no add-on needed. Everything the test
 * makes in the (throwaway, shared) knowledge base is deleted again, and Recent and the Workspace put back, in afterEach.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type Prefs, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["ZHINU_X1_SHOTS"];
const PDF = join(import.meta.dirname, "../../fixtures/datasheets/ZQ2404.pdf");

let c: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
const made: string[] = [];
test.afterEach(async () => {
  if (c && made.length) await c.call("files.delete", { paths: [...made], root: "kb", why: "b37-x1 spec cleanup", confirm: true }).catch(() => undefined);
  made.length = 0;
  if (c && prefsBefore) await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  c?.close();
  c = undefined;
  prefsBefore = undefined;
});

async function goto(page: Page, cell: string) {
  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app[data-design="${cell}"]`)).toBeVisible({ timeout: 30_000 });
}

test("the Library window's Datasheet is two links: the Datasheet window and the maker's PDF", async ({ page }) => {
  c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  const stamp = Date.now().toString(36);
  const LIB = `x1lib${stamp}`;
  const MPN = `ZQX1${stamp}`.toUpperCase();
  const { designId } = await c.call("cell.create", { name: `x1-${stamp}` });
  made.push((await c.call("sim.model.entries", { cell: designId })).dir);
  await c.call("libraries.create", { name: LIB, title: "x1 test parts" });
  made.push(`libraries/${LIB}`);
  const r = (await c.call("libraries.cell", { library: "generic", cell: "R" })).cell;
  await c.call("libraries.putCell", { library: LIB, cell: { ...r, name: MPN, role: "family", implements: [], description: "x1 test part (made up)", symbol: { ...r.symbol, libId: `X1:${MPN}` }, views: {}, sourcing: { mpn: MPN, alternates: [], distributors: {} } } });
  // The made-up datasheet read into the cell's datasheet view (the reading goes to the cell of its part number).
  const read = await c.call("datasheet.read", { base64: readFileSync(PDF).toString("base64"), name: "ZQ2404.pdf", mpn: MPN });
  expect(read.path).toMatch(new RegExp(`libraries/${LIB}/${MPN}\\.cell/views/datasheet/datasheet\\.jsonl$`));
  const where = { path: `libraries/${LIB}/${MPN}.cell/views/datasheet` };
  await c.call("datasheet.claim.add", { ...where, claim: { id: "q1", quantity: "output_voltage", typ: "3.3", unit: "V", at: { temperature: "25 Cel" }, from: { page: 1 } }, how: "typed by the e2e test (made-up part)" });
  await c.call("datasheet.issue.raise", { ...where, issue: { type: "missing", about: ["q1"], text: "no curve for output voltage over temperature (test)" } });

  await goto(page, designId);
  await page.getByRole("button", { name: "Library", exact: true }).click();
  const lib = page.getByLabel("Library view");
  const col = (name: string) => lib.getByLabel(name, { exact: true });
  await lib.getByLabel("Search the libraries").fill(MPN);
  await col("Cell").locator(`[data-cell="${MPN}"]`).click();
  await col("View").locator('[data-view="datasheet"]').click();
  // Two links and nothing else (Qixi Q0585): the claims aren't here.
  const links = lib.getByLabel("Datasheet links", { exact: true });
  await expect(links).toContainText("Open the datasheet");
  await expect(links).not.toContainText("no curve for output voltage");
  if (SHOTS) await lib.screenshot({ path: `${SHOTS}/x1-datasheet-links.png` });
  await links.getByRole("button", { name: "Maker's PDF" }).click();
  await expect(page.locator(".pdf-container").first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await links.getByRole("button", { name: "Open the datasheet" }).click();
  const wiki = page.locator(".wiki:visible");
  await expect(wiki.locator(".wiki-title", { hasText: "Datasheet" })).toBeVisible({ timeout: 30_000 });
  await expect(wiki).toContainText("no curve for output voltage");
});
