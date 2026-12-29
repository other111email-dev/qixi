/**
 * "Report a problem" (batch 43 a4) in Zhinü's and Niulang's About and in find a command: the text shows first, with the
 * last error cleaned of a path, a cell's name and a person's name; what the person changes is what the form gets.
 * GitHub's form is never opened: only the link's address is read, and everything outside this computer is refused.
 */
import { expect, type Page, test } from "@playwright/test";
import { RELEASE } from "./release.ts";

const SHOTS = "shots/batch-43/a4-shots";
const PATHS = [["Zhinü", "/"], ["Niulang", "/niulang/"]] as const;
let outside: string[] = [];

test.beforeEach(async ({ context }) => {
  outside = [];
  await context.route((u) => !/^(localhost|127\.0\.0\.1)$/.test(u.hostname), (r) => { outside.push(r.request().url()); return r.abort(); });
});
test.afterEach(async ({ page, context }) => {
  await page.evaluate(() => sessionStorage.removeItem("qixi.last-error")).catch(() => undefined);
  await context.unrouteAll({ behavior: "ignoreErrors" });
  await page.emulateMedia({ colorScheme: null });
});

async function ready(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
}

for (const [app, path] of PATHS) {
  test(`Report a problem in ${app}: the text first, then the form's address`, async ({ page, context }) => {
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await ready(page, path);
      // An error nobody caught, as a bug would throw it; the page is reloaded after, as a person would.
      await page.evaluate(() => {
        setTimeout(() => { throw new TypeError("Can't draw ecc83-enclosure from /home/someone/My Designs/ecc83/views/3d/3d.jsonl"); });
      });
      await expect.poll(() => page.evaluate(() => sessionStorage.getItem("qixi.last-error"))).toContain("ecc83-enclosure");
      await ready(page, path);
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      const panel = page.getByLabel("Qixi settings", { exact: true });
      await panel.getByRole("tab", { name: /^About/ }).click();
      const box = panel.getByRole("group", { name: "Report a problem" });
      await box.getByRole("button", { name: "Report a problem" }).click();
      const error = box.getByLabel("Last error");
      await expect(error).toHaveValue(/^TypeError: Can't draw \[name\] from \[path\]/);
      await expect(error).not.toHaveValue(/someone|ecc83|My Designs/);
      await expect(box).toContainText(RELEASE ?? "from source, no release version");
      await expect(box).toContainText(/Linux \(.+\), \S+, Chrome \d+/);
      await panel.screenshot({ path: `${SHOTS}/${app === "Zhinü" ? "zhinu" : "niulang"}-report-${scheme}.png` });
      // What the person leaves in the box is what the form gets.
      await error.fill("Only this & that");
      const link = box.getByRole("link", { name: "Open GitHub's bug form with this" });
      const u = new URL((await link.getAttribute("href"))!);
      expect(u.origin + u.pathname).toMatch(/^https:\/\/github\.com\/[^/]+\/qixi\/issues\/new$/);
      expect(u.searchParams.get("template")).toBe("bug.yml");
      expect(u.searchParams.get("app")).toContain(app === "Niulang" ? "3D" : "Schematics");
      expect(u.searchParams.get("logs")).toBe("Only this & that");
      expect(u.searchParams.get("system")).toMatch(/^Linux \(/);
      await error.fill("");
      await expect(link).not.toHaveAttribute("href", /logs=/);
    }
    expect(outside).toEqual([]);
    expect(context.pages()).toHaveLength(1);
  });

  test(`find a command in ${app} opens the report`, async ({ page }) => {
    await ready(page, path);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press("Shift+?");
    const find = page.getByRole("dialog", { name: "Hotkeys" });
    await find.getByLabel("Type what you want").fill("report a problem");
    await find.getByRole("option").filter({ hasText: "Report a problem" }).first().click();
    await expect(page.getByLabel("Qixi settings", { exact: true }).getByRole("group", { name: "Report a problem" }).getByLabel("Last error")).toBeVisible();
    expect(outside).toEqual([]);
  });
}
