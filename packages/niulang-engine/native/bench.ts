/**
 * The engine workers side by side (batch 41 o1, Niulang 0239): each worker started cold on a runner of its own, then
 * every STEP given loaded and meshed (`load`, `tessellate` 0.1 mm / 0.5 rad with normals, `release`), as the clash
 * check, outputs and route sweeps do. Reports, per worker: time to ready, CPU-s of its process, its PSS after the
 * last STEP, and each STEP's clock time (next to the 1-minute load). /proc is read at the start and end only (b1's
 * rule: never polled).
 *
 *   node packages/niulang-engine/native/bench.ts [--runs N] [--out file.json] <dir or .step>…
 *
 * Run through scripts/safe-run.sh; clock times mean something only with the load under 3 (b1, batch 41 rules).
 *
 * o2 adds builds (both workers, after the STEPs): the bracket (test-bracket.ts) built cold, then edited five times at
 * its first feature (every feature again) and five times at its last (the prefix cache keeps the rest), and a plate
 * with its hole patterned three times; each one's clock time. The native side is the routed engine in `native` mode
 * (the host prepares the sketches); with `--no-steps` only the builds run.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { basename, join } from "node:path";
import { JobRunner } from "@zhinu/server/jobs";
import type { Engine } from "@niulang/core";
import type { BuildStep } from "@niulang/core";
import { enginePid, nativeWorkerPath, routedEngine, wasmEngine } from "../src/index.ts";
import { bracketSteps } from "../src/test-bracket.ts";

const args = process.argv.slice(2);
const opt = (k: string) => {
  const i = args.indexOf(k);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const runs = Number(opt("--runs") ?? 1);
const out = opt("--out");
const noSteps = args.includes("--no-steps");
if (noSteps) args.splice(args.indexOf("--no-steps"), 1);
const steps: string[] = [];
const walk = (p: string) => {
  const st = statSync(p);
  if (st.isDirectory()) for (const n of readdirSync(p)) { if (!n.startsWith(".") && n !== "node_modules") walk(join(p, n)); }
  else if (/\.(step|stp)$/i.test(p)) steps.push(p);
};
for (const a of args) walk(a);
if (!steps.length && !noSteps) throw new Error("no STEP files given");
if (!nativeWorkerPath()) throw new Error("the native worker isn't built (packages/niulang-engine/native/build.sh)");

const HZ = 100; // CLK_TCK on Linux x86 (getconf CLK_TCK); /proc/<pid>/stat times are in these ticks
const cpuOf = (pid: number) => {
  const s = readFileSync(`/proc/${pid}/stat`, "utf8");
  const f = s.slice(s.lastIndexOf(")") + 2).split(" ");
  return (Number(f[11]) + Number(f[12])) / HZ; // utime + stime
};
const pssOf = (pid: number) => Number(/Pss:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))?.[1] ?? 0) * 1024;

async function one(kind: "native" | "wasm") {
  const runner = new JobRunner();
  const name = `engine:bench-${kind}`;
  const e: Engine = kind === "native" ? routedEngine({ runner, name: `${name}-unused-wasm`, nativeName: name, mode: "native" }) : wasmEngine({ runner, name });
  const load0 = loadavg()[0]!;
  const t0 = performance.now();
  await e.call("info", {});
  const readyMs = performance.now() - t0;
  const pid = enginePid(runner, name)!;
  const perStep: Record<string, { ms: number; faces: number; triangles: number } | { error: string }> = {};
  let failed = 0;
  for (const s of noSteps ? [] : steps) {
    const text = readFileSync(s, "utf8");
    const t = performance.now();
    try {
      const { shape } = await e.call("load", { step: text });
      const m = await e.call("tessellate", { shape, linearDeflection: 0.1, angularDeflection: 0.5, normals: true });
      await e.call("release", { shapes: [shape] });
      perStep[s] = { ms: Math.round(performance.now() - t), faces: m.faces.length, triangles: m.index.length / 3 };
    } catch (err) {
      failed++;
      perStep[s] = { error: (err as Error).message.slice(0, 120) };
    }
  }
  const allMs = performance.now() - t0;
  const stepsCpuS = cpuOf(pid), stepsPssMB = pssOf(pid) / 2 ** 20;
  // Builds (o2).
  const builds: Record<string, number[]> = {};
  const build = async (label: string, s: BuildStep[]) => {
    const t = performance.now();
    const r = await e.call("build", { steps: s });
    if (!r.shape || r.steps.some((x) => x.status !== "ok")) throw new Error(`${label}: ${JSON.stringify(r.steps)}`);
    (builds[label] ??= []).push(Math.round((performance.now() - t) * 10) / 10);
    await e.call("release", { shapes: [r.shape] });
  };
  const b0 = performance.now(), cpu0 = cpuOf(pid);
  await e.call("forget", {});
  await build("bracket, cold", bracketSteps());
  for (let k = 0; k < 5; k++) await build("bracket, edit the first feature", bracketSteps({ p1Length: 6 + (k % 2 ? 0.5 : 1) + k / 10 }));
  for (let k = 0; k < 5; k++) {
    const st = bracketSteps();
    (st[4] as { size: number }).size = 0.6 + k / 10;
    await build("bracket, edit the last feature", st);
  }
  // The plate, its hole, the hole three times along x (10 mm apart), the corners filleted.
  const [p1, , h, f] = bracketSteps();
  const pat: BuildStep[] = [p1!, h!, { id: "pt", op: "pattern", pattern: "linear", features: ["h"], occurrences: 3, direction: [1, 0, 0], length: 20 }, f!];
  await build("plate, a hole patterned 3 times, filleted", pat);
  const buildMs = Math.round(performance.now() - b0), buildCpuS = +(cpuOf(pid) - cpu0).toFixed(2);
  const r = { kind, readyMs: Math.round(readyMs), allMs: Math.round(allMs), cpuS: +stepsCpuS.toFixed(2), pssMB: +stepsPssMB.toFixed(1), failed, load: [load0, loadavg()[0]!].map((x) => +x.toFixed(2)), perStep, builds, buildMs, buildCpuS, pssAfterBuildsMB: +(pssOf(pid) / 2 ** 20).toFixed(1) };
  e.close();
  return r;
}

const results = [];
for (let i = 0; i < runs; i++) for (const k of ["native", "wasm"] as const) results.push(await one(k));
const summary = { steps: steps.length, bytes: steps.reduce((s, p) => s + statSync(p).size, 0), cores: cpus().length, results };
if (out) writeFileSync(out, `${JSON.stringify(summary, null, 1)}\n`);
for (const r of results) {
  console.log(`${r.kind.padEnd(6)} ready ${r.readyMs} ms, ${steps.length} STEPs in ${r.allMs} ms, ${r.cpuS} CPU-s, PSS ${r.pssMB} MB, failed ${r.failed}, load ${r.load.join(" → ")}`);
  console.log(`${"".padEnd(6)} builds ${r.buildMs} ms, ${r.buildCpuS} CPU-s, PSS after ${r.pssAfterBuildsMB} MB: ${Object.entries(r.builds).map(([k, v]) => `${k} ${v.join(" / ")} ms`).join("; ")}`);
}
if (steps.length) console.log(`(${steps.length} STEPs, ${(summary.bytes / 2 ** 20).toFixed(1)} MB; e.g. ${basename(steps[0]!)})`);
