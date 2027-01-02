/**
 * Makes the hobby parts of the shared library (batch 45 H) in a running throwaway Qixi, through Niulang's own commands:
 *   QIXI_PORT=6250 ZHINU_KB=<new folder> ZHINU_CONFIG_DIR=<new folder> node apps/qixi/src/main.ts
 *   node scripts/hobby-parts/build.ts --port 6250 --kb <that folder> [uno led5 breadboard …]
 * Makes each part anew (an earlier one of this script's is deleted first), with its connect.json.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { libraryCellDir } from "../../packages/kb-host/src/index.ts";
import { make, session, wrongOn } from "./kit.ts";
import { PARTS } from "./parts.ts";

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(`--${k}`); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const port = Number(opt("port") ?? 6250), kb = opt("kb");
if (!kb || !existsSync(join(kb, "_kb")) || !kb.startsWith("/tmp/")) throw new Error("--kb: a throwaway knowledge base folder under /tmp");
const only = args.length ? args : Object.keys(PARTS);
const s = await session(port);
await s.call("libraries.create", { name: "shared", title: "Shared parts" }).catch((e: Error) => { if (!/exist|already|taken/i.test(e.message)) throw e; });
for (const k of only) {
  const spec = PARTS[k]!(), at = () => libraryCellDir(join(kb, "libraries", "shared"), spec.name);
  if (existsSync(at())) rmSync(at(), { recursive: true });
  const m = await make(s.call, spec), dir = at();
  mkdirSync(join(dir, "views", "3d"), { recursive: true });
  writeFileSync(join(dir, "views", "3d", "connect.json"), `${JSON.stringify(m.connect, null, 1).replace(/\[\s+([^\][]*?)\s+\]/g, (_, x: string) => `[${x.replace(/\s+/g, " ")}]`)}\n`);
  const wrong = wrongOn(join(dir, "views", "3d", "derived"), m.connect);
  if (wrong.length) { console.error(`${spec.name}: a wire or a leg can't go where its connect.json says: ${wrong.join("; ")}`); process.exitCode = 1; }
  console.log(`${spec.name}: ${m.id}, ${Object.keys(m.bodies).length} bodies, ${m.ms} ms`);
}
s.close();
process.exit();
