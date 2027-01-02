/**
 * Get libraries (Q0577; batch 43 l2, Q0057) in both apps' Library views: what it says before it downloads, a download that
 * fails, the list, taking it, an edited part left alone, and an agent's request. The library is a local archive
 * (server.ts sets QIXI_SHARED_LIBRARY to a file in the run's temp folder); nothing reaches the network.
 * Run: cd tests/e2e && QIXI_E2E_PORT=6012 npx playwright test -c qixi/playwright.config.ts b43-l2-shared-parts.spec.ts
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env.QIXI_E2E_PORT ?? "5208"}/rpc`;
const FIX = join(import.meta.dirname, "../../../fixtures/shared-library/parts");
const SHOTS = process.env.QIXI_SHOTS ?? "shots/batch-43-l2";
const ben: Actor = { kind: "human", id: "Ben" };
const bot: Actor = { kind: "agent", id: "bot", model: "test-model", provider: "test", onBehalfOf: "Ben" };
const GL = "LDR-EX1";
let c: SessionClient, archive = "", kb = "", repo = "";

function publish() {
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t", "-c", "commit.gpgsign=false", ...a], { maxBuffer: 1e8 });
  git("add", "-A");
  git("commit", "-qm", "x");
  writeFileSync(archive, gzipSync(git("archive", "--prefix=qixi-library-main/", "HEAD")));
}

test.beforeEach(async () => {
  c = await connectSession(RPC, ben, WebSocket as never);
  archive = (await c.call("libraries.shared", {})).source.url;
  kb = join(dirname(archive), "Qixi Designs");
  repo = join(dirname(archive), "shared-repo");
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["-C", repo, "init", "-q"]);
  cpSync(FIX, join(repo, "parts"), { recursive: true });
});
test.afterEach(async () => {
  const s = await c.call("libraries.declineShared", {}).catch(() => undefined);
  for (const a of s?.asks ?? []) await c.call("libraries.declineShared", { ask: a.id }).catch(() => undefined);
  c.close();
  for (const p of [archive, repo, join(kb, "libraries/shared"), join(kb, "_kb/shared-library.json")]) rmSync(p, { recursive: true, force: true });
});

async function both(page: Page, name: string) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png`, style: ".companion-her { visibility: hidden }" }); // she may stand on the words
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("Zhinü: say what and from where, fail plainly, show the list, take it, leave an edited part alone", async ({ page }) => {
  const { designId } = await c.call("cell.create", { name: "shared-parts-e2e" });
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Library", exact: true }).click();
  const lib = page.getByLabel("Library view"), panel = lib.getByLabel("Get libraries", { exact: true });
  await lib.getByRole("button", { name: "Get libraries…" }).click();
  await expect(panel).toContainText(archive);
  await expect(panel.locator("tr", { hasText: "JLC parts" })).toContainText("not here");
  await both(page, "1-before");

  await panel.getByRole("button", { name: "Look for changes" }).click();
  await expect(panel.getByRole("alert")).toContainText("Nothing was taken");

  publish();
  await panel.getByRole("button", { name: "Look for changes" }).click();
  await expect(panel.locator("tr", { hasText: "JLC parts" })).toContainText("not published yet", { timeout: 60_000 }); // downloaded, unpacked and checked
  await expect(panel.getByRole("group", { name: "New" })).toContainText(GL);
  await expect(panel).toContainText("libraries/shared/");
  await expect(panel).toContainText("2 checks fail");
  await expect(lib.locator('button[data-library="shared"]')).toHaveCount(0);
  await both(page, "2-list");

  await panel.getByRole("button", { name: "Take 1 part" }).click();
  await expect(panel.getByRole("status")).toContainText(`Added ${GL}`);
  await expect(lib.locator('button[data-library="shared"]')).toBeVisible();
  await panel.getByRole("button", { name: "Qixi shared parts", exact: true }).click();
  await expect(lib.locator(`[data-cell="${GL}"]`)).toBeVisible();

  appendFileSync(join(kb, "libraries/shared", `${GL}.cell`, "README.md"), "\nMy note.\n");
  appendFileSync(join(repo, "parts", GL, "README.md"), "\nTheirs.\n");
  publish();
  await panel.getByRole("button", { name: "Look for changes" }).click();
  await expect(panel.getByRole("group", { name: "Yours, left as they are" })).toContainText("edited here: its page");
  await expect(panel.locator("tr", { hasText: "Qixi shared parts" })).toContainText("1 yours, kept");
  await expect(panel.getByRole("button", { name: /^Take \d/ })).toHaveCount(0);
  expect(readFileSync(join(kb, "libraries/shared", `${GL}.cell`, "README.md"), "utf8")).toContain("My note.");
  await page.locator(".dv-groupview", { has: lib }).getByRole("button", { name: "Maximise" }).click();
  await panel.locator("tr", { hasText: "Qixi shared parts" }).scrollIntoViewIfNeeded();
  await both(page, "3-yours");
  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toHaveCount(0);
});

test("Niulang: an agent's request opens the panel, counts on Settings, and can be refused", async ({ page }) => {
  await page.goto("/niulang/");
  const settings = page.getByRole("button", { name: /^Settings/ }).first();
  await expect(settings).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Library", exact: true }).first().click();
  const panel = page.getByLabel("Get libraries", { exact: true });
  await expect(page.getByRole("button", { name: "Get libraries…" })).toBeVisible({ timeout: 30_000 });
  await expect(panel).toHaveCount(0);
  const a = await connectSession(RPC, bot, WebSocket as never);
  try {
    const no = expect(a.call("libraries.getShared", { why: "I need a light sensor" })).rejects.toThrow(/said no/);
    await expect(panel.getByRole("note", { name: "An agent asks" })).toContainText("I need a light sensor");
    await both(page, "4-agent-asks");
    await panel.getByRole("button", { name: "Refuse" }).click();
    await no;
    await expect(panel.getByRole("note")).toHaveCount(0);
  } finally {
    a.close();
  }
});
