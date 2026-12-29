/**
 * What a server's top bar has (batch 51 item 11, Q0098): Layout and Lab for everyone; the owner's Lab says that the
 * instruments are the server's, everybody else's has only the scopes people share from their own desks (Q0116). A server behind a proxy (behind-proxy.ts), with the add-ons a new one starts with;
 * from a source checkout they have to be named. It needs the built pages, as b43-s2-server.spec.ts.
 */
import { INSTALLED_FEATURES } from "../../../packages/server/src/features.ts";
import { expect, type Page, test } from "@playwright/test";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 2;
const SHOTS = process.env.QIXI_SHOTS ?? "shots/batch-51-a";
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");
let q: ServerBehindProxy | undefined;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  q = await serverBehindProxy(PORT, { ZHINU_FEATURES: INSTALLED_FEATURES.join(",") });
});
test.afterAll(() => q?.stop());

async function signedIn(name: string, level: string): Promise<Page> {
  const page = await (await q!.browser.newContext({ viewport: { width: 1360, height: 820 }, ignoreHTTPSErrors: true })).newPage();
  await page.goto(q!.invite(name, level));
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  return page;
}
const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true }).first();

test("Layout and Lab for everyone, and the Lab says whose instruments these are", async () => {
  const ben = await signedIn("Ben", "owner");
  await expect(ben).toHaveTitle("Qixi");
  for (const b of ["Schematic", "Layout", "3D", "Simulate", "Lab"]) await expect(button(ben, b)).toBeVisible();
  await button(ben, "Lab").click();
  await expect(ben.getByTestId("bench-place")).toHaveText("Instruments at the Qixi server (qixi.test), not at this computer.");
  for (const colorScheme of ["light", "dark"] as const) {
    await ben.emulateMedia({ colorScheme });
    await ben.waitForTimeout(200);
    await ben.screenshot({ path: `${SHOTS}/lab-on-a-server-${colorScheme}.png` });
  }
  const mei = await signedIn("Mei", "editor");
  await expect(button(mei, "Layout")).toBeVisible();
  await expect(button(mei, "3D")).toBeVisible();
  await button(mei, "Lab").click();
  await expect(mei.getByRole("region", { name: "Scopes on people's desks" })).toContainText("This server's own instruments are the server admin's");
  await expect(mei.getByTestId("bench-place")).toHaveCount(0);
  await mei.screenshot({ path: `${SHOTS}/editor-bar.png` });
});
