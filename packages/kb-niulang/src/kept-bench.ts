/**
 * The kept knowledge base under a page's calls (batch 41 n1): what one Niulang page load asks for, in order, over a
 * knowledge base, in-process, timed per call with the process's CPU time, and whether `item.get` found the knowledge
 * base kept or read it again. Load-independent numbers first (CPU ms, reads), clock ms beside them.
 *
 *   node packages/kb-niulang/src/kept-bench.ts <kb copy> <part id> [<assembly id>] [--loads N]
 *
 * Use a copy of a real workspace (`cp -a ~/Desktop/Qixi …`): opening may rebuild derived files and rewrite the index.
 */
import { treeSignature } from "./handlers.ts";
import { makeHandlers } from "./handlers.ts";

const args = process.argv.slice(2);
const loadsAt = args.indexOf("--loads");
const loads = loadsAt >= 0 ? Number(args[loadsAt + 1]) : 3;
const [root, part, assembly] = args.filter((_, i) => i !== loadsAt && i !== loadsAt + 1);
if (!root || !part) throw new Error("usage: kept-bench.ts <kb copy> <part id> [<assembly id>] [--loads N]");
const h = makeHandlers(root, { writerKind: "human" });

const cpu = () => {
  const u = process.cpuUsage();
  return (u.user + u.system) / 1000;
};
interface Row { call: string; ms: number; cpuMs: number; reads?: number; kb?: string }
/** Reads of the whole knowledge base so far (not there before batch 41 n1: then `item.get`'s own word only). */
const reads = () => (h as unknown as { keptStats?: () => { reads: number } }).keptStats?.().reads;
async function step(rows: Row[], call: string, f: () => Promise<unknown>) {
  const r0 = reads(), c0 = cpu(), t0 = performance.now();
  const r = (await f()) as { timings?: { kb?: string } };
  const r1 = reads();
  rows.push({ call, ms: Math.round(performance.now() - t0), cpuMs: Math.round(cpu() - c0), ...(r0 !== undefined && r1 !== undefined ? { reads: r1 - r0 } : {}), ...(r?.timings?.kb ? { kb: r.timings.kb } : {}) });
}

/** One page load's calls (the order the baseline waterfall shows, without the page's duplicates). */
async function pageLoad(): Promise<Row[]> {
  const rows: Row[] = [];
  await step(rows, "items.list", () => h["items.list"]({}));
  await step(rows, "item.get", () => h["item.get"]({ item: part! }));
  await step(rows, "sketch.list", () => h["sketch.list"]({ item: part! }));
  await step(rows, "measurements.get", () => h["measurements.get"]({ item: part! }));
  await step(rows, "review.last", () => h["review.last"]({ item: part! }));
  if (assembly) {
    await step(rows, "assembly.get", () => h["assembly.get"]({ item: assembly }));
    await step(rows, "mates.get", () => h["mates.get"]({ assembly }));
    await step(rows, "fit.check", () => h["fit.check"]({ assembly }));
    await step(rows, "measurements.get (asm)", () => h["measurements.get"]({ item: assembly }));
  }
  await step(rows, "item.get (again)", () => h["item.get"]({ item: part! }));
  return rows;
}

const sig: number[] = [];
for (let i = 0; i < 5; i++) {
  const t0 = performance.now();
  treeSignature(root);
  sig.push(performance.now() - t0);
}
const out: { load: number; cpuMs: number; ms: number; reads: number; rows: Row[] }[] = [];
for (let i = 0; i < loads; i++) {
  const rows = await pageLoad();
  out.push({ load: i + 1, cpuMs: rows.reduce((a, r) => a + r.cpuMs, 0), ms: rows.reduce((a, r) => a + r.ms, 0), reads: rows.reduce((a, r) => a + (r.reads ?? (r.kb === "read" ? 1 : 0)), 0), rows });
}
const loadavg = (await import("node:os")).loadavg()[0]!.toFixed(2);
console.log(JSON.stringify({ load1: loadavg, treeSignatureMs: sig.map((x) => Math.round(x)), loads: out }, null, 1));
process.exit(0);
