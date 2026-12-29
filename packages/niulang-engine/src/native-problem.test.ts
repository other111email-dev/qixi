/**
 * An unusable native engine is said in words (batch 44 E, Niulang 0239): a planted worker with an old protocol number,
 * one that doesn't start, one that dies while working. No native build is needed: the planted ones are small scripts.
 */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ENGINE_PROTOCOL_VERSION } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, describe, expect, it } from "vitest";
import { type RoutedEngine, routedEngine } from "./index.ts";
import { engineProblem } from "./native-problem.ts";
import { plantedWorker } from "./test-planted.ts";

const dir = mkdtempSync(join(tmpdir(), "native-problem-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe.skipIf(process.platform !== "linux")("a native engine that can't be used", () => {
  const with_ = async (nativePath: string | undefined, mode: "auto" | "wasm" | "native", f: (e: RoutedEngine, wasmRuns: () => boolean, log: string[]) => Promise<void>) => {
    const runner = new JobRunner(), log: string[] = [];
    const e = routedEngine({ runner, name: "engine:p-wasm", nativeName: "engine:p-native", mode, log: (l) => log.push(l), ...(nativePath ? { nativePath } : {}) });
    try {
      await f(e, () => runner.workerInfo().some((w) => w.name === "engine:p-wasm" && w.state !== "stopped" && !!w.pid), log);
    } finally {
      e.close();
    }
  };

  it("an old protocol number: out of date, with what to do, without starting the WebAssembly engine", async () => {
    await with_(plantedWorker(dir, ENGINE_PROTOCOL_VERSION - 3), "auto", async (e, wasmRuns, log) => {
      expect(e.nativeProblem()).toBeUndefined(); // nobody asked yet
      const p = await e.checkNative();
      expect(p).toMatchObject({ kind: "outdated" });
      expect(p!.text).toContain("built for another version of Niulang");
      expect(p!.fix).toContain("pnpm niulang native build"); // a checkout
      expect(p!.text + p!.fix).not.toContain(dir); // no path of the server's computer in what a page shows
      expect(e.nativeDetail()).toContain(`protocol ${ENGINE_PROTOCOL_VERSION - 3}`);
      expect(e.nativeProblem()).toEqual(p);
      expect(await e.checkNative()).toEqual(p);
      expect(log).toHaveLength(1);
      expect(wasmRuns()).toBe(false);
    });
  });

  it("one that doesn't start: an exit, and a file that isn't a program", async () => {
    const text = join(dir, "not-a-program");
    writeFileSync(text, "hello\n");
    chmodSync(text, 0o644);
    for (const path of ["/bin/false", text]) {
      await with_(path, "auto", async (e) => expect(await e.checkNative()).toMatchObject({ kind: "not-started", text: expect.stringContaining("doesn't start") }));
    }
  });

  it("one that fits: nothing to say; it dies while working: stopped", async () => {
    await with_(plantedWorker(dir, ENGINE_PROTOCOL_VERSION, ["info", "shapes", "props"]), "auto", async (e) => {
      expect(await e.checkNative()).toBeUndefined();
      await e.call("props", { shape: "n1" } as never).catch(() => undefined); // the planted one exits on any other message
      expect(e.nativeProblem()).toMatchObject({ kind: "stopped", fix: expect.stringContaining("start Qixi again") });
    });
  }, 120_000);

  it("stopped by a person while it starts: nothing is wrong, and it is used after", async () => {
    const runner = new JobRunner();
    const e = routedEngine({ runner, name: "engine:p-wasm", nativeName: "engine:p-native", mode: "auto", nativePath: plantedWorker(dir, ENGINE_PROTOCOL_VERSION, ["info"]) });
    try {
      const asked = e.checkNative();
      const job = runner.list().find((j) => j.state === "running")!;
      expect(runner.cancel(job.id, "Ben")).toBe(true);
      expect(await asked).toBeUndefined();
      expect(e.nativeOff()).toBeUndefined();
      expect(await e.call("info", {})).toMatchObject({ build: "planted" });
      expect(e.nativeProblem()).toBeUndefined();
    } finally {
      e.close();
    }
  });

  it("ended by a person's Stop: nothing is wrong, it starts again, and a shape from before never names a new one", async () => {
    // Loads shapes (n1, n2, …), says how many triangles their file's text asks for, and can't hear a cancel in an "overlap".
    const path = join(dir, "deaf-worker");
    writeFileSync(path, `#!${process.execPath}
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n"), has = new Map(); let n = 0;
send({ type: "ready", protocol: "qixi-worker/1", title: "deaf", lines: [] });
require("node:readline").createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l), p = m.params ?? {};
  if (m.type === "stop") process.exit(0);
  if (m.type !== "request") return;
  if (m.method === "overlap") for (;;);
  if (m.method === "release") for (const s of p.shapes) has.delete(s);
  if (m.method === "load") has.set("n" + ++n, p.step);
  if (m.method === "props" && !has.has(p.shape)) return send({ type: "error", id: m.id, message: "unknown shape " + p.shape });
  send({ type: "result", id: m.id, result: m.method === "info" ? { protocol: ${ENGINE_PROTOCOL_VERSION}, engine: "occt-native", build: "deaf", methods: ["info", "load", "props", "release", "overlap"], buildOps: [] }
    : m.method === "load" ? { shape: "n" + n } : m.method === "props" ? { of: has.get(p.shape) } : { released: 1 } });
}).on("close", () => process.exit(0));
`, { mode: 0o755 });
    const runner = new JobRunner();
    const e = routedEngine({ runner, name: "engine:p-wasm", nativeName: "engine:p-native", mode: "auto", nativePath: path });
    const load = async (step: string) => (await e.call("load", { step } as never) as unknown as { shape: string }).shape;
    const of = async (shape: string) => (await e.call("props", { shape } as never) as unknown as { of: string }).of;
    try {
      const was = await load("before");
      expect(await of(was)).toBe("before");
      const long = e.call("overlap", {} as never).then(() => "done", (x: Error) => x.message);
      await expect.poll(() => runner.running().length).toBe(1);
      runner.cancel(runner.running()[0]!.id, "Ben");
      expect(await long).toContain("was stopped by Ben");
      const now = await load("after");
      expect(now).not.toBe(was);
      expect(await of(now)).toBe("after");
      await expect(of(was)).rejects.toThrow(); // its file isn't a shape, so the WebAssembly engine can't bring it back
      expect(await e.call("release", { shapes: [was] })).toEqual({ released: 1 });
      expect(await of(now)).toBe("after"); // the other run's shape was not let go for it
      expect(e.nativeOff()).toBeUndefined();
      expect(await e.checkNative()).toBeUndefined();
    } finally {
      e.close();
    }
  }, 120_000);

  it("turned off or not built: nothing is wrong", async () => {
    await with_("/bin/false", "wasm", async (e) => expect(await e.checkNative()).toBeUndefined());
    const was = process.env.NIULANG_ENGINE_NATIVE;
    process.env.NIULANG_ENGINE_NATIVE = join(dir, "none");
    try {
      await with_(undefined, "auto", async (e) => expect(await e.checkNative()).toBeUndefined());
    } finally {
      if (was === undefined) delete process.env.NIULANG_ENGINE_NATIVE;
      else process.env.NIULANG_ENGINE_NATIVE = was;
    }
  });

  it("NIULANG_ENGINE=native: said too, and it doesn't claim another engine answers", async () => {
    await with_("/bin/false", "native", async (e) => {
      const p = await e.checkNative();
      expect(p!.text).toContain("Nothing else is used instead");
      await expect(e.call("info", {})).rejects.toThrow();
    });
  });
});

it("what to do depends on where the engine came from", () => {
  expect(engineProblem("outdated", "server", true).fix).toContain("--engine");
  expect(engineProblem("not-started", "installed", true).fix).toContain("install the newest Qixi again");
  expect(engineProblem("outdated", "setting", true).fix).toContain("NIULANG_ENGINE_NATIVE");
});
