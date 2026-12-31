/**
 * Mesh files of any origin put through Niulang's mesh tools (batch 44 M, Niulang 0253), for a person or an agent who wants to
 * know how it takes a file: import, name the largest flat or round face, look, mend if open, fewer triangles if too many, a move,
 * a pocket, a plane cut, make exact. Prints, per step, the time and the longest the calling thread (the server's) was held.
 *
 *   node packages/kb-niulang/src/mesh-trial.ts <file or folder> … [--unit mm|inch] [--json <out>] [--steps import,name,mend]
 *
 * It works in a throwaway knowledge base and only reads the files.
 */
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { rectangleSketch, type Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { makeHandlers } from "./handlers.ts";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { unit: { type: "string", default: "mm" }, json: { type: "string" }, steps: { type: "string" } } });
const files = positionals.flatMap((p) => (statSync(p).isDirectory() ? readdirSync(p).filter((f) => /\.(stl|obj|3mf)$/i.test(f)).map((f) => join(p, f)) : [p])).sort((a, b) => statSync(a).size - statSync(b).size);
const wanted = values.steps?.split(",");
const root = mkdtempSync(join(tmpdir(), "mesh-trial-"));
initKb(root, newKbFiles("Mesh trial"));
const h = makeHandlers(root), by = "trial";

let last = performance.now(), held = 0;
const beat = setInterval(() => { const n = performance.now(); held = Math.max(held, n - last - 5); last = n; }, 5);
interface Row { file: string; step: string; ms: number; held: number; ok: boolean; said: string }
const rows: Row[] = [];
async function step<T>(file: string, what: string, f: () => Promise<T>, say: (r: T) => string): Promise<T | undefined> {
  if (wanted && !wanted.includes(what)) return undefined;
  await new Promise((r) => setTimeout(r, 30));
  held = 0;
  const t0 = performance.now();
  let row: Row, r: T | undefined;
  try {
    r = await f();
    row = { file, step: what, ms: 0, held: 0, ok: true, said: say(r) };
  } catch (e) {
    r = undefined; // a step that is there but failed counts as refused: it is taken back
    row = { file, step: what, ms: 0, held: 0, ok: false, said: (e as Error).message };
  }
  const ms = performance.now() - t0;
  await new Promise((x) => setTimeout(x, 12)); // the heartbeat after a last long stretch
  row = { ...row, ms: Math.round(ms), held: Math.round(held), said: row.said.replace(/\s+/g, " ").slice(0, 420) };
  rows.push(row);
  console.log(`${file.padEnd(36)} ${what.padEnd(9)} ${String(row.ms).padStart(7)} ms  held ${String(row.held).padStart(5)} ms  ${row.ok ? "" : "REFUSED: "}${row.said}`);
  return r;
}

type Answer = Awaited<ReturnType<typeof h["feature.add"]>>;
const told = (a: Answer) => {
  const s = a.features.at(-1)!.status, lost = a.refChanges.filter((c) => c.change === "lost");
  if (s.status !== "ok") throw new Error(s.error ?? s.status);
  return `volume ${a.tree.result?.volume?.toFixed(0)}, ${a.tree.result?.faces} faces${s.note ? `, ${s.note}` : ""}${lost.length ? `; lost: ${lost.map((x) => x.text).join("; ")}` : ""}`;
};
for (const path of files) {
  const name = basename(path);
  const p = await step(name, "import", () => h["step.import"]({ file: name, path, ...(/\.3mf$/i.test(path) ? {} : { unit: values.unit as "mm" }), by }), (r) => r.mesh!.text);
  if (!p) continue;
  await step(name, "name", async () => {
    const { faces } = await h["body.faces"]({ body: p.body, limit: 500 }), f = faces.filter((x) => x.surface !== "other").sort((a, b) => (b.area ?? 0) - (a.area ?? 0))[0];
    if (!f) throw new Error("no flat or round face to name");
    return h["ref.name"]({ body: p.body, name: "Largest", faces: [f.face], by });
  }, (r) => `${r.faces[0]!.surface}, ${r.faces[0]!.area.toFixed(1)} mm²`);
  const many = p.mesh!.triangles > 200_000, size = Math.hypot(...p.mesh!.size), undo = () => h.undo({ by }).catch(() => undefined);
  const look = await step(name, "look", () => h["mesh.look"]({ body: p.body }), (r) => r.text);
  if (look && !look.sound) { const t = await step(name, "mend", () => h.direct({ op: "mend-body", body: p.body, hole: +(size / 20).toPrecision(2), join: +(size / 1e5).toPrecision(1), by } as never), told); if (!t) await undo(); }
  if (many) { const t = await step(name, "thin", () => h.direct({ op: "thin-body", body: p.body, within: +(size / 2000).toPrecision(2), by } as never), told); if (!t) { await undo(); continue; } }
  if (await step(name, "move", () => h.direct({ op: "move-body", body: p.body, move: [1, 2, 3], by } as never), told)) {
    const b = (await h["body.get"]({ body: p.body })).tree.result!.bbox!, mid = b[0].map((x, k) => (x + b[1][k]!) / 2) as Vec3, k = [0, 1, 2].reduce((m, i) => (b[1][i]! - b[0][i]! > b[1][m]! - b[0][m]! ? i : m), 0), s = Math.min(...[0, 1, 2].map((i) => b[1][i]! - b[0][i]!));
    const n: Vec3 = [0, 0, 0];
    n[k] = 1;
    const { id: _i, ...sketch } = rectangleSketch({ id: "x", width: s / 4, height: s / 4, at: [-s / 8, -s / 8], plane: { origin: [mid[0], mid[1], b[1][2]], normal: [0, 0, 1], xDir: [1, 0, 0] } });
    if (!(await step(name, "pocket", () => h["feature.add"]({ item: p.item, body: p.body, feature: { feature: "pocket", sketch, type: "through-all" } as never, by }), told))) await undo();
    if (!(await step(name, "split", () => h["feature.add"]({ item: p.item, body: p.body, feature: { feature: "split", plane: { origin: mid, normal: n }, keep: "back" } as never, by }), told))) await undo();
  } else await undo();
  await step(name, "exact", () => h["body.exact"]({ body: p.body, try: true, by }), (r) => r.text);
}
clearInterval(beat);
if (values.json) writeFileSync(values.json, JSON.stringify(rows, null, 1));
serverEngine().close();
rmSync(root, { recursive: true, force: true });
process.exit(0);
