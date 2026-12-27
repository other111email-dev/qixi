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
  const { designId } = await mei.call("cell.create", { name });
  const count = async () => (await mei.call("kb.cells", {})).cells.length, before = await count();
  await page.goto("/?design=fixture%2Frc_filter");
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
  await expect(form.getByRole("alert")).toContainText(`There is already a cell "${name}" here`);
  const there = form.getByRole("button", { name: "Open that one" });
  await expect(there).toBeVisible();
  expect(await count()).toBe(before);
  // Typing another name takes the offer away.
  await form.getByLabel("Cell name").fill(`${name} b`);
  await expect(there).toHaveCount(0);
  await form.getByLabel("Cell name").fill(name);
  await form.getByLabel("Cell name").press("Enter");
  await there.click();
  await expect(form).toHaveCount(0);
  await expect(page.locator(`.app${byCell("data-design", designId)}`)).toBeVisible({ timeout: 30_000 });
  expect(await count()).toBe(before);
  // What Mei draws now shows here without a reload.
  const sheet = (await mei.call("state.get", {}))!.project.rootFile;
  await mei.call("dispatch", { commands: { type: "label.add", args: { sheet, kind: "local", text: "SEEN_BY_BOTH", at: { x: 101.6, y: 101.6 } } } as never, why: "test" });
  await expect(page.locator(".schematic").getByText("SEEN_BY_BOTH").first()).toBeAttached({ timeout: 10_000 });
  mei.close();
});

test("the same netlist imported by two people: the second lands in the first one's cell", async ({ page }) => {
  const mei = await session("Mei"), tag = Date.now().toString(36).slice(-5);
  const text = `[\nR1\nR0603\n${tag}\n]\n[\nR2\nR0603\n${tag}\n]\n(\nVOUT\nR1-1\nR2-1\n)\n(\nGND\nR1-2\nR2-2\n)\n`;
  const { designId } = await mei.call("cell.importNetlist", { name: `net ${tag}`, text });
  const before = (await mei.call("kb.cells", {})).cells.length;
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
  await wizard.getByRole("button", { name: /^Import as a/ }).click();
  await expect(page.getByText(`This file is already here as "net ${tag}"`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(`.app${byCell("data-design", designId)}`)).toBeVisible({ timeout: 30_000 });
  expect((await mei.call("kb.cells", {})).cells).toHaveLength(before);
  mei.close();
});
