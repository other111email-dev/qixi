/**
 * About in both apps (batch 39 n3, THIRD-PARTY-NOTICES ACTIONs; Qixi's own licence, batch 42 l1, Q0056): Settings →
 * About says Qixi is AGPL-3.0-or-later, opens the licence from this computer, says "Your designs are yours", links the
 * source (a link only, nothing fetched), says "Qixi uses Open CASCADE Technology (OCCT)" and lists the licence texts; its link opens the licence list and a text from this computer's
 * server, with nothing fetched from anywhere else. Screenshots light and dark. Changes nothing it must restore
 * (theme by emulated system setting only; the pages it opens are closed).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";

// Report shots go to the ignored tests/e2e/shots/ (batch 39 n4, Q0050), never into docs/; a report copies the ones it needs.
const SHOTS = "shots/batch-39/n3-shots";

/** What MuJoCo's WebAssembly file is built from besides MuJoCo; each has its licence in the text About opens. */
const MUJOCO_INSIDE = ["Qhull", "libccd", "tinyxml2", "lodepng", "tinyobjloader", "miniz", "MarchingCubeCpp"];

/** Every text of licenses/index.json is listed; licenses.test.ts holds that list to what is in the folder. */
const LICENCES = (JSON.parse(readFileSync(join(import.meta.dirname, "../../../licenses/index.json"), "utf8")) as { files: unknown[] }).files.length;

/** The licence texts of the libraries in the example Pico button's built program, each with words only its own text has. */
const PICO_PROGRAM = [
  ["Raspberry Pi Pico SDK, BSD-3-Clause", "Raspberry Pi (Trading) Ltd."],
  ["Mbed OS, CMSIS and Arm's RTX5, Apache License 2.0", "CMSIS-RTOS2 RTX5: Copyright (c) 2013-2021 Arm Limited"],
  ["newlib and libgloss licences (BSD-style, several)", "newlib subdirectory is a collection of software"],
] as const;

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
        await expect(list.getByRole("listitem")).toHaveCount(LICENCES);
        // What the built program of the example Pico button holds (batch 49 item 3): all three.
        for (const [name] of PICO_PROGRAM) await expect(list.getByRole("link", { name, exact: true })).toBeVisible();
        // MuJoCo, the engine of Niulang's Motion (Niulang 0258), with the libraries compiled into it.
        const mujoco = list.getByRole("listitem").filter({ has: page.getByRole("link", { name: /^MuJoCo \(Apache-2\.0\)/ }) });
        await expect(mujoco).toHaveCount(1);
        for (const inside of MUJOCO_INSIDE) await expect(mujoco.getByRole("link")).toContainText(inside);
        await expect(list.getByRole("link", { name: "Creative Commons CC0 1.0 Universal" })).toBeVisible();
        // Qixi's own licence (Q0056): the line, "your designs are yours", and the source link (from the server's one constant).
        const own = panel.getByLabel("Qixi's licence");
        await expect(own).toContainText("Qixi is free software under the GNU AGPL, version 3 or later.");
        await expect(own).toContainText("Your designs are yours.");
        const source = own.locator(".about-source a");
        await expect(source).toHaveAttribute("href", /^https:\/\/github\.com\/[^/]+\/qixi(\/tree\/v[0-9][0-9A-Za-z.+-]*)?$/);
        await expect(source).toHaveAttribute("target", "_blank");
        await panel.screenshot({ path: `${SHOTS}/${app === "Zhinü" ? "zhinu" : "niulang"}-about-${scheme}.png` });
      }
      // Qixi's licence opens from this server: the unmodified AGPL text, nothing from outside.
      outside.length = 0;
      const [licPage] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: "Read the licence" }).click()]);
      try {
        await licPage.waitForLoadState();
        expect(new URL(licPage.url()).pathname).toBe("/api/about/license");
        await expect(licPage.locator("body")).toContainText("GNU AFFERO GENERAL PUBLIC LICENSE");
        expect(outside).toEqual([]);
      } finally {
        await licPage.close();
      }
      // The link opens the list as a page of its own, then one text, both from this server and nothing else.
      outside.length = 0;
      const [listPage] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: "Open the licence list" }).click()]);
      try {
        await listPage.waitForLoadState();
        expect(new URL(listPage.url()).pathname).toBe("/api/licenses/page");
        await expect(listPage.getByRole("heading", { name: "Third-party licences" })).toBeVisible();
        await expect(listPage.getByText("Qixi uses Open CASCADE Technology (OCCT)")).toBeVisible();
        for (const [name, words] of PICO_PROGRAM) {
          const href = await listPage.getByRole("link", { name, exact: true }).first().getAttribute("href");
          expect(await (await listPage.request.get(new URL(href!, listPage.url()).href)).text(), name).toContain(words);
        }
        if (app === "Zhinü") {
          await listPage.emulateMedia({ colorScheme: "light" });
          await listPage.screenshot({ path: `${SHOTS}/licence-list-light.png` });
          await listPage.emulateMedia({ colorScheme: "dark" });
          await listPage.screenshot({ path: `${SHOTS}/licence-list-dark.png` });
        }
        await listPage.getByRole("link", { name: "SIL Open Font License 1.1 (KaTeX fonts)" }).click();
        await expect(listPage.locator("body")).toContainText("Khan Academy");
        await expect(listPage.locator("body")).toContainText("SIL OPEN FONT LICENSE Version 1.1");
        await listPage.goBack();
        await listPage.getByRole("link", { name: /^MuJoCo \(Apache-2\.0\)/ }).click();
        for (const text of ["Apache License", "Qhull, Copyright (c) 1993-2020", "Copyright (c)2010-2012 Daniel Fiser", "tinyxml2: zlib licence", "Copyright (c) 2005-2018 Lode Vandevenne", "Syoyo Fujita", "Rich Geldreich", ...MUJOCO_INSIDE])
          await expect(listPage.locator("body")).toContainText(text);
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
