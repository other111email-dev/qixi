/**
 * How long the first Keep of a measurement takes on a freshly started server (batch 45 K), over the page's own calls:
 * a session on a throwaway knowledge base, the tools spec's cube, the item opened, a pause, then Keep twice
 * (`niulang.measure` with `show`, and the `measurements.get` after it).
 *
 *   node packages/kb-niulang/src/keep-bench.ts [--pause 4000] [--json]      NIULANG_ENGINE=wasm|native picks the engine
 */
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectSession } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { niulangAddon } from "./session-addon.ts";

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const pause = Number(opt("--pause") ?? 4000);
const tmp = mkdtempSync(join(tmpdir(), "niulang-keep-"));
process.env.ZHINU_CONFIG_DIR = join(tmp, "cfg");
process.env.ZHINU_FEATURES = "all";
const kb = join(tmp, "kb");
cpSync(join(import.meta.dirname, "../../../fixtures/niulang/ecc83-kb"), kb, { recursive: true });

const addon = niulangAddon();
const http = await serve(0, {}, { workspace: kb, addons: [addon] });
addon.warm(); // the page's HTML was asked for
const client = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never) as unknown as { call(m: string, p: unknown): Promise<never>; close(): void };
const rows: { step: string; ms: number }[] = [];
const timed = async (step: string, m: string, p: unknown) => {
  const t = performance.now();
  const r = await client.call(m, p);
  rows.push({ step, ms: Math.round(performance.now() - t) });
  return r as unknown;
};
const item = "keep-bench";
const square = { title: "Square", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [-10, -10], to: [10, -10] }, { id: "right", type: "line", from: [10, -10], to: [10, 10] },
  { id: "top", type: "line", from: [10, 10], to: [-10, 10] }, { id: "left", type: "line", from: [-10, 10], to: [-10, -10] },
] };
const hole = { title: "Hole", plane: { origin: [0, 0, 20], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "c", type: "circle", center: [0, 0], radius: 3 }] };
await timed("feature.add pad", "niulang.feature.add", { item, itemTitle: "Keep bench", feature: { feature: "pad", title: "Block", sketch: square, length: 20 } });
await timed("feature.add bore", "niulang.feature.add", { item, feature: { feature: "pocket", title: "Bore", type: "through-all", sketch: hole } });
const open = async (n: string) => {
  await timed(`${n}: item.get`, "niulang.item.get", { item });
  await timed(`${n}: measurements.get`, "niulang.measurements.get", { item });
};
await timed("open: view.set", "niulang.view.set", { item });
await open("open");
await new Promise((r) => setTimeout(r, pause));
const keep = async (n: string, z: number) => {
  const got = (await client.call("niulang.item.get", { item })) as { bodies: { body: { id: string } }[] };
  const a = { body: got.bodies[0]!.body.id, edgeFaces: [0, 1] };
  await timed(`${n}: measure`, "niulang.measure", { item, a, b: { point: [10, 0, z] }, show: true });
  await timed(`${n}: measurements.get`, "niulang.measurements.get", { item });
};
try {
  await keep("first Keep", 20);
  await keep("second Keep", 10);
} finally {
  if (args.includes("--json")) console.log(JSON.stringify(rows));
  else for (const r of rows) console.log(`${r.step.padEnd(32)} ${String(r.ms).padStart(6)} ms`);
  client.close();
  http.close();
  (await import("@niulang/engine")).serverEngine().close();
  setTimeout(() => (rmSync(tmp, { recursive: true, force: true }), process.exit(0)), 300);
}
