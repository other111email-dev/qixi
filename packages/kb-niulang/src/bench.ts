/**
 * Rebuild benchmark (Niulang D0113, batch 16 item 13): the floss pick (fixtures/niulang/floss-pick, Ben's
 * part: a pad of a 36-segment outline, 9 pockets, 7 fillets) and the test bracket, through the same
 * commands the app and agents use. Prints wall time per command, the build's own timings when it reports
 * them, and a digest of what was built (volume, faces, every ref's faces) so two runs can be compared:
 *
 *   node packages/kb-niulang/src/bench.ts [--json out.json] [--compare before.json] [--runs 3] [--stages] [--warm]
 *
 * `--compare` fails (exit 1) when any command's result differs from the earlier run's: the speed-ups
 * must build exactly the same shapes and names.
 */
import { createHash } from "node:crypto";
import { readNodeMap } from "./view-store.ts";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BodyAnswer } from "@niulang/core";
import { bracketSteps, serverEngine } from "@niulang/engine";
import { newKbFiles } from "@zhinu/kb";
import { makeHandlers } from "./handlers.ts";

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const runs = Number(opt("--runs") ?? 1);
const repo = join(dirname(fileURLToPath(import.meta.url)), "../../..");

process.env.ZHINU_CONFIG_DIR ??= mkdtempSync(join(tmpdir(), "niulang-bench-cfg-"));
const dir = mkdtempSync(join(tmpdir(), "niulang-bench-"));
for (const [p, t] of Object.entries(newKbFiles("Bench"))) {
  mkdirSync(join(dir, p, ".."), { recursive: true });
  writeFileSync(join(dir, p), t);
}
cpSync(join(repo, "fixtures/niulang/floss-pick"), join(dir, "projects/floss-pick/floss-pick.cell"), { recursive: true });
// The outline fillet (0.5 mm, 27 edges) comes out of the tree, so the benchmark can add it as Ben did.
const fp = join(dir, "projects/floss-pick/floss-pick.cell/views/3d/features.json");
const feats = JSON.parse(readFileSync(fp, "utf8"));
const OUTLINE = "floss-pick-fillet-2";
const outline = feats[OUTLINE];
feats[OUTLINE] = { ...outline, deleted: { by: "Ben", at: "2026-11-27T00:00:00Z" } }; // kept, so the new one gets a fresh id
feats["tree-floss-pick-body"].features = feats["tree-floss-pick-body"].features.filter((x: string) => x !== OUTLINE);
writeFileSync(fp, JSON.stringify(feats, null, 2));

const h = makeHandlers(dir, { writerKind: "human" });
const by = "Ben";
const BODY = "floss-pick-body";

type Row = { what: string; ms: number; digest: string; timings?: unknown };
const rows: Row[] = [];
/** The named refs as stored, without provenance (its dates change every write). */
const storedRefs = () => {
  // The fixture is kbSchemaVersion 6 (map files, still read); refs a build writes may be in 3d.jsonl (e18): both.
  const v3d = "projects/floss-pick/floss-pick.cell/views/3d";
  const refs = Object.fromEntries([...Object.entries(readNodeMap(dir, `${v3d}/refs.json`)), ...Object.entries(readNodeMap(dir, `${v3d}/3d.jsonl`))].filter(([, n]) => n.kind === "named-ref"));
  return Object.entries(refs).sort(([x], [y]) => x.localeCompare(y)).map(([id, { provenance: _p, ...r }]) => [id, r]);
};
/** What was built, as a short hash (sha256 of its JSON), so result files stay small enough to keep. */
const short = (x: string) => createHash("sha256").update(x).digest("hex").slice(0, 32);
const digest = (a: BodyAnswer) => {
  const res = a.tree.result;
  return short(JSON.stringify({ stored: storedRefs(), refChanges: a.refChanges, status: res?.status, volume: res?.volume, faces: res?.faces, edges: res?.edges, steps: res?.steps?.map((s) => [s.feature, s.status, s.volume, s.faces]), refs: a.features.map((f) => [f.feature.id, f.refs]) }));
};
async function time(what: string, f: () => Promise<BodyAnswer>) {
  const t0 = performance.now();
  const a = await f();
  const ms = performance.now() - t0;
  const timings = a.timings;
  rows.push({ what, ms, digest: digest(a), ...(timings ? { timings } : {}) });
  const t = timings?.engine;
  const slow = t?.features?.filter((x) => x.ms > 50).map((x) => `${x.feature.replace("floss-pick-", "")} ${Math.round(x.ms)}${x.cached ? " (cached)" : ""}`).join(", ");
  console.log(`${what.padEnd(46)} ${Math.round(ms).toString().padStart(6)} ms${slow ? `   [${slow}]` : ""}`);
  if (timings && process.argv.includes("--stages")) {
    const st = Object.entries(timings.stages).map(([k, v]) => `${k} ${v}`).join(", ");
    const sum: Record<string, number> = {};
    for (const f of t?.features ?? []) for (const [k, v] of Object.entries(f.stages ?? {})) sum[k] = Math.round((sum[k] ?? 0) + v);
    console.log(`    ${st}; in the engine: ${Object.entries(sum).map(([k, v]) => `${k} ${v}`).join(", ")}, names ${Math.round(t?.names ?? 0)}, props ${Math.round(t?.props ?? 0)}`);
  }
  return a;
}

if (process.argv.includes("--warm")) {
  // As the session does since D0113: the engine starts with the server, before anyone builds.
  const w = performance.now();
  await serverEngine().call("info", {});
  console.log(`${"engine start (with the server, --warm)".padEnd(46)} ${Math.round(performance.now() - w).toString().padStart(6)} ms`);
}
await time("first build after start (engine cold)", () => h["body.recompute"]({ body: BODY, by }));
for (let i = 0; i < runs; i++) {
  await time("recompute (nothing changed)", () => h["body.recompute"]({ body: BODY, by }));
  const { id: _id, kind: _k, schemaVersion: _v, body: _b, provenance: _p, about: _a, refs: _r, suppressed: _s, title, ...draft } = outline;
  const added = await time("add the 0.5 mm outline fillet (27 edges)", () => h["feature.add"]({ item: "floss-pick", after: "floss-pick-fillet-1", feature: { ...draft, title }, by }));
  const id = added.changed[0]!;
  await time("change its radius 0.5 → 0.45", () => h["feature.edit"]({ feature: id, set: { radius: 0.45 }, by }));
  await time("change it back to 0.5", () => h["feature.edit"]({ feature: id, set: { radius: 0.5 }, by }));
  await time("rename it", () => h["feature.rename"]({ feature: id, title: `Outline corners ${i}`, by }));
  await time("pocket edit (lightening hole 2 reversed)", () => h["feature.edit"]({ feature: "floss-pick-pocket-3", set: { reversed: true }, by }));
  await time("pocket edit back", () => h["feature.edit"]({ feature: "floss-pick-pocket-3", set: { reversed: false }, by }));
  await time("last fillet radius 0.4 → 0.35", () => h["feature.edit"]({ feature: "floss-pick-fillet-7", set: { radius: 0.35 }, by }));
  await time("last fillet back", () => h["feature.edit"]({ feature: "floss-pick-fillet-7", set: { radius: 0.4 }, by }));
  await time("delete the outline fillet", () => h["feature.delete"]({ feature: id, by }));
}

// The test bracket on the engine itself (no files): a build, then the fillet's radius changed.
const e = serverEngine();
for (const [what, steps] of [["bracket: build", bracketSteps()], ["bracket: fillet radius 3 → 2.5", bracketSteps().map((s) => (s.op === "fillet" ? { ...s, radius: 2.5 } : s))]] as const) {
  const t = performance.now();
  const r = await e.call("build", { steps: [...steps] });
  const ms = performance.now() - t;
  rows.push({ what, ms, digest: short(JSON.stringify({ volume: r.props?.volume, faces: r.props?.faces, names: r.names.map((n) => [n.ref, n.faces.length]) })), ...(r.timings ? { timings: r.timings } : {}) });
  console.log(`${what.padEnd(46)} ${Math.round(ms).toString().padStart(6)} ms`);
  if (r.shape) await e.call("release", { shapes: [r.shape] });
}
e.close();
rmSync(dir, { recursive: true, force: true });

const out = opt("--json");
if (out) writeFileSync(out, `${JSON.stringify(rows, null, 2)}\n`);
const cmp = opt("--compare");
if (cmp) {
  const before: Row[] = JSON.parse(readFileSync(cmp, "utf8"));
  let bad = 0;
  rows.forEach((r, i) => {
    const b = before[i];
    if (!b || b.what !== r.what) return;
    const was = b.digest.length === 32 ? b.digest : short(b.digest); // an older file kept the whole JSON
    const tag = was === r.digest ? "same" : "DIFFERENT";
    if (tag !== "same") bad++;
    console.log(`${r.what.padEnd(46)} ${Math.round(b.ms).toString().padStart(6)} → ${Math.round(r.ms).toString().padStart(6)} ms  ${tag}`);
  });
  if (bad) {
    console.log(`${bad} result(s) differ from ${cmp}`);
    process.exit(1);
  }
}
process.exit(0);
