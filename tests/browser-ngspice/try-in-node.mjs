// The build's own check (Q0096): every deck in Node, and against ngspice as a program when NGSPICE_HOME is one of Qixi's copies.
//   node try-in-node.mjs <folder with ngspice.wasm>
// decks/ are the ones measured; decks-models/ say which devices and code models work.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { compare, load, run } from "./run.mjs";
const lib = await load(pathToFileURL(resolve(process.argv[2]) + "/")), home = process.env.NGSPICE_HOME, here = import.meta.dirname;
console.log(`compiled in ${Math.round(lib.compileMs)} ms`);
export function native(deck) {
  const dir = mkdtempSync(join(tmpdir(), "ngspice-native-")), libs = join(home, "lib/ngspice");
  writeFileSync(join(dir, "spinit"), `* test\nalias exit quit\n${readdirSync(libs).filter((f) => f.endsWith(".cm")).map((f) => `codemodel ${join(libs, f)}`).join("\n")}\n`);
  writeFileSync(join(dir, "deck.cir"), deck);
  const t0 = performance.now(); let log = "";
  try { log = execFileSync(join(home, "bin/ngspice"), ["-b", "deck.cir"], { cwd: dir, env: { ...process.env, SPICE_SCRIPTS: dir }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { log = `${e.stdout}${e.stderr}`; }
  return { ms: performance.now() - t0, raw: readFileSync(join(dir, "out.raw"), "utf8"), log };
}
let bad = 0;
for (const f of ["decks", "decks-models"].flatMap((d) => readdirSync(join(here, d)).sort().map((n) => `${d}/${n}`))) {
  const deck = readFileSync(join(here, f), "utf8").replace("@R@", "1k"), r = await run(lib, deck);
  if (!r.raw) { bad++; console.log(`${f}: NO RESULT, code ${r.code}\n${(r.failed ?? "").slice(0, 2500)}\n${r.log.slice(-2500)}`); continue; }
  const n = home ? native(deck) : undefined, c = n ? compare(n.raw, r.raw) : undefined;
  console.log(`${f}: start ${Math.round(r.startMs)} ms, run ${Math.round(r.runMs)} ms, ${r.memoryMb.toFixed(0)} MB, ${/No\. Points:\s*(\d+)/.exec(r.raw)[1]} points${r.vcd ? ", digital.vcd" : ""}${n ? ` | program ${Math.round(n.ms)} ms, ${c.points[0]} points, worst difference ${c.worst.toExponential(1)} of the swing (${c.at})` : ""}`);
}
process.exit(bad ? 1 : 0);
