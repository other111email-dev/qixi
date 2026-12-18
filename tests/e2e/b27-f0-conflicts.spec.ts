/**
 * A merge's conflict as a Before / After choice (Qixi Q0011, batch 27 night B F0): a conflict record in a cell's
 * `.jsonl` file shows on the schematic as the proposals card; holding Before / After shows each side's value; "Use
 * After" takes the other side's, the record goes and the card with it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

test("a conflict record shows as Before / After, and Use After takes the other side", async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  const { designId } = await c.call("cell.create", { name: `conflict demo ${Date.now()}` });
  await c.call("cell.open", { id: designId });
  const listing = await c.call("files.list", {});
  c.close();
  let dir = listing.design!.dir;
  // The cell's folder: the design's own folder is its schematic view (views/schematic) in a v6+ knowledge base.
  if (basename(dirname(dir)) === "views") dir = dirname(dirname(dir));
  const rel = "knowledge/notes.jsonl"; // the cell's one knowledge home (Qixi Q0037), a note's file (Q0042)
  const file = join(dir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, [
    '{"id":"conflict:n1","kind":"conflict","about":"n1","fields":[{"path":["text"],"base":"was","ours":"mine","theirs":"yours"}],"at":"2026-12-06T00:00:00Z"}',
    '{"id":"n1","kind":"note","text":"mine"}',
    "",
  ].join("\n"));
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  const card = page.locator(".proposal-bar", { hasText: "A merge changed n1 on both sides" });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "▾" }).click();
  await expect(card.locator(".proposal-list")).toContainText("text: mine → yours");
  const after = card.getByRole("button", { name: "After", exact: true });
  const box = (await after.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(card.locator(".proposal-list")).toContainText("text: yours");
  await page.mouse.up();
  await card.getByRole("button", { name: "Use After" }).click();
  await expect(card).toBeHidden();
  expect(existsSync(file)).toBe(true);
  expect(readFileSync(file, "utf8")).toBe('{"id":"n1","kind":"note","text":"yours"}\n');
  // The decision is a history line at the file's level (the cell's, Q0037), with who made it (D0016).
  const month = join(dir, "history", `${new Date().toISOString().slice(0, 7)}.jsonl`);
  expect(readFileSync(month, "utf8")).toMatch(/"by":\{"id":"Ben","kind":"human"\}.*"cmd":"conflict.resolve"/);
});
