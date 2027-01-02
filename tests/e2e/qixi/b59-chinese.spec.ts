/**
 * Qixi in Simplified Chinese (Qixi Q0560): both apps as a Chinese browser opens them, on a laptop and on a phone. Looked for on
 * each picture: a word squeezed to one character a line, a button's words cut off or over another button. English left
 * standing fails nothing (new words come before their Chinese): it is noted with the test. An English browser gets no dictionary. The words themselves no person has checked.
 * CHINESE_SHOTS=<dir> keeps the pictures.
 */
import { type Browser, type BrowserContextOptions, expect, type Page, test } from "@playwright/test";

const SHOTS = process.env.CHINESE_SHOTS;
// The 3D window without a graphics card.
test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
const SIZES: Record<string, BrowserContextOptions> = {
  laptop: { viewport: { width: 1366, height: 768 } },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
};
const APPS = { zhinu: "/?design=fixture%2Frc_filter", niulang: "/niulang/?item=ecc83-enclosure" };

/** What a person would see to be wrong. In the page: no import reaches here. */
function look() {
  const say = (e: Element) => `<${e.tagName.toLowerCase()} class="${e.getAttribute("class") ?? ""}"> ${(e.textContent ?? "").trim().slice(0, 40)}`;
  const seen = (e: Element) => {
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth || !e.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!top && (e.contains(top) || top.contains(e));
  };
  const stacked: string[] = [], cut: string[] = [], over: string[] = [], english = new Set<string>();
  const buttons = [...document.querySelectorAll("button, select, summary, [role=tab]")].filter(seen);
  for (const e of [...buttons, ...[...document.querySelectorAll("label, h1, h2, h3, h4, th, legend, .chip")].filter(seen)]) {
    const text = (e as HTMLElement).innerText?.replace(/\s+/g, "") ?? "";
    if (!/[\u4e00-\u9fff]/.test(text) || e.tagName === "SELECT") continue;
    // Each run of words by itself: as many lines as characters is one to a line.
    const texts = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    for (let n = texts.nextNode(); n; n = texts.nextNode()) {
      const words = (n.textContent ?? "").trim(), range = document.createRange();
      if (!/^[\u4e00-\u9fff]{2,}/.test(words)) continue;
      range.selectNodeContents(n);
      const lines = new Set([...range.getClientRects()].filter((r) => r.width > 1).map((r) => Math.round(r.top))).size;
      if (lines >= Math.min(words.length, 3) && lines > 1 && words.length < 12) stacked.push(say(e));
    }
    const css = getComputedStyle(e);
    if (e.tagName === "BUTTON" && e.scrollWidth > e.clientWidth + 2 && css.overflowX !== "visible" && css.textOverflow !== "ellipsis") cut.push(`${say(e)} (${e.scrollWidth} of ${e.clientWidth} px)`);
  }
  const plain = buttons.filter((b) => !b.querySelector("button"));
  for (const [i, a] of plain.entries()) for (const b of plain.slice(i + 1)) {
    if (a.contains(b) || b.contains(a) || a.parentElement !== b.parentElement) continue;
    const p = a.getBoundingClientRect(), q = b.getBoundingClientRect();
    const w = Math.min(p.right, q.right) - Math.max(p.left, q.left), h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
    if (w > 3 && h > 3) over.push(`${say(a)} / ${say(b)}`);
  }
  // Two English words in a row, outside what people wrote and what stays as it is.
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const e = n.parentElement, s = (n.textContent ?? "").trim();
    if (!e || /[\u4e00-\u9fff]/.test(s) || !/[A-Za-z]{2,} [a-z]{2,}/.test(s) || e.closest("script, style, code, kbd, pre, .cm-editor, .md, svg title") || !seen(e)) continue;
    english.add(`${s.slice(0, 80)}  <${e.tagName.toLowerCase()} class="${e.className}">`);
  }
  // And buttons of one English word. A key ("F") and a name (3D, BOM, AI, Qixi) stay.
  for (const b of buttons) {
    const s = b.tagName === "SELECT" ? "" : (b as HTMLElement).innerText.trim();
    if (/^[A-Z][a-z]+…?( [▾▸×])?$/.test(s) && !b.closest(".chat-row, [role=tree], [role=listbox]") && !/^(Zhinü|Niulang|Qixi|English|Enter|Esc|Shift|Space|Ctrl)$/.test(s)) english.add(say(b));
  }
  return { stacked, cut, over, english: [...english] };
}

async function open(browser: Browser, size: keyof typeof SIZES, url: string, locale = "zh-CN"): Promise<Page> {
  const context = await browser.newContext({ ...SIZES[size], locale });
  const page = await context.newPage();
  await page.goto(url);
  await expect(page.locator(".app, .nl-app").first()).toBeVisible({ timeout: 45_000 });
  return page;
}
/** Names and titles of the test's own cells, and of what stands in a library: somebody's words. */
const THEIRS = /ecc83|preamp|enclosure|bracket|standoff|tube|valve|inner (wall|face)|libview-name|Zhinü generic parts|Standard hardware \(built in\)/i;
async function good(page: Page, name: string) {
  // Windows load their code when first opened.
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll(".panel-empty, .lazy-loading, .muted, p, div")].filter((e) => !e.children.length && /^(加载中…|正在打开…)$/.test((e.textContent ?? "").trim()) && e.checkVisibility()).length), { timeout: 20_000 }).toBe(0);
  await expect(page.locator(".md-loading")).toHaveCount(0, { timeout: 20_000 });
  await page.waitForTimeout(300);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
  const r = await page.evaluate(look);
  for (const x of r.english) if (!THEIRS.test(x)) test.info().annotations.push({ type: "still English", description: `${name}: ${x}` });
  expect.soft({ stacked: r.stacked, cut: r.cut, over: r.over }, name).toEqual({ stacked: [], cut: [], over: [] });
}

for (const [app, url] of Object.entries(APPS)) {
  test(`${app} in Chinese on a laptop`, async ({ browser }) => {
    const page = await open(browser, "laptop", url);
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    await good(page, `${app}-laptop`);
    for (const b of ["文件", "仿真", "实验台", "波形图", "库", "对话"]) {
      const at = page.locator("header.bar").getByRole("button", { name: b, exact: true });
      if (!(await at.count())) continue;
      await at.first().click();
      await good(page, `${app}-laptop-${b}`);
    }
    await page.context().close();
  });
  test(`${app} in Chinese on a phone`, async ({ browser }) => {
    const page = await open(browser, "phone", url);
    await expect(page.locator(":root[data-phone]")).toHaveCount(1);
    await good(page, `${app}-phone`);
    const buttons = page.locator(".phone-tools > button, .phone-tools button[aria-haspopup]");
    for (let i = 0; i < (await buttons.count()); i++) {
      if (!(await buttons.nth(i).isVisible())) continue;
      await buttons.nth(i).tap();
      await good(page, `${app}-phone-menu${i}`);
      await page.keyboard.press("Escape");
    }
    await page.context().close();
  });
}

test("the choice is this device's: English, Chinese, and back; an English browser asks for no dictionary", async ({ browser }) => {
  const context = await browser.newContext({ ...SIZES.laptop, locale: "en-US" }), page = await context.newPage();
  const asked: string[] = [];
  page.on("request", (r) => void (/words-zh|qixi-words/.test(r.url()) && asked.push(r.url())));
  await page.goto(APPS.zhinu);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("header.bar").getByRole("button", { name: "Library", exact: true })).toBeVisible({ timeout: 45_000 });
  expect(asked).toEqual([]);
  await page.evaluate(() => localStorage.setItem("qixi.language", "zh-CN"));
  await page.reload();
  await expect(page.locator("header.bar").getByRole("button", { name: "库", exact: true })).toBeVisible({ timeout: 45_000 });
  // One choice for both apps.
  await page.goto(APPS.niulang);
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await context.close();
});

test("somebody whose browser is Chinese finds English without reading Chinese, and the way back", async ({ browser }) => {
  const page = await open(browser, "laptop", APPS.zhinu), menu = page.locator(".account-menu");
  await page.locator("button.account-button").click();
  await menu.getByRole("menuitem", { name: "English", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en", { timeout: 45_000 });
  await page.locator("button.account-button").click();
  await menu.getByRole("menuitem", { name: "简体中文", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN", { timeout: 45_000 });
  await page.context().close();
});
