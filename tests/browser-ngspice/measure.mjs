// ngspice in this computer's Firefox and Chromium against ngspice as a program (Q0096, a test).
//   NGSPICE_HOME=<one of Qixi's copies> node measure.mjs <folder with ngspice.wasm> [port 5410] [times 5]
// Run with the test's own Playwright browsers; the program and the browser take turns, so what else goes on hits both.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { loadavg, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { compare } from "./run.mjs";
const here = import.meta.dirname, built = resolve(process.argv[2]), port = Number(process.argv[3] ?? 5410), times = Number(process.argv[4] ?? 5), home = process.env.NGSPICE_HOME;
const { chromium, firefox } = createRequire(join(here, "../e2e/package.json"))("@playwright/test");
const wasm = readFileSync(join(built, "ngspice.wasm")), js = readFileSync(join(built, "ngspice.mjs"));
const mb = (n) => (n / 1e6).toFixed(2);
console.log(`${readFileSync(join(built, "built-with.txt"), "utf8").trim().replace("\n", "; ")}\ndownload: wasm ${mb(wasm.length)} MB (gzip ${mb(gzipSync(wasm).length)}, brotli ${mb(brotliCompressSync(wasm).length)}), its JavaScript ${mb(js.length)} MB (gzip ${mb(gzipSync(js).length)})`);
const file = (p) => (p.startsWith("/built/") ? join(built, p.slice(7)) : join(here, p.slice(1)));
const server = createServer((q, s) => {
  const p = new URL(q.url, "http://x").pathname;
  if (p === "/") return void s.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>test</title>");
  if (!/^\/(built\/ngspice\.(wasm|mjs)|run\.mjs|worker\.mjs)$/.test(p)) return void s.writeHead(404).end();
  s.writeHead(200, { "content-type": p.endsWith(".wasm") ? "application/wasm" : "text/javascript" }).end(readFileSync(file(p)));
}).listen(port, "127.0.0.1");
const decks = Object.fromEntries(readdirSync(join(here, "decks")).map((f) => [f.replace(".cir", ""), readFileSync(join(here, "decks", f), "utf8")]));
const libs = join(home, "lib/ngspice"), spin = mkdtempSync(join(tmpdir(), "ngspice-spinit-"));
writeFileSync(join(spin, "spinit"), `* test\nalias exit quit\n${readdirSync(libs).filter((f) => f.endsWith(".cm")).map((f) => `codemodel ${join(libs, f)}`).join("\n")}\n`);
const native = (deck) => {
  const dir = mkdtempSync(join(tmpdir(), "ngspice-native-"));
  writeFileSync(join(dir, "deck.cir"), deck);
  const t0 = performance.now();
  try { execFileSync(join(home, "bin/ngspice"), ["-b", "deck.cir"], { cwd: dir, env: { ...process.env, SPICE_SCRIPTS: spin }, stdio: "ignore" }); } catch { /* its .control quits */ }
  const ms = performance.now() - t0;
  return { ms, raw: readFileSync(join(dir, "out.raw"), "utf8") };
};
const mid = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)], span = (a) => `${Math.round(mid(a))} (${Math.round(Math.min(...a))}–${Math.round(Math.max(...a))})`;
const inPage = (page, deck, keep) => page.evaluate(async ({ deck, keep, port }) => {
  const m = await import("/run.mjs"), t0 = performance.now();
  globalThis.lib ??= await m.load(`http://127.0.0.1:${port}/built/`);
  const r = await m.run(globalThis.lib, deck);
  return { ...r, raw: keep ? r.raw : undefined, ok: !!r.raw, ms: performance.now() - t0, fetchMs: globalThis.lib.fetchMs, compileMs: globalThis.lib.compileMs };
}, { deck, keep, port });
const sweep = (page, points, workers) => page.evaluate(async ({ points, workers, port }) => {
  const base = `http://127.0.0.1:${port}/built/`, module = await WebAssembly.compile(await (await fetch(base + "ngspice.wasm")).arrayBuffer());
  const t0 = performance.now(); let next = 0, bad = 0, why;
  await Promise.all(Array.from({ length: workers }, () => new Promise((ok) => {
    const w = new Worker("/worker.mjs", { type: "module" });
    const go = () => { if (next >= points.length) { w.terminate(); ok(); return; } w.postMessage({ id: next, module, base, deck: points[next++] }); };
    w.onmessage = ({ data }) => { if (!data.r.ok) (bad++, why ??= data.r.failed ?? data.r.log); go(); };
    go();
  })));
  return { ms: performance.now() - t0, bad, why };
}, { points, workers, port });
const points = Array.from({ length: 100 }, (_, i) => decks["sweep-point"].replace("@R@", `${100 * (i + 1)}`));
try {
  for (const [name, type] of [["Chromium", chromium], ["Firefox", firefox]]) {
    const browser = await type.launch(), page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    console.log(`\n${name} ${browser.version()}, load ${loadavg()[0].toFixed(1)}`);
    for (const [d, text] of Object.entries(decks).filter(([d]) => d !== "sweep-point")) {
      const n = [], w = [], start = []; let first, last, cmp;
      for (let i = 0; i < times; i++) {
        const a = native(text); n.push(a.ms);
        last = await inPage(page, text, i === 0); if (!last.ok) { console.log(`${d}: NO RESULT ${last.failed ?? last.log?.slice(-600)}`); break; }
        first ??= last; w.push(last.startMs + last.runMs); start.push(last.startMs);
        if (i === 0) cmp = compare(a.raw, last.raw);
      }
      if (w.length) console.log(`${d.padEnd(10)} program ${span(n)} ms | browser ${span(w)} ms, of it start ${span(start)} | × ${(mid(w) / mid(n)).toFixed(1)} | ${last.memoryMb.toFixed(0)} MB | points ${cmp.points.join(" / ")}, apart ${cmp.worst.toExponential(1)} of the swing | first in the page: fetch ${Math.round(first.fetchMs)}, compile ${Math.round(first.compileMs)} ms`);
    }
    for (const workers of [1, 3]) { const r = await sweep(page, points, workers); console.log(`sweep of 100, ${workers} worker${workers > 1 ? "s" : ""}: ${Math.round(r.ms)} ms${r.bad ? `, ${r.bad} FAILED ${r.why?.slice(-300)}` : ""}`); }
    if (name === "Chromium") {
      // A phone's speed, as Chromium's own tools slow a page down: Lighthouse uses 4 for a mid-range phone.
      const cdp = await page.context().newCDPSession(page);
      for (const rate of [4, 6]) {
        await cdp.send("Emulation.setCPUThrottlingRate", { rate });
        const o = [];
        for (const d of Object.keys(decks).filter((d) => d !== "sweep-point" && d !== "rc-long")) { const r = await inPage(page, decks[d], false); o.push(`${d} ${Math.round(r.startMs + r.runMs)} ms`); }
        console.log(`${rate} times slower: ${o.join(", ")}`);
      }
    }
    await browser.close();
  }
  const t0 = performance.now(); for (const p of points) native(p); console.log(`\nprogram: sweep of 100, one after the other, no sandbox: ${Math.round(performance.now() - t0)} ms; load ${loadavg()[0].toFixed(1)}`);
} finally { server.close(); }
