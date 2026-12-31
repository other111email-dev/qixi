/**
 * Stitching vias (D0551): vias that join a net's copper on several layers, on a grid over its pours, or as a fence in a
 * row beside tracks or along a pour's edge. KiCad 9 has no such tool of its own (people place vias by hand or use a
 * plugin), so nothing here follows KiCad but the via: a free one (PCB_VIA::GetIsFree), which keeps its net without a track.
 *
 * A via goes in only where the whole of it lies in the net's copper on two layers or more, and where it passes the
 * board's rules: clearance to other nets' copper, holes, the board's edge, keep-outs. It stays off pads of its own net
 * too, and out of parts' courtyards unless `underParts`. Other nets' pours don't stop it, since they are filled again round
 * it; pours that can't be (no outline kept) do.
 *
 * How far apart is a design choice Zhinü can't make: the pitches below are plain round numbers, not a rule for any
 * frequency or current, and every caller can give its own.
 *
 * Each set has a name; the cell keeps what it was made with once (`Cell.stitching`) and its vias name it (`stitch`), so it
 * can be made again after the board changed, or taken off, as one. Portable (D0019).
 */
import { expandBlocks } from "./blocks.ts";
import type { LayoutCommand } from "./commands.ts";
import { collectDrcItems, courtyards, type DrcItem, pieces } from "./drc.ts";
import { Near } from "./near.ts";
import type { Layout, LayoutVia, LayoutZone, NmPoint, ViaStitch } from "./model.ts";
import { topCell } from "./model.ts";
import { boardOutline, fillZones, ZONE_DEFAULTS, zoneFill, zoneLayers, zoneOutline } from "./pour.ts";
import { type Box, boxesTouch, closestOnSeg, type Feature, featureBox, featureDistance, featurePolys, normalise, offset, pointInPolys, type Polys, polysBox, type Pt, type Ring, unionAll } from "./poly.ts";
import { netRouteRules } from "./route.ts";
import { constraint, type RuleSet } from "./rules.ts";
import type { TouchupPlan } from "./teardrops.ts";

const mm = (v: number) => Math.round(v * 1e6);
const say = (nm: number) => `${+(nm / 1e6).toFixed(3)} mm`;

/** How far apart when nobody says: plain round numbers (see the header). */
export const STITCH_PITCH = { grid: mm(5), fence: mm(2) };
/** Places tried at most in one go (the worker's time). */
const MOST_PLACES = 40_000;
/**
 * Vias put on at most in one go: putting them on, taking them back and proposing them run in the session itself, where
 * everyone on the server waits, so that stays under a quarter of a second (D0551 has the measured times).
 */
export const MOST_VIAS = 2_000;

export interface StitchOptions {
  /** `grid` (default): over the net's pours; `track`: a fence beside tracks; `edge`: a row inside a pour's edge. */
  kind?: ViaStitch["kind"];
  /** The vias' net. Not needed when the pours say it, or when only one net has pours on two layers. */
  net?: string;
  /** Pours by their place in the board's list (default: every pour of the net). */
  zones?: number[];
  /** `track`: the tracks to fence, by id, … */
  tracks?: string[];
  /** … or all tracks of these nets. */
  alongNets?: string[];
  /** Only inside this outline. */
  area?: NmPoint[];
  pitch?: number;
  /** Every other row moved by half a pitch. */
  stagger?: boolean;
  /** `track`: from the track's edge to the vias' copper (default: as near as the pours come); `edge`: from the pour's edge (default the net's clearance). */
  gap?: number;
  diameter?: number;
  drill?: number;
  /** Also inside parts' courtyards. */
  underParts?: boolean;
  /** The pours' copper is up to date as it stands: only those without any are filled first. */
  filled?: boolean;
  /** Make this set again: what isn't given is as it was made. */
  set?: string;
}

const isPour = (z: LayoutZone) => !z.keepout && !z.teardrop && !!z.net;

/** Nets with pours on two copper layers or more: the ones that can be stitched. */
export function stitchNets(db: Layout): string[] {
  const by = new Map<string, Set<string>>();
  for (const z of topCell(db).zones ?? []) if (isPour(z)) for (const l of zoneLayers(db, z)) (by.get(z.net!) ?? by.set(z.net!, new Set()).get(z.net!)!).add(l);
  return [...by].filter(([, l]) => l.size > 1).map(([n]) => n).sort();
}

export interface StitchSet extends ViaStitch {
  net: string | null;
  vias: number[];
  diameter: number;
  drill: number;
}

/** The sets of stitching vias on the board. */
export function stitchSets(db: Layout): StitchSet[] {
  const by = new Map<string, StitchSet>();
  const top = topCell(db), records = new Map((top.stitching ?? []).map((s) => [s.set, s]));
  (top.vias ?? []).forEach((v, i) => {
    const record = v.stitch === undefined ? undefined : records.get(v.stitch);
    if (!record) return;
    const s = by.get(record.set);
    if (s) s.vias.push(i);
    else by.set(record.set, { ...record, net: v.net, vias: [i], diameter: v.diameter, drill: v.drill });
  });
  return [...by.values()];
}

/** The sets off, a command each; a later one's places are those left by the ones before it. */
function takeOff(db: Layout, sets: StitchSet[]): LayoutCommand[] {
  let left = (topCell(db).vias ?? []).map((_, i) => i);
  return sets.map((s) => {
    const off = new Set(s.vias), indices = left.flatMap((i, k) => (off.has(i) ? [k] : []));
    left = left.filter((i) => !off.has(i));
    return { op: "remove_vias", cell: db.top, indices, set: s.set };
  });
}

/** Stitching vias off: these sets, those of these nets, or all. */
export function stitchRemoval(db: Layout, o: { sets?: string[]; nets?: string[] } = {}): TouchupPlan {
  const all = stitchSets(db);
  for (const n of o.sets ?? []) if (!all.some((s) => s.set === n)) throw new Error(`No stitching vias "${n}"${all.length ? `: there are ${all.map((s) => `"${s.set}"`).join(", ")}` : " on the board"}`);
  const want = all.filter((s) => (!o.sets?.length || o.sets.includes(s.set)) && (!o.nets?.length || o.nets.includes(s.net ?? "")));
  const n = want.reduce((sum, s) => sum + s.vias.length, 0);
  return { ops: takeOff(db, want), made: 0, removed: n, text: n ? `${n} stitching via${n === 1 ? "" : "s"} taken off (${want.map((s) => s.set).join(", ")}).` : "No stitching vias there." };
}

/** The sides of a closed ring and how many points `pitch` apart go along it (none on one shorter than that). */
function row(ring: Ring, pitch: number): { len: number[]; total: number; n: number } {
  const len = ring.map((p, i) => Math.hypot(ring[(i + 1) % ring.length]!.x - p.x, ring[(i + 1) % ring.length]!.y - p.y));
  const total = len.reduce((a, b) => a + b, 0);
  return { len, total, n: total < pitch ? 0 : Math.ceil(total / pitch) };
}
/** Points along a closed ring, at most `pitch` apart. */
function along(ring: Ring, pitch: number): { at: Pt; dir: Pt }[] {
  const { len, total, n } = row(ring, pitch);
  if (!n) return [];
  const step = total / n, out: { at: Pt; dir: Pt }[] = [];
  let i = 0, before = 0;
  for (let k = 0; k < n; k++) {
    const d = k * step;
    while (i < ring.length - 1 && before + len[i]! < d) before += len[i++]!;
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!, l = len[i]! || 1;
    const dir = { x: (q.x - p.x) / l, y: (q.y - p.y) / l };
    out.push({ at: { x: p.x + dir.x * (d - before), y: p.y + dir.y * (d - before) }, dir });
  }
  return out;
}

export interface StitchPlan extends TouchupPlan {
  set: string;
  net: string;
  /** Why places got no via, and how many. */
  leftOut: { why: string; n: number }[];
}

/** Vias over a net's pours, beside tracks or along a pour's edge (see the header). */
export function stitchPlan(db0: Layout, rules: RuleSet, asked: StitchOptions = {}): StitchPlan {
  if (db0.technology.kind !== "pcb") throw new Error("Stitching vias are for boards");
  // Making a set again: as it was made, but for what is asked now.
  let o = asked, old: StitchSet | undefined;
  if (asked.set) {
    old = stitchSets(db0).find((s) => s.set === asked.set);
    if (!old) throw new Error(`No stitching vias "${asked.set}" on the board`);
    const of = new Set(old.of ?? []);
    const zones = (topCell(db0).zones ?? []).flatMap((z, i) => (z.id && of.has(z.id) ? [i] : []));
    const tracks = topCell(db0).shapes.flatMap((s) => (s.id && of.has(s.id) ? [s.id] : []));
    if (old.kind === "track" ? !tracks.length && !asked.tracks && !asked.alongNets : of.size && !zones.length && !asked.zones) throw new Error(`What "${old.set}" was made for (${old.kind === "track" ? "its tracks" : "its pour"}) is gone: take the set off, or say what it is for now`);
    o = {
      kind: old.kind, ...(old.net ? { net: old.net } : {}), pitch: old.pitch, ...(old.stagger ? { stagger: true } : {}), ...(old.gap !== undefined ? { gap: old.gap } : {}),
      ...(old.underParts ? { underParts: true } : {}), ...(old.area ? { area: old.area } : {}), diameter: old.diameter, drill: old.drill,
      ...(zones.length ? { zones } : {}), ...(tracks.length ? { tracks } : {}),
      ...Object.fromEntries(Object.entries(asked).filter(([, v]) => v !== undefined)),
    };
  }
  const kind = o.kind ?? "grid";
  const db: Layout = old ? { ...db0, cells: db0.cells.map((c) => (c.name === db0.top ? { ...c, vias: (c.vias ?? []).filter((v) => v.stitch !== old.set) } : c)) } : db0;
  const top = topCell(db), zones = top.zones ?? [];

  // The net and its pours.
  for (const i of o.zones ?? []) if (!zones[i] || !isPour(zones[i]!)) throw new Error(`Zone ${i + 1} isn't a pour with a net`);
  const ofZones = [...new Set((o.zones ?? []).map((i) => zones[i]!.net!))];
  if (ofZones.length > 1) throw new Error(`Those pours are on different nets (${ofZones.join(", ")}): one net at a time`);
  const can = stitchNets(db);
  const net = o.net ?? ofZones[0] ?? (can.length === 1 ? can[0]! : undefined);
  if (!net) throw new Error(can.length ? `Pours of ${can.join(", ")} are on two layers or more: say which net` : "No net has pours on two copper layers: stitching vias join a net's copper on several layers, so pour it on both first");
  if (ofZones[0] && ofZones[0] !== net) throw new Error(`That pour is on ${ofZones[0]}, not ${net}`);
  const mine = zones.flatMap((z, i) => (isPour(z) && z.net === net ? [i] : []));
  if (!mine.length) throw new Error(`${net} has no pour on the board: draw one on two layers first`);
  if (!can.includes(net)) throw new Error(`${net} has pours on one copper layer only: stitching vias join copper on two or more`);
  const chosen = o.zones?.length ? o.zones : mine;

  // The via.
  const nr = netRouteRules(rules, net);
  if (!nr.viaOk && !(o.diameter && o.drill)) throw new Error(`No via passes this board's rules: ${nr.text}`);
  const drill = Math.round(o.drill ?? nr.via.drill), diameter = Math.round(o.diameter ?? Math.max(nr.via.diameter, drill + nr.via.diameter - nr.via.drill)), r = diameter / 2;
  if (drill <= 0 || diameter <= drill) throw new Error(`A via of ${say(diameter)} with a ${say(drill)} hole has no copper round it`);
  const small = (what: string, c: "via_diameter" | "hole_size" | "annular_width", v: number) => {
    const min = constraint(rules, c, { net, kind: c === "hole_size" ? "hole" : "via", ...(c === "hole_size" ? { plated: true, via: true } : {}) })?.min;
    if (min !== undefined && v < min) throw new Error(`The via's ${what} ${say(v)} is under the board's least, ${say(min)}`);
  };
  small("diameter", "via_diameter", diameter);
  small("hole", "hole_size", drill);
  small("ring", "annular_width", Math.trunc((diameter - drill) / 2));
  const pitch = Math.round(o.pitch ?? (kind === "grid" ? STITCH_PITCH.grid : STITCH_PITCH.fence));
  if (pitch < Math.max(diameter, drill + nr.holeToHole)) throw new Error(`Vias ${say(pitch)} apart would touch: at least ${say(Math.max(diameter, drill + nr.holeToHole))} with this via and the board's hole spacing`);

  // The net's copper as the pours stand after a refill.
  const bare = mine.filter((i) => !o.filled || !zones[i]!.fills.length);
  const filled = topCell((bare.length ? fillZones(db, rules, { zones: bare }).db : db)).zones ?? [];
  const conductors = db.technology.layers.filter((l) => l.role === "conductor").sort((a, b) => a.order - b.order).map((l) => l.id);
  const flat = topCell(expandBlocks(db)).zones ?? [];
  const copper = new Map(conductors.map((l) => [l, unionAll([...filled.filter((z) => isPour(z) && z.net === net).map((z) => zoneFill(z, l)), ...flat.slice(zones.length).filter((z) => isPour(z) && z.net === net).map((z) => zoneFill(z, l))].filter((p) => p.length))] as const).filter(([, p]) => p.length));
  /** Whether a disc lies wholly in the polygons. */
  const edgesOf = (p: Polys) => new Near(p.flatMap((ring) => ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    return { a, b, box: { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) } };
  })));
  const holds = (p: Polys) => {
    const edges = edgesOf(p);
    return (at: Pt, rad: number) => {
      for (const e of edges.at(at, rad)) {
        const q = closestOnSeg(at, e.a, e.b);
        if (Math.hypot(q.x - at.x, q.y - at.y) < rad - 1) return false;
      }
      return pointInPolys(p, at);
    };
  };
  const onLayer = [...copper].map(([layer, p]) => ({ layer, holds: holds(p) }));

  // What is in the way.
  const items = collectDrcItems(db);
  interface Block { box: Box; feature: Feature; gap: number; why: string }
  const blocks: Block[] = [];
  const block = (f: Feature, gap: number, why: string) => {
    const b = featureBox(f);
    blocks.push({ box: { x0: b.x0 - gap, y0: b.y0 - gap, x1: b.x1 + gap, y1: b.y1 + gap }, feature: f, gap, why });
  };
  // A pour without a net isn't filled again (planes.ts `refillOps`), so a via would be drilled through its copper.
  const refillable = (it: DrcItem) => {
    const z = zones[Number(/^zone (\d+)/.exec(it.id)?.[1] ?? 0) - 1];
    return !!z?.outline && isPour(z);
  };
  for (const it of items) {
    if (it.kind === "pad" || it.kind === "track" || it.kind === "via" || (it.kind === "shape" && conductors.includes(it.layer)) || it.kind === "zone") {
      if (it.net === net && it.kind !== "pad") continue;
      if (it.kind === "zone" && refillable(it)) continue;
      const clear = it.net === net ? nr.clearance : it.clearanceOverride ? Math.max(it.clearanceOverride, nr.boardMin) : Math.max(nr.clearanceTo(it.net), it.localClearance ?? 0);
      block(it.feature, Math.max(r + clear, it.net === net ? 0 : drill / 2 + nr.holeClearance), it.net === net ? "on a pad" : "too close to other copper");
    } else if (it.kind === "hole") block(it.feature, Math.max(drill / 2 + nr.holeToHole, it.net === net ? 0 : r + nr.holeClearance), "too close to a hole");
    else if (it.kind === "edge") block(it.feature, r + nr.edge, "too close to the board's edge");
  }
  const near = new Near(blocks);
  const no = flat.filter((z) => z.keepout?.vias && zoneLayers(db, z).length).map((z) => ({ polys: zoneOutline(z), why: "in a keep-out" }));
  if (!o.underParts) for (const c of courtyards(items, db)) no.push({ polys: c.polys, why: "under a part" });
  const kept = no.filter((x) => x.polys.length).map((x) => {
    const edges = edgesOf(x.polys);
    return { box: polysBox(x.polys), why: x.why, touches: (at: Pt) => pointInPolys(x.polys, at) || [...edges.at(at, r)].some((e) => Math.hypot(closestOnSeg(at, e.a, e.b).x - at.x, closestOnSeg(at, e.a, e.b).y - at.y) < r) };
  });
  const board = boardOutline(items);
  const inArea = o.area ? normalise([o.area]) : undefined;
  if (o.area && !inArea?.length) throw new Error("The area has no inside: give at least three corners");
  const spot = (at: Pt) => ({ at, box: { x0: at.x, y0: at.y, x1: at.x, y1: at.y } });
  const others = new Near((top.vias ?? []).filter((v) => v.net === net).map((v) => spot(v.at)));
  const placed: Pt[] = [], beside = new Near<ReturnType<typeof spot>>([]);
  const within = (near: typeof beside, at: Pt, d: number) => [...near.at(at, d)].some((s) => Math.hypot(s.at.x - at.x, s.at.y - at.y) < d);
  const apart = Math.max(drill + nr.holeToHole, diameter);
  const refuse = (at: Pt): string | undefined => {
    if (inArea && !pointInPolys(inArea, at)) return "outside the area";
    if (board && !pointInPolys(board, at)) return "off the board";
    if (onLayer.filter((l) => l.holds(at, r)).length < 2) return `${net} isn't on two layers there`;
    for (const k of kept) if (boxesTouch(k.box, { x0: at.x, y0: at.y, x1: at.x, y1: at.y }, r) && k.touches(at)) return k.why;
    for (const b of near.at(at, 0)) if (featureDistance({ segs: [[at, at]], r: 0 }, b.feature, b.gap).d < b.gap) return b.why;
    if (within(others, at, Math.max(apart, pitch / 2))) return "beside a via of the net";
    if (within(beside, at, Math.max(apart, kind === "grid" ? 0 : pitch * 0.6))) return "beside a via of the set";
    return undefined;
  };

  // The places.
  const places: { at: Pt; dir?: Pt }[] = [];
  // Counted before they are made: a tiny pitch along a long edge would be millions.
  const rows = (rings: Ring[]) => {
    const n = rings.reduce((sum, ring) => sum + row(ring, pitch).n, 0);
    if (n > MOST_PLACES) throw new Error(`${say(pitch)} apart is ${n} places: more than ${MOST_PLACES}. Use a larger pitch, or fewer ${kind === "track" ? "tracks" : "pours"}`);
    for (const ring of rings) for (const p of along(ring, pitch)) places.push(p);
  };
  let gap = o.gap, tracks: typeof top.shapes = [];
  if (kind === "grid") {
    const region = polysBox(chosen.flatMap((i) => zoneLayers(db, filled[i]!).flatMap((l) => zoneFill(filled[i]!, l))));
    const a = inArea ? polysBox(inArea) : region;
    const x0 = Math.max(region.x0, a.x0), x1 = Math.min(region.x1, a.x1), y0 = Math.max(region.y0, a.y0), y1 = Math.min(region.y1, a.y1);
    const nx = Math.floor((x1 - x0) / 2 / pitch), ny = Math.floor((y1 - y0) / 2 / pitch);
    if ((2 * nx + 2) * (2 * ny + 1) > MOST_PLACES) throw new Error(`${say(pitch)} apart is ${(2 * nx + 1) * (2 * ny + 1)} places over that area: more than ${MOST_PLACES}. Use a larger pitch or a smaller area`);
    const inChosen = holds(unionAll(chosen.flatMap((i) => zoneLayers(db, filled[i]!).map((l) => zoneFill(filled[i]!, l))).filter((p) => p.length)));
    if (nx >= 0 && ny >= 0) for (let j = -ny; j <= ny; j++) for (let i = -nx; i <= nx + 1; i++) {
      const at = { x: (x0 + x1) / 2 + (i + (o.stagger && j % 2 ? -0.5 : 0)) * pitch, y: (y0 + y1) / 2 + j * pitch };
      if (at.x <= x1 && at.x >= x0 && inChosen(at, 0)) places.push({ at });
    }
  } else if (kind === "track") {
    const ids = new Set(o.tracks ?? []), nets = new Set(o.alongNets ?? []);
    if (!ids.size && !nets.size) throw new Error("A fence beside tracks needs the tracks, or the nets they are on");
    tracks = top.shapes.filter((s) => (s.geom.type === "path" || s.geom.type === "arc") && conductors.includes(s.layer) && ((s.id && ids.has(s.id)) || (s.net && nets.has(s.net))));
    if (!tracks.length) throw new Error(`No tracks ${ids.size ? `with the id${ids.size === 1 ? "" : "s"} ${[...ids].join(", ")}` : `on ${[...nets].join(", ")}`}`);
    const own = tracks.find((s) => s.net === net);
    if (own) throw new Error(`That track is on ${net} itself: a fence of ${net} vias goes beside another net's track`);
    // As near as the pours come to the track: their clearance, and a little for the fill's rounded corners.
    const least = Math.max(nr.clearance, ...tracks.map((s) => nr.clearanceTo(s.net ?? null)));
    gap = Math.round(gap ?? Math.max(least, ...mine.map((i) => zones[i]!.clearance ?? ZONE_DEFAULTS.clearance)) + mm(0.05));
    if (gap < least) throw new Error(`${say(gap)} from the track is closer than the clearance, ${say(least)}`);
    rows([...new Set(tracks.map((s) => s.layer))].flatMap((layer) => {
      const body = unionAll(items.filter((i) => i.kind === "track" && i.layer === layer && tracks.some((s) => (s.id ? s.id === i.obj : s.net === i.net))).map((i) => featurePolys(i.feature, mm(0.01))));
      return offset(body, gap! + r, mm(0.01));
    }));
  } else {
    gap = Math.round(gap ?? nr.clearance);
    if (gap < 0) throw new Error("The gap to the pour's edge can't be under 0");
    rows(chosen.flatMap((i) => zoneLayers(db, filled[i]!).flatMap((l) => pieces(zoneFill(filled[i]!, l)).flatMap((piece) => pieces(offset([piece[0]!], -(gap! + r + 2), mm(0.01))).map((p) => p[0]!)))));
  }

  const why = new Map<string, number>();
  for (const p of places) {
    let at = { x: Math.round(p.at.x), y: Math.round(p.at.y) }, no = refuse(at);
    // In a row, a little along it may fit where this place doesn't.
    if (no && p.dir) for (const k of [0.1, -0.1, 0.2, -0.2, 0.3, -0.3]) {
      const q = { x: Math.round(p.at.x + p.dir.x * k * pitch), y: Math.round(p.at.y + p.dir.y * k * pitch) };
      if (!refuse(q)) {
        (at = q), (no = undefined);
        break;
      }
    }
    if (no) why.set(no, (why.get(no) ?? 0) + 1);
    else {
      if (placed.length === MOST_VIAS) throw new Error(`${say(pitch)} apart is more than ${MOST_VIAS} vias, the most in one go: more would hold up everyone on this server while they are put on. Use a larger pitch, or do it area by area`);
      placed.push(at);
      beside.add(spot(at));
    }
  }

  const names = new Set([...(topCell(db0).stitching ?? []).map((s) => s.set), ...(topCell(db0).vias ?? []).map((v) => v.stitch)]);
  let set = old?.set ?? "";
  for (let n = 1; !set; n++) if (!names.has(`${net} ${kind === "grid" ? "stitching" : "fence"} ${n}`)) set = `${net} ${kind === "grid" ? "stitching" : "fence"} ${n}`;
  const of = kind === "track" ? tracks.flatMap((s) => (s.id ? [s.id] : [])) : o.zones?.length ? chosen.flatMap((i) => (zones[i]!.id ? [zones[i]!.id!] : [])) : [];
  const stitch: ViaStitch = { set, kind, pitch, ...(o.stagger && kind === "grid" ? { stagger: true } : {}), ...(gap !== undefined ? { gap } : {}), ...(o.underParts ? { underParts: true } : {}), ...(of.length ? { of } : {}), ...(o.area ? { area: o.area } : {}) };
  const vias: LayoutVia[] = placed.map((at) => ({ at, net, diameter, drill, from: conductors[0]!, to: conductors[conductors.length - 1]!, tented: ["top", "bottom"], details: { free: true }, stitch: set }));
  const leftOut = [...why].map(([w, n]) => ({ why: w, n })).sort((a, b) => b.n - a.n);
  const rest = leftOut.length ? ` ${leftOut.reduce((s, x) => s + x.n, 0)} places left out: ${leftOut.map((x) => `${x.n} ${x.why}`).join(", ")}.` : "";
  const text = vias.length
    ? `${vias.length} ${net} via${vias.length === 1 ? "" : "s"} (${say(diameter)}, ${say(drill)} hole) ${kind === "grid" ? `on a ${o.stagger ? "staggered " : ""}${say(pitch)} grid` : `${kind === "track" ? "beside the track" : "along the pour's edge"}, up to ${say(pitch)} apart`}, as the set "${set}"${old ? `, in place of its ${old.vias.length}` : ""}.${rest}`
    : `No vias placed${old ? `, so "${old.set}" stays as it was` : ""}.${rest || " No place there: a smaller pitch may fit."}`;
  return { ops: vias.length ? [...takeOff(db0, old ? [old] : []), { op: "add_vias", cell: db0.top, vias, set: stitch }] : [], text, made: vias.length, removed: vias.length ? (old?.vias.length ?? 0) : 0, set, net, leftOut };
}
