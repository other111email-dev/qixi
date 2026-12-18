/**
 * What holds the server's main thread while Niulang draws (batch 34 e1, t4). Ben, 2026-12-12: "perhaps because i was
 * having niulang do a 2d drawing, but the slowness still worth checking". On a throwaway knowledge base (the floss
 * pick and the cube pyramid, as drawing.test.ts), it runs a build, drawing create / get / dimension / export (SVG,
 * PDF, DXF) through the same handlers the server uses, while it asks the Open… dialog's `files.browse` (This
 * computer, the home folder) every 50 ms and watches the event loop. Prints, per step, its wall time, the longest
 * stall of the main thread and the slowest `files.browse` answer, and which main-thread work was the long stall.
 *
 *   node packages/kb-niulang/src/browse-wait.ts [--json out.json] [--profile dir]
 *
 * Nothing outside the temporary folder is written; the home folder is only listed (as the dialog does).
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { serverEngine } from "@niulang/engine";
import { newKbFiles } from "@zhinu/kb";
import { openDialogHandlers } from "@zhinu/server/open-dialog-host";
import { makeHandlers } from "./handlers.ts";

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const repo = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const by = "Ben";

process.env.ZHINU_CONFIG_DIR ??= mkdtempSync(join(tmpdir(), "niulang-wait-cfg-"));
const dir = mkdtempSync(join(tmpdir(), "niulang-wait-"));
for (const [p, t] of Object.entries(newKbFiles("Browse wait"))) {
  mkdirSync(join(dir, p, ".."), { recursive: true });
  writeFileSync(join(dir, p), t);
}
cpSync(join(repo, "fixtures/niulang/floss-pick"), join(dir, "projects/floss-pick/floss-pick"), { recursive: true });
const h = makeHandlers(dir, { writerKind: "human" });
const files = openDialogHandlers({ kb: () => dir } as never);
const person = { actor: { kind: "human" } } as never;

/** The longest gap between 5 ms ticks: how long a request arriving then would wait for the main thread. */
let lastTick = performance.now();
let worstGap = 0;
const tick = setInterval(() => {
  const now = performance.now();
  worstGap = Math.max(worstGap, now - lastTick - 5);
  lastTick = now;
}, 5);
const hist = monitorEventLoopDelay({ resolution: 5 });
hist.enable();

/** files.browse every 50 ms, timed from when it was due (so a held loop counts) to its answer. */
let worstBrowse = 0;
let browses = 0;
let browsing = true;
async function browseLoop() {
  while (browsing) {
    const due = performance.now();
    await new Promise((r) => setTimeout(r, 50));
    const asked = due + 50;
    await Promise.resolve(files["files.browse"]!({ place: "computer" } as never, person));
    worstBrowse = Math.max(worstBrowse, performance.now() - asked);
    browses++;
  }
}

const rows: { step: string; ms: number; worstStallMs: number; worstBrowseMs: number; browses: number }[] = [];
async function step(name: string, f: () => Promise<unknown>) {
  worstGap = 0;
  worstBrowse = 0;
  browses = 0;
  lastTick = performance.now();
  const t0 = performance.now();
  await f();
  // Let the browse loop answer once more after the step.
  await new Promise((r) => setTimeout(r, 120));
  const row = { step: name, ms: Math.round(performance.now() - t0), worstStallMs: Math.round(worstGap), worstBrowseMs: Math.round(worstBrowse), browses };
  rows.push(row);
  console.log(`${row.step.padEnd(34)} ${String(row.ms).padStart(7)} ms   main thread held up to ${String(row.worstStallMs).padStart(5)} ms   files.browse up to ${String(row.worstBrowseMs).padStart(5)} ms (${row.browses} asked)`);
}

/** Time one call's synchronous main-thread parts by wrapping a function: used with --profile for the long ones. */
const loop = browseLoop();
try {
  await step("engine warm start", () => serverEngine().call("info", {} as never));
  await step("body.recompute floss pick", () => h["body.recompute"]({ body: "floss-pick-body", by }));
  await step("drawing.create floss pick", () => h["drawing.create"]({ item: "floss-pick", by }));
  await step("drawing.get floss pick", () => h["drawing.get"]({ drawing: "drawing-floss-pick" }));
  await step("drawing.get hidden lines off", () => h["drawing.get"]({ drawing: "drawing-floss-pick", hidden: false }));
  await step("drawing.dimension by refs", () => h["drawing.dimension"]({ drawing: "drawing-floss-pick", view: "front", type: "linear", a: { ref: "ref-floss-pick-pad-1-start" }, b: { ref: "ref-floss-pick-pad-1-end" }, by }));
  await step("drawing.export svg", () => h["drawing.export"]({ drawing: "drawing-floss-pick", format: "svg", by }));
  await step("drawing.export dxf", () => h["drawing.export"]({ drawing: "drawing-floss-pick", format: "dxf", by }));
  await step("drawing.export pdf", () => h["drawing.export"]({ drawing: "drawing-floss-pick", format: "pdf", by }));
  await step("feature.edit (rebuild) floss pick", () => h["feature.edit"]({ feature: "floss-pick-pad-1", set: { length: 4 }, by }));
  await step("drawing.get after the change", () => h["drawing.get"]({ drawing: "drawing-floss-pick" }));
  const stepFile = readFileSync(join(repo, "fixtures/niulang/cube-pyramid-line/cube-pyramid-body.step"));
  let item = "";
  await step("step.import cube pyramid", async () => { item = (await h["step.import"]({ title: "Cube pyramid", file: "cube-pyramid-body.step", data: stepFile.toString("base64"), by })).item; });
  await step("drawing.create cube pyramid", () => h["drawing.create"]({ item, by }));
  await step("drawing.export pdf cube pyramid", async () => h["drawing.export"]({ drawing: (await h["drawing.list"]({ item }))[0]!.id, format: "pdf", by }));
} finally {
  browsing = false;
  await loop;
  clearInterval(tick);
  hist.disable();
  console.log(`event loop delay over the run: p50 ${(hist.percentile(50) / 1e6).toFixed(1)} ms, p99 ${(hist.percentile(99) / 1e6).toFixed(1)} ms, max ${(hist.max / 1e6).toFixed(0)} ms`);
  const out = opt("--json");
  if (out) writeFileSync(out, JSON.stringify(rows, null, 2));
  serverEngine().close();
  rmSync(dir, { recursive: true, force: true });
}
