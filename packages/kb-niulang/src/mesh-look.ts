/** What mending a mesh would find and do, said before anything is kept (Niulang 0249); the finding is the mesh thread's (@niulang/engine). */
import { join } from "node:path";
import { type Body, type BodyTree, type DirectParams, type MeshLook, oneMesh } from "@niulang/core";
import { lookAtMesh, type MeshFound, sizeUp } from "@niulang/engine";
import { type ReadStep, readStep } from "./step.ts";

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const near = (at: readonly number[]) => `near (${at.join(", ")})`;

function wouldOf(f: MeshFound): string[] {
  return [
    f.joined ? `join ${many(f.joined, "doubled point")}${f.moved ? `, moving them up to ${sizeUp(f.moved)} mm` : ""}` : "",
    f.broken ? `drop ${many(f.broken, "broken triangle")}` : "",
    f.doubled ? `drop ${many(f.doubled, "doubled triangle")}` : "",
    f.flaps ? `drop ${many(f.flaps, "loose triangle")}` : "",
    f.turned ? `turn ${many(f.turned, "triangle")} to face out` : "",
    f.cracks ? `close ${many(f.cracks, "crack")}` : "",
    ...f.holes.filter((h) => h.filled).slice(0, 6).map((h) => `fill a hole ${sizeUp(h.size)} mm across, ${near(h.at)}`),
    f.filled > 6 ? `fill ${many(f.filled - 6, "smaller hole")}` : "",
  ].filter(Boolean);
}

export async function meshLook(body: string, title: string, r: ReadStep, hole: number, near_?: number): Promise<MeshLook> {
  for (const x of [hole, near_ ?? 0]) if (!(Number.isFinite(x) && x >= 0)) throw new Error("the hole and the distance to join are in mm, 0 or more");
  const m = oneMesh(r.meshes), f = await lookAtMesh({ position: Float64Array.from(m.position), index: Uint32Array.from(m.index) }, { hole, join: near_ });
  const would = wouldOf(f), sound = f.closed && !would.length, small = r.about?.dropped ?? 0, more = f.left.length + f.leftMore;
  const lines = [
    `${title}: ${many(f.triangles, "triangle")}.${small ? ` ${many(small, "more")} with no area ${small === 1 ? "was" : "were"} left out when the file was read.`.replace("mores", "more") : ""}`,
    sound ? "It is closed and faces out: nothing to mend." : would.length ? `A mend would ${would.slice(0, 12).join("; ")}${would.length > 12 ? `; and ${would.length - 12} more` : ""}.` : "A mend with these numbers would do nothing.",
    ...(more ? [`Still open: ${f.left.slice(0, 12).map((l) => `${l.what}, ${near(l.at)}`).join("; ")}${more > 12 ? `; and ${more - 12} more` : ""}.`] : sound ? [] : ["It would then be closed."]),
    ...(f.inside ? [`${many(f.inside, "closed piece")} inside another ${f.inside === 1 ? "faces" : "face"} out, and ${f.inside === 1 ? "counts" : "count"} as solid, not as a hollow.`] : []),
  ];
  return { body, triangles: f.triangles, sound, closes: f.closed, would, holes: f.holes.map(({ area: _a, ...h }) => h), left: f.left, text: lines.join("\n") };
}

/** A mend that would do nothing, or leave the mesh open, is refused before it is written. */
export async function mendFirst(root: string, b: { step: string; value: Body } | undefined, tree: BodyTree | undefined, p: DirectParams): Promise<void> {
  if (!b || tree?.tip) return; // built up to its rollback mark: the build says
  const l = await meshLook(b.value.id, b.value.title, await readStep(join(root, b.step)), p.hole ?? 0, p.join);
  if (l.sound) throw new Error(`${b.value.title} is closed and faces out: there is nothing to mend`);
  if (!l.closes) throw new Error(`${l.text}\nNothing was changed.`);
}
