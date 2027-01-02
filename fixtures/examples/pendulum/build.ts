/**
 * Builds the example "Pendulum" (Niulang 0258; Ben, 2026-12-25: "do we have pendulum demo that obviously shows gravity and physics sim?") through the session's own commands in a throwaway knowledge base,
 * and keeps its project folder here (project/): one cell with two bodies, the assembly that joins them, its motion without a motor.
 *
 *   node fixtures/examples/pendulum/build.ts
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { connectSession } from "../../../packages/core/src/index.ts";
import { newKbFiles } from "../../../packages/kb/src/index.ts";
import { niulangAddon } from "../../../packages/kb-niulang/src/session-addon.ts";
import { serverEngine } from "../../../packages/niulang-engine/src/index.ts";
import { serve } from "../../../packages/server/src/index.ts";

const ID = "pendulum", out = join(import.meta.dirname, "project");
const tmp = ["kb", "cfg", "cache"].map((n) => mkdtempSync(join(tmpdir(), `qixi-example-${n}-`)));
process.env["ZHINU_CONFIG_DIR"] = tmp[1];
process.env["ZHINU_CACHE_DIR"] = tmp[2];
process.env["ZHINU_FEATURES"] = "niulang,niulang-motion";
for (const [p, t] of Object.entries(newKbFiles("Example"))) { mkdirSync(join(tmp[0]!, p, ".."), { recursive: true }); writeFileSync(join(tmp[0]!, p), t); }
const http = await serve(0, {}, { workspace: tmp[0]!, addons: [niulangAddon()] });
const s = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "agent", id: "examples-build", model: "claude-opus-5-6", provider: "anthropic (cloud)", onBehalfOf: "Ben" }, WebSocket as never);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (m: string, p: unknown) => s.call(`niulang.${m}` as never, p as never) as Promise<any>;
const pts = (list: [number, number][]) => list.map((p, i) => ({ id: String.fromCharCode(97 + i), type: "line", from: p, to: list[(i + 1) % list.length] }));
const rect = (x0: number, y0: number, x1: number, y1: number) => pts([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
/** Seen from the front: x to the right, z up. */
const front = (y: number) => ({ origin: [0, y, 0], normal: [0, -1, 0], xDir: [1, 0, 0] });
const PIVOT = 160, LONG = 110, LEAN = (60 * Math.PI) / 180;
const pin = { id: "pin", type: "circle", center: [0, PIVOT], radius: 3 };
/** A point of the pendulum as it hangs (x across, down from the pivot), leant 60° to the right, where it is let go. */
const leant = (x: number, down: number): [number, number] => [x * Math.cos(LEAN) + down * Math.sin(LEAN), PIVOT + x * Math.sin(LEAN) - down * Math.cos(LEAN)].map((v) => +v.toFixed(3)) as [number, number];
const pad = (title: string, elements: unknown[], plane: unknown, length: number, more = {}) => call("feature.add", { item: ID, itemTitle: "Pendulum", feature: { feature: "pad", title, sketch: { title, plane, elements }, length }, ...more });
const stand = (await pad("Post", [...pts([[-16, 0], [16, 0], [10, PIVOT + 12], [-10, PIVOT + 12]]), pin], front(0), 10)).body;
await pad("Foot", rect(-60, -40, 60, 30), { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, 8, { body: stand.id });
const rod = (await pad("Rod", [...pts([leant(-6, -8), leant(6, -8), leant(6, LONG - 14), leant(-6, LONG - 14)]), pin], front(-10), 6, { newBody: true })).body;
await pad("Bob", [{ id: "bob", type: "circle", center: leant(0, LONG), radius: 18 }], front(-10), 14, { body: rod.id });
await call("params.set", { item: ID, material: "aluminium" });
await call("assembly.create", { title: "Pendulum", id: ID, parts: [{ body: stand.id }, { body: rod.id }] });
const asm = await call("assembly.get", { item: ID }), [a, b] = asm.instances.map((i: { id: string }) => i.id);
const add = (mate: unknown) => call("mate.add", { assembly: ID, mate });
await add({ mate: "ground", title: "Stand stays", a: { instance: a, ref: "Post start face" } });
await add({ mate: "concentric", title: "Shaft", a: { instance: b, ref: "Rod side pin" }, b: { instance: a, ref: "Post side pin" } });
await add({ mate: "coincident", title: "Rod on the post", a: { instance: b, ref: "Rod start face" }, b: { instance: a, ref: "Post end face" } });
let v = await call("motion.get", { item: ID });
v = await call("motion.set", { item: ID, seconds: 5 });
console.log(v.text);
if (v.blocked.length) throw new Error("the example can't run");
v = await call("motion.run", { item: ID });
while (v.job?.state === "running") { await new Promise((ok) => setTimeout(ok, 200)); v = await call("motion.get", { item: ID }); }
console.log(v.text);
if (v.job) throw new Error(v.job.error);
const dir = join(tmp[0]!, "projects", ID);
if (!existsSync(dir)) throw new Error(`the cell isn't at projects/${ID} (${readdirSync(join(tmp[0]!, "projects")).join(", ")})`);
rmSync(out, { recursive: true, force: true });
cpSync(dir, out, { recursive: true });
rmSync(join(out, ID, "views/assembly/derived"), { recursive: true, force: true }); // whoever adds it presses Run
for (const f of readdirSync(out, { recursive: true, withFileTypes: true })) if (f.isFile() && readFileSync(join(f.parentPath, f.name), "latin1").includes(homedir())) throw new Error(`${f.name} names this computer's home folder: don't commit it`);
s.close();
serverEngine().close();
http.close();
for (const d of tmp) rmSync(d, { recursive: true, force: true });
process.exit(0);
