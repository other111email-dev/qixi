/**
 * The packaged native worker (batch 41 o3, Niulang 0239): `native/package.sh` puts the worker and every library it
 * loads in one folder (RUNPATH $ORIGIN). That folder, on its own, loads a STEP and builds the bracket natively, with the
 * same answers as the build tree's worker; and with the folder gone the routed engine falls back to WebAssembly.
 *
 * Skipped when the native worker isn't built (`pnpm niulang native build`, Linux only so far). Packs into a temporary
 * folder (removed afterwards); never into an installer payload.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bracketSteps } from "./test-bracket.ts";
import { NATIVE_WORKER_BUILT, routedEngine } from "./index.ts";

const ROOT = join(import.meta.dirname, "../../..");
const built = process.platform === "linux" && existsSync(NATIVE_WORKER_BUILT);

describe.skipIf(!built)("the packaged native worker (package.sh)", () => {
  let tmp = "";
  let dest = "";
  beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), "niulang-native-package-"));
    dest = join(tmp, "occt-native");
    execFileSync(join(ROOT, "packages/niulang-engine/native/package.sh"), [dest, "--no-build"], { stdio: ["ignore", "pipe", "pipe"] });
  }, 300_000);
  afterAll(() => {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  it("holds the worker, its libraries and a manifest; nothing loads from outside but glibc", () => {
    const manifest = readFileSync(join(dest, "MANIFEST.txt"), "utf8");
    expect(manifest).toMatch(/needs glibc \d+\.\d+ or newer/);
    expect(manifest).toMatch(/^niulang-occt-worker\t/m);
    expect(manifest).toMatch(/^libTKDESTEP\.so[^\t]*\t\d+\t[0-9a-f]{64}\tocct 8\.0\.1 /m);
    expect(manifest).not.toMatch(/\tunknown$/m);
    const ldd = execFileSync("ldd", [join(dest, "niulang-occt-worker")], { env: {}, encoding: "utf8" });
    expect(ldd).not.toMatch(/not found/);
    for (const line of ldd.split("\n")) {
      const m = /^\s*(\S+) => (\S+)/.exec(line);
      if (!m) continue;
      if (/^(libc|libm|libpthread|libdl|librt)\.so\.\d+$/.test(m[1]!)) continue;
      expect(m[2]!.startsWith(dest + "/"), line).toBe(true);
    }
  });

  it("loads a STEP and builds the bracket natively, as the build tree's worker does", async () => {
    const lid = readFileSync(join(ROOT, "apps/niulang/test/fixture-kb/products/enclosure-good/views/3d/imported/lid.step"), "utf8");
    const results: { volume: number; faces: number; names: string[]; loaded: number }[] = [];
    for (const path of [join(dest, "niulang-occt-worker"), NATIVE_WORKER_BUILT]) {
      const runner = new JobRunner();
      const e = routedEngine({ runner, name: "engine:p-wasm", nativeName: "engine:p-native", nativePath: path, mode: "native" });
      try {
        const { shape, props } = await e.call("load", { step: lid });
        expect(shape).toMatch(/^n\d+$/);
        const r = await e.call("build", { steps: bracketSteps() });
        expect(r.shape).toMatch(/^n\d+$/);
        const m = await e.call("mass", { shape: r.shape! });
        results.push({ volume: m.volume, faces: props.faces, names: r.names.map((x) => x.ref), loaded: props.volume });
        expect(e.answeredBy.build).toEqual({ native: 1, wasm: 0 });
        expect(runner.workerInfo().find((w) => w.name === "engine:p-wasm")?.pid).toBeUndefined();
        await e.call("release", { shapes: [shape, r.shape!] });
      } finally {
        e.close();
      }
    }
    expect(results[0]).toEqual(results[1]);
  }, 180_000);

  it("the packaged worker removed: auto mode falls back to WebAssembly", async () => {
    const path = join(dest, "niulang-occt-worker");
    rmSync(dest, { recursive: true, force: true });
    const runner = new JobRunner();
    const e = routedEngine({ runner, name: "engine:g-wasm", nativeName: "engine:g-native", nativePath: path, mode: "auto" });
    try {
      const r = await e.call("build", { steps: bracketSteps() });
      expect(r.shape).toMatch(/^s\d+$/);
      expect(e.nativeOff()).toMatch(/native engine didn't start/);
    } finally {
      e.close();
    }
  }, 120_000);
});
