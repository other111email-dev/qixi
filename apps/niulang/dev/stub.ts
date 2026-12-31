/**
 * A stand-in for Niulang's command API (Niulang D0008 `Methods`) over a knowledge base folder, for the app's
 * dev server and tests until batch 8's S1 server (`packages/kb-niulang`) is merged. Writes stay in memory.
 * Deliberately simple: it implements what the app needs to be exercised, not S1's checks; the real
 * behaviour (fingerprint re-matching, provenance through kb-host, the full fit check) is S1's.
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import type { AcrossAnswer, Assembly, AssemblyView, Body, FitFinding, FitReport, Interface, Cell, ItemView, Methods, NamedRef, Vec3 } from "@niulang/core";
import { cell3dDir, cellFilePath, CellFile, cellOf, cellReadmePath, layoutStepPath, provenanceFor } from "@niulang/core";
import { nodeFromKnowledgeLine, readKnowledgeFile } from "@zhinu/core";
import { decodeView3d, isView3dFile, readCellReadme } from "@zhinu/core";
import { readStep, stepFaces } from "@qixi/step";
import { facesInfo } from "@qixi/view3d/faces";
import { applyDir, applyPoint, axisOffset, boardToItem, unit } from "@qixi/view3d/frames";

type Handlers = { [M in keyof Methods]: (p: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

export function stubHandlers(root: string): Handlers {
  // A view file (3d.jsonl / assembly.jsonl, Niulang 0226) reads as the map file it replaced (an assembly: its one node).
  const json = <T>(p: string): T => {
    const text = readFileSync(join(root, p), "utf8");
    if (!isView3dFile(p)) return JSON.parse(text) as T;
    const nodes = decodeView3d(p, text).nodes;
    return (p.endsWith("assembly.jsonl") ? Object.values(nodes).find((n) => n.kind === "assembly") : nodes) as T;
  };
  const items = new Map<string, { item: Cell; dir: string }>();
  // Cells by their README (Qixi Q0008), the kind from their views and the parts from the assembly view (Q0006, e11).
  for (const d of readdirSync(join(root, "products"))) {
    const dir = `products/${d}`;
    const r = existsSync(join(root, cellReadmePath(dir))) ? readCellReadme(readFileSync(join(root, cellReadmePath(dir)), "utf8")) : undefined;
    if (!r) continue;
    const views = existsSync(join(root, dir, "views")) ? readdirSync(join(root, dir, "views")) : [];
    const asm = existsSync(join(root, cellFilePath(dir, "assembly.json"))) ? json<Assembly>(cellFilePath(dir, "assembly.json")) : undefined;
    const item = cellOf(CellFile.parse(r.meta), views, (asm?.instances ?? []).map((i) => i.item));
    items.set(item.id, { item, dir });
  }
  const refs = new Map<string, NamedRef>(); // all refs, by id
  const refsOf = new Map<string, string[]>(); // item → ref ids
  const interfaces = new Map<string, Interface[]>(); // assembly item → interfaces
  for (const [id, { dir }] of items) {
    const r = existsSync(join(root, cellFilePath(dir, "refs.json"))) ? Object.values(json<Record<string, NamedRef>>(cellFilePath(dir, "refs.json"))) : [];
    for (const x of r) refs.set(x.id, x);
    refsOf.set(id, r.map((x) => x.id));
    if (existsSync(join(root, dir, "knowledge/interfaces.json"))) interfaces.set(id, Object.values(json<Record<string, Interface>>(`${dir}/knowledge/interfaces.json`)));
    // Qixi Q0012: the cell's knowledge.jsonl, one node per line.
    if (existsSync(join(root, dir, "knowledge/knowledge.jsonl"))) interfaces.set(id, readKnowledgeFile(readFileSync(join(root, dir, "knowledge/knowledge.jsonl"), "utf8")).nodes.filter((n) => n.kind === "interface").map((n) => nodeFromKnowledgeLine(n) as unknown as Interface));
  }
  const need = (id: string) => {
    const x = items.get(id);
    if (!x) throw new Error(`No item "${id}".`);
    return x;
  };
  /** A cell's bodies: STEP sidecars in its 3D view and its layout view's derived/ (a board's), as paths. */
  const bodyFiles = (dir: string) => {
    const out: string[] = [];
    for (const m of [cell3dDir(dir), `${cell3dDir(dir)}/imported`, layoutStepPath(dir).replace(/\/[^/]+$/, "")]) {
      if (existsSync(join(root, m))) out.push(...readdirSync(join(root, m)).filter((f) => f.endsWith(".step.json")).sort().map((f) => `${m}/${f}`));
    }
    return out;
  };
  const itemView = (id: string): ItemView => {
    const { item, dir } = need(id);
    const bodies = bodyFiles(dir).map((f) => {
      const body = json<Body>(f);
      return { body, step: f.replace(/\.json$/, ""), refs: (refsOf.get(id) ?? []).map((r) => refs.get(r)!).filter((r) => r.body === body.id) };
    });
    const board = existsSync(join(root, dir, "_stub/board.json")) ? json<ItemView["board"]>(`${dir}/_stub/board.json`) : undefined;
    return { item, dir, bodies, ...(board ? { board } : {}) };
  };
  const bodyHome = (bodyId: string) => {
    for (const [id] of items) {
      const v = itemView(id);
      const b = v.bodies.find((x) => x.body.id === bodyId);
      if (b) return { item: id, view: b };
    }
    throw new Error(`No body "${bodyId}".`);
  };
  const assemblyView = (id: string): AssemblyView => {
    const { item, dir } = need(id);
    const assembly = json<Assembly>(cellFilePath(dir, "assembly.json"));
    return { assembly, item, instances: assembly.instances.map((i) => ({ id: i.id, alias: i.alias, transform: i.transform, view: itemView(i.item) })), interfaces: interfaces.get(id) ?? [] };
  };
  /** Board holes and mount refs of an assembly, in assembly coordinates (z axes, top of board / top of standoff). */
  const placed = (a: AssemblyView) => {
    const holes: { item: string; ref: string; part?: string; p: Vec3; d: Vec3 }[] = [];
    const mounts: { item: string; ref: NamedRef; p: Vec3; d: Vec3 }[] = [];
    for (const inst of a.instances) {
      const b = inst.view.board;
      for (const h of b?.holes ?? []) holes.push({ item: inst.view.item.id, ref: h.ref, ...(h.part ? { part: h.part } : {}), p: applyPoint(inst.transform, boardToItem(h.at, 0)), d: unit(applyDir(inst.transform, [0, 0, 1])) });
      for (const bv of inst.view.bodies) {
        for (const r of bv.refs) {
          if (r.role === "mount" && r.geometry.type === "axis" && !r.lost) mounts.push({ item: inst.view.item.id, ref: r, p: applyPoint(inst.transform, r.geometry.origin), d: unit(applyDir(inst.transform, r.geometry.dir)) });
        }
      }
    }
    return { holes, mounts };
  };
  const otherName = (s: Interface["sides"][number]) => (s.side === "board" ? s.ref : (refs.get(s.namedRef)?.name ?? s.namedRef));
  const itemTitle = (id: string) => items.get(id)?.item.title ?? id;
  const r2 = (x: number) => Math.round(x * 100) / 100;

  const noEngine = async (): Promise<never> => {
    throw new Error("The dev stub can't model: feature trees run in the session's engine worker (Niulang D0029, D0031).");
  };
  const noMates = async (): Promise<never> => {
    throw new Error("The dev stub doesn't solve mates: they run in the session's niulang add-on (Niulang D0039–D0042).");
  };
  const noDraw = async (): Promise<never> => {
    throw new Error("The dev stub doesn't read drawings: they're read by the session's niulang add-on (Niulang D0043–D0046).");
  };
  const noSketches = async (): Promise<never> => {
    throw new Error("The dev stub has no sketcher: sketches run in the session's niulang add-on (Niulang D0036, D0037).");
  };
  return {
    "items.list": async () => [...items.values()].map(({ item, dir }) => ({ id: item.id, title: item.title, cellKind: item.cellKind, dir })),
    // The stub fixture is in the layout from before projects (products/): no projects (Zhinü D0364).
    "projects.list": async () => [],
    "item.get": async ({ item }) => itemView(item),
    // One call for the first drawing (batch 41 v1): no feature trees here (no engine), no sub-assemblies followed.
    open: async ({ item }) => {
      const a = [...items.values()].find((x) => x.item.id === item)?.item.cellKind === "assembly";
      if (a) {
        const v = await assemblyView(item);
        return { kind: "assembly" as const, assembly: v, trees: {}, meshes: [], depth: 1, timings: { ms: 0 } };
      }
      return { kind: "item" as const, item: await itemView(item), trees: {}, meshes: [], timings: { ms: 0 } };
    },
    // The stub doesn't model: padding needs the session's engine worker (Niulang D0029).
    pad: async () => {
      throw new Error("The dev stub can't pad: modelling runs in the session's engine worker (Niulang D0029).");
    },
    // Nor feature trees (Niulang D0031–D0034): they need the engine worker too.
    "body.get": noEngine,
    "body.faces": noEngine, "body.exact": noEngine,
    "mesh.look": noEngine,
    "feature.add": noEngine,
    "sheet.flat": noEngine,
    "feature.edit": noEngine,
    "feature.rename": noEngine,
    "feature.suppress": noEngine,
    "feature.delete": noEngine,
    "feature.move": noEngine,
    "body.rollback": noEngine,
    "feature.decide": noEngine,
    "body.recompute": noEngine,
    // Nor mates (Niulang D0039–D0042): they're answered by the session's niulang add-on.
    "mates.get": noMates,
    // Cable routes (Qixi Q0025) are the session's niulang add-on's too.
    "route.get": noMates,
    "route.set": noMates,
    "route.remove": noMates,
    "route.decide": noMates,
    "route.length": noMates,
    "route.lengthDecide": noMates,
    "route.drive": noMates,
    "engine.get": async () => ({}),
    "route.cables": noMates,
    "mate.hit": noMates,
    "mate.propose": noMates,
    "mate.add": noMates,
    "mate.edit": noMates,
    "mate.decide": noMates,
    "mate.remove": noMates,
    "mate.suggest": noMates,
    // Nor assemblies made or driven (Niulang D0086–D0089): the session's niulang add-on writes and solves them.
    "assembly.create": noMates,
    "assembly.add": noMates,
    "assembly.mirror": noMates, "assembly.place": noMates, "assembly.shape": noMates,
    "assembly.remove": noMates,
    "assembly.supplied": noMates,
    drive: noMates,
    // Nor clash checks (Niulang D0090–D0092): they need the session's engine worker.
    "clash.check": noEngine,
    "clash.sweep": noEngine,
    "clash.settings": noEngine,
    // The review lens (Niulang D0192) reads the engine's body history: not in the stub.
    "review.last": noEngine,
    "review.before": noEngine,
    "walkthrough.get": noMates, "walkthrough.set": noMates, "walkthrough.play": noMates, // walkthroughs (Niulang 0260)
    explode: noMates, // exploded views (Niulang D0172): the session's niulang add-on
    // Nor measurements (Niulang D0101, D0102): measured and kept by the session's niulang add-on.
    measure: noMates,
    "measurements.get": noMates,
    "measurements.clear": noMates,
    "measurements.set": noMates,
    // Nor intent facts (Niulang D0098, D0099): written and read by the session's niulang add-on.
    "intent.add": noMates,
    "intent.about": noMates,
    // Nor parameters, mass or exports (Niulang D0164–D0167): the session's niulang add-on and its engine.
    "params.get": noMates,
    "params.set": noMates,
    // Nor colours (Niulang D0227): kept in the 3D view's file by the session's niulang add-on.
    "colour.set": noMates,
    "tolerance.get": noMates,
    "tolerance.set": noMates,
    "mass.get": noEngine, "make.get": noEngine, "make.check": noEngine, "slicer.get": noEngine, "slicer.set": noEngine, "slicer.slice": noEngine, "slicer.open": noEngine, "slicer.stop": noEngine, "slicer.now": noEngine, "slicer.save": noEngine, "motion.get": noEngine, "motion.frames": noEngine, "motion.set": noEngine, "motion.run": noEngine, "motion.stop": noEngine, "motion.scene": noEngine, "motion.export": noEngine, "motion.import": noEngine, "motion.drive": noEngine, "motion.steer": noEngine, "motion.driving": noEngine, "motion.park": noEngine, "strength.get": noEngine, "strength.field": noEngine, "strength.set": noEngine, "strength.run": noEngine, "strength.stop": noEngine, "vibration.get": noEngine, "vibration.field": noEngine, "vibration.set": noEngine, "vibration.run": noEngine, "heat.get": noEngine, "heat.field": noEngine, "heat.time": noEngine, "heat.set": noEngine, "heat.run": noEngine,
    "export.mesh": noEngine,
    "export.dxf": noEngine,
    "export.parts": noEngine,
    // Nor drawings of parts (batch 20 item E, Niulang D0174): made from the engine's hidden-line views.
    "drawing.create": noEngine,
    "drawing.get": noEngine,
    "drawing.list": noEngine,
    "drawing.edit": noEngine,
    "drawing.dimension": noEngine,
    "drawing.view": noEngine,
    "drawing.export": noEngine,
    // Nor drawings (Niulang D0043–D0046): read by the session's niulang add-on, from the bodies' meshes.
    "draw.read": noDraw,
    "draw.keep": noDraw,
    "draw.check": noDraw,
    // Nor sketches (Niulang D0036–D0037): they're solved and stored by the session's niulang add-on.
    "sketch.list": noSketches,
    "sketch.get": noSketches,
    "sketch.edit": noSketches,
    "sketch.solve": noSketches,
    "body.import": noEngine,
    "step.import": noEngine,
    "library.place": noEngine,
    "library.add": noEngine,
    "library.uses": async () => { throw new Error("the stub has no libraries"); },
    "library.find": async () => ({ text: "The stub has no libraries." }),
    direct: noEngine,
    // Nothing here changes a part, so nothing to undo (Niulang D0107).
    undo: async () => null,
    redo: async () => null,
    "assembly.get": async ({ item }) => assemblyView(item),
    "ref.name": async ({ body, name, role, faces, by }) => {
      const { item, view } = bodyHome(body);
      const step = await readStep(new Uint8Array(readFileSync(join(root, view.step))));
      const all = facesInfo(step, stepFaces(step));
      const picked = faces.map((i) => all[i]).filter((f) => !!f);
      if (!picked.length) throw new Error("No such faces on this body.");
      const fps = picked.map((f) => (f.flat ? { surface: "plane" as const, area: f.area, centroid: f.centroid, normal: f.normal } : { surface: "cylinder" as const, area: f.area, centroid: f.centroid, axis: [0, 0, 1] as Vec3 }));
      const curved = picked.find((f) => !f.flat), flat = picked.find((f) => f.flat);
      // Stub geometry (FITTED, z-axis cylinders only): a curved face → an axis through its centroid, ending at the top of the faces; a flat one → its plane.
      const top = Math.max(...picked.map((f) => f.centroid[2]));
      const geometry: NamedRef["geometry"] = curved ? { type: "axis", origin: [curved.centroid[0], curved.centroid[1], top], dir: [0, 0, 1] } : flat ? { type: "plane", origin: flat.centroid, normal: flat.normal } : { type: "faces" };
      const id = `${item}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${refs.size + 1}`;
      const ref: NamedRef = { id, kind: "named-ref", is: { ref: id }, name, aliases: [], body, role: role ?? "other", geometry, faces: fps, provenance: provenanceFor(by) };
      refs.set(id, ref);
      refsOf.set(item, [...(refsOf.get(item) ?? []), id]);
      return ref;
    },
    "ref.rename": async ({ ref, name, by }) => {
      const r = refs.get(ref);
      if (!r) throw new Error(`No ref "${ref}".`);
      const next: NamedRef = { ...r, name, aliases: [...new Set([...r.aliases, r.name])], provenance: provenanceFor(by) };
      refs.set(ref, next);
      return next;
    },
    "interface.add": async ({ assembly, interface: i, by }) => {
      const list = interfaces.get(assembly) ?? [];
      const id = `${assembly}-if-${list.length + 1}-${Date.now().toString(36)}`;
      const sides = i.sides;
      const about = [{ item: sides[0].item }, { item: sides[1].item }, ...sides.map((s) => (s.side === "board" ? { part: s.part, alias: s.ref } : { ref: s.namedRef, alias: otherName(s) }))];
      const out: Interface = { ...i, id, kind: "interface", about, provenance: provenanceFor(by) };
      interfaces.set(assembly, [...list, out]);
      return out;
    },
    "interface.propose": async ({ assembly }) => {
      const a = assemblyView(assembly);
      const { holes, mounts } = placed(a);
      const taken = new Set(a.interfaces.flatMap((i) => i.sides.map((s) => (s.side === "board" ? `b:${s.ref}` : `m:${s.namedRef}`))));
      const out: Omit<Interface, "id">[] = [];
      for (const h of holes) {
        if (taken.has(`b:${h.ref}`)) continue;
        const best = mounts.filter((m) => !taken.has(`m:${m.ref.id}`)).map((m) => ({ m, d: axisOffset(h.p, h.d, m.p, m.d) })).sort((x, y) => x.d - y.d)[0];
        if (!best || best.d > 3) continue;
        out.push({
          kind: "interface", interface: "mounting", title: `${h.ref} on ${best.m.ref.name}`, tolerance: 0.2,
          sides: [{ side: "board", item: h.item, ref: h.ref, ...(h.part ? { part: h.part } : {}) }, { side: "mechanical", item: best.m.item, namedRef: best.m.ref.id }],
          about: [{ item: h.item }, { item: best.m.item }, { part: h.part, alias: h.ref }, { ref: best.m.ref.id, alias: best.m.ref.name }],
          provenance: { ...provenanceFor("niulang stub", "tool"), note: `Nearest mount ref, ${r2(best.d)} mm from the hole's axis.` },
        });
      }
      return out;
    },
    "fit.check": async ({ assembly }) => {
      const a = assemblyView(assembly);
      const { holes, mounts } = placed(a);
      const findings: FitFinding[] = [];
      for (const i of a.interfaces) {
        const b = i.sides.find((s) => s.side === "board"), m = i.sides.find((s) => s.side === "mechanical");
        if (b?.side !== "board" || m?.side !== "mechanical") continue;
        const h = holes.find((x) => x.ref === b.ref), s = mounts.find((x) => x.ref.id === m.namedRef);
        if (!h || !s) continue;
        const off = axisOffset(h.p, h.d, s.p, s.d), margin = r2(i.tolerance - off);
        findings.push({
          level: off <= i.tolerance ? "ok" : "fail", check: "mounting", margin, at: h.p,
          text: `${b.ref} ${off <= i.tolerance ? "lines up with" : "misses"} ${s.ref.name}: ${r2(off)} mm off (tolerance ${i.tolerance} mm).`,
          subjects: [`interface:${i.id}`, `ref:${s.ref.id}`, ...(b.part ? [`part:${b.part}`] : [])],
        });
      }
      for (const h of holes) {
        if (!a.interfaces.some((i) => i.sides.some((s) => s.side === "board" && s.ref === h.ref))) {
          findings.push({ level: "warn", check: "interface-missing", text: `${h.ref} has no interface: nothing says what it sits on.`, at: h.p, subjects: h.part ? [`part:${h.part}`] : [] });
        }
      }
      // Clearance: each footprint's height above the board top against the lowest clearance face above it.
      for (const inst of a.instances) {
        const b = inst.view.board;
        if (!b) continue;
        const topZ = applyPoint(inst.transform, [0, 0, b.thickness])[2];
        const lids = a.instances.flatMap((o) => o.view.bodies.flatMap((bv) => bv.refs.filter((r) => r.role === "clearance-face" && r.geometry.type === "plane").map((r) => ({ r, z: applyPoint(o.transform, (r.geometry as { origin: Vec3 }).origin)[2] }))));
        const lid = lids.filter((l) => l.z > topZ).sort((x, y) => x.z - y.z)[0];
        if (!lid) continue;
        const tallest = [...b.heights].sort((x, y) => y.height - x.height)[0];
        if (!tallest) continue;
        const margin = r2(lid.z - (topZ + tallest.height));
        findings.push({
          level: margin >= 1 ? "ok" : margin >= 0 ? "warn" : "fail", check: "clearance", margin,
          text: margin >= 0 ? `${tallest.ref} clears ${lid.r.name} by ${margin} mm (height ${tallest.height} mm, ${tallest.source}).` : `${tallest.ref} hits ${lid.r.name}: ${-margin} mm too tall (height ${tallest.height} mm, ${tallest.source}).`,
          at: ((): Vec3 => { const pts = b.outline.flat(), c = applyPoint(inst.transform, boardToItem([(Math.min(...pts.map((q) => q[0])) + Math.max(...pts.map((q) => q[0]))) / 2, (Math.min(...pts.map((q) => q[1])) + Math.max(...pts.map((q) => q[1]))) / 2], 0)); return [c[0], c[1], lid.z]; })(), subjects: [`ref:${lid.r.id}`, ...(tallest.part ? [`part:${tallest.part}`] : [])],
        });
      }
      for (const inst of a.instances) for (const bv of inst.view.bodies) for (const r of bv.refs) if (r.lost) findings.push({ level: "warn", check: "ref-lost", text: `${r.name} on ${inst.view.item.title} is lost: its faces weren't found in the current STEP.`, subjects: [`ref:${r.id}`] });
      const report: FitReport = { assembly, ok: !findings.some((f) => f.level === "fail"), findings };
      return report;
    },
    across: async ({ assembly, subject }) => {
      const a = assemblyView(assembly);
      const key = subject.replace(/^ref:/, "");
      const matches: AcrossAnswer["matches"] = [];
      const { holes, mounts } = placed(a);
      for (const i of a.interfaces) {
        const [s0, s1] = i.sides;
        const hit = (s: Interface["sides"][number]) => (s.side === "board" ? s.ref === subject || `part:${s.part}` === subject : s.namedRef === key || refs.get(s.namedRef)?.name === subject);
        if (hit(s0)) matches.push({ interface: i, other: s1, otherName: otherName(s1) });
        else if (hit(s1)) matches.push({ interface: i, other: s0, otherName: otherName(s0) });
      }
      const text = matches.length
        ? matches.map((m) => {
            const own = m.interface.sides.find((s) => s !== m.other)!;
            const b = m.interface.sides.find((s) => s.side === "board"), mm = m.interface.sides.find((s) => s.side === "mechanical");
            const h = holes.find((x) => b?.side === "board" && x.ref === b.ref), s = mounts.find((x) => mm?.side === "mechanical" && x.ref.id === mm.namedRef);
            const off = h && s ? ` (${r2(axisOffset(h.p, h.d, s.p, s.d))} mm off, tolerance ${m.interface.tolerance} mm)` : "";
            return own.side === "board" ? `${otherName(own)} sits on ${m.otherName} of ${itemTitle(m.other.item)}${off}.` : `${otherName(own)} carries ${m.otherName} of ${itemTitle(m.other.item)}${off}.`;
          }).join(" ")
        : `Nothing is recorded on the other side of ${subject} in ${a.item.title}.`;
      return { subject, text, matches };
    },
  };
}

export const kbFile = (root: string, path: string) => {
  const p = join(root, path);
  if (relative(root, p).startsWith("..")) throw new Error("Outside the knowledge base.");
  return readFileSync(p);
};
