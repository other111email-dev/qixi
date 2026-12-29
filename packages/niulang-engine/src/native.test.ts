/**
 * The native engine worker against the WebAssembly one (batch 41 o1, Niulang 0239): the same answers to the messages
 * the native worker takes (`load`, `tessellate`, `props`), on every STEP in the fixtures (and, with
 * `NIULANG_NATIVE_COMPARE=<dir>[:<dir>…]`, every STEP under those folders: the report ran it on a copy of the knowledge
 * base). Then the routed engine the server uses: which worker answers what, a native shape in a message only the
 * WebAssembly worker answers, and the WebAssembly worker taking over when the native one dies.
 *
 * Skipped when the native worker isn't built (`packages/niulang-engine/native/build.sh`, Linux only so far).
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { type Engine, ENGINE_PROTOCOL_VERSION, fitFaces, type Mesh, type StepMesh } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bracketSteps } from "./test-bracket.ts";
import { enginePid, NATIVE_WORKER_BUILT, nativeEngine, nativeWorkerPackaged, nativeWorkerPath, type RoutedEngine, routedEngine, wasmEngine } from "./index.ts";

const ROOT = join(import.meta.dirname, "../../..");
const built = nativeWorkerPath();

/** Every .step / .stp under a folder (no node_modules, no hidden folders). */
function stepsUnder(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    if (n === "node_modules" || n.startsWith(".")) continue;
    const p = join(dir, n);
    const st = statSync(p);
    if (st.isDirectory()) stepsUnder(p, out);
    else if (/\.(step|stp)$/i.test(n)) out.push(p);
  }
  return out;
}

const FIXTURES = [join(ROOT, "fixtures"), join(ROOT, "apps/niulang/test")].flatMap((d) => stepsUnder(d));
const EXTRA = (process.env.NIULANG_NATIVE_COMPARE ?? "").split(":").filter(Boolean).flatMap((d) => stepsUnder(d));

const asStepMesh = (m: Mesh): StepMesh => ({ attributes: { position: { array: m.position } }, index: { array: m.index }, brep_faces: m.faces });

/** How far two numbers may be apart, relative to their size (props are rounded to 1e-9; one OCCT, so near equal). */
const near = (a: number, b: number, rel = 1e-9, abs = 1e-6) => Math.abs(a - b) <= Math.max(abs, rel * Math.max(Math.abs(a), Math.abs(b)));

interface Row {
  step: string;
  bytes: number;
  outcome: "same" | "both-failed" | "differ";
  faces?: number;
  triangles?: [number, number];
  /** Faces whose triangle ranges are the same in both. */
  sameRanges?: number;
  /** Largest difference of a face fit (area relative, centroid in mm). */
  fit?: { area: number; centroid: number };
  ms?: { native: number; wasm: number };
  error?: string;
}

describe.skipIf(!built)("the native engine worker, against the WebAssembly one", () => {
  const runner = new JobRunner();
  let n: Engine, w: Engine;
  const rows: Row[] = [];
  beforeAll(() => {
    n = nativeEngine({ runner, name: "engine:native-test" });
    w = wasmEngine({ runner, name: "engine:wasm-test" });
  });
  afterAll(() => {
    n.close();
    w.close();
    if (process.env.NIULANG_NATIVE_COMPARE_OUT) writeFileSync(process.env.NIULANG_NATIVE_COMPARE_OUT, `${JSON.stringify(rows, null, 1)}\n`);
  });

  it("says what it is and which messages it answers", async () => {
    const i = await n.call("info", {});
    expect(i).toMatchObject({ protocol: ENGINE_PROTOCOL_VERSION, engine: "occt-native", occt: "8.0.1" });
    expect(i.methods).toEqual(expect.arrayContaining(["info", "load", "tessellate", "props", "mass", "release", "shapes", "forget"]));
    const info = runner.workerInfo().find((x) => x.name === "engine:native-test");
    expect(info).toMatchObject({ state: "ready", title: expect.stringContaining("OCCT 8.0.1") });
    expect(info?.lines?.some((l) => l.startsWith("methods: "))).toBe(true);
  }, 60_000);

  it("refuses a message it doesn't answer, by name", async () => {
    await expect(n.call("test.busy" as never, {} as never)).rejects.toThrow(/native engine has no method "test.busy"/);
  });

  it("refuses what isn't a STEP with the WebAssembly worker's words", async () => {
    const a = await n.call("load", { step: "not a step" }).then(() => "", (e: Error) => e.message);
    const b = await w.call("load", { step: "not a step" }).then(() => "", (e: Error) => e.message);
    expect(a).toBe(b);
    expect(a).toMatch(/couldn't be read/);
  }, 60_000);

  it.each([...new Set([...FIXTURES, ...EXTRA])].map((p) => [relative(ROOT, p), p]))(
    "%s: the same solid, the same faces, the same triangles and face fits",
    async (_name, path) => {
      const step = readFileSync(path, "utf8");
      const row: Row = { step: relative(ROOT, path), bytes: Buffer.byteLength(step), outcome: "differ" };
      rows.push(row);
      const t0 = performance.now();
      const a = await n.call("load", { step }).catch((e: Error) => e);
      const am = a instanceof Error ? undefined : await n.call("tessellate", { shape: a.shape, linearDeflection: 0.1, angularDeflection: 0.5, normals: true });
      const t1 = performance.now();
      const b = await w.call("load", { step }).catch((e: Error) => e);
      const bm = b instanceof Error ? undefined : await w.call("tessellate", { shape: b.shape, linearDeflection: 0.1, angularDeflection: 0.5, normals: true });
      const t2 = performance.now();
      row.ms = { native: Math.round(t1 - t0), wasm: Math.round(t2 - t1) };
      if (a instanceof Error || b instanceof Error) {
        // A STEP neither reads (no solid, say): both must say so, the same way.
        row.error = `${a instanceof Error ? a.message : "native read it"} | ${b instanceof Error ? b.message : "WebAssembly read it"}`;
        expect(a instanceof Error && b instanceof Error).toBe(true);
        expect((a as Error).message).toBe((b as Error).message);
        row.outcome = "both-failed";
        return;
      }
      // props: the same topology, volume, area and box.
      const { volume, area, bbox, ...topo } = a.props;
      const { volume: v2, area: a2, bbox: bb2, ...topo2 } = b.props;
      expect(topo).toEqual(topo2);
      expect(near(volume, v2), `volume ${volume} vs ${v2}`).toBe(true);
      expect(near(area, a2), `area ${area} vs ${a2}`).toBe(true);
      bbox.flat().forEach((x, i) => expect(near(x, bb2.flat()[i]!), `bbox ${i}`).toBe(true));
      expect(await n.call("props", { shape: a.shape })).toEqual(a.props);
      // mass: the same moments (both round to 12 significant digits).
      const ka = await n.call("mass", { shape: a.shape }), kb = await w.call("mass", { shape: b.shape });
      expect(near(ka.volume, kb.volume, 1e-9)).toBe(true);
      ka.centre.forEach((x, i) => expect(near(x, kb.centre[i]!, 1e-9, 1e-9), `centre ${i}`).toBe(true));
      ka.inertia.flat().forEach((x, i) => expect(near(x, kb.inertia.flat()[i]!, 1e-9, 1e-6 * Math.abs(kb.inertia[0]![0]!)), `inertia ${i}`).toBe(true));
      // The mesh: the same B-rep faces in the same order; triangles within 1 % (one OCCT and the same settings: the
      // report says how many came out identical).
      const ma = am!, mb = bm!;
      row.faces = ma.faces.length;
      row.triangles = [ma.index.length / 3, mb.index.length / 3];
      expect(ma.faces.length).toBe(mb.faces.length);
      expect(Math.abs(ma.index.length - mb.index.length)).toBeLessThanOrEqual(Math.ceil(0.01 * mb.index.length));
      row.sameRanges = ma.faces.filter((f, i) => f.first === mb.faces[i]!.first && f.last === mb.faces[i]!.last).length;
      expect(ma.normal?.length).toBe(ma.position.length);
      // Face fits (what picking and refs use, @niulang/core faces.ts): the same surface kind, area and place.
      const fa = fitFaces([asStepMesh(ma)]), fb = fitFaces([asStepMesh(mb)]);
      expect(fa.length).toBe(fb.length);
      let dArea = 0, dCentroid = 0;
      fa.forEach((f, i) => {
        const g = fb[i]!;
        expect(f.surface, `face ${i}`).toBe(g.surface);
        dArea = Math.max(dArea, Math.abs(f.area - g.area) / Math.max(g.area, 1e-9));
        dCentroid = Math.max(dCentroid, Math.hypot(f.centroid[0] - g.centroid[0], f.centroid[1] - g.centroid[1], f.centroid[2] - g.centroid[2]));
      });
      row.fit = { area: dArea, centroid: dCentroid };
      expect(dArea).toBeLessThanOrEqual(0.01);
      expect(dCentroid).toBeLessThanOrEqual(0.01 * Math.hypot(...[0, 1, 2].map((k) => bbox[1][k]! - bbox[0][k]!)));
      expect(await n.call("release", { shapes: [a.shape] })).toEqual({ released: 1 });
      await w.call("release", { shapes: [b.shape] });
      row.outcome = "same";
    },
    180_000,
  );
});

describe.skipIf(!built)("the routed engine: native for what it answers, WebAssembly for the rest", () => {
  const runner = new JobRunner();
  let e: RoutedEngine;
  const lid = readFileSync(join(ROOT, "apps/niulang/test/fixture-kb/products/enclosure-good/views/3d/imported/lid.step"), "utf8");
  beforeAll(() => {
    e = routedEngine({ runner, name: "engine:r-wasm", nativeName: "engine:r-native", mode: "auto" });
  });
  afterAll(() => e.close());

  it("loads, meshes and writes a STEP natively (o2: exportStep is native too, no copy in WebAssembly)", async () => {
    const { shape, props } = await e.call("load", { step: lid });
    expect(shape).toMatch(/^n\d+$/);
    const mesh = await e.call("tessellate", { shape, linearDeflection: 0.1 });
    expect(mesh.faces.length).toBe(props.faces);
    expect(e.answeredBy.load).toEqual({ native: 1, wasm: 0 });
    expect(e.answeredBy.tessellate).toEqual({ native: 1, wasm: 0 });
    expect((await e.call("mass", { shape })).volume).toBeCloseTo(props.volume, 6);
    expect(e.answeredBy.mass).toEqual({ native: 1, wasm: 0 });
    expect((await e.call("exportStep", { shape })).step).toMatch(/^ISO-10303-21;/);
    expect(e.answeredBy.exportStep).toEqual({ native: 1, wasm: 0 });
    expect(e.copies()).toBe(0);
    expect((await e.call("shapes", {})).count).toBe(1);
    expect(await e.call("release", { shapes: [shape] })).toEqual({ released: 1 });
    expect((await e.call("shapes", {})).count).toBe(0);
    await expect(e.call("tessellate", { shape })).rejects.toThrow(/unknown shape/);
  }, 120_000);

  it("builds a body natively; a build that projects body edges stays WebAssembly's and says why (o2)", async () => {
    const r = await e.call("build", { steps: bracketSteps() });
    expect(r.shape).toMatch(/^n\d+$/);
    expect(e.answeredBy.build).toEqual({ native: 1, wasm: 0 });
    const before = e.answeredBy.tessellate?.native ?? 0;
    await e.call("tessellate", { shape: r.shape!, linearDeflection: 0.1 });
    expect(e.answeredBy.tessellate?.native).toBe(before + 1);
    // Body edges projected into a sketch (`project`) re-solve a sketch during the build, which stays in TypeScript: the
    // whole build goes to the WebAssembly worker, its body stays there.
    const w = await e.call("build", { steps: bracketSteps(), project: { edges: [{ between: ["ref-p1-side-left", "ref-p1-side-bottom"] }], plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] } } });
    expect(w.shape).toMatch(/^s\d+$/);
    expect(e.answeredBy.build).toEqual({ native: 1, wasm: 1 });
    expect(e.keptWasm.at(-1)).toBe("project (body edges into a sketch)");
    expect(w.names.map((x) => x.ref)).toEqual(r.names.map((x) => x.ref));
    await e.call("release", { shapes: [r.shape!, w.shape!] });
    expect((await e.call("shapes", {})).count).toBe(0);
  }, 120_000);

  it("the native build cache stays within its bound (NIULANG_ENGINE_CACHE) and `forget` empties it (o2, the cache rule)", async () => {
    const r2 = new JobRunner();
    const c = routedEngine({ runner: r2, name: "engine:c-wasm", nativeName: "engine:c-native", mode: "native", env: { NIULANG_ENGINE_CACHE: "3" } });
    try {
      // Five different builds of five steps each: 25 prefixes made, at most 3 kept.
      for (let k = 0; k < 5; k++) {
        const r = await c.call("build", { steps: bracketSteps({ p1Length: 6 + k }) });
        await c.call("release", { shapes: [r.shape!] });
      }
      expect(c.answeredBy.build).toEqual({ native: 5, wasm: 0 });
      expect(await c.call("forget", {})).toEqual({ forgotten: 3 });
      expect(await c.call("forget", {})).toEqual({ forgotten: 0 });
      expect((await c.call("shapes", {})).count).toBe(0);
      // Asking (forget, shapes) never started the WebAssembly worker: nothing needed it.
      expect(r2.workerInfo().find((w) => w.name === "engine:c-wasm")?.state ?? "stopped").toBe("stopped");
    } finally {
      c.close();
    }
  }, 120_000);

  it("the native worker dies: WebAssembly answers, the native shape too (from its STEP)", async () => {
    const { shape } = await e.call("load", { step: lid });
    process.kill(enginePid(runner, "engine:r-native")!, "SIGKILL");
    await new Promise((r) => setTimeout(r, 200));
    // The next message to it fails as a crash; the engine turns native off and answers from WebAssembly.
    const mesh = await e.call("tessellate", { shape, linearDeflection: 0.1 });
    expect(mesh.faces.length).toBeGreaterThan(0);
    expect(e.nativeOff()).toMatch(/native engine stopped/);
    const again = await e.call("load", { step: lid });
    expect(again.shape).toMatch(/^s\d+$/);
    await e.call("release", { shapes: [shape, again.shape] });
  }, 120_000);
});

describe.skipIf(!built)("the default engine (batch 41 o5): auto", () => {
  const was = process.env.NIULANG_ENGINE;
  afterAll(() => {
    if (was === undefined) delete process.env.NIULANG_ENGINE;
    else process.env.NIULANG_ENGINE = was;
  });

  it("with no NIULANG_ENGINE the native worker answers when built, said once in the log; NIULANG_ENGINE=wasm is the way back", async () => {
    delete process.env.NIULANG_ENGINE;
    const runner = new JobRunner();
    const log: string[] = [];
    const e = routedEngine({ runner, name: "engine:d-wasm", nativeName: "engine:d-native", log: (l) => log.push(l) });
    try {
      const step = readFileSync(join(ROOT, "fixtures/niulang/cube-pyramid-line/cube-pyramid-body.step"), "utf8");
      const a = await e.call("load", { step });
      const b = await e.call("load", { step });
      expect(a.shape).toMatch(/^n\d+$/);
      expect(e.nativeOff()).toBeUndefined();
      expect(log).toEqual([expect.stringMatching(/^Niulang's engine: native \(native, OCCT 8\.0\.1 built from source \(no FreeImage\), .*niulang-occt-worker\)$|^Niulang's engine: native \(native, conda-forge occt/)]);
      expect(runner.workerInfo().some((w) => w.name === "engine:d-wasm" && w.pid)).toBe(false); // registered, never started
      await e.call("release", { shapes: [a.shape, b.shape] });
    } finally {
      e.close();
    }
    process.env.NIULANG_ENGINE = "wasm";
    const log2: string[] = [];
    const w = routedEngine({ runner, name: "engine:d2-wasm", nativeName: "engine:d2-native", log: (l) => log2.push(l) });
    try {
      expect(w.nativeOff()).toBe("NIULANG_ENGINE=wasm");
      expect(log2).toEqual(["Niulang's engine: WebAssembly (NIULANG_ENGINE=wasm)"]);
      expect(runner.workerInfo().some((x) => x.name === "engine:d2-native" && x.pid)).toBe(false);
    } finally {
      w.close();
    }
  }, 120_000);

  it("the checkout's worker is the one built on OCCT from source when it is there (build-source/ before build/)", () => {
    const set = process.env.NIULANG_ENGINE_NATIVE;
    if (set || !existsSync(NATIVE_WORKER_BUILT)) return; // another worker named, or only o1's conda build here
    expect(nativeWorkerPath()).toBe(NATIVE_WORKER_BUILT);
    expect(NATIVE_WORKER_BUILT).toMatch(/native\/build-source\/niulang-occt-worker$/);
  });
});

describe("the routed engine without a native worker", () => {
  it("NIULANG_ENGINE=wasm: everything to WebAssembly, the native worker never started", async () => {
    const runner = new JobRunner();
    const e = routedEngine({ runner, name: "engine:w-only", nativeName: "engine:w-native", mode: "wasm" });
    try {
      const { shape } = await e.call("load", { step: readFileSync(join(ROOT, "fixtures/niulang/cube-pyramid-line/cube-pyramid-body.step"), "utf8") });
      expect(shape).toMatch(/^s\d+$/);
      expect(e.nativeOff()).toBe("NIULANG_ENGINE=wasm");
      expect(runner.workerInfo().some((w) => w.name === "engine:w-native")).toBe(false);
    } finally {
      e.close();
    }
  }, 120_000);

  it("a fresh clone (nothing built) in auto mode: WebAssembly loads and builds as before, and says 'not built' (o3)", async () => {
    const was = process.env.NIULANG_ENGINE_NATIVE;
    process.env.NIULANG_ENGINE_NATIVE = join(ROOT, "packages/niulang-engine/native/no-such-build/niulang-occt-worker");
    const runner = new JobRunner();
    const e = routedEngine({ runner, name: "engine:c-wasm", nativeName: "engine:c-native", mode: "auto" });
    try {
      expect(nativeWorkerPath()).toBeUndefined();
      expect(e.nativeOff()).toBe("not built");
      const { shape } = await e.call("load", { step: readFileSync(join(ROOT, "fixtures/niulang/cube-pyramid-line/cube-pyramid-body.step"), "utf8") });
      expect(shape).toMatch(/^s\d+$/);
      const r = await e.call("build", { steps: bracketSteps() });
      expect(r.shape).toMatch(/^s\d+$/);
      expect(e.answeredBy.build).toEqual({ native: 0, wasm: 1 });
      expect(runner.workerInfo().some((w) => w.name === "engine:c-native")).toBe(false);
      await e.call("release", { shapes: [shape, r.shape!] });
    } finally {
      e.close();
      if (was === undefined) delete process.env.NIULANG_ENGINE_NATIVE;
      else process.env.NIULANG_ENGINE_NATIVE = was;
    }
  }, 120_000);

  it("an installed Qixi's copy is looked for in <resources>/occt-native (o3)", () => {
    expect(nativeWorkerPackaged("/opt/qixi/resources")).toBe(join("/opt/qixi/resources", "occt-native", "niulang-occt-worker"));
    expect(nativeWorkerPackaged(undefined)).toBeUndefined();
  });

  it("a native worker that won't start: WebAssembly answers, and says why", async () => {
    const runner = new JobRunner();
    const e = routedEngine({ runner, name: "engine:f-wasm", nativeName: "engine:f-native", nativePath: "/bin/false", mode: "auto" });
    try {
      const { shape } = await e.call("load", { step: readFileSync(join(ROOT, "fixtures/niulang/cube-pyramid-line/cube-pyramid-body.step"), "utf8") });
      expect(shape).toMatch(/^s\d+$/);
      expect(e.nativeOff()).toMatch(/native engine didn't start/);
    } finally {
      e.close();
    }
  }, 120_000);
});
