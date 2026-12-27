import { setFlagsFromString } from "node:v8";

/**
 * Node 24's V8 (13.6) can free the same WebAssembly wrapper twice when one thread ends while another uses WebAssembly,
 * and the whole process stops ("Check failed: jit_page_->allocations_.erase(addr) == 1", nodejs/node#66366; seen in
 * batch 48's tests on GitHub, the server gone in the middle of a live run). Qixi starts and ends such threads all the
 * time (runs, drawings, STEP files). Without this one clean-up of compiled code it doesn't happen: the report's own
 * 200 processes had none. The code of a module nobody uses any more is still freed with the module. Threads take it
 * from the process. Goes once Node 24 has V8's fix (v8/v8@9b8ca54d5a).
 *
 * Every program of Qixi's that runs a session or Niulang's engine calls it first: startNode (node-start.ts), and those
 * that don't start through it (niulang, niulang-mcp, zhinu-kb-mcp, Vite's configs for a session inside Vite).
 */
export function keepWasmCode(v8 = process.versions.v8): boolean {
  if (!v8.startsWith("13.6.")) return false;
  setFlagsFromString("--no-wasm-code-gc");
  return true;
}
