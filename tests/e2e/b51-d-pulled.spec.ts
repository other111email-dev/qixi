/**
 * Batch 51 item 7 (Qixi Q0102): another program changes the files of the cell on the screen. The window shows what is there
 * now and says so; with a change that wasn't saved yet it keeps its own, and says where that is.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { byCell } from "./cell-id.ts";
import { restoreWorkspaceAfter } from "./zhinu-workspace.ts";

restoreWorkspaceAfter();

test("changed on disk: the window follows and says so; a change of its own that isn't saved yet is kept apart", async ({ page }) => {
  const c = await connectSession(`ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`, { kind: "human", id: "Mei" } as Actor, WebSocket as never);
  const name = `pulled ${Date.now().toString(36).slice(-5)}`, { designId } = await c.call("cell.create", { name });
  const label = async (text: string) => c.call("dispatch", { commands: { type: "label.add", args: { sheet: (await c.call("state.get", {}))!.project.rootFile, kind: "local", text, at: { x: 101.6, y: 101.6 } } } as never, why: "test" });
  await label("BEFORE");
  const top = join((await c.call("files.list", {})).workspace!, "projects", designId, designId, "views/schematic/schematic.jsonl");
  const read = () => { try { return readFileSync(top, "utf8"); } catch { return ""; } };
  await expect.poll(read).toContain("BEFORE");
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app${byCell("data-design", designId)}`)).toBeVisible({ timeout: 30_000 });
  writeFileSync(top, read().replaceAll("BEFORE", "PULLED"));
  await expect(page.getByText(/changed outside Qixi .* and is shown as it is there now/)).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => JSON.stringify((await c.call("state.get", {}))!.project)).toContain("PULLED");

  const theirs = read().replaceAll("PULLED", "SECOND");
  await label("MINE");
  writeFileSync(top, theirs);
  await expect(page.getByText(/were changed outside Qixi .*Your changes are kept in _kb\/local\/unsaved\//).first()).toBeVisible({ timeout: 15_000 });
  expect(read()).toBe(theirs);
  c.close();
});
