/**
 * A scene's bodies as the parts they become in Qixi (Niulang 0270): a pad for a box or a cylinder, else a mesh, and one
 * part for all bodies of one shape and colour. It writes meshes out as text, so a host runs it off its main thread.
 */
import type { Transform } from "./format.ts";
import { compose, IDENTITY } from "./geom.ts";
import { formMesh, type Scene, type SceneBody } from "./scene.ts";
import { shapePad } from "./shapes.ts";

/** Choices: how many things and how many different ones a world may bring; each different one is a cell of its own. */
export const WORLD_THINGS = 400, WORLD_KINDS = 100;

export interface SceneKind { title: string; pad?: ReturnType<typeof shapePad>; /** The mesh as OBJ, mm. */ obj?: string; colour?: string }
export interface SceneThing {
  title: string; /** Which of `kinds`. */ kind: number; at: Transform; loose: boolean; grams?: number; massFrom?: string;
  /** The least of its shapes' frictions. */
  friction?: number; from?: string; shapes: number;
}
export interface SceneParts extends Pick<Scene, "title" | "up" | "gravity" | "floor" | "notes"> { kinds: SceneKind[]; things: SceneThing[] }

const r = (x: number) => Number(x.toFixed(6)) || 0;

/** What part a body is made as, and where that part's zero is in the body. */
function madeAs(b: SceneBody): { key: string; kind: SceneKind; at: Transform } {
  const [one] = b.touch, colour = b.touch.every((x) => x.colour === one!.colour) ? one!.colour : undefined, more = { title: b.title, ...(colour ? { colour } : {}) };
  if (b.touch.length === 1 && (one!.type === "box" || one!.type === "cylinder")) {
    const h = r(one!.type === "box" ? one!.size[2] : one!.height), shape = one!.type === "box" ? { type: "box" as const, size: [r(one!.size[0]), r(one!.size[1]), h] as [number, number, number] } : { type: "cylinder" as const, radius: r(one!.radius), height: h };
    try { return { key: JSON.stringify([shape, colour]), kind: { ...more, pad: shapePad(shape) }, at: compose(one!.at, { ...IDENTITY, translate: [0, 0, -h / 2] }) }; } catch (e) { throw new Error(`${b.title}: ${(e as Error).message}`, { cause: e }); }
  }
  let n = 1;
  const out: string[] = [];
  for (const s of b.touch) {
    const m = formMesh(s);
    for (let i = 0; i < m.position.length; i += 3) out.push(`v ${r(m.position[i]!)} ${r(m.position[i + 1]!)} ${r(m.position[i + 2]!)}`);
    for (let i = 0; i < m.index.length; i += 3) out.push(`f ${m.index[i]! + n} ${m.index[i + 1]! + n} ${m.index[i + 2]! + n}`);
    n += m.position.length / 3;
  }
  const obj = out.join("\n");
  return { key: `${colour ?? ""}\n${obj}`, kind: { ...more, obj }, at: IDENTITY };
}

export function sceneParts(s: Scene): SceneParts {
  const bodies = s.bodies.filter((b) => b.touch.length), kinds: SceneKind[] = [], known = new Map<string, number>();
  if (bodies.length > WORLD_THINGS) throw new Error(`it has ${bodies.length} things: at most ${WORLD_THINGS} come in at once`);
  const things = bodies.map((b): SceneThing => {
    const { key, kind, at } = madeAs(b), f = b.touch.flatMap((x) => (x.friction === undefined ? [] : [x.friction]));
    let k = known.get(key);
    if (k === undefined) {
      if (kinds.length === WORLD_KINDS) throw new Error(`it has things of more than ${WORLD_KINDS} kinds: at most ${WORLD_KINDS} come in at once`);
      known.set(key, (k = kinds.push(kind) - 1));
    }
    const loose = b.held === "loose", from = b.touch[0]!.from;
    return {
      title: b.title, kind: k, at: compose(b.at, at), loose, shapes: b.touch.length,
      ...(loose && b.mass ? { grams: b.mass.grams, ...(b.massFrom ? { massFrom: b.massFrom } : {}) } : {}),
      ...(f.length ? { friction: Math.min(...f), ...(from ? { from } : {}) } : {}),
    };
  });
  return { title: s.title, up: s.up, gravity: s.gravity, ...(s.floor ? { floor: s.floor } : {}), notes: s.notes, kinds, things };
}
