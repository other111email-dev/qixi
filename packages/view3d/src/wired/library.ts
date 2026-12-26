/**
 * Library shapes for the wired-up view (batch 45 N): a part's bodies as Niulang shows them (`item.get`: their colours,
 * face by face), each a group named by its body's id, so `Connect` finds the knob, the cap and the lens. A shape that
 * can't be read is drawn as a stand-in.
 */
import * as THREE from "three";
import { isCornerRef, type ItemView } from "@niulang/core";
import { colourRuns, materialOf, stepFaces, type OcctMesh } from "@qixi/step";
import type { WiringPart, WiringView } from "@zhinu/core";
import { colourVertices } from "../colour-vertices.ts";
import { facesInfo, refFaces } from "../faces.ts";
import { loadStep, paintFaces } from "../viewer.ts";
import { bandsOf } from "./shapes.ts";

const f32 = (a: ArrayLike<number>) => (a instanceof Float32Array ? a : Float32Array.from(a));

function meshOf(m: OcctMesh): THREE.Mesh {
  const index = Uint32Array.from(m.index.array), grey: [number, number, number] = [0.6, 0.6, 0.6];
  // Duller than a part's own view: there is nothing round it here for metal to mirror.
  const look = (c: [number, number, number] | null | undefined) => { const k = c ? materialOf(c) : undefined; return k && k.metalness > 0.5 ? { roughness: 0.4, metalness: 0.25 } : { roughness: 0.65, metalness: 0.05 }; };
  const cv = colourVertices(f32(m.attributes.position.array), m.attributes.normal ? f32(m.attributes.normal.array) : undefined, index, colourRuns(m), (r) => ({ color: r.color ? [r.color[0], r.color[1], r.color[2]] : grey, ...look(r.color) }));
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(cv.position, 3));
  if (cv.normal) g.setAttribute("normal", new THREE.BufferAttribute(cv.normal, 3));
  g.setAttribute("color", new THREE.BufferAttribute(cv.color, 3));
  g.setIndex(new THREE.BufferAttribute(cv.index, 1));
  if (!cv.normal) g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, ...(cv.oneLook ?? { roughness: 0.6, metalness: 0.1 }), side: THREE.DoubleSide }));
}

/** A resistor's four bands say its value, the last 5 %; undefined for other bodies or a value that isn't read. */
function bandColour(p: WiringPart, title: string | undefined): string | undefined {
  const n = p.kind === "resistor" ? /Band (\d)/i.exec(title ?? "")?.[1] : undefined, b = n && bandsOf(p.value);
  return b ? [...b, "#c79a3a"][Number(n) - 1] : undefined;
}

async function groupOf(p: WiringPart, item: ItemView): Promise<THREE.Group> {
  const bodies = await Promise.all(item.bodies.map(async (b) => {
    const step = await loadStep(b.step, b.body.stepHash), faces = stepFaces(step), info = facesInfo(step, faces), g = new THREE.Group();
    const band = bandColour(p, b.body.title), colours = band ? { refs: [], body: band } : b.colours;
    g.name = b.body.id;
    if (/^(legs|pins)\b/i.test(b.body.title ?? "")) g.userData["leg"] = true;
    for (const m of colours ? paintFaces(step, faces, refFaces(b.refs.filter((r) => !isCornerRef(r)), info), colours) : step.meshes) g.add(meshOf(m));
    return g;
  }));
  if (!bodies.length) throw new Error("no bodies");
  return new THREE.Group().add(...bodies);
}

/** `get`: Niulang's `item.get`, which builds a cell's shapes when it has none yet. `ready`: how many of the cells have come. */
export async function readShapes(view: WiringView, get: (cell: string) => Promise<ItemView>, ready: (done: number, of: number) => void): Promise<{ shapes: Map<string, THREE.Group>; failed: string[] }> {
  const shapes = new Map<string, THREE.Group>(), failed: string[] = [], items = new Map<string, Promise<ItemView>>();
  const placed = new Set(view.wiring.parts.map((p) => p.ref));
  const of = new Set(view.parts.flatMap((p) => (placed.has(p.ref) && p.shape?.cell ? [p.shape.cell] : []))).size;
  let done = 0;
  ready(0, of);
  await Promise.all(view.parts.map(async (p) => {
    if (!p.shape || !placed.has(p.ref)) return;
    try {
      const cell = p.shape.cell;
      if (!cell) throw new Error("no cell");
      if (!items.has(cell)) items.set(cell, get(cell).finally(() => ready(++done, of)));
      shapes.set(p.ref, await groupOf(p, await items.get(cell)!));
    } catch (e) {
      console.warn(`${p.ref}: its library shape couldn't be read`, e);
      failed.push(p.ref);
    }
  }));
  return { shapes, failed };
}
