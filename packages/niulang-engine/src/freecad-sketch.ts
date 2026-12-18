/**
 * FreeCAD's Sketcher as the oracle for Niulang's solver (Niulang D0036; hard
 * rule 5, like kicad-cli for Zhinü): write the same sketch (its geometry as
 * drawn and its constraints) as a FreeCAD `Sketcher::SketchObject` through
 * `freecadcmd`, let FreeCAD's solver (PlaneGCS) solve it, and read back the
 * solved geometry, the degrees of freedom and the conflicting and redundant
 * constraints. Tests compare points within 1 µm. Skips without FreeCAD
 * (`freecadAvailable`).
 *
 * The mapping follows FreeCAD 1.1.4's Python API (src/Mod/Sketcher/App/
 * SketchObjectPyImp.cpp, `addGeometry`, `addConstraint`, `solve`; the `DoF`,
 * `ConflictingConstraints` and `RedundantConstraints` properties, numbered
 * from 1): points are (geometry, position) with 1 start, 2 end, 3 centre;
 * GeoId −1 is the x axis (its start the origin), −2 the y axis. A FreeCAD
 * arc runs counter-clockwise from start to end, so our clockwise arcs are
 * written with their ends swapped. Our `fix` is FreeCAD's Lock: DistanceX and
 * DistanceY from the origin.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { arcGeometry, type Sketch, type SketchElement, splineControl, splineDegree, splineKnots, type Vec2 } from "@niulang/core";
import { freecadAvailable } from "./freecad-oracle.ts";
import { spawnSync } from "node:child_process";

export interface FreecadSketchView {
  /** freecadcmd's `solve()` code: 0 solved, −3 conflicting, … */
  solve: number;
  dof: number;
  /** Our constraint ids FreeCAD calls conflicting / redundant. */
  conflicting: string[];
  redundant: string[];
  /** Solved geometry, by our element id. */
  elements: Record<string, { from?: Vec2; to?: Vec2; center?: Vec2; radius?: number; at?: Vec2 }>;
}

const num = (v: number) => (Number.isFinite(v) ? v.toPrecision(17) : "0");
const V = (p: Vec2) => `V(${num(p[0])},${num(p[1])},0)`;

/** The Python that builds the sketch, plus how FreeCAD's constraint numbers map back to ours. */
export function freecadSketchScript(sk: Sketch): { script: string; map: string[] } {
  const geo = new Map<string, number>();
  const swapped = new Set<string>();
  const lines: string[] = [];
  sk.elements.forEach((e: SketchElement, i) => {
    geo.set(e.id, i);
    const c = e.construction ? ", True" : "";
    if (e.type === "line") lines.push(`s.addGeometry(Part.LineSegment(${V(e.from)},${V(e.to)})${c})`);
    else if (e.type === "circle") lines.push(`s.addGeometry(Part.Circle(${V(e.center)},V(0,0,1),${num(e.radius)})${c})`);
    else if (e.type === "point") lines.push(`s.addGeometry(Part.Point(${V(e.at)})${c})`);
    else if (e.type === "ellipse") {
      // FreeCAD's Part.Ellipse(S1, S2, Center): S1 the end of the major axis, S2 of the minor (D0160).
      const a = (e.angle * Math.PI) / 180, [cx, cy] = e.center;
      const s1: Vec2 = [cx + e.major * Math.cos(a), cy + e.major * Math.sin(a)], s2: Vec2 = [cx - e.minor * Math.sin(a), cy + e.minor * Math.cos(a)];
      lines.push(`s.addGeometry(Part.Ellipse(${V(s1)},${V(s2)},${V(e.center)})${c})`);
    }
    else if (e.type === "spline") {
      // FreeCAD's Sketcher B-spline by control points (D0153): the same poles, knots and multiplicities.
      const { knots, mults } = splineKnots(e);
      lines.push(`bs = Part.BSplineCurve(); bs.buildFromPolesMultsKnots([${splineControl(e).map(V).join(",")}], [${mults.join(",")}], [${knots.map(num).join(",")}], False, ${splineDegree(e)})`);
      lines.push(`s.addGeometry(bs${c})`);
    } else {
      const { radius, start, sweep } = arcGeometry(e);
      // FreeCAD's arcs go counter-clockwise from the first angle to the second.
      const [a0, a1] = sweep > 0 ? [start, start + sweep] : [start + sweep, start];
      if (sweep < 0) swapped.add(e.id);
      lines.push(`s.addGeometry(Part.ArcOfCircle(Part.Circle(${V(e.center)},V(0,0,1),${num(radius)}),${num(a0)},${num(a1)})${c})`);
    }
  });
  const point = (ref: string): string => {
    if (ref === "origin") return "-1,1";
    const [id, part] = ref.includes(".") ? ref.split(".") as [string, string] : [ref, ""];
    const g = geo.get(id!);
    if (g === undefined) throw new Error(`no element ${id}`);
    const e = sk.elements[g]!;
    if (!part) return e.type === "point" ? `${g},1` : `${g},3`;
    const pos = part === "center" ? 3 : (part === "start") !== swapped.has(id!) ? 1 : 2;
    return `${g},${pos}`;
  };
  const edge = (ref: string) => (ref === "x-axis" ? "-1" : ref === "y-axis" ? "-2" : String(geo.get(ref)));
  const isPoint = (ref: string) => ref === "origin" || ref.includes(".") || sk.elements.find((e) => e.id === ref)?.type === "point";
  const map: string[] = [];
  const add = (id: string, args: string) => { lines.push(`s.addConstraint(Sketcher.Constraint(${args}))`); map.push(id); };
  for (const c of sk.constraints) {
    const r = c.refs;
    const v = c.value ?? 0;
    switch (c.type) {
      case "coincident": add(c.id, `'Coincident',${point(r[0]!)},${point(r[1]!)}`); break;
      case "horizontal": case "vertical": {
        const T = c.type === "horizontal" ? "Horizontal" : "Vertical";
        add(c.id, r.length === 1 ? `'${T}',${edge(r[0]!)}` : `'${T}',${point(r[0]!)},${point(r[1]!)}`);
        break;
      }
      case "parallel": add(c.id, `'Parallel',${edge(r[0]!)},${edge(r[1]!)}`); break;
      case "perpendicular": add(c.id, `'Perpendicular',${edge(r[0]!)},${edge(r[1]!)}`); break;
      case "tangent": {
        if (r.length === 3) {
          // Tangent where they meet (Niulang D0159): FreeCAD's endpoint-to-endpoint tangency, each curve's end at that point.
          const at = (() => { const [id, part] = r[2]!.split(".") as [string, string]; const e = sk.elements.find((x) => x.id === id)!; return part === "start" ? (e as { from: Vec2 }).from : part === "end" ? (e as { to: Vec2 }).to : (e as { at: Vec2 }).at; })();
          const endAt = (id: string) => { const e = sk.elements.find((x) => x.id === id) as { from: Vec2; to: Vec2 }; return Math.hypot(e.from[0] - at[0], e.from[1] - at[1]) < 1e-6 ? `${id}.start` : `${id}.end`; };
          add(c.id, `'Tangent',${point(endAt(r[0]!))},${point(endAt(r[1]!))}`);
        } else add(c.id, `'Tangent',${edge(r[0]!)},${edge(r[1]!)}`);
        break;
      }
      case "equal": add(c.id, `'Equal',${edge(r[0]!)},${edge(r[1]!)}`); break;
      case "symmetric": add(c.id, isPoint(r[2]!) ? `'Symmetric',${point(r[0]!)},${point(r[1]!)},${point(r[2]!)}` : `'Symmetric',${point(r[0]!)},${point(r[1]!)},${edge(r[2]!)}`); break;
      case "fix": {
        const at = c.at!;
        add(c.id, `'DistanceX',-1,1,${point(r[0]!)},${num(at[0])}`);
        add(c.id, `'DistanceY',-1,1,${point(r[0]!)},${num(at[1])}`);
        break;
      }
      case "distance":
        if (r.length === 1) add(c.id, `'Distance',${edge(r[0]!)},${num(v)}`);
        else if (isPoint(r[1]!)) add(c.id, `'Distance',${point(r[0]!)},${point(r[1]!)},${num(v)}`);
        else add(c.id, `'Distance',${point(r[0]!)},${edge(r[1]!)},${num(v)}`);
        break;
      case "distanceX": case "distanceY": {
        const T = c.type === "distanceX" ? "DistanceX" : "DistanceY";
        add(c.id, r.length === 1 ? `'${T}',${edge(r[0]!)},${num(v)}` : `'${T}',${point(r[0]!)},${point(r[1]!)},${num(v)}`);
        break;
      }
      case "radius": add(c.id, `'Radius',${edge(r[0]!)},${num(v)}`); break;
      case "diameter": add(c.id, `'Diameter',${edge(r[0]!)},${num(v)}`); break;
      case "angle": add(c.id, r.length === 1 ? `'Angle',${edge(r[0]!)},${num((v * Math.PI) / 180)}` : `'Angle',${edge(r[0]!)},${edge(r[1]!)},${num((v * Math.PI) / 180)}`); break;
      case "pointOn": add(c.id, `'PointOnObject',${point(r[0]!)},${edge(r[1]!)}`); break;
    }
  }
  const ids = JSON.stringify(sk.elements.map((e) => ({ id: e.id, type: e.type, swapped: swapped.has(e.id) })));
  const script = `import json, os, FreeCAD as App, Part, Sketcher
V = App.Vector
doc = App.newDocument("oracle")
s = doc.addObject("Sketcher::SketchObject", "S")
${lines.join("\n")}
code = s.solve()
els = {}
for i, e in enumerate(json.loads(${JSON.stringify(ids)})):
    g = s.Geometry[i]
    if e["type"] == "line":
        a, b = g.StartPoint, g.EndPoint
        els[e["id"]] = {"from": [a.x, a.y], "to": [b.x, b.y]}
    elif e["type"] == "arc":
        a, b, c = g.StartPoint, g.EndPoint, g.Center
        if e["swapped"]: a, b = b, a
        els[e["id"]] = {"from": [a.x, a.y], "to": [b.x, b.y], "center": [c.x, c.y]}
    elif e["type"] == "circle":
        els[e["id"]] = {"center": [g.Center.x, g.Center.y], "radius": g.Radius}
    else:
        els[e["id"]] = {"at": [g.X, g.Y]}
with open(os.environ["NIULANG_ORACLE_OUT"], "w") as f:
    json.dump({"solve": code, "dof": s.DoF, "conflicting": list(s.ConflictingConstraints), "redundant": list(s.RedundantConstraints), "elements": els}, f)
`;
  return { script, map };
}

/** Solve a sketch in FreeCAD; throws if FreeCAD isn't installed. */
export function freecadSolveSketch(sk: Sketch, timeoutMs = 120_000): FreecadSketchView {
  if (!freecadAvailable()) throw new Error("FreeCAD isn't installed (set FREECADCMD or install the org.freecad.FreeCAD Flatpak)");
  const { script, map } = freecadSketchScript(sk);
  const base = join(homedir(), ".cache", "niulang", "freecad-oracle");
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, "sketch-"));
  try {
    const py = join(dir, "sketch.py");
    writeFileSync(py, script);
    const out = join(dir, "out.json");
    const own = process.env.FREECADCMD;
    const env = { NIULANG_ORACLE_OUT: out };
    if (own) execFileSync(own, [py], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs });
    else {
      const r = spawnSync("flatpak", ["run", `--env=NIULANG_ORACLE_OUT=${out}`, "--command=freecadcmd", "org.freecad.FreeCAD", py], { encoding: "utf8", timeout: timeoutMs });
      if (r.status !== 0) throw new Error(`freecadcmd failed: ${r.stderr || r.stdout}`);
    }
    const raw = JSON.parse(readFileSync(out, "utf8")) as { solve: number; dof: number; conflicting: number[]; redundant: number[]; elements: FreecadSketchView["elements"] };
    const ids = (xs: number[]) => [...new Set(xs.map((i) => map[i - 1]!).filter(Boolean))];
    return { solve: raw.solve, dof: raw.dof, conflicting: ids(raw.conflicting), redundant: ids(raw.redundant), elements: raw.elements };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
