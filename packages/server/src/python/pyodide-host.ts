/**
 * The backup for computed traces (Zhinü D0503): CPython in WebAssembly
 * (Pyodide, MPL-2.0), in a Node child process of its own, speaking the same
 * JSON lines as worker.py and running the same qixi_compute.py, so a script
 * gives the same answer in both.
 *
 *   node pyodide-host.ts --cache <dir> [--index <pyodide's folder>]   serve requests on stdin (offline: packages from <dir> only)
 *   node pyodide-host.ts --cache <dir> --fetch    download numpy and scipy into <dir> once, then exit
 *
 * Contained by its runner (runner.ts): Node's permission model (reads only
 * Pyodide's files, this folder and the cache; no writes, no child processes,
 * no workers), no `fetch` once the packages are loaded, and Python's `js`
 * module given an empty object instead of Node's globals; under bubblewrap
 * when the computer has it (no network at all). Pyodide has no files of the
 * person's: its file system is in memory.
 */
import { constants as fsConstants, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const HERE = dirname(fileURLToPath(import.meta.url));
const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const cache = arg("--cache");
const fetching = process.argv.includes("--fetch");
const PACKAGES = ["numpy", "scipy"];

const write = (o: unknown) => process.stdout.write(`${JSON.stringify(o)}\n`);

async function main() {
  if (!cache) throw new Error("--cache <dir> is needed");
  // Pyodide's folder: given by the runner (under Node's permission model resolving it would read node_modules).
  const indexURL = `${arg("--index") ?? dirname(createRequire(import.meta.url).resolve("pyodide/package.json"))}/`;
  // Emscripten's NODEFS reads fs flags from process.binding, which Node's permission model refuses: hand it the same constants.
  (process as unknown as { binding: (n: string) => unknown }).binding = (n: string) => {
    if (n === "constants") return { fs: fsConstants };
    throw new Error(`process.binding("${n}") isn't available here`);
  };
  const { loadPyodide } = (await import(pathToFileURL(join(indexURL, "pyodide.mjs")).href)) as typeof import("pyodide");
  const py = await loadPyodide({ indexURL, packageCacheDir: cache, jsglobals: {}, stdout: () => undefined, stderr: () => undefined });
  try {
    await py.loadPackage(PACKAGES, { messageCallback: () => undefined, errorCallback: () => undefined });
  } catch (e) {
    if (fetching) throw e;
    // Offline and not fetched yet: answer every request so (the runner offers the download).
    const why = `Pyodide's numpy and scipy aren't downloaded yet (Settings → Python → Download): ${(e as Error).message.split("\n")[0]}`;
    serve(async (line) => {
      const id = (() => { try { return (JSON.parse(line) as { id?: unknown }).id; } catch { return undefined; } })();
      return JSON.stringify({ id, ok: false, error: why, missing: PACKAGES });
    });
    return;
  }
  if (fetching) {
    write({ ok: true, fetched: PACKAGES, cache });
    process.exit(0);
  }
  // No network for scripts from here on (the packages are in memory).
  for (const k of ["fetch", "WebSocket", "XMLHttpRequest", "EventSource"]) delete (globalThis as Record<string, unknown>)[k];
  py.FS.mkdirTree("/qixi");
  py.FS.writeFile("/qixi/qixi_compute.py", readFileSync(join(HERE, "qixi_compute.py"), "utf8"));
  const calcSource = readFileSync(join(HERE, "qixi_calc.py"), "utf8");
  py.runPython(`
import sys
sys.path.insert(0, "/qixi")
import qixi_compute
_calc = qixi_compute.load_calc(source=${JSON.stringify(calcSource)})
# Scripts can't reach JavaScript (Node's globals, the network) through Pyodide's bridge modules.
for _m in ("pyodide_js", "pyodide.code", "pyodide.http", "pyodide.ffi", "js", "micropip"):
    sys.modules[_m] = None
import scipy.signal
qixi_compute.guard()
`);
  const runJson = py.globals.get("qixi_compute").run_json as (line: string, calc: unknown) => string;
  const calc = py.globals.get("_calc");
  serve(async (line) => runJson(line, calc));
}

function serve(answer: (line: string) => Promise<string>) {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let queue = Promise.resolve();
  rl.on("line", (line) => {
    if (!line.trim()) return;
    queue = queue.then(async () => {
      process.stdout.write(`${await answer(line)}\n`);
    });
  });
  rl.on("close", () => void queue.then(() => process.exit(0)));
  write({ ready: true, engine: "pyodide" });
}

main().catch((e: Error) => {
  write({ ok: false, fatal: true, error: `Pyodide didn't start: ${e.message.split("\n")[0]}` });
  process.exit(1);
});
