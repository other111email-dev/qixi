/**
 * The mate commands (Niulang D0039–D0042) over a knowledge base folder: `makeHandlers` mixes these in, so
 * the HTTP server, the CLI, the MCP server and Zhinü's session all run the same code (Zhinü D0004).
 *
 * Mates live in the assembly cell's `views/assembly/mates.json` (a map id → mate node), written through
 * `writeNode` with the caller's provenance (Zhinü D0016). A person's mate is kept at once and solved into
 * `assembly.json`'s transforms; an agent's is stored `state: "proposed"` and moves nothing until a person
 * keeps it (`mate.decide`, Zhinü D0041). Over-constrained mates are stored but move nothing (FreeCAD
 * doesn't move parts when its solve fails either), and the answer says which mates miss.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AssemblyView,
  withTeeth,
  fitCheck,
  formatSolve,
  hitTest,
  interfaceFor,
  Mate,
  type MateAnswer,
  type MateDraft,
  type MateDraftWithId,
  type MateEnd,
  type MateEndInput,
  mateAbout,
  mateReadings,
  type MatesAnswer,
  MATE_SCHEMA_VERSION,
  type Methods,
  proposeMate,
  resolveEnd,
  angleBetween,
  couplingNeeds,
  couplingNow,
  isCoupling,
  onlyItsOwn,
  type ResolvedEnd,
  solveMates,
  suggestMates,
  withTransforms,
} from "@niulang/core";
import { recordWrite } from "@zhinu/kb-host";
import { readDriveLimits } from "./drive-limits.ts";
import { limitKeys, type Nested, placesKept, standing } from "./nested.ts";
import type { Writer } from "@zhinu/kb";
import type { NiulangData } from "./kb.ts";
import { cellFileAt } from "./cell-files.ts";
import { isView3dFile, readNodeMap, removeNodes } from "./view-store.ts";

export type MateMethod = "mates.get" | "mate.hit" | "mate.propose" | "mate.add" | "mate.edit" | "mate.decide" | "mate.remove" | "mate.suggest";
type MateHandlers = { [M in MateMethod]: (params: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

export interface MateContext {
  root: string;
  /**
   * Whether `by`'s change waits as a proposal (Zhinü D0380): an agent in Manual mode. In Auto (the
   * default) an agent's change is kept when made, still its own and unverified.
   */
  proposes(by: string): boolean;
  open(): Promise<{ data: NiulangData }>;
  /** The assembly view with its item folder (`_dir`). */
  assemblyView(s: string): Promise<AssemblyView & { _dir: string }>;
  /** The same with every part inside its sub-assemblies, and their mates (0243, nested.ts). */
  nested(view: AssemblyView): Promise<Nested>;
  write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>;
  writer(by: string): Writer;
  /** Is the zhinu-link add-on on now (the fit check after a solve)? Asked each time (Niulang D0048). */
  fitOn: () => boolean;
  /** Before writing a file (relative to the root) outside `write`: undo keeps its bytes (Niulang D0107, D0117). */
  touch(rel: string): void;
}

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";
const strip = ({ _dir, ...v }: AssemblyView & { _dir: string }): AssemblyView => v;

export function mateHandlers(ctx: MateContext): MateHandlers {
  const matesPath = (dir: string) => cellFileAt(ctx.root, dir, "mates.json");

  async function load(assembly: string) {
    const v = await ctx.assemblyView(assembly);
    const { data } = await ctx.open();
    const owner = v.item.id;
    const mates = [...data.mates.values()].filter((m) => m.item === owner).map((m) => m.value).sort((a, b) => a.id.localeCompare(b.id));
    const asm = data.assemblies.get(owner)!;
    const top = strip(v), nested = await ctx.nested(top);
    return { v, top, nested, view: nested.view, mates, ...solvable(nested, mates), asmFile: asm.file, asm: asm.value, limits: readDriveLimits(ctx.root, v._dir) };
  }
  type Loaded = Awaited<ReturnType<typeof load>>;

  /** The mates to solve: the assembly's own whose parts are still there, and its sub-assemblies'. */
  function solvable(nested: Nested, mates: Mate[]): { solving: MateDraftWithId[]; lost: Mate[] } {
    const s = standing(nested.view, mates);
    return { solving: [...s.mates, ...nested.mates], lost: s.lost };
  }

  const fitOf = (view: AssemblyView) => (ctx.fitOn() ? fitCheck(view) : undefined);

  function answer(l: Loaded, note = ""): MatesAnswer {
    const { mates } = l;
    const solve = solveMates(l.view, l.solving);
    const fit = fitOf(withTransforms(l.top, solve.transforms));
    const fitText = fit ? ` Fit check: ${fit.ok ? "fits" : "does NOT fit"} (${fit.findings.filter((f) => f.level === "fail").length} failing, ${fit.findings.filter((f) => f.level === "ok").length} ok).` : "";
    const proposed = mates.filter((m) => m.state === "proposed");
    const gone = l.lost.length ? `\nNot solved, a part it holds is no longer in its sub-assembly: ${l.lost.map((m) => m.title).join(", ")}. Remove ${l.lost.length > 1 ? "them" : "it"} or mate again.` : "";
    return { mates, ...(l.nested.mates.length ? { nested: l.nested.mates } : {}), solve, ...(fit ? { fit } : {}), text: `${note}${formatSolve(solve, mates)}${gone}${proposed.length ? `\n${proposed.length} proposed, waiting for a person to keep or drop: ${proposed.map((m) => m.title).join(", ")}.` : ""}${fitText}` };
  }

  /** Solve the kept mates and store the transforms that changed (not when over-constrained). */
  async function solveIn(l: Loaded, by: string): Promise<string> {
    const s = solveMates(l.view, l.solving);
    if (s.status === "over") return "Not moved: the mates don't all hold. ";
    if (!s.moved.length) return "";
    const node = { ...l.asm, instances: placesKept(l.asm.instances, l.nested, s.transforms) };
    await ctx.write(l.asmFile, node as unknown as Record<string, unknown>, by);
    return "";
  }

  /** The drive limits stored on the joints (Niulang D0119), when there are any. */
  const withLimits = (a: MatesAnswer, l: Loaded): MatesAnswer => { const limits = { ...limitKeys(l.nested, a.solve), ...l.limits }; return Object.keys(limits).length ? { ...a, limits } : a; };

  function ensureCollection(path: string) {
    const abs = join(ctx.root, path);
    if (existsSync(abs) || isView3dFile(path)) return; // assembly.jsonl is made by its first write (e18)
    ctx.touch(path);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, "{}\n");
  }

  async function reloaded(assembly: string, note: string, id?: string): Promise<MateAnswer | MatesAnswer> {
    const l = await load(assembly);
    const a = withLimits(answer(l, note), l);
    if (!id) return a;
    const mate = l.mates.find((m) => m.id === id);
    if (!mate) throw new Error(`mate ${id} wasn't stored`);
    return { ...a, mate };
  }

  function findMate(l: Loaded, s: string): Mate {
    const inner = l.nested.mates.find((x) => x.id === s || x.title.toLowerCase() === s.toLowerCase());
    if (inner && !l.mates.some((x) => x.id === s)) throw new Error(`${inner.title} belongs to the sub-assembly's own cell (${l.view.instances.find((i) => i.id === inner.in)?.view.item.id}): open that assembly and change it there`);
    const m = l.mates.find((x) => x.id === s) ?? l.mates.find((x) => x.title.toLowerCase() === s.toLowerCase());
    if (!m) throw new Error(`no mate "${s}" in ${l.v.item.title} (mates: ${l.mates.map((x) => `${x.id} (${x.title})`).join(", ") || "none"})`);
    return m;
  }

  /** An end given by a point: the hit candidates, paired with the other end so the mate makes sense. */
  function endsOf(view: AssemblyView, from: MateEndInput, to: MateEndInput) {
    const hits: { from?: ReturnType<typeof hitTest>; to?: ReturnType<typeof hitTest> } = {};
    const options = (e: MateEndInput, k: "from" | "to"): MateEnd[] => {
      if ("ref" in e) return [e];
      const h = hitTest(view, e.at, e.instance);
      hits[k] = h;
      if (!h.candidates.length) throw new Error(`The arrow's ${k === "from" ? "tail" : "tip"}: ${h.text}`);
      return h.candidates.map((c) => c.end);
    };
    const fa = options(from, "from"), ta = options(to, "to");
    // Every pairing that makes a mate, best first: nearer candidates, and faces against each other rather than
    // facing the same way (an arrow from a board onto a standoff's top means the board's bottom goes on it).
    let first: unknown;
    let best: { a: MateEnd; b: MateEnd; score: number } | undefined;
    fa.forEach((a, i) => ta.forEach((b, j) => {
      try {
        const r = mateReadings(view, a, b).readings[0]!.mate;
        // A cylinder onto a face (0243) only when nothing nearer to it fits: an arrow onto a post still means its end.
        const mixed = r.mate === "tangent" || r.mate === "rack" ? 20 : 0;
        const score = i + j + mixed + ((r.mate === "coincident" || r.mate === "distance") && r.flip ? 10 : 0);
        if (!best || score < best.score) best = { a, b, score };
      } catch (e) {
        first ??= e;
      }
    }));
    if (best) return { from: best.a, to: best.b, hits };
    throw first instanceof Error ? first : new Error(String(first));
  }

  /** A mate's second end (0243): as given, or the nearest named end of the same part at a point. */
  function secondEnd(view: AssemblyView, e: MateEndInput, instance: string): MateEnd {
    if ("ref" in e) return e;
    const h = hitTest(view, e.at, instance);
    if (!h.candidates.length) throw new Error(`The second end: ${h.text}`);
    return h.candidates[0]!.end;
  }

  return {
    async "mates.get"({ assembly }) {
      const l = await load(assembly);
      return withLimits(answer(l), l);
    },
    async "mate.hit"({ assembly, at, instance }) {
      const l = await load(assembly);
      return hitTest(l.view, at, instance);
    },
    async "mate.propose"({ assembly, from, to, from2, to2, mate, flip, offset, angle, ratio, lead }) {
      const l = await load(assembly);
      const e = endsOf(l.view, from, to);
      const p = proposeMate(l.view, l.solving, e.from, e.to, { ...(mate ? { mate } : {}), ...(flip !== undefined ? { flip } : {}), ...(offset !== undefined ? { offset } : {}), ...(angle !== undefined ? { angle } : {}), ...(from2 ? { a2: secondEnd(l.view, from2, e.from.instance) } : {}), ...(to2 ? { b2: secondEnd(l.view, to2, e.to.instance) } : {}), ...(ratio ? { ratio } : {}), ...(lead !== undefined ? { lead } : {}) });
      const iface = interfaceFor(l.view, p.mate);
      const fit = fitOf(withTransforms(l.top, p.solve.transforms));
      const fitText = fit ? ` Fit check after: ${fit.ok ? "fits" : "does NOT fit"}${fit.findings.filter((f) => f.level === "fail").map((f) => `; ${f.text}`).join("")}.` : "";
      return { ...p, mate: { ...p.mate, ...(iface ? { interface: iface } : {}) }, text: p.text + fitText, ...(e.hits.from || e.hits.to ? { hits: e.hits } : {}), ...(fit ? { fit } : {}) };
    },
    async "mate.add"({ assembly, mate: draft, by }) {
      const l = await load(assembly);
      if (!draft?.a) throw new Error("a mate needs its ends: a (moves) and b, each { instance, ref }");
      const d = withTeeth(l.view, onlyItsOwn(draft as MateDraft)); // two generated gears say their own ratio (0244)
      const a = resolveEnd(l.view, d.a);
      const b = d.mate === "ground" ? undefined : d.b ? resolveEnd(l.view, d.b) : undefined;
      if (d.mate !== "ground" && !b) throw new Error(`a ${d.mate} mate needs a second end (b)`);
      const second = (e: MateEnd | undefined): ResolvedEnd | undefined => (e ? resolveEnd(l.view, e) : undefined);
      const a2 = second(d.a2), b2 = second(d.b2);
      if ((d.mate === "width" || d.mate === "slot") && !b2) throw new Error(`a ${d.mate} mate needs its second ${d.mate === "width" ? "face" : "rounded end"} (b2)`);
      const needs = couplingNeeds(d);
      if (needs) throw new Error(`${d.title?.trim() || `${a.name} ⟷ ${b?.name}`}: ${needs}`);
      const now = couplingNow(l.view, d);
      if (now.problem) throw new Error(now.problem);
      const phase = d.phase ?? now.phase;
      // Check it makes sense before anything is written (solveMates throws in words for a wrong pairing).
      // Manual mode: an agent's mate waits for a person (D0039, D0041); Auto (Zhinü D0380): kept when made.
      const state = ctx.proposes(by) ? "proposed" : (d.state ?? "kept");
      const title = d.title?.trim() || (b ? `${a.name} ⟷ ${b.name}` : `${a.name} grounded`);
      let id = `mate-${slug(l.v.item.id)}-${slug(title)}`;
      for (let k = 2; l.mates.some((m) => m.id === id); k++) id = `mate-${slug(l.v.item.id)}-${slug(title)}-${k}`;
      const node = Mate.parse({
        id, kind: "mate", schemaVersion: MATE_SCHEMA_VERSION, mate: d.mate, title,
        a: a.end, ...(b ? { b: b.end } : {}), ...(a2 ? { a2: a2.end } : {}), ...(b2 ? { b2: b2.end } : {}),
        ...(d.ratio ? { ratio: d.ratio } : {}), ...(d.lead !== undefined ? { lead: d.lead } : {}), ...(phase !== undefined ? { phase } : {}),
        flip: d.flip ?? false, offset: d.offset ?? 0,
        // An angle mate with no angle keeps the one the parts make now (0° while parallel, D0118).
        ...(d.angle !== undefined ? { angle: d.angle } : d.mate === "angle" && b ? { angle: Number(angleBetween(l.view, a.end, b.end).toFixed(2)) } : {}), ...(d.tolerance !== undefined ? { tolerance: d.tolerance } : {}),
        state, suppressed: d.suppressed ?? false,
        ...(d.reason ? { reason: d.reason } : {}),
        ...((d.interface ?? interfaceFor(l.view, d)) ? { interface: d.interface ?? interfaceFor(l.view, d) } : {}),
        about: [...mateAbout(l.view, d), { item: l.v.item.id, alias: l.v.item.title }],
        provenance: { by, at: new Date().toISOString() },
      });
      solveMates(l.view, [...l.solving, { ...node, state: "kept" } as MateDraftWithId]);
      ensureCollection(matesPath(l.v._dir));
      const { provenance: _p, ...rest } = node;
      await ctx.write(matesPath(l.v._dir), rest as unknown as Record<string, unknown>, by);
      let note = "";
      if (state === "kept") {
        const after = await load(assembly);
        note = await solveIn(after, by);
      } else note = `Proposed (Manual mode: an agent's mate waits for a person to keep it in Items, or mate.decide). `;
      return (await reloaded(assembly, `${note}`, id)) as MateAnswer;
    },
    async "mate.edit"({ assembly, mate, flip, offset, angle, ratio, lead, phase, type, suppressed, tolerance, title, by }) {
      const l = await load(assembly);
      const m = findMate(l, mate);
      if (ctx.proposes(by) && m.state === "kept") throw new Error(`${m.title} is kept (Manual mode): an agent changes it by proposing another mate (mate.add) with its reason, and the person keeps that one and removes this.`);
      let changed = onlyItsOwn({ ...m, ...(flip !== undefined ? { flip } : {}), ...(offset !== undefined ? { offset } : {}), ...(angle !== undefined ? { angle } : {}), ...(type ? { mate: type } : {}), ...(suppressed !== undefined ? { suppressed } : {}), ...(tolerance !== undefined ? { tolerance } : {}), ...(title?.trim() ? { title: title.trim() } : {}), ...(ratio ? { ratio } : {}), ...(lead !== undefined ? { lead } : {}) });
      if ((changed.mate === "width" || changed.mate === "slot") && !changed.b2) {
        // The second end the two named ends themselves point to (the facing wall, the slot's other end), when there is one.
        const r = mateReadings(l.view, m.a, m.b!).readings.find((x) => x.mate.mate === changed.mate)?.mate;
        if (!r?.b2) throw new Error(`a ${changed.mate} mate needs its second ${changed.mate === "width" ? "face" : "rounded end"}: propose it again with to2`);
        Object.assign(changed, { b2: r.b2, ...(r.a2 ? { a2: r.a2 } : {}) });
      }
      if (isCoupling(changed.mate)) {
        if (type) changed = withTeeth(l.view, changed);
        const needs = couplingNeeds(changed);
        if (needs) throw new Error(`${m.title}: ${needs}`);
        const now = couplingNow(l.view, changed);
        if (now.problem) throw new Error(`${m.title}: ${now.problem}`);
        // How the teeth meet: as given, else as the parts stand now when what couples them changed.
        const moved = ratio || lead !== undefined || flip !== undefined || type;
        const p = phase ?? (moved ? (withTeeth(l.view, { ...changed, phase: undefined }).phase ?? now.phase) : changed.phase);
        delete changed.phase;
        if (p !== undefined) changed.phase = p;
      }
      const next = Mate.parse(changed);
      solveMates(l.view, l.solving.map((x) => (x.id === m.id ? { ...next, state: "kept" as const } : x)));
      const { provenance: _p, ...rest } = next;
      await ctx.write(matesPath(l.v._dir), rest as unknown as Record<string, unknown>, by);
      let note = "";
      if (next.state === "kept") {
        const after = await load(assembly);
        note = await solveIn(after, by);
      }
      return (await reloaded(assembly, note, m.id)) as MateAnswer;
    },
    async "mate.decide"({ assembly, mate, keep, by }) {
      if (ctx.writer(by).kind === "agent") throw new Error("Only a person keeps or drops a proposed mate (Zhinü D0041): show it to them; they keep it with ✓ on its row in the Workspace in Niulang.");
      const l = await load(assembly);
      const m = findMate(l, mate);
      if (m.state !== "proposed") throw new Error(`${m.title} isn't a proposal (it's ${m.state})`);
      if (!keep) return removeMate(l, m, by, `Dropped ${m.title}. `);
      const { provenance: _p, ...rest } = { ...m, state: "kept" as const };
      await ctx.write(matesPath(l.v._dir), rest as unknown as Record<string, unknown>, by);
      const after = await load(assembly);
      const note = await solveIn(after, by);
      return reloaded(assembly, `Kept ${m.title}. ${note}`);
    },
    async "mate.remove"({ assembly, mate, by }) {
      const l = await load(assembly);
      const m = findMate(l, mate);
      if (ctx.proposes(by) && m.state === "kept") throw new Error(`${m.title} is kept (Manual mode): ask them to remove it (an agent removes only its own proposals).`);
      return removeMate(l, m, by, `Removed ${m.title}. `);
    },
    async "mate.suggest"({ assembly }) {
      const l = await load(assembly);
      return suggestMates(l.view, l.solving);
    },
  };

  /**
   * Take a mate out of mates.json. writeNode only adds or replaces nodes, so this rewrites the collection
   * without it and records the write in the knowledge base's metrics like writeNode does (Zhinü D0111);
   * the parts stay where they are.
   */
  async function removeMate(l: Loaded, m: Mate, by: string, note: string): Promise<MatesAnswer> {
    const path = matesPath(l.v._dir);
    const t0 = Date.now();
    if (!(m.id in readNodeMap(ctx.root, path)) && !Object.values(readNodeMap(ctx.root, path)).some((n) => n.id === m.id)) throw new Error(`${m.title} isn't in ${path}`);
    ctx.touch(path);
    removeNodes(ctx.root, path, [m.id]);
    const w = ctx.writer(by);
    recordWrite(ctx.root, { at: new Date().toISOString(), by: w.id, ...(w.kind === "agent" ? { model: w.model } : {}), id: m.id, path, mode: "warn", outcome: "written", codes: ["removed"], ms: Date.now() - t0, retry: false });
    return reloaded(assembly(l), note);
  }
  function assembly(l: Loaded) {
    return l.v.item.id;
  }
}
