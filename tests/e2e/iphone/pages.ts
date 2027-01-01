/**
 * Qixi's pages at iPhone sizes in Playwright's WebKit, the engine's open build for Linux (Q0310): how a tester with an iPhone
 * uses Qixi today. For .github/workflows/iphone.yml; needs the built pages and the name qixi.test led to this machine.
 *
 *   node tests/e2e/iphone/pages.ts <folder for pictures>
 *
 * It isn't Safari: it has no notch, no home bar, no keyboard, no home screen and no notifications of an iPhone. The simulator
 * (app.ts) has the first four; the rest needs a real one. The keyboard here is made up, by the page's own measure of it.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { devices, type Page, webkit } from "@playwright/test";
import { GOOGLE_APP, standInServices } from "../../../packages/server/src/access/stand-in-services.ts";
import { behindProxy } from "../qixi/behind-proxy.ts";
import { runTmp } from "../run-tmp.ts";
import { pageWidth } from "../page-width.ts";

const shots = process.argv[2]!, PORT = 7453;
mkdirSync(shots, { recursive: true });
runTmp();
const there = await standInServices();
const q = await behindProxy(PORT, { B51_ENDPOINTS: JSON.stringify(there.endpoints) }, "tests/e2e/qixi/sign-in-with-server.ts");
q.people(["sign-in-with", "google"], `${GOOGLE_APP.id}\n${GOOGLE_APP.secret}\n`);
const browser = await webkit.launch();
const failures: string[] = [];
const same = (what: string, is: unknown, want: unknown) => {
  if (JSON.stringify(is) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(is)}, not ${JSON.stringify(want)}`);
};
/** What is wider than the page, or a button, link or field in sight that isn't whole on it. */
const odd = async (p: Page, within: string) => ({ wide: await pageWidth(p) - await p.evaluate(() => innerWidth), ...(await p.evaluate((within) => ({
  cut: [...document.querySelectorAll<HTMLElement>(within)].filter((e) => e.checkVisibility() && e.offsetWidth).filter((e) => { const r = e.getBoundingClientRect(); return r.left < -0.5 || r.right > innerWidth + 0.5; }).map((e) => (e.textContent || e.getAttribute("aria-label") || e.tagName).trim().slice(0, 40)),
  // Safari zooms the page into a field with smaller letters.
  small: [...document.querySelectorAll<HTMLElement>("input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file]), textarea, select")].filter((e) => e.checkVisibility() && e.offsetWidth && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.getAttribute("aria-label") || e.className || e.tagName),
}), within)) });

for (const name of ["iPhone SE (3rd gen)", "iPhone 15", "iPhone 15 landscape", "iPhone 15 Pro Max"]) {
  const { defaultBrowserType: _, ...as } = devices[name]!;
  const context = await browser.newContext({ ...as, ignoreHTTPSErrors: true }), p = await context.newPage();
  p.setDefaultTimeout(60_000);
  const errors: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const shot = (what: string) => p.screenshot({ path: join(shots, `${name.replace(/\W+/g, "-")}-${what}.png`) });
  const check = async (what: string, run: () => Promise<void>) => {
    try {
      await run();
      console.log(`ok    ${name}: ${what}`);
    } catch (e) {
      failures.push(`${name}: ${what}`);
      console.log(`FAILS ${name}: ${what}: ${(e as Error).message}`);
      await shot(`failed-${what.replace(/\W+/g, "-").slice(0, 40)}`).catch(() => undefined);
    }
  };
  await check("the sign-in page, and how to get the app: sign in first", async () => {
    await p.goto(q.base);
    await p.getByRole("heading", { name: "Sign in to Qixi" }).waitFor();
    const app = await p.locator("#app").innerText();
    if (!/Tap Share.*Add to Home Screen.*Sign in here first/s.test(app)) throw new Error(`it says: ${app}`);
    same("what doesn't fit", await odd(p, "main button, main a, main input"), { wide: 0, cut: [], small: [] });
    await shot("sign-in");
  });
  await check("one window after signing in, and nothing beside the page", async () => {
    await p.goto(q.invite("Mei", "editor"));
    await p.getByRole("button", { name: "Sign in as Mei" }).tap();
    await p.locator(".phone-foot").waitFor({ timeout: 120_000 });
    await p.waitForTimeout(3000);
    await shot("window");
    same("what doesn't fit", await odd(p, ".phone-tools button, .phone-foot .chat-box button, .phone-to"), { wide: 0, cut: [], small: [] });
    same("windows in sight", await p.evaluate(() => [...document.querySelectorAll<HTMLElement>(".dv-groupview")].filter((e) => e.checkVisibility() && e.offsetWidth > 1 && e.offsetHeight > 1).length <= 1), true);
  });
  await check("the message box goes above a keyboard", async () => {
    const box = p.getByRole("textbox", { name: "Message" }).filter({ visible: true });
    await box.tap();
    const left = await p.evaluate(() => {
      const v = visualViewport!, h = Math.round(innerHeight * 0.55);
      Object.defineProperty(v, "height", { configurable: true, get: () => h });
      v.dispatchEvent(new Event("resize"));
      return h;
    });
    await p.waitForTimeout(500);
    const b = (await box.boundingBox())!;
    await shot("keyboard");
    if (b.y < 0 || b.y + b.height > left + 1) throw new Error(`the box is at ${Math.round(b.y)} to ${Math.round(b.y + b.height)}, and ${left} are free`);
  });
  await check("no error of the page's own", async () => same("errors", errors, []));
  await context.close();
}
await browser.close();
there.close();
await q.stop();
console.log(failures.length ? `${failures.length} failed` : "all passed");
process.exit(failures.length ? 1 : 0);
