// make-icons.mjs: Qixi's app icons made from an SVG at build time (batch 40 c3), with Electron's own renderer, so no
// new dependency. scripts/build-setup.sh runs it with the Electron it builds with:
//
//   <electron> [--no-sandbox] [--ozone-platform=headless] scripts/make-icons.mjs <icon.svg> <out dir>
//
// Writes into <out dir>: <n>x<n>.png for n = 16 … 1024 (electron-builder's Linux icon folder takes these names),
// icon.png (512), icon.ico (Windows: 16–256, each a PNG entry) and icon.icns (macOS: 16–1024, PNG entries).
//
// Why Electron and not ImageMagick: ImageMagick 6's own SVG renderer (what this machine has) drops the icon's text
// (织, a CJK glyph from the system's fonts) and its opacity; Chromium draws the SVG as a browser does. The SVG is drawn
// on a canvas at each size (an SVG image is rasterised at the size it's drawn), so every size is sharp and the
// transparent corners stay transparent. A <text> whose glyphs no font here has stops it (exit 3), so no icon carries a
// box. Plain JavaScript (not TypeScript): Electron runs it as it is.
import { app, BrowserWindow } from "electron";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
// icns types holding PNG data (macOS 10.7 and later): type → pixel size.
const ICNS_TYPES = [["icp4", 16], ["icp5", 32], ["icp6", 64], ["ic07", 128], ["ic08", 256], ["ic09", 512], ["ic10", 1024], ["ic11", 32], ["ic12", 64], ["ic13", 256], ["ic14", 512]];

const args = process.argv.slice(process.defaultApp ? 2 : 1).filter((a) => !a.startsWith("--"));
const [svgPath, outDir] = args.slice(-2);
if (!svgPath || !outDir || !svgPath.endsWith(".svg")) {
  console.error("make-icons: usage: electron scripts/make-icons.mjs <icon.svg> <out dir>");
  process.exit(2);
}

/** A Windows .ico holding PNG entries (Vista and later read them): ICONDIR, one ICONDIRENTRY each, then the PNGs. */
export function icoOf(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e); head.writeUInt8(size >= 256 ? 0 : size, e + 1); // 0 means 256
    head.writeUInt8(0, e + 2); head.writeUInt8(0, e + 3);
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p.data)]);
}

/** A macOS .icns: "icns" + total length, then each entry as type + length (8 + data) + PNG data, big-endian. */
export function icnsOf(entries) {
  const parts = entries.map(({ type, data }) => {
    const h = Buffer.alloc(8);
    h.write(type, 0, "ascii"); h.writeUInt32BE(8 + data.length, 4);
    return Buffer.concat([h, data]);
  });
  const head = Buffer.alloc(8);
  head.write("icns", 0, "ascii"); head.writeUInt32BE(8 + parts.reduce((n, p) => n + p.length, 0), 4);
  return Buffer.concat([head, ...parts]);
}

const isPng = (b) => b.length > 24 && b.readUInt32BE(0) === 0x89504e47;
const pngSize = (b) => [b.readUInt32BE(16), b.readUInt32BE(20)];

async function render() {
  const svg = readFileSync(svgPath);
  const win = new BrowserWindow({ show: false, width: 64, height: 64, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await win.loadURL("data:text/html;charset=utf-8,<!doctype html><meta charset=utf-8><body></body>");
  const src = `data:image/svg+xml;base64,${svg.toString("base64")}`;
  // In the page: load the SVG, wait for its fonts, draw it at each size, return each as a PNG data URL.
  const urls = await win.webContents.executeJavaScript(`(async () => {
    const img = new Image();
    img.src = ${JSON.stringify(src)};
    await img.decode();
    await document.fonts.ready;
    // Every <text> of the SVG must have its glyphs on this machine: drawn in its fonts, it must differ from a character
    // no font has (a box or nothing), else the icon would carry that box (a build machine without CJK fonts).
    const draw = (t, family) => {
      const c = document.createElement("canvas");
      c.width = 96 * Math.max(1, [...t].length); c.height = 96;
      const g = c.getContext("2d");
      g.font = "68px " + family;
      g.fillText(t, 4, 76);
      return c.toDataURL();
    };
    const doc = new DOMParser().parseFromString(${JSON.stringify(svg.toString("utf8"))}, "image/svg+xml");
    for (const el of doc.querySelectorAll("text")) {
      const t = (el.textContent || "").trim();
      if (!t) continue;
      const family = el.getAttribute("font-family") || "serif";
      if (draw(t, family) === draw("\u{10FFFD}".repeat([...t].length), family)) return { missing: t };
    }
    const out = {};
    for (const n of ${JSON.stringify(SIZES)}) {
      const c = document.createElement("canvas");
      c.width = n; c.height = n;
      const g = c.getContext("2d");
      g.imageSmoothingQuality = "high";
      g.drawImage(img, 0, 0, n, n);
      out[n] = c.toDataURL("image/png");
    }
    return out;
  })()`);
  win.destroy();
  if (urls.missing) throw Object.assign(new Error(`no font on this machine has "${urls.missing}" (the icon's text); install one (Linux: fonts-noto-cjk) or the icon would show a box`), { code: 3 });
  const pngs = new Map();
  for (const n of SIZES) {
    const data = Buffer.from(String(urls[n]).replace(/^data:image\/png;base64,/, ""), "base64");
    const [w, h] = isPng(data) ? pngSize(data) : [0, 0];
    if (w !== n || h !== n) throw new Error(`the ${n} px render came out ${w}×${h}`);
    pngs.set(n, data);
  }
  return pngs;
}

app.disableHardwareAcceleration();
// A renderer that never answers (a CI runner's display, a GPU stall) must not hang the build: build-setup.sh then
// warns and keeps Electron's icon, as for any other failure (batch 40 rf).
setTimeout(() => { console.error("make-icons: no icon after 120 s; giving up"); app.exit(1); }, 120_000).unref();
app.whenReady().then(async () => {
  try {
    const pngs = await render();
    mkdirSync(outDir, { recursive: true });
    for (const [n, data] of pngs) writeFileSync(join(outDir, `${n}x${n}.png`), data);
    writeFileSync(join(outDir, "icon.png"), pngs.get(512));
    writeFileSync(join(outDir, "icon.ico"), icoOf(ICO_SIZES.map((size) => ({ size, data: pngs.get(size) }))));
    writeFileSync(join(outDir, "icon.icns"), icnsOf(ICNS_TYPES.map(([type, size]) => ({ type, data: pngs.get(size) }))));
    console.log(`make-icons: ${SIZES.length} PNGs, icon.ico, icon.icns in ${outDir}`);
    app.exit(0);
  } catch (e) {
    console.error(`make-icons: ${e instanceof Error ? e.message : e}`);
    app.exit(e?.code === 3 ? 3 : 1);
  }
});
