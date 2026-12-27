/** Batch 51 item 5 (Qixi Q0101): a new part or assembly under a taken name isn't made; Open that one opens the one that is there. */
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { keepInWorkspace, setWorkspace, showWorkspace } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
let was: string[];
test.beforeEach(async () => { was = await keepInWorkspace([]); });
test.afterEach(async () => { await setWorkspace(was); });

test("a taken name in Add a cell: says so for a part and an assembly, and opens that one", async ({ page }) => {
  const mei = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Mei" }, WebSocket as never) as unknown as { call(m: string, p: unknown): Promise<never>; close(): void };
  const title = `Shared rig ${Date.now().toString(36).slice(-5)}`;
  const id = ((await mei.call("niulang.assembly.create", { title, parts: [] })) as { item: { id: string } }).item.id;
  const ours = async () => ((await mei.call("kb.cells", {})) as { cells: { dir: string }[] }).cells.filter((c) => c.dir.includes(id));
  await page.goto("/");
  const tree = await showWorkspace(page);
  await tree.getByRole("button", { name: "Add a cell…" }).click();
  const form = page.getByRole("form", { name: "Add a cell" });
  await form.getByLabel("Project", { exact: true }).selectOption(""); // where Mei's is: among the cells with no project of others
  for (const kind of ["Part", "Assembly"]) {
    await form.getByRole("radio", { name: kind, exact: true }).click();
    await form.getByLabel("Name", { exact: true }).fill(title);
    await form.getByLabel("Name", { exact: true }).press("Enter");
    await expect(form.getByRole("alert")).toContainText(`There is already a cell "${title}" in project "${title}"`);
    await form.getByLabel("Name", { exact: true }).fill("");
    await expect(form.getByRole("alert")).toHaveCount(0);
  }
  await form.getByLabel("Name", { exact: true }).fill(title);
  await form.getByLabel("Name", { exact: true }).press("Enter");
  await form.getByRole("button", { name: "Open that one" }).click();
  await expect(form).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`item=${id}`), { timeout: 30_000 });
  expect(await ours()).toHaveLength(1);
  mei.close();
});
