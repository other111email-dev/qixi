/**
 * Batch 51 item 5 (Qixi Q0101): a new cell under a name that is taken. The form says which cell has it and offers
 * "Open that one"; nothing is made. The same file imported a second time opens the cell that is there.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { byCell } from "./cell-id.ts";
import { restoreWorkspaceAfter } from "./zhinu-workspace.ts";

const session = (id: string) => connectSession(`ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`, { kind: "human", id } as Actor, WebSocket as never);
restoreWorkspaceAfter();

test("a taken name: Open that one opens it, and both people are in it; another name makes a cell", async ({ page }) => {
  const mei = await session("Mei"), tag = Date.now().toString(36).slice(-5), name = `Shared amp ${tag}`;
  // Both in one project, and the window opens on the other one: the form then proposes that project. A fixture has one or not, by what ran before.
  const project = `rig-${tag}`, { designId: base } = await mei.call("cell.create", { name: `Base ${tag}`, project });
  const { designId } = await mei.call("cell.create", { name, project });
  // Every cell of this name, whatever its number. Not all cells: a spec before this one may still be saving its own.
  const ours = async () => (await mei.call("kb.cells", {})).cells.map((c) => c.dir).filter((d) => d.includes(`shared-amp-${tag}`));
  // The projects come late: the first Enter waits for them, for they say whether the name is taken.
  let held = 0;
  await page.routeWebSocket(/\/rpc/, (ws) => {
    const server = ws.connectToServer(), asked = new Set<number>();
    ws.onMessage((m) => {
      const r = JSON.parse(String(m)) as { id: number; method: string };
      if (r.method === "projects.list") asked.add(r.id);
      server.send(m);
    });
    server.onMessage((m) => {
      if (!asked.has((JSON.parse(String(m)) as { id: number }).id)) return ws.send(m);
      held++;
      setTimeout(() => ws.send(m), 1500);
    });
  });
  await page.goto(`/?design=${encodeURIComponent(base)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-files-tab="workspace"]').click();
  const add = async (typed: string) => {
    const find = page.getByRole("textbox", { name: "Find a cell" }).or(page.getByRole("combobox", { name: "Find a cell" })).first();
    await find.click();
    await find.fill(typed);
    await page.locator('[role="listbox"][aria-label="Find a cell: matches"] [data-value="__add__"]').click();
    const form = page.getByRole("form", { name: "Add a cell" });
    await form.getByLabel("Cell name").fill(typed);
    await form.getByLabel("Cell name").press("Enter");
    return form;
  };
  const form = await add(name);
  await expect(form.getByRole("alert")).toContainText(`There is already a cell "${name}" in project "${project}"`);
  expect(held).toBeGreaterThan(0);
  const there = form.getByRole("button", { name: "Open that one" });
  await expect(there).toBeVisible();
  expect(await ours()).toHaveLength(1);
  // Typing another name takes the offer away.
  await form.getByLabel("Cell name").fill(`${name} b`);
  await expect(there).toHaveCount(0);
  await form.getByLabel("Cell name").fill(name);
  await form.getByLabel("Cell name").press("Enter");
  await expect(form.getByRole("alert")).toContainText(`in project "${project}"`);
  await there.click();
  await expect(form).toHaveCount(0);
  await expect(page.locator(`.app${byCell("data-design", designId)}`)).toBeVisible({ timeout: 30_000 });
  expect(await ours()).toHaveLength(1);
  // What Mei draws now shows here without a reload.
  const canvas = page.locator(`.schematic${byCell("data-cell", designId)} canvas.viewer`).first();
  // The drawing itself, not a picture of the page: the companion stands over it, and at night it sleeps there, moving.
  const shot = () => canvas.evaluate((c) => (c as HTMLCanvasElement).toDataURL());
  let still = "";
  await expect.poll(async () => { const now = await shot(), same = now === still; still = now; return same; }, { timeout: 20_000, intervals: [500] }).toBe(true); // drawn, and nothing moves
  const sheet = (await mei.call("state.get", {}))!.project.rootFile;
  await mei.call("dispatch", { commands: { type: "label.add", args: { sheet, kind: "local", text: "SEEN_BY_BOTH", at: { x: 101.6, y: 101.6 } } } as never, why: "test" });
  await expect.poll(shot, { timeout: 10_000 }).not.toBe(still);
  mei.close();
});

test("the name of another project's cell: made, and the form says so and opens that one", async ({ page }) => {
  const mei = await session("Mei"), tag = Date.now().toString(36).slice(-5), name = `Supply ${tag}`;
  const { designId } = await mei.call("cell.create", { name, project: `Radio ${tag}` });
  const ours = async () => (await mei.call("kb.cells", {})).cells.map((c) => c.dir).filter((d) => d.includes(tag));
  await page.goto("/?design=fixture%2Frc_filter");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-files-tab="workspace"]').click();
  const find = page.getByRole("textbox", { name: "Find a cell" }).or(page.getByRole("combobox", { name: "Find a cell" })).first();
  await find.click();
  await page.locator('[role="listbox"][aria-label="Find a cell: matches"] [data-value="__add__"]').click();
  const form = page.getByRole("form", { name: "Add a cell" });
  await form.getByLabel("Cell name").fill(name);
  await form.getByLabel("Cell name").press("Enter");
  await expect(form.getByRole("status")).toContainText(`Made ${name}. Project "Radio ${tag}" has a cell "${name}" too`);
  expect(await ours()).toHaveLength(2);
  await expect(form.getByRole("button", { name: "Go on" })).toBeFocused();
  await form.getByRole("button", { name: "Open that one" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.locator(`.app${byCell("data-design", designId)}`)).toBeVisible({ timeout: 30_000 });
  mei.close();
});

test("the same netlist imported by two people: the second lands in the first one's cell", async ({ page }) => {
  const mei = await session("Mei"), tag = Date.now().toString(36).slice(-5);
  const text = `[\nR1\nR0603\n${tag}\n]\n[\nR2\nR0603\n${tag}\n]\n(\nVOUT\nR1-1\nR2-1\n)\n(\nGND\nR1-2\nR2-2\n)\n`;
  const { designId } = await mei.call("cell.importNetlist", { name: `net ${tag}`, text });
  const ours = async () => (await mei.call("kb.cells", {})).cells.map((c) => c.dir).filter((d) => d.includes(tag));
  await page.goto("/?design=fixture%2Frc_filter");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-files-tab="workspace"]').click();
  const find = page.getByRole("textbox", { name: "Find a cell" }).or(page.getByRole("combobox", { name: "Find a cell" })).first();
  await find.click();
  await page.locator('[role="listbox"][aria-label="Find a cell: matches"] [data-value="__add__"]').click();
  const form = page.getByRole("form", { name: "Add a cell" });
  await form.getByRole("radio", { name: "Import from another tool" }).click();
  await form.locator('button[type="submit"]').click();
  const wizard = page.getByRole("dialog", { name: "Import from another tool" });
  await wizard.getByLabel("Netlist file").setInputFiles({ name: `mine ${tag}.net`, mimeType: "text/plain", buffer: Buffer.from(text) });
  // A name typed for it: asked, and nothing opened yet.
  await wizard.getByLabel("Cell name").fill(`typed ${tag}`);
  await wizard.getByRole("button", { name: /^Import as a/ }).click();
  await expect(wizard.getByRole("alert")).toContainText(`This file is already here as "net ${tag}"`);
  await expect(wizard.getByRole("button", { name: "Make another" })).toBeVisible();
  await wizard.getByRole("button", { name: "Open that one" }).click();
  await expect(page.locator(`.app${byCell("data-design", designId)}`)).toBeVisible({ timeout: 30_000 });
  expect(await ours()).toHaveLength(1);
  mei.close();
});
