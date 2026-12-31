/** What the "Can it be made?" tests share (batch 44 n1): a throwaway workspace with its own server, and parts drawn by hand-known numbers. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Making, MakeReport, NiulangSessionMethods } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, expect } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "claude-opus-5-6", model: "claude-opus-5-6", provider: "anthropic" } as Actor;
const to = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
type S = Awaited<ReturnType<typeof to>>;
export type P = [number, number];
export type V = [number, number, number];
export const on = (z: number, title: string, elements: unknown[]) => ({ title, plane: { origin: [0, 0, z] as V, normal: [0, 0, 1] as V, xDir: [1, 0, 0] as V }, elements });
export const poly = (...p: P[]) => p.map((a, i) => ({ id: `s${i}`, type: "line", from: a, to: p[(i + 1) % p.length]! }));
export const rect = (x: number, y: number, w: number, h: number) => poly([x, y], [x + w, y], [x + w, y + h], [x, y + h]);
export const circle = (x: number, y: number, r: number) => [{ id: "c", type: "circle", center: [x, y] as P, radius: r }];
export const pad = (title: string, z: number, e: unknown[], length: number) => ({ title, feature: "pad", sketch: on(z, `${title} outline`, e), length });
export const cut = (title: string, z: number, e: unknown[], length: number) => ({ title, feature: "pocket", sketch: on(z, `${title} outline`, e), length });
export const through = (title: string, z: number, e: unknown[]) => ({ title, feature: "pocket", sketch: on(z, `${title} outline`, e), type: "through-all" });
/** Standing in the XZ plane, 10 mm along Y. */
export const side = (title: string, e: unknown[], length = 10) => ({ title, feature: "pad", sketch: { title: `${title} outline`, plane: { origin: [0, 0, 0] as V, normal: [0, -1, 0] as V, xDir: [1, 0, 0] as V }, elements: e }, length });

export const JLC: Making = { process: "fdm", technology: "jlc3dp-fdm" }, PRUSA: Making = { process: "fdm", technology: "prusa-fdm-0.4" }, CNC: Making = { process: "milling", technology: "jlccnc-cnc-milling" };
export const plate = pad("Plate", 0, rect(0, 0, 40, 30), 5);

/** Call inside a describe: starts the server before its tests and removes everything after. */
export function makeBench() {
  let dir: string, http: Server, url: string, b: S, a: S;
  let n = 0;
  const part = async (features: object[], material?: string) => {
    const item = `part-${++n}`;
    const id: Record<string, string> = {};
    for (const f of features) {
      const r = await b.call("niulang.feature.add", { item, itemTitle: `Part ${n}`, feature: f as never });
      expect(r.features.at(-1)!.status, JSON.stringify(r.features.at(-1)!.status)).toMatchObject({ status: "ok" });
      id[(f as { title: string }).title] = r.changed[0]!;
    }
    if (material) await b.call("niulang.params.set", { item, material });
    return { item, id };
  };
  const check = (item: string, making: Making) => b.call("niulang.make.check", { item, making });
  const only = (r: MakeReport) => { expect(r.bodies, r.text).toHaveLength(1); expect(r.bodies[0]!.error).toBeUndefined(); return r.bodies[0]!.findings; };
  const state = (r: MakeReport) => Object.fromEntries(r.bodies[0]!.checks.map((c) => [c.check, c.state]));
  const tool = (args: Record<string, unknown>) => NIULANG_TOOLS.find((t) => t.name === "niulang_make")!.run(args as never, ((m: string, p: object) => a.call(`niulang.${m}` as never, p as never)) as never);

  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    const base = join(homedir(), ".cache", "niulang", "tests");
    mkdirSync(base, { recursive: true });
    dir = mkdtempSync(join(base, "make-"));
    for (const [p, t] of Object.entries(newKbFiles("Make test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    b = await to(url, ben);
    a = await to(url, agent);
  }, 120_000);
  afterAll(() => {
    b?.close(); a?.close();
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });
  return { part, check, only, state, tool, dir: () => dir, b: () => b };
}
