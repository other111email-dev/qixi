/**
 * The trash window says when a thing goes for good (Q0590): in a private knowledge base of a server, and not in one for several.
 * Behind a proxy over https. Ports: QIXI_E2E_PORT + 60 and + 61. Needs the built pages: pnpm --filter @qixi/server-app build:pages.
 * QIXI_SHOTS=<dir> takes pictures.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { moveToTrash } from "../../../packages/server/src/trash.ts";
import { goTo } from "../phone-menus.ts";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 60, SHOTS = process.env.QIXI_SHOTS, DAY = 86_400_000;
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");

let q: ServerBehindProxy | undefined;
test.afterAll(async () => q?.stop());
const inside = (p: Page) => expect(p.locator(".conn-live")).toBeVisible({ timeout: 90_000 });
const ask = (p: Page, a: object) => p.evaluate(async (body) => (await fetch("/api/kbs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>, a);
const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" });

async function openTrash(p: Page, kb: string) {
  await p.goto(`${q!.base}/k/${kb}/`);
  await inside(p);
  await p.locator('[data-files-tab="files"]').click();
  await p.locator(".explorer .explorer-blank").click({ button: "right" });
  await p.getByRole("menuitem", { name: /^Trash…/ }).click();
  await expect(p.locator(".trash-row").first()).toBeVisible();
  return p.locator(".trash-row");
}

const shots = async (p: Page, size: string) => {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${SHOTS}/trash-${size}-${colorScheme}.png` });
  }
};

test("with its day in a private one, without one in one for several", async () => {
  test.setTimeout(300_000);
  q = await serverBehindProxy(PORT, { QIXI_SEVERAL_KBS: "1" });
  const p = await (await q.browser.newContext({ viewport: { width: 1360, height: 820 }, ignoreHTTPSErrors: true, locale: "en-US" })).newPage();
  await p.goto(q.invite("Mei", "editor"));
  await p.getByRole("button", { name: "Sign in as Mei" }).click();
  await inside(p);
  const own = (await ask(p, { do: "own" }))["made"] as string, club = (await ask(p, { do: "make", name: "Rocket club" }))["made"] as string;
  const now = Date.now();
  for (const id of [own, club]) {
    const kb = join(dirname(q.config), "kbs", id);
    for (const [name, ago] of [["old-amplifier", 29], ["motor-driver", 2]] as const) {
      mkdirSync(join(kb, "projects", name), { recursive: true });
      writeFileSync(join(kb, "projects", name, "notes.txt"), "x");
      moveToTrash(kb, [`projects/${name}`], { who: { by: "Mei", origin: "human" }, at: new Date(now - ago * DAY).toISOString() });
    }
  }
  const rows = await openTrash(p, own);
  await expect(rows.filter({ hasText: "old-amplifier" })).toContainText(`Erased for good on ${day(now + DAY)}`);
  await expect(rows.filter({ hasText: "motor-driver" })).toContainText(`Erased for good on ${day(now + 28 * DAY)}`);
  await expect(p.getByText("This knowledge base is private, so after 30 days they are erased for good")).toBeVisible();
  await shots(p, "wide");
  // A phone of theirs.
  const small = await (await q.browser.newContext({ viewport: { width: 393, height: 851 }, hasTouch: true, isMobile: true, ignoreHTTPSErrors: true, locale: "en-US" })).newPage();
  await small.goto(q.invite("Mei", "editor"));
  await small.getByRole("button", { name: "Sign in as Mei" }).click();
  await expect(small.locator(".conn-live").first()).toBeAttached({ timeout: 90_000 });
  await small.goto(`${q.base}/k/${own}/`);
  await expect(small.locator(".conn-live").first()).toBeAttached({ timeout: 90_000 });
  await goTo(small, "Workspace and files");
  await small.locator('[data-files-tab="files"]').click();
  await small.locator(".explorer .explorer-blank").click({ button: "right" });
  await small.getByRole("menuitem", { name: /^Trash…/ }).click();
  await expect(small.locator(".trash-row").filter({ hasText: "old-amplifier" })).toContainText(`Erased for good on ${day(now + DAY)}`);
  expect(await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shots(small, "phone");
  await small.context().close();
  const shared = await openTrash(p, club);
  await expect(shared).toHaveCount(2);
  await expect(p.getByText("nothing is removed for good from Zhinü")).toBeVisible();
  await expect(p.getByText("Erased for good on")).toHaveCount(0);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/trash-shared.png` });
});
