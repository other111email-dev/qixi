/**
 * Builds the example "Toy car in a yard" (Niulang 0270) through the session's own commands in a throwaway knowledge base,
 * and keeps its project folder here (project/): the car, its two parts, and the yard with a part for each thing in it.
 * It drives the car before it keeps it: forward, a turn, and up the ramp.
 *
 *   node fixtures/examples/toy-car/build.ts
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

const ID = "toy-car", YARD = `${ID}-yard`, from = "chosen for this example, not a real car's", out = join(import.meta.dirname, "project");
const tmp = ["kb", "cfg", "cache"].map((n) => mkdtempSync(join(tmpdir(), `qixi-example-${n}-`)));
process.env["ZHINU_CONFIG_DIR"] = tmp[1];
process.env["ZHINU_CACHE_DIR"] = tmp[2];
process.env["ZHINU_FEATURES"] = "niulang,niulang-motion";
for (const [p, t] of Object.entries(newKbFiles("Example"))) { mkdirSync(join(tmp[0]!, p, ".."), { recursive: true }); writeFileSync(join(tmp[0]!, p), t); }
const http = await serve(0, {}, { workspace: tmp[0]!, addons: [niulangAddon()] });
const s = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "agent", id: "examples-build", model: "claude-opus-5-6", provider: "anthropic (cloud)", onBehalfOf: "Ben" }, WebSocket as never);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (m: string, p: unknown) => s.call(`niulang.${m}` as never, p as never) as Promise<any>;
const circle = (id: string, x: number, y: number, r: number) => ({ id, type: "circle", center: [x, y], radius: r });
const pts = (list: [number, number][]) => list.map((p, i) => ({ id: String.fromCharCode(97 + i), type: "line", from: p, to: list[(i + 1) % list.length] }));
const pad = (item: string, itemTitle: string, title: string, plane: unknown, elements: unknown[], length: number, more = {}) => call("feature.add", { item, itemTitle, named: true, feature: { feature: "pad", title, sketch: { title, plane, elements }, length }, ...more });

// The car first: its project is the example's. Seen from its right side: x forward, z up; the post in front carries the camera.
await call("assembly.create", { title: "Toy car in a yard", id: ID, parts: [] });
const folder = ID, side = { origin: [0, 30, 0], normal: [0, -1, 0], xDir: [1, 0, 0] };
await pad(`${ID}-chassis`, "Toy car chassis", "Chassis", side, [...pts([[-60, 12], [60, 12], [60, 50], [48, 50], [48, 34], [-60, 34]]), circle("rear", -40, 20, 2), circle("front", 40, 20, 2)], 60, { project: folder });
await pad(`${ID}-wheel`, "Toy car wheel", "Wheel", { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, [circle("rim", 0, 0, 20), circle("bore", 0, 0, 2)], 12, { project: folder });
await call("params.set", { item: `${ID}-chassis`, material: "PLA" });
await call("params.set", { item: `${ID}-wheel`, material: "PLA" });
await call("colour.set", { item: `${ID}-chassis`, colour: "#3b82c4" });
await call("colour.set", { item: `${ID}-wheel`, colour: "#2b2f36" });
await call("assembly.add", { assembly: ID, item: `${ID}-chassis` });
await call("assembly.add", { assembly: ID, item: `${ID}-wheel`, qty: 4 });
const [body, ...wheels] = (await call("assembly.get", { item: ID })).instances.map((i: { id: string }) => i.id) as string[];
const mate = (m: unknown) => call("mate.add", { assembly: ID, mate: m });
await mate({ mate: "ground", title: "Chassis stays", a: { instance: body, ref: "Chassis start face" } });
for (const [i, [name, bore, face, flip]] of ([["Front left", "front", "Chassis start face", true], ["Front right", "front", "Chassis end face", false], ["Rear left", "rear", "Chassis start face", true], ["Rear right", "rear", "Chassis end face", false]] as const).entries()) {
  await mate({ mate: "concentric", title: `${name} axle`, a: { instance: wheels[i], ref: "Wheel side bore" }, b: { instance: body, ref: `Chassis side ${bore}` }, flip });
  await mate({ mate: "coincident", title: `${name} wheel`, a: { instance: wheels[i], ref: "Wheel start face" }, b: { instance: body, ref: face } });
}

// The yard: the ramp goes up to a deck; loose boxes, and two walls.
await call("assembly.create", { title: "Yard for the toy car", id: YARD, parts: [], project: folder });
const shape = async (title: string, shape: unknown, at: number[], colour: string, more = {}) => {
  const had = new Set((await call("assembly.get", { item: YARD })).instances.map((i: { id: string }) => i.id));
  await call("assembly.shape", { assembly: YARD, title, shape, at, friction: 0.7, from, ...more });
  const made = (await call("assembly.get", { item: YARD })).instances.find((i: { id: string }) => !had.has(i.id));
  await call("colour.set", { item: made.view.item.id, colour });
};
await shape("Ramp", { type: "ramp", size: [400, 260, 60] }, [600, 0, 0], "#d9a441");
await shape("Deck", { type: "box", size: [300, 260, 60] }, [950, 0, 0], "#b9bdc4");
await shape("Big box", { type: "box", size: [120, 120, 120] }, [350, 380, 0], "#7a5c3e");
for (const [i, at] of [[250, -300, 0], [300, -300, 0], [275, -300, 40], [500, -380, 0]].entries()) await shape(`Loose box ${i + 1}`, { type: "box", size: [40, 40, 40] }, at, "#c94f3d", { grams: 25 });
await shape("Back wall", { type: "wall", length: 1200, height: 80, thick: 20 }, [500, 650, 0], "#8a8f98");
await shape("Side wall", { type: "wall", length: 1200, height: 80, thick: 20 }, [500, -650, 0], "#8a8f98");
await call("motion.set", { item: YARD, floor: { friction: 0.7, from } });

let v = await call("motion.set", { item: ID, seconds: 3, world: { assembly: YARD, at: [0, 0, 0], front: [1, 0, 0] }, camera: { part: body, at: [61, 0, 45], look: [1, 0, -0.15], angle: 50, from } });
for (const w of wheels) v = await call("motion.set", { item: ID, surface: { part: w, friction: 0.8, from } });
for (const j of v.joints) v = await call("motion.set", { item: ID, motor: { joint: j.id, drive: "speed", value: 720, limit: 60, from } });
console.log(v.text);
if (v.blocked.length || v.world.blocked.length) throw new Error("the example can't be driven");
const went = async (forward: number, turn: number, seconds: number) => { const x = await call("motion.steer", { item: ID, forward, turn, seconds, wait: true }); console.log(x.text, `pace ${x.pace.toFixed(2)}`); return x.state; };
await call("motion.drive", { item: ID });
const a = await went(0, 0, 0.3), b = await went(1, 0, 1), c = await went(0, 1, 1);
if (!(b.at[0] - a.at[0] > 150) || Math.abs(c.heading - b.heading) < 20) throw new Error("it doesn't drive or turn");
await call("motion.park", {});
await call("motion.drive", { item: ID });
if (!((await went(1, 0, 4)).at[2] > 70)) throw new Error("it doesn't get up the ramp");
await call("motion.park", {});
const dir = join(tmp[0]!, "projects", ID);
if (!existsSync(join(dir, ID))) throw new Error(`the cell isn't at projects/${ID}/${ID} (${readdirSync(join(tmp[0]!, "projects")).join(", ")})`);
rmSync(out, { recursive: true, force: true });
cpSync(dir, out, { recursive: true });
for (const f of readdirSync(out, { recursive: true, withFileTypes: true })) if (f.isFile() && readFileSync(join(f.parentPath, f.name), "latin1").includes(homedir())) throw new Error(`${f.name} names this computer's home folder: don't commit it`);
s.close();
serverEngine().close();
http.close();
for (const d of tmp) rmSync(d, { recursive: true, force: true });
process.exit(0);
