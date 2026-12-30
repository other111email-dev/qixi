/**
 * Every icon of Qixi from its two drawings (Q0350): node scripts/make-logo.mjs, after a change in docs/logo/.
 *   qixi.svg: the whole square; qixi-small.svg: the moon and the gear, for the 40 pixels and less of a browser's tab.
 * Written, for one name and one icon (Q0097): Zhinü's and Niulang's public folders, the iPhone app's and the website's.
 * Android's app takes icon-maskable.png when it is built, Setup's icons come from icon.svg (make-icons.mjs).
 * Drawn by the browser of the browser tests (tests/e2e: npx playwright install chromium).
 */
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const { chromium } = createRequire(at("tests/e2e/package.json"))("@playwright/test");
const inner = (f) => readFileSync(at(`docs/logo/${f}`), "utf8").replace(/<!--[^]*?-->\n?/, "").replace(/^<svg[^>]*>\n?/, "").replace(/\n?<\/svg>\s*$/, "");
const art = inner("qixi.svg"), small = inner("qixi-small.svg"), GROUND = "#232863";
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${body}</svg>`;
// Rounded, with a little air around it, as the icon before it was.
const card = (body) => `<clipPath id="card"><rect x="16" y="16" width="480" height="480" rx="104"/></clipPath><g clip-path="url(#card)"><g transform="translate(16 16) scale(.9375)">${body}</g></g>`;
const rounded = svg(card(art));
// Phones cut their own shape out of it: what matters stays inside the middle circle, four fifths wide.
const maskable = svg(`<rect width="512" height="512" fill="${GROUND}"/><g transform="translate(35.8 28) scale(.86)">${art}</g>`);
const tab = svg(`\n<style>.small{display:none}@media (max-width:40px){.small{display:inline}.whole{display:none}}</style>\n${card(`<g class="whole">${art}</g><g class="small">${small}</g>`)}\n`) + "\n";

const browser = await chromium.launch();
const page = await browser.newPage();
async function png(drawing, size, see) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${drawing}`);
  return page.screenshot({ omitBackground: see });
}
for (const dir of ["apps/zhinu/web/public", "apps/niulang/public"]) {
  writeFileSync(at(`${dir}/icon.svg`), tab);
  for (const [name, drawing, size, see] of [["icon-192", rounded, 192, true], ["icon-512", rounded, 512, true], ["icon-maskable", maskable, 512, false], ["icon-apple", svg(art), 180, false]])
    writeFileSync(at(`${dir}/${name}.png`), await png(drawing, size, see));
}
writeFileSync(at("apps/iphone/src/Assets.xcassets/AppIcon.appiconset/icon.png"), await png(svg(art), 1024, false));
writeFileSync(at("site/src/art/icon.png"), await png(rounded, 96, true));
await browser.close();
