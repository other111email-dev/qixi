/**
 * The drawing commands (add-on `drawings`, Niulang D0174–D0178, batch 20 item E): `drawing.create`, `.get`,
 * `.list`, `.edit`, `.dimension`, `.export`. A drawing is a node of the cell's Drawing view, `views/drawing/drawings.json`
 * (Niulang 0231, kbSchemaVersion 15; `views/3d/drawings.json` before, still read until the migration has run;
 * @niulang/core drawing.ts, schemaVersion 3: each names the view it draws, `of`); its lines are made on every read from the part's STEP as it is
 * now (the engine's `hlr`, cached by the STEP's hash), so the drawing follows the part (D0176).
 *
 * Dimensions are kept against named refs. A pick on the sheet (`{line}`: a line of a view) is turned into a ref
 * here, by geometry: a circle → the cylinder whose axis is along the view, at that centre, that radius; a
 * straight line → the plane seen edge-on along it (the largest when several are), else the cylinder whose
 * outline it is. A face nobody named is named quietly ("Pick top face"), as measurements do (D0050).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AnchorGeom,
  defaultViews,
  type DimAnchor,
  type DrawingAnswer,
  type DrawingNode,
  drawingSvg,
  drawingWords,
  DRAWINGS_SCHEMA_VERSION,
  type Engine,
  type FaceFit,
  type HlrView,
  type ItemView,
  matchFaces,
  type Methods,
  migrateDrawing,
  DRAWING_ID,
  type NamedRef,
  renderDrawing,
  type RenderedDrawing,
  VIEW_DIRS,
  VIEW_KINDS,
  type ViewKind,
  viewDir,
  viewPoint,
  writeDxf,
  writePdf,
  drawingExportPath,
  type HarnessSource,
  harnessWords,
  renderHarness,
} from "@niulang/core";
import { cjkFont } from "./fonts.ts";
import { readStep } from "./step.ts";
import { cellFileAt } from "./cell-files.ts";

export type DrawingMethod = "drawing.create" | "drawing.get" | "drawing.list" | "drawing.edit" | "drawing.dimension" | "drawing.export";
type DrawingHandlers = { [M in DrawingMethod]: (params: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

export interface DrawingContext {
  root: string;
  items(): Promise<{ id: string; title: string; cellKind: string; dir: string }[]>;
  item(id: string): Promise<ItemView>;
  engine(): Promise<Engine>;
  write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>;
  ensureCollection(path: string): void;
  /** Before writing a file (relative to the root) outside `write`: undo keeps its bytes (Niulang D0107). */
  touch(rel: string, created?: boolean): void;
  /** Name faces picked by number (D0050): the ref's id. */
  nameFaces(body: string, faces: number[], label: string, by: string): Promise<string>;
  faceWords(bodyTitle: string, faces: readonly FaceFit[]): string;
  /** A cable route laid flat (Niulang 0235): what its harness drawing is drawn from (harness.ts). */
  harness?(assembly: string, route: string): Promise<HarnessSource>;
}

const drawingsPath = (root: string, dir: string) => cellFileAt(root, dir, "drawings.json");
const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "drawing";

class NoDrawing extends Error {}

export function drawingHandlers(ctx: DrawingContext): DrawingHandlers {
  /** STEP hash → its shape in the engine (dropped when the engine restarts). */
  let shapes = new Map<string, Promise<string>>();
  let shapesOf: Engine | undefined;
  /** Projections by STEP hashes + view kinds + hidden, the newest 24. */
  const projCache = new Map<string, HlrView[]>();

  async function allDrawings(): Promise<{ node: DrawingNode; item: string; dir: string; file: string }[]> {
    const out: { node: DrawingNode; item: string; dir: string; file: string }[] = [];
    for (const it of await ctx.items()) {
      const file = drawingsPath(ctx.root, it.dir);
      const abs = join(ctx.root, file);
      if (!existsSync(abs)) continue;
      const all = JSON.parse(readFileSync(abs, "utf8")) as Record<string, unknown>;
      for (const raw of Object.values(all)) {
        if ((raw as { kind?: string })?.kind !== "drawing") continue;
        out.push({ node: migrateDrawing(raw), item: it.id, dir: it.dir, file });
      }
    }
    return out;
  }

  async function find(s: string) {
    const all = await allDrawings();
    const low = s.trim().toLowerCase();
    const hit = all.find((d) => d.node.id === s) ?? all.find((d) => d.node.title.toLowerCase() === low);
    if (!hit) throw new NoDrawing(`no drawing "${s}" (drawings: ${all.map((d) => d.node.id).join(", ") || "none yet: drawing.create makes one"})`);
    return hit;
  }

  async function bodiesOf(node: DrawingNode) {
    const v = await ctx.item(node.item);
    if (v.item.cellKind !== "mechanical") throw new Error(`${v.item.title} is a ${v.item.cellKind}: drawings are of parts so far (assemblies later)`);
    const bodies = v.bodies.filter((b) => !node.bodies?.length || node.bodies.includes(b.body.id));
    if (!bodies.length) throw new Error(`${v.item.title} has no body to draw yet`);
    const steps = await Promise.all(bodies.map((b) => readStep(join(ctx.root, b.step))));
    return { view: v, bodies: bodies.map((b, i) => ({ b, step: steps[i]! })) };
  }

  async function shapeFor(e: Engine, hash: string, abs: string): Promise<string> {
    if (shapesOf !== e) { shapes = new Map(); shapesOf = e; }
    let p = shapes.get(hash);
    if (!p) {
      p = e.call("load", { step: readFileSync(abs, "utf8") }, { label: "engine: load (drawing)" }).then((r) => r.shape);
      shapes.set(hash, p);
      p.catch(() => shapes.delete(hash));
    }
    return p;
  }

  /** Each view's lines (the engine's hlr), cached by the part's STEPs. */
  async function project(node: DrawingNode, B: Awaited<ReturnType<typeof bodiesOf>>, hidden?: boolean): Promise<Record<string, HlrView>> {
    const kinds = [...new Set(node.views.map((v) => v.kind))];
    const key = `${B.bodies.map((x) => x.step.hash).join("+")}|${kinds.join(",")}|${hidden === false ? "v" : "h"}`;
    let views = projCache.get(key);
    if (!views) {
      const run = async () => {
        const e = await ctx.engine();
        const ids = await Promise.all(B.bodies.map((x) => shapeFor(e, x.step.hash, join(ctx.root, x.b.step))));
        return (await e.call("hlr", { shapes: ids, views: kinds.map((k) => ({ id: k, dir: VIEW_DIRS[k].dir, xDir: VIEW_DIRS[k].xDir })), hidden: hidden !== false }, { label: "engine: hidden lines (drawing)" })).views;
      };
      try {
        views = await run();
      } catch (e) {
        // The engine restarted since the shapes were loaded: load them again, once.
        if (!/unknown shape/.test((e as Error).message)) throw e;
        shapes = new Map();
        views = await run();
      }
      projCache.set(key, views);
      while (projCache.size > 24) projCache.delete(projCache.keys().next().value!);
    }
    const byKind = new Map(views.map((v) => [v.id, v]));
    return Object.fromEntries(node.views.map((v) => [v.id, { ...byKind.get(v.kind)!, id: v.id }]));
  }

  /** A ref on the drawn bodies, by id, name or alias. */
  function refOf(B: Awaited<ReturnType<typeof bodiesOf>>, s: string): { ref: NamedRef; body: (typeof B.bodies)[number] } {
    const low = s.trim().toLowerCase();
    for (const body of B.bodies) {
      const ref = body.b.refs.find((r) => r.id === s || r.name.toLowerCase() === low || r.aliases.some((a) => a.toLowerCase() === low));
      if (ref) return { ref, body };
    }
    throw new Error(`no ref "${s}" on ${B.view.item.title}`);
  }

  function geomOfFace(f: FaceFit, name: string): AnchorGeom {
    if (f.surface === "cylinder" && f.axis && f.axisPoint) return { kind: "axis", origin: f.axisPoint, dir: f.axis, ...(f.radius !== undefined ? { radius: f.radius } : {}), name };
    if (f.surface === "plane" && f.normal) return { kind: "plane", origin: f.centroid, normal: f.normal, name };
    return { kind: "point", at: f.centroid, name };
  }

  function resolver(B: Awaited<ReturnType<typeof bodiesOf>>) {
    return (a: DimAnchor): AnchorGeom => {
      if ("point" in a) return { kind: "point", at: a.point, name: `the point (${a.point.join(", ")})` };
      const { ref, body } = refOf(B, a.ref);
      if (ref.lost) throw new Error(`${ref.name} is lost: its faces are gone from the part`);
      const found = matchFaces(ref.faces, body.step.faces);
      if (!found?.length) throw new Error(`${ref.name}'s faces are gone from the part (the feature that made them changed or was deleted)`);
      const big = found.reduce((x, y) => (y.area > x.area ? y : x));
      return geomOfFace(big, ref.name);
    };
  }

  type Answer = DrawingAnswer & { _r: RenderedDrawing; _B?: Awaited<ReturnType<typeof bodiesOf>>; _proj: Record<string, HlrView>; _hash: string };

  /** A harness drawing (Niulang 0235): the route laid flat; its "hash" is what it was drawn from, for "changed since export". */
  async function harnessAnswer(node: DrawingNode): Promise<Answer> {
    if (!node.harness) throw new Error(`${node.id} is a harness drawing with no route`);
    if (!ctx.harness) throw new Error("harness drawings need the routes (this host has none)");
    const src = await ctx.harness(node.harness.assembly, node.harness.route);
    const r = renderHarness(node, src);
    const hash = createHash("sha256").update(JSON.stringify([src.route, src.geometry.branches.map((b) => [b.id, b.length]), src.geometry.length, src.wiring ?? src.wiresMissing])).digest("hex").slice(0, 16);
    const partChanged = !!node.exported && node.exported.hash !== hash;
    return {
      drawing: node,
      svg: drawingSvg(r, { color: "currentColor", paper: "none", ids: true }),
      sheet: r.sheet,
      scale: r.scale,
      views: r.views.map((v) => ({ id: v.id, kind: v.kind, title: v.title, box: v.box })),
      dims: r.dims,
      harness: r.answer,
      ...(partChanged ? { partChanged } : {}),
      text: harnessWords(node, r) + (partChanged ? ` The route or its wiring changed since it was last exported (${node.exported!.files.join(", ")}): export again to update the files.` : ""),
      _r: r,
      _proj: {},
      _hash: hash,
    };
  }

  async function answer(hit: { node: DrawingNode }, hidden?: boolean): Promise<Answer> {
    if (hit.node.of === "harness") return harnessAnswer(hit.node);
    const B = await bodiesOf(hit.node);
    const proj = await project(hit.node, B, hidden);
    const r = renderDrawing(hit.node, proj, resolver(B));
    const hash = B.bodies.map((x) => x.step.hash).join("+");
    const partChanged = !!hit.node.exported && hit.node.exported.hash !== hash;
    return {
      drawing: hit.node,
      svg: drawingSvg(r, { color: "currentColor", paper: "none", ids: true }),
      sheet: r.sheet,
      scale: r.scale,
      views: r.views.map((v) => ({ id: v.id, kind: v.kind, title: v.title, box: v.box })),
      dims: r.dims,
      ...(partChanged ? { partChanged } : {}),
      text: drawingWords(hit.node, r) + (partChanged ? ` The part changed since it was last exported (${hit.node.exported!.files.join(", ")}): export again to update the files.` : ""),
      _r: r,
      _B: B,
      _proj: proj,
      _hash: hash,
    };
  }
  const clean = <T extends object>(a: T) => Object.fromEntries(Object.entries(a).filter(([k]) => !k.startsWith("_"))) as Omit<T, "_r" | "_B" | "_proj" | "_hash">;

  async function store(dir: string, node: DrawingNode, by: string) {
    const path = drawingsPath(ctx.root, dir);
    ctx.ensureCollection(path);
    const { provenance: _p, ...rest } = node;
    await ctx.write(path, rest as unknown as Record<string, unknown>, by);
  }

  /** A pick on the sheet (a line of a view) as a ref: see the top of the file. */
  async function anchorOfLine(hit: { node: DrawingNode }, viewId: string, line: number, by: string): Promise<DimAnchor> {
    const a = await answer(hit);
    if (!a._B) throw new Error("a harness drawing's lengths are dimensioned for you, from the route");
    const B = a._B;
    const v = hit.node.views.find((x) => x.id === viewId);
    if (!v) throw new Error(`the drawing has no view ${viewId}`);
    const l = a._proj[viewId]?.lines[line];
    if (!l) throw new Error(`the ${viewId} view has no line ${line}`);
    const k: ViewKind = v.kind;
    const dir = VIEW_DIRS[k].dir;
    const tol = 1e-3;
    const cands: { body: (typeof B.bodies)[number]; face: FaceFit; score: number }[] = [];
    for (const body of B.bodies) {
      for (const f of body.step.faces) {
        if (l.circle && f.surface === "cylinder" && f.axis && f.axisPoint && f.radius !== undefined) {
          const along = Math.abs(Math.abs(f.axis[0] * dir[0] + f.axis[1] * dir[1] + f.axis[2] * dir[2]) - 1) < 1e-4;
          const c = viewPoint(f.axisPoint, k);
          // The circle is the hole's own edge (same radius), or the rim of a fillet or chamfer round it: then the
          // coaxial cylinder nearest in radius is the hole meant (its Ø is what a drawing gives).
          const dr = Math.abs(f.radius - l.circle.r);
          if (along && Math.hypot(c[0] - l.circle.c[0], c[1] - l.circle.c[1]) < 0.01 + tol * l.circle.r) cands.push({ body, face: f, score: dr < 0.01 + 0.002 * f.radius ? 1e6 + f.area : 1e3 - dr });
          continue;
        }
        if (l.circle || l.pts.length < 2) continue;
        const p0 = l.pts[0]!, p1 = l.pts[l.pts.length - 1]!;
        const d = [p1[0] - p0[0], p1[1] - p0[1]], L = Math.hypot(d[0]!, d[1]!);
        if (L < 1e-9) continue;
        const u = [d[0]! / L, d[1]! / L] as const;
        const off = (q: [number, number]) => Math.abs((q[0] - p0[0]) * u[1] - (q[1] - p0[1]) * u[0]);
        if (f.surface === "plane" && f.normal) {
          if (Math.abs(f.normal[0] * dir[0] + f.normal[1] * dir[1] + f.normal[2] * dir[2]) > 1e-4) continue;
          const nd = viewDir(f.normal, k);
          // Seen edge-on: its line is perpendicular to its normal and passes through its centroid.
          if (Math.abs(nd[0] * u[0] + nd[1] * u[1]) > 1e-3 || off(viewPoint(f.centroid, k)) > 0.01) continue;
          cands.push({ body, face: f, score: f.area + 1e6 });
        } else if (f.surface === "cylinder" && f.axis && f.axisPoint && f.radius !== undefined) {
          const ad = viewDir(f.axis, k);
          const al = Math.hypot(ad[0], ad[1]);
          if (al < 1e-6 || Math.abs((ad[0] * u[1] - ad[1] * u[0]) / al) > 1e-3) continue;
          if (Math.abs(off(viewPoint(f.axisPoint, k)) - f.radius) > 0.01) continue;
          cands.push({ body, face: f, score: f.area });
        }
      }
    }
    if (!cands.length) throw new Error(`line ${line} of the ${viewId} view isn't a face seen edge-on or a hole's edge (a curve or a sloped edge): pick another, or name the faces with refs`);
    const best = cands.reduce((x, y) => (y.score > x.score ? y : x));
    const owned = best.body.b.refs.find((r) => !r.lost && matchFaces(r.faces, best.body.step.faces)?.some((f) => f.index === best.face.index) && r.faces.length === 1);
    if (owned) return { ref: owned.id };
    return { ref: await ctx.nameFaces(best.body.b.body.id, [best.face.index], ctx.faceWords(best.body.b.body.title, [best.face]), by) };
  }

  return {
    async "drawing.create"({ item, route, angles, id, title, views, sheet, projection, scale, titleBlock, notes, by }) {
      const it = (await ctx.items()).find((x) => x.id === item || x.title.toLowerCase() === item.trim().toLowerCase());
      if (!it) throw new Error(`no cell "${item}" (niulang_cells lists them)`);
      const all = await allDrawings();
      if (route !== undefined) {
        // A harness drawing (Niulang 0235): the route laid flat, kept with the assembly it's routed in.
        if (!ctx.harness) throw new Error("harness drawings need the routes (this host has none)");
        if (it.cellKind !== "assembly") throw new Error(`${it.title} is a ${it.cellKind}: a harness drawing is of a cable routed in an assembly`);
        const src = await ctx.harness(it.id, route);
        const name = src.route.ref ?? src.route.title;
        const existing = all.find((d) => d.node.of === "harness" && d.node.harness?.assembly === it.id && d.node.harness.route === src.route.id);
        const base = id?.trim() || `harness-${slug(it.id)}-${slug(name)}`;
        let nid = base;
        for (let n = 2; all.some((d) => d.node.id === nid); n++) nid = `${base}-${n}`;
        if (!DRAWING_ID.test(nid)) throw new Error(`a drawing id is letters, digits, - and _ ("${nid}" isn't)`);
        const node = migrateDrawing({
          id: nid,
          kind: "drawing",
          schemaVersion: DRAWINGS_SCHEMA_VERSION,
          title: title?.trim() || `${name} harness`,
          item: it.id,
          of: "harness",
          harness: { assembly: it.id, route: src.route.id, angles: angles ?? "straight" },
          sheet: sheet ?? "A3",
          projection: "third",
          ...(scale ? { scale } : {}),
          views: [],
          dimensions: [],
          notes: (notes ?? []).map((t) => t.trim()).filter(Boolean).map((text) => ({ text, by })),
          titleBlock: { title: `${name} harness`, drawnBy: by, date: new Date().toISOString().slice(0, 10), ...titleBlock },
          about: [{ subject: `cell:${it.id}` }, ...(src.route.cable ? [{ subject: `cell:${src.route.cable}` }] : [])],
        });
        const r = await answer({ node });
        await store(it.dir, node, by);
        return { ...clean(r), ...(existing ? { text: `${r.text} (${it.title} already had ${existing.node.id} for this route; this is another.)` } : {}) };
      }
      const base = id?.trim() || `drawing-${slug(it.id)}`;
      let nid = base;
      for (let n = 2; all.some((d) => d.node.id === nid); n++) nid = `${base}-${n}`;
      if (!DRAWING_ID.test(nid)) throw new Error(`a drawing id is letters, digits, - and _ ("${nid}" isn't)`);
      const kinds = views?.length ? views : undefined;
      for (const k of kinds ?? []) if (!VIEW_KINDS.includes(k)) throw new Error(`no view "${k}" (views: ${VIEW_KINDS.join(", ")})`);
      const node = migrateDrawing({
        id: nid,
        kind: "drawing",
        schemaVersion: DRAWINGS_SCHEMA_VERSION,
        title: title?.trim() || it.title,
        item: it.id,
        of: "3d", // drawings are of parts' 3D views so far (assemblies later; Niulang 0231 keeps room for them)
        sheet: sheet ?? "A4",
        projection: projection ?? "third",
        ...(scale ? { scale } : {}),
        views: defaultViews(kinds),
        dimensions: [],
        notes: (notes ?? []).map((t) => t.trim()).filter(Boolean).map((text) => ({ text, by })),
        titleBlock: { title: it.title, drawnBy: by, date: new Date().toISOString().slice(0, 10), ...titleBlock },
        about: [{ subject: `cell:${it.id}` }],
      });
      const r = await answer({ node }); // draws before it's kept: a part with no body is refused here
      await store(it.dir, node, by);
      return clean(r);
    },
    async "drawing.get"({ drawing, hidden }) {
      return clean(await answer(await find(drawing), hidden));
    },
    async "drawing.list"({ item }) {
      return (await allDrawings()).filter((d) => !item || d.item === item).map((d) => ({ id: d.node.id, title: d.node.title, item: d.item, views: d.node.views.map((v) => v.id), dimensions: d.node.dimensions.length, ...(d.node.harness ? { route: d.node.harness.route } : {}) }));
    },
    async "drawing.edit"({ drawing, set, addNote, remove, by }) {
      const hit = await find(drawing);
      if (remove) {
        const abs = join(ctx.root, hit.file);
        const all = JSON.parse(readFileSync(abs, "utf8")) as Record<string, unknown>;
        for (const k of Object.keys(all)) if ((all[k] as { id?: string })?.id === hit.node.id || k === hit.node.id) delete all[k];
        ctx.touch(hit.file);
        writeFileSync(abs, `${JSON.stringify(all, null, 2)}\n`);
        return { removed: hit.node.id };
      }
      const s = set ?? {};
      // Settings that would do nothing on this kind of drawing are refused, not quietly kept (batch 36 Y review).
      if (hit.node.harness) {
        if (s.views) throw new Error("a harness drawing has no views to choose: it is the route laid flat (set angles: straight or kept)");
        if (s.projection) throw new Error("a harness drawing has no projection: it is the route laid flat, one view");
      } else if (s.angles) throw new Error(`angles is for a harness drawing (the route laid flat); ${hit.node.title} is of a part's 3D views`);
      for (const k of s.views ?? []) if (!VIEW_KINDS.includes(k)) throw new Error(`no view "${k}" (views: ${VIEW_KINDS.join(", ")})`);
      const keepIds = s.views ? new Set(s.views) : undefined;
      const node = migrateDrawing({
        ...hit.node,
        ...(s.title?.trim() ? { title: s.title.trim() } : {}),
        ...(s.sheet ? { sheet: s.sheet } : {}),
        ...(s.projection ? { projection: s.projection } : {}),
        ...(s.scale === null ? { scale: undefined } : s.scale ? { scale: s.scale } : {}),
        ...(s.views ? { views: s.views.map((k) => hit.node.views.find((v) => v.kind === k) ?? { id: k, kind: k }), dimensions: hit.node.dimensions.filter((d) => keepIds!.has(d.view as ViewKind) || hit.node.views.some((v) => v.id === d.view && keepIds!.has(v.kind))) } : {}),
        ...(s.titleBlock ? { titleBlock: { ...hit.node.titleBlock, ...s.titleBlock } } : {}),
        ...(s.angles && hit.node.harness ? { harness: { ...hit.node.harness, angles: s.angles } } : {}),
        // Notes (D0201): `set.notes` replaces the list (a note kept as it was keeps who wrote it), `addNote` adds one.
        ...(s.notes || addNote?.trim()
          ? { notes: [...(s.notes ? s.notes.map((t) => t.trim()).filter(Boolean).map((text) => hit.node.notes.find((n) => n.text === text) ?? { text, by }) : hit.node.notes), ...(addNote?.trim() ? [{ text: addNote.trim(), by }] : [])] }
          : {}),
      });
      // Drawn before it's kept: an edit refused here (a harness whose route went) leaves drawings.json as it was.
      const r = await answer({ node });
      await store(hit.dir, node, by);
      return clean(r);
    },
    async "drawing.dimension"({ drawing, view, type, a, b, orient, offset, remove, by }) {
      const hit = await find(drawing);
      if (remove) {
        if (!hit.node.dimensions.some((d) => d.id === remove)) throw new Error(`no dimension "${remove}" on ${hit.node.title} (${hit.node.dimensions.map((d) => d.id).join(", ") || "none"})`);
        const node = { ...hit.node, dimensions: hit.node.dimensions.filter((d) => d.id !== remove) };
        const r = await answer({ node });
        await store(hit.dir, node, by);
        return clean(r);
      }
      if (hit.node.of === "harness") throw new Error("a harness drawing's lengths are dimensioned for you, from the route (each branch at its true length)");
      if (!view || !a) throw new Error("say the view and what to dimension (a, and b for a linear one)");
      const v = hit.node.views.find((x) => x.id === view || x.kind === view);
      if (!v) throw new Error(`the drawing has no view ${view} (views: ${hit.node.views.map((x) => x.id).join(", ")})`);
      if (v.kind === "iso") throw new Error("dimensions go in the front, top and side views, not the isometric");
      const anchor = async (x: DimAnchor | { line: number }) => ("line" in x ? anchorOfLine(hit, v.id, x.line, by) : x);
      const A = await anchor(a);
      const Bn = b ? await anchor(b) : undefined;
      // Two things → linear; one round thing → Ø (unless asked for R).
      const t = type ?? (Bn ? "linear" : "diameter");
      let n = hit.node.dimensions.length + 1;
      while (hit.node.dimensions.some((d) => d.id === `d${n}`)) n++;
      const dim = { id: `d${n}`, type: t, view: v.id, a: A, ...(Bn ? { b: Bn } : {}), ...(orient ? { orient } : {}), ...(offset !== undefined ? { offset } : {}), by };
      const node = migrateDrawing({ ...hit.node, dimensions: [...hit.node.dimensions, dim] });
      const r = await answer({ node });
      const added = r.dims.find((d) => d.id === dim.id)!;
      if (added.state !== "ok") throw new Error(`that dimension can't be drawn: ${added.why}`);
      await store(hit.dir, node, by);
      return { ...clean(r), added };
    },
    async "drawing.export"({ drawing, format, by }) {
      const hit = await find(drawing);
      const a = await answer(hit);
      const rel = drawingExportPath(hit.dir, hit.node.id, format);
      const abs = join(ctx.root, rel);
      let content: string, bytes: Uint8Array;
      if (format === "svg") bytes = new TextEncoder().encode((content = drawingSvg(a._r)));
      else if (format === "dxf") bytes = new TextEncoder().encode((content = writeDxf(a._r)));
      else if (format === "pdf") content = Buffer.from((bytes = writePdf(a._r, hit.node.title, { cjk: cjkFont() }))).toString("base64");
      else throw new Error(`export as svg, pdf or dxf (not ${String(format)})`);
      ctx.touch(rel, !existsSync(abs));
      mkdirSync(join(abs, ".."), { recursive: true });
      writeFileSync(abs, bytes);
      const hash = a._hash;
      const prev = hit.node.exported?.hash === hash ? hit.node.exported.files : [];
      await store(hit.dir, { ...hit.node, exported: { hash, date: new Date().toISOString(), files: [...new Set([...prev, rel])] } }, by);
      const lost = a.dims.filter((d) => d.state !== "ok");
      return { path: rel, bytes: bytes.length, format, content, text: `Wrote ${rel} (${format.toUpperCase()}, ${bytes.length} bytes, ${hit.node.sheet} at ${a.scale >= 1 ? `${a.scale}:1` : `1:${+(1 / a.scale).toFixed(3)}`}, ${a.harness ? `the ${a.harness.ref ?? a.harness.route} harness laid flat, ${a.harness.branches.length} branches, ${a.harness.wires ? `${a.harness.wires.length} wires` : "no wire list"},` : `${a.views.length} views,`} ${a.dims.length - lost.length} dimensions${lost.length ? `; ${lost.length} lost, left out: ${lost.map((d) => d.id).join(", ")}` : ""}).` };
    },
  };
}

export { NoDrawing };
