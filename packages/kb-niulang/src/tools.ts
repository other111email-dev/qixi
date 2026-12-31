/**
 * Niulang's agent tools, defined once (Niulang D0017): the MCP server (`mcp.ts`, the D0008 API over a
 * knowledge base folder) and the add-on in Zhinü's session (`session-addon.ts`, the `niulang.*` methods)
 * both register these. A tool says which command it runs and how to answer in words; each host supplies
 * `call`, which runs that command as whoever is asking (the MCP server: its agent; the session: the caller
 * from `hello`), so provenance never comes from a tool's arguments.
 */
import { directionOf, fitWords, type BodyAnswer, completeConstraints, hasSketchExprs, resolveParams, constraintLabel, constraintShapes, editSketch, formatDrills, formatFit, type Method, type Methods, newSketch, parseSketch, rectangleSketch, type SketchAnswer, type SketchDraft, type SketchOp, sourceWords } from "@niulang/core";
import { z } from "zod";
import { alsoText, ontoText, ARG_ALIASES, usesOldArgs } from "@zhinu/core";
import { DRAW_TOOLS } from "./draw-tools.ts";
import { MATE_TOOLS } from "./mate-tools.ts";
import { ASSEMBLY_TOOLS } from "./assembly-tools.ts";
import { LIBRARY_TOOLS } from "./library.ts";
import { CLASH_TOOLS } from "./clash-tools.ts";
import { WALKTHROUGH_TOOLS } from "./walkthrough-tools.ts";
import { STRENGTH_TOOLS } from "./strength-tools.ts";
import { MOTION_TOOLS } from "./motion-tools.ts";
import { VIBRATION_TOOLS } from "./vibration-tools.ts";
import { HEAT_TOOLS } from "./heat-tools.ts";
import { ROUTE_TOOLS } from "./route-tools.ts";
import { DRAWING_TOOLS } from "./drawing-tools.ts";
import { SLICER_TOOLS } from "./slicer-tools.ts";

/** Run a command as the asker; `by` is the host's to fill in. */
export type NiulangCall = <M extends Method>(method: M, params: Omit<Methods[M]["params"], "by">) => Promise<Methods[M]["result"]>;

export interface NiulangTool {
  name: string;
  /** The command it runs (its add-on must be on, Niulang D0006); none: a knowledge base tool of the MCP server only. */
  method?: Method;
  description: string;
  input: Record<string, z.ZodType>;
  run(args: Record<string, unknown>, call: NiulangCall): Promise<string>;
}

const ASM = z.string().describe("The assembly: its cell id (e.g. ecc83-in-bad-enclosure), assembly id or title. niulang_cells lists them.");

/**
 * Design intent goes into the knowledge base when it is said, not when asked (Niulang D0099, Zhinü D0355: the
 * same rule as Zhinü's agent). The person's words make an intent theirs; the agent's own choices are proposed
 * decisions. A feature's `reason` adds to its history (D0098), it doesn't replace what was there.
 */
export const NIULANG_INTENT_RULE =
  "Design intent: when the person says why something is there or how it should be (\"to save material\", \"the floss goes through here\", \"line them up on a midline\"), record it at once with niulang_note, without asking first: kind \"intent\", about the features, faces (refs) or cell it explains, their words quoted in `words`; it is theirs and unverified until they check it. Then say so in one line (\"Noted in the knowledge base: lightening holes, to save material\"). Your own choices (round instead of oval, Ø4, 7.5 mm spacing) go in the same way as kind \"decision\" with no `words`: they are proposed until the person agrees. One statement, one node (Qixi Q0013): what the person says at one time about one thing is one niulang_note, about every subject it names, `text` the whole statement, `parts` what it says about each when that differs (\"top cube red, then green, then blue, bottom white\": one note, four parts [{about: \"Cube 10 mm\", value: \"red\"}, …]), never one note per subject repeating their words. Split only for a reason: different sources, different times, or things checked separately (a measurement on each unit). When they change one part later (\"the 20 mm cube is now yellow\"), add a note that `amends` the old one's id with just that part; the old one stays. Give each feature change a `reason`; it is added to the feature's history (the first reason, why it exists, stays first). Asked what something is for, or why, call niulang_why first and answer from what it finds, naming the fact; say plainly when nothing is recorded.";

/** What the MCP server tells agents, and the add-on's prompt section starts from. */
export const NIULANG_INSTRUCTIONS =
  "牛郎 Niulang, mechanical CAD: reads STEP, and models parts as bodies with a feature tree (pad, pocket, fillet, chamfer, revolve, groove, hole, pattern / mirror, loft, sweep, shell, draft, boolean with another body: niulang_body shows it, niulang_feature_add adds one; edges and faces are picked by named reference, never by number), and edits any body's faces directly, an imported STEP too (niulang_direct_edit: push/pull, move, rotate, delete and heal). Sketches have constraints and a solver (niulang_sketch_edit says what is still free and what conflicts). One pad or pocket takes every region of its sketch (three holes are one sketch and one pocket; a pad's regions must all join the body), and a sketch can use another sketch's line or a body edge as external geometry (op 'external'): share one midline instead of copying it. Every sketch you make or edit is left fully constrained (0 free) by default, the plain way (a rectangle: H/V edges, width, height, a corner or its centre on the origin; a hole: diameter and position from the corner; with external geometry, points on it are put on it and shapes are placed from its lines first); in your reply say the scheme in one line and offer to constrain it another way (from an edge, symmetric, from a whiteboard sketch). Pass fullyConstrain: false only when the person asks for it left free. Cells (boards, enclosures, assemblies) live in projects in a Zhinü knowledge base: a project holds what is worked on together (a board, its enclosures and assemblies); a new part made for a cell goes into that cell's project (pass project, from niulang_cells), a new assembly into the project its parts share. To answer whether a board fits its enclosure, call niulang_fit with the assembly; to say what is on the other side of a mounting hole like P5, call niulang_across. Strokes drawn on a part become features: niulang_draw_read reads them by code (arrow out of a face pads, into it pockets; it proposes only pads, pockets and push/pull so far: for a turned shape, a taper, a hollow or a repeat it reads, propose the revolve, loft, shell or pattern yourself with niulang_feature_add), niulang_draw_check checks your own readings. Parts are placed by mates (niulang_mates says how they solve; niulang_mate_propose / niulang_mate_suggest, then niulang_mate_add adds one: kept at once, or a proposal for the person to keep in Manual mode). Assemblies are made with niulang_assembly_create from parts that exist (each placed beside the others), then mated; standard hardware (ISO screws, nuts, washers, standoffs) comes from the library: niulang_library_find, then niulang_library_place into the assembly and mate it by its named refs (shank axis on the hole, head underside on the top face); custom library entries are made, too: any part becomes a library cell with niulang_library_add (its parameters as the inputs, e.g. \"make this a library part with length 4 / 5 / 6\"; again after its tree changed: the next revision, and which parts would change, niulang_library_uses), placed like the hardware; a STEP file (a bought part's model) becomes a part with niulang_import_step, and then a library cell; a joint (an angle or distance mate, or a part's free movement) is moved with niulang_drive: one value, or a sweep that says per step what moved and whether every mate held. Asked about \"the board\" or \"the pcb\" with no board open, answer from the knowledge base's board cells (niulang_cells lists them, niulang_show counts a board's holes), name the board and ask whether they meant another; never read .kicad_pcb files yourself. To measure (a hole's Ø, distances, a body's size) call niulang_measure; show: true keeps it with the cell (Measurements in the Workspace, drawn on the person's 3D view), and kept ones are re-measured as the part changes (niulang_measurements says which are lost). Every answer is in words with its margin in mm; quote the numbers. Cables and wires are routed in the assembly they are installed in (niulang_route_set: the cable cell's connectors as ends mated where they plug in, waypoints, branches; any number of ends, no Y kind), then niulang_route_length proposes the cable's Cable_Length (never wait for it: carry on) and niulang_route_drive checks slack, bends and clashes while a joint moves. " +
  "Colours: niulang_colour colours a face (named ref), a feature, a body or a part; a face's own wins over its feature's, then the body's, then the part's. When the person states colours (\"top cube red\"), set them and record the intent too (niulang_note). " +
  "Tolerances: niulang_tolerance puts one on a size of the part (a hole's H7, a length ±0.1), once, and every drawing shows it; never by a guess. " +
  "A line drawn between two points of the part (a straight stroke from one corner, edge middle or hole centre to another) means \"between these\": niulang_draw_read reads it as \"a line from corner (…) to corner (…)\"; measure between exactly those two points (niulang_measure with a {point} and b {point}), never between other ink in the message (Niulang D0129). " +
  NIULANG_INTENT_RULE;

/** A body answer in words: the tree, what changed, refs that split, merged or went, and what failed (D0031–D0034). */
export function formatBody(a: BodyAnswer): string {
  const fail = a.features.filter((f) => f.status.status === "failed" || f.status.status === "not-built");
  const lines = [a.text];
  if (a.changed.length) lines.push(`Changed: ${a.changed.join(", ")}.`);
  if (a.refChanges.length) lines.push(`References: ${a.refChanges.map((c) => c.text).join("; ")}.`);
  if (fail.length) lines.push(`Failed: ${fail.map((f) => `${f.feature.title}: ${f.status.error}`).join("; ")}. The body is the shape before it; fix the numbers or the references, or suppress it.`);
  if (a.pending.length) lines.push(`Waiting for the person to keep or drop: ${a.pending.join(", ")} (they see dashed rows with ✓ / ✕).`);
  lines.push(`Refs you can pick edges and faces by: ${a.features.flatMap((f) => f.refs).join(", ") || "none yet"}.`);
  return lines.join("\n");
}

const FEATURE = z.string().describe("A feature's id, or its title when only one feature has it (\"Pad 1\" is in many parts: use the id)");
const EDGES = z.array(z.union([z.object({ between: z.tuple([z.string(), z.string()]) }), z.object({ of: z.string() })])).describe("Edges by named reference: {between:[refA, refB]} = the edges where those two refs' faces meet; {of: ref} = every sharp edge around that ref's faces. Ref ids come from niulang_body (e.g. ref-<pad>-side-<element>, ref-<pad>-end, ref-<pocket>-side-<element>, ref-<fillet>-e1)");

const OPS_HELP =
  "ops, applied in order, then solved: " +
  "{op:'add', element:{id?, type:'line', from:[x,y], to:[x,y]} | {type:'arc', from, to, center, ccw?} | {type:'circle', center, radius} | {type:'ellipse', center, major, minor, angle (degrees of the major axis)} | {type:'point', at}, construction?: true}, infer?: snap to nearby points and add coincident/horizontal/vertical/point-on (default off for agents)}; " +
  "{op:'box', from:[x,y], to:[x,y], id?} (4 lines named <id>-bottom|right|top|left, joined, 2 horizontal, 2 vertical); {op:'slot', from:[x,y], to:[x,y] (its ends' centres), width, id?} (<id>-side1|side2 lines, <id>-end1|end2 arcs, tangent; width as radius [<id>-end1], length as distance [<id>-end1.center, <id>-end2.center]); {op:'polygon', center, to:[x,y] (a corner), sides, id?} (equal lines <id>-1…, corners on the construction circle <id>-circle; across flats as distance [<id>-1.start, the opposite line]); " +
  "{op:'constrain', constraint:{id?, name?, type, refs, value?, at?, inside?, reason?}}; {op:'set', constraint: id or name, value}; {op:'remove', ids}; a dimension's value (constrain or set) may be an expression of the part's parameters as a string ('plate_w', 'wall * 3 + 1 mm'): it is bound and follows them, so a later niulang_params change resizes the sketch and what is built on it in one change (a plain number unbinds it);  {op:'drag', point, to:[x,y]}; " +
  "{op:'accept', constraints?} (a person keeps proposed values); {op:'construction', element, on}; {op:'rename', constraint, name}; " +
  "{op:'external', source:{kind:'sketch', sketch, element} | {kind:'edge', edge:{between:[refA, refB]} | {of: ref}}, id?} uses another sketch's line/arc/circle/point (same part) or a body edge (refs by id or name) as read-only external geometry, id x1, x2, … (FreeCAD's external geometry): it moves when its source moves and the sketch re-solves, so share one midline or edge instead of copying it (pointOn [c1.center, x1], distance [c1.center, x1]). " +
  "Editing tools (each keeps constraints sensible, FreeCAD's tools): {op:'trim', element, at:[x,y]} cuts the piece around at back to the nearest crossings (a middle piece splits the element, a circle becomes an arc, nothing crossing deletes it); {op:'extend', element, end:'start'|'end', to?, length?} to the next curve (or that one, or by mm); " +
  "{op:'fillet', corner:'<line>.start|end', radius} and {op:'chamfer', corner, distance, distance2?} where two lines meet (the corner is kept as a construction point with its constraints); {op:'offset', elements:[chain or circles], distance} (+ outward for a closed loop, left of an open chain; follows the original); " +
  "{op:'mirror', elements, about: line id | x-axis | y-axis | point}; {op:'pattern', elements, kind:'linear', step:[dx,dy], count} or {op:'pattern', elements, kind:'polar', center:[x,y] or a point ref, count, angle? (360)} (count includes the original; the original's sizes drive the copies). " +
  "Text: {op:'text', text, size (mm, a capital's height), at:[x,y] (baseline start), font? ('Liberation Sans'), angle?, spacing?, id?} writes closed outlines a pad embosses or a pocket engraves (FreeCAD's ShapeString); its id (t1…) is a point for constraints (distanceX [origin, t1]); op text with that id changes it; remove the id to remove it. " +
  "Ellipse refs: <e>.center, <e>.focus1, radius/diameter [<e>.major | <e>.minor], horizontal/vertical [<e>] (its major axis), pointOn [point, <e>]. " +
  "Refs: points are <element>.start | .end | .center, a point's id, or origin; edges are an element id, x-axis or y-axis. Constraint types and their refs: " +
  Object.entries(constraintShapes).map(([k, v]) => `${k} ${v}`).join("; ") +
  ". Millimetres; angles in degrees. Your dimensional values are written as proposals (shown dashed) until the person keeps them; give a reason.";

const r6 = (v: number) => +v.toFixed(6);
const pt = (p: [number, number]) => `(${r6(p[0])}, ${r6(p[1])})`;

/** A sketch answer in words, then its geometry and constraints, so an agent can check the numbers. */
/** A unit direction in words: "world +Y", or the vector when it isn't along an axis. */
function dirWords(v: readonly number[]): string {
  const i = v.findIndex((c) => Math.abs(Math.abs(c) - 1) < 1e-6);
  return i >= 0 ? `world ${v[i]! > 0 ? "+" : "−"}${"XYZ"[i]}` : `(${v.map(r6).join(", ")})`;
}

/**
 * Where the sketch's (0, 0) is and which way its x and y run, in world terms (Niulang D0108): a face's sketch
 * starts at the face's centre (planeOfSupport, facePlane in draw.ts), not a corner, which agents otherwise guess.
 */
export function originWords(sk: SketchAnswer["sketch"]): string {
  const p = sk.plane;
  const y = [p.normal[1] * p.xDir[2] - p.normal[2] * p.xDir[1], p.normal[2] * p.xDir[0] - p.normal[0] * p.xDir[2], p.normal[0] * p.xDir[1] - p.normal[1] * p.xDir[0]];
  const at = `(${p.origin.map(r6).join(", ")}) mm`;
  const where = sk.support?.kind === "face" ? `origin at the face's centre (centroid), ${at}` : sk.support?.kind === "datum" ? `origin at the body origin, ${at}` : `origin at ${at}`;
  return `Sketch axes: ${where}; x along ${dirWords(p.xDir)}, y along ${dirWords(y)}.`;
}

export function formatSketch(a: SketchAnswer): string {
  const sk = a.sketch, r = a.report;
  const on = sk.support?.kind === "face" ? `face ${sk.support.ref}` : sk.support?.kind === "datum" ? `the ${sk.support.plane} plane` : "its plane";
  const counts = Object.entries(sk.elements.reduce<Record<string, number>>((m, e) => ((m[e.type] = (m[e.type] ?? 0) + 1), m), {})).map(([k, n]) => `${n} ${k}${n === 1 ? "" : "s"}`).join(", ") || "nothing yet";
  const proposed = sk.constraints.filter((c) => c.proposed);
  const lines = [
    `Sketch ${sk.id} (${sk.title}) on ${on}: ${r.text}`,
    originWords(sk),
    `${counts}; ${sk.constraints.length} constraints${proposed.length ? `, ${proposed.length} proposed (not kept yet): ${proposed.map((c) => `${constraintLabel(c)}${c.reason ? ` because ${c.reason}` : ""}`).join("; ")}` : ""}.`,
    ...(a.made.length ? [`Made: ${a.made.join(", ")}.`] : []),
    ...(a.did ?? []).map((d) => `Did: ${d}.`),
    ...a.usedBy.map((u) => `${u.title} (${u.feature}): ${u.error ? `not redone: ${u.error}` : u.result ? `redone, ${u.result}` : "pads this sketch"}`),
    "Geometry:",
    // A text's outline pieces are summed up, not listed (there are hundreds); the text says what it is.
    ...(sk.texts ?? []).map((t) => `  ${t.id} text "${t.text}" ${t.size} mm ${t.font} at ${pt(t.at)}${t.angle ? ` turned ${t.angle}°` : ""}: ${sk.elements.filter((e) => (e.type === "line" || e.type === "spline") && e.text === t.id).length} outline pieces (${t.id}-1…), a point ${t.id} for constraints`),
    ...sk.elements.filter((e) => !((e.type === "line" || e.type === "spline") && e.text)).map((e) => {
      const c = e.construction ? " (construction)" : "";
      if (e.type === "line") return `  ${e.id} line ${pt(e.from)} → ${pt(e.to)}, length ${r6(Math.hypot(e.to[0] - e.from[0], e.to[1] - e.from[1]))}${c}`;
      if (e.type === "arc") return `  ${e.id} arc ${pt(e.from)} → ${pt(e.to)} about ${pt(e.center)}${e.ccw ? "" : " clockwise"}${c}`;
      if (e.type === "circle") return `  ${e.id} circle at ${pt(e.center)}, radius ${r6(e.radius)}${c}`;
      if (e.type === "ellipse") return `  ${e.id} ellipse at ${pt(e.center)}, radii ${r6(e.major)} × ${r6(e.minor)}, major axis at ${r6(e.angle)}°${c}`;
      if (e.type === "spline") return `  ${e.id} spline ${pt(e.from)} → ${pt(e.to)} through control points ${e.poles.map(pt).join(", ")} (${e.id}.p1…; end legs ${e.id}.start-leg / .end-leg for tangency)${c}`;
      return `  ${e.id} point ${pt(e.at)}${c}`;
    }),
    ...(sk.external?.length ? ["External geometry (read-only, from elsewhere; constraints use it by id):", ...sk.external.map((e) => {
      const from = sourceWords(e.source);
      const geo = e.type === "line" ? `line ${pt(e.from)} → ${pt(e.to)}` : e.type === "arc" ? `arc ${pt(e.from)} → ${pt(e.to)} about ${pt(e.center)}` : e.type === "circle" ? `circle at ${pt(e.center)}, radius ${r6(e.radius)}` : e.type === "ellipse" ? `ellipse at ${pt(e.center)}, radii ${r6(e.major)} × ${r6(e.minor)}, major axis at ${r6(e.angle)}°` : `point ${pt(e.at)}`;
      return `  ${e.id} ${geo}, from ${from}${e.missing ? ` (missing now: ${e.missing}; kept where it was)` : ""}`;
    })] : []),
    "Constraints:",
    ...sk.constraints.map((c) => `  ${c.id}: ${constraintLabel(c)}${c.name ? ` (${c.type} ${c.refs.join(", ")})` : ""}${c.source && c.source !== "user" ? ` [${c.source}${c.proposed ? ", proposed" : ""}]` : ""}`),
  ];
  return lines.join("\n");
}

/** In the tools' answers after a sketch is completed (Niulang D0056). */
const OFFER = "Say this scheme in one line in your reply and offer to constrain it another way.";

const FULLY = z.boolean().optional().describe("Default true: complete the sketch's constraints the plain way so it ends fully constrained (0 free), keeping every constraint already there. false only when the person asks to leave it free.");

/**
 * An inline sketch (a draft not stored yet) completed to 0 free before it is sent (Niulang D0056): the
 * constraints the plain scheme adds go in as the agent's, values proposed, as editSketch writes them.
 */
export function completeDraft(draft: Record<string, unknown>): { sketch: Record<string, unknown>; text: string } {
  const { id: _i, kind: _k, schemaVersion: _v, ...rest } = draft as Record<string, unknown>;
  const sk = parseSketch({ id: "draft", ...rest });
  const c = completeConstraints(sk);
  if (!c.ops.length) return { sketch: draft, text: c.text };
  const { id: _id, kind: _kind, schemaVersion: _sv, ...done } = editSketch(sk, c.ops, { writer: "agent" }).sketch as unknown as Record<string, unknown>;
  return { sketch: done, text: `${c.text} ${OFFER}` };
}

/**
 * Does this inline sketch name a saved one? Then it goes on as it is: completing it drops the id, and the server, which
 * refuses an older copy, would take it for a new outline and write it over the saved sketch (batch 50 item 3).
 */
const namesSaved = async (sk: Record<string, unknown>, call: Parameters<NiulangTool["run"]>[1]): Promise<boolean> =>
  typeof sk.id === "string" && call("sketch.get", { sketch: sk.id }).then(() => true, () => false);

const SKETCH_TOOLS: NiulangTool[] = [
  {
    name: "niulang_sketch_list",
    method: "sketch.list",
    description: "The sketches of a cell, each with its status (fully / under / over constrained) and degrees of freedom left.",
    input: { item: z.string() },
    run: async ({ item }, call) => (await call("sketch.list", { item: String(item) })).map((s) => `${s.id} (${s.title}): ${s.text}${s.proposed ? ` ${s.proposed} proposed values not kept yet.` : ""}`).join("\n") || "No sketches.",
  },
  {
    name: "niulang_sketch_get",
    method: "sketch.get",
    description: "One sketch, solved: status and degrees of freedom in words (what can still move), conflicts named, every element's coordinates and every constraint, and which pads use it. It says where (0, 0) is: on a face, the face's centre, not a corner.",
    input: { sketch: z.string() },
    run: async ({ sketch }, call) => formatSketch(await call("sketch.get", { sketch: String(sketch) })),
  },
  {
    name: "niulang_sketch_edit",
    method: "sketch.edit",
    description: `Draw and constrain a 2D sketch (FreeCAD Sketcher's constraints), solved after the ops, and written as yours. A new sketch id makes one on \`item\`, on a datum plane (support {kind:'datum', plane:'XY'|'XZ'|'YZ'}, default XY) or a flat named face (support {kind:'face', ref}; its origin is the face's centre, not a corner, and the answer says which world axes x and y run along). The pads that use the sketch are redone. By default the sketch is then completed to "Fully constrained (0 free)" the plain way (H/V edges, sizes, the main shape's corner or centre on the origin, other shapes from that corner; with external geometry: points lying on it put on it, each shape placed from the nearest external line and one across it first), keeping every constraint already there; the answer names the scheme (say it in one line and offer another) or what is still free and why, and names conflicting constraints. To constrain it a particular way, give those constraints in ops: the completion only adds what's missing. ${OPS_HELP}`,
    input: {
      sketch: z.string().describe("Sketch id (a new one makes a sketch)"),
      item: z.string().optional().describe("For a new sketch: the cell it belongs to (a new id makes a new cell; one with a schematic can have a 3D too)"),
      itemTitle: z.string().optional(),
      project: z.string().optional().describe("For a new cell: the project folder it goes in (niulang_cells shows each cell's project); default a project of its own"),
      title: z.string().optional(),
      support: z.record(z.string(), z.unknown()).optional().describe("For a new sketch, where it goes: {kind:\"datum\", plane:\"XY\"|\"XZ\"|\"YZ\"} or {kind:\"face\", ref}; either may add angle (degrees, turned about the plane's own x or y axis: about \"x\"|\"y\", default y) and offset (mm along the turned normal) for a datum plane (Niulang D0151), e.g. a sketch on a plane 30° from XY"),
      ops: z.array(z.record(z.string(), z.unknown())),
      repad: z.boolean().optional(),
      fullyConstrain: FULLY,
    },
    run: async ({ fullyConstrain, ...a }, call) => {
      if (fullyConstrain === false) return formatSketch(await call("sketch.edit", a as never));
      // Dry run here first (as the server applies an agent's ops: no snapping), complete the result, then one
      // write with both, so it's one change in the history.
      // External geometry is resolved by the knowledge base (another sketch, a body edge): those ops are written first.
      // So is text (its fonts are there, D0162).
      const ext = (a.ops as SketchOp[]).filter((o) => o.op === "external" || o.op === "text");
      let first: SketchAnswer | undefined;
      if (ext.length) {
        first = await call("sketch.edit", { ...a, ops: ext, repad: false } as never);
        a = { ...a, ops: (a.ops as SketchOp[]).filter((o) => o.op !== "external" && o.op !== "text") as never };
      }
      const old = await call("sketch.get", { sketch: String(a.sketch) }).catch(() => undefined);
      const base = old ? old.sketch : newSketch({ id: String(a.sketch) });
      // Dimensions written as expressions (D0196) are worked out against the part's parameters here too.
      const bindsAny = (a.ops as SketchOp[]).some((o) => (o.op === "set" || o.op === "constrain") && typeof (o.op === "set" ? o.value : o.constraint.value) === "string");
      const item = old?.item ?? (a.item ? String(a.item) : undefined);
      const params = (bindsAny || hasSketchExprs(base)) && item ? await call("params.get", { item }).then((v) => resolveParams(v.table).values).catch(() => undefined) : undefined;
      const dry = editSketch(base, a.ops as SketchOp[], { writer: "agent", ...(params ? { params } : {}) });
      const c = completeConstraints(dry.sketch);
      const r0 = await call("sketch.edit", { ...a, ops: [...(a.ops as never[]), ...c.ops] } as never);
      const r = first ? { ...r0, made: [...first.made, ...r0.made], did: [...(first.did ?? []), ...(r0.did ?? [])] } : r0;
      return `${formatSketch(r)}\nConstraints: ${r.report.dof === 0 && c.ops.length ? `${c.text} ${OFFER}` : c.ops.length ? c.text : r.report.status === "fully" ? "Fully constrained (0 free); nothing added." : c.text}`;
    },
  },
  {
    name: "niulang_sketch_solve",
    method: "sketch.solve",
    description: `Try a sketch or a change to one without writing anything: give a whole sketch ({elements, constraints, plane?}) and optional ops. Same answer as niulang_sketch_edit. ${OPS_HELP}`,
    input: { sketch: z.record(z.string(), z.unknown()), ops: z.array(z.record(z.string(), z.unknown())).optional() },
    run: async ({ sketch, ops }, call) => formatSketch(await call("sketch.solve", { sketch: sketch as SketchDraft, ...(ops ? { ops: ops as never } : {}) })),
  },
];

export const TOOLS_AS_WRITTEN: NiulangTool[] = [
  {
    name: "niulang_note",
    method: "intent.add",
    description: "Record design intent in the knowledge base (Niulang D0099), without asking first: kind \"intent\" when the person says why something is there or how it should be (their exact words in `words`; it's theirs), kind \"decision\" for a choice (yours: no `words`, proposed until they agree; theirs: their words). `about`: what it explains, by feature id or title, ref id or name, sketch, body or cell (several allowed, e.g. the three hole features). One statement is one note (Qixi Q0013): a sentence about several things is one call, with `parts` for what it says about each when that differs (the four cubes' colours), not one call per subject. Split only for different sources, times or things checked separately. To change one part later, `amends` the old note's id with that part (the person's words only). Written unverified; answer with the one line it gives.",
    input: {
      about: z.array(z.string()).default([]).describe("Features, refs, sketches, bodies or cells it explains (ids, titles or names; or kind:id); the subjects in `parts` are added"),
      kind: z.enum(["intent", "decision"]),
      text: z.string().describe("The whole statement in a short sentence, e.g. \"lightening holes, to save material\" or \"top to bottom: red, green, blue, white\""),
      words: z.string().optional().describe("The person's own words, quoted exactly (an intent always has them)"),
      parts: z.array(z.object({ about: z.string(), value: z.string() })).optional().describe("What the statement says about each subject when that differs, e.g. [{about: \"Cube 10 mm\", value: \"red\"}, {about: \"Cube 20 mm\", value: \"green\"}]"),
      amends: z.string().optional().describe("The id of the note this one changes (niulang_why gives ids); name the changed part in `parts`"),
    },
    run: async ({ about, kind, text, words, parts, amends }, call) => (await call("intent.add", { about: (about as string[] | undefined) ?? [], kind: kind as "intent" | "decision", text: String(text), ...(words ? { words: String(words) } : {}), ...(Array.isArray(parts) && parts.length ? { parts: parts as { about: string; value: string }[] } : {}), ...(amends ? { amends: String(amends) } : {}) })).text,
  },
  {
    name: "niulang_why",
    method: "intent.about",
    description: "What a feature, face (ref), sketch, body or cell is for: the intent and decision facts recorded about it (who, when in local time, verified or not; for a statement about several subjects, what it says about this one, and whether a later note amended it), the reasons given with each change of a feature (its history, first = why it exists), and other knowledge base notes about it. Call it before answering \"what is this for?\" or \"why is it like this?\".",
    input: { about: z.string().describe("A feature id or title, ref id or name, sketch, body or cell (or kind:id)") },
    run: async ({ about }, call) => (await call("intent.about", { about: String(about) })).text,
  },
  {
    name: "niulang_cells",
    method: "items.list",
    description: "The cells in the knowledge base with their ids and what each has (schematic, layout, 3d, assembly, …; a cell has no type, any can be given any of these), grouped by project (a project holds what is worked on together: a board, its enclosures and assemblies).",
    input: {},
    run: async (_a, call) => {
      const rows = await call("items.list", {});
      if (!rows.length) return "No cells.";
      const groups = new Map<string, typeof rows>();
      for (const i of rows) { const k = i.project ? `Project ${i.project.title} (${i.project.folder})` : "No project"; (groups.get(k) ?? groups.set(k, []).get(k)!).push(i); }
      return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([k, is]) => `${k}:\n${is.map((i) => `  ${i.id}: ${i.title} (${i.dir}; ${i.views?.length ? `has ${i.views.join(", ")}` : "nothing drawn in it"})`).join("\n")}`).join("\n");
    },
  },
  {
    name: "niulang_engine",
    method: "engine.get",
    description: "Whether something is wrong with the engine that works out Niulang's shapes: its faster (native) engine out of date, not starting or stopped, and what the person can do. Call it when they ask why Niulang is slow or which engine it uses. Never rebuild it yourself unless they ask.",
    input: {},
    run: async (_a, call) => {
      const { problem: p } = await call("engine.get", {});
      return p ? `${p.text} ${p.fix} (On the server's computer, \`pnpm niulang native status\` gives the details.)` : "Nothing is wrong with the engine.";
    },
  },
  {
    name: "niulang_show",
    method: "item.get",
    description: "One cell: its STEP bodies and named refs (standoffs, faces), and for a board every drilled hole counted by kind and size (mounting, plated pad, non-plated, via; read from its KiCad board), its mounting holes, outline and tallest parts. For an assembly, show its board cell.",
    input: { item: z.string() },
    run: async ({ item }, call) => {
      const v = await call("item.get", { item: String(item) });
      // The counts in words first (Niulang D0026): "how many holes?" is answered by the first line.
      const holes = v.board?.drills ? `Holes on ${v.item.title}: ${formatDrills(v.board.drills)} (board.holes below lists only the mounting holes, with where they are.)\n` : "";
      return holes + JSON.stringify(v, (k, val) => (k === "faces" ? undefined : val), 1);
    },
  },
  {
    name: "niulang_open",
    method: "open",
    description: "Open a cell in one call, as Niulang's page does (batch 41 v1): a part with its bodies and feature trees, or an assembly with every sub-assembly followed to any depth (a sub-assembly's parts listed as <instance>/<sub-instance>, placed in the top assembly), and which STEPs are drawn. Use it to see what an assembly is made of, all levels at once.",
    input: { cell: z.string(), row: z.string().optional().describe("An assembly's row of its cell's table; default the first") },
    run: async ({ cell, row }, call) => {
      const o = await call("open", { item: String(cell), ...(row ? { row: String(row) } : {}) });
      if (o.kind === "item") return `${o.item!.item.title}: ${o.item!.bodies.length} bod${o.item!.bodies.length === 1 ? "y" : "ies"}, ${Object.keys(o.trees).length} with a feature tree.\n` + JSON.stringify({ ...o, item: { ...o.item, bodies: o.item!.bodies.map((b) => ({ body: b.body.id, step: b.step, refs: b.refs.map((r) => r.name) })) } }, null, 1);
      const a = o.assembly!;
      const lines = a.instances.map((i) => `${"  ".repeat(i.id.split("/").length - 1)}${i.id}: ${i.alias} (${i.view.item.id}) at [${i.transform.translate.map((x) => +x.toFixed(3)).join(", ")}] mm`);
      return [`${a.item.title}: ${a.instances.length} instances, ${o.depth ?? 1} level${(o.depth ?? 1) === 1 ? "" : "s"}.`, ...lines, ...(o.nestProblems ?? []).map((p) => `Stopped: ${p}`)].join("\n");
    },
  },
  {
    name: "niulang_fit",
    method: "fit.check",
    description: "Does the board fit its enclosure? Checks mounting (hole vs standoff axis, with tolerance), outline (board edge vs inner walls), clearance (part heights vs the lid), holes with no interface and lost refs. Each finding in words with its margin in mm.",
    input: { assembly: ASM },
    run: async ({ assembly }, call) => formatFit(await call("fit.check", { assembly: String(assembly) })),
  },
  {
    name: "niulang_across",
    method: "across",
    description: "What's on the other side of a subject: a board hole (P5), a ref name (Standoff 2), an interface id or a subject key (ref:<id>, footprint:<item>/<ref>). Answers with the interface and how far off it is.",
    input: { assembly: ASM, subject: z.string() },
    run: async ({ assembly, subject }, call) => (await call("across", { assembly: String(assembly), subject: String(subject) })).text,
  },
  {
    name: "niulang_interface_propose",
    method: "interface.propose",
    description: "Pair each board hole that has no interface with the nearest mount ref (a dry run: nothing is written). Show the proposals to the person; keep the ones they accept with niulang_interface_add.",
    input: { assembly: ASM },
    run: async ({ assembly }, call) => JSON.stringify(await call("interface.propose", { assembly: String(assembly) }), null, 1),
  },
  {
    name: "niulang_interface_add",
    method: "interface.add",
    description: "Keep one interface (e.g. a proposal the person accepted). Recorded as yours, unverified.",
    input: { assembly: ASM, interface: z.record(z.string(), z.unknown()).describe("{ interface: 'mounting', title, sides: [{side:'board', item, ref}, {side:'mechanical', item, namedRef}], tolerance }") },
    run: async ({ assembly, interface: x }, call) => {
      const r = await call("interface.add", { assembly: String(assembly), interface: x as never });
      return `Kept ${r.title} (${r.id}).`;
    },
  },
  {
    name: "niulang_faces",
    method: "body.faces",
    description: "A body's faces by number, largest first: flat ones with where they are and which way they face, round ones with their diameter and axis. On a mesh (an imported STL, OBJ or 3MF) these are the flat areas and round holes found on it, with how far its triangles are from the plane or cylinder fitted to them: say that error when you design against one, and that it is a guess when the list says so. Then niulang_ref_name names the one you want, for a sketch, a mate or a measurement.",
    input: { body: z.string(), limit: z.number().int().min(1).max(500).optional().describe("How many (30)") },
    run: async ({ body, limit }, call) => { const r = await call("body.faces", { body: String(body), ...(limit ? { limit: Number(limit) } : {}) }); return `${r.text}\nThese numbers are of the shape ${r.shape}: give it to niulang_ref_name with them, and it says so if the part has changed.`; },
  },
  {
    name: "niulang_mesh_look",
    method: "mesh.look",
    description: "What is wrong with a mesh body (an imported STL, OBJ or 3MF) and what mending it would do, before anything is changed: doubled points, broken, doubled, loose and wrongly facing triangles, and each hole with its size and place (mm). hole: the widest hole a mend may close; without it holes are only listed. What can't be closed is said, with where. Then niulang_direct_edit mend-body does it, as a step that can be undone.",
    input: { body: z.string(), hole: z.number().min(0).optional().describe("mm"), join: z.number().min(0).optional().describe("Join open edges this near each other, mm") },
    run: async ({ body, hole, join }, call) => (await call("mesh.look", { body: String(body), ...(hole !== undefined ? { hole: Number(hole) } : {}), ...(join !== undefined ? { join: Number(join) } : {}) })).text,
  },
  {
    name: "niulang_make_exact",
    method: "body.exact",
    description: "Make an exact body from a mesh body (an imported STL, OBJ or 3MF whose faces are mostly flat, round, cones or balls), beside the mesh, so fillets, direct edits, drawings and STEP export work on it. It is refused unless it is one closed solid close to the mesh all over; the answer says how close, both ways. Sizes stay as measured (7.98, not 8): say so, and don't round them. Areas that aren't recognised stay as the mesh's flat triangles: the answer says how many and what share of the surface; always tell the person that, and never call those areas exact or recognised. Over half unrecognised is refused, so freely shaped or scanned parts can't be made exact. Try first (try: true) to see whether it works and what isn't recognised; nothing is kept then.",
    input: { body: z.string(), try: z.boolean().optional().describe("Only say whether it works and how close it is; keep nothing"), within: z.number().positive().optional().describe("The most the two shapes may be apart, mm (left out: what the mesh's own points and triangles allow)"), title: z.string().optional(), reason: z.string().optional() },
    run: async ({ body, try: only, within, title, reason }, call) => {
      const r = await call("body.exact", { body: String(body), ...(only ? { try: true } : {}), ...(within ? { within: Number(within) } : {}), ...(title ? { title: String(title) } : {}), ...(reason ? { reason: String(reason) } : {}) });
      return `${r.text}${r.areas ? ` ${r.ok ? "Kept as triangles" : "Not recognised"}: face${r.areas.faces.length === 1 ? "" : "s"} ${r.areas.faces.slice(0, 20).join(", ")} of the mesh.` : ""}`;
    },
  },
  {
    name: "niulang_ref_name",
    method: "ref.name",
    description: "Name a reference from B-rep face indices of a body's STEP (as the viewer picked them, or as niulang_faces lists them). People pick faces in the app. With `corner` (a point in body mm) it names the corner where those faces meet: a point ref, mated point to point, onto a face or an axis (niulang_mate_add with its ref:<id>).",
    input: { body: z.string(), name: z.string(), faces: z.array(z.number().int()), shape: z.string().optional().describe("The shape the numbers are of, as niulang_faces says it: refused when the part has changed since"), role: z.enum(["mount", "clearance-face", "cutout", "datum", "other"]).optional(), corner: z.tuple([z.number(), z.number(), z.number()]).optional().describe("A corner: where the faces meet, body mm (the selection's corner gives it)") },
    run: async ({ body, name, faces, shape, role, corner }, call) => {
      const r = await call("ref.name", { body: String(body), name: String(name), faces: faces as number[], ...(shape ? { shape: String(shape) } : {}), ...(role ? { role: role as "mount" } : {}), ...(corner ? { corner: corner as [number, number, number] } : {}) });
      const fit = r.faces.length === 1 ? fitWords(r.faces[0]!) : "";
      return `Named ${r.name} (${r.id}): ${r.geometry.type}${fit ? `, ${fit}` : ""}.`;
    },
  },
  {
    name: "niulang_pad",
    method: "pad",
    description:
      "Make a solid by padding (extruding) a closed sketch (or a sketch made with niulang_sketch_edit, by sketchId), like FreeCAD's Pad, fused into the part's body (newBody: true starts another): writes the part's sketch, the pad feature, its STEP body and named refs for every face (start/end caps, one side per sketch element), recorded as yours (a proposal the person keeps or drops). For pockets, fillets and chamfers use niulang_feature_add. Give either `rectangle` ({width, height, at?, holes?: [{center:[x,y], diameter}]}) or `sketch` (format v1: {title?, plane?: {origin, normal, xDir}, elements: [{id, type:'line', from:[x,y], to:[x,y]} | {id, type:'arc', from, to, center, ccw?} | {id, type:'circle', center, radius}]}). Millimetres. A new `item` id makes a new part. With `feature`, redoes that pad (refs keep their ids). A rectangle or sketch given here is first completed to fully constrained (0 free) the plain way, keeping any constraints it has (fullyConstrain: false to leave it); the answer names the scheme.",
    input: {
      item: z.string().describe("Cell id (lowercase, dashes); a new one makes a new cell, and any cell that is there can be given a 3D, one with a schematic too"),
      itemTitle: z.string().optional(),
      project: z.string().optional().describe("For a new cell: the project folder it goes in (niulang_cells shows each cell's project); default a project of its own"),
      feature: z.string().optional().describe("An existing pad's id, to change it"),
      title: z.string().optional(),
      rectangle: z.object({ width: z.number(), height: z.number(), at: z.tuple([z.number(), z.number()]).optional(), holes: z.array(z.object({ center: z.tuple([z.number(), z.number()]), diameter: z.number() })).optional() }).optional(),
      sketch: z.record(z.string(), z.unknown()).optional(),
      sketchId: z.string().optional().describe("Pad a sketch already made with niulang_sketch_edit (its id), instead of rectangle or sketch"),
      length: z.number().optional().describe("mm along the sketch normal (not for type to-next or up-to-face)"),
      type: z.enum(["length", "to-next", "up-to-face"]).optional().describe("How it ends: a length (default), at the next face of the body, or at a chosen one (upTo)"),
      upTo: z.string().optional().describe("up-to-face: the face's name or ref id; a flat or round one is carried on past its edges"),
      taper: z.number().optional().describe("Degrees the sides lean, for a length: positive gets wider away from the sketch (its holes too)"),
      taper2: z.number().optional().describe("two-sides only: the other side's taper (default the same)"),
      length2: z.number().optional().describe("two-sides only: mm the other way"),
      sideType: z.enum(["one-side", "two-sides", "symmetric"]).optional(),
      reversed: z.boolean().optional(),
      onto: z.string().optional().describe("Lay the sketch on this curved face (name or ref id), length thick: wrapped round a round face (sketch plane beside it, along its axis), else straight along the sketch's normal"),
      newBody: z.boolean().optional().describe("Start another body instead of fusing into the part's first"),
      reason: z.string().optional(),
      fullyConstrain: FULLY,
    },
    run: async (a, call) => {
      const { rectangle, sketch, sketchId, fullyConstrain, ...rest } = a as { rectangle?: Parameters<typeof rectangleSketch>[0]; sketch?: SketchDraft; sketchId?: string; fullyConstrain?: boolean } & Record<string, unknown>;
      if ([rectangle, sketch, sketchId].filter(Boolean).length !== 1) throw new Error("give one of rectangle, sketch or sketchId");
      // A saved sketch goes by its id: the pad takes it as it is saved then.
      let sk: Record<string, unknown> | string = sketchId ? sketchId : (sketch as Record<string, unknown> | undefined) ?? (() => { const { id: _id, ...r } = rectangleSketch({ ...rectangle!, id: "x" }); return r as unknown as Record<string, unknown>; })();
      let note = "";
      if (typeof sk !== "string" && fullyConstrain !== false && !(await namesSaved(sk, call))) { const c = completeDraft(sk); sk = c.sketch; note = `\nSketch: ${c.text}`; }
      const r = await call("pad", { ...(rest as Record<string, unknown>), sketch: sk } as never);
      const p = r.props;
      return `${r.feature.title} (${r.feature.id}) made body ${r.body.id} (${r.step}): volume ${p.volume.toFixed(3)} mm³, area ${p.area.toFixed(3)} mm², ${p.faces} faces, ${p.edges} edges, ${p.vertices} vertices. Refs: ${r.refs.map((x) => x.name).join(", ")}.${r.lost.length ? ` Lost (no face any more): ${r.lost.join(", ")}.` : ""}${note}${alsoText(r)}${ontoText(r)}`;
    },
  },
  {
    name: "niulang_body",
    method: "body.get",
    description: "A part's body as its feature tree, in order: each feature's parameters, whether it built (ok / failed with the reason / suppressed / rolled back / waiting), the volume it added or removed, what it uses and what uses it, the rollback mark, pending proposals, and the refs (named faces) you can pick edges and faces by. Give body, or item for its first body.",
    input: { body: z.string().optional(), item: z.string().optional() },
    run: async ({ body, item }, call) => {
      const v = await call("body.get", { ...(body ? { body: String(body) } : {}), ...(item ? { item: String(item) } : {}) });
      return formatBody({ ...v, refChanges: [], changed: [] });
    },
  },
  {
    name: "niulang_feature_add",
    method: "feature.add",
    description:
      "Add a feature to a part's body (after the rollback mark), then the body is rebuilt and the tree comes back in words. Your change is a proposal the person keeps or drops: say why in `reason`, list numbers you guessed in `inferred`. On a mesh (an imported STL, OBJ or 3MF that is closed) give its body: pad and pocket with a length (or through-all), hole, boolean join / subtract / intersect (keep the overlap) and split work, and the whole-body edits of niulang_direct_edit; the rest needs an exact shape. feature: {feature:'pad'|'pocket', title?, sketch, length, sideType?, reversed?, type?: 'length'|'to-next'|'up-to-face'|'through-all' (pocket), upTo?: <face, for up-to-face>, taper?: degrees (positive: wider away from the sketch), taper2?, onto?: <a curved face: the sketch, text too, is laid on it, length thick (pad) or deep (pocket); on a round face it's wrapped, from a sketch plane beside it that runs along its axis; on any other curved face straight along the sketch's normal>} with sketch = format v1 {plane?: {origin, normal, xDir}, elements: [...]} or an existing sketch id, or give `rectangle` instead of a sketch; {feature:'fillet', edges, radius}; {feature:'chamfer', edges, size, chamferType?: 'equal'|'two-distances'|'distance-angle', size2?, angle?, flip?}; {feature:'revolve'|'groove', sketch, axis: {sketchAxis:'h'|'v'} | {element: <a line of the sketch, e.g. a construction line>} | {ref: <a round face's ref: its axis>} | {points: [[x,y,z],[x,y,z]]} | {edge: {between: [<face>, <face>]}} (a straight or round edge of the body), angle? (degrees, 360 default), angle2?, sideType?, reversed?} (FreeCAD's Revolution / Groove: a turned shaft from its half section; a groove cuts); {feature:'shell', faces: [ref ids left open, e.g. the top face], thickness (mm wall), outward?} (FreeCAD's Thickness: hollows the body); {feature:'loft', sections: [two or more sketches in order, inline or ids, each one closed profile on its own plane], ruled?, closed?, subtractive?, guides?: [sketches, each an open curve touching every section's outline, for the sides to follow], squareStart?, squareEnd? (1: leaves the first / arrives at the last section square to it, more: for longer)} (FreeCAD's Additive / Subtractive Loft: a duct from a rectangle to a circle; the first or last section may be a sketch of one point: a cone's tip, or with square there a rounded one); {feature:'pattern', pattern:'linear'|'polar'|'mirror'|'curve'|'table', features:[ids of earlier pads/pockets/revolves/grooves/lofts] or whole:true (the whole body so far, e.g. mirrored to keep both halves), occurrences?, direction?:[x,y,z] + length? (linear, overall), axis?:{origin,dir} or axisRef? (a round face's ref) or axisEdge?: {between: [<face>, <face>]} + angle? (polar, 360 = evenly round), plane?:{origin,normal} or planeRef? (a flat face) (mirror)} (FreeCAD's LinearPattern / PolarPattern / Mirrored); {feature:'sweep', profile: closed sketch, path: sketch of lines and arcs joined end to end (open), paths?: [more sketches in other planes, joined end to end with it: a path that isn't flat], points?: [[x,y,z], …] (instead: a smooth curve through them), twist? (degrees over the whole path), endScale? (its size at the end: 0.5 = half), guide?: a sketch beside the path starting on the profile's outline (it turns and grows to stay on it), subtractive?} (FreeCAD's Additive / Subtractive Pipe: a handle, a bent tube); {feature:'draft', faces: [ref ids], angle? (degrees, 1.5 default), pull?: [x,y,z] (+z default), neutral: {origin, normal}} (FreeCAD's Draft: walls taper in along the pull for moulding); {feature:'boolean', operation:'join'|'subtract'|'intersect', bodies:[other body ids]} (FreeCAD's Boolean: e.g. cut a part's shape out of a block, as last built); {feature:'hole', sketch: a sketch of point elements ({id, type:'point', at:[x,y]}) or circles (centres), size:'M2'…'M10', hole?:'simple'|'counterbore'|'countersink'|'tapped'|'insert', fit?:'fine'|'normal'|'coarse' (ISO 273), depth? (through all if absent)} (FreeCAD's Hole; sizes from the standards, said in the answer); {feature:'frame', sketches:[ids or inline sketches of straight lines, each in its own plane, e.g. a rectangle for the top and one line per leg; construction lines are skipped], profile:{cell:'SquareTube'|'RectangularTube'|'RoundTube'|'AngleBar'|'TSlotProfile', size:'40x40x2.6'}, corner?:'mitre'|'butt'|'open' (open: every bar stops short, room for a corner piece), turn? (degrees about the line), swap? (butted: the other bar runs through)} (bars along the lines, their middle on the line, and a cut list with tip-to-tip length, angles and count in the answer; sizes from niulang_library_find; may start a part; the parts list's CSV is niulang_export format csv); {feature:'snap-clip', face, wall, along? | at?:[x,y,z], length, thickness, width, hook, gap, leadIn, through?} (a snap fit, both halves in one: a clip standing on `face`, a flat face of one body, hooking into `wall`, a flat face of another body of the same part, square to it, both drawn closed; mm, leadIn in degrees; along: mm along the wall, else its middle; through: cut the catch right through so the hook can be pushed out; the answer estimates the clip's strain. Ask for sizes you weren't given or list them in `inferred`; change either half with niulang_feature_edit); {feature:'split', plane?:{origin,normal} or face? (a flat face's ref) + offset? (mm along its normal), keep?:'front'|'back' (front: the side the normal points to), otherSide?: true (the other side becomes a body of its own that follows this one)} (Part's Slice: cut a body in two). A boolean's or split's body is rebuilt when the body it uses changes. A pad goes along the sketch normal, a pocket against it. Millimetres. A new cell id makes a new part (start with a pad or a revolve). A rectangle or inline sketch is first completed to fully constrained (0 free) the plain way, keeping any constraints it has (fullyConstrain: false to leave it); the answer names the scheme. More kinds (batch 20 item D): fillet radius2? (variable radius: radius at the end nearer from:[x,y,z], radius2 at the other); {feature:'face-fillet', faces:[two refs], radius} (a round between two faces); pattern 'curve' (path: a sketch end to end, align?) and 'table' (positions: [[dx,dy,dz], …]), of pads/pockets/sweeps/holes/ribs; {feature:'rib', sketch: an open line on a plane through the part, thickness, side?:'both'|'first'|'second', flip?} (a rib or web grown to the body); {feature:'thicken', faces:[refs], thickness, side?:'out'|'in'} (faces grown into a layer: out joins, in cuts), or surface: a loose surface's id or title (instead of faces; side 'both': half each way; it becomes solid), result?:'surface' (keep only the copy thickness mm away, as a loose surface: an offset). Surfaces (batch 21 item F: open sheets kept in the body beside its solid, by the id of the feature that made them, until a knit sews them into a solid; FreeCAD's Surface workbench): {feature:'surface-extrude', sketch (open lines or closed), length, length2?, sideType?, reversed?} (walls, no caps); {feature:'surface-revolve', sketch, axis (as a revolve's), angle?} (a turned surface, no caps); {feature:'fill', edges:[curves joined end to end into one closed loop]} (a flat face when the loop is flat, else a smooth surface: FreeCAD's Filling); {feature:'ruled', curves:[curve, curve], orientation?:'auto'|'forward'|'reversed'} (straight lines between two curves); a curve is {sketch} (inline or id) or {surface: a surface feature's id or title, near?:[x,y,z], continuity?:'C0'|'G1'|'G2'} = that surface's open edges (near picks the loop nearest the point when it has several, e.g. a tube's two ends; continuity, fill only: G1 meets that surface tangent, no crease; G2 matches its curvature too; FreeCAD Filling's BoundaryOrder; for neighbours smooth along the loop: not where two walls meet at a corner, nor walls standing upright round a flat lid); {feature:'boundary', curves:[3 or 4 curves (or fewer with 3–4 edges between them) meeting end to end], style?:'coons' (default: a smooth blend of all four sides)|'stretched' (FreeCAD's default, bilinear)|'curved'} (FreeCAD's GeomFillSurface: one B-spline face exactly through the curves; three: a triangle or three sides with the fourth straight; for a smooth skin between edges, a fill with continuity G1 when it must be tangent to its neighbours); {feature:'trim', surface, by: another surface, at:[x,y,z] a point on the piece to keep, remove?: true to take that piece away instead} (the result keeps the surface's id), or {feature:'trim', surface, byBody: a body (this body's id = its solid as built so far, or another body of the part), keep?:'inside'|'outside' (or at), remove?} (FreeCAD's Part Common / Cut of the sheet with the solid), or {feature:'trim', surface, extend: mm, at?: a point near one open edge} (made larger past that edge, or all of them); {feature:'knit', surfaces:[ids or titles], solid?: true (default: the closed shell becomes a solid, joined to the body, or operation:'cut' cuts it), tolerance? (mm, 1e-7)} (FreeCAD's Sewing then Solid; open edges left are named in the error and drawn dashed red). A part may start with a surface from a sketch. Faces: ref-<id>-side-<element> (extruded / revolved), ref-<id>-face (fill, ruled, boundary). Sheet metal (Niulang D0185): {feature:'base-flange', sketch, thickness, radius? (inner bend radius; leave it out when a technology is named: the shop's table gives it for the thickness, else 1), kFactor? (ANSI, 0.4), technology? (a sheet metal technology id, e.g. 'jlccnc-sheet-metal' (Niulang D0225): pick thickness from its list; the tree then says where the radius came from and the DFM findings: hole size and spacing, U width, length, thickness offered), material? (its id, e.g. 'aluminium-5052'), length? (open sketch: wall length out of the sketch, 100), midplane?, reversed?, flip? (thickness on the other side)}: a closed sketch is a plate, an open sketch of lines walls with a bend at each corner (a new part may start with one); {feature:'edge-flange', edge: <the thin face along a straight edge of the sheet: a plate's side ref, a free end, a flange's tip/left/right>, length, lengthSpec?: 'outer' (default, to the outside corner)|'inner'|'leg' (straight part), angle? (90), radius?, up? (true: towards the sheet's back face), gap1?, gap2? (mm short of the edge's ends), relief?: 'rect'|'round'|'none', reliefWidth?, reliefDepth?, kFactor?, bendType?: 'outside' (default: the bend starts at the edge)|'inside' (the flange's outside face on the edge: the sheet is cut back R + T)|'thickness-outside' (its inside face on the edge: cut back R)|'offset' (with offset: mm out from the edge, negative into it), mitre? (default true: where it meets an earlier flange at a corner of the same panel, both are carried on and mitred, mitreGap? mm apart, 0.2)}. Sheet metal, step 2 (Niulang D0207–D0211): {feature:'hem', edge, hemType?: 'flat' (folded flat back onto the sheet)|'open' (opening? mm inside, 1), width? (10), includeBend? (true: width to the bend's outside), up?, gap1?, gap2?, relief?, bendType?} (FreeCAD SheetMetal's Hem); {feature:'jog', edge, offset (mm the sheet steps, face to face), length (the stepped part's straight length), angle? (90), radius?, up?, gap1?, gap2?, relief?} (two opposite bends); a base flange's kFactorTable?: {standard?: 'ansi'|'din', rows: [[R/T, K], …], name?, source?} (FreeCAD's K-factor lookup: a bend takes the first row whose R/T is at least its own, past the last row the last; DIN halved), used by every bend without its own kFactor. niulang_sheet_flat unfolds it: holes, slots and cut-outs made after the sheet features (pockets, holes, even through a bend) are in the flat pattern, read from the finished part.",
    input: {
      item: z.string(), itemTitle: z.string().optional(), project: z.string().optional().describe("For a new cell: the project folder it goes in (niulang_cells shows each cell's project); default a project of its own"), body: z.string().optional(), newBody: z.boolean().optional(), after: z.string().optional().describe("Insert after this feature (default: after the rollback mark, or at the end)"),
      feature: z.record(z.string(), z.unknown()),
      rectangle: z.object({ width: z.number(), height: z.number(), at: z.tuple([z.number(), z.number()]).optional(), holes: z.array(z.object({ center: z.tuple([z.number(), z.number()]), diameter: z.number() })).optional(), plane: z.object({ origin: z.tuple([z.number(), z.number(), z.number()]), normal: z.tuple([z.number(), z.number(), z.number()]), xDir: z.tuple([z.number(), z.number(), z.number()]) }).optional() }).optional().describe("For a pad or pocket: a rectangle (with round holes) as its sketch"),
      reason: z.string().optional(), inferred: z.array(z.string()).optional(),
      fullyConstrain: FULLY,
    },
    run: async (a, call) => {
      const { rectangle, feature, fullyConstrain, ...rest } = a as { rectangle?: Parameters<typeof rectangleSketch>[0]; feature: Record<string, unknown>; fullyConstrain?: boolean } & Record<string, unknown>;
      const f = { ...feature };
      if (rectangle) { const { id: _i, kind: _k, schemaVersion: _v, ...sk } = rectangleSketch({ ...rectangle, id: "x" }); f.sketch = sk; }
      // A sketch made here (not an existing sketch id) is completed to 0 free first (Niulang D0056).
      let note = "";
      if (f.sketch && typeof f.sketch === "object" && fullyConstrain !== false && !(await namesSaved(f.sketch as Record<string, unknown>, call))) { const c = completeDraft(f.sketch as Record<string, unknown>); f.sketch = c.sketch; note = `\nSketch: ${c.text}`; }
      const r = await call("feature.add", { ...(rest as Record<string, unknown>), feature: f } as never);
      return formatBody(r) + note + alsoText(r) + ontoText(r);
    },
  },
  {
    name: "niulang_direct_edit",
    method: "direct",
    description: "Edit faces directly (Niulang D0049), on any body, an imported STEP with no history too (its tree starts with \"Imported STEP\"): op push-pull (one flat face, distance mm: + out, − in), move (move: [x,y,z] mm; pick all of a boss's, hole's or slot's faces), rotate (axis {origin, dir} + angle °), delete-faces (removed, the hole healed). Faces by ref id or name (faces), as niulang_show lists them. Each edit is a row in the body's tree that can be changed (niulang_feature_edit {distance}/{by}/{angle}/{factor}), suppressed, rolled back or deleted. The whole body instead, no faces (give item or body): move-body (move), rotate-body (angle + axis, axisRef or axisEdge), scale-body (factor, about?), mirror-body (plane or planeRef); All of these work on a mesh (an imported STL, OBJ or 3MF) too. On a mesh only: mend-body (hole: the widest hole to close, mm; join?: how near open edges must be to be joined, mm), after niulang_mesh_look said what it would do; thin-body (within: how far the surface may move, mm) makes its triangles fewer and says the largest distance measured. Ask the person for these distances, or say why you chose them; never guess a large missing area shut. copy: true leaves the body as it is and makes a new one that follows it (an opposite hand). Yours is a proposal the person keeps or drops: give `reason`.",
    input: {
      op: z.enum(["push-pull", "move", "rotate", "delete-faces", "move-body", "rotate-body", "scale-body", "mirror-body", "mend-body", "thin-body"]),
      faces: z.array(z.string()).optional().describe("Refs (ids or names) of the faces to edit, all on one body (none for the whole-body ops)"),
      item: z.string().optional().describe("The part, by id: face names are looked up on it; for a whole-body op also give body when it has several"),
      body: z.string().optional().describe("The body, if the ref names are ambiguous, or the one to move whole"),
      distance: z.number().optional().describe("push-pull: mm along the face's outward normal"),
      move: z.tuple([z.number(), z.number(), z.number()]).optional().describe("move: mm"),
      axis: z.object({ origin: z.tuple([z.number(), z.number(), z.number()]).optional(), dir: z.tuple([z.number(), z.number(), z.number()]) }).optional().describe("rotate: the axis (no origin: through the middle of the faces)"),
      angle: z.number().optional().describe("rotate, rotate-body: degrees, right-handed about axis.dir"),
      axisRef: z.string().optional().describe("rotate-body: about a round face's axis (name or id)"),
      axisEdge: z.record(z.string(), z.unknown()).optional().describe("rotate-body: about an edge, {between: [<face>, <face>]}"),
      factor: z.number().optional().describe("scale-body: 2 doubles it, the same in every direction"),
      about: z.tuple([z.number(), z.number(), z.number()]).optional().describe("scale-body: the point that stays (default the origin)"),
      plane: z.object({ origin: z.tuple([z.number(), z.number(), z.number()]).optional(), normal: z.tuple([z.number(), z.number(), z.number()]) }).optional().describe("mirror-body: across a plane"),
      planeRef: z.string().optional().describe("mirror-body: across a flat face (name or id)"),
      hole: z.number().min(0).optional().describe("mend-body: the widest hole to close, mm (0: none)"),
      join: z.number().min(0).optional().describe("mend-body: open edges this near each other are joined, mm"),
      within: z.number().positive().optional().describe("thin-body: the furthest the surface may move, mm"),
      copy: z.boolean().optional().describe("Whole-body ops: make a new body of the result, the original stays"),
      title: z.string().optional(),
      reason: z.string().optional(), inferred: z.array(z.string()).optional(),
    },
    run: async (a, call) => formatBody(await call("direct", a as never)),
  },
  {
    name: "niulang_measure",
    method: "measure",
    description: "Measure in 3D, as the person's Measure tool (M) does (Niulang D0101): one thing (a hole's or a circle's Ø, an edge's length, a whole body's size X × Y × Z) or between two (the gap of parallel faces, the distance between two holes' axes with ΔX/ΔY/ΔZ, an angle: two faces, two axes, two edges that aren't parallel, the shortest distance); with a, b and c, the angle at b. Things: {ref} (id or name, as niulang_show lists them), {edge: [refA, refB]} (the edge between two faces), {point: [x,y,z]} (mm), {body} (its size), {measure: id} (a kept measurement's line, from niulang_measurements). In an assembly add instance when a ref is on several parts. show: true keeps it with the cell (Measurements in the Workspace, drawn on the person's 3D view, labelled as yours), re-measured as the part changes, until they remove it: do that when they ask to see measurements (\"put the overall length on the 3D\"). Answers in words with the number; changes nothing in the part.",
    input: {
      item: z.string().describe("The cell id, a part or an assembly (what's open in the person's 3D view)"),
      a: z.record(z.string(), z.unknown()).describe("{ref} | {edge: [refA, refB]} | {point: [x,y,z]} | {body} (+ instance in an assembly)"),
      b: z.record(z.string(), z.unknown()).optional().describe("The second thing, to measure between (with c: the vertex)"),
      c: z.record(z.string(), z.unknown()).optional().describe("A third thing: the angle at b between a and c"),
      show: z.boolean().optional().describe("Draw it on the person's 3D view (kept until cleared)"),
      label: z.string().optional().describe("A short label to show with it (\"Overall length\")"),
    },
    run: async ({ item, a, b, c, show, label }, call) => {
      const r = await call("measure", { item: String(item), a: a as never, ...(b ? { b: b as never } : {}), ...(c ? { c: c as never } : {}), ...(show ? { show: true } : {}), ...(label ? { label: String(label) } : {}) });
      const f = (x: number) => x.toFixed(2);
      const extra = [r.delta && r.unit === "mm" ? `ΔX ${f(r.delta[0])}, ΔY ${f(r.delta[1])}, ΔZ ${f(r.delta[2])} mm` : "", r.round ? `centre to centre ${f(r.round.centres)}, nearest rims ${f(r.round.min)}, farthest ${f(r.round.max)} mm` : ""].filter(Boolean);
      return `${r.text}${extra.length ? ` (${extra.join("; ")})` : ""}${r.kept ? " (shown on the 3D view, labelled as yours)" : ""}`;
    },
  },
  {
    name: "niulang_measurements",
    method: "measurements.get",
    description: "The measurements kept with a cell (Measurements in the Workspace: kept by the person, or shown by niulang_measure), each re-measured now from the refs or measurements it is kept against, with its state (ok; lost: something it uses is gone, the last value stays; not available: rolled back past it), whether it is hidden, and who measured it. To measure from one (an angle between two measurement lines, between one and a face), give niulang_measure {measure: <id>}. clear: true takes them all off (or one, by id; measurements that used it become lost); hidden: true/false hides or shows one (by id).",
    input: { item: z.string(), clear: z.boolean().optional(), id: z.string().optional(), hidden: z.boolean().optional() },
    run: async ({ item, clear, id, hidden }, call) => {
      const l = clear ? await call("measurements.clear", { item: String(item), ...(id ? { id: String(id) } : {}) })
        : hidden !== undefined && id ? await call("measurements.set", { item: String(item), id: String(id), hidden: hidden === true })
        : await call("measurements.get", { item: String(item) });
      const st = (m: (typeof l)[number]) => (m.state === "ok" ? "" : ` [${m.state === "lost" ? "lost" : "not available"}: ${m.why ?? ""}]`) + (m.fixed ? " (a picked point: that end stays where it was)" : "") + (m.hidden ? " (hidden)" : "");
      return (clear ? `Cleared. ` : "") + (l.length ? l.map((m) => `${m.id} "${m.name}": ${m.text}${st(m)} (by ${m.by})`).join("\n") : "No measurements kept with this cell.");
    },
  },
  {
    name: "niulang_feature_edit",
    method: "feature.edit",
    description: "Change a feature's parameters and rebuild: set = {length: 8} / {radius: 2} / {radius2: 4} / {edges: [...]} / {faces: [...]} / {sketch: {...}} / {path: {...}} / {positions: [...]} / {thickness: 3} / {twist: 90} / {guides: [...]} / {title} … (not its id or type). A numeric value may be an expression of the part's parameters (niulang_params), as a string: {length: 'wall * 3'}; a plain number unbinds it. A proposal the person keeps or drops; give `reason`.",
    input: { feature: FEATURE, set: z.record(z.string(), z.unknown()), reason: z.string().optional(), inferred: z.array(z.string()).optional() },
    run: async ({ feature, set, reason, inferred }, call) => formatBody(await call("feature.edit", { feature: String(feature), set: set as Record<string, unknown>, ...(reason ? { reason: String(reason) } : {}), ...(inferred ? { inferred: inferred as string[] } : {}) })),
  },
  {
    name: "niulang_feature_suppress",
    method: "feature.suppress",
    description: "Suppress a feature (skipped; the shape before it passes through, as FreeCAD's Suppress) or bring it back (suppressed: false).",
    input: { feature: FEATURE, suppressed: z.boolean(), reason: z.string().optional() },
    run: async ({ feature, suppressed, reason }, call) => formatBody(await call("feature.suppress", { feature: String(feature), suppressed: !!suppressed, ...(reason ? { reason: String(reason) } : {}) })),
  },
  {
    name: "niulang_feature_delete",
    method: "feature.delete",
    description: "Delete a feature. Refused, naming them, when other features use its faces; withDependents: true deletes them too. Your delete is a proposal.",
    input: { feature: FEATURE, withDependents: z.boolean().optional(), reason: z.string().optional() },
    run: async ({ feature, withDependents, reason }, call) => formatBody(await call("feature.delete", { feature: String(feature), ...(withDependents ? { withDependents: true } : {}), ...(reason ? { reason: String(reason) } : {}) })),
  },
  {
    name: "niulang_feature_move",
    method: "feature.move",
    description: "Move a feature to just after another (after: null = first). Refused with the reason when a feature would come before one whose faces it uses.",
    input: { feature: FEATURE, after: z.string().nullable() },
    run: async ({ feature, after }, call) => formatBody(await call("feature.move", { feature: String(feature), after: after == null ? null : String(after) })),
  },
  {
    name: "niulang_rollback",
    method: "body.rollback",
    description: "Move the rollback mark (FreeCAD's Tip) to just after a feature: the features after it aren't built, and new features go in there. No `to`: back to the end.",
    input: { body: z.string(), to: z.string().optional() },
    run: async ({ body, to }, call) => formatBody(await call("body.rollback", { body: String(body), ...(to ? { to: String(to) } : {}) })),
  },
  {
    name: "niulang_feature_decide",
    method: "feature.decide",
    description: "Record the person's keep or drop of a proposed feature change (one feature, or every one in a body). Only with their words: quote them in `words`.",
    input: { feature: z.string().optional(), body: z.string().optional(), keep: z.boolean(), words: z.string() },
    run: async ({ feature, body, keep, words }, call) => formatBody(await call("feature.decide", { ...(feature ? { feature: String(feature) } : {}), ...(body ? { body: String(body) } : {}), keep: !!keep, words: String(words) })),
  },
  {
    name: "niulang_recompute",
    method: "body.recompute",
    description: "Rebuild a body from its features and say what each came to.",
    input: { body: z.string() },
    run: async ({ body }, call) => formatBody(await call("body.recompute", { body: String(body) })),
  },
  {
    name: "niulang_ref_rename",
    method: "ref.rename",
    description: "Rename a ref; the old name stays an alias.",
    input: { ref: z.string(), name: z.string() },
    run: async ({ ref, name }, call) => {
      const r = await call("ref.rename", { ref: String(ref), name: String(name) });
      return `Renamed to ${r.name} (${r.id}).`;
    },
  },
  {
    // Your own undo for agents (Niulang D0117, like Zhinü's undo_my_last, D0362).
    name: "niulang_undo",
    method: "undo",
    description: "Undo your own newest change in Niulang (a feature, direct edit, pad, sketch, assembly, mate, note, kept measurement or clash setting), or redo your newest undo (redo: true). Only your own: the person's Ctrl+Z undoes theirs. Use it when the person says \"undo that\" / \"undo what you just did\" about your change. Says what it undid. If someone made a later change that sits on yours (the person kept the mate you proposed), it is refused with who and what: tell the person, and only with their go-ahead call again with anyway: true, which takes both in one step.",
    input: { redo: z.boolean().optional().describe("Redo your newest undo instead"), anyway: z.boolean().optional().describe("Only after the person said yes: also take the later changes that sit on yours") },
    run: async ({ redo, anyway }, call) => {
      const r = await call(redo ? "redo" : "undo", anyway ? { anyway: true } : {});
      if (!r) return redo ? "Nothing of yours to redo." : "Nothing of yours to undo in Niulang (only changes made while this server runs count).";
      if (r.refused !== undefined) return `${r.refused} (Ask the person before using anyway: true.)`;
      return r.text.replace(/\(you\)/g, "(yours)");
    },
  },
  // Parameters, configurations, mass, exports (Niulang D0164–D0167): outputs.ts.
  {
    name: "niulang_params",
    method: "params.set",
    description: "A part's parameters and equations (like FreeCAD's spreadsheet aliases and expressions): read them (only `item`), or change them: set {name: expression} (\"wall\": \"2 mm\", \"boss_d\": \"wall * 3\"; units mm, cm, m, in, deg, rad; + - * / ^ %, min/max/round/sqrt/sin…, a ? b : c; function arguments split by ; or ,), remove, rename (expressions follow), notes, material (PLA, PETG, ABS, aluminium, steel, stainless, brass…, or density g/cm³), colour (a name or #rrggbb that STEP and 3MF exports paint the part; null goes back to its material's usual colour), generalTolerance (what its drawings print for sizes without their own: a class of ISO 2768-1, f, m, c or v, or words; only as the person said it, their words in `reason`; null clears it), configurations (named sets of values for size variants: configuration {name, values: {wall: '3 mm'}, unset?, remove?, rename?}) and which one is active (active: name, or null for the parameters' own values). Any feature value can then be an expression: niulang_feature_add / niulang_feature_edit with a string, e.g. set {length: 'wall * 3'} (a plain number unbinds it); so can a sketch dimension: niulang_sketch_edit {op:'set', constraint:'Width', value:'plate_w'}. Features and sketches whose numbers change are rebuilt (sketches re-solved first), so making it 5 mm wider is one change of the parameter its width is bound to. Refused, in words, when a parameter or a feature's expression would fail (a unit mismatch, an unknown name, a cycle).",
    input: {
      item: z.string().describe("The part (cell id or title)"),
      set: z.record(z.string(), z.string()).optional(),
      remove: z.array(z.string()).optional(),
      rename: z.record(z.string(), z.string()).optional(),
      notes: z.record(z.string(), z.string()).optional(),
      material: z.string().nullable().optional(),
      colour: z.string().nullable().optional(),
      density: z.number().nullable().optional(),
      generalTolerance: z.string().nullable().optional(),
      configuration: z.object({ name: z.string(), values: z.record(z.string(), z.string()).optional(), unset: z.array(z.string()).optional(), note: z.string().optional(), remove: z.boolean().optional(), rename: z.string().optional() }).optional(),
      active: z.string().nullable().optional(),
      reason: z.string().optional(),
    },
    run: async (a, call) => {
      const { item, ...rest } = a as Record<string, unknown>;
      const changes = Object.fromEntries(Object.entries(rest).filter(([k, v]) => v !== undefined && k !== "reason"));
      if (!Object.keys(changes).length) return (await call("params.get", { item: String(item) })).text;
      return (await call("params.set", { item: String(item), ...(changes as object) } as never)).text;
    },
  },
  // Colours (batch 28 e13, Niulang D0227): colours.ts.
  {
    name: "niulang_colour",
    method: "colour.set",
    description: "Colour a face, a feature, a body or a whole part, shown in the 3D and assembly views and written into STEP (per face) and 3MF (per triangle). Give exactly one of ref (a face's named ref, id or name), feature (id or title: the faces it makes, a pocket's walls and floor too; a pattern's copies take it unless they have their own), body, or item (the part). colour: a name (red, green, blue, white, black, grey, yellow, orange, purple, pink, brown, silver, gold, …) or #rrggbb; null clears it. Which wins: the face's own, then its feature's, then the body's, then the part's, then its material's usual colour. When the person states colours (\"top cube red\"), set them and record the intent too (niulang_note).",
    input: {
      ref: z.string().optional().describe("A face: its named ref (id or name, niulang_body lists them)"),
      feature: z.string().optional().describe("A feature's id or title"),
      body: z.string().optional().describe("A body's id or title"),
      item: z.string().optional().describe("The part (cell id or title)"),
      colour: z.string().nullable().describe("A colour name or #rrggbb; null clears it"),
      reason: z.string().optional(),
    },
    run: async (a, call) => {
      const pick = Object.fromEntries((["ref", "feature", "body", "item"] as const).filter((k) => typeof a[k] === "string" && a[k]).map((k) => [k, String(a[k])]));
      const r = await call("colour.set", { ...pick, colour: a.colour == null ? null : String(a.colour), ...(a.reason ? { reason: String(a.reason) } : {}) });
      return r.text;
    },
  },
  // Tolerances (batch 43 n4, Niulang 0246): tolerances.ts.
  {
    name: "niulang_tolerance",
    method: "tolerance.set",
    description: "A size's tolerance, set once on the part; every drawing dimension of that size shows it. Without `tolerance` it only reads (a size, or with `item` all of a part's). Pick the size: `refs` (one round face: its Ø; or two flat parallel faces: between them), or `feature` (a hole's Ø, or size \"counterbore\"; a pad's or pocket's length). `tolerance`: \"H7\" (ISO 286: capitals for a hole or slot, small letters for a shaft or width; the limits come from the standard's table, and a size it doesn't have is refused), \"±0.1\", \"+0.2/-0.1\" (mm), or null to take it off. Yours is a proposal: the person keeps or drops it, and the drawing shows it only then. Never guess one: `reason` says where it comes from (the person's words, a datasheet or standard with its page, a calculation); when nothing gives it, ask. The tolerance of all other sizes (\"ISO 2768-m\") is niulang_params generalTolerance.",
    input: {
      refs: z.array(z.string()).min(1).max(2).optional().describe("Named refs (id or name): one round face, or two parallel flat ones"),
      feature: z.string().optional().describe("Or a feature (id or title)"),
      size: z.enum(["diameter", "counterbore", "length"]).optional().describe("Which of the feature's sizes (default its first)"),
      item: z.string().optional().describe("Or a part, to read every tolerance on it"),
      tolerance: z.string().nullable().optional(),
      reason: z.string().optional(),
    },
    run: async (a, call) => {
      const pick = { ...(Array.isArray(a.refs) && a.refs.length ? { refs: a.refs as string[] } : {}), ...(a.feature ? { feature: String(a.feature) } : {}) };
      if (a.tolerance === undefined) return (await call("tolerance.get", { ...pick, ...(a.item ? { item: String(a.item) } : {}) })).text;
      return (await call("tolerance.set", { ...pick, ...(a.size ? { size: String(a.size) } : {}), tolerance: a.tolerance === null ? null : String(a.tolerance), ...(a.reason ? { reason: String(a.reason) } : {}) })).text;
    },
  },
  // Can it be made? (batch 44 n1, Niulang 0250): make.ts.
  {
    name: "niulang_make",
    method: "make.check",
    description: "Can this part be made? Checks the finished shape for how it is made. process fdm (filament 3D printing): walls and pins too thin, small holes, narrow gaps, overhangs from `up`. process milling (CNC): inside corners too sharp for a cutter, pockets too deep for their width, faces no cutter reaches from `sides`, thin walls. `technology`: whose limits (a printer maker's or a shop's own pages); a limit its pages don't give is blank and its check says \"no limit set\": tell the person, never fill in a number of your own. With `process` it is kept on the part (it is the person's choice: use their words, ask if you don't know); without, the part's own is used. `list`: how it is made now and the technologies there are. Findings name the face, say why, and give the feature edit that would fix it where one number does; fix only what the person wants fixed.",
    input: {
      item: z.string().describe("The part (cell id or title)"),
      process: z.enum(["fdm", "milling"]).optional(),
      technology: z.string().optional().describe("A technology's id, from `list`"),
      up: z.string().optional().describe("Printing: which way is up from the bed: +Z (as drawn, the default), -Z, +X, -X, +Y, -Y or \"x,y,z\""),
      sides: z.array(z.string()).optional().describe("Milling: the sides a cutter may come from, as `up`; default all six"),
      list: z.boolean().optional(),
    },
    run: async (a, call) => {
      const item = String(a.item);
      if (a.list) return (await call("make.get", { item })).text;
      if (!a.process && (a.technology || a.up || a.sides)) throw new Error("give `process` too (fdm or milling)");
      if (a.process) await call("params.set", { item, making: { process: a.process as "fdm" | "milling", ...(a.technology ? { technology: String(a.technology) } : {}), ...(a.up ? { up: directionOf(String(a.up)) } : {}), ...(Array.isArray(a.sides) && a.sides.length ? { sides: a.sides.map((x) => directionOf(String(x))) } : {}) } } as never);
      return (await call("make.check", { item })).text;
    },
  },
  {
    name: "niulang_mass",
    method: "mass.get",
    description: "Mass properties of a part (all its bodies), one body, or an assembly (its parts): volume, surface area, mass from the part's material (niulang_params material), centre of mass and inertia about it (g·mm²; per unit density without a material), exact from the B-rep (a mesh, an imported STL, OBJ or 3MF: from its triangles, and only when it is closed). `material` / `density` here only for this answer.",
    input: { item: z.string().optional(), body: z.string().optional(), material: z.string().optional(), density: z.number().optional().describe("g/cm³") },
    run: async (a, call) => (await call("mass.get", { ...(a.item ? { item: String(a.item) } : {}), ...(a.body ? { body: String(a.body) } : {}), ...(a.material ? { material: String(a.material) } : {}), ...(typeof a.density === "number" ? { density: a.density } : {}) })).text,
  },
  {
    name: "niulang_export",
    method: "export.mesh",
    description: "Export for making: STL or 3MF of a part or an assembly (its parts, each a separate object in 3MF, in the part's colour) for 3D printing; STEP of a part or an assembly (each part its own named product in its colour, for CAD and slicers; the colour is the part's niulang_params colour or its material's usual one); DXF of one flat face (format dxf, `ref`: the face's ref id or name, as niulang_body lists them) for laser cutting, seen from outside the face, with its holes. the parts list as CSV (format csv: an assembly's lines, or a part's one, with the cut list of its frames under it: profile, length tip to tip, each end's angle, how many). Written into the knowledge base (default <cell>/views/3d/derived/exports/, an assembly's in views/assembly/derived/exports/); says the file, size and what is in it.",
    input: { format: z.enum(["stl", "3mf", "step", "dxf", "csv"]), item: z.string().optional(), ref: z.string().optional(), out: z.string().optional().describe("Path inside the knowledge base") },
    run: async (a, call) => {
      const out = a.out ? { out: String(a.out) } : {};
      if (a.format === "dxf") {
        if (!a.ref) return "Say which flat face: ref (id or name).";
        return (await call("export.dxf", { ref: String(a.ref), ...out })).text;
      }
      if (!a.item) return "Say which part or assembly: item.";
      if (a.format === "csv") return (await call("export.parts", { item: String(a.item), ...out })).text;
      return (await call("export.mesh", { item: String(a.item), format: a.format as "stl" | "3mf" | "step", ...out })).text;
    },
  },
  {
    name: "niulang_sheet_flat",
    method: "sheet.flat",
    description: "Unfold a sheet metal part (one that starts with a base flange) into its flat pattern (Niulang D0186; D0207: read from the finished part, so holes, slots and other cut-outs made after the sheet features are in it, even across a bend): each bend takes its bend allowance θ·(R + K·T) with its K-factor (the base flange's unless an edge flange gives its own). Answers the flat size, area and each bend (up/down, angle, radius, allowance); writes the DXF (outline, bend lines with UP/DOWN notes) into the knowledge base (default <cell>/views/3d/derived/exports/<cell>-flat.dxf) unless write: false. A K-factor table on the base flange (D0211) gives each bend its K by R/T.",
    input: { item: z.string().optional(), body: z.string().optional(), out: z.string().optional().describe("Path inside the knowledge base"), write: z.boolean().optional() },
    run: async (a, call) => (await call("sheet.flat", { ...(a.item ? { item: String(a.item) } : {}), ...(a.body ? { body: String(a.body) } : {}), ...(a.out ? { out: String(a.out) } : {}), ...(a.write === false ? { write: false } : {}) })).text,
  },
  // Mates and draw to mate (Niulang D0039–D0042): mate-tools.ts.
  ...MATE_TOOLS,
  // Making assemblies and driving joints (Niulang D0086–D0089): assembly-tools.ts.
  ...ASSEMBLY_TOOLS,
  ...LIBRARY_TOOLS,
  ...CLASH_TOOLS,
  // Walkthroughs of an assembly (Niulang 0260): walkthrough-tools.ts.
  ...WALKTHROUGH_TOOLS,
  // The person's own slicer (add-on `slicer`, Qixi Q0094): slicer-tools.ts.
  ...SLICER_TOOLS,
  // Strength simulation (add-on `checks`, Niulang 0251): strength-tools.ts.
  ...STRENGTH_TOOLS,
  // Motion of an assembly (add-on `motion`, Niulang 0258): motion-tools.ts.
  ...MOTION_TOOLS,
  // Natural frequencies (the same add-on, Niulang 0261): vibration-tools.ts.
  ...VIBRATION_TOOLS,
  // Steady heat (the same add-on, Niulang 0261): heat-tools.ts.
  ...HEAT_TOOLS,
  ...ROUTE_TOOLS,
  // Drawings (add-on `drawings`, Niulang D0174–D0178): drawing-tools.ts.
  ...DRAWING_TOOLS,
  // Draw to model (Niulang D0043–D0046): draw-tools.ts.
  ...DRAW_TOOLS,
  ...SKETCH_TOOLS,
];

/**
 * A tool as agents see it (Zhinü D0472, D0452: a cell, not an item): its arguments renamed by core's
 * `ARG_ALIASES` (`item` → `cell`, `itemTitle` → `cellTitle`; `niulang_library_add`'s own `cell`, the library
 * cell's name, → `name`). They are passed on under the written names, which Niulang's commands keep. Called
 * with the old names (the old shape) it still works.
 */
function saysCell(t: NiulangTool): NiulangTool {
  const map = ARG_ALIASES[t.name];
  if (!map) {
    if ("item" in t.input || "itemTitle" in t.input) throw new Error(`${t.name} takes item: add it to ARG_ALIASES (Zhinü D0472)`);
    return t;
  }
  const input = Object.fromEntries(Object.entries(t.input).map(([k, v]) => [map[k] ?? k, v]));
  if (Object.keys(input).length !== Object.keys(t.input).length) throw new Error(`${t.name}: renamed arguments collide (Zhinü D0472)`);
  const written = Object.fromEntries(Object.entries(map).map(([old, now]) => [now, old]));
  const description = map["item"] === "cell" && !("cell" in map) ? t.description.replace(/`item`/g, "`cell`").replace(/\bitemTitle\b/g, "cellTitle") : t.description;
  return {
    ...t, input, description,
    run: (a, call) => (usesOldArgs(map, a) ? t.run(a, call) : t.run(Object.fromEntries(Object.entries(a).map(([k, v]) => [written[k] ?? k, v])), call)),
  };
}

/** Niulang's agent tools, shared by its MCP server and the add-on in Zhinü's session. */
export const NIULANG_TOOLS: NiulangTool[] = TOOLS_AS_WRITTEN.map(saysCell);
