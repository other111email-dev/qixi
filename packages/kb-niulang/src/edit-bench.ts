/**
 * A feature edit, again and again (batch 41 n3): `feature.edit` on one numeric field, alternating two values, in-process
 * over a knowledge base copy, with the process's CPU time per edit, the build's own stage timings (`timings.stages`),
 * and whole-knowledge-base reads. Load-independent numbers first (CPU ms, reads, opens), clock ms beside them. Says
 * whether edits get slower one after another (F9: 4.1 → 5.9 s over four edits before n3).
 *
 *   node packages/kb-niulang/src/edit-bench.ts <kb copy> [--feature floss-pick-fillet-7] [--field radius]
 *        [--values 0.35,0.4] [--edits 10] [--json out.json] [--start | --warm]
 *
 * `--start`: the engine is started first (as the server does at its start); `--warm`: started, and the item
 * (`--item`, default floss-pick) built as when a Niulang page shows it (handlers `warmItem`). Either way edit 0 is the
 * first edit after that.
 *
 * Use a copy of a real workspace (`cp -a ~/Desktop/Qixi …`): the edits write into it.
 */
import { writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { makeHandlers } from "./handlers.ts";

const args = process.argv.slice(2);
const opt = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const root = args[0];
if (!root || root.startsWith("--")) throw new Error("usage: edit-bench.ts <kb copy> [--feature id] [--field radius] [--values a,b] [--edits N] [--json out]");
const feature = opt("--feature") ?? "floss-pick-fillet-7";
const field = opt("--field") ?? "radius";
const values = (opt("--values") ?? "0.35,0.4").split(",").map(Number);
const edits = Number(opt("--edits") ?? 10);

const h = makeHandlers(root, { writerKind: "human" });
const pre: { startMs?: number; warmMs?: number } = {};
if (args.includes("--start") || args.includes("--warm")) {
  const { serverEngine } = await import("@niulang/engine");
  const t0 = performance.now();
  await serverEngine().call("info", {});
  pre.startMs = Math.round(performance.now() - t0);
  if (args.includes("--warm")) {
    const t1 = performance.now();
    await (h as unknown as { warmItem(item: string): Promise<number> }).warmItem(opt("--item") ?? "floss-pick");
    pre.warmMs = Math.round(performance.now() - t1);
  }
}
const cpu = () => {
  const u = process.cpuUsage();
  return (u.user + u.system) / 1000;
};
const stats = () => (h as unknown as { keptStats?: () => { reads: number; kept: number } }).keptStats?.();
interface Row { edit: number; value: number; ms: number; cpuMs: number; reads?: number; stages?: Record<string, number>; total?: number; heapMb: number }
const rows: Row[] = [];
const by = "Bench";
let digest0: string | undefined;
for (let i = 0; i <= edits; i++) {
  const value = values[i % values.length]!;
  const s0 = stats(), c0 = cpu(), t0 = performance.now();
  const a = (await h["feature.edit"]({ feature, set: { [field]: value }, by })) as { timings?: { total: number; stages: Record<string, number> }; tree: { result?: { volume?: number; faces?: number } } };
  const s1 = stats();
  const res = a.tree.result;
  const digest = JSON.stringify([res?.volume?.toFixed(9), res?.faces]);
  if (i % 2 === 0) digest0 ??= digest;
  rows.push({ edit: i, value, ms: Math.round(performance.now() - t0), cpuMs: Math.round(cpu() - c0), ...(s0 && s1 ? { reads: s1.reads - s0.reads } : {}), ...(a.timings ? { total: a.timings.total, stages: a.timings.stages } : {}), heapMb: Math.round(process.memoryUsage().heapUsed / 1e6) });
}
const out = { load1: loadavg()[0]!.toFixed(2), feature, field, values, ...pre, rows };
if (opt("--json")) writeFileSync(opt("--json")!, JSON.stringify(out, null, 1));
for (const r of rows) console.log(`edit ${r.edit} (${r.value}): ${r.cpuMs} CPU-ms, ${r.ms} ms, reads ${r.reads ?? "?"}, heap ${r.heapMb} MB, stages ${JSON.stringify(r.stages)}`);
console.log(`load ${out.load1}${pre.startMs !== undefined ? `, engine start ${pre.startMs} ms` : ""}${pre.warmMs !== undefined ? `, warm-up ${pre.warmMs} ms` : ""}`);
process.exit(0);
