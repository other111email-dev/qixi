/**
 * The Datasheet window beside Knowledge (Qixi Q0597), on a made-up part: a register bit by bit, its erratum's mark opens
 * the erratum in Knowledge, Knowledge leads back, and in a narrow window the page scrolls by itself.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5840 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test b60-datasheet-window.spec.ts --workers=1
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const fixture = (f: string) => readFileSync(join(import.meta.dirname, "../../fixtures/registers", f), "utf8");
let c: SessionClient | undefined;
let dir = "";
let project = "";
test.afterEach(async () => {
  for (const path of [dir, project]) if (c && path) await c.call("files.delete", { paths: [path], root: "kb", why: "b60 datasheet spec cleanup", name: path.split("/").at(-1)!, confirm: true });
  c?.close();
  c = undefined;
  dir = project = "";
});

test("a part's registers in the Datasheet window; an erratum's mark opens Knowledge, which leads back; a narrow window scrolls", async ({ page }) => {
  c = await connectSession(RPC, ben, WebSocket as never);
  const l = await c.call("files.list", {}), kb = l.kb?.dir ?? l.workspace ?? "";
  expect(kb).toBeTruthy();
  const library = `made-up-${Date.now().toString(36)}`, cell = `lib:${library}/QX32-DEMO`;
  dir = `libraries/${library}`;
  const at = `${dir}/QX32-DEMO`;
  for (const [path, text] of [["README.md", "---\nname: QX32-DEMO\nmanufacturer: Made Up Semiconductor\n---\n"], ["views/datasheet/registers.jsonl", fixture("registers.jsonl")], ["knowledge/errata.jsonl", fixture("errata.jsonl")]] as const) {
    mkdirSync(dirname(join(kb, at, path)), { recursive: true });
    writeFileSync(join(kb, at, path), text);
  }
  await page.goto("/");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await page.evaluate((cell) => window.dispatchEvent(new CustomEvent("zhinu-knowledge", { detail: { cell, page: "datasheet#registers" } })), cell);

  const wiki = page.locator(".wiki:visible");
  const card = wiki.locator('.wiki-reg[data-place="TIM.CFG"]');
  await expect(card).toBeInViewport({ timeout: 20_000 });
  await expect(card).toContainText("floating");
  await expect(wiki.locator(".wiki-title")).toHaveText("Datasheet");
  await expect(wiki.locator(".wiki-nav")).not.toContainText("Errata");
  await expect(wiki.locator(".wiki-nav-row.unread").first()).toContainText("not read");

  await card.locator(".wiki-mark, a", { hasText: "erratum" }).first().click();
  const fault = page.locator('.wiki:visible [data-place="e1"]');
  await expect(fault).toBeInViewport({ timeout: 15_000 });
  await expect(fault).toContainText("Wait one clock.");
  await expect(page.locator(".wiki:visible .wiki-title", { hasText: "Knowledge" })).toBeVisible();
  await page.locator(".wiki:visible .wiki-nav-row.other", { hasText: "Datasheet" }).click();
  await expect(page.locator(".wiki:visible .wiki-title", { hasText: "Datasheet" })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 800 });
  const box = page.locator(".wiki:visible .wiki-page").first();
  await expect.poll(() => box.evaluate((e) => e.scrollHeight > e.clientHeight + 200 && e.clientHeight < 800)).toBe(true);
});

test("an example circuit's picture opens its schematic, view only, and its bar copies it into the project one works in (Q0596)", async ({ page }) => {
  c = await connectSession(RPC, ben, WebSocket as never);
  const l = await c.call("files.list", {}), kb = l.kb?.dir ?? l.workspace ?? "", tag = Date.now().toString(36), id = `made-up-${tag}-qx32`;
  dir = `libraries/made-up-${tag}`;
  await c.call("libraries.create", { name: `made-up-${tag}` });
  const put = (path: string, text: string) => (mkdirSync(dirname(join(kb, path)), { recursive: true }), writeFileSync(join(kb, path), text));
  put(`${dir}/QX32-DEMO/README.md`, `---\nid: ${id}\nname: QX32-DEMO\nmanufacturer: Made Up Semiconductor\n---\n`);
  put(`${dir}/QX32-DEMO/views/datasheet/registers.jsonl`, fixture("registers.jsonl"));
  // The circuit: one resistor. Made in the part's own library here, so that the clean-up takes it along.
  const { designId } = await c.call("cell.create", { name: `example ${tag}`, library: `made-up-${tag}` });
  await c.call("cell.open", { id: designId });
  await c.call("libraries.place", { library: "generic", cell: "R", at: { x: 50.8, y: 50.8 }, why: "test" });
  const home = (await c.call("knowledge.wiki", {})).dir;
  expect(home).toContain(dir);
  const readme = readFileSync(join(kb, home, "README.md"), "utf8");
  put(`${home}/README.md`, readme.replace(/^---\n/, `---\nshows:\n  - ${id}\ndrawing: application\n`));
  // The cell the person works on, in a project of its own.
  const { designId: work } = await c.call("cell.create", { name: `work ${tag}`, project: `lamp-${tag}` });
  const inLamp = async () => (await c!.call("cells.list", {})).filter((d) => d.project?.folder === `lamp-${tag}`).map((d) => d.id);
  expect(await inLamp()).toEqual([work]);
  project = `projects/lamp-${tag}`;

  await page.goto(`/?design=${encodeURIComponent(work)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await page.evaluate((cell) => window.dispatchEvent(new CustomEvent("zhinu-knowledge", { detail: { cell, page: "datasheet#application" } })), `lib:made-up-${tag}/QX32-DEMO`);
  const circuit = page.locator(".wiki:visible .wiki-circuit");
  await expect(circuit).toContainText("Not simulated.", { timeout: 20_000 });
  await circuit.getByRole("button", { name: /^Open in the Schematic window/ }).press("Enter");
  const sheet = page.locator(".dv-groupview", { hasText: "Schematic (view only)" });
  await expect(sheet.getByRole("button", { name: "Copy into my project" })).toBeVisible({ timeout: 20_000 });
  await expect(circuit).toBeVisible(); // the datasheet stays where it was

  await sheet.getByRole("button", { name: "Copy into my project" }).click();
  await expect.poll(async () => (await inLamp()).length, { timeout: 15_000 }).toBe(2);
  const mine = (await inLamp()).find((d) => d !== work)!;
  await c.call("cell.open", { id: mine });
  const made = (await c.call("knowledge.wiki", {})).dir;
  expect(made.startsWith(`${project}/`)).toBe(true);
  expect(readFileSync(join(kb, made, "README.md"), "utf8")).toContain(designId); // says what it was copied from
  expect(JSON.stringify(await c.call("bom.whole", { cell: mine }))).toMatch(/"R\d/); // the resistor came along
});
