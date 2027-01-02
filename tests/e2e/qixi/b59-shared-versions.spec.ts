/**
 * A shared part's versions in Zhinü's Library view (Qixi Q0573): the newer one in the list of changes with its line, then
 * offered on the part's card with what changed, before and after; taken on a click for the whole cell, and undone. The
 * library is a local archive, as in b43-l2-shared-parts.spec.ts; nothing reaches the network.
 * Run: cd tests/e2e && QIXI_E2E_PORT=6012 npx playwright test -c qixi/playwright.config.ts b59-shared-versions.spec.ts
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env.QIXI_E2E_PORT ?? "5208"}/rpc`;
const FIX = join(import.meta.dirname, "../../../fixtures/shared-library/parts"), SHOTS = process.env.QIXI_SHOTS ?? "shots/b59-shared-versions";
const ben: Actor = { kind: "human", id: "Ben" }, GL = "GL55-GL56";
let c: SessionClient, archive = "", kb = "", repo = "";

const change = (file: string, from: string | RegExp, to: string) => {
  const path = join(repo, "parts", GL, file), was = readFileSync(path, "utf8"), now = was.replace(from, to);
  if (now === was) throw new Error(`nothing to change in ${file}`);
  writeFileSync(path, now);
};
function publish() {
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t", "-c", "commit.gpgsign=false", ...a], { maxBuffer: 1e8 });
  git("add", "-A");
  git("commit", "-qm", "x");
  writeFileSync(archive, gzipSync(git("archive", "--prefix=l/", "HEAD")));
}
const take = async () => c.call("libraries.getShared", { take: (await c.call("libraries.getShared", {})).state.offer!.commit });

test.beforeEach(async () => {
  c = await connectSession(RPC, ben, WebSocket as never);
  archive = (await c.call("libraries.shared", {})).source.url;
  kb = join(dirname(archive), "Qixi Designs");
  repo = join(dirname(archive), "versions-repo");
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["-C", repo, "init", "-q"]);
  cpSync(FIX, join(repo, "parts"), { recursive: true });
  change("README.md", /^proposal:\n(?: .*\n)*/m, ""); // kept already, so it can be placed
  publish();
});
test.afterEach(async () => {
  await c.call("libraries.declineShared", {}).catch(() => undefined);
  c.close();
  for (const p of [archive, repo, join(kb, "libraries/shared"), join(kb, "_kb/shared-library.json"), join(kb, "_kb/shared-versions")]) rmSync(p, { recursive: true, force: true });
});

test("a newer version is offered, not taken; before and after; taken on a click, and undone", async ({ page }) => {
  await take();
  const { designId } = await c.call("cell.create", { name: "shared-versions-e2e" });
  await c.call("libraries.place", { library: "shared", cell: GL, at: { x: 50.8, y: 50.8 } });
  change("README.md", "revision: 4\nrevisions:", "revision: 5\nrevisions:");
  change("README.md", /^provenance:$/m, "  - revision: 5\n    at: 2026-12-31T00:00:00.000Z\n    by: someone\n    note: Its leads are drawn longer\nprovenance:");
  change("README.md", /(- revision: 4\n(?: {4}.*\n)*)/, "$1    mistake: The leads were too short\n");
  const symbol = JSON.parse(readFileSync(join(repo, "parts", GL, "views/symbol/symbol.json"), "utf8"));
  for (const g of symbol.symbol.graphics) if (g.pts) for (const p of g.pts) p.x *= 1.6;
  writeFileSync(join(repo, "parts", GL, "views/symbol/symbol.json"), `${JSON.stringify(symbol, null, 2)}\n`);
  publish();

  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Library", exact: true }).click();
  const lib = page.getByLabel("Library view"), panel = lib.getByLabel("Get libraries", { exact: true });
  await lib.getByRole("button", { name: "Get libraries…" }).click();
  await panel.getByRole("button", { name: "Look for changes" }).click();
  const changed = panel.getByRole("group", { name: "Changed" });
  await expect(changed).toContainText("version 4 → 5", { timeout: 30_000 }); // the library is read and checked first
  await expect(changed).toContainText("Its leads are drawn longer");
  await expect(changed).toContainText("Version 4 has a known mistake: The leads were too short");
  await page.screenshot({ path: `${SHOTS}/1-list.png` });
  await panel.getByRole("button", { name: "Take 1 part" }).click();
  await expect(panel.getByRole("status")).toContainText(`updated ${GL}`, { ignoreCase: true, timeout: 30_000 });
  await panel.getByRole("button", { name: "Qixi shared parts", exact: true }).click();
  await panel.getByRole("button", { name: "Close" }).click();
  await lib.locator(`[data-cell="${GL}"]`).click();

  const newer = lib.getByRole("group", { name: "Newer version" });
  await expect(newer).toContainText("R1: version 4. Version 5 is here");
  await expect(newer).toContainText("known mistake: The leads were too short");
  await expect(newer.getByRole("img")).toHaveCount(2);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await newer.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/2-card-${colorScheme}.png` });
  }
  const revision = async () => Object.values((await c.call("libraries.stack", {})).bindings).map((b) => b.revision);
  expect(await revision()).toEqual([4]);
  await newer.getByRole("button", { name: "Use version 5 in this cell" }).click();
  await expect(newer).toHaveCount(0);
  await expect(lib.getByLabel("Version", { exact: true })).toContainText("R1: version 5");
  expect(await revision()).toEqual([5]);
  await c.call("undo", {});
  await expect(newer).toBeVisible();
  expect(await revision()).toEqual([4]);
});
