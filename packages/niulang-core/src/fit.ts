/**
 * Does the board fit? The Phase 0 fit check (Niulang D0011, add-on
 * `zhinu-link`, D0006). Portable (Zhinü D0019): it reads an `AssemblyView`
 * (what `assembly.get` returns) and nothing else, so the server, the CLI, the
 * MCP server and the app all get the same findings.
 *
 * Every finding is a sentence with its number (margin in mm), where it is (a
 * point in assembly coordinates) and its subjects, readable with no model
 * (Zhinü D0009). Rules:
 *
 *  - **mounting**: each mounting interface's hole axis against its standoff
 *    axis, through both instances' transforms: off-axis distance and the gap
 *    between the board's underside and the standoff's top, against the
 *    interface's tolerance. Axes more than `parallelDeg` apart fail.
 *  - **outline**: every vertical `clearance-face` ref (an inner wall; its
 *    normal points into the free space) against every point of the board
 *    outline: the smallest signed distance is the margin.
 *  - **clearance**: every `clearance-face` facing down onto the board (the
 *    lid's inside) against each footprint's top (board top + its height).
 *  - **interface-missing**: a board hole with no mounting interface (warn).
 *  - **ref-lost**: a ref whose faces weren't found again after its STEP
 *    changed (fail if an interface uses it, else warn).
 *
 * The board item's frame is `kicad-cli pcb export step`'s: x as KiCad, y
 * flipped, underside at z = 0; heights are above the top face (z = thickness).
 */
import type { AcrossAnswer, AssemblyView, BodyView, ItemView } from "./api.ts";
import type { FitFinding, FitReport, Interface, NamedRef, Transform, Vec3 } from "./format.ts";
import { applyDir, applyPoint, axisAngle, axisOffset, dot, mm, norm, sub } from "./geom.ts";

/** FITTED (Niulang D0011): defaults where the files don't say. */
export const FIT_DEFAULTS = {
  /** Hole and standoff axes further apart than this (degrees) don't mount. */
  parallelDeg: 2,
  /** `interface.propose` pairs a hole with a mount ref whose axis is within this (mm). */
  proposeWithinMm: 3,
  /** A clearance face counts as a wall when its normal is within this of perpendicular to the board (|cos|). */
  wallCos: 0.1,
};

type Instance = AssemblyView["instances"][number];
interface Placed {
  inst: Instance;
  body: BodyView;
  ref: NamedRef;
}

const boardPoint = (p: [number, number], z = 0): Vec3 => [p[0], -p[1], z];

function refsOf(view: AssemblyView): Placed[] {
  return view.instances.flatMap((inst) => inst.view.bodies.flatMap((body) => body.refs.map((ref) => ({ inst, body, ref }))));
}

function boards(view: AssemblyView): (Instance & { board: NonNullable<ItemView["board"]> })[] {
  return view.instances.filter((i) => i.view.board).map((i) => ({ ...i, board: i.view.board! }));
}

const refLabel = (p: Placed) => `${p.ref.name} of ${p.inst.view.item.title}`;

function findRef(view: AssemblyView, side: Extract<Interface["sides"][number], { side: "mechanical" }>): Placed | undefined {
  return refsOf(view).find((p) => p.ref.id === side.namedRef && (p.inst.view.item.id === side.item));
}

function findHole(view: AssemblyView, side: Extract<Interface["sides"][number], { side: "board" }>) {
  for (const b of boards(view)) {
    if (b.view.item.id !== side.item) continue;
    const hole = b.board.holes.find((h) => h.ref === side.ref);
    if (hole) return { inst: b, hole };
  }
  return undefined;
}

const footprintSubject = (item: string, ref: string) => `footprint:${item}/${ref}`;

/** How far a mounting interface is out: off-axis distance, gap along the axis, angle; undefined when a side can't be found or the ref isn't an axis. */
export function mountingMeasure(view: AssemblyView, iface: Interface): { offset: number; gap: number; angle: number; at: Vec3; hole: string; ref: Placed } | { problem: string } {
  const b = iface.sides.find((s) => s.side === "board") as Extract<Interface["sides"][number], { side: "board" }> | undefined;
  const m = iface.sides.find((s) => s.side === "mechanical") as Extract<Interface["sides"][number], { side: "mechanical" }> | undefined;
  if (!b || !m) return { problem: `${iface.title} needs a board side and a mechanical side` };
  const h = findHole(view, b);
  if (!h) return { problem: `${iface.title}: hole ${b.ref} isn't on a board in this assembly` };
  const r = findRef(view, m);
  if (!r) return { problem: `${iface.title}: ref ${m.namedRef} isn't on an item in this assembly` };
  if (r.ref.lost) return { problem: `${iface.title}: ${refLabel(r)} is lost, so it can't be measured` };
  if (r.ref.geometry.type !== "axis") return { problem: `${iface.title}: ${refLabel(r)} isn't an axis (it's ${r.ref.geometry.type})` };
  const t: Transform = h.inst.transform;
  const holeAt = applyPoint(t, boardPoint(h.hole.at, 0));
  const holeDir = norm(applyDir(t, [0, 0, 1]));
  const g = r.ref.geometry;
  const refAt = applyPoint(r.inst.transform, g.origin);
  const refDir = norm(applyDir(r.inst.transform, g.dir));
  return { offset: axisOffset(holeAt, holeDir, refAt), gap: Math.abs(dot(sub(holeAt, refAt), holeDir)), angle: axisAngle(holeDir, refDir), at: holeAt, hole: b.ref, ref: r };
}

export function fitCheck(view: AssemblyView, opts: Partial<typeof FIT_DEFAULTS> = {}): FitReport {
  const o = { ...FIT_DEFAULTS, ...opts };
  const findings: FitFinding[] = [];
  const all = refsOf(view);
  const usedRefs = new Set(view.interfaces.flatMap((i) => i.sides.flatMap((s) => (s.side === "mechanical" ? [s.namedRef] : []))));

  // Lost refs first: everything else that uses them can't be trusted.
  for (const p of all) {
    if (!p.ref.lost) continue;
    const used = usedRefs.has(p.ref.id);
    findings.push({ level: used ? "fail" : "warn", check: "ref-lost", text: `${refLabel(p)} is lost: its faces weren't found again after ${p.body.step} changed${used ? ", and an interface uses it" : ""}. Name it again on the new faces.`, subjects: [`ref:${p.ref.id}`] });
  }

  // Mounting.
  for (const iface of view.interfaces) {
    if (iface.interface !== "mounting") continue;
    const m = mountingMeasure(view, iface);
    if ("problem" in m) {
      findings.push({ level: "fail", check: "mounting", text: m.problem, subjects: [`interface:${iface.id}`] });
      continue;
    }
    const board = iface.sides.find((s) => s.side === "board")!;
    const subjects = [`interface:${iface.id}`, footprintSubject(board.item, m.hole), `ref:${m.ref.ref.id}`];
    const tol = iface.tolerance;
    const worst = Math.max(m.offset, m.gap);
    const where = `${m.hole} on ${refLabel(m.ref)}`;
    if (m.angle > o.parallelDeg) {
      findings.push({ level: "fail", check: "mounting", text: `${where}: the axes are ${mm(m.angle, 1)}° apart (at most ${o.parallelDeg}°).`, subjects, at: m.at, margin: -m.offset });
    } else if (worst > tol) {
      const what = m.offset >= m.gap ? `${mm(m.offset)} mm off the standoff's axis` : `${mm(m.gap)} mm ${"from"} the standoff's top along its axis`;
      findings.push({ level: "fail", check: "mounting", text: `${where}: ${what}, tolerance ${mm(tol)} mm (${mm(worst - tol)} mm too far).`, subjects, at: m.at, margin: tol - worst });
    } else {
      findings.push({ level: "ok", check: "mounting", text: `${where}: ${mm(m.offset)} mm off, tolerance ${mm(tol)} mm.`, subjects, at: m.at, margin: tol - worst });
    }
  }

  // Holes without an interface.
  for (const b of boards(view)) {
    for (const h of b.board.holes) {
      const has = view.interfaces.some((i) => i.interface === "mounting" && i.sides.some((s) => s.side === "board" && s.ref === h.ref && s.item === b.view.item.id));
      if (!has) findings.push({ level: "warn", check: "interface-missing", text: `Hole ${h.ref} of ${b.view.item.title} has no mounting interface: nothing says what it sits on. \`interface.propose\` suggests one.`, subjects: [footprintSubject(b.view.item.id, h.ref)], at: applyPoint(b.transform, boardPoint(h.at)) });
    }
  }

  // Parts with no 3D model and no height (batch 19 item 4, Zhinü D0392): not guessed any more, named instead.
  for (const b of boards(view)) {
    const unseen = b.board.heights.filter((h) => h.source === "fitted").map((h) => h.ref);
    if (unseen.length) findings.push({ level: "warn", check: "unseen", text: `${unseen.length} part${unseen.length === 1 ? " has" : "s have"} no 3D model or height on ${b.view.item.title}, so ${unseen.length === 1 ? "it's" : "they're"} left out of the clearance check (${unseen.slice(0, 12).join(", ")}${unseen.length > 12 ? `, … ${unseen.length - 12} more` : ""}). Give them a height (a height-mm fact) or a model.`, subjects: unseen.map((r) => footprintSubject(b.view.item.id, r)) });
  }

  // Outline against walls, and parts against faces above.
  for (const b of boards(view)) {
    const up = norm(applyDir(b.transform, [0, 0, 1]));
    const outline = b.board.outline.flat().map((p) => applyPoint(b.transform, boardPoint(p, 0)));
    for (const p of all) {
      if (p.ref.role !== "clearance-face" || p.ref.lost || p.ref.geometry.type !== "plane") continue;
      const origin = applyPoint(p.inst.transform, p.ref.geometry.origin);
      const n = norm(applyDir(p.inst.transform, p.ref.geometry.normal));
      const c = dot(n, up);
      if (Math.abs(c) <= o.wallCos && outline.length) {
        let min = Infinity;
        let at: Vec3 = outline[0]!;
        for (const q of outline) {
          const d = dot(sub(q, origin), n);
          if (d < min) [min, at] = [d, q];
        }
        const subjects = [`ref:${p.ref.id}`, `cell:${b.view.item.id}`];
        if (min < 0) findings.push({ level: "fail", check: "outline", text: `The board edge goes ${mm(-min)} mm through ${refLabel(p)}.`, subjects, margin: min, at });
        else findings.push({ level: "ok", check: "outline", text: `The board edge is ${mm(min)} mm from ${refLabel(p)}.`, subjects, margin: min, at });
      } else if (c < -1 + o.wallCos) {
        // A face looking down at the board: is it above the board at all?
        const topZ = b.board.thickness;
        const boardTop = applyPoint(b.transform, [0, 0, topZ]);
        if (dot(sub(boardTop, origin), n) < 0) continue; // the face is below the board's top: not a lid over it
        let worst: { ref: string; margin: number; at: Vec3; height: number; source: string; part?: string } | undefined;
        for (const h of b.board.heights) {
          if (h.source === "fitted") continue; // unknown height: not seen (said above)
          const xy = h.at ?? [0, 0];
          const top = applyPoint(b.transform, boardPoint(xy, topZ + h.height));
          const d = dot(sub(top, origin), n);
          if (!worst || d < worst.margin) worst = { ref: h.ref, margin: d, at: top, height: h.height, source: h.source, ...(h.part ? { part: h.part } : {}) };
        }
        if (!worst) continue;
        const from = worst.source === "claim" ? "a height-mm claim" : "its 3D model";
        const subjects = [footprintSubject(b.view.item.id, worst.ref), ...(worst.part ? [`part:${worst.part}`] : []), `ref:${p.ref.id}`];
        const part = `${worst.ref} (${mm(worst.height, 1)} mm tall, from ${from})`;
        if (worst.margin < 0) findings.push({ level: "fail", check: "clearance", text: `${part} goes ${mm(-worst.margin)} mm into ${refLabel(p)}: it needs ${mm(-worst.margin)} mm more room.`, subjects, margin: worst.margin, at: worst.at });
        else findings.push({ level: "ok", check: "clearance", text: `Tallest under ${refLabel(p)}: ${part}, ${mm(worst.margin)} mm clear.`, subjects, margin: worst.margin, at: worst.at });
      }
    }
  }

  return { assembly: view.assembly.id, ok: !findings.some((f) => f.level === "fail"), findings };
}

/**
 * "What's on the other side of P5?": the interfaces a subject is on, and what
 * sits across each. `subject` is a designator, a ref name, an interface id or
 * a subject key (`ref:<id>`, `footprint:<item>/<ref>`, `part:<uuid>`).
 */
export function across(view: AssemblyView, subject: string): AcrossAnswer {
  const s = subject.trim();
  const lower = s.toLowerCase();
  const refs = refsOf(view);
  const refName = (id: string) => refs.find((p) => p.ref.id === id);
  const matchesSide = (side: Interface["sides"][number]): boolean => {
    if (side.side === "board") return side.ref.toLowerCase() === lower || `footprint:${side.item}/${side.ref}`.toLowerCase() === lower || (!!side.part && `part:${side.part}` === s);
    const r = refName(side.namedRef);
    return side.namedRef === s || `ref:${side.namedRef}` === s || (!!r && (r.ref.name.toLowerCase() === lower || r.ref.aliases.some((a) => a.toLowerCase() === lower)));
  };
  const nameOf = (side: Interface["sides"][number]): string => {
    if (side.side === "board") {
      const b = view.instances.find((i) => i.view.item.id === side.item);
      return `${side.ref} of ${b?.view.item.title ?? side.item}`;
    }
    const r = refName(side.namedRef);
    return r ? refLabel(r) : side.namedRef;
  };
  const matches: AcrossAnswer["matches"] = [];
  const sentences: string[] = [];
  for (const iface of view.interfaces) {
    const hit = iface.id === s || `interface:${iface.id}` === s ? 0 : iface.sides.findIndex(matchesSide);
    if (hit < 0) continue;
    const here = iface.sides[hit]!, other = iface.sides[1 - hit]!;
    matches.push({ interface: iface, other, otherName: nameOf(other) });
    let how = "";
    if (iface.interface === "mounting") {
      const m = mountingMeasure(view, iface);
      if ("problem" in m) how = ` (can't measure: ${m.problem})`;
      else how = ` (${mm(Math.max(m.offset, m.gap))} mm off, tolerance ${mm(iface.tolerance)} mm${Math.max(m.offset, m.gap) > iface.tolerance ? ": out of tolerance" : ""})`;
    }
    const verb = iface.interface === "mounting" ? (here.side === "board" ? "sits on" : "carries") : "meets";
    sentences.push(`${here.side === "board" ? here.ref : nameOf(here)} ${verb} ${nameOf(other)}${how}.`);
  }
  const text = sentences.length ? sentences.join(" ") : `Nothing in ${view.item.title} is on the other side of "${s}": it isn't on any interface. Board holes get interfaces with interface.propose / interface.add.`;
  return { subject: s, text, matches };
}

/** Pair each board hole that has no mounting interface with the nearest mount ref whose axis is close (a dry run the person accepts per row). */
export function proposeInterfaces(view: AssemblyView, by = "niulang", at = new Date().toISOString(), opts: Partial<typeof FIT_DEFAULTS> = {}): Omit<Interface, "id">[] {
  const o = { ...FIT_DEFAULTS, ...opts };
  const mounts = refsOf(view).filter((p) => p.ref.role === "mount" && !p.ref.lost && p.ref.geometry.type === "axis");
  const out: Omit<Interface, "id">[] = [];
  const taken = new Set(view.interfaces.flatMap((i) => i.sides.flatMap((s) => (s.side === "mechanical" ? [s.namedRef] : []))));
  for (const b of boards(view)) {
    for (const h of b.board.holes) {
      if (view.interfaces.some((i) => i.sides.some((s) => s.side === "board" && s.ref === h.ref && s.item === b.view.item.id))) continue;
      const holeAt = applyPoint(b.transform, boardPoint(h.at));
      const holeDir = norm(applyDir(b.transform, [0, 0, 1]));
      let best: { p: Placed; d: number } | undefined;
      for (const p of mounts) {
        if (taken.has(p.ref.id) || p.ref.geometry.type !== "axis") continue;
        const g = p.ref.geometry;
        if (axisAngle(holeDir, applyDir(p.inst.transform, g.dir)) > o.parallelDeg) continue;
        const d = axisOffset(holeAt, holeDir, applyPoint(p.inst.transform, g.origin));
        if (d <= o.proposeWithinMm && (!best || d < best.d)) best = { p, d };
      }
      if (!best) continue;
      taken.add(best.p.ref.id);
      const mech = best.p.inst.view.item.id;
      out.push({
        kind: "interface",
        interface: "mounting",
        title: `${h.ref} on ${best.p.ref.name}`,
        sides: [
          { side: "board", item: b.view.item.id, ref: h.ref, ...(h.part ? { part: h.part } : {}) },
          { side: "mechanical", item: mech, namedRef: best.p.ref.id },
        ],
        tolerance: 0.2,
        about: [{ footprint: `${b.view.item.id}/${h.ref}`, alias: h.ref }, { ref: best.p.ref.id, alias: best.p.ref.name }, { item: b.view.item.id }, { item: mech }],
        provenance: { by, at, origin: "tool", verified: false, note: `proposed: axes ${mm(best.d)} mm apart (FITTED: within ${o.proposeWithinMm} mm)` },
      });
    }
  }
  return out;
}

/** A fit report in words, one finding a line, failures first (the CLI, the agent tool and the app's /fit say the same). */
export function formatFit(r: FitReport): string {
  const fails = r.findings.filter((f) => f.level === "fail");
  const warns = r.findings.filter((f) => f.level === "warn");
  const head = r.ok ? `${r.assembly}: fits${warns.length ? ` (${warns.length} warning${warns.length > 1 ? "s" : ""})` : ""}.` : `${r.assembly}: does NOT fit: ${fails.length} failure${fails.length > 1 ? "s" : ""}${warns.length ? `, ${warns.length} warning${warns.length > 1 ? "s" : ""}` : ""}.`;
  const mark = { fail: "FAIL", warn: "warn", ok: "ok  " } as const;
  const order = { fail: 0, warn: 1, ok: 2 } as const;
  const lines = [...r.findings].sort((a, b) => order[a.level] - order[b.level]).map((f) => `  ${mark[f.level]} ${f.check.padEnd(17)} ${f.text}`);
  return [head, ...lines].join("\n");
}
