/**
 * Builds the example "Box with two pins" (Niulang 0260) through the session's own commands in a throwaway knowledge base,
 * and keeps its project folder here (project/): one cell with four bodies, the assembly that joins them, its walkthrough.
 *
 *   node fixtures/examples/box-with-pins/build.ts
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

const ID = "box-with-pins", TITLE = "Box with two pins", out = join(import.meta.dirname, "project");
const tmp = ["kb", "cfg", "cache"].map((n) => mkdtempSync(join(tmpdir(), `qixi-example-${n}-`)));
process.env["ZHINU_CONFIG_DIR"] = tmp[1];
process.env["ZHINU_CACHE_DIR"] = tmp[2];
process.env["ZHINU_FEATURES"] = "niulang";
for (const [p, t] of Object.entries(newKbFiles("Example"))) { mkdirSync(join(tmp[0]!, p, ".."), { recursive: true }); writeFileSync(join(tmp[0]!, p), t); }
const http = await serve(0, {}, { workspace: tmp[0]!, addons: [niulangAddon()] });
const s = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "agent", id: "examples-build", model: "claude-opus-5-6", provider: "anthropic (cloud)", onBehalfOf: "Ben" }, WebSocket as never);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (m: string, p: unknown) => s.call(`niulang.${m}` as never, p as never) as Promise<any>;
type P = [number, number];
const rect = (x0: number, y0: number, x1: number, y1: number) => ([[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]] as [P, P][]).map(([from, to], i) => ({ id: "abcd"[i], type: "line", from, to }));
const circle = (id: string, center: P, radius: number) => ({ id, type: "circle", center, radius });
const HOLES: [string, P][] = [["left", [7, 20]], ["right", [73, 20]]];
const feature = (f: string, title: string, elements: unknown[], z: number, length: number, more = {}) => call("feature.add", { item: ID, itemTitle: TITLE, feature: { feature: f, title, sketch: { title, plane: { origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements }, length }, ...more });
const box = (await feature("pad", "Box", rect(0, 0, 80, 40), 0, 30)).body;
await feature("pocket", "Inside", rect(14, 4, 66, 36), 30, 26, { body: box.id });
await feature("pocket", "Pin holes", HOLES.map(([id, c]) => circle(id, c, 2)), 30, 14, { body: box.id });
const lid = (await feature("pad", "Lid", [...rect(0, 0, 80, 40), ...HOLES.map(([id, c]) => circle(id, c, 2))], 30, 4, { newBody: true })).body;
const pins: { id: string }[] = [];
for (const [k, [, c]] of HOLES.entries()) {
  const name = k ? "Pin 2" : "Pin";
  const pin = (await feature("pad", name, [circle("o", c, 1.9)], 20, 14, { newBody: true })).body;
  await feature("pad", k ? "Head 2" : "Head", [circle("o", c, 4)], 34, 3, { body: pin.id });
  pins.push(pin);
}
await call("assembly.create", { title: TITLE, id: ID, parts: [{ body: box.id }, { body: lid.id }, ...pins.map((x) => ({ body: x.id }))] });
const asm = await call("assembly.get", { item: ID });
console.log(asm.instances.map((i: { alias: string }) => i.alias).join(", "));
const [a, b, p1, p2] = asm.instances.map((i: { id: string }) => i.id);
const add = (mate: unknown) => call("mate.add", { assembly: ID, mate });
await add({ mate: "ground", title: "Box stays", a: { instance: a, ref: "Box start face" } });
await add({ mate: "coincident", title: "Lid on the box", a: { instance: b, ref: "Lid start face" }, b: { instance: a, ref: "Box end face" } });
for (const [id] of HOLES) await add({ mate: "concentric", title: `Lid over the ${id} hole`, a: { instance: b, ref: `Lid side ${id}` }, b: { instance: a, ref: `Pin holes side ${id}` } });
for (const [k, inst] of [p1, p2].entries()) {
  const [id] = HOLES[k]!;
  await add({ mate: "concentric", title: `Pin in the ${id} hole`, a: { instance: inst, ref: `${k ? "Pin 2" : "Pin"} side o` }, b: { instance: b, ref: `Lid side ${id}` } });
  await add({ mate: "coincident", title: `Head of the ${id} pin on the lid`, a: { instance: inst, ref: `${k ? "Head 2" : "Head"} start face` }, b: { instance: b, ref: "Lid end face" } });
}
const w = await call("walkthrough.set", { item: ID, title: "Closing the box", steps: [
  { title: "The parts", text: "A box, a lid and two pins. The pins hold the lid on.", look: [1, -1.4, 0.9] },
  { title: "The box", text: "Stand it with the opening up.", parts: [a] },
  { title: "The lid", text: "Lay it on the box, its two holes over the holes in the box.", parts: [b], direction: [0, 0, 1] },
  { title: "The two pins", text: "Push one into each hole until its head is on the lid.", parts: [p1, p2], direction: [0, 0, 1] },
  { title: "Closed", text: "Pull both pins to open it again." },
] });
console.log(w.text);
if (w.walkthrough.issues.flat().length) throw new Error("a step says something changed");
if (w.walkthrough.order.flat().length || w.walkthrough.walkthrough.steps.some((x: { way?: { unchecked?: string } }) => x.way?.unchecked)) throw new Error("the order doesn't go together, or wasn't checked");
const dir = join(tmp[0]!, "projects", ID);
if (!existsSync(dir)) throw new Error(`the cell isn't at projects/${ID} (${readdirSync(join(tmp[0]!, "projects")).join(", ")})`);
rmSync(out, { recursive: true, force: true });
cpSync(dir, out, { recursive: true });
for (const f of readdirSync(out, { recursive: true, withFileTypes: true })) if (f.isFile() && readFileSync(join(f.parentPath, f.name), "latin1").includes(homedir())) throw new Error(`${f.name} names this computer's home folder: don't commit it`);
s.close();
serverEngine().close();
http.close();
