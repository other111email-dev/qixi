/**
 * Qixi Connect as one file (Qixi Q0330): `apps/connect/setup.sh`, the rule for bubblewrap, and the program with all it imports, in
 * `apps/qixi/dist/node/qixi-connect-setup.sh`. The Qixi server hands it out; its SHA-256 is printed, for a release's page. The same sources
 * give the same bytes. rolldown comes with Vite, as in build-node.ts, which calls this. Nothing from node_modules may be in it.
 *
 *   node apps/qixi/src/build-connect.ts [--root <tree>]
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { Rolldown } from "vite";

export const CONNECT_FILE = "qixi-connect-setup.sh";

export async function buildConnect(root: string, out: string, rolldownFrom?: string): Promise<{ sha256: string; sources: string[] }> {
  const vite = createRequire(rolldownFrom ?? import.meta.url).resolve("vite");
  const { rolldown } = (await import(pathToFileURL(createRequire(vite).resolve("rolldown")).href)) as { rolldown: (o: Rolldown.InputOptions) => Promise<Rolldown.RolldownBuild> };
  const sources = ["apps/connect/setup.sh", "scripts/server-bwrap.apparmor"].map((p) => join(root, p));
  const bundle = await rolldown({ input: join(root, "apps/connect/src/main.ts"), platform: "node", cwd: root, external: [/^node:/], logLevel: "silent" });
  const { output } = await bundle.generate({ format: "esm", sourcemap: false, codeSplitting: false });
  await bundle.close();
  const [one, ...more] = output;
  if (more.length || one.dynamicImports.length || one.imports.some((i) => !i.startsWith("node:"))) throw new Error("Qixi Connect doesn't fit in one file");
  for (const m of one.moduleIds) {
    if (m.startsWith("\0")) continue;
    if (relative(root, m).startsWith("..") || m.includes("node_modules")) throw new Error(`Qixi Connect must not carry ${m}`);
    sources.push(m);
  }
  const [head, rule] = sources.map((p) => readFileSync(p, "utf8"));
  if (!head!.endsWith("\n#=RULE\n")) throw new Error("apps/connect/setup.sh must end with #=RULE");
  const text = `${head}${rule!.trimEnd()}\n#=PROGRAM\n${one.code.replace(/^#![^\n]*\n/, "").replaceAll(`${root}/`, "")}`;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(`${out}.new`, text);
  renameSync(`${out}.new`, out);
  return { sha256: createHash("sha256").update(text).digest("hex"), sources };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { root: { type: "string" } } });
  const root = resolve(values.root ?? resolve(import.meta.dirname, "../../..")), out = join(root, "apps/qixi/dist/node", CONNECT_FILE);
  const { sha256 } = await buildConnect(root, out);
  console.log(`${sha256}  ${relative(process.cwd(), out) || out}`);
}
