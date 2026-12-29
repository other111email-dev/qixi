/** A throwaway knowledge base served as Qixi serves one, with parts for the strength tests (Niulang 0251). Tests only. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods, StrengthView, Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { niulangAddon } from "./session-addon.ts";
import { stopStrength } from "./strength.ts";

export type P = [number, number];
export const xy = { origin: [0, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 };
/** A closed outline from its corners; its sides are a, b, c, … from the first corner. */
export const outline = (title: string, pts: P[], circles: { c: P; r: number }[] = []) => ({
  title, plane: xy,
  elements: [
    ...pts.map((p, i) => ({ id: String.fromCharCode(97 + i), type: "line" as const, from: p, to: pts[(i + 1) % pts.length]! })),
    ...circles.map((x, i) => ({ id: `h${i}`, type: "circle" as const, center: x.c, radius: x.r })),
  ],
});
export const box = (x: number, y: number): P[] => [[0, 0], [x, 0], [x, y], [0, y]];

export async function strengthKb(features = "niulang,niulang-checks") {
  const was = { f: process.env.ZHINU_FEATURES, c: process.env.ZHINU_CONFIG_DIR, d: process.env.NIULANG_STRENGTH_DIR };
  process.env.ZHINU_FEATURES = features;
  const cfg = (process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-")));
  const dir = mkdtempSync(join(tmpdir(), "niulang-strength-"));
  // Under the home folder: FreeCAD's Flatpak doesn't see /tmp.
  const base = join(homedir(), ".cache", "niulang");
  mkdirSync(base, { recursive: true });
  const cache = (process.env.NIULANG_STRENGTH_DIR = mkdtempSync(join(base, "strength-test-")));
  for (const [p, t] of Object.entries(newKbFiles("Strength test"))) {
    mkdirSync(join(dir, p, ".."), { recursive: true });
    writeFileSync(join(dir, p), t);
  }
  const http: Server = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
  const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  const as = (a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
  const b = await as({ kind: "human", id: "Ben" });
  /** Runs and waits; the answer, or the reason there is none. */
  const run = async (item: string): Promise<StrengthView> => {
    let v = await b.call("niulang.strength.run", { item });
    while (v.job && (v.job.state === "running" || v.job.state === "stopping")) {
      await new Promise((ok) => setTimeout(ok, 150));
      v = await b.call("niulang.strength.get", { item });
    }
    if (v.job) throw new Error(v.job.error ?? v.job.state);
    return v;
  };
  /** The number of the face whose middle is nearest a place. */
  const face = async (body: string, at: Vec3) => {
    const { faces } = await b.call("niulang.body.faces", { body, limit: 200 });
    const d = (f: (typeof faces)[number]) => Math.hypot(...f.at.map((x, k) => x - at[k]!));
    return faces.reduce((x, y) => (d(y) < d(x) ? y : x)).face;
  };
  const close = async () => {
    await stopStrength();
    b.close();
    serverEngine().close();
    http.close();
    for (const [k, v] of [["ZHINU_FEATURES", was.f], ["ZHINU_CONFIG_DIR", was.c], ["NIULANG_STRENGTH_DIR", was.d]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    for (const d of [dir, cfg, cache]) rmSync(d, { recursive: true, force: true });
  };
  return { b, as, url, dir, cache, run, face, close };
}
export type StrengthKb = Awaited<ReturnType<typeof strengthKb>>;

/** The surface point nearest a place: its von Mises stress (MPa) and movement (mm). */
export async function near(k: StrengthKb, item: string, at: Vec3) {
  const { field: f } = await k.b.call("niulang.strength.field", { item });
  let i = 0, d = Infinity;
  for (let j = 0; j < f!.stress.length; j++) {
    const x = Math.hypot(...at.map((v, c) => v - f!.position[3 * j + c]!));
    if (x < d) { d = x; i = j; }
  }
  return { stress: f!.stress[i]!, move: f!.move.slice(3 * i, 3 * i + 3) as Vec3, at: f!.position.slice(3 * i, 3 * i + 3) as Vec3 };
}
/** For the report: expected, got and how far off, one line each (`STRENGTH_REPORT=1` prints them). */
export function compare(what: string, expected: number, got: number): number {
  const off = (got - expected) / expected;
  if (process.env.STRENGTH_REPORT) process.stdout.write(`TEXTBOOK | ${what} | ${expected.toPrecision(5)} | ${got.toPrecision(5)} | ${(100 * off).toFixed(2)} %\n`);
  return Math.abs(off);
}
