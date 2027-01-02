/**
 * Making assemblies and driving their joints (Niulang D0086–D0089; batch 16 items 1 and 2), over a knowledge
 * base folder: `makeHandlers` mixes these in, so the HTTP server, the CLI, the MCP server and Zhinü's session
 * run the same code (Zhinü D0004).
 *
 *  - `assembly.create` writes the assembly cell (its `README.md`: identity only, Qixi Q0008) and its
 *    `views/assembly/assembly.json` (one instance per part: the parts list, e11; the cell's kind comes from that
 *    view, Q0006); `assembly.add` / `assembly.remove` change the assembly view only. Every
 *    write goes through `writeNode` with the caller's provenance (Zhinü D0016, D0111), so an agent's is marked
 *    as its (unverified). The app hears the new files through kbChanged (D0052), no F5.
 *  - A new instance goes off to the side of the others (D0087): to the right (+x) of everything already there,
 *    `GAP_MM` apart, bottoms level, from each item's box (its body's built box, else its STEP's faces, else a
 *    board's outline). Never on top of another part, so the person sees each one and mates it where it goes.
 *  - `drive` (D0088, D0089) runs drive.ts on the assembly as stored; `keep` stores a value: a mate's angle or gap
 *    through `mate.edit` (a normal change, re-solved), a free movement's positions in assembly.json.
 */
import { join } from "node:path";
import {
  Assembly,
  type AssemblyAnswer,
  type AssemblyView,
  type DriveAnswer,
  type DriveTarget,
  cellFilePath,
  cellReadmePath,
  infoKey,
  shapePad,
  turnedBy,
  newCellNode,
  makeDriver,
  movedBetween,
  type Mate,
  type MateAnswer,
  type Methods,
  sweepDrive,
  bomText,
  type Transform,
  type Vec3,
} from "@niulang/core";
import type { Writer } from "@zhinu/kb";
import { refNamed } from "./by-name.ts";
import type { NiulangData } from "./kb.ts";
import { readStep } from "./step.ts";
import { boardView } from "./board.ts";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { cellsOfName, recordWrite } from "@zhinu/kb-host";
import { idForName, newNamedDir, projectFor } from "./project.ts";
import { limitDriven, type Nested, placesKept, standing } from "./nested.ts";
import { readDriveLimits, storeDriveLimits } from "./drive-limits.ts";
import { removeNodes } from "./view-store.ts";

export type AssemblyMethod = "assembly.create" | "assembly.add" | "assembly.remove" | "assembly.supplied" | "assembly.mirror" | "assembly.place" | "assembly.shape" | "drive";
type AssemblyHandlers = { [M in AssemblyMethod]: (params: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

export interface AssemblyContext {
  root: string;
  /**
   * Whether `by`'s change waits as a proposal (Zhinü D0380): an agent in Manual mode. In Auto (the
   * default) an agent's change is kept when made, still its own and unverified.
   */
  proposes(by: string): boolean;
  open(): Promise<{ data: NiulangData }>;
  assemblyView(s: string): Promise<AssemblyView & { _dir: string }>;
  /** The same with every part inside its sub-assemblies, and their mates (0243, nested.ts). */
  nested(view: AssemblyView): Promise<Nested>;
  write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>;
  writer(by: string): Writer;
  mateEdit(p: Methods["mate.edit"]["params"]): Promise<MateAnswer>;
  /** An opposite hand's bodies are features like any other (Niulang 0240). */
  featureAdd(p: Methods["feature.add"]["params"]): Promise<Methods["feature.add"]["result"]>;
  /** A shape put into a world says in the assembly's Motion whether it stands still (Niulang 0270); absent: that add-on is off. */
  motionSet?(p: Methods["motion.set"]["params"]): Promise<unknown>;
  /** Before writing a file outside `write` (undo keeps its bytes, Niulang D0107, D0117); `created`: it is new, made just now. */
  touch(rel: string, created?: boolean): void;
}

/** Space between a new part and the ones before it (mm, FITTED: enough to see and click between them). */
export const GAP_MM = 10;

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";
type Box = [Vec3, Vec3];
const EMPTY: Box = [[0, 0, 0], [0, 0, 0]];

function rot(q: Transform["rotate"], v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const ix = w * v[0] + y * v[2] - z * v[1], iy = w * v[1] + z * v[0] - x * v[2], iz = w * v[2] + x * v[1] - y * v[0], iw = -x * v[0] - y * v[1] - z * v[2];
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
}
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
type Quat = Transform["rotate"];
const times = ([ax, ay, az, aw]: Quat, [bx, by, bz, bw]: Quat): Quat => [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
const AXES: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
/** The part's own axis nearest to a direction given in the assembly: a tidy plane to mirror the part itself about. */
function ownAxis(q: Quat, n: Vec3): Vec3 {
  const own = rot([-q[0], -q[1], -q[2], q[3]], n);
  return AXES.reduce((best, a) => (Math.abs(dot(a, own)) > Math.abs(dot(best, own)) + 1e-9 ? a : best));
}
/**
 * Where a part mirrored about its own plane (`m` through `c`) goes so that it is the mirror image, across the plane through
 * `o` with unit normal `n`, of the part placed at `t`: two reflections make a turn, so this is always a plain placement.
 */
function mirroredPlace(t: Transform, o: Vec3, n: Vec3, m: Vec3, c: Vec3): Transform {
  const q = times(times([...n, 0], t.rotate), [...m, 0]);
  const l = Math.hypot(...q) || 1, s = q[3] < 0 ? -1 : 1;
  const rotate = q.map((x) => (s * x) / l || 0) as unknown as Quat;
  const p = rot(t.rotate, c).map((x, k) => x + t.translate[k]!) as Vec3;
  const d = 2 * (dot(p, n) - dot(o, n));
  const back = rot(rotate, c);
  return { translate: [0, 1, 2].map((k) => +(p[k]! - d * n[k]! - back[k]!).toFixed(9) || 0) as Vec3, rotate };
}
/** A box moved by a transform (its eight corners' box). */
function placedBox(b: Box, t: Transform): Box {
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const x of [b[0][0], b[1][0]]) for (const y of [b[0][1], b[1][1]]) for (const z of [b[0][2], b[1][2]]) {
    const p = rot(t.rotate, [x, y, z]);
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, p[k]! + t.translate[k]!); hi[k] = Math.max(hi[k]!, p[k]! + t.translate[k]!); }
  }
  return [lo, hi];
}
function union(a: Box | undefined, b: Box): Box {
  if (!a) return b;
  return [[0, 1, 2].map((k) => Math.min(a[0][k]!, b[0][k]!)) as Vec3, [0, 1, 2].map((k) => Math.max(a[1][k]!, b[1][k]!)) as Vec3];
}

export function assemblyHandlers(ctx: AssemblyContext): AssemblyHandlers {
  /** An item's box in its own frame (mm); a sub-assembly's has everything placed in it (0243: it was put on the others). */
  async function boxOf(d: NiulangData, itemId: string, only?: string, inside: readonly string[] = []): Promise<Box> {
    let box: Box | undefined;
    const parts = only || inside.includes(itemId) ? [] : (d.assemblies.get(itemId)?.value.instances ?? []);
    for (const i of parts) {
      const b = await boxOf(d, i.item, i.body, [...inside, itemId]);
      if (b !== EMPTY) box = union(box, placedBox(b, i.transform));
    }
    const placed = new Set(parts.flatMap((i) => (i.body ? [i.body] : []))); // its own bodies placed above
    for (const b of [...d.bodies.values()].filter((x) => x.item === itemId && !placed.has(x.value.id) && (!only || x.value.id === only))) {
      const built = d.trees.get(b.value.id)?.value.result?.bbox;
      if (built && built.some((p) => p.some((x) => x !== 0))) { box = union(box, built as Box); continue; }
      const abs = join(ctx.root, b.step);
      if (!existsSync(abs)) continue;
      try {
        for (const f of (await readStep(abs)).faces) box = union(box, f.bbox as Box);
      } catch { /* an unreadable STEP: no box from it */ }
    }
    const board = only ? undefined : d.boards.get(itemId);
    if (!box && board) {
      // Board mm (KiCad, y down) to the item frame (y up, underside at z = 0, D0012), as the 3D view draws it.
      const ring = boardView(board, new Map()).outline.flat();
      if (ring.length) box = [[Math.min(...ring.map((p) => p[0])), -Math.max(...ring.map((p) => p[1])), 0], [Math.max(...ring.map((p) => p[0])), -Math.min(...ring.map((p) => p[1])), board.thickness ?? 1.6]];
    }
    return box ?? EMPTY;
  }

  /** Instances for `qty` of `itemId`, each to the right of everything before it. */
  async function placeNew(d: NiulangData, existing: Assembly["instances"], itemId: string, qty: number, supplied?: boolean): Promise<Assembly["instances"]> {
    const it = d.items.get(itemId)!.value;
    let all: Box | undefined;
    for (const i of existing) all = union(all, placedBox(await boxOf(d, i.item, i.body), i.transform));
    const own = await boxOf(d, itemId);
    const out: Assembly["instances"] = [];
    const taken = new Set(existing.map((i) => i.id));
    const sameItem = existing.filter((i) => i.item === itemId).length;
    for (let k = 0; k < qty; k++) {
      const translate: Vec3 = all ? [all[1][0] + GAP_MM - own[0][0], all[0][1] - own[0][1], all[0][2] - own[0][2]] : [0, 0, 0];
      let id = slug(itemId);
      for (let n = 2; taken.has(id); n++) id = `${slug(itemId)}-${n}`;
      taken.add(id);
      const nth = sameItem + k;
      const inst = { id, item: itemId, alias: nth ? `${it.title} ${nth + 1}` : it.title, transform: { translate, rotate: [0, 0, 0, 1] as Transform["rotate"] }, ...(supplied ? { supplied: true } : {}) };
      out.push(inst);
      all = union(all, placedBox(own, inst.transform));
    }
    return out;
  }

  /**
   * An instance of one of the assembly cell's own bodies (Niulang 0229): where it was modelled (the 3D view models each
   * body where it sits when assembled, so no transform), its id and name from the body. Once per body.
   */
  function ownBody(d: NiulangData, cell: string, existing: Assembly["instances"], body: string): Assembly["instances"][number] {
    const s = body.trim().toLowerCase();
    const mine = [...d.bodies.values()].filter((b) => b.item === cell);
    // By id, by title ("ZT-01 (Frame)"), or by the name in its title's brackets ("Frame").
    const short = (t: string) => /\(([^()]+)\)$/.exec(t)?.[1] ?? t;
    const b = mine.find((x) => x.value.id === body) ?? mine.find((x) => x.value.title.toLowerCase() === s) ?? mine.find((x) => short(x.value.title).toLowerCase() === s);
    if (!b) throw new Error(`${d.items.get(cell)?.value.title ?? cell} has no body "${body}" (its bodies: ${mine.map((x) => `${x.value.id} (${x.value.title})`).join(", ") || "none"}); model it in its 3D view first`);
    if (existing.some((i) => i.body === b.value.id)) throw new Error(`${b.value.title} is placed already (each of the cell's own bodies is placed once; move it with a mate)`);
    const taken = new Set(existing.map((i) => i.id));
    const name = short(b.value.title || b.value.id);
    let id = slug(name);
    for (let n = 2; taken.has(id); n++) id = `${slug(name)}-${n}`;
    return { id, item: cell, alias: name, transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] }, body: b.value.id };
  }

  function partOf(d: NiulangData, s: string) {
    const it = d.items.get(s) ?? [...d.items.values()].find((x) => x.value.title.toLowerCase() === s.toLowerCase());
    if (!it) throw new Error(`no item "${s}" to put in an assembly (items: ${[...d.items.keys()].join(", ") || "none"})`);
    return it;
  }

  /** The body a body is the mirrored copy of and nothing more (Niulang 0240), and about which of its axes. */
  function mirrorOf(d: NiulangData, body: string): { of: string; m: Vec3 } | undefined {
    const [first, second, ...rest] = (d.trees.get(body)?.value.features ?? []).map((f) => d.features.get(f)?.value).filter((f) => f && !f.deleted && !f.suppressed);
    if (rest.length || first?.feature !== "boolean" || first.operation !== "join" || first.bodies.length !== 1) return undefined;
    if (second?.feature !== "direct" || second.op !== "mirror-body") return undefined;
    const p = (second.params as { plane?: { origin: Vec3; normal: Vec3 } }).plane;
    return p && Math.hypot(...p.origin) < 1e-9 ? { of: first.bodies[0]!, m: p.normal } : undefined;
  }

  /**
   * A part's opposite hand made before: the cell whose bodies are mirrored copies of its, about which of its axes, and the
   * bodies the part got since, which it lacks. The opposite hand of an opposite hand is the part it was made from.
   */
  function oppositeOf(d: NiulangData, item: string): { cell: string; m: Vec3; lacks: string[] } | undefined {
    const mine = [...d.bodies.values()].filter((x) => x.item === item).map((x) => x.value.id);
    const from = mine.map((b) => mirrorOf(d, b));
    const src = from[0] && d.bodies.get(from[0].of)?.item;
    const same = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-9;
    if (src && src !== item && from.every((f) => f && same(f.m, from[0]!.m) && d.bodies.get(f.of)?.item === src) && [...d.bodies.values()].every((b) => b.item !== src || from.some((f) => f!.of === b.value.id))) return { cell: src, m: from[0]!.m, lacks: [] };
    for (const t of d.trees.values()) {
      if (!t.item || t.item === item) continue;
      const hit = mirrorOf(d, t.value.body);
      if (!hit || !mine.includes(hit.of)) continue;
      const there = [...d.trees.values()].filter((x) => x.item === t.item).map((x) => mirrorOf(d, x.value.body));
      return { cell: t.item, m: hit.m, lacks: mine.filter((b) => !there.some((x) => x?.of === b && same(x.m, hit.m))) };
    }
    return undefined;
  }

  async function answer(assembly: string, placed: Assembly["instances"], removed: AssemblyAnswer["removed"], verb: string): Promise<AssemblyAnswer> {
    const v = await ctx.assemblyView(assembly);
    const where = (t: Transform) => t.translate.map((x) => +x.toFixed(2)).join(", ");
    const parts = v.instances.map((i) => i.alias).join(", ") || "nothing yet";
    const text = [
      `${verb} ${v.item.title} (\`${v.item.id}\`): ${v.instances.length} part${v.instances.length === 1 ? "" : "s"} (${parts}).`,
      placed.length ? `Placed ${placed.map((p) => `${p.alias} at (${where(p.transform)}) mm`).join("; ")}, beside the others: mate them where they go (niulang_mate_propose / J in the 3D view).` : "",
      v.bom ? bomText(v.bom) : "",
      removed.instances.length ? `Took out ${removed.instances.join(", ")}${removed.mates.length ? ` and the mates that used ${removed.instances.length > 1 ? "them" : "it"}: ${removed.mates.join(", ")}` : ""}.` : "",
    ].filter(Boolean).join(" ");
    return { item: v.item, assembly: v.assembly, placed: placed.map((p) => ({ instance: p.id, alias: p.alias, item: p.item, at: p.transform.translate })), removed, text };
  }

  /**
   * The assembly view's file; a new cell's README first (so the assembly file has its cell folder when written). No
   * `children` are written: the assembly view's instances are the structure (e11).
   */
  async function writeAsm(file: string, asm: Assembly, by: string, readme?: { path: string; node: Record<string, unknown> }) {
    const { provenance: _p, ...a } = asm;
    if (readme) await ctx.write(readme.path, readme.node, by);
    await ctx.write(file, a as unknown as Record<string, unknown>, by);
  }

  async function loaded(s: string) {
    const v = await ctx.assemblyView(s);
    const { data: d } = await ctx.open();
    const asm = d.assemblies.get(v.item.id)!;
    const item = d.items.get(v.item.id)!;
    return { v, d, asm, item };
  }

  const handlers: AssemblyHandlers = {
    async "assembly.create"({ title, id: idIn, parts, project, by }) {
      if (!title?.trim()) throw new Error("an assembly needs a title");
      const { data: d } = await ctx.open();
      // Only a title: a new assembly is meant, never a view added to somebody's cell of that name (Qixi Q0101).
      const into = projectFor(d, { ...(project ? { project } : {}), parts: (parts ?? []).flatMap((p) => (p.item ? [partOf(d, p.item).value.id] : [])) });
      let id = idIn?.trim() || idForName(ctx.root, d, title, slug(title), into, "assembly");
      const found = d.items.has(id) ? {} : cellsOfName(ctx.root, title, { project: into, as: "assembly" }), also = found.also ?? found.there;
      // An existing cell with no assembly view yet (Niulang 0229: a library cell whose bodies move, or that comes with
      // other parts) gets one in its own folder; any other taken id is refused.
      const existing = d.items.get(id);
      if (existing && d.assemblies.has(id)) throw new Error(`there is already an assembly "${id}" (${existing.value.title}): add parts to it with assembly.add`);
      if (existing && existing.value.board) throw new Error(`${existing.value.title} is a board: make the assembly a cell of its own and add the board to it`);
      if (!existing && !/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`an item id is lowercase letters, digits and dashes ("${id}" isn't)`);
      let instances: Assembly["instances"] = [];
      for (const p of parts ?? []) {
        if (p.body !== undefined) {
          if (!existing) throw new Error(`body ${p.body}: only an existing cell's assembly view places its own bodies (give its id)`);
          if (p.item && partOf(d, p.item).value.id !== id) throw new Error(`body ${p.body}: a body is placed only in its own cell's assembly (${p.item} isn't ${id})`);
          instances = [...instances, { ...ownBody(d, id, instances, p.body), ...(p.supplied ? { supplied: true } : {}) }];
          continue;
        }
        if (!p.item) throw new Error("each part names a cell (item) or one of the cell's own bodies (body)");
        const it = partOf(d, p.item);
        if (it.value.id === id) throw new Error("an assembly can't contain itself (to place the cell's own bodies, name each with body)");
        instances = [...instances, ...(await placeNew(d, instances, it.value.id, Math.max(1, Math.round(p.qty ?? 1)), p.supplied))];
      }
      if (existing) {
        const dir = existing.dir;
        const asm = Assembly.parse({ id: `asm-${id}`, kind: "assembly", schemaVersion: 1, instances });
        await writeAsm(cellFilePath(dir, "assembly.json"), asm, by);
        return answer(id, instances, { instances: [], mates: [] }, "Made the assembly view of");
      }
      const rows = (parts ?? []).filter((p) => p.item).map((p) => ({ it: partOf(d, p.item!) }));
      // Into a project (Niulang D0115): the one asked for, else the one its parts share, else its own.
      // A new project folder made for it goes with it on undo (Niulang D0117): its README (the project node, Qixi
      // Q0005; `_project.json` before kbSchemaVersion 6) is a file this made.
      const projectsBefore = new Set(existsSync(join(ctx.root, "projects")) ? readdirSync(join(ctx.root, "projects")) : []);
      const made = newNamedDir(ctx.root, d, id, { ...(project ? { project } : {}), title: title.trim(), parts: rows.map((r) => r.it.value.id), by, as: "assembly" }), { dir } = made;
      id = made.id;
      const folder = /^projects\/([^/]+)\//.exec(dir)?.[1];
      if (folder && !projectsBefore.has(folder)) for (const f of ["README.md", "_project.json"]) if (existsSync(join(ctx.root, "projects", folder, f))) ctx.touch(`projects/${folder}/${f}`, true);
      const asm = Assembly.parse({ id: `asm-${id}`, kind: "assembly", schemaVersion: 1, instances });
      try {
        await writeAsm(cellFilePath(dir, "assembly.json"), asm, by, { path: cellReadmePath(dir), node: newCellNode({ id, title: title.trim() }) });
      } finally {
        made.end();
      }
      return { ...(await answer(id, instances, { instances: [], mates: [] }, "Made")), ...(also ? { also } : {}) };
    },
    async "assembly.add"({ assembly, item, qty, body, supplied, by }) {
      const { v, d, asm } = await loaded(assembly);
      if (body !== undefined) {
        // One of the assembly cell's own bodies (Niulang 0229).
        if (item && partOf(d, item).value.id !== v.item.id) throw new Error(`body ${body}: a body is placed only in its own cell's assembly (${item} isn't ${v.item.id})`);
        const inst = { ...ownBody(d, v.item.id, asm.value.instances, body), ...(supplied ? { supplied: true } : {}) };
        await writeAsm(asm.file, { ...asm.value, instances: [...asm.value.instances, inst] }, by);
        return answer(v.item.id, [inst], { instances: [], mates: [] }, "Added to");
      }
      if (!item) throw new Error("say what to add: a cell (item), or one of the assembly cell's own bodies (body)");
      const part = partOf(d, item);
      if (part.value.id === v.item.id) throw new Error("an assembly can't contain itself (to place one of its own bodies, give body)");
      const added = await placeNew(d, asm.value.instances, part.value.id, Math.max(1, Math.round(qty ?? 1)), supplied);
      await writeAsm(asm.file, { ...asm.value, instances: [...asm.value.instances, ...added] }, by);
      return answer(v.item.id, added, { instances: [], mates: [] }, "Added to");
    },
    async "assembly.supplied"({ assembly, instance, supplied, by }) {
      const { v, asm } = await loaded(assembly);
      const s = instance.trim().toLowerCase();
      const hit = asm.value.instances.find((i) => i.id === instance || i.alias.toLowerCase() === s) ?? asm.value.instances.filter((i) => i.item === instance);
      const hits = Array.isArray(hit) ? hit : [hit];
      if (!hits.length) throw new Error(`no instance "${instance}" in ${v.item.title} (instances: ${asm.value.instances.map((i) => `${i.id} (${i.alias})`).join(", ") || "none"})`);
      if (hits.some((h) => h.body)) throw new Error(`${hits.find((h) => h.body)!.alias} is one of ${v.item.title}'s own bodies: it is part of the cell, never a line of its own`);
      const ids = new Set(hits.map((h) => h.id));
      const instances = asm.value.instances.map((i) => {
        if (!ids.has(i.id)) return i;
        const { supplied: _s, ...rest } = i;
        return supplied ? { ...rest, supplied: true } : rest;
      });
      await writeAsm(asm.file, { ...asm.value, instances }, by);
      return answer(v.item.id, [], { instances: [], mates: [] }, `${hits.map((h) => h.alias).join(", ")} ${supplied ? "now supplied with" : "now bought on its own for"}`);
    },
    async "assembly.mirror"({ assembly, instances: which, plane, copy, by }) {
      const { v, d, asm } = await loaded(assembly);
      const find = (s: string) => {
        const hit = asm.value.instances.find((i) => i.id === s || i.alias.toLowerCase() === s.trim().toLowerCase());
        if (!hit) throw new Error(`no instance "${s}" in ${v.item.title} (instances: ${asm.value.instances.map((i) => `${i.id} (${i.alias})`).join(", ") || "none"})`);
        return hit;
      };
      if (!which?.length) throw new Error("say which parts to mirror (instances, by id or alias)");
      const picked = [...new Map(which.map(find).map((i) => [i.id, i])).values()];
      let o: Vec3, n: Vec3, across: string;
      if ("ref" in plane) {
        const at = find(plane.instance);
        const own = [...d.bodies.values()].filter((b) => b.item === at.item && (!at.body || b.value.id === at.body)).map((b) => b.value.id);
        const r = refNamed(d, plane.ref.trim(), own);
        if (!r || !own.includes(r.body)) throw new Error(`${at.alias} has no face called "${plane.ref}"${r ? ` (it's on ${d.bodies.get(r.body)?.value.title ?? r.body})` : ""}`);
        if (r.lost) throw new Error(`${r.name} has no face now (lost): pick another`);
        if (r.geometry.type !== "plane") throw new Error(`${r.name} isn't flat: mirror across a flat face`);
        n = rot(at.transform.rotate, r.geometry.normal);
        o = rot(at.transform.rotate, r.geometry.origin).map((x, k) => x + at.transform.translate[k]!) as Vec3;
        across = `${at.alias}'s ${r.name}`;
      } else {
        n = plane.normal;
        o = plane.origin ?? [0, 0, 0];
        across = `the plane through (${o.join(", ")}) facing (${n.join(", ")})`;
      }
      const l = Math.hypot(...n);
      if (!(l > 1e-9)) throw new Error("the mirror plane's normal needs a direction that isn't zero");
      n = n.map((x) => x / l) as Vec3;
      const taken = new Set(asm.value.instances.map((i) => i.id));
      const added: Assembly["instances"] = [], said: string[] = [];
      for (const i of picked) {
        const it = d.items.get(i.item);
        if (!it) throw new Error(`${i.alias}'s cell (${i.item}) isn't in the knowledge base`);
        if (i.body) throw new Error(`${i.alias} is one of ${v.item.title}'s own bodies, placed once: mirror the body itself (mirror body, as a new body)`);
        const isPart = it.value.cellKind === "mechanical" && !it.library;
        const bodies = [...d.bodies.values()].filter((b) => b.item === i.item);
        const hand = copy ?? (isPart && bodies.length ? "opposite" : "same");
        if (hand === "opposite" && (!isPart || !bodies.length)) throw new Error(`${i.alias} can't be made as an opposite hand (${it.library ? "it's a library cell" : it.value.cellKind === "mechanical" ? "it has no body" : `it's ${it.value.cellKind === "assembly" ? "an assembly" : "a board"}`}): mirror it with copy "same"`);
        let item = i.item, m = ownAxis(i.transform.rotate, n), c: Vec3 = [0, 0, 0], title = it.value.title;
        if (hand === "same") {
          const b = await boxOf(d, i.item);
          c = [0, 1, 2].map((k) => (b[0][k]! + b[1][k]!) / 2) as Vec3;
          said.push(`${i.alias} is the same part, turned to its mirrored place: right when it looks the same mirrored about its own middle`);
        } else {
          const old = oppositeOf((await ctx.open()).data, i.item);
          if (old) ({ cell: item, m } = old);
          else {
            const base = `${slug(i.item)}-opposite`;
            item = base;
            for (let k = 2; d.items.has(item); k++) item = `${base}-${k}`;
          }
          {
            const project = /^projects\/([^/]+)\//.exec(it.dir)?.[1];
            for (const b of old ? bodies.filter((x) => old.lacks.includes(x.value.id)) : bodies) {
              const made = await ctx.featureAdd({ item, itemTitle: `${it.value.title}, opposite hand`, named: true, ...(project ? { project } : {}), newBody: true, feature: { feature: "boolean", title: `Copy of ${b.value.title}`, operation: "join", bodies: [b.value.id] }, by });
              const done = await ctx.featureAdd({ item, body: made.body.id, feature: { feature: "direct", op: "mirror-body", faces: [], params: { plane: { origin: [0, 0, 0], normal: m } } }, by });
              const bad = done.features.find((f) => f.status.status === "failed");
              if (bad) throw new Error(`${i.alias}'s opposite hand couldn't be built: ${bad.status.error}`);
            }
          }
          const back = old && mirrorOf(d, bodies[0]!.value.id) && d.bodies.get(mirrorOf(d, bodies[0]!.value.id)!.of)?.item === item;
          title = d.items.get(item)?.value.title ?? `${it.value.title}, opposite hand`;
          said.push(back ? `${it.value.title} is itself an opposite hand: mirrored it is ${title} (\`${item}\`) again` : `${title} (\`${item}\`) is a part of its own that follows ${it.value.title}${old ? "" : ": new"}`);
        }
        let id = `${i.id}-mirrored`;
        for (let k = 2; taken.has(id); k++) id = `${i.id}-mirrored-${k}`;
        taken.add(id);
        added.push({ id, item, alias: `${i.alias} mirrored`, transform: mirroredPlace(i.transform, o, n, m, c), ...(i.supplied ? { supplied: true } : {}), ...(i.poses && item === i.item ? { poses: i.poses } : {}) }); // the same sub-assembly, standing as the first (0243)
      }
      await writeAsm(asm.file, { ...asm.value, instances: [...asm.value.instances, ...added] }, by);
      const a = await answer(v.item.id, [], { instances: [], mates: [] }, "Mirrored in");
      const placed = added.map((p) => ({ instance: p.id, alias: p.alias, item: p.item, at: p.transform.translate }));
      return { ...a, placed, text: `${a.text} ${added.map((p) => p.alias).join(", ")} placed across ${across}. ${[...new Set(said)].join(". ")}. Nothing holds ${added.length > 1 ? "them" : "it"} yet: mate ${added.length > 1 ? "them" : "it"} if the parts move.` };
    },
    async "assembly.place"({ assembly, instance, at, turn, by }) {
      const { v, asm } = await loaded(assembly), s = instance.trim().toLowerCase();
      const hit = asm.value.instances.find((i) => i.id === instance || i.alias.toLowerCase() === s);
      if (!hit) throw new Error(`no instance "${instance}" in ${v.item.title} (instances: ${asm.value.instances.map((i) => `${i.id} (${i.alias})`).join(", ") || "none"})`);
      const transform: Transform = { translate: at ?? hit.transform.translate, rotate: turn ? turnedBy(turn) : hit.transform.rotate };
      await writeAsm(asm.file, { ...asm.value, instances: asm.value.instances.map((i) => (i.id === hit.id ? { ...i, transform } : i)) }, by);
      return answer(v.item.id, [{ ...hit, transform }], { instances: [], mates: [] }, "Moved in");
    },
    async "assembly.shape"({ assembly, create, project, shape, title, at, turn, grams, friction, from, by }) {
      const pad = shapePad(shape), name = title?.trim() || pad.title;
      if (grams !== undefined && !(grams > 0)) throw new Error("a loose shape's mass is above 0 g");
      const { data: before } = await ctx.open(), named = assembly.trim().toLowerCase();
      if (create && !before.assemblies.has(assembly) && ![...before.assemblies.keys()].some((k) => before.items.get(k)?.value.title.toLowerCase() === named)) await handlers["assembly.create"]({ title: assembly, parts: [], ...(project ? { project } : {}), by });
      const { v, item: cell } = await loaded(assembly), folder = /^projects\/([^/]+)\//.exec(cell.dir)?.[1];
      const { data: d } = await ctx.open();
      // A part of its own beside the assembly; its name may be another's (three boxes).
      const base = `${slug(v.item.id)}-${slug(name)}`;
      let id = base;
      for (let k = 2; d.items.has(id); k++) id = `${base}-${k}`;
      const made = await ctx.featureAdd({ item: id, itemTitle: name, named: true, ...(folder ? { project: folder } : {}), feature: { feature: "pad", title: pad.title, sketch: pad.sketch, length: pad.length }, by } as never);
      const now = await loaded(v.item.id), [inst] = await placeNew(now.d, now.asm.value.instances, made.item, 1);
      const put = { ...inst!, transform: { translate: at ?? inst!.transform.translate, rotate: turnedBy(turn ?? [0, 0, 0]) } };
      await writeAsm(now.asm.file, { ...now.asm.value, instances: [...now.asm.value.instances, put] }, by);
      if (ctx.motionSet) await ctx.motionSet({ item: v.item.id, ...(grams === undefined ? { hold: [put.id] } : { mass: { part: put.id, grams, ...(from ? { from } : {}) } }), ...(friction !== undefined ? { surface: { part: put.id, friction, ...(from ? { from } : {}) } } : {}), by });
      else if (grams !== undefined || friction !== undefined) throw new Error(`${name} is placed, but its mass and friction belong to the add-on Motion, which is off`);
      return answer(v.item.id, [put], { instances: [], mates: [] }, "Added to");
    },
    async "assembly.remove"({ assembly, instance, by }) {
      const { v, d, asm } = await loaded(assembly);
      const s = instance.trim().toLowerCase();
      const hit = asm.value.instances.find((i) => i.id === instance || i.alias.toLowerCase() === s) ?? [...asm.value.instances].reverse().find((i) => i.item === instance);
      if (!hit) throw new Error(`no instance "${instance}" in ${v.item.title} (instances: ${asm.value.instances.map((i) => `${i.id} (${i.alias})`).join(", ") || "none"})`);
      const users = [...d.mates.values()].filter((m) => m.item === v.item.id && [m.value.a.instance, m.value.b?.instance].some((x) => x === hit.id || x?.startsWith(`${hit.id}/`)));
      if (ctx.proposes(by) && users.some((m) => m.value.state === "kept")) throw new Error(`${hit.alias} is held by mates a person kept (${users.filter((m) => m.value.state === "kept").map((m) => m.value.title).join(", ")}): ask them to take it out.`);
      // The mates that used it go with it (they'd point at nothing).
      if (users.length) {
        const file = users[0]!.file;
        ctx.touch(file);
        removeNodes(ctx.root, file, users.map((m) => m.value.id));
        const w = ctx.writer(by);
        recordWrite(ctx.root, { at: new Date().toISOString(), by: w.id, ...(w.kind === "agent" ? { model: w.model } : {}), id: users.map((m) => m.value.id).join(","), path: file, mode: "warn", outcome: "written", codes: ["removed"], ms: 0, retry: false });
      }
      await writeAsm(asm.file, { ...asm.value, instances: asm.value.instances.filter((i) => i.id !== hit.id) }, by);
      return answer(v.item.id, [], { instances: [hit.alias], mates: users.map((m) => m.value.title) }, "Changed");
    },
    async drive({ assembly, mate, instance, motion, value, from, to, steps, min, max, keep, by }) {
      const { v, d, asm } = await loaded(assembly);
      const { _dir: _x, ...top } = v;
      const nested = await ctx.nested(top), view = nested.view;
      const mates = [...standing(view, [...d.mates.values()].filter((m) => m.item === v.item.id).map((m) => m.value)).mates, ...nested.mates];
      if (!mate && !instance) throw new Error("say what to drive: a mate (an angle or distance mate) or an instance (its free movement)");
      const target: DriveTarget = mate ? { mate } : { instance: instance!, ...(motion !== undefined ? { motion } : {}) };
      if (keep && ctx.writer(by ?? "").kind === "agent") throw new Error("Keeping a driven position changes the assembly: only a person keeps it (\"Keep this angle\" in Niulang). Tell them the value; or propose an angle mate with niulang_mate_add.");
      // Limits live on the joint (Niulang D0119): given ones are stored; without them, the stored ones.
      const given = { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
      const probe = makeDriver(view, mates, target, given);
      const joint = infoKey(probe.info);
      let lim: { min?: number; max?: number } = { ...(readDriveLimits(ctx.root, v._dir)[joint] ?? limitDriven(nested, probe)), ...given };
      if ((min !== undefined || max !== undefined) && by) lim = await storeDriveLimits(ctx, v._dir, v.item.id, joint, given, { min: probe.info.min, max: probe.info.max, ...limitDriven(nested, probe), ...given }, by);
      const out = (s: ReturnType<typeof sweepDrive>, extra = ""): DriveAnswer => ({
        drive: s.info,
        frames: s.frames.map((f) => ({ value: f.value, transforms: f.transforms, holds: f.holds, misses: f.misses, ms: f.ms })),
        steps: s.steps,
        text: `${extra}${s.text}`,
      });
      if (value !== undefined && from === undefined && to === undefined) {
        const dr = makeDriver(view, mates, target, lim);
        const f = dr.at(value, dr.start);
        const info = { ...dr.info };
        const word = `${info.label} at ${+value.toFixed(3)}${info.unit}`;
        const frameAnswer = (text: string): DriveAnswer => ({ drive: info, frames: [{ value: f.value, transforms: f.transforms, holds: f.holds, misses: f.misses, ms: f.ms }], steps: [], text });
        const moved = movedBetween(view, Object.fromEntries(view.instances.map((i) => [i.id, i.transform])), f.transforms);
        const said = `${word}: ${f.holds ? "every mate holds" : `the mates don't all hold (${f.misses.join("; ") || `missed by ${f.miss.toFixed(3)}${info.unit}`})`}; ${moved.length ? `moves ${moved.map((i) => i.alias).join(", ")}` : "nothing moves"} (${f.ms.toFixed(2)} ms).`;
        if (!keep) return frameAnswer(said);
        if (ctx.proposes(by ?? "")) throw new Error("Keeping a driven position changes the assembly: in Manual mode only a person keeps it (\"Keep this angle\" in Niulang). Tell them the value; or propose an angle mate with niulang_mate_add.");
        if (!by) throw new Error("keep needs who keeps it (by)");
        if (!f.holds) throw new Error(`Not kept: ${said}`);
        if (info.mate) {
          const m = mates.find((x) => x.id === info.mate)!;
          const inner = nested.mates.find((x) => x.id === m.id);
          if (inner) throw new Error(`Not kept: ${inner.title} is a size of ${view.instances.find((i) => i.id === inner.in)?.alias ?? "the sub-assembly"} itself. Open that assembly and set it there; every place that uses it follows.`);
          // An angle mate keeps its angle as a size (0–180°, its own cos rule); the parts stay where the drive put them.
          const asmNode = { ...asm.value, instances: placesKept(asm.value.instances, nested, f.transforms) };
          await ctx.write(asm.file, asmNode as unknown as Record<string, unknown>, by);
          const set = m.mate === "angle" ? { angle: +Math.abs(((value + 180) % 360 + 360) % 360 - 180).toFixed(6) } : { offset: +value.toFixed(6), ...(m.mate === "coincident" ? { type: "distance" as const } : {}) };
          const r = await ctx.mateEdit({ assembly: v.item.id, mate: m.id, ...set, by });
          return { ...frameAnswer(`Kept ${word}: ${m.title} now ${m.mate === "angle" ? `${set.angle}°` : `${(set as { offset: number }).offset} mm`}. ${r.text}`), kept: { mate: m.id, value } };
        }
        const asmNode = { ...asm.value, instances: placesKept(asm.value.instances, nested, f.transforms) };
        await ctx.write(asm.file, asmNode as unknown as Record<string, unknown>, by);
        return { ...frameAnswer(`Kept ${word}: the positions are stored (${info.alias} is still free to move).`), kept: { value } };
      }
      if (keep) throw new Error("keep stores one value: give value, not a sweep");
      return out(sweepDrive(view, mates, target, { ...lim, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}), ...(steps !== undefined ? { steps } : {}) }));
    },
  };
  return handlers;
}
