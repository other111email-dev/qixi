// b6 measurement (Qixi Q0043): how long a Knowledge wiki page with its infobox takes, on a real cell folder (argument:
// a copy of a cell, e.g. a `cp -a` of ecc83-ladder after the v20 migration) and on a generated 3,000-record test cell
// shaped like b7's (every record MADE UP for this measurement; its text says so). Prints the cold read (files → index)
// and each page's lookup (median of 7, after one warm-up).
//   node packages/server/bench/measure-b6-wiki.ts <kb> <cell dir from the kb's top>
import { join } from "node:path";
import { type KnowledgeNode, wikiIndex, wikiNav, wikiPage } from "@zhinu/kb";
import { wikiIndexOf } from "../src/wiki.ts";

const med = (f: () => void, n = 7) => {
  f();
  const xs: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = performance.now();
    f();
    xs.push(performance.now() - a);
  }
  xs.sort((a, b) => a - b);
  return xs[Math.floor(n / 2)]!;
};
const fmt = (ms: number) => `${ms.toFixed(2)} ms`;

function pages(label: string, ix: ReturnType<typeof wikiIndex>) {
  const keys = [...new Set(["home", ...wikiNav(ix).map((n) => n.key), ...(ix.src.netlist?.parts.slice(0, 3).map((p) => `part:${p.ids[0]}`) ?? []), ...(ix.src.netlist?.nets.slice(0, 2).map((n) => `net:${n.name}`) ?? []), ...(ix.byKind.get("chain") ?? []).slice(0, 2).map((c) => `chain:${c.id}`), ...(ix.byKind.get("group") ?? []).slice(0, 2).map((c) => `group:${c.id}`)])];
  const rows = keys.map((k) => [k, med(() => wikiPage(ix, k))] as const);
  const worst = rows.reduce((a, b) => (b[1] > a[1] ? b : a));
  console.log(`${label}: ${ix.byId.size} records, ${rows.length} pages; worst ${worst[0]} ${fmt(worst[1])}; median ${fmt(rows.map((r) => r[1]).sort((a, b) => a - b)[Math.floor(rows.length / 2)]!)}`);
  for (const [k, ms] of rows) console.log(`  ${k.length > 50 ? `${k.slice(0, 47)}…` : k}: ${fmt(ms)}`);
}

const [kb, dir] = process.argv.slice(2);
if (kb && dir) {
  const a = performance.now();
  const { ix } = wikiIndexOf(kb, join(kb, dir), dir, undefined);
  console.log(`${dir}: cold read (files → index) ${fmt(performance.now() - a)}`);
  pages(dir, ix);
}

// The generated 3,000-record cell (b7's mix), with 500 parts on a made-up netlist so part pages have work to do.
const pad = "Made-up record for the batch 38 b6 measurement, not knowledge about any design. ".repeat(12);
const parts = Array.from({ length: 500 }, (_, i) => ({ ref: `R${i}`, value: "1k", libId: "m:R", ids: [`p${i}`], pins: [{ pin: "1", name: "", net: `N${i}` }, { pin: "2", name: "", net: "GND" }] }));
const mix: [string, number][] = [["failure-mode", 1800], ["role", 600], ["note", 200], ["probe", 150], ["group", 100], ["behaviour", 100], ["chain", 50]];
const nodes: KnowledgeNode[] = [];
for (const [k, n] of mix) for (let i = 0; i < n; i++) nodes.push({ id: `${k}-${i}`, kind: k, about: [{ subject: `part:p${i % 500}`, alias: `R${i % 500}` }], text: `${pad} #${i}`, prov: { by: "made-up", at: "2026-12-16T00:00:00.000Z" } } as KnowledgeNode);
const ix = wikiIndex({ dir: "projects/m/cell", name: "made-up 3,000", kind: "project", nodes, netlist: { parts, nets: parts.map((p) => ({ name: p.pins[0]!.net, power: false, pins: [`${p.ref}.1`] })) } });
pages("generated", ix);
