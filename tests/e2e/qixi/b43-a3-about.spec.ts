/**
 * About's "Is there a newer Qixi?" (batch 43 a3) in Zhinü and Niulang, against a stand-in for GitHub on the next port
 * (server.ts points the server there): nothing is asked before the click, the answer and its release link show, an
 * unreachable GitHub and its hourly limit are said plainly. The release page is never opened. Screenshots light and dark.
 */
import { createServer, type Server } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import { RELEASE } from "./release.ts";

const SHOTS = "shots/batch-43/a3-shots";
const API_PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 1;

let github: Server | undefined;
let asked: string[] = [];
let limited = false;
const start = () =>
  new Promise<void>((ok, no) => {
    github = createServer((req, res) => {
      asked.push(req.url ?? "");
      res.setHeader("content-type", "application/json");
      if (limited) {
        res.statusCode = 403;
        res.setHeader("x-ratelimit-remaining", "0");
        res.setHeader("x-ratelimit-reset", String(Math.floor(Date.now() / 1000) + 600));
        return res.end("{}");
      }
      res.end(JSON.stringify([{ tag_name: "v9.0.0-beta.2", draft: false, prerelease: true, published_at: "2027-01-05T00:00:00Z" }]));
    });
    github.once("error", no);
    github.listen(API_PORT, "127.0.0.1", ok);
  });
const stop = () => new Promise<void>((ok) => { github?.closeAllConnections(); if (github) github.close(() => ok()); else ok(); github = undefined; });

test.beforeEach(async () => { asked = []; limited = false; await start(); });
test.afterEach(async ({ page, context }) => {
  await stop();
  await context.unrouteAll({ behavior: "ignoreErrors" });
  await page.emulateMedia({ colorScheme: null });
});

async function about(page: Page, app: "Zhinü" | "Niulang", path: string) {
  await page.goto(path);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const panel = page.getByLabel(`${app} settings`, { exact: true });
  await panel.getByRole("tab", { name: /^About/ }).click();
  return panel;
}

for (const [app, path] of [["Zhinü", "/"], ["Niulang", "/niulang/"]] as const) {
  test(`Is there a newer Qixi? in ${app}'s About`, async ({ page, context }) => {
    // The page itself never goes outside this computer.
    const outside: string[] = [];
    await context.route((u) => !/^(localhost|127\.0\.0\.1)$/.test(u.hostname), (r) => { outside.push(r.request().url()); return r.abort(); });
    for (const scheme of ["light", "dark"] as const) {
      asked = [];
      await page.emulateMedia({ colorScheme: scheme });
      const panel = await about(page, app, path);
      const box = panel.getByRole("group", { name: "Is there a newer Qixi?" });
      await expect(box.getByRole("button", { name: "Check now" })).toBeVisible();
      expect(asked).toEqual([]);
      await box.getByRole("button", { name: "Check now" }).click();
      await expect(box.getByRole("status")).toContainText(RELEASE ? `There is a newer Qixi: 9.0.0-beta.2 (2027-01-05). This one is ${RELEASE}.` : "The newest release is Qixi 9.0.0-beta.2 (2027-01-05).");
      expect(asked).toHaveLength(1);
      await expect(box.getByRole("link", { name: "Open the release page" })).toHaveAttribute("href", /^https:\/\/github\.com\/[^/]+\/qixi\/releases\/tag\/v9\.0\.0-beta\.2$/);
      await panel.screenshot({ path: `${SHOTS}/${app === "Zhinü" ? "zhinu" : "niulang"}-newer-${scheme}.png` });
      if (scheme === "dark") {
        limited = true;
        await box.getByRole("button", { name: "Check now" }).click();
        await expect(box.getByRole("status")).toContainText("GitHub has answered as many questions from this network as it allows for now. Try again in 10 minutes");
        await stop();
        await box.getByRole("button", { name: "Check now" }).click();
        await expect(box.getByRole("status")).toContainText("Couldn't reach GitHub.");
        await expect(box.getByRole("link", { name: "Open the release page" })).toHaveAttribute("href", /\/releases$/);
      }
    }
    expect(outside).toEqual([]);
  });
}
