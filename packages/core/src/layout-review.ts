/**
 * Layout review (D0095): a routed board checked against what the design's
 * knowledge says, by plain code (no model, D0009). KiCad's DRC checks the
 * rules the export wrote (D0093); this checks what DRC can't know:
 *
 * - **decoupling**: each cap of a "decoupling"/"bypass" group, distance from
 *   its power pad to the nearest IC pad on the same net (straight line, a
 *   lower bound for the real path). Over 5 mm: a finding (FITTED threshold;
 *   app notes say "as close as possible", none gives one number).
 * - **width**: tracks of a net narrower than its current rule (D0093), and a
 *   net's routed length over its length rule.
 * - **loop**: for a group of kind switcher/buck/boost/hot loop, the area of
 *   the loop its parts' pads on shared nets enclose (convex hull). Over
 *   50 mm²: a finding (FITTED; the input cap–switch–diode loop of a small buck
 *   fits well under it).
 * - **plane**: tracks of fast nets (differential pairs, impedance rules,
 *   nets with a frequency fact ≥ 10 MHz, FITTED) checked every 0.5 mm for
 *   ground copper on the next copper layer; a gap means the return current
 *   detours around a split.
 *
 * Each finding has a spot on the board (pad or point) and on the schematic
 * (pin, part or net), the facts and groups it rests on, and what was
 * measured against what. `reviewOverlays` turns findings into overlays that
 * both views draw, attributed to whoever ran the review.
 *
 * Portable (D0019).
 */
import { type Board, type BoardLink, linkBoard, padKey, type Point, type Side } from "@zhinu/board";
import { computeNetlist, type NetlistResult } from "./connectivity.ts";
import { refOfSymbol } from "./enrich.ts";
import type { Fact, KnowledgeGroup } from "./knowledge.ts";
import { isProbeFact } from "./knowledge.ts";
import { deriveLayoutRules } from "./layout-rules.ts";
import type { Project } from "./model.ts";
import type { Anchor, Overlay } from "./overlays.ts";
import { isGroundNet } from "./placement.ts";

export type LayoutCheck = "decoupling" | "width" | "length" | "loop" | "plane";

export interface LayoutFinding {
  /** Stable for the same board and design: check + what it's about. */
  id: string;
  check: LayoutCheck;
  severity: "ok" | "warn" | "error";
  /** Short: "C3 is 7.2 mm from U1.7". */
  title: string;
  /** How it was measured, against what, and why it matters. */
  explain: string;
  measured?: number;
  limit?: number;
  unit?: string;
  /** Where on the board. */
  board: { pad: string } | { at: Point; side: Side };
  /** Where on the schematic. */
  schematic?: Anchor;
  /** Facts and groups it rests on (uuids). */
  from: string[];
}

export interface LayoutReview {
  findings: LayoutFinding[];
  /** What was checked, in words ("3 decoupling caps, 2 current rules, …"). */
  checked: string[];
  /** Board and schematic don't match (another revision?): findings may be off. */
  mismatch: number;
}

export const DECOUPLING_MAX_MM = 5;
export const LOOP_MAX_MM2 = 50;
export const FAST_HZ = 10e6;
const DECOUPLING = /decoupl|bypass/i;
const SWITCHER = /switch|buck|boost|hot[\s_-]*loop|power[\s_-]*loop|smps|converter/i;
const r1 = (v: number) => Math.round(v * 10) / 10;
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function pointInPoly(p: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Andrew's monotone chain; area by the shoelace formula. */
export function hullArea(points: Point[]): { hull: Point[]; area: number } {
  const pts = [...new Map(points.map((p) => [`${p.x},${p.y}`, p])).values()].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return { hull: pts, area: 0 };
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Point[] = [], upper: Point[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  for (const p of [...pts].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  let a = 0;
  for (let i = 0; i < hull.length; i++) {
    const p = hull[i]!, q = hull[(i + 1) % hull.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return { hull, area: Math.abs(a) / 2 };
}

const sideOf = (layer: string): Side => (layer.startsWith("B.") ? "bottom" : "top");

/** Frequency facts (unit Hz…) on a net, in Hz. */
function hertz(f: Fact): number | undefined {
  if (!isProbeFact(f) || !f.expected || f.retired) return undefined;
  const m = /^\s*(k|M|G)?Hz\s*$/.exec(f.expected.unit);
  if (!m) return undefined;
  const v = f.expected.max ?? f.expected.nominal ?? f.expected.min;
  if (v === undefined) return undefined;
  return v * ({ k: 1e3, M: 1e6, G: 1e9 }[m[1] ?? ""] ?? 1);
}

/** Review a routed board against the design's knowledge (D0095). */
export function reviewLayout(project: Project, board: Board, netlist: NetlistResult = computeNetlist(project)): LayoutReview {
  const link: BoardLink = linkBoard(board, netlist.nets);
  const findings: LayoutFinding[] = [];
  const checked: string[] = [];
  const pads = new Map<string, { at: Point; net: string | null; layers: string[] }>();
  for (const f of board.footprints) for (const p of f.pads) if (p.number && !pads.has(padKey(f.refdes, p.number))) pads.set(padKey(f.refdes, p.number), { at: p.at, net: p.net, layers: p.layers });
  const groups = Object.values(project.groups ?? {});
  const refs = (g: KnowledgeGroup) => [...new Set(g.members.flatMap((m) => (m.type === "symbol" || m.type === "pin" ? [refOfSymbol(project, m.id)] : [])))];
  const nodesOf = (ref: string) => netlist.nets.flatMap((n) => n.nodes.filter((x) => x.ref === ref).map((x) => ({ pin: x.pin, net: n.name })));
  const symbolId = (ref: string) => Object.values(project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations.some((a) => a.reference === ref) || s.fields.Reference === ref)?.uuid;
  const pinAnchor = (ref: string, pin: string): Anchor | undefined => {
    const id = symbolId(ref);
    return id ? { type: "pin", id, pin } : undefined;
  };

  // Decoupling.
  let caps = 0;
  for (const g of groups.filter((x) => DECOUPLING.test(x.kind))) {
    const members = refs(g);
    const ics = members.filter((r) => /^(U|IC)\d/i.test(r));
    const chip = ics[0] ?? [...members].sort((a, b) => nodesOf(b).length - nodesOf(a).length)[0];
    if (!chip) continue;
    for (const c of members.filter((r) => r !== chip && /^C\d/i.test(r))) {
      const power = nodesOf(c).find((x) => !isGroundNet(x.net));
      if (!power) continue;
      const capPad = pads.get(padKey(c, power.pin));
      const icPins = nodesOf(chip).filter((x) => x.net === power.net).map((x) => ({ pin: x.pin, pad: pads.get(padKey(chip, x.pin)) })).filter((x) => x.pad);
      if (!capPad || !icPins.length) continue;
      caps++;
      const best = icPins.map((x) => ({ ...x, d: dist(capPad.at, x.pad!.at) })).sort((a, b) => a.d - b.d)[0]!;
      const bad = best.d > DECOUPLING_MAX_MM;
      findings.push({
        id: `decoupling:${c}`, check: "decoupling", severity: bad ? (best.d > 2 * DECOUPLING_MAX_MM ? "error" : "warn") : "ok",
        title: `${c} is ${r1(best.d)} mm from ${chip}.${best.pin} (${power.net})`,
        explain: `Group "${g.name}" (${g.kind}) says ${c} decouples ${chip}. Straight-line distance from ${c}.${power.pin} to the nearest ${chip} pad on ${power.net} (${chip}.${best.pin}): ${r1(best.d)} mm; the routed path is at least that. More than ${DECOUPLING_MAX_MM} mm (FITTED threshold) adds loop inductance, so the cap does less at high frequency. Move it next to the pin, or route the pin through the cap's pad first.`,
        measured: r1(best.d), limit: DECOUPLING_MAX_MM, unit: "mm",
        board: { pad: padKey(c, power.pin) }, ...(pinAnchor(c, power.pin) ? { schematic: pinAnchor(c, power.pin)! } : {}), from: [g.uuid],
      });
    }
  }
  if (caps) checked.push(`${caps} decoupling cap${caps > 1 ? "s" : ""}`);

  // Width and length from the layout rules.
  const rules = deriveLayoutRules(project, netlist).rules.filter((r) => r.active);
  let widthNets = 0, lengthNets = 0;
  for (const r of rules) {
    for (const net of r.nets) {
      const boardNets = new Set(link.toBoardNets.get(net) ?? []);
      const tracks = board.tracks.filter((t) => t.net && boardNets.has(t.net));
      if (!tracks.length) continue;
      const from = r.facts.map((f) => f.uuid);
      if (r.kind === "current" && r.values.trackWidth !== undefined) {
        widthNets++;
        const need = (layer: string) => (layer.startsWith("F.") || layer.startsWith("B.") ? r.values.trackWidth! : r.values.innerTrackWidth ?? r.values.trackWidth!);
        const narrow = tracks.filter((t) => t.width + 1e-6 < need(t.layer));
        const worst = [...narrow].sort((a, b) => a.width - b.width)[0];
        const mid = worst ? { x: (worst.a.x + worst.b.x) / 2, y: (worst.a.y + worst.b.y) / 2 } : undefined;
        findings.push({
          id: `width:${net}`, check: "width", severity: worst ? "error" : "ok",
          title: worst ? `${net}: ${narrow.length} track${narrow.length > 1 ? "s" : ""} narrower than ${r.values.trackWidth} mm (down to ${worst.width} mm)` : `${net}: every track ≥ ${r.values.trackWidth} mm`,
          explain: `${r.summary}. ${r.why} ${worst ? `${narrow.length} of ${tracks.length} track segments are narrower; the narrowest (${worst.width} mm on ${worst.layer}) is marked. KiCad's DRC flags these too, with the rules the export wrote.` : `All ${tracks.length} track segments are wide enough.`}`,
          measured: worst?.width ?? Math.min(...tracks.map((t) => t.width)), limit: r.values.trackWidth, unit: "mm",
          board: mid ? { at: mid, side: sideOf(worst!.layer) } : { at: tracks[0]!.a, side: sideOf(tracks[0]!.layer) }, schematic: { type: "net", name: net }, from,
        });
      }
      if (r.kind === "length" && r.values.maxLength !== undefined) {
        lengthNets++;
        const total = tracks.reduce((a, t) => a + dist(t.a, t.b), 0);
        const over = total > r.values.maxLength;
        findings.push({
          id: `length:${net}`, check: "length", severity: over ? "warn" : "ok",
          title: `${net}: ${r1(total)} mm routed (limit ${r.values.maxLength} mm)`,
          explain: `${r.summary}, from: ${r.facts.map((f) => `"${f.text}"`).join(", ")}. Sum of the net's track segment lengths (straight segments; arcs counted as chords): ${r1(total)} mm.`,
          measured: r1(total), limit: r.values.maxLength, unit: "mm",
          board: { at: tracks[0]!.a, side: sideOf(tracks[0]!.layer) }, schematic: { type: "net", name: net }, from,
        });
      }
    }
  }
  if (widthNets) checked.push(`track widths on ${widthNets} net${widthNets > 1 ? "s" : ""} with a current`);
  if (lengthNets) checked.push(`${lengthNets} length limit${lengthNets > 1 ? "s" : ""}`);

  // Switcher loops.
  let loops = 0;
  for (const g of groups.filter((x) => SWITCHER.test(x.kind) || SWITCHER.test(x.name))) {
    const members = refs(g);
    const netCount = new Map<string, number>();
    for (const m of members) for (const net of new Set(nodesOf(m).map((x) => x.net))) netCount.set(net, (netCount.get(net) ?? 0) + 1);
    const shared = new Set([...netCount].filter(([, k]) => k >= 2).map(([n]) => n));
    const pts = members.flatMap((m) => nodesOf(m).filter((x) => shared.has(x.net)).flatMap((x) => {
      const p = pads.get(padKey(m, x.pin));
      return p ? [p.at] : [];
    }));
    if (pts.length < 3) continue;
    loops++;
    const { hull, area } = hullArea(pts);
    const c = { x: hull.reduce((a, p) => a + p.x, 0) / hull.length, y: hull.reduce((a, p) => a + p.y, 0) / hull.length };
    const big = area > LOOP_MAX_MM2;
    findings.push({
      id: `loop:${g.uuid}`, check: "loop", severity: big ? "warn" : "ok",
      title: `"${g.name}" loop: ${Math.round(area)} mm²`,
      explain: `Group "${g.name}" (${g.kind}): the pads of ${members.join(", ")} on the nets they share (${[...shared].join(", ")}) enclose ${Math.round(area)} mm² (convex hull of the pad centres, an upper bound for the loop the current takes). The switching loop radiates and rings in proportion to its area; over ${LOOP_MAX_MM2} mm² (FITTED threshold) is worth tightening: input cap, switch and diode (or low-side switch) close together, on one side, with a ground return right under them.`,
      measured: Math.round(area), limit: LOOP_MAX_MM2, unit: "mm²",
      board: { at: { x: r1(c.x), y: r1(c.y) }, side: "top" }, ...(symbolId(members[0]!) ? { schematic: { type: "symbol" as const, id: symbolId(members[0]!)! } } : {}), from: [g.uuid],
    });
  }
  if (loops) checked.push(`${loops} switching loop${loops > 1 ? "s" : ""}`);

  // Ground under fast nets.
  const fast = new Map<string, string[]>(); // schematic net → facts/groups
  for (const r of rules) if (r.kind === "pair" || r.kind === "impedance") for (const n of r.nets) fast.set(n, [...(fast.get(n) ?? []), ...r.facts.map((f) => f.uuid), ...(r.kind === "pair" ? [r.id.slice(5)] : [])]);
  for (const f of Object.values(project.knowledge ?? {})) {
    const hz = hertz(f);
    if (hz !== undefined && hz >= FAST_HZ && f.target.type === "net") fast.set(f.target.name, [...(fast.get(f.target.name) ?? []), f.uuid]);
  }
  const copper = board.layers.filter((l) => l.kind === "copper").sort((a, b) => a.order - b.order);
  let planeNets = 0;
  for (const [net, from] of fast) {
    const boardNets = new Set(link.toBoardNets.get(net) ?? []);
    const tracks = board.tracks.filter((t) => t.net && boardNets.has(t.net));
    if (!tracks.length) continue;
    planeNets++;
    let gapLen = 0, first: { at: Point; layer: string; ref: string } | undefined;
    const refLayers = new Set<string>();
    for (const t of tracks) {
      const i = copper.findIndex((l) => l.id === t.layer);
      const ref = i < 0 ? undefined : (i === 0 ? copper[1] : i === copper.length - 1 ? copper[i - 1] : copper[i + 1])?.id;
      if (!ref) continue;
      refLayers.add(ref);
      const gnd = board.zones.filter((z) => z.layer === ref && z.net && isGroundNet(z.net));
      const len = dist(t.a, t.b), n = Math.max(1, Math.ceil(len / 0.5));
      for (let k = 0; k <= n; k++) {
        const p = { x: t.a.x + ((t.b.x - t.a.x) * k) / n, y: t.a.y + ((t.b.y - t.a.y) * k) / n };
        if (!gnd.some((z) => z.polygons.some((poly) => pointInPoly(p, poly)))) {
          gapLen += len / (n + 1);
          first ??= { at: p, layer: t.layer, ref };
        }
      }
    }
    findings.push({
      id: `plane:${net}`, check: "plane", severity: first ? "warn" : "ok",
      title: first ? `${net}: ${r1(gapLen)} mm over no ground on ${first.ref}` : `${net}: ground under every track`,
      explain: `${net} is fast (${from.length ? "a differential pair, impedance or frequency fact" : "knowledge"}), so its return current flows in the ground copper right under it, on the next copper layer (${[...refLayers].join(", ")}). Sampled every 0.5 mm along its tracks against the filled ground zones there: ${first ? `${r1(gapLen)} mm have none (first at ${r1(first.at.x)}, ${r1(first.at.y)} on ${first.layer}). Over a split or gap the return detours around it: a slot antenna and an impedance step. Fill the gap, stitch with a cap, or reroute.` : "covered all the way."} Zones are as last filled in KiCad: refill before reviewing.`,
      ...(first ? { measured: r1(gapLen), unit: "mm" } : {}),
      board: first ? { at: first.at, side: sideOf(first.layer) } : { at: tracks[0]!.a, side: sideOf(tracks[0]!.layer) }, schematic: { type: "net", name: net }, from: [...new Set(from)],
    });
  }
  if (planeNets) checked.push(`ground under ${planeNets} fast net${planeNets > 1 ? "s" : ""}`);
  return { findings, checked, mismatch: link.issues.length };
}

export const REVIEW_GROUP = "layout-review";

/**
 * The overlays a review shows (D0095): for each finding that isn't fine, a
 * callout on the schematic (pin, part or net) and one on the board (pad or
 * point), all in group "layout-review", so a new run clears them first.
 */
export function reviewOverlays(review: LayoutReview): Omit<Overlay, "uuid">[] {
  const out: Omit<Overlay, "uuid">[] = [];
  for (const f of review.findings) {
    if (f.severity === "ok") continue;
    const color = f.severity === "error" ? "attention" : "warn";
    const label = { decoupling: "Decoupling", width: "Track width", length: "Length", loop: "Switching loop", plane: "Ground plane" }[f.check];
    const group = REVIEW_GROUP;
    // Short on the views; the reasoning is in the board view's Review section (Why?) and explain_layout_finding.
    const text = `${f.title} (layout review)`;
    if (f.schematic) out.push({ kind: "callout", anchor: f.schematic, label, text, color, lifetime: "session", group });
    out.push({ kind: "callout", anchor: "pad" in f.board ? { type: "pad", key: f.board.pad } : { type: "boardPoint", at: f.board.at, side: f.board.side }, label, text, color, lifetime: "session", group });
  }
  return out;
}

/** The review as text, for the agent and the CLI. */
export function describeLayoutReview(r: LayoutReview, verbose = false): string {
  const lines = [`Checked: ${r.checked.length ? r.checked.join(", ") : "nothing: no decoupling, switcher or differential pair groups, and no current, length, impedance or frequency facts that the board's tracks carry"}.`];
  if (r.mismatch) lines.push(`Note: board and schematic differ in ${r.mismatch} place${r.mismatch > 1 ? "s" : ""} (another revision?); findings may be off.`);
  const bad = r.findings.filter((f) => f.severity !== "ok"), ok = r.findings.filter((f) => f.severity === "ok");
  lines.push(bad.length ? `${bad.length} finding${bad.length > 1 ? "s" : ""}:` : "No findings.");
  for (const f of bad) lines.push(`- [${f.severity}] ${f.id}: ${f.title}${verbose ? `\n  ${f.explain}` : ""}`);
  if (ok.length) lines.push(`Fine: ${ok.map((f) => f.title).join("; ")}`);
  return lines.join("\n");
}
