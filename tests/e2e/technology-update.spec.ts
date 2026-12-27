/**
 * "Zhinü ships a newer version, review it" (D0466, batch 25 c5) in a real browser: a seeded technology copy
 * (technologies/<id>/technology.json, Qixi Q0010; <id>.tech.json before, D0449) opened from Files says when Zhinü's shipped file differs from what was copied;
 * Review lists what taking it would change; Take makes the copy Zhinü's file, the old copy kept in _kb/migrations/.
 * Every shipped file is v1 today, so the spec makes the copy look older: it edits a rule (an edit made here) and
 * changes the recorded hash (Zhinü's file "changed since"). Needs the layout add-on.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { addonsOn } from "./features.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const ID = "jlc-6layer-1.6mm";

test("a seeded technology whose shipped file changed: Review lists the change, Take replaces the copy and keeps the old one (D0466)", async ({ page }) => {
  test.skip(!addonsOn("layout"), "the Layout add-on is off");
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/rc_filter" });
  const ws = (await c.call("files.list", {})).workspace!;
  const path = join(ws, "technologies", ID, "technology.json");
  await expect.poll(() => existsSync(path)).toBe(true);
  const f = JSON.parse(readFileSync(path, "utf8"));
  f.rules.find((r: { id: string }) => r.id === "track-width").min = "0.15 mm";
  f.shipped.sha256 = "0".repeat(64);
  writeFileSync(path, `${JSON.stringify(f, null, 2)}\n`);

  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  // From Files: the technologies folder, then the copy.
  await page.locator('[data-files-tab="files"]').click();
  await page.locator('.tree-group[data-root="kb"] .tree-dir', { hasText: /^. technologies$/ }).click();
  // Qixi Q0010: a technology is a folder; its technology.json is the file.
  await page.locator('.tree-group[data-root="kb"] .tree-dir', { hasText: new RegExp(`^. ${ID.replace(/\./g, "\\.")}$`) }).click();
  await page.locator(".explorer .tree-file").filter({ has: page.locator(".tree-name", { hasText: /(^| )technology\.json$/ }) }).click();
  const note = page.getByRole("note", { name: "Newer technology" });
  await expect(note).toContainText("Zhinü's shipped file has changed since this copy was made (v1), and it was edited here.");
  await note.getByRole("button", { name: "Review" }).click();
  const changes = note.getByRole("list", { name: "What taking it changes" });
  await expect(changes).toContainText("rule track-width: min 0.15 mm → 0.09 mm");
  await expect(note).toContainText("Taking it replaces the edits made here");
  await note.getByRole("button", { name: "Take v1" }).click();
  await expect(note).toHaveCount(0);

  const now = JSON.parse(readFileSync(path, "utf8"));
  expect(now.rules.find((r: { id: string }) => r.id === "track-width").min).toBe("0.09 mm");
  expect(now.shipped.sha256).not.toBe("0".repeat(64));
  expect(now.provenance).toMatchObject({ by: "Ben", origin: "human" });
  expect(readdirSync(join(ws, "_kb", "local", "migrations")).filter((x) => x.startsWith(`technology-${ID}-v1-`))).toHaveLength(1);
  const listed = (await c.call("layout.technology.list", {})).technologies.find((t) => t.id === ID)!;
  expect(listed.shipped).toEqual({ id: ID, version: 1, edited: false });
  c.close();
});
