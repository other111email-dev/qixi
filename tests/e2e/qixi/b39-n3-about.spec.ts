/**
 * About in both apps (batch 39 n3, THIRD-PARTY-NOTICES ACTIONs): Settings → About says "Qixi uses Open CASCADE
 * Technology (OCCT)" and lists the licence texts; its link opens the licence list and a text from this computer's
 * server, with nothing fetched from anywhere else. Screenshots light and dark. Changes nothing it must restore
 * (theme by emulated system setting only; the pages it opens are closed).
 */
import { expect, type Page, test } from "@playwright/test";

// Report shots go to the ignored tests/e2e/shots/ (batch 39 n4, Q0050), never into docs/; a report copies the ones it needs.
const SHOTS = "shots/batch-39/n3-shots";

/** Settings open at About; the panel. */
async function about(page: Page, app: "Zhinü" | "Niulang") {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const panel = page.getByLabel(`${app} settings`, { exact: true });
  await panel.getByRole("tab", { name: /^About/ }).click();
  return panel;
}

test("About in Zhinü and Niulang: the Open CASCADE notice and the licence list, offline", async ({ page, context }) => {
  // Anything not from this computer is refused (as offline) and remembered: the licence list must not need it.
  const outside: string[] = [];
  await context.route((u) => !/^(localhost|127\.0\.0\.1)$/.test(u.hostname), (r) => { outside.push(r.request().url()); return r.abort(); });
  try {
    for (const [app, path] of [["Zhinü", "/"], ["Niulang", "/niulang/"]] as const) {
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(path);
        await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
        await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
        const panel = await about(page, app);
        await expect(panel.locator(".about-occt")).toContainText("Qixi uses Open CASCADE Technology (OCCT).");
        const list = panel.getByRole("list", { name: "Licence texts" });
        await expect(list.getByRole("link", { name: "Open CASCADE exception to the LGPL-2.1" })).toBeVisible();
        await expect(list.getByRole("listitem")).toHaveCount(8);
        await panel.screenshot({ path: `${SHOTS}/${app === "Zhinü" ? "zhinu" : "niulang"}-about-${scheme}.png` });
      }
      // The link opens the list as a page of its own, then one text, both from this server and nothing else.
      outside.length = 0;
      const [listPage] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: "Open the licence list" }).click()]);
      try {
        await listPage.waitForLoadState();
        expect(new URL(listPage.url()).pathname).toBe("/api/licenses/page");
        await expect(listPage.getByRole("heading", { name: "Third-party licences" })).toBeVisible();
        await expect(listPage.getByText("Qixi uses Open CASCADE Technology (OCCT)")).toBeVisible();
        if (app === "Zhinü") {
          await listPage.emulateMedia({ colorScheme: "light" });
          await listPage.screenshot({ path: `${SHOTS}/licence-list-light.png` });
          await listPage.emulateMedia({ colorScheme: "dark" });
          await listPage.screenshot({ path: `${SHOTS}/licence-list-dark.png` });
        }
        await listPage.getByRole("link", { name: "SIL Open Font License 1.1 (KaTeX fonts)" }).click();
        await expect(listPage.locator("body")).toContainText("Khan Academy");
        await expect(listPage.locator("body")).toContainText("SIL OPEN FONT LICENSE Version 1.1");
        expect(outside).toEqual([]);
      } finally {
        await listPage.close();
      }
    }
  } finally {
    await context.unrouteAll({ behavior: "ignoreErrors" });
    await page.emulateMedia({ colorScheme: null });
  }
});
