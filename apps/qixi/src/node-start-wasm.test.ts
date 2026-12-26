import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

// nodejs/node#66366: the clean-up that can end the whole process is off in Node 24, for the threads too.
it("no clean-up of WebAssembly wrappers in a Node whose V8 frees them twice", { timeout: 30_000 }, () => {
  const run = (v8: string) => {
    const code = `
      import { Worker } from "node:worker_threads";
      import { keepWasmCode } from ${JSON.stringify(new URL("./keep-wasm-code.ts", import.meta.url).href)};
      console.log("off", keepWasmCode(${JSON.stringify(v8)}));
      // (import "e" "f") and g, which calls it n times.
      const go = 'const b = new Uint8Array([0,97,115,109,1,0,0,0,1,6,1,96,1,127,1,127,2,7,1,1,101,1,102,0,0,3,2,1,0,7,5,1,1,103,0,1,10,23,1,21,0,3,64,32,0,16,0,26,32,0,65,1,107,34,0,13,0,11,32,0,11]);'
        + 'for (let i = 0; i < 30; i++) new WebAssembly.Instance(new WebAssembly.Module(b), { e: { f: (x) => x | 0 } }).exports.g(1500);';
      await new Promise((ok, no) => new Worker(go, { eval: true }).on("exit", ok).on("error", no));`;
    const r = spawnSync(process.execPath, ["--stress-wasm-code-gc", "--trace-wasm-code-gc", "--input-type=module", "-e", code], { encoding: "utf8" });
    expect(r.stderr + r.stdout).toContain("off ");
    expect(r.status).toBe(0);
    return { off: /off true/.test(r.stdout), cleaned: /wasm-gc/.test(r.stdout + r.stderr) };
  };
  expect(run("13.6.233.17-node.63")).toEqual({ off: true, cleaned: false });
  expect(run("14.6.1")).toMatchObject({ off: false });
  if (process.versions.v8.startsWith("13.6.")) expect(run("14.6.1").cleaned).toBe(true);
});
