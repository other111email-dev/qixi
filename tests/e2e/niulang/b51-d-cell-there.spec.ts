/** Batch 51 item 5 (Qixi Q0101): a new assembly under a taken name isn't made, a part beside an assembly is said; Open that one opens the one that is there. */
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { keepInWorkspace, setWorkspace, showWorkspace } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
let was: string[];
test.beforeEach(async () => { was = await keepInWorkspace([]); });
test.afterEach(async () => { await setWorkspace(was); });

test("a taken name in Add a cell: an assembly is refused, a part is told, and both open that one", async ({ page }) => {
  const mei = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Mei" }, WebSocket as never) as unknown as { call(m: string, p: unknown): Promise<never>; close(): void };
  const title = `Shared rig ${Date.now().toString(36).slice(-5)}`;
  const id = ((await mei.call("niulang.assembly.create", { title, parts: [] })) as { item: { id: string } }).item.id;
  const ours = async () => ((await mei.call("kb.cells", {})) as { cells: { dir: string }[] }).cells.filter((c) => c.dir.includes(id));
  await page.goto("/");
  const tree = await showWorkspace(page);
  const form = page.getByRole("form", { name: "Add a cell" });
  const add = async (kind: string) => {
    await tree.getByRole("button", { name: "Add a cell…" }).click();
    await form.getByLabel("Project", { exact: true }).selectOption(""); // where Mei's is: among the cells with no project of others
    await form.getByRole("radio", { name: kind, exact: true }).click();
    await form.getByLabel("Name", { exact: true }).fill(title);
    await form.getByLabel("Name", { exact: true }).press("Enter");
  };
  await add("Assembly");
  await expect(form.getByRole("alert")).toContainText(`There is already a cell "${title}" in project "${title}"`);
  await form.getByLabel("Name", { exact: true }).fill("");
  await expect(form.getByRole("alert")).toHaveCount(0);
  await form.getByLabel("Name", { exact: true }).fill(title);
  await form.getByLabel("Name", { exact: true }).press("Enter");
  await form.getByRole("button", { name: "Open that one" }).click();
  await expect(form).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`item=${id}`), { timeout: 30_000 });
  // A part may have an assembly's name: it says that there is one, before the part's sketch, and nothing is made yet.
  await add("Part");
  await expect(form.getByRole("status")).toContainText(`Project "${title}" has a cell "${title}" too`);
  await expect(form.getByRole("button", { name: "Go on" })).toBeVisible();
  await form.getByRole("button", { name: "Open that one" }).click();
  await expect(form).toHaveCount(0);
  expect(await ours()).toHaveLength(1);
  mei.close();
});
