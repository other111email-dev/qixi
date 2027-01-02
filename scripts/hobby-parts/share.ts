/**
 * Puts the hobby parts (build.ts) into a working copy of the shared parts library, ready for its own check:
 *   node scripts/hobby-parts/share.ts --port 6250 --kb <the throwaway folder> --library <qixi-library working copy> [part keys…]
 * Saves each part's STEP with Niulang's own command, writes its README and where its sizes come from, and copies the
 * cell without what Qixi can make again (derived/). Commits nothing.
 */
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { libraryCellDir } from "../../packages/kb-host/src/index.ts";
import { AGENT, type PartSpec, session } from "./kit.ts";
import { PARTS } from "./parts.ts";

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(`--${k}`); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const port = Number(opt("port") ?? 6250), kb = opt("kb"), library = opt("library");
if (!kb || !existsSync(join(kb, "_kb"))) throw new Error("--kb: the throwaway knowledge base folder");
if (!library || !existsSync(join(library, "parts")) || !existsSync(join(library, "tools", "check.mjs"))) throw new Error("--library: a working copy of the shared parts library");

const list = (xs: string[]) => xs.map((x) => `- ${x}`).join("\n");
function readme(was: string, p: PartSpec, now: string): string {
  const front = /^---\n([\s\S]*?)\n---\n/.exec(was)![1]!
    .replace(/^partKind: .*$/m, `partKind: ${p.kind}`)
    .replace(/^ {2}- ic\n/m, "")
    .replace(/^sourcing:\n(?: .*\n)*/m, "")
    .replace(/^revision: (\d+)$/m, (_, n: string) => `sourcing:\n  manufacturer: "none: a generic shape"\n  alternates: []\n  distributors: {}\nrevision: ${+n + 1}`);
  const n = +/^revision: (\d+)$/m.exec(front)![1]!;
  const fm = front.replace(/^provenance:$/m, `  - revision: ${n}\n    at: ${now}\n    by: ${AGENT.id}\n    note: "Sources, chosen sizes and known gaps written down for the shared library"\nprovenance:`);
  return `---\n${fm}\n---\n\n# ${p.name}\n\n${p.description}. The shape is our own work, drawn in Qixi by a script.\n
## Where the sizes come from

${p.sources.length ? `Read from a source (${p.sources.map((s) => `${s.id}: ${s.title}`).join("; ")}):\n\n${list(p.sourced)}` : "No size of this shape was read from a source."}

Chosen for looks, with no source:

${list(p.chosen)}
${p.params ? `\n## Sizes you can change\n\n${list(Object.entries(p.params).map(([k, v]) => `\`${k}\` (${v.value}): ${v.note}`))}\n` : ""}
## Connecting it

\`views/3d/connect.json\` says where wires and legs go${/"moving"/.test(JSON.stringify(p.connect(String))) ? ", and what moves" : ""}${/"light"/.test(JSON.stringify(p.connect(String))) ? ", and what lights up" : ""}. Sizes in mm; z = 0 is the surface it stands on or plugs into.

## Known gaps

- Nobody has checked this part or measured a real one against it. An AI read the sizes from the sources above and drew it.
- For pictures and wiring, not for fit: only the sizes listed as read from a source have one.
${list(p.gaps)}
`;
}
function datasheet(p: PartSpec, now: string): string {
  const by = { by: AGENT.id, date: now, model: AGENT.id, origin: "ai", provider: "anthropic", verification: { level: "unverified" } };
  const head = { kind: "datasheet", schemaVersion: 4, id: `datasheet:${p.name}`, title: `Where the sizes of ${p.name} come from`, part: { mpn: p.name, description: p.description }, provenance: by, sources: p.sources.map(({ for: what, ...s }) => ({ ...s, note: what })) };
  return `${JSON.stringify(head)}\n`;
}

const s = await session(port);
for (const k of args.length ? args : Object.keys(PARTS)) {
  const p = PARTS[k]!(), from = libraryCellDir(join(kb, "libraries", "shared"), p.name), to = join(library, "parts", p.name);
  const r = await s.call("niulang.library.add", { item: `shared-${p.name.toLowerCase()}` });
  const now = new Date().toISOString();
  if (!existsSync(join(from, "views", "3d", "imported", `${p.name}-3d.step`))) throw new Error(`${p.name}: no STEP (${r.text})`);
  if (existsSync(to)) rmSync(to, { recursive: true });
  cpSync(from, to, { recursive: true, filter: (f) => !/\/derived(\/|$)/.test(f) });
  writeFileSync(join(to, "README.md"), readme(readFileSync(join(from, "README.md"), "utf8"), p, now));
  writeFileSync(join(to, "views", "datasheet", "datasheet.jsonl"), datasheet(p, now));
  console.log(`${p.name}: in ${to}`);
}
s.close();
process.exit(0);
