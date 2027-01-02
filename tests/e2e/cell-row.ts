/** A cell in the Files tree is one row (Qixi Q0578): a click on its name opens the cell, its arrow shows its files. */
import { expect, type Locator } from "@playwright/test";

/** A cell's row, by the cell's name. */
export const cellRow = (tree: Locator, name: string) => tree.locator(".tree-cell").filter({ has: tree.page().getByRole("button", { name: `${name}: its files`, exact: true }) }).first();

/** Show a cell's files (closed until somebody opens them). */
export async function showCellFiles(tree: Locator, name: string): Promise<void> {
  const arrow = tree.getByRole("button", { name: `${name}: its files`, exact: true }).first();
  await expect(arrow).toBeVisible({ timeout: 15_000 });
  if ((await arrow.getAttribute("aria-expanded")) !== "true") await arrow.click();
  await expect(arrow).toHaveAttribute("aria-expanded", "true");
}

/** Open folders one inside the other, by name (they start closed in the knowledge base and the open project). */
export async function openFolders(tree: Locator, ...names: string[]): Promise<void> {
  for (const n of names) {
    const dir = tree.locator(".tree-dir:not(.tree-root)", { hasText: new RegExp(`^. ${n}$`) }).first();
    await expect(dir).toBeVisible({ timeout: 15_000 });
    if ((await dir.getAttribute("aria-expanded")) !== "true") await dir.click();
  }
}
