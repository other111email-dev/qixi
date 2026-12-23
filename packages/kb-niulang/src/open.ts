/**
 * `niulang.open` (batch 41 v1; Ben, 2026-12-20: "yes please" to "(b) the server resolves the chain"): one call that
 * opens a cell and answers everything the first frame needs, so the page (or an agent) never discovers a level and asks
 * again. Each round trip costs a network wait on a remote server; this keeps the waves before the first drawing at one.
 *
 *  - A part: its view (as `item.get`) and the feature tree of each body that has one (as `body.get`). Bodies with no
 *    tree (an imported STEP) are left out of `trees`: no `body.get` that fails.
 *  - An assembly: its view (as `assembly.get`, with `row`), and every sub-assembly followed down to any depth: a
 *    sub-assembly's instance stays as it was (its cell's own bodies), and its parts follow it as instances of their own,
 *    `<instance>/<sub-instance>` with the transforms composed and `in` naming the instance they sit in. A cell that
 *    contains itself (through any chain) is followed once, and `nestProblems` says where it stopped (nested.ts, which
 *    mates, drives and the clash check use too, 0243).
 *  - `meshes`: each STEP the first frame draws, whether its `.mesh` (Niulang D0113) is there and the STEP hash it was
 *    made from (batch 41 m1, Niulang 0238): one missing is made first (in the server's mesh thread), so the page fetches
 *    only meshes, by a URL that names the hash (cached by the browser; no 404 round trips).
 *
 * Reads only, like the calls it stands for: it runs `item.get` / `assembly.get` / `body.get` in the server (the same
 * handlers, so the answers are the same as asking each), on the knowledge base the server keeps (Niulang D0142).
 */
import type { AssemblyView, BodyTreeView, ItemView, Mate, Methods, OpenAnswer } from "@niulang/core";
import { nestedAssembly } from "./nested.ts";

export interface OpenContext {
  root: string;
  /** The cell's kind, from the kept knowledge base; undefined: no such cell. */
  kindOf(item: string): Promise<string | undefined>;
  /** Whether a body has a feature tree (a built part, not an imported STEP). */
  hasTree(body: string): Promise<boolean>;
  itemGet(p: Methods["item.get"]["params"]): Promise<ItemView>;
  assemblyGet(p: Methods["assembly.get"]["params"]): Promise<AssemblyView>;
  /** The mates an assembly's cell keeps (0243: parts moved inside a sub-assembly stand by them). */
  mates(item: string): Promise<Mate[]>;
  bodyGet(p: Methods["body.get"]["params"]): Promise<BodyTreeView>;
  /** The STEP's mesh, made if it isn't there (batch 41 m1): its STEP hash, or undefined when it couldn't be made. */
  mesh(step: string): Promise<{ hash: string } | undefined>;
}

export function openHandler(ctx: OpenContext): (p: Methods["open"]["params"]) => Promise<OpenAnswer> {
  /** The feature trees of the bodies that have one. */
  const treesOf = async (views: ItemView[]) => {
    const trees: Record<string, BodyTreeView> = {};
    for (const v of views) {
      for (const b of v.bodies) {
        if (trees[b.body.id] || !(await ctx.hasTree(b.body.id))) continue;
        trees[b.body.id] = await ctx.bodyGet({ body: b.body.id });
      }
    }
    return trees;
  };
  const meshesOf = async (views: ItemView[]): Promise<OpenAnswer["meshes"]> => {
    const steps = [...new Set(views.flatMap((v) => v.bodies.map((b) => b.step)))].sort();
    // One at a time in the mesh thread anyway; asked together, the ones already there answer at once.
    return Promise.all(steps.map(async (step) => {
      const m = await ctx.mesh(step).catch(() => undefined);
      return m ? { step, mesh: true, hash: m.hash } : { step, mesh: false };
    }));
  };
  return async ({ item, row }) => {
    const t0 = performance.now();
    const kind = await ctx.kindOf(item);
    if (kind === undefined) {
      // The same answer as item.get for a cell that isn't there (NotFound, with the list of cells).
      await ctx.itemGet({ item });
      throw new Error(`no cell "${item}"`);
    }
    if (kind !== "assembly") {
      const { timings: _t, ...view } = await ctx.itemGet({ item });
      return { kind: "item", item: view, trees: await treesOf([view]), meshes: await meshesOf([view]), timings: { ms: Math.round(performance.now() - t0) } };
    }
    const { timings: _t, ...top } = await ctx.assemblyGet({ item, ...(row ? { row } : {}) });
    const { view: assembly, depth, problems: nestProblems } = await nestedAssembly({ sub: (cell) => ctx.assemblyGet({ item: cell }), mates: ctx.mates }, top);
    const views = assembly.instances.map((i) => i.view);
    return {
      kind: "assembly",
      assembly,
      trees: {},
      meshes: await meshesOf(views),
      depth,
      ...(nestProblems.length ? { nestProblems } : {}),
      timings: { ms: Math.round(performance.now() - t0) },
    };
  };
}
