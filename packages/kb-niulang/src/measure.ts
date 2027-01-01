/**
 * `niulang.measure` and the dimensions kept on an item's 3D view (Niulang D0101, D0102). The numbers come from
 * @niulang/core's measure.ts, the code the viewer runs for a person's clicks, so a person and an agent get the same
 * answer and no model is needed. Targets are named refs, the edge between two refs, points, or faces / edges by
 * number on a body's STEP now (the viewer's pick, as `ref.name` takes faces). Measuring changes nothing in the part;
 * `show` writes the dimension to the cell's `views/3d/measurements.json` (kind `measurement`, provenance stamped by
 * writeNode, so an agent's is labelled AI), where the app draws it until it is cleared.
 *
 * **Format v2 (batch 17 item 9.3, Niulang D0123, superseding D0102's snapshot):** a kept measurement stores what
 * it is kept against (`uses`: refs, the edge between two refs, a body, another measurement, or a picked point,
 * which stays fixed) and is re-measured on every `measurements.get`, so it follows the design. Faces picked by
 * number are named quietly when kept (as direct edits name them, D0050). A ref that is gone or lost makes it
 * `lost` (the last numbers stay, `why` says which); a ref whose faces aren't in the body now (rolled back) makes
 * it `unavailable`; a measurement it uses being removed or lost makes it lost too. v1 nodes (no schemaVersion)
 * migrate on read: their `between` words are looked up as refs ("Cube top", "the edge between A and B", "the
 * point (x, y, z)"); words that aren't refs keep the stored numbers as a snapshot (`fixed`). The file is written
 * as v2 on the next write.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { boxOf, describeEdge, dist, type FaceFit, IDENTITY, isCornerRef, type ItemView, type KeptMeasurement, matchFaces, type MeasureAnswer, type MeasureAt, type MeasureTarget, measureOne, measureThree, measureTwo, flatSize, meshEdges, type Methods, mm, type NamedRef, placeTarget, sizeOf, stepFaces, type Transform, type Vec3, applyPoint } from "@niulang/core";
import { recordWrite } from "@zhinu/kb-host";
import { knowledgeWritePath, type Writer } from "@zhinu/kb";
import { readStep } from "./step.ts";
import { cellFileAt } from "./cell-files.ts";
import { cellFilePath } from "@niulang/core";
import { knowledgeFileOf, readKnowledgeKinds, writeKnowledgeKinds } from "./knowledge-file.ts";

type H<M extends keyof Methods> = (p: Methods[M]["params"]) => Promise<Methods[M]["result"]>;

interface Ctx {
  root: string;
  /** Name faces picked by number (D0050's quiet naming): the ref's id. */
  nameFaces?(body: string, faces: number[], label: string, by: string): Promise<string>;
  /** Whether a body is rolled back (its tree's rollback mark is set): a ref not built now is "not available", not lost. */
  rolledBack?(body: string): Promise<boolean>;
  /** "Lid top face", "Base Ø6 cylinder" (handlers.ts faceWords). */
  faceWords?(bodyTitle: string, faces: readonly FaceFit[]): string;
  items: H<"items.list">;
  /** One listed item's row, cheaply (batch 41 n2): what `items.list` has for it, without every item's folders. */
  row?(item: string): Promise<{ id: string; dir: string; title: string; cellKind: string } | undefined>;
  item: H<"item.get">;
  assembly: H<"assembly.get">;
  write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>;
  writer(by: string): Writer;
  /** Before writing a file outside `write`: undo keeps its bytes (Niulang D0107, D0117). */
  touch(rel: string): void;
}

/** A body where it is: its instance in an assembly (or "self"), the transform, the view. */
interface Placed { instance: string; alias: string; transform: Transform; body: ItemView["bodies"][number] }

const measuresPathIn = (root: string, dir: string) => cellFileAt(root, dir, "measurements.json");
/** Where kept measurements are now (Qixi Q0037): the cell's knowledge.jsonl (`measuresPathIn`: the old map file). */
// By kind since kbSchemaVersion 20 (Qixi Q0042): a measurement is in the folder's notes.jsonl (the file undo keeps).
const measuresFileIn = (dir: string) => knowledgeWritePath(knowledgeFileOf(cellFilePath(dir, "measurements.json")), "measurement");
/** Niulang's measurements in the cell's knowledge file, not the layout view's (`view: "layout"`, Qixi Q0037). */
const isNiulangMeasure = (n: Record<string, unknown>) => n.view !== "layout";

export const MEASUREMENTS_SCHEMA_VERSION = 2;

/** A kept measurement's node as stored (v2). */
interface MeasureNode {
  id: string;
  kind: "measurement";
  schemaVersion?: number;
  name?: string;
  type: KeptMeasurement["kind"];
  value: number;
  unit: KeptMeasurement["unit"];
  text: string;
  from: Vec3;
  to: Vec3;
  box?: [Vec3, Vec3];
  via?: Vec3;
  delta?: Vec3;
  round?: NonNullable<KeptMeasurement["round"]>;
  between?: string[];
  label?: string;
  uses?: KeptMeasurement["uses"];
  /** v1 nodes the migration couldn't tie to refs: the stored numbers, fixed. */
  snapshot?: boolean;
  hidden?: boolean;
  provenance?: { by?: string; origin?: string; date?: string };
  [k: string]: unknown;
}

/** The kept measurements a `{ measure: id }` target may use: measured already, or the folder to measure them from. */
type Others = Map<string, KeptMeasurement> | { dir: string };

export function measureHandlers(ctx: Ctx): Pick<{ [M in keyof Methods]: H<M> }, "measure" | "measurements.get" | "measurements.clear" | "measurements.set"> {
  async function rowOf(itemId: string) {
    const row = ctx.row ? await ctx.row(itemId) : (await ctx.items({})).find((r) => r.id === itemId);
    if (!row) throw new Error(`no item "${itemId}" to measure`);
    return row;
  }

  async function placed(itemId: string): Promise<{ dir: string; title: string; bodies: Placed[] }> {
    const row = await rowOf(itemId);
    if (row.cellKind === "assembly") {
      const a = await ctx.assembly({ item: itemId });
      return { dir: row.dir, title: row.title, bodies: a.instances.flatMap((i) => i.view.bodies.map((body) => ({ instance: i.id, alias: i.alias, transform: i.transform, body }))) };
    }
    const v = await ctx.item({ item: itemId });
    return { dir: row.dir, title: row.title, bodies: v.bodies.map((body) => ({ instance: "self", alias: v.item.title, transform: IDENTITY, body })) };
  }

  const step = (p: Placed) => readStep(join(ctx.root, p.body.step));

  /** A ref (id, name or old name) on the item's bodies; in an assembly the instance says which part when it is in several. */
  function findRef(bodies: Placed[], s: string, instance?: string): { p: Placed; ref: NamedRef } {
    const low = s.trim().toLowerCase();
    const hits = bodies.filter((p) => !instance || p.instance === instance).flatMap((p) => p.body.refs.filter((r) => r.id === s || r.name.toLowerCase() === low || r.aliases.some((a) => a.toLowerCase() === low)).map((ref) => ({ p, ref })));
    if (!hits.length) throw new Lost(`no ref "${s}" on ${instance ? `part ${instance}` : "this item"} (refs: ${bodies.flatMap((p) => p.body.refs.map((r) => r.name)).slice(0, 30).join(", ") || "none"})`);
    if (hits.length > 1 && new Set(hits.map((h) => h.p.instance)).size > 1) throw new Error(`"${s}" is on ${hits.length} parts (${hits.map((h) => h.p.instance).join(", ")}): say which with instance`);
    const h = hits[0]!;
    return h;
  }

  /** A lost ref (D0032): on a rolled-back body it isn't built now (not available); otherwise lost. */
  async function notLost(...hs: { p: Placed; ref: NamedRef }[]) {
    for (const h of hs) {
      if (!h.ref.lost) continue;
      const back = (await ctx.rolledBack?.(h.p.body.body.id).catch(() => false)) ?? false;
      throw new Lost(back ? `${h.ref.name} isn't built now: ${h.p.body.body.title} is rolled back past it` : `${h.ref.name} is lost: its faces are gone from the body, so it can't be measured`, back);
    }
  }

  /** A ref's faces in the STEP now: one face, the largest of faces on one axis or plane, else their centre. */
  async function refFaces(p: Placed, ref: NamedRef): Promise<FaceFit[]> {
    const { faces } = await step(p);
    const found = matchFaces(ref.faces, faces);
    if (!found?.length) {
      const back = (await ctx.rolledBack?.(p.body.body.id).catch(() => false)) ?? false;
      throw new Lost(back ? `${ref.name} isn't built now: ${p.body.body.title} is rolled back past it` : `${ref.name}'s faces are gone from ${p.body.body.title} (the feature that made them was deleted or changed)`, back);
    }
    return found;
  }

  /** One flat face's width and height, as the view gives it. */
  async function sizeOf1(p: Placed, fs: FaceFit[]): Promise<{ size?: [number, number] }> {
    const f = fs[0]!;
    if (fs.length !== 1 || f.surface !== "plane") return {};
    const s = await step(p), size = flatSize(f.index, f.normal, meshEdges(s.meshes, stepFaces(s.meshes)));
    return size ? { size } : {};
  }

  async function target(bodies: Placed[], at: MeasureAt, others: Others): Promise<{ t?: MeasureTarget; size?: [Vec3, Vec3]; words: string }> {
    if ("measure" in at) {
      // The kept measurements of this call's own folder (batch 41 rn: not `currentDir`, which a call for another item
      // running meanwhile may have changed while this one waited).
      const src = (others instanceof Map ? others : new Map((await live(bodies, readNodes(others.dir))).map((k) => [k.id, k]))).get(at.measure);
      if (!src) throw new Lost(`the measurement ${at.measure} it uses was removed`);
      if (src.state !== "ok") throw new Lost(`it uses ${src.name}, which is ${src.state === "lost" ? "lost" : "not available"}`, src.state === "unavailable");
      if (src.unit !== "mm" || src.box || src.via || dist(src.from, src.to) < 1e-6) throw new Error(`${src.name} isn't a line to measure from (an angle, a size or an area): pick a distance`);
      return { t: { kind: "line", from: src.from, to: src.to, label: src.name }, words: src.name };
    }
    if ("point" in at) return { t: { kind: "point", at: at.point, label: `the point (${at.point.map((x) => mm(x)).join(", ")})` }, words: `the point (${at.point.map((x) => mm(x)).join(", ")})` };
    if ("ref" in at) {
      const { p, ref } = findRef(bodies, at.ref, at.instance);
      await notLost({ p, ref });
      const fs = await refFaces(p, ref);
      const big = fs.reduce((a, b) => (b.area > a.area ? b : a));
      const one = fs.length === 1 || fs.every((f) => f.surface === big.surface && (f.surface === "cylinder" || f.surface === "plane"));
      const t: MeasureTarget = one ? { kind: "face", face: big, ...(await sizeOf1(p, fs)), label: ref.name } : { kind: "point", at: centre(fs), label: ref.name };
      return { t: placeTarget(t, p.transform), words: ref.name };
    }
    if ("edge" in at) {
      const a = findRef(bodies, at.edge[0], at.instance), b = findRef(bodies, at.edge[1], at.instance);
      await notLost(a, b);
      if (a.p !== b.p) throw new Error(`${a.ref.name} and ${b.ref.name} are on different bodies: no edge between them`);
      const fa = new Set((await refFaces(a.p, a.ref)).map((f) => f.index)), fb = new Set((await refFaces(b.p, b.ref)).map((f) => f.index));
      const s = await step(a.p);
      const es = meshEdges(s.meshes, stepFaces(s.meshes)).filter((e) => (fa.has(e.faces[0]) && fb.has(e.faces[1])) || (fb.has(e.faces[0]) && fa.has(e.faces[1])));
      if (!es.length) throw new Error(`${a.ref.name} and ${b.ref.name} don't share an edge`);
      const edge = es.length === 1 ? es[0]! : describeEdge(0, es[0]!.faces, es.flatMap((e) => e.chains));
      const words = `the edge between ${a.ref.name} and ${b.ref.name}`;
      return { t: placeTarget({ kind: "edge", edge, label: words }, a.p.transform), words };
    }
    const p = bodies.find((x) => x.body.body.id === at.body && (!at.instance || x.instance === at.instance));
    if (!p) throw new Error(`no body "${at.body}" in this item (bodies: ${bodies.map((x) => x.body.body.id).join(", ")})`);
    const s = await step(p);
    if (at.face !== undefined) {
      const f = s.faces[at.face];
      if (!f) throw new Error(`face ${at.face} isn't a face of ${p.body.body.title} (it has ${s.faces.length})`);
      const ref = p.body.refs.find((r) => !r.lost && !isCornerRef(r) && matchFaces(r.faces, s.faces)?.some((x) => x.index === f.index));
      const words = ref?.name ?? `face ${at.face} of ${p.body.body.title}`;
      return { t: placeTarget({ kind: "face", face: f, ...(await sizeOf1(p, [f])), label: words }, p.transform), words };
    }
    if (at.edgeFaces) {
      const [x, y] = [...at.edgeFaces].sort((m, n) => m - n) as [number, number];
      const e = meshEdges(s.meshes, stepFaces(s.meshes)).find((k) => k.faces[0] === x && k.faces[1] === y);
      if (!e) throw new Error(`faces ${x} and ${y} of ${p.body.body.title} don't share an edge`);
      const words = `an edge of ${p.body.body.title}`;
      return { t: placeTarget({ kind: "edge", edge: e, label: words }, p.transform), words };
    }
    // Its size: every vertex where the part is (a turned part's box is the turned vertices' box).
    const pts: Vec3[] = [];
    for (const m of s.meshes) { const a = m.attributes.position.array; for (let i = 0; i + 2 < a.length; i += 3) pts.push(applyPoint(p.transform, [a[i]!, a[i + 1]!, a[i + 2]!])); }
    return { size: boxOf(pts), words: p.body.body.title };
  }

  let currentDir = "";

  /** The stored nodes, v1 migrated in memory (written as v2 on the next write). */
  function readNodes(dir: string): MeasureNode[] {
    // The view's knowledge.jsonl (Qixi Q0012), and an old measurements.json until its first write.
    const all = readKnowledgeKinds(ctx.root, measuresFileIn(dir), ["measurement"], measuresPathIn(ctx.root, dir), isNiulangMeasure) as unknown as Record<string, MeasureNode>;
    return Object.values(all).filter((n) => n?.kind === "measurement").sort((a, b) => (a.provenance?.date ?? "").localeCompare(b.provenance?.date ?? ""));
  }

  /** A v1 node's `between` words as what it's kept against: refs by name, "the edge between A and B", points. */
  function migrate(n: MeasureNode, bodies: Placed[]): MeasureNode {
    if ((n.schemaVersion ?? 1) >= 2 || n.uses) return n;
    const refNamed = (w: string) => bodies.flatMap((p) => p.body.refs).find((r) => r.name.toLowerCase() === w.trim().toLowerCase());
    const atOf = (w: string): MeasureAt | undefined => {
      const pt = /^the point \((-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\)$/.exec(w);
      if (pt) return { point: [Number(pt[1]), Number(pt[2]), Number(pt[3])] };
      const e = /^the edge between (.+) and (.+)$/.exec(w);
      if (e) { const x = refNamed(e[1]!), y = refNamed(e[2]!); return x && y ? { edge: [x.id, y.id] } : undefined; }
      const r = refNamed(w);
      if (r) return { ref: r.id };
      if (n.type === "size") { const b = bodies.find((p) => p.body.body.title === w); if (b) return { body: b.body.body.id }; }
      return undefined;
    };
    const ats = (n.between ?? []).map(atOf);
    const ok = ats.length > 0 && ats.length <= 2 && ats.every((x) => !!x);
    const uses = ok ? { a: ats[0]!, ...(ats[1] ? { b: ats[1] } : {}) } : undefined;
    return { ...n, schemaVersion: MEASUREMENTS_SCHEMA_VERSION, ...(uses ? { uses } : { snapshot: true }) };
  }

  const isPoint = (at?: MeasureAt) => !!at && "point" in at;

  /** Every kept measurement measured now (sources before the measurements that use them). */
  async function live(bodies: Placed[], nodes: MeasureNode[]): Promise<KeptMeasurement[]> {
    const done = new Map<string, KeptMeasurement>();
    const byId = new Map(nodes.map((n) => [n.id, migrate(n, bodies)]));
    const visiting = new Set<string>();
    let seq = 0;
    const one = async (n: MeasureNode): Promise<KeptMeasurement> => {
      const have = done.get(n.id);
      if (have) return have;
      visiting.add(n.id);
      const uses = n.uses;
      const measures = uses ? [uses.a, uses.b, uses.c].flatMap((x) => (x && "measure" in x ? [x.measure] : [])) : [];
      for (const m of measures) { const src = byId.get(m); if (src && !visiting.has(m)) await one(src); }
      const prov = n.provenance ?? {};
      const stored = { kind: n.type, value: Number(n.value), unit: n.unit, text: String(n.text), from: n.from, to: n.to, ...(n.box ? { box: n.box } : {}), ...(n.via ? { via: n.via } : {}), ...(n.delta ? { delta: n.delta } : {}), ...(n.round ? { round: n.round } : {}) };
      const base = { id: n.id, name: n.name ?? n.label ?? `Measurement ${++seq}`, between: n.between ?? [], ...(n.label ? { label: n.label } : {}), uses: uses ?? { a: { point: n.from } }, by: prov.by ?? "?", writer: prov.origin === "ai" ? "agent" as const : "human" as const, at: prov.date ?? "", ...(n.hidden ? { hidden: true } : {}), ...(measures.length ? { measures } : {}) };
      let k: KeptMeasurement;
      if (!uses) k = { ...stored, ...base, state: "ok", fixed: true, why: "kept before measurements followed the design: these numbers are from when it was kept" };
      else {
        try {
          const m = await measureUses(bodies, uses, done);
          const fixed = [uses.a, uses.b, uses.c].some(isPoint);
          k = { ...m.m, ...base, between: m.between, state: "ok", ...(fixed ? { fixed: true } : {}) };
        } catch (e) {
          const lost = e instanceof Lost;
          k = { ...stored, ...base, state: lost && e.unavailable ? "unavailable" : "lost", why: (e as Error).message };
        }
      }
      visiting.delete(n.id);
      done.set(n.id, k);
      return k;
    };
    const out: KeptMeasurement[] = [];
    for (const n of byId.values()) out.push(await one(n));
    return out;
  }

  async function measureUses(bodies: Placed[], uses: KeptMeasurement["uses"], others: Others) {
    const A = await target(bodies, uses.a, others);
    const B = uses.b ? await target(bodies, uses.b, others) : undefined;
    const C = uses.c ? await target(bodies, uses.c, others) : undefined;
    if (C && !B) throw new Error("an angle from three points needs b (the vertex) as well as a and c");
    let m;
    if (!B) m = A.size ? sizeOf(A.size, `${A.words} is`) : measureOne(A.t!);
    else {
      if (A.size || B.size || C?.size) throw new Error("a body alone measures its size: to measure between, give a ref, an edge, a face or a point");
      m = C ? measureThree(A.t!, B.t!, C.t!) : measureTwo(A.t!, B.t!);
    }
    return { m, between: C ? [A.words, B!.words, C.words] : B ? [A.words, B.words] : [A.words] };
  }

  /** What to keep a pick against: faces by number become refs (named quietly), so it follows the design. */
  async function keepable(bodies: Placed[], at: MeasureAt, by: string): Promise<MeasureAt> {
    if (!("body" in at) || (at.face === undefined && !at.edgeFaces) || !ctx.nameFaces) return at;
    const p = bodies.find((x) => x.body.body.id === at.body && (!at.instance || x.instance === at.instance));
    if (!p) return at;
    const s = await step(p);
    const inst = at.instance ? { instance: at.instance } : {};
    const refOf = async (fi: number) => {
      const has = p.body.refs.find((r) => !r.lost && !isCornerRef(r) && matchFaces(r.faces, s.faces)?.some((x) => x.index === fi));
      if (has) return has.id;
      const f = s.faces[fi];
      return ctx.nameFaces!(p.body.body.id, [fi], ctx.faceWords && f ? ctx.faceWords(p.body.body.title, [f]) : `${p.body.body.title} face ${fi}`, by);
    };
    if (at.face !== undefined) return { ref: await refOf(at.face), ...inst };
    const [x, y] = at.edgeFaces!;
    return { edge: [await refOf(x), await refOf(y)], ...inst };
  }

  function writeAll(dir: string, nodes: Record<string, MeasureNode>) {
    writeKnowledgeKinds(ctx.root, measuresFileIn(dir), ["measurement"], nodes as unknown as Record<string, Record<string, unknown>>, measuresPathIn(ctx.root, dir), isNiulangMeasure);
  }

  function rawFile(dir: string): Record<string, MeasureNode> {
    return readKnowledgeKinds(ctx.root, measuresFileIn(dir), ["measurement"], measuresPathIn(ctx.root, dir), isNiulangMeasure) as unknown as Record<string, MeasureNode>;
  }

  /** The file rewritten (v1 nodes as v2), with the write in the metrics. */
  function rewrite(dir: string, bodies: Placed[], change: (all: Record<string, MeasureNode>) => void, by: string, id: string, code: string) {
    const t0 = Date.now();
    const all = rawFile(dir);
    for (const k of Object.keys(all)) if (all[k]?.kind === "measurement") all[k] = migrate(all[k]!, bodies);
    change(all);
    ctx.touch(measuresFileIn(dir));
    writeAll(dir, all);
    const w = ctx.writer(by);
    recordWrite(ctx.root, { at: new Date().toISOString(), by: w.id, ...(w.kind === "agent" && w.model ? { model: w.model } : {}), id, path: measuresFileIn(dir), mode: "warn", outcome: "written", codes: [code], ms: Date.now() - t0, retry: false });
  }

  async function list(item: string) {
    // None kept: nothing to measure, so the item's bodies aren't placed (batch 41 n2: an item.get or assembly.get per
    // call, 1–4.5 s for a 21 B answer before n1's kept knowledge base).
    const { dir: dir0 } = await rowOf(item);
    const nodes = readNodes(dir0);
    if (!nodes.length) {
      currentDir = dir0;
      return [];
    }
    const { dir, bodies } = await placed(item);
    currentDir = dir;
    return live(bodies, dir === dir0 ? nodes : readNodes(dir));
  }

  return {
    async measure({ item, a, b, c, show, label, by }) {
      const { dir, bodies } = await placed(item);
      currentDir = dir;
      const uses = { a, ...(b ? { b } : {}), ...(c ? { c } : {}) };
      // The kept measurements are measured only when this one uses one of them (batch 41 n2: `target` measures them
      // then); before, every measure call re-measured all of them first.
      const { m, between } = await measureUses(bodies, uses, { dir });
      if (!show) return { ...m, between };
      const path = measuresFileIn(dir);
      ctx.touch(path);
      // An old measurements.json is folded into the view's knowledge.jsonl first (Qixi Q0012).
      if (existsSync(join(ctx.root, measuresPathIn(ctx.root, dir))) && measuresPathIn(ctx.root, dir) !== path) writeAll(dir, rawFile(dir));
      // Kept against refs (faces picked by number named quietly), so it is re-measured as the design changes.
      const kept = { a: await keepable(bodies, a, by), ...(b ? { b: await keepable(bodies, b, by) } : {}), ...(c ? { c: await keepable(bodies, c, by) } : {}) };
      const id = `measure-${item}-${Date.now().toString(36)}`;
      const n = Math.max(0, ...readNodes(dir).map((x) => Number(/^Measurement (\d+)$/.exec(x.name ?? "")?.[1] ?? 0))) + 1;
      const round = (v: Vec3): Vec3 => v.map((x) => Number(x.toFixed(4))) as unknown as Vec3;
      // Earlier v1 nodes go to v2 first, so the file has one version.
      if (readNodes(dir).some((x) => (x.schemaVersion ?? 1) < 2)) rewrite(dir, bodies, () => undefined, by, `measurements-${item}`, "migrated");
      await ctx.write(path, { id, kind: "measurement", schemaVersion: MEASUREMENTS_SCHEMA_VERSION, name: label?.trim() || `Measurement ${n}`, type: m.kind, value: Number(m.value.toFixed(4)), unit: m.unit, text: m.text, from: round(m.from), to: round(m.to), ...(m.box ? { box: [round(m.box[0]), round(m.box[1])] } : {}), ...(m.via ? { via: round(m.via) } : {}), ...(m.delta ? { delta: round(m.delta) } : {}), ...(m.round ? { round: m.round } : {}), between, uses: kept, ...(label?.trim() ? { label: label.trim() } : {}), about: [{ subject: `cell:${item}` }] }, by);
      const k = (await list(item)).find((x) => x.id === id);
      return { ...m, between, ...(k ? { kept: k } : {}) };
    },
    async "measurements.get"({ item }) {
      return list(item);
    },
    async "measurements.clear"({ item, id, by }) {
      const { dir, bodies } = await placed(item);
      const all = rawFile(dir);
      const keys = Object.keys(all).filter((k) => all[k]?.kind === "measurement" && (!id || k === id || all[k]?.id === id));
      if (id && !keys.length) throw new Error(`no measurement "${id}" on this item`);
      if (!Object.keys(all).length) return [];
      rewrite(dir, bodies, (x) => { for (const k of keys) delete x[k]; }, by, id ?? `measurements-${item}`, "removed");
      return list(item);
    },
    async "measurements.set"({ item, id, hidden, name, by }) {
      const { dir, bodies } = await placed(item);
      const all = rawFile(dir);
      const key = Object.keys(all).find((k) => all[k]?.kind === "measurement" && (k === id || all[k]?.id === id));
      if (!key) throw new Error(`no measurement "${id}" on this item`);
      rewrite(dir, bodies, (x) => {
        const n = { ...x[key]! };
        if (hidden !== undefined) { if (hidden) n.hidden = true; else delete n.hidden; }
        if (name?.trim()) n.name = name.trim();
        x[key] = n;
      }, by, id, hidden !== undefined ? (hidden ? "hidden" : "shown") : "renamed");
      return list(item);
    },
  };
}

/** Something a kept measurement uses is gone (lost) or not built now (unavailable): not a failure of the call. */
class Lost extends Error {
  unavailable: boolean;
  constructor(message: string, unavailable = false) {
    super(message);
    this.unavailable = unavailable;
  }
}

function centre(fs: FaceFit[]): Vec3 {
  const a = fs.reduce((s, f) => s + f.area, 0) || 1;
  return [0, 1, 2].map((i) => fs.reduce((s, f) => s + f.centroid[i]! * f.area, 0) / a) as unknown as Vec3;
}
