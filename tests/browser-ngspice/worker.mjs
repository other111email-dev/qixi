// A worker that runs decks one after the other (Q0096, a test).
import { load, run } from "./run.mjs";
let lib;
onmessage = async ({ data }) => {
  const t0 = performance.now();
  try {
    if (data.module) lib = { module: data.module, make: (await import(new URL("ngspice.mjs", data.base).href)).default };
    else lib ??= await load(data.base);
    const r = data.deck ? await run(lib, data.deck) : {};
    postMessage({ id: data.id, r: { ...r, raw: data.keep ? r.raw : undefined, ok: !!r.raw, ms: performance.now() - t0 } });
  } catch (e) { postMessage({ id: data.id, r: { ok: false, failed: String(e?.stack ?? e) } }); }
};
