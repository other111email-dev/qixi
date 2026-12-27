// One ngspice run in WebAssembly (Q0096, a test): for Node, a page and a worker. `load` once, then `run` as often as wanted:
// each run is a fresh ngspice, as each of Qixi's is a process of its own, but the compiled program is kept.
export async function load(base) {
  const t0 = performance.now();
  const node = typeof process !== "undefined" && process.versions?.node;
  const bytes = node ? await (await import("node:fs/promises")).readFile(new URL("ngspice.wasm", base)) : await (await fetch(new URL("ngspice.wasm", base))).arrayBuffer();
  const t1 = performance.now();
  const module = await WebAssembly.compile(bytes);
  const { default: make } = await import(new URL("ngspice.mjs", base).href);
  return { module, make, fetchMs: t1 - t0, compileMs: performance.now() - t1 };
}
export async function run({ module, make }, deck) {
  const t0 = performance.now(), log = [];
  let memory;
  const m = await make({
    noInitialRun: true, print: (l) => log.push(l), printErr: (l) => log.push(l),
    preRun: [(x) => { x.ENV.SPICE_SCRIPTS = "/s"; }],
    instantiateWasm(imports, done) {
      WebAssembly.instantiate(module, imports).then((i) => { memory = Object.values(i.exports).find((e) => e instanceof WebAssembly.Memory); done(i, module); });
      return {};
    },
  });
  m.FS.mkdir("/s");
  m.FS.writeFile("/s/spinit", "* Qixi's test\nalias exit quit\nset x11lineararcs\ncodemodel builtin\n");
  m.FS.mkdir("/run"); m.FS.chdir("/run");
  m.FS.writeFile("deck.cir", deck);
  const t1 = performance.now();
  let code;
  try { code = m.callMain(["-b", "deck.cir"]); } catch (e) { if (e?.name !== "ExitStatus") return { failed: String(e?.stack ?? e), log: log.join("\n") }; code = e.status; }
  const t2 = performance.now();
  const file = (n) => { try { return m.FS.readFile(n, { encoding: "utf8" }); } catch { return undefined; } };
  return { code, log: log.join("\n"), raw: file("out.raw"), vcd: file("digital.vcd"), startMs: t1 - t0, runMs: t2 - t1, memoryMb: (memory?.buffer.byteLength ?? 0) / 1e6 };
}
/** An ascii out.raw of real numbers: points, and each signal's values. */
export function read(raw) {
  const vars = Number(/No\. Variables:\s*(\d+)/.exec(raw)?.[1]), points = Number(/No\. Points:\s*(\d+)/.exec(raw)?.[1]);
  const names = [...raw.slice(0, raw.indexOf("Values:")).matchAll(/^\t\d+\t(\S+)\t/gm)].map((m) => m[1]);
  const v = raw.slice(raw.indexOf("Values:") + 7).trim().split(/\s+/).map(Number), y = names.map(() => new Float64Array(points));
  for (let p = 0; p < points; p++) for (let k = 0; k < vars; k++) y[k][p] = v[p * (vars + 1) + 1 + k];
  return { points, names, y };
}
/** How far two runs of one deck are apart: for each signal the largest difference, as a share of how far it swings. */
export function compare(a, b) {
  const A = read(a), B = read(b), out = { points: [A.points, B.points], worst: 0, at: "" };
  const at = (r, k, t) => { const x = r.y[0]; let lo = 0, hi = x.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (x[m] <= t) lo = m; else hi = m; } const f = x[hi] === x[lo] ? 0 : (t - x[lo]) / (x[hi] - x[lo]); return r.y[k][lo] + f * (r.y[k][hi] - r.y[k][lo]); };
  for (let k = 1; k < A.names.length; k++) {
    const j = B.names.indexOf(A.names[k]); if (j < 0) { out.missing = A.names[k]; continue; }
    let min = Infinity, max = -Infinity, d = 0;
    for (let p = 0; p < A.points; p++) { const v = A.y[k][p]; min = Math.min(min, v); max = Math.max(max, v); d = Math.max(d, Math.abs(v - at(B, j, A.y[0][p]))); }
    const share = max > min ? d / (max - min) : max ? d / Math.abs(max) : d;
    if (share > out.worst) (out.worst = share), (out.at = A.names[k]);
  }
  return out;
}
