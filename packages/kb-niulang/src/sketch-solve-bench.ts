/**
 * How long `solveSketch` takes on the floss pick's sketches (batch 35 s1): the sketch solver's cost on a part's first
 * build, without a server, and the same sketch with a constraint repeated. `node packages/niulang-core/src/sketch-solve-bench.ts [sketches.json] [--runs N]`
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { solveSketch } from "@niulang/core";
import type { Sketch } from "@niulang/core";

const args = process.argv.slice(2);
const runsAt = args.indexOf("--runs");
const runs = runsAt >= 0 ? Number(args[runsAt + 1]) : 3;
const file = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--runs")
  ?? join(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/niulang/floss-pick/views/3d/sketches.json");
const all = Object.values(JSON.parse(readFileSync(file, "utf8")) as Record<string, Sketch>);
let total = 0;
for (const sk of all) {
  if (!sk.constraints?.length) continue;
  const times: number[] = [];
  let r;
  for (let k = 0; k < runs; k++) { const t = performance.now(); r = solveSketch(sk); times.push(performance.now() - t); }
  const best = Math.min(...times);
  total += best;
  console.log(`${sk.id.padEnd(24)} ${String(sk.elements.length).padStart(4)} elements ${String(sk.constraints.length).padStart(4)} constraints  ${best.toFixed(0).padStart(6)} ms  ${r!.report.status} dof ${r!.report.dof} redundant ${r!.report.redundant.length}`);
}
console.log(`total (best of ${runs}) ${total.toFixed(0)} ms`);
// The biggest sketch with its middle constraint repeated: the redundant path (what it leans on).
const big = all.reduce((a, b) => (b.constraints.length > a.constraints.length ? b : a));
const mid = big.constraints[Math.floor(big.constraints.length / 2)]!;
const twin = { ...big, constraints: [...big.constraints, { ...mid, id: `${mid.id}-again`, name: undefined }] } as Sketch;
const t = performance.now();
const tr = solveSketch(twin).report;
console.log(`${big.id} with ${mid.id} repeated: ${(performance.now() - t).toFixed(0)} ms, ${tr.status}, redundant ${tr.redundant.map((r) => `${r.constraint} with ${r.with.join(", ")}`).join("; ")}`);
