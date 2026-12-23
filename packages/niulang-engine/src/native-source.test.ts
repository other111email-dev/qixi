/**
 * The native worker on OCCT built from source (batch 41 o4, Ben's option (b), Niulang 0239): `native/build-occt.sh`
 * builds OCCT 8.0.1 without FreeImage, FreeType, X11 and OpenGL, `QIXI_OCCT=source native/build.sh` builds the worker
 * on it (build-source/), and `QIXI_OCCT=source native/package.sh` packs it. The packed folder carries OCCT's toolkits
 * and the C++ runtime only, and answers as the conda-forge build does.
 *
 * Skipped unless that build is there (`pnpm niulang native build` makes it, the default since batch 41 o5).
 * Packs into a temporary folder (removed afterwards).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bracketSteps } from "./test-bracket.ts";
import { routedEngine } from "./index.ts";

const ROOT = join(import.meta.dirname, "../../..");
const SOURCE_WORKER = join(ROOT, "packages/niulang-engine/native/build-source/niulang-occt-worker");
const built = process.platform === "linux" && existsSync(SOURCE_WORKER);

/** Libraries the packed folder may hold: OCCT's toolkits and GCC's C++ runtime (with the runtime exception). */
const ALLOWED = /^(libTK\w+\.so(\.\d+)*|libstdc\+\+\.so\.6|libgcc_s\.so\.1)$/;

describe.skipIf(!built)("the native worker on OCCT built from source (QIXI_OCCT=source)", () => {
  let tmp = "";
  let dest = "";
  beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), "niulang-native-source-"));
    dest = join(tmp, "occt-native");
    execFileSync(join(ROOT, "packages/niulang-engine/native/package.sh"), [dest, "--no-build"], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, QIXI_OCCT: "source" },
    });
  }, 300_000);
  afterAll(() => {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  it("carries OCCT's toolkits and the C++ runtime only: no FreeImage, FreeType, X11 or image libraries", () => {
    const files = readdirSync(dest).filter((f) => f !== "MANIFEST.txt" && f !== "niulang-occt-worker");
    for (const f of files) expect(f, f).toMatch(ALLOWED);
    expect(files).toContain("libTKDESTEP.so.8.0");
    const manifest = readFileSync(join(dest, "MANIFEST.txt"), "utf8");
    expect(manifest).toMatch(/^# Shipped in Linux Qixi \(batch 41 o5\)/m);
    expect(manifest).toMatch(/OCCT 8\.0\.1 from source: .*b8f597c677811d1f9f4d8a97f5ae2825c0353a42/);
    expect(manifest).toMatch(/^libTKService\.so[^\t]*\t\d+\t[0-9a-f]{64}\tocct 8\.0\.1 built from source/m);
    expect(manifest).not.toMatch(/\tunknown$/m);
    const names = manifest.split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("\t")[0]!);
    expect(names.filter((n) => /freeimage|freetype|fontconfig|X11|jpeg|png|tiff/i.test(n))).toEqual([]);
    // Every library loads from the folder (glibc's aside), the transitive toolkits included (TKXCAF, TKV3d, TKService).
    const ldd = execFileSync("ldd", [join(dest, "niulang-occt-worker")], { env: {}, encoding: "utf8" });
    expect(ldd).not.toMatch(/not found/);
    expect(ldd).toMatch(/libTKService\.so\S* => \S+/);
    for (const line of ldd.split("\n")) {
      const m = /^\s*(\S+) => (\S+)/.exec(line);
      if (!m) continue;
      if (/^(libc|libm|libpthread|libdl|librt)\.so\.\d+$/.test(m[1]!)) continue;
      expect(m[2]!.startsWith(dest + "/"), line).toBe(true);
    }
  });

  it("the build tree's worker loads OCCT from the source build, never conda-forge's", () => {
    const ldd = execFileSync("ldd", [SOURCE_WORKER], { encoding: "utf8" });
    for (const line of ldd.split("\n")) {
      const m = /^\s*(libTK\w+\S*) => (\S+)/.exec(line);
      if (m) expect(m[2], line).toMatch(/\/occt-8\.0\.1-noimage\/lib\//);
    }
    expect(ldd).not.toMatch(/freeimage|freetype|fontconfig|libX11/i);
  });

  it("answers as conda-forge's build does: a STEP loaded, the bracket built", async () => {
    const lid = readFileSync(join(ROOT, "apps/niulang/test/fixture-kb/products/enclosure-good/views/3d/imported/lid.step"), "utf8");
    const conda = join(ROOT, "packages/niulang-engine/native/build/niulang-occt-worker");
    const workers = [join(dest, "niulang-occt-worker"), ...(existsSync(conda) ? [conda] : [])];
    const results: { volume: number; faces: number; names: string[]; loaded: number; triangles: number }[] = [];
    for (const path of workers) {
      const runner = new JobRunner();
      const e = routedEngine({ runner, name: "engine:s-wasm", nativeName: "engine:s-native", nativePath: path, mode: "native" });
      try {
        const { shape, props } = await e.call("load", { step: lid });
        const mesh = await e.call("tessellate", { shape, linearDeflection: 0.1, angularDeflection: 0.5, normals: true });
        const r = await e.call("build", { steps: bracketSteps() });
        expect(r.shape).toMatch(/^n\d+$/);
        const m = await e.call("mass", { shape: r.shape! });
        results.push({ volume: m.volume, faces: props.faces, names: r.names.map((x) => x.ref), loaded: props.volume, triangles: mesh.index.length / 3 });
        expect(e.answeredBy.build).toEqual({ native: 1, wasm: 0 });
        await e.call("release", { shapes: [shape, r.shape!] });
      } finally {
        e.close();
      }
    }
    if (results.length === 2) expect(results[0]).toEqual(results[1]);
  }, 180_000);
});
