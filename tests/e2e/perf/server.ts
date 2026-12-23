/**
 * The Qixi server for the perf gates (batch 41 b1, Q0052): both apps' BUILT pages (what the installed Qixi and,
 * after d1, Ben's own server serve), one session over a throwaway copy of fixtures/niulang/ecc83-kb, own config
 * folders. PERF_PORT is the port (default 5930, chain B's).
 *
 * It also counts the server's directory reads (every readdir / opendir through node:fs), so a gate can say how
 * much of the knowledge base a call walked: work, not time. GET http://localhost:<PERF_PORT + 1>/fs gives
 * `{ readdir }`; it listens on 127.0.0.1 only. GET …/mem gives the server's memory (the memory gate, batch 41 s3).
 */
import fs, { cpSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { join } from "node:path";
import { e2eTmp } from "../run-tmp.ts";

const counts = { readdir: 0 };
// Patch node:fs before the server's modules load, then sync the named exports (`import { readdirSync }`) to it.
for (const name of ["readdirSync", "readdir", "opendirSync", "opendir"] as const) {
  const orig = fs[name] as (...a: unknown[]) => unknown;
  (fs as unknown as Record<string, unknown>)[name] = function (this: unknown, ...a: unknown[]) {
    counts.readdir++;
    return orig.apply(this, a);
  };
}
for (const name of ["readdir", "opendir"] as const) {
  const orig = fs.promises[name] as (...a: unknown[]) => unknown;
  (fs.promises as unknown as Record<string, unknown>)[name] = function (this: unknown, ...a: unknown[]) {
    counts.readdir++;
    return orig.apply(this, a);
  };
}
syncBuiltinESMExports();

// Inside the run's temp folder (run-tmp.ts), removed when the run ends.
const tmp = e2eTmp("perf-");
const ws = join(tmp, "Qixi Designs");
cpSync(join(import.meta.dirname, "../../../fixtures/niulang/ecc83-kb"), ws, { recursive: true });
for (const d of ["config", "xdg", "kicad"]) mkdirSync(join(tmp, d), { recursive: true });
process.env.ZHINU_KB = ws;
process.env.ZHINU_CONFIG_DIR = join(tmp, "config");
process.env.XDG_CONFIG_HOME = join(tmp, "xdg");
process.env.KICAD_CONFIG_HOME = join(tmp, "kicad");
process.env.ZHINU_FEATURES ??= "all";
process.env.ZHINU_AGENT_EDITS ??= "propose";
// Never a real Claude Code from a test server (Qixi Q0015).
process.env.ZHINU_CLAUDE_BIN ??= join(import.meta.dirname, "../../../packages/mcp/test/fake-claude.mjs");
const PORT = Number(process.env.PERF_PORT ?? 5930);
// Never Ben's own server's port (batch 41 ra).
if (PORT === 5173) throw new Error("perf server: refusing port 5173 (Ben's own Qixi server): set PERF_PORT to a spare port");

// The memory gate (batch 41 s3): GET /mem gives the server's retained heap after a full GC and the PSS of its process
// tree (the server, its worker threads, the engine and any other child), from /proc (Linux; 0 elsewhere).
setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;
const pssOf = (pid: number): number => {
  try {
    return Number(/^Pss:\s+(\d+) kB/m.exec(fs.readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))?.[1] ?? 0) * 1024;
  } catch {
    return 0;
  }
};
const treePss = (): number => {
  const kids = new Map<number, number[]>();
  let names: string[] = [];
  try {
    names = fs.readdirSync("/proc").filter((d) => /^\d+$/.test(d));
  } catch {
    return 0;
  }
  for (const d of names)
    try {
      const st = fs.readFileSync(`/proc/${d}/stat`, "utf8");
      const pp = Number(st.slice(st.lastIndexOf(")") + 2).split(" ")[1]);
      (kids.get(pp) ?? kids.set(pp, []).get(pp)!).push(Number(d));
    } catch {
      /* gone */
    }
  let sum = 0;
  const stack = [process.pid];
  while (stack.length) {
    const p = stack.pop()!;
    sum += pssOf(p);
    stack.push(...(kids.get(p) ?? []));
  }
  return sum;
};

createServer((req, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  if (req.url === "/mem") {
    // Counting the directory reads of /proc would change the fs gate's counts: take them out again.
    const before = counts.readdir;
    gc();
    const heapAfterGc = process.memoryUsage().heapUsed;
    const pss = treePss();
    counts.readdir = before;
    return void res.end(JSON.stringify({ heapAfterGc, pss }));
  }
  res.end(JSON.stringify(counts));
}).listen(PORT + 1, "127.0.0.1");

const { startQixiServer } = await import("../../../apps/qixi/src/qixi-server.ts");
const s = await startQixiServer({ port: PORT, pages: "built", workspace: ws });
console.log(`perf: Qixi (built pages) on http://localhost:${s.port}, fs counts on ${PORT + 1}, over ${ws}`);
