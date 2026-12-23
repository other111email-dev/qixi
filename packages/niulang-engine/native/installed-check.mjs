// installed-check.mjs: Niulang's engine in an installed Qixi, with the native worker and without it (batch 41 o3).
// Run by the installed Qixi's own program as Node (ELECTRON_RUN_AS_NODE=1), so process.resourcesPath is the app's:
//   ELECTRON_RUN_AS_NODE=1 <app>/qixi <this file> <app>/resources/app/qixi native|wasm
// "native": the engine finds <resources>/occt-native, builds the bracket (a feature edit's build) and loads its STEP back
// (an item's STEP opened) on the native worker, with no WebAssembly worker started. "wasm": that folder is gone; the
// same calls are answered by the WebAssembly worker. scripts/setup-appimage-check.sh runs both when the AppImage
// carries the worker (a Linux build-setup.sh's default since batch 41 o5). The engine is made as the server makes it,
// with no mode (NIULANG_ENGINE unset: `auto`, the default since o5). Prints one line; exits 1 on any difference.
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const [tree, want] = process.argv.slice(2);
if (!tree || (want !== "native" && want !== "wasm")) {
  console.error("usage: installed-check.mjs <qixi tree> native|wasm");
  process.exit(2);
}
const fail = (m) => {
  console.error(`installed-check (${want}): ${m}`);
  process.exit(1);
};
const eng = await import(pathToFileURL(join(tree, "packages/niulang-engine/src/index.ts")).href);
const { JobRunner } = await import(pathToFileURL(join(tree, "packages/server/src/jobs.ts")).href);
const found = eng.nativeWorkerPath();
const packaged = eng.nativeWorkerPackaged();
if (want === "native" && found !== packaged) fail(`the engine found ${found ?? "no native worker"}, not the packaged ${packaged}`);
if (want === "wasm" && found) fail(`a native worker was found (${found}) though it was removed`);
const runner = new JobRunner();
if (process.env.NIULANG_ENGINE) fail(`NIULANG_ENGINE=${process.env.NIULANG_ENGINE} is set: this checks the default`);
const e = eng.routedEngine({ runner });
try {
  const t0 = performance.now();
  const b = await e.call("build", { steps: eng.bracketSteps() });
  const { step } = await e.call("exportStep", { shape: b.shape });
  const l = await e.call("load", { step });
  const m = await e.call("tessellate", { shape: l.shape, linearDeflection: 0.1 });
  const ms = Math.round(performance.now() - t0);
  const prefix = want === "native" ? /^n\d+$/ : /^s\d+$/;
  if (!prefix.test(b.shape) || !prefix.test(l.shape)) fail(`shapes ${b.shape}, ${l.shape}: not the ${want} worker's`);
  const by = (k) => e.answeredBy[k] ?? { native: 0, wasm: 0 };
  if (want === "native" && (by("build").wasm || by("load").wasm)) fail(`WebAssembly answered: ${JSON.stringify(e.answeredBy)}`);
  if (want === "native" && runner.workerInfo().some((w) => w.name === "engine:wasm" && w.pid)) fail("the WebAssembly worker was started");
  if (want === "wasm" && e.nativeOff() !== "not built") fail(`nativeOff: ${e.nativeOff()}`);
  if (!(m.faces.length > 0)) fail("no mesh faces");
  console.log(`installed-check (${want}): bracket built, STEP written and loaded back (${l.props.faces} faces, ${m.faces.length} meshed) by the ${want} worker in ${ms} ms${want === "native" ? ` (${found})` : ""}`);
} finally {
  e.close();
}
