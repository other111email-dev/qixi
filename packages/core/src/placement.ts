/**
 * Placement from the board sketch and knowledge groups (D0094): plain code
 * (no model, D0009) that turns "this block goes here" and "these caps
 * decouple U1" into footprint positions for a starter board. The result is a
 * proposal (layout.ts `Placement`): the person keeps, drops or moves each part.
 *
 * Order:
 * 1. Taken space: the outline, holes, keep-outs and the connectors the
 *    person drew on its edges (placed by the starter board, D0085).
 * 2. Connectors with a "Board Edge" field (left/right/top/bottom) that
 *    weren't drawn: spread along that edge, facing out.
 * 3. Region anchors: parts whose block (Block field, D0075) or designator a
 *    region names, biggest first, as close to the region's centre as they fit.
 *    Parts that follow an anchor (below) wait for it.
 * 4. Knowledge groups (D0030): kind "decoupling"/"bypass": each capacitor
 *    next to the IC pad on its power net (caps spread over the IC's power
 *    pads), turned so a pad faces the pin; kind "crystal"/"oscillator"/
 *    "clock": the crystal next to its chip's pins on the crystal's nets, load
 *    caps next to the crystal pad they load. Other groups: unplaced members
 *    near a placed member.
 * 5. What's left of a region's block, packed around its centre.
 *
 * Positions are footprint centres (courtyard centre) in mm from the outline's
 * top-left corner, y down, KiCad rotation (counter-clockwise degrees), top
 * side only. Footprint sizes and pad positions come from the host (KiCad's
 * library on the server); without them sizes are estimated from the
 * footprint name (`estimateFootprint`, FITTED).
 *
 * Portable (D0019).
 */
import { bbox, type BoardEdge, boardSketchMm, EDGE_ROTATION, pointInPolygon, type Pt, sketchParts, type SketchPart } from "./board-sketch.ts";
import { computeNetlist, type NetlistResult } from "./connectivity.ts";
import type { KnowledgeGroup } from "./knowledge.ts";
import type { PlacedPart, PlacementRule } from "./layout.ts";
import type { Project } from "./model.ts";
import { hasBoardShapes, selectedPart, type Sketch } from "./sketch.ts";

/** A footprint as placement needs it, in its own frame (KiCad: y down): courtyard size and centre, pad centres. */
export interface FootprintInfo {
  w: number;
  h: number;
  /** Courtyard centre relative to the footprint origin. */
  cx: number;
  cy: number;
  pads: { number: string; x: number; y: number }[];
  /** True when guessed from the name. */
  estimated?: boolean;
}
export type FootprintLookup = (libId: string) => FootprintInfo | undefined;

/** Space between courtyards, mm (FITTED: courtyards already carry KiCad's 0.25 mm margin). */
const GAP = 0.25;
/** Search step, mm. */
const STEP = 0.5;

/** Chip sizes by EIA code, body + courtyard margin (FITTED from KiCad's Resistor_SMD/Capacitor_SMD courtyards, rounded). */
const CHIP: Record<string, [number, number]> = { "01005": [0.9, 0.6], "0201": [1.4, 0.7], "0402": [1.9, 1.0], "0603": [3.0, 1.5], "0805": [3.4, 2.0], "1206": [4.6, 2.3], "1210": [4.6, 3.2], "1812": [5.9, 3.9], "2010": [6.0, 3.1], "2512": [7.8, 3.9] };

/**
 * A footprint's size from its library name when the library isn't at hand
 * (FITTED): EIA chip codes, "_WxHmm" body sizes (QFN, QFP, SOIC, crystals),
 * SOT-23 / SOT-223 / SOIC-8, else 5 × 5 mm.
 */
export function estimateFootprint(libId: string | undefined): FootprintInfo {
  const name = libId?.split(":").pop() ?? "";
  const box = (w: number, h: number): FootprintInfo => ({ w, h, cx: 0, cy: 0, pads: [], estimated: true });
  const chip = /(?:^|_)(01005|0201|0402|0603|0805|1206|1210|1812|2010|2512)(?:_|$)/.exec(name);
  if (chip) return box(...CHIP[chip[1]!]!);
  const wh = /_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)mm/i.exec(name);
  if (wh) {
    const w = Number(wh[1]), h = Number(wh[2]);
    // Leaded packages (QFP, SOIC, TSSOP) reach past the body: add the lead span.
    const leads = /QFP|SOIC|SOP|SSOP/i.test(name) ? 2.5 : 1;
    return box(w + leads, h + (/QFP/i.test(name) ? 2.5 : 1));
  }
  if (/SOT-23/i.test(name)) return box(3.7, 3.3);
  if (/SOT-223/i.test(name)) return box(8.4, 7.4);
  if (/SOIC-8/i.test(name)) return box(7.4, 5.4);
  if (/DIP-(\d+)/i.test(name)) return box(10.2, (Number(/DIP-(\d+)/i.exec(name)![1]) / 2) * 2.54 + 1.3);
  return box(5, 5);
}

type Rect = { x0: number; y0: number; x1: number; y1: number };
const overlaps = (a: Rect, b: Rect, gap = 0) => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap;

/** trigo.cpp RotatePoint, as the board writer uses it: footprint-local offset → board offset. */
function rotate(p: Pt, deg: number): Pt {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return { x: p.x * c + p.y * s, y: p.y * c - p.x * s };
}
const quarter = (deg: number) => (((Math.round(deg / 90) % 4) + 4) % 4) as 0 | 1 | 2 | 3;
/** Board-frame size of a footprint turned by a multiple of 90°. */
const turned = (f: FootprintInfo, rot: number) => (quarter(rot) % 2 ? { w: f.h, h: f.w } : { w: f.w, h: f.h });
const rectAt = (c: Pt, f: FootprintInfo, rot: number): Rect => {
  const s = turned(f, rot);
  return { x0: c.x - s.w / 2, y0: c.y - s.h / 2, x1: c.x + s.w / 2, y1: c.y + s.h / 2 };
};
/** A pad's board position for a footprint whose courtyard centre is at `c`. */
const padAt = (c: Pt, f: FootprintInfo, rot: number, pad: { x: number; y: number }): Pt => {
  const d = rotate({ x: pad.x - f.cx, y: pad.y - f.cy }, rot);
  return { x: c.x + d.x, y: c.y + d.y };
};
const r3 = (v: number) => Math.round(v * 1000) / 1000;

const GROUND = /^\/?(.*\/)?(GND|AGND|DGND|PGND|SGND|GNDA|GNDD|GNDPWR|VSS|VSSA|0V|EARTH|CHASSIS)\d*$/i;
export const isGroundNet = (n: string) => GROUND.test(n);
const isCap = (p: SketchPart) => /^C\d/i.test(p.ref) || /(^|:)C(_|$)|Capacitor|:C_/i.test(p.symbol.libId);
const isCrystal = (p: SketchPart) => /^(Y|X)\d/i.test(p.ref) || /Crystal|Resonator/i.test(p.symbol.libId);
const isChip = (p: SketchPart) => /^(U|IC)\d/i.test(p.ref);
const DECOUPLING = /decoupl|bypass/i;
const CRYSTAL = /crystal|oscillat|clock|xtal|resonator/i;
const EDGE_FIELD = ["Board Edge", "Board edge", "Edge"];

export interface PlacementPlan {
  parts: Omit<PlacedPart, "status">[];
  unplaced: { ref: string; why: string }[];
  warnings: string[];
}

/** Plan a placement for a scaled board sketch with an outline; undefined until it has both. */
export function planPlacement(project: Project, sketch: Sketch, lookup?: FootprintLookup, netlist: NetlistResult = computeNetlist(project)): PlacementPlan | undefined {
  const mm = boardSketchMm(sketch);
  if (!mm) return undefined;
  const warnings: string[] = [];
  const parts = sketchParts(project);
  const byRef = new Map(parts.map((p) => [p.ref.toUpperCase(), p]));
  const info = new Map<string, FootprintInfo>();
  const fp = (p: SketchPart): FootprintInfo => {
    let f = info.get(p.ref);
    if (!f) {
      f = (p.footprint ? lookup?.(p.footprint) : undefined) ?? estimateFootprint(p.footprint);
      info.set(p.ref, f);
    }
    return f;
  };
  const pinNets = new Map<string, string>();
  const netsOf = new Map<string, Map<string, string>>(); // ref → pin → net
  for (const n of netlist.nets) for (const node of n.nodes) {
    pinNets.set(`${node.ref}.${node.pin}`, n.name);
    const m = netsOf.get(node.ref) ?? new Map<string, string>();
    m.set(node.pin, n.name);
    netsOf.set(node.ref, m);
  }

  // 1. Taken space.
  const outline = mm.outline;
  const taken: { r: Rect; what: string }[] = [];
  for (const h of mm.holes) taken.push({ r: { x0: h.at.x - h.diameter / 2 - 0.5, y0: h.at.y - h.diameter / 2 - 0.5, x1: h.at.x + h.diameter / 2 + 0.5, y1: h.at.y + h.diameter / 2 + 0.5 }, what: "a mounting hole" });
  const keepouts = mm.keepouts.map((k) => ({ poly: k.points, b: bbox(k.points), label: k.label ?? "keep-out" }));
  const drawn = new Set<string>();
  for (const c of mm.connectors) {
    const part = c.ref ? byRef.get(c.ref.toUpperCase()) : undefined;
    if (part) drawn.add(part.ref);
    const f = part ? fp(part) : estimateFootprint(c.footprint);
    // As the starter board places it: outward side (local −y) on the edge, centred on the drawn point.
    const corners = [{ x: -f.w / 2, y: 0 }, { x: f.w / 2, y: 0 }, { x: -f.w / 2, y: f.h }, { x: f.w / 2, y: f.h }].map((q) => rotate(q, c.rotation)).map((q) => ({ x: q.x + c.at.x, y: q.y + c.at.y }));
    const b = bbox(corners);
    taken.push({ r: { x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h }, what: `connector ${c.label}` });
  }
  const fits = (r: Rect, bounds?: Rect) => {
    if (bounds && (r.x0 < bounds.x0 - 1e-6 || r.y0 < bounds.y0 - 1e-6 || r.x1 > bounds.x1 + 1e-6 || r.y1 > bounds.y1 + 1e-6)) return false;
    for (const p of [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }, { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 }]) if (!pointInPolygon(p, outline)) return false;
    for (const k of keepouts) if (overlaps(r, { x0: k.b.x, y0: k.b.y, x1: k.b.x + k.b.w, y1: k.b.y + k.b.h })) return false;
    return !taken.some((t) => overlaps(r, t.r, GAP));
  };
  /** The free spot nearest `target` (square rings outwards), inside `bounds` if given. */
  const findSpot = (target: Pt, f: FootprintInfo, rot: number, bounds?: Rect): Pt | undefined => {
    const lim = bounds ?? { x0: 0, y0: 0, x1: mm.size.w, y1: mm.size.h };
    const maxK = Math.ceil(Math.max(lim.x1 - lim.x0, lim.y1 - lim.y0, mm.size.w, mm.size.h) / STEP) + 1;
    for (let k = 0; k <= maxK; k++) {
      const ring: Pt[] = [];
      if (k === 0) ring.push(target);
      else for (let i = -k; i <= k; i++) {
        ring.push({ x: target.x + i * STEP, y: target.y - k * STEP }, { x: target.x + i * STEP, y: target.y + k * STEP });
        if (i > -k && i < k) ring.push({ x: target.x - k * STEP, y: target.y + i * STEP }, { x: target.x + k * STEP, y: target.y + i * STEP });
      }
      ring.sort((a, b) => Math.hypot(a.x - target.x, a.y - target.y) - Math.hypot(b.x - target.x, b.y - target.y));
      for (const c of ring) if (fits(rectAt(c, f, rot), bounds)) return { x: r3(c.x), y: r3(c.y) };
    }
    return undefined;
  };

  const out: PlacementPlan["parts"] = [];
  const placed = new Map<string, { at: Pt; rot: number }>();
  const put = (p: SketchPart, at: Pt, rot: number, rule: PlacementRule, why: string, from: string[]) => {
    const f = fp(p);
    taken.push({ r: rectAt(at, f, rot), what: p.ref });
    placed.set(p.ref, { at, rot });
    out.push({ ref: p.ref, at, rotation: rot, side: "top", size: { w: r3(f.w), h: r3(f.h) }, rule, why: `${why}${f.estimated ? ` (size estimated from ${p.footprint ? `the footprint name ${p.footprint}` : "nothing: no footprint yet"})` : ""}`, from });
  };
  const unplaced = new Map<string, string>();

  // 2. Connectors with a Board Edge field.
  const byEdge = new Map<BoardEdge, SketchPart[]>();
  for (const p of parts) {
    if (drawn.has(p.ref)) continue;
    const v = EDGE_FIELD.map((k) => p.symbol.fields[k]).find((x) => x?.trim())?.trim().toLowerCase();
    if (!v) continue;
    if (v === "left" || v === "right" || v === "top" || v === "bottom") byEdge.set(v, [...(byEdge.get(v) ?? []), p]);
    else warnings.push(`${p.ref}: Board Edge "${v}" isn't left, right, top or bottom`);
  }
  for (const [edge, list] of byEdge) {
    list.forEach((p, i) => {
      const f = fp(p), rot = EDGE_ROTATION[edge];
      const s = turned(f, rot);
      const t = (i + 1) / (list.length + 1);
      const target = edge === "top" ? { x: t * mm.size.w, y: s.h / 2 } : edge === "bottom" ? { x: t * mm.size.w, y: mm.size.h - s.h / 2 } : edge === "left" ? { x: s.w / 2, y: t * mm.size.h } : { x: mm.size.w - s.w / 2, y: t * mm.size.h };
      const at = findSpot(target, f, rot);
      if (at) put(p, at, rot, "edge", `on the ${edge} edge (its Board Edge field), facing out`, []);
      else unplaced.set(p.ref, `no room on the ${edge} edge`);
    });
  }

  // Which parts follow an anchor (decoupling caps, crystals and their load caps).
  const groups = Object.values(project.groups ?? {});
  const symbolRefs = (g: KnowledgeGroup) => [...new Set(g.members.flatMap((m) => (m.type === "symbol" || m.type === "pin" ? [refOf(project, m.id)] : [])))].map((r) => byRef.get(r.toUpperCase())).filter((p): p is SketchPart => !!p);
  const followers = new Set<string>();
  for (const g of groups) {
    const members = symbolRefs(g);
    const chip = members.find(isChip) ?? [...members].sort((a, b) => (netsOf.get(b.ref)?.size ?? 0) - (netsOf.get(a.ref)?.size ?? 0))[0];
    if (!chip) continue;
    if (DECOUPLING.test(g.kind)) for (const m of members) if (m !== chip && isCap(m)) followers.add(m.ref);
    if (CRYSTAL.test(g.kind)) for (const m of members) if (m !== chip && (isCrystal(m) || isCap(m))) followers.add(m.ref);
  }

  // 3. Region anchors, biggest first.
  const regionOf = new Map<string, { box: Rect; ref: string; id: string }>();
  for (const r of mm.regions) {
    const box = { x0: r.box.x, y0: r.box.y, x1: r.box.x + r.box.w, y1: r.box.y + r.box.h };
    const part = byRef.get(r.ref.toUpperCase());
    const inBlock = parts.filter((p) => p.block && p.block.toLowerCase() === r.ref.toLowerCase());
    if (part) regionOf.set(part.ref, { box, ref: r.ref, id: r.id });
    for (const p of inBlock) if (!regionOf.has(p.ref)) regionOf.set(p.ref, { box, ref: r.ref, id: r.id });
    if (!part && !inBlock.length) warnings.push(`Region "${r.ref}": no part ${r.ref} and no parts in block ${r.ref} (their Block field)`);
  }
  const area = (p: SketchPart) => fp(p).w * fp(p).h;
  const regionParts = [...regionOf.keys()].map((ref) => byRef.get(ref.toUpperCase())!).filter((p) => !drawn.has(p.ref) && !placed.has(p.ref));
  const explicit = (p: SketchPart) => regionOf.get(p.ref)?.ref.toUpperCase() === p.ref.toUpperCase();
  const placeInRegion = (p: SketchPart) => {
    const reg = regionOf.get(p.ref)!;
    const centre = { x: (reg.box.x0 + reg.box.x1) / 2, y: (reg.box.y0 + reg.box.y1) / 2 };
    const at = findSpot(centre, fp(p), 0, reg.box);
    if (at) put(p, at, 0, "region", explicit(p) ? `in the region drawn for ${p.ref}` : `in the region drawn for block ${reg.ref}`, [reg.id]);
    else unplaced.set(p.ref, `doesn't fit in region ${reg.ref}`);
  };
  for (const p of regionParts.filter((x) => explicit(x) || !followers.has(x.ref)).sort((a, b) => area(b) - area(a) || a.ref.localeCompare(b.ref, "en", { numeric: true }))) {
    // Small passives of a block wait until the groups have pulled theirs next to the chips (step 5).
    if (!explicit(p) && !isChip(p) && !isCrystal(p) && area(p) < 12) continue;
    placeInRegion(p);
  }

  // 4. Knowledge groups.
  for (const g of groups) {
    const members = symbolRefs(g);
    const decoupling = DECOUPLING.test(g.kind), crystal = CRYSTAL.test(g.kind);
    const chip = members.find(isChip) ?? [...members].sort((a, b) => (netsOf.get(b.ref)?.size ?? 0) - (netsOf.get(a.ref)?.size ?? 0))[0];
    if (!chip) continue;
    const anchor = placed.get(chip.ref);
    if (!anchor) {
      for (const m of members) if (m !== chip && !placed.has(m.ref) && !drawn.has(m.ref) && followers.has(m.ref) && !regionOf.has(m.ref)) unplaced.set(m.ref, `its group "${g.name}" follows ${chip.ref}, which has no place (draw a region for it or its block)`);
      continue;
    }
    const cf = fp(chip);
    const chipNets = netsOf.get(chip.ref) ?? new Map<string, string>();
    /** Pads of the chip on a net, as board positions. */
    const padsOn = (net: string): { pin: string; at: Pt }[] =>
      [...chipNets].filter(([, n]) => n === net).flatMap(([pin]) => {
        const pad = cf.pads.find((q) => q.number === pin);
        return pad ? [{ pin, at: padAt(anchor.at, cf, anchor.rot, pad) }] : [];
      });
    /** Next to a point, pushed out from the chip's centre so the part sits beside the pad. */
    const beside = (p: SketchPart, pt: Pt, from: Pt, why: string, rule: PlacementRule) => {
      const f = fp(p);
      let dx = pt.x - from.x, dy = pt.y - from.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) (dx = 1), (dy = 0);
      else (dx /= len), (dy /= len);
      // Turn a two-pad part so its pads line up with the way out from the pin.
      const rot = Math.abs(dx) >= Math.abs(dy) ? 0 : 90;
      const s = turned(f, rot);
      const reach = Math.abs(dx) * (s.w / 2) + Math.abs(dy) * (s.h / 2) + GAP + 0.3;
      const target = { x: pt.x + dx * reach, y: pt.y + dy * reach };
      const at = findSpot(target, f, rot);
      if (at) put(p, at, rot, rule, why, [g.uuid]);
      else unplaced.set(p.ref, `no room next to ${chip.ref}`);
    };
    if (decoupling) {
      const caps = members.filter((m) => m !== chip && isCap(m) && !placed.has(m.ref) && !drawn.has(m.ref));
      // Smallest value first: the high-frequency cap gets the closest spot (FITTED convention).
      caps.sort((a, b) => farads(a.value) - farads(b.value));
      const used = new Map<string, number>();
      caps.forEach((c, i) => {
        const power = [...(netsOf.get(c.ref)?.values() ?? [])].find((n) => !isGroundNet(n));
        const pads = power ? padsOn(power) : [];
        if (pads.length) {
          const k = used.get(power!) ?? 0;
          used.set(power!, k + 1);
          const pad = pads[k % pads.length]!;
          beside(c, pad.at, anchor.at, `decoupling ${chip.ref} pin ${pad.pin} (${power}), group "${g.name}"`, "decoupling");
        } else {
          // No pad positions (estimated footprint) or no shared net: around the chip's sides.
          const side = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 }][i % 4]!;
          const s = turned(cf, anchor.rot);
          beside(c, { x: anchor.at.x + (side.x * s.w) / 2, y: anchor.at.y + (side.y * s.h) / 2 }, anchor.at, `decoupling ${chip.ref}${power ? ` on ${power}` : ""} (pad positions unknown: beside the chip), group "${g.name}"`, "decoupling");
        }
      });
    }
    if (crystal) {
      for (const x of members.filter((m) => m !== chip && isCrystal(m) && !placed.has(m.ref) && !drawn.has(m.ref))) {
        const nets = [...(netsOf.get(x.ref)?.values() ?? [])].filter((n) => !isGroundNet(n));
        const pads = nets.flatMap(padsOn);
        const pt = pads.length ? { x: pads.reduce((a, q) => a + q.at.x, 0) / pads.length, y: pads.reduce((a, q) => a + q.at.y, 0) / pads.length } : { x: anchor.at.x + turned(cf, anchor.rot).w / 2, y: anchor.at.y };
        beside(x, pt, anchor.at, `crystal for ${chip.ref}${pads.length ? ` pins ${pads.map((q) => q.pin).join(", ")}` : ""}, group "${g.name}"`, "crystal");
      }
      // Load caps next to the crystal pad of their net.
      for (const c of members.filter((m) => m !== chip && isCap(m) && !placed.has(m.ref) && !drawn.has(m.ref))) {
        const xtal = members.find((m) => isCrystal(m) && placed.has(m.ref));
        const net = [...(netsOf.get(c.ref)?.values() ?? [])].find((n) => !isGroundNet(n));
        if (!xtal || !net) {
          beside(c, anchor.at, anchor.at, `with ${chip.ref}'s clock parts, group "${g.name}"`, "crystal");
          continue;
        }
        const xp = placed.get(xtal.ref)!, xf = fp(xtal);
        const pin = [...(netsOf.get(xtal.ref) ?? [])].find(([, n]) => n === net)?.[0];
        const pad = xf.pads.find((q) => q.number === pin);
        beside(c, pad ? padAt(xp.at, xf, xp.rot, pad) : xp.at, xp.at, `load cap for ${xtal.ref}${pin ? ` pin ${pin}` : ""} (${net}), group "${g.name}"`, "crystal");
      }
    }
    if (!decoupling && !crystal) {
      for (const m of members.filter((x) => !placed.has(x.ref) && !drawn.has(x.ref) && !regionOf.has(x.ref))) beside(m, anchor.at, anchor.at, `with ${chip.ref}, group "${g.name}" (${g.kind})`, "group");
    }
  }

  // 5. The rest of each region's block.
  for (const p of regionParts.filter((x) => !placed.has(x.ref)).sort((a, b) => area(b) - area(a) || a.ref.localeCompare(b.ref, "en", { numeric: true }))) {
    unplaced.delete(p.ref);
    placeInRegion(p);
  }

  for (const p of parts) if (!placed.has(p.ref) && !drawn.has(p.ref) && !unplaced.has(p.ref)) unplaced.set(p.ref, "no region or group places it: Update PCB from Schematic puts it beside the board");
  return { parts: out, unplaced: [...unplaced].map(([ref, why]) => ({ ref, why })).sort((a, b) => a.ref.localeCompare(b.ref, "en", { numeric: true })), warnings };
}

function refOf(project: Project, id: string): string {
  for (const doc of Object.values(project.sheets)) for (const s of doc.symbols) if (s.uuid === id) return s.annotations[0]?.reference ?? s.fields.Reference ?? id;
  return id;
}

/** A capacitor value in farads ("100n", "4.7uF", "1 µF", "10p"); Infinity when unreadable. */
export function farads(v: string): number {
  const m = /^\s*(\d+(?:\.\d+)?)\s*([pnuµm]?)(\d*)\s*F?/i.exec(v.replace(",", "."));
  if (!m) return Infinity;
  const k: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, m: 1e-3, "": 1 };
  // "4u7" style: digits after the prefix are decimals.
  const n = Number(m[3] ? `${m[1]}.${m[3]}` : m[1]);
  return n * (k[m[2]!.toLowerCase()] ?? 1);
}

/** The placement as text, for the agent and the CLI. */
export function describePlacement(p: { parts: (Omit<PlacedPart, "status"> & { status?: PlacedPart["status"] })[]; unplaced: { ref: string; why: string }[]; warnings: string[] }): string {
  const f1 = (v: number) => (Math.round(v * 10) / 10).toString();
  const lines: string[] = [];
  for (const x of p.parts) lines.push(`- ${x.ref} at (${f1(x.at.x)}, ${f1(x.at.y)}) mm, ${x.rotation}°${x.status ? ` [${x.status}${x.moved ? ", moved by a person" : ""}]` : ""}: ${x.why}`);
  if (p.unplaced.length) lines.push(`Not placed: ${p.unplaced.map((u) => `${u.ref} (${u.why})`).join("; ")}`);
  for (const w of p.warnings) lines.push(`Warning: ${w}`);
  return lines.join("\n");
}

/**
 * Plan a placement for a board sketch (by id or name; default the best one)
 * and the command that proposes it. Every host (server with KiCad's library,
 * offline page without) dispatches the command as the caller, so the
 * proposal carries their provenance.
 */
export function placementProposal(project: Project, which: string | undefined, lookup?: FootprintLookup, shapes?: readonly string[]): { sketch: Sketch; plan: PlacementPlan; command: { type: "layout.placement.propose"; args: { sketch: string } & PlacementPlan } } {
  // Whiteboards with board shapes (D0142): the one named, else the board's, else the first scaled one.
  const all = Object.values(project.sketches ?? {});
  const boards = all.filter(hasBoardShapes).sort((a, b) => Number(!!b.board) - Number(!!a.board));
  const sketch = which ? all.find((k) => k.id === which || k.name.toLowerCase() === which.toLowerCase()) : boards.find((k) => k.board) ?? boards.find((k) => boardSketchMm(k)) ?? boards[0];
  if (!sketch) throw new Error(which ? `No whiteboard "${which}"` : "The design has no board sketch: draw one on the board view (✎ Draw, with no board yet) or put board shapes on a whiteboard");
  // Only the shapes the person selected (D0142): their regions and connectors, with the board's edge.
  const plan = planPlacement(project, selectedPart(sketch, shapes), lookup);
  if (!plan) throw new Error(`Board sketch "${sketch.name}" needs an outline and a scale (one real dimension) before parts can be placed`);
  return { sketch, plan, command: { type: "layout.placement.propose", args: { sketch: sketch.id, ...plan } } };
}
