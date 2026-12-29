/**
 * Parameters, configurations, material, mass and exports over a knowledge base (Niulang D0164–D0167): the
 * `params.*`, `mass.get` and `export.*` commands. A parameter change writes the table through `write` (provenance,
 * Zhinü D0016), then the features whose expressions now give other numbers, then rebuilds their bodies.
 */
import { tslotBody } from "./tslot.ts";
import { configViewPath, writeConfigurations } from "./configs.ts";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { exactOnly, meshMass, oneMesh,
  applyExprs,
  applySketchExprs,
  type AssemblyView,
  badName,
  combineMass,
  densityOf,
  emptyTable,
  type Engine,
  type ExportAnswer,
  exprWords,
  flattenOutline,
  type MassAnswer,
  type MassPart, type MassResult,
  massText,
  MATERIALS,
  materialKey,
  colourOf,
  generalTolerance,
  Making,
  makingWords,
  colourNames,
  parseColour,
  mergeColouredSteps,
  faceColoursOf,
  type StepFaceStyling,
  type StepPart,
  type Mesh,
  type Methods,
  namesIn,
  ParamTable,
  paramTableId,
  type ParamsView,
  type ParamView,
  parseExpr,
  type PlacedMesh,
  quantityWords,
  resolveParams,
  dimWords,
  editSketch,
  hasSketchExprs,
  renameInSketch,
  sketchExprNames,
  sketchExprWords,
  type Transform,
  write3mf,
  writeFaceDxf,
  writeStl,
  bomText,
  partsCsv,
  cellExportPath,
  cellFilePath,
} from "@niulang/core";
import { leftOutWords, madeExact } from "./mesh-exact.ts";
import { openWords } from "./mesh-import.ts";
import { readStep } from "./step.ts";
import { refNamed } from "./by-name.ts";
import type { NiulangData } from "./kb.ts";
import { bodyColoursOf } from "./colours.ts";

type H<M extends keyof Methods> = (p: Methods[M]["params"]) => Promise<Methods[M]["result"]>;

export interface OutputsContext {
  root: string;
  open(): Promise<{ data: NiulangData }>;
  write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>;
  ensureCollection(path: string): void;
  engine(): Promise<Engine>;
  /** An assembly's parts list, or a part as its one line, with what was left out in words (Niulang 0254). */
  parts(item: string): Promise<{ bom: NonNullable<AssemblyView["bom"]>; notes: string[] }>;
  recompute(body: string, by: string): Promise<{ result?: { status: string; volume?: number }; text: string }>;
  assembly(item: string): Promise<AssemblyView>;
  touch?(rel: string): void;
  isAgent?(by: string): boolean;
  /** Throws in words when a part can't be made that way (Niulang 0250). */
  checkMaking?(m: Making): unknown;
  /** Sketches whose bound dimensions moved were written (Niulang D0196): bring their followers along; the bodies built on them. */
  sketchesMoved?(ids: string[], by: string): Promise<Set<string>>;
}

const node = (x: unknown) => x as Record<string, unknown>;
const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";
/** Replace a name as a whole word in an expression. */
const renameIn = (expr: string, from: string, to: string) => expr.replace(new RegExp(`(?<![A-Za-z0-9_])${from}(?![A-Za-z0-9_])`, "g"), to);

/** Load a body's STEP into the engine, run `f` on it, release it. */
async function withShape<T>(root: string, e: Engine, step: string, by: string, f: (shape: string) => Promise<T>): Promise<T> {
  const text = readFileSync(join(root, step), "utf8");
  const { shape } = await e.call("load", { step: text }, { by, label: `load ${step}` });
  try { return await f(shape); } finally { await e.call("release", { shapes: [shape] }).catch(() => undefined); }
}

/** What bodies weigh, for `mass.get` and Motion (Niulang 0258): each file's shape is weighed once. */
export function weigher(ctx: { root: string; engine(): Promise<Engine> }, d: NiulangData) {
  const cache = new Map<string, MassResult>();
  const shapeOf = async (step: string, by: string): Promise<MassResult> => {
    const m = [...d.bodies.values()].find((b) => b.step === step)?.value;
    if (!m?.mesh) { const e = await ctx.engine(); return withShape(ctx.root, e, step, by, (shape) => e.call("mass", { shape }, { label: `mass of ${step}` })); }
    // A mesh (Niulang 0242): from its triangles, which must close.
    const r = await readStep(join(ctx.root, step));
    if (!r.about?.closed) throw new Error(`${m.title} is a mesh that isn't closed (${openWords(r.about)}): it encloses no volume, so it has no mass or centre`);
    return meshMass(oneMesh(r.meshes));
  };
  return async (b: { name: string; body: string; step: string; item: string }, by: string): Promise<{ props?: MassResult; material?: ReturnType<typeof densityOf>; note?: string; /** A T-slot bar: its volume is the maker's, this much of the drawn one; its inertia is still the drawn one's. */ scale?: number }> => {
    const bar = tslotBody(d, b.body), material = densityOf(d.params.get(b.item)?.value ?? emptyTable(b.item));
    if (bar && !bar.scale) return { note: `${b.name} isn't counted: ${bar.words}` };
    const drawn = cache.get(b.step) ?? (await shapeOf(b.step, by));
    cache.set(b.step, drawn);
    return { props: bar?.scale ? { ...drawn, volume: drawn.volume * bar.scale } : drawn, ...(material ? { material } : {}), ...(bar ? { note: `${b.name}: volume and mass ${bar.words}`, scale: bar.scale! } : {}) };
  };
}

export function outputsCommands(ctx: OutputsContext) {
  function itemOf(d: NiulangData, item: string) {
    const it = d.items.get(item) ?? [...d.items.values()].find((x) => x.value.title.toLowerCase() === item.toLowerCase());
    if (!it) throw new Error(`no item "${item}" (items: ${[...d.items.keys()].join(", ") || "none"})`);
    return it;
  }
  const tableOf = (d: NiulangData, item: string) => d.params.get(item)?.value ?? emptyTable(item);
  /** Features of an item's bodies (not deleted), with the file each is in. */
  const featuresOf = (d: NiulangData, item: string) => {
    const bodies = new Set([...d.trees.values()].filter((t) => t.item === item).map((t) => t.value.body));
    return [...d.features.values()].filter((f) => bodies.has(f.value.body) && !f.value.deleted);
  };
  /** The item's sketches (Niulang D0196: their dimensions may be bound to its parameters). */
  const sketchesOf = (d: NiulangData, item: string) => [...d.sketches.values()].filter((x) => x.item === item);

  function view(d: NiulangData, item: string, t: ParamTable = tableOf(d, item)): ParamsView {
    const r = resolveParams(t);
    const feats = featuresOf(d, item);
    const featureErrors: Record<string, string> = {};
    const users = new Map<string, string[]>();
    for (const f of feats) {
      for (const src of Object.values(f.value.exprs ?? {})) {
        try { for (const n of namesIn(parseExpr(src))) users.set(n, [...new Set([...(users.get(n) ?? []), f.value.id])]); } catch { /* reported below */ }
      }
      const a = applyExprs(node(f.value), r.values);
      if (a.errors.length) featureErrors[f.value.id] = `${f.value.title}: ${a.errors.join("; ")}`;
    }
    // Sketch dimensions bound to parameters (D0196) use them too; listed by the sketch's id.
    const sketches = sketchesOf(d, item).filter((x) => hasSketchExprs(x.value));
    for (const x of sketches) {
      for (const n of sketchExprNames(x.value)) users.set(n, [...new Set([...(users.get(n) ?? []), x.value.id])]);
      const a = applySketchExprs(x.value, r.values);
      if (a.errors.length) featureErrors[x.value.id] = a.errors.join("; ");
    }
    const parameters: ParamView[] = t.parameters.map((p) => {
      const v = r.values.get(p.name);
      const using = r.exprs.get(p.name) ?? p.expr;
      return { name: p.name, expr: p.expr, using, ...(v ? { value: v.v, unit: dimWords(v.d), text: quantityWords(v) } : { text: "no value" }), ...(r.errors.has(p.name) ? { error: r.errors.get(p.name)! } : {}), ...(p.note ? { note: p.note } : {}), usedBy: users.get(p.name) ?? [] };
    });
    const mat = densityOf(t);
    const hex = colourOf(t);
    const title = (id: string) => d.features.get(id)?.value.title ?? (d.sketches.get(id) ? `sketch ${d.sketches.get(id)!.value.title}` : id);
    const lines = [
      `Parameters of ${item}${t.active ? `, configuration "${t.active}"` : ""}${t.configurations.length ? ` (configurations: ${t.configurations.map((c) => c.name).join(", ")})` : ""}${mat ? `; material ${mat.words}, ${mat.density} g/cm³` : "; no material set"}${t.making ? `; ${makingWords(t.making)}${t.making.technology ? ` by the limits of ${t.making.technology}` : ""}` : ""}${hex ? `; exported ${hex}${t.colour ? "" : " (the material's usual colour)"}` : ""}${t.generalTolerance ? `; unless noted: ${t.generalTolerance}` : ""}:`,
      ...(parameters.length ? parameters.map((p) => `  ${p.name} = ${p.using}${p.error ? ` ✗ ${p.error}` : p.using.replace(/\s/g, "") === p.text.replace(/\s/g, "") ? "" : ` → ${p.text}`}${p.using !== p.expr ? ` (own value ${p.expr})` : ""}${p.usedBy.length ? `; used by ${p.usedBy.map(title).join(", ")}` : ""}${p.note ? ` (${p.note})` : ""}`) : ["  none yet"]),
      ...feats.filter((f) => f.value.exprs && Object.keys(f.value.exprs).length).map((f) => `  ${f.value.title}: ${exprWords(f.value.exprs, node(f.value))}`),
      ...sketches.map((x) => `  sketch ${x.value.title} (${x.value.id}): ${sketchExprWords(x.value)}`),
      ...Object.values(featureErrors).map((e) => `  ✗ ${e}`),
    ];
    return { item, table: t, parameters, configurations: t.configurations, ...(t.active ? { active: t.active } : {}), ...(mat ? { material: { key: t.material ?? "custom", ...mat } } : {}), ...(hex ? { colour: { hex, from: t.colour ? "set" as const : "material" as const } } : {}), featureErrors, text: lines.join("\n") };
  }

  const get: H<"params.get"> = async ({ item }) => {
    const { data: d } = await ctx.open();
    return view(d, itemOf(d, item).value.id);
  };

  const set: H<"params.set"> = async (p) => {
    const { data: d } = await ctx.open();
    const it = itemOf(d, p.item);
    const item = it.value.id;
    const t0 = tableOf(d, item);
    let t: ParamTable = structuredClone(t0);
    const has = (n: string) => t.parameters.some((x) => x.name === n);
    // Renames first (expressions, configurations and features follow).
    const renames = Object.entries(p.rename ?? {});
    for (const [from, to] of renames) {
      if (!has(from)) throw new Error(`no parameter "${from}" to rename (parameters: ${t.parameters.map((x) => x.name).join(", ") || "none"})`);
      const bad = badName(to);
      if (bad) throw new Error(bad);
      if (has(to)) throw new Error(`there is a parameter "${to}" already`);
      t.parameters = t.parameters.map((x) => ({ ...x, name: x.name === from ? to : x.name, expr: renameIn(x.expr, from, to) }));
      t.configurations = t.configurations.map((c) => ({ ...c, values: Object.fromEntries(Object.entries(c.values).map(([k, v]) => [k === from ? to : k, renameIn(v, from, to)])) }));
    }
    for (const [name, expr] of Object.entries(p.set ?? {})) {
      const bad = badName(name);
      if (bad) throw new Error(bad);
      try { parseExpr(expr); } catch (e) { throw new Error(`${name} = ${expr}: ${(e as Error).message}`); }
      const c = t.active ? t.configurations.find((x) => x.name === t.active) : undefined;
      if (c && name in c.values) c.values[name] = expr;
      else if (has(name)) t.parameters = t.parameters.map((x) => (x.name === name ? { ...x, expr } : x));
      else t.parameters.push({ name, expr });
    }
    for (const [name, note] of Object.entries(p.notes ?? {})) {
      if (!has(name)) throw new Error(`no parameter "${name}" for that note`);
      t.parameters = t.parameters.map((x) => (x.name === name ? { ...x, ...(note.trim() ? { note: note.trim() } : { note: undefined }) } : x));
    }
    for (const name of p.remove ?? []) {
      if (!has(name)) throw new Error(`no parameter "${name}" to remove`);
      t.parameters = t.parameters.filter((x) => x.name !== name);
      t.configurations = t.configurations.map((c) => { const { [name]: _x, ...values } = c.values; return { ...c, values }; });
    }
    if (p.configuration) {
      const c = p.configuration;
      const at = t.configurations.findIndex((x) => x.name === c.name);
      if (c.remove) {
        if (at < 0) throw new Error(`no configuration "${c.name}" to remove`);
        t.configurations.splice(at, 1);
        if (t.active === c.name) delete t.active;
      } else {
        if (!c.name.trim()) throw new Error("a configuration needs a name");
        const cur = at >= 0 ? t.configurations[at]! : { name: c.name.trim(), values: {} as Record<string, string> };
        for (const [k, v] of Object.entries(c.values ?? {})) {
          if (!has(k)) throw new Error(`configuration "${c.name}": no parameter "${k}" (add it to the part's parameters first)`);
          try { parseExpr(v); } catch (e) { throw new Error(`configuration "${c.name}": ${k} = ${v}: ${(e as Error).message}`); }
          cur.values[k] = v;
        }
        for (const k of c.unset ?? []) delete cur.values[k];
        if (c.note !== undefined) cur.note = c.note.trim() || undefined;
        if (c.rename) {
          if (t.configurations.some((x) => x.name === c.rename)) throw new Error(`there is a configuration "${c.rename}" already`);
          if (t.active === cur.name) t.active = c.rename;
          cur.name = c.rename;
        }
        if (at < 0) t.configurations.push(cur); else t.configurations[at] = cur;
      }
    }
    if (p.active !== undefined) {
      if (p.active === null) delete t.active;
      else {
        const c = t.configurations.find((x) => x.name === p.active || x.name.toLowerCase() === String(p.active).toLowerCase());
        if (!c) throw new Error(`no configuration "${p.active}" (configurations: ${t.configurations.map((x) => x.name).join(", ") || "none"})`);
        t.active = c.name;
      }
    }
    if (p.material !== undefined) {
      if (p.material === null) delete t.material;
      else {
        const k = materialKey(p.material);
        if (!k && p.density == null && t.density === undefined) throw new Error(`no material "${p.material}" known (known: ${Object.values(MATERIALS).map((m) => m.words).join(", ")}); give its density (g/cm³) to use another`);
        t.material = k ?? p.material.trim();
      }
    }
    if (p.colour !== undefined) {
      if (p.colour === null) delete t.colour;
      else {
        const c = parseColour(p.colour);
        if (!c) throw new Error(`"${p.colour}" isn't a colour: give #rrggbb or one of ${colourNames().join(", ")}`);
        t.colour = c;
      }
    }
    if (p.generalTolerance !== undefined) {
      if (ctx.isAgent?.(p.by) && !p.reason?.trim()) throw new Error("say in `reason` the person's words that give the general tolerance: it is never a guess");
      if (p.generalTolerance === null) delete t.generalTolerance;
      else t.generalTolerance = generalTolerance(p.generalTolerance);
    }
    if (p.making !== undefined) {
      if (p.making === null) delete t.making;
      else {
        const m = Making.parse(p.making);
        ctx.checkMaking?.(m);
        t.making = m;
      }
    }
    if (p.density !== undefined) { if (p.density === null) delete t.density; else t.density = p.density; }
    t = ParamTable.parse({ ...t, id: paramTableId(item), kind: "parameters", item });

    // Everything must still work out: the parameters, and every feature's expressions.
    const r = resolveParams(t);
    if (r.errors.size) throw new Error(`not changed: ${[...r.errors].map(([n, e]) => `${n}: ${e}`).join("; ")}`);
    const feats = featuresOf(d, item);
    // A rename moves the features' expressions with it.
    const moved = feats.map((f) => {
      let exprs = f.value.exprs;
      if (exprs && renames.length) exprs = Object.fromEntries(Object.entries(exprs).map(([k, v]) => [k, renames.reduce((s, [a, b]) => renameIn(s, a, b), v)]));
      const a = applyExprs({ ...node(f.value), ...(exprs ? { exprs } : {}) }, r.values);
      return { f, exprs, a };
    });
    const failing = moved.filter((m) => m.a.errors.length);
    if (failing.length) throw new Error(`not changed: ${failing.map((m) => `${m.f.value.title} (${m.a.errors.join("; ")})`).join("; ")}`);

    // Sketch dimensions bound to parameters (D0196): renamed with them, worked out, and each sketch must still solve.
    const sketchMoves: { x: ReturnType<typeof sketchesOf>[number]; next: Record<string, unknown>; moved: boolean }[] = [];
    const sketchFails: string[] = [];
    for (const x of sketchesOf(d, item).filter((y) => hasSketchExprs(y.value))) {
      const renamed = renameInSketch(x.value, renames);
      const a = applySketchExprs(renamed, r.values);
      if (a.errors.length) { sketchFails.push(a.errors.join("; ")); continue; }
      if (!a.changed.length) { if (renamed !== x.value) sketchMoves.push({ x, next: node(renamed), moved: false }); continue; }
      let solved: ReturnType<typeof editSketch>;
      try { solved = editSketch(a.sketch, [], { params: r.values }); } catch (e) { sketchFails.push(`${x.value.title}: ${(e as Error).message}`); continue; }
      if (solved.report.status === "over" || solved.report.status === "failed") { sketchFails.push(`sketch ${x.value.title} wouldn't solve with ${a.changed.map((c) => sketchExprWords({ constraints: a.sketch.constraints.filter((k) => k.id === c) })).join(", ")}: ${solved.report.text}`); continue; }
      sketchMoves.push({ x, next: node(solved.sketch), moved: true });
    }
    if (sketchFails.length) throw new Error(`not changed: ${sketchFails.join("; ")}`);

    const file = d.params.get(item)?.file ?? cellFilePath(it.dir, "parameters.json");
    ctx.ensureCollection(file);
    const { provenance: _p, ...rest } = t;
    // The configurations are configs of the cell's config view (Qixi Q0021); the 3D view keeps the parameters and which is active.
    if (t.configurations.length || t0.configurations.length) {
      ctx.touch?.(configViewPath(it.dir));
      writeConfigurations(ctx.root, it.dir, t.configurations);
    }
    await ctx.write(file, { ...rest, configurations: [], about: t.about.length ? t.about : [{ subject: `cell:${item}` }] } as Record<string, unknown>, p.by);
    const changedFeatures: string[] = [];
    const bodies = new Set<string>();
    for (const m of moved) {
      const exprsMoved = JSON.stringify(m.exprs) !== JSON.stringify(m.f.value.exprs);
      if (!m.a.changed.length && !exprsMoved) continue;
      const { provenance: _v, ...fv } = node(m.a.feature);
      await ctx.write(m.f.file, fv, p.by);
      if (m.a.changed.length) { changedFeatures.push(m.f.value.id); bodies.add(m.f.value.body); }
    }
    const movedSketches: string[] = [];
    for (const m of sketchMoves) {
      const { provenance: _v, ...sv } = m.next;
      await ctx.write(m.x.file, sv, p.by);
      if (m.moved) movedSketches.push(m.x.value.id);
    }
    if (movedSketches.length && ctx.sketchesMoved) for (const b of await ctx.sketchesMoved(movedSketches, p.by)) bodies.add(b);
    const rebuilt: ParamsSetAnswerRow[] = [];
    for (const b of bodies) {
      const a = await ctx.recompute(b, p.by);
      rebuilt.push({ body: b, status: a.result?.status ?? "?", ...(a.result?.volume !== undefined ? { volume: a.result.volume } : {}), text: a.text.split("\n")[0]! });
    }
    const { data: after } = await ctx.open();
    const v = view(after, item);
    const title = (id: string) => after.features.get(id)?.value.title ?? (after.sketches.get(id) ? `sketch ${after.sketches.get(id)!.value.title}` : id);
    const changed = [...movedSketches, ...changedFeatures];
    return { ...v, changedFeatures, ...(movedSketches.length ? { changedSketches: movedSketches } : {}), rebuilt, text: `${v.text}${changed.length ? `\nChanged ${changed.map(title).join(", ")}; rebuilt ${rebuilt.map((x) => `${x.body} (${x.status}${x.volume !== undefined ? `, ${+x.volume.toFixed(2)} mm³` : ""})`).join(", ")}.` : ""}` };
  };

  // ── mass ──

  /** The bodies of an item, or of each placed part of an assembly, with where each sits. */
  async function placedBodies(d: NiulangData, item?: string, body?: string): Promise<{ title: string; left?: string[]; bodies: { name: string; body: string; step: string; item: string; transform?: Transform }[] }> {
    if (body) {
      const b = d.bodies.get(body);
      if (!b) throw new Error(`no body "${body}" (bodies: ${[...d.bodies.keys()].join(", ") || "none"})`);
      return { title: b.value.title, bodies: [{ name: b.value.title, body, step: b.step, item: b.item ?? d.trees.get(body)?.item ?? "" }] };
    }
    if (!item) throw new Error("say which item (a part or an assembly) or which body");
    const it = itemOf(d, item), twice = madeExact(d);
    if (d.assemblies.has(it.value.id)) {
      const a = await ctx.assembly(it.value.id);
      return { title: it.value.title, left: leftOutWords(twice, a.instances.flatMap((x) => x.view.bodies.map((b) => b.body.id))), bodies: a.instances.flatMap((x) => x.view.bodies.filter((b) => !twice.has(b.body.id)).map((b) => ({ name: `${x.alias}${x.view.bodies.length > 1 ? ` ${b.body.title}` : ""}`, body: b.body.id, step: b.step, item: x.view.item.id, transform: x.transform }))) };
    }
    const all = [...d.bodies.values()].filter((b) => b.item === it.value.id), own = all.filter((b) => !twice.has(b.value.id));
    if (!own.length) throw new Error(`${it.value.title} has no bodies yet`);
    return { title: it.value.title, left: leftOutWords(twice, all.map((b) => b.value.id)), bodies: own.map((b) => ({ name: b.value.title, body: b.value.id, step: b.step, item: it.value.id })) };
  }

  const mass: H<"mass.get"> = async ({ item, body, material, density }) => {
    const { data: d } = await ctx.open();
    const { title, bodies, left } = await placedBodies(d, item, body);
    const parts: MassPart[] = [];
    const override = material ? densityOf({ material: materialKey(material) ?? material, ...(density !== undefined ? { density } : {}) }) : density !== undefined ? { density, words: "custom", source: "given" } : undefined;
    if (material && !override) throw new Error(`no material "${material}" known (known: ${Object.values(MATERIALS).map((m) => m.words).join(", ")}); give its density instead`);
    const materials = new Set<string>();
    const weigh = weigher(ctx, d);
    // T-slot bars are drawn simplified (Niulang 0254): their volume is the maker's cross-section, or they aren't counted.
    const notes: string[] = [];
    let scaled = false;
    for (const b of bodies) {
      const w = await weigh(b, "mass");
      if (w.note) notes.push(w.note);
      if (!w.props) continue;
      scaled ||= !!w.scale;
      const m = override ?? w.material;
      if (m) materials.add(m.words);
      parts.push({ name: b.name, props: w.props, ...(m ? { density: m.density } : {}), ...(b.transform ? { transform: b.transform } : {}) });
    }
    if (scaled) notes.push("Surface and inertia aren't given: they would come from the simplified shape");
    if (!parts.length) return { ...(left?.length ? { left } : {}), notes, ...(item ? { item } : {}), ...(body ? { body } : {}), text: `${title}: mass not given.\n${notes.join(". ")}.` };
    const { area, inertia, principal, ...sum } = combineMass(parts);
    const m = scaled ? sum : { ...sum, area, inertia, principal };
    const words = materials.size ? [...materials].join(" + ") : undefined;
    const missing = parts.filter((x) => x.density === undefined).map((x) => x.name);
    const text = massText(title, m, words) + (missing.length && missing.length < parts.length ? `\n(no material on ${missing.join(", ")}: mass not given)` : "") + (left?.length ? `\n${left.join(". ")}.` : "") + (notes.length ? `\n${notes.join(". ")}.` : "");
    return { ...m, ...(left?.length ? { left } : {}), ...(notes.length ? { notes } : {}), ...(item ? { item } : {}), ...(body ? { body } : {}), ...(words ? { material: words } : {}), text };
  };

  // ── exports ──

  function outPath(d: NiulangData, item: string, out: string | undefined, name: string, ext: string): string {
    if (out) {
      if (out.startsWith("/") || out.includes("..")) throw new Error("out is a path inside the knowledge base (no leading / or ..)");
      return out.endsWith(`.${ext}`) ? out : `${out}.${ext}`;
    }
    const it = d.items.get(item);
    return cellExportPath(it?.dir ?? "", it?.value.cellKind === "assembly" ? "assembly" : "3d", `${slug(name)}.${ext}`);
  }
  function save(rel: string, bytes: Uint8Array | string) {
    ctx.touch?.(rel);
    mkdirSync(join(ctx.root, rel, ".."), { recursive: true });
    writeFileSync(join(ctx.root, rel), bytes);
  }

  /** How finely a body is cut into triangles for printing: 0.01 mm chord or 0.1% of its size, whichever is bigger; 0.2 rad
   * (FITTED: slicers like Cura see facets above ~0.05 mm on small round parts). */
  const fineOf = (e: Engine | undefined, deflection?: number) => async (shape: string) => {
    const pr = await e!.call("props", { shape });
    const size = Math.max(...[0, 1, 2].map((k) => pr.bbox[1][k]! - pr.bbox[0][k]!));
    return { linearDeflection: deflection ?? Math.max(0.01, size * 0.001), angularDeflection: 0.2 };
  };
  type Placed = Awaited<ReturnType<typeof placedBodies>>["bodies"];
  /** Each body's triangles, by its STEP or mesh file. */
  async function meshesOf(d: NiulangData, bodies: Placed, e: Engine | undefined, by: string, deflection?: number): Promise<Map<string, Mesh>> {
    const meshes = new Map<string, Mesh>(), fine = fineOf(e, deflection);
    for (const b of bodies) {
      if (meshes.has(b.step)) continue;
      // A mesh goes out as it came in (Niulang 0242): its own triangles, moved to where its part is.
      if (d.bodies.get(b.body)?.value.mesh) { meshes.set(b.step, oneMesh((await readStep(join(ctx.root, b.step))).meshes)); continue; }
      meshes.set(b.step, await withShape(ctx.root, e!, b.step, by, async (shape) => e!.call("tessellate", { shape, ...(await fine(shape)) }, { by, label: `mesh of ${b.step}` })));
    }
    return meshes;
  }
  /** A part as it goes to a slicer (Qixi Q0094): the same triangles as its STL, nothing written. */
  async function forSlicer(item: string, by: string): Promise<{ title: string; parts: PlacedMesh[]; up?: [number, number, number]; left?: string[] }> {
    const { data: d } = await ctx.open(), it = itemOf(d, item);
    if (it.value.cellKind === "assembly") throw new Error(`${it.value.title} is an assembly: slice its parts one by one`);
    const { title, bodies, left } = await placedBodies(d, it.value.id);
    const e = bodies.every((b) => d.bodies.get(b.body)?.value.mesh) ? undefined : await ctx.engine();
    const meshes = await meshesOf(d, bodies, e, by), up = tableOf(d, it.value.id).making?.up;
    return { title, parts: bodies.map((b) => ({ name: b.name, mesh: meshes.get(b.step)!, ...(b.transform ? { transform: b.transform } : {}) })), ...(up ? { up: [...up] as [number, number, number] } : {}), ...(left?.length ? { left } : {}) };
  }

  const exportMesh: H<"export.mesh"> = async ({ item, format, out, deflection, by }) => {
    const { data: d } = await ctx.open();
    const it = itemOf(d, item);
    const { title, bodies, left } = await placedBodies(d, it.value.id);
    const without = left?.length ? ` ${left.join(". ")}.` : "";
    const isMesh = (b: { body: string }) => d.bodies.get(b.body)?.value.mesh;
    if (format === "step") for (const b of bodies) exactOnly(d.bodies.get(b.body)!.value, "a STEP export (export STL or 3MF instead)");
    const e = bodies.every(isMesh) ? undefined : await ctx.engine();
    // The colour of each placed copy: its body's, else its part's own, else its material's usual one (Niulang D0212,
    // D0227); faces with a colour of their own or their feature's are painted one by one (`faceColours`).
    const coloursOf = (b: { body: string }) => bodyColoursOf(d, b.body);
    const colourOfBody = (b: { item: string; body: string }) => { const c = coloursOf(b); return c.body ?? c.part ?? c.material ?? colourOf(tableOf(d, b.item)); };
    const refsOf = (body: string) => [...d.refs.values()].filter((r) => r.value.body === body).map((r) => r.value);
    const fine = fineOf(e, deflection);
    /** Each face's colour in the engine's face order, or undefined when no face has its own (Niulang D0227). */
    const faceColours = (b: { body: string }, mesh: Mesh) => { const c = coloursOf(b); return c.refs.length ? faceColoursOf(mesh, refsOf(b.body), c) : undefined; };
    if (format === "step") {
      // One STEP of the placed parts, each its own product in its colour (Niulang D0212): OCCT writes each shape where
      // the assembly puts it, colour.ts merges and paints them.
      const parts: StepPart[] = [];
      for (const b of bodies) {
        const { step, faces } = await withShape(ctx.root, e!, b.step, by, async (shape) => {
          const step = (await e!.call("exportStep", { shape, ...(b.transform ? { transform: b.transform } : {}) }, { by, label: `STEP of ${b.step}` })).step;
          // Faces in the engine's order (the same shape's mesh), for a style per face (D0227).
          const faces = coloursOf(b).refs.length ? faceColours(b, await e!.call("tessellate", { shape, ...(await fine(shape)) }, { by, label: `faces of ${b.step}` })) : undefined;
          return { step, faces };
        });
        const colour = colourOfBody(b);
        parts.push({ name: b.name, step, ...(colour ? { colour } : {}), ...(faces ? { faces } : {}) });
      }
      const styling: StepFaceStyling[] = [];
      const text = mergeColouredSteps(parts, title, styling);
      const rel = outPath(d, it.value.id, out, it.value.id, "step");
      save(rel, text);
      const coloured = parts.filter((p) => p.colour).length;
      const styledFaces = styling.reduce((n, x) => n + x.faces, 0);
      const skipped = styling.filter((x) => x.skipped).map((x) => `${x.name}: faces not coloured one by one (${x.skipped})`);
      return { file: rel, format, bytes: text.length, triangles: 0, text: `Wrote ${rel}: STEP of ${title}, ${bodies.length} bod${bodies.length === 1 ? "y" : "ies"} as ${bodies.length} named product${bodies.length === 1 ? "" : "s"}, ${coloured ? `${coloured} coloured${coloured < parts.length ? ` (${parts.length - coloured} with no material or colour set)` : ""}` : "no colours (set a material or a colour with niulang_params)"}${styledFaces ? `, ${styledFaces} face${styledFaces === 1 ? "" : "s"} in their own colours` : ""}, ${(text.length / 1024).toFixed(1)} KB, millimetres.${skipped.length ? ` ${skipped.join("; ")}.` : ""}${without}` };
    }
    const meshes = await meshesOf(d, bodies, e, by, deflection);
    const placed: PlacedMesh[] = bodies.map((b) => ({ name: b.name, mesh: meshes.get(b.step)!, ...(b.transform ? { transform: b.transform } : {}) }));
    const triangles = placed.reduce((s, p) => s + p.mesh.index.length / 3, 0);
    const rel = outPath(d, it.value.id, out, it.value.id, format);
    let bytes: Uint8Array;
    if (format === "stl") bytes = writeStl(placed, `Niulang ${title}`);
    else {
      const steps = [...meshes.keys()];
      const objects = steps.map((s) => { const b = bodies.find((x) => x.step === s)!; const colour = colourOfBody(b); const faces = faceColours(b, meshes.get(s)!); return { name: b.name, mesh: meshes.get(s)!, ...(colour ? { colour } : {}), ...(faces ? { faces } : {}) }; });
      bytes = write3mf(objects, bodies.map((b) => ({ object: steps.indexOf(b.step), ...(b.transform ? { transform: b.transform } : {}) })), title);
    }
    save(rel, bytes);
    return { file: rel, format, bytes: bytes.length, triangles, text: `Wrote ${rel}: ${format.toUpperCase()} of ${title}, ${bodies.length} bod${bodies.length === 1 ? "y" : "ies"}, ${triangles} triangles, ${(bytes.length / 1024).toFixed(1)} KB, millimetres.${without}` };
  };

  const exportDxf: H<"export.dxf"> = async ({ ref, out, by }) => {
    const { data: d } = await ctx.open();
    const r = d.refs.get(refNamed(d, ref)?.id ?? "");
    if (!r) throw new Error(`no named ref "${ref}" (niulang_body lists a body's refs; a DXF is of one flat face)`);
    if (r.value.lost || !r.value.faces.length) throw new Error(`${r.value.name} has no face now`);
    if (r.value.geometry.type !== "plane") throw new Error(`${r.value.name} isn't a flat face (it's ${r.value.geometry.type})`);
    const b = d.bodies.get(r.value.body);
    if (!b) throw new Error(`${r.value.name} is on ${r.value.body}, which has no STEP yet`);
    exactOnly(b.value, "a DXF of a face");
    const e = await ctx.engine();
    const o = await withShape(ctx.root, e, b.step, by, (shape) => e.call("faceOutline", { shape, faces: r.value.faces }, { by, label: `outline of ${r.value.name}` }));
    const wires = flattenOutline(o);
    const text = writeFaceDxf(wires, `Niulang: ${r.value.name} of ${b.value.title}, mm, seen from outside the face`);
    const item = b.item ?? d.trees.get(r.value.body)?.item ?? "";
    const rel = outPath(d, item, out, `${item}-${r.value.name}`, "dxf");
    save(rel, text);
    const entities = wires.reduce((s, w) => s + w.length, 0);
    const holes = wires.length - 1;
    return { file: rel, format: "dxf", bytes: text.length, entities, text: `Wrote ${rel}: DXF of ${r.value.name} (${+o.area.toFixed(2)} mm²), outline ${wires[0]?.length ?? 0} edge${wires[0]?.length === 1 ? "" : "s"}${holes ? ` and ${holes} hole${holes === 1 ? "" : "s"} or cut-out${holes === 1 ? "" : "s"}` : ""}, ${entities} entities, millimetres, seen from outside the face.` };
  };

  /** The parts list as CSV (Niulang 0254): an assembly's as assembly.get answers it, a part's as one line of its own. */
  const exportParts: H<"export.parts"> = async ({ item, out, write = true }) => {
    const { data: d } = await ctx.open();
    const it = itemOf(d, item), id = it.value.id, title = it.value.title;
    const { bom, notes } = await ctx.parts(id);
    const csv = partsCsv(bom.lines);
    const rel = write ? outPath(d, id, out, `${id}-parts`, "csv") : undefined;
    if (rel) save(rel, `\uFEFF${csv}`); // with a byte order mark, so a spreadsheet reads × and ° right
    return { item: id, title, ...bom, ...(rel ? { file: rel } : {}), csv, text: [`${title}. ${bomText(bom)}`, ...notes, ...(rel ? [`Wrote ${rel} (CSV).`] : [])].join(" ") };
  };

  const handlers = { "export.parts": exportParts, "params.get": get, "params.set": set, "mass.get": mass, "export.mesh": exportMesh, "export.dxf": exportDxf } satisfies { [M in keyof Methods]?: H<M> };
  /** A mark of what forSlicer gives: each body's file as it is, and the way up. */
  async function sliceMark(item: string): Promise<string> {
    const { data: d } = await ctx.open(), it = itemOf(d, item), h = createHash("sha256");
    const { bodies } = await placedBodies(d, it.value.id);
    for (const b of bodies) h.update(`\n${b.body}\n`).update(await readFile(join(ctx.root, b.step)).catch(() => "not there"));
    return h.update(JSON.stringify(tableOf(d, it.value.id).making?.up ?? null)).digest("hex").slice(0, 16);
  }

  /** A slice's G-code beside the part's other exports, by its own name. */
  async function keepSlice(item: string, name: string, from: string): Promise<string> {
    const { data: d } = await ctx.open(), it = itemOf(d, item), rel = cellExportPath(it.dir, "3d", name);
    ctx.touch?.(rel);
    await mkdir(join(ctx.root, rel, ".."), { recursive: true });
    await copyFile(from, join(ctx.root, rel));
    return rel;
  }

  return { handlers, forSlicer, sliceMark, keepSlice };
}

type ParamsSetAnswerRow = { body: string; status: string; volume?: number; text: string };
