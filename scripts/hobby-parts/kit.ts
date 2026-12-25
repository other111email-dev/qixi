/** Makes one library part through Niulang's own commands, over a running Qixi (see build.ts). */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { wrongPoints } from "../../packages/core/src/plug-check.ts";
import { decodeStepMesh } from "../../packages/step/src/mesh-file.ts";
import { type Actor, connectSession } from "../../packages/core/src/index.ts";
import type { El, P, Plane, V } from "./shapes.ts";

export type Point = { at: V; out: V };
export interface Connect {
  schemaVersion: 1;
  points: Record<string, Point>;
  moving?: { body: string; kind: "turn" | "slide"; origin: V; axis: V; from: number; to: number; source?: string }[];
  light?: { body: string; colour: string };
}
/** One step of a body: up from a plane, cut into it, or turned about the z axis (`turn`: outline in x and z). */
export type Step = { title: string; colour?: string } & (
  | { pad: Plane; draw: El[]; h: number | string; taper?: number; down?: boolean }
  | { cut: Plane; draw: El[]; h: number | string; taper?: number }
  | { turn: P[]; about?: [V, V]; plane?: Plane; smooth?: El[] }
  | { repeat: number; step: V; times: number | string; span: number | string }
);
export interface BodySpec { title: string; colour: string; steps: Step[] }
export interface Source { id: string; title: string; url: string; sha256: string; revision?: string; pages?: string; for: string }
export interface PartSpec {
  name: string;
  description: string;
  keywords: string[];
  /** Zhinü's kind of part. */
  kind: "module" | "led" | "resistor" | "potentiometer" | "switch" | "capacitor" | "other";
  pins: { name: string }[];
  /** Its default sizes, for the README. */
  params?: Record<string, { value: string; note: string }>;
  bodies: BodySpec[];
  connect: (body: (title: string) => string) => Connect;
  /** What was read where, and what was only chosen for looks. */
  sources: Source[];
  sourced: string[];
  chosen: string[];
  gaps: string[];
  footprint?: string;
}

export const AGENT = { kind: "agent", id: "claude-opus-5-6", model: "claude-opus-5-6", provider: "anthropic" } as Actor;
export type Call = (m: string, p: Record<string, unknown>) => Promise<any>; // eslint-disable-line

export async function session(port: number): Promise<{ call: Call; close(): void }> {
  const s = await connectSession(`ws://127.0.0.1:${port}/rpc`, AGENT, WebSocket as never) as unknown as { call: Call; close?(): void };
  return { call: (m, p) => s.call(m, p), close: () => s.close?.() };
}

function draft(s: Step, made: string[]): Record<string, unknown> {
  const sk = (plane: Plane, elements: El[]) => ({ title: `${s.title} outline`, plane, elements });
  if ("pad" in s) return { feature: "pad", title: s.title, sketch: sk(s.pad, s.draw), length: s.h, ...(s.taper ? { taper: s.taper } : {}), ...(s.down ? { reversed: true } : {}) };
  if ("cut" in s) return { feature: "pocket", title: s.title, sketch: sk(s.cut, s.draw), length: s.h, ...(s.taper ? { taper: s.taper } : {}) };
  if ("turn" in s) return { feature: "revolve", title: s.title, sketch: sk(s.plane ?? { origin: [0, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] }, s.smooth ?? s.turn.map((p, i) => ({ id: `p${i + 1}`, type: "line", from: p, to: s.turn[(i + 1) % s.turn.length]! }))), axis: { points: s.about ?? [[0, 0, 0], [0, 0, 1]] } };
  return { feature: "pattern", title: s.title, pattern: "linear", features: made.slice(-s.repeat), direction: s.step, occurrences: s.times, length: s.span };
}

export interface Made { id: string; bodies: Record<string, string>; connect: Connect; ms: number }
export async function make(call: Call, p: PartSpec, library = "shared"): Promise<Made> {
  const cell = (await call("libraries.addPart", { library, name: p.name, kind: p.kind, description: p.description, pins: p.pins, keywords: p.keywords })).cell;
  return draw(call, cell.id as string, p);
}

/** Draws the bodies of a cell; `more`: what the call that makes the cell itself needs. */
export async function draw(call: Call, id: string, p: Pick<PartSpec, "name" | "params" | "bodies" | "connect">, more: Record<string, unknown> = {}): Promise<Made> {
  const t0 = Date.now(), bodies: Record<string, string> = {};
  let params = false;
  for (const b of p.bodies) {
    let body: string | undefined;
    const made: string[] = [];
    for (const s of b.steps) {
      const t = Date.now();
      const d = draft(s, made);
      if (s.title === "Hidden link") d.title = `${b.title}, joined inside`; // Niulang names a body after its first step
      // Parameters need the part to be there: the first step is made with a number, and tied to its parameter after.
      const later = !params && p.params && "pad" in s && typeof s.h === "string" ? s.h : undefined;
      if (later) d.length = 10;
      const r = await call("niulang.feature.add", { item: id, ...more, ...(body ? { body } : { newBody: true }), feature: d }).catch((e: Error) => { throw new Error(`${p.name} / ${b.title} / ${s.title}: ${e.message}`); });
      body = r.tree.body as string;
      const bad = r.features.filter((f: any) => f.status.status === "failed"); // eslint-disable-line
      if (bad.length) throw new Error(`${p.name} / ${b.title} / ${s.title}: ${bad.map((f: any) => f.status.error).join("; ")}`); // eslint-disable-line
      const fid = r.changed.at(-1) as string;
      made.push(fid);
      if (s.colour) await call("niulang.colour.set", { feature: fid, colour: s.colour });
      if (!params && p.params) { await call("niulang.params.set", { item: id, set: Object.fromEntries(Object.entries(p.params).map(([k, v]) => [k, v.value])), notes: Object.fromEntries(Object.entries(p.params).map(([k, v]) => [k, v.note])) }); params = true; if (later) await call("niulang.feature.edit", { feature: fid, set: { length: later } }); }
      if (Date.now() - t > 5000) console.log(`  slow: ${b.title} / ${s.title} ${Date.now() - t} ms`);
    }
    await call("niulang.colour.set", { body, colour: b.colour });
    bodies[b.title] = body!;
  }
  return { id, bodies, connect: p.connect((t) => bodies[t] ?? (() => { throw new Error(`${p.name} has no body ${t}`); })()), ms: Date.now() - t0 };
}

/** Where a wire or a leg can't really go on the shape as built (`dir`: the cell's `views/3d/derived`); batch 47 item 1b. */
export function wrongOn(dir: string, connect: Connect): string[] {
  const tri: number[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".mesh"))) for (const m of decodeStepMesh(readFileSync(join(dir, f))).result.meshes) {
    const at = m.attributes.position.array;
    for (const i of Array.from(m.index.array)) tri.push(at[3 * i]!, at[3 * i + 1]!, at[3 * i + 2]!);
  }
  return tri.length ? wrongPoints(connect, tri) : ["it has no shape to check"];
}
