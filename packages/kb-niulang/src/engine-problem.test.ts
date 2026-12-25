/**
 * An out-of-date native engine through the one command API (batch 44 E, Niulang 0239): `niulang.engine.get` for the
 * page, the agent's tool, the chat's context line and `pnpm niulang native status`. The engine is a planted script.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ENGINE_PROTOCOL_VERSION, type NiulangSessionMethods } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { plantedWorker } from "../../niulang-engine/src/test-planted.ts";
import { NIULANG_ADDON_ID, niulangAccess, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };

describe.skipIf(process.platform !== "linux")("an out-of-date native engine", () => {
  let dir: string, planted: string, http: Server, url: string;
  const addon = niulangAddon();
  const was = { native: process.env.NIULANG_ENGINE_NATIVE, mode: process.env.NIULANG_ENGINE };
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "engine-problem-"));
    planted = plantedWorker(dir, ENGINE_PROTOCOL_VERSION - 3);
    process.env.NIULANG_ENGINE_NATIVE = planted;
    delete process.env.NIULANG_ENGINE;
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = join(dir, "config");
    const kb = join(dir, "kb");
    for (const [p, t] of Object.entries(newKbFiles("Engine test"))) {
      mkdirSync(join(kb, p, ".."), { recursive: true });
      writeFileSync(join(kb, p), t);
    }
    http = await serve(0, {}, { workspace: kb, addons: [addon] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    for (const [k, v] of [["NIULANG_ENGINE_NATIVE", was.native], ["NIULANG_ENGINE", was.mode]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    delete process.env.ZHINU_FEATURES;
    delete process.env.ZHINU_CONFIG_DIR;
    rmSync(dir, { recursive: true, force: true });
  });

  it("the page and the agent are told, in the same words; the chat's context has a line", async () => {
    const c = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never);
    try {
      const { problem } = await c.call("niulang.engine.get", {});
      expect(problem).toMatchObject({ kind: "outdated", fix: expect.stringContaining("NIULANG_ENGINE_NATIVE") });
      expect(JSON.stringify(problem)).not.toContain(dir);
      const tool = NIULANG_TOOLS.find((t) => t.name === "niulang_engine")!;
      const said = await tool.run({}, ((m: string, p: object) => c.call(`niulang.${m}` as never, p as never)) as never);
      expect(said).toContain(problem!.text);
      expect(said).toContain("native status");
      expect(addon.context!("Ben")).toBeUndefined(); // nothing open: no context, so no line either
      await c.call("niulang.feature.add", { item: "plate", itemTitle: "Plate", feature: { feature: "pad", length: 2, sketch: { title: "P", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "c", type: "circle", center: [0, 0], radius: 5 }] } } } as never);
      await c.call("niulang.view.set", { item: "plate" } as never);
      expect(addon.context!("Ben")).toContain(`Niulang's engine: ${problem!.text}`);
    } finally {
      c.close();
    }
  }, 120_000);

  it("anyone who may look may ask", () => expect(niulangAccess("niulang.engine.get", {})).toBe("viewer"));

  it("pnpm niulang native status says it, with the details; a missing one is still 'not built'", () => {
    const run = (env: NodeJS.ProcessEnv, ...a: string[]) => execFileSync(process.execPath, ["--no-warnings", join(import.meta.dirname, "cli.ts"), "native", "status", ...a], { encoding: "utf8", env: { ...process.env, ...env } });
    const out = run({});
    expect(out).toContain("built for another version of Niulang");
    expect(out).toContain(`protocol ${ENGINE_PROTOCOL_VERSION - 3}`);
    expect(out).toContain("the server would use the WebAssembly worker for everything");
    // One engine, one answer: the one the setting names isn't also "not built" (batch 44 fx3).
    expect(out).toContain(`native worker from NIULANG_ENGINE_NATIVE: ${planted}`);
    expect(out).not.toContain("not built");
    expect(run({ NIULANG_ENGINE_NATIVE: "/bin/false" })).toContain("doesn't start");
    expect(run({ NIULANG_ENGINE_NATIVE: "/bin/false", NIULANG_ENGINE: "native" })).toContain("would refuse");
    expect(run({ NIULANG_ENGINE_NATIVE: join(dir, "none") })).not.toContain("faster engine");
    expect(run({ NIULANG_ENGINE_NATIVE: join(dir, "none") })).toContain("which isn't there");
    expect(run({ NIULANG_ENGINE_NATIVE: plantedWorker(dir, ENGINE_PROTOCOL_VERSION) })).toContain("the server would use the native worker");
  }, 60_000);
});
