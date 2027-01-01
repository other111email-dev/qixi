/**
 * What the layout's selection card says (e6, D0492): the picked thing's essentials, in words, for the card built on
 * the schematic's InfoPanel (D0032, D0210). Plain code: one function from the layout and what is picked to a title and
 * a few lines, so it's tested without a browser. Ben, 2026-12-07: "when user clicks on a polygon or any other object,
 * it would open a separate card that looks like the schematic card when a schematic object is selected".
 */
import type { Project, Subject } from "@zhinu/core";
import { flatCell, geomBox, instanceBox, instanceXform, type Geom, type Instance, type Layout, type LayoutShape, poly, topCell, zoneOutline } from "@zhinu/board";

/** What is picked on the layout (the editor store's selection fields). */
export interface LayoutPick {
  /** Parts by name. */
  selected: readonly string[];
  /** Shapes by id (tracks, drawings, polygons, texts). */
  shapes: readonly string[];
  /** A footprint's texts on their own, "R1#0". */
  texts?: readonly string[];
  /** Vias by index in the top cell. */
  vias?: readonly number[];
  /** A pour (zone) by index in the top cell. */
  zone?: number;
  /** The pad clicked on the one picked part, "R1.2". */
  pad?: string;
}

export type CardKind = "part" | "pad" | "track" | "via" | "pour" | "shape" | "text" | "several" | "measurement";

export interface CardModel {
  kind: CardKind;
  title: string;
  lines: string[];
  /** The net it is on (all of them, for several), for Ask about and the card's net. */
  net?: string;
  /** The part (one picked part, or a pad's). */
  part?: string;
  /** That part is a cell's layout placed as a block (D0541). */
  block?: boolean;
  zone?: number;
  /** A kept measurement's id (e11, D0495). */
  measurement?: string;
}

export interface Units {
  name: string;
  /** Units per mm (mm: 1, µm: 1000). */
  perMm: number;
}

/** How many things are picked. */
export const pickCount = (p: LayoutPick): number => p.selected.length + p.shapes.length + (p.texts?.length ?? 0) + (p.vias?.length ?? 0) + (p.zone !== undefined ? 1 : 0);

const num = (nm: number, u: Units, digits = 3) => `${+((nm / 1e6) * u.perMm).toFixed(digits)}`;
const len = (nm: number, u: Units, digits = 3) => `${num(nm, u, digits)} ${u.name}`;
const area = (nm2: number, u: Units) => `${+((nm2 / 1e12) * u.perMm * u.perMm).toFixed(2)} ${u.name}²`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const layerName = (db: Layout, id: string) => db.technology.layers.find((l) => l.id === id)?.name ?? id;

/** A path's length along its points (nm). */
export function pathLength(points: readonly { x: number; y: number }[]): number {
  let s = 0;
  for (let i = 1; i < points.length; i++) s += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  return s;
}

/** A shape's name in words. */
export function shapeWord(sh: Pick<LayoutShape, "purpose" | "geom">): string {
  const g = sh.geom;
  if (sh.purpose === "track") return g.type === "arc" ? "Track (arc)" : "Track";
  if (sh.purpose === "outline") return "Board outline";
  if (g.type === "text") return "Text";
  if (g.type === "polygon") return g.points.length === 4 ? "Box" : "Polygon";
  if (g.type === "path") return "Line";
  return g.type === "circle" ? "Circle" : "Arc";
}

function geomLines(g: Geom, u: Units): string[] {
  switch (g.type) {
    case "path":
      return [`${len(g.width, u)} wide`, `${len(pathLength(g.points), u, 2)} long`];
    case "arc":
      return [`${len(g.width, u)} wide`];
    case "circle":
      return [`radius ${len(g.radius, u)}`, ...(g.filled ? ["filled"] : [])];
    case "polygon": {
      const a = Math.abs(poly.area([g.points.map((p) => ({ x: p.x, y: p.y }))]));
      const b = geomBox(g);
      return [`area ${area(a, u)}`, ...(b ? [`${num(b.x1 - b.x0, u)} × ${num(b.y1 - b.y0, u)} ${u.name}`] : []), ...(g.filled ? [] : ["outline only"])];
    }
    case "text":
      return [`“${g.text}”`, `${len(g.size, u)} high`];
  }
}

/** The pad of a part nearest to a point within its own size, as "R1.2" (the click on a part that picked it). */
export function padAt(db: Layout, inst: Instance, at: { x: number; y: number }): string | undefined {
  const cell = db.cells.find((c) => c.name === inst.cell);
  if (!cell?.pads?.length) return undefined;
  const t = instanceXform(inst);
  let best: { key: string; d: number } | undefined;
  for (const p of cell.pads) {
    const c = t(p.at);
    const d = Math.hypot(c.x - at.x, c.y - at.y);
    if (d <= Math.max(p.size.w, p.size.h) / 2 && (!best || d < best.d)) best = { key: `${inst.name}.${p.number}`, d };
  }
  return best?.key;
}

/** The card for what is picked; undefined when nothing is. */
export function layoutCard(db: Layout, pick: LayoutPick, u: Units = { name: "mm", perMm: 1 }): CardModel | undefined {
  const n = pickCount(pick);
  if (!n) return undefined;
  const top = topCell(db);
  const parts = top.instances.filter((i) => pick.selected.includes(i.name));
  const shapes = top.shapes.filter((s) => s.id && pick.shapes.includes(s.id));
  const vias = (pick.vias ?? []).map((k) => top.vias?.[k]).filter((v) => !!v);
  const zone = pick.zone !== undefined ? top.zones?.[pick.zone] : undefined;
  const texts = pick.texts ?? [];

  if (n > 1) {
    // Several: the count and what they have in common.
    const nets = new Set<string | null>([
      ...shapes.map((s) => s.net ?? null),
      ...vias.map((v) => v.net),
      ...(zone ? [zone.net] : []),
    ]);
    const layers = new Set<string>([...shapes.map((s) => s.layer), ...(zone ? zone.layers : [])]);
    const sides = new Set(parts.map((p) => p.pcb?.side).filter(Boolean));
    const what = [
      parts.length && plural(parts.length, "part"),
      shapes.filter((s) => s.purpose === "track").length && plural(shapes.filter((s) => s.purpose === "track").length, "track"),
      shapes.filter((s) => s.purpose !== "track").length && plural(shapes.filter((s) => s.purpose !== "track").length, "shape"),
      vias.length && plural(vias.length, "via"),
      zone && "1 pour",
      texts.length && plural(texts.length, "text"),
    ].filter(Boolean).join(", ");
    const common: string[] = [];
    const onlyNet = nets.size === 1 && !parts.length ? [...nets][0] : undefined;
    if (onlyNet) common.push(`all on net ${onlyNet}`);
    if (layers.size === 1 && !parts.length && !vias.length) common.push(`all on ${layerName(db, [...layers][0]!)}`);
    if (sides.size === 1 && parts.length && parts.length === n) common.push(`all on the ${[...sides][0]}`);
    const values = new Set(parts.map((p) => p.pcb?.value ?? ""));
    if (parts.length > 1 && parts.length === n && values.size === 1 && [...values][0]) common.push(`all ${[...values][0]}`);
    const cells = new Set(parts.map((p) => p.cell));
    if (parts.length > 1 && parts.length === n && cells.size === 1) common.push(`all ${[...cells][0]}`);
    return {
      kind: "several",
      title: `${n} selected`,
      lines: [what, ...(parts.length ? [parts.map((p) => p.name).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).join(", ")] : []), ...(common.length ? [common.join(" · ")] : ["nothing in common"])],
      ...(onlyNet ? { net: onlyNet } : {}),
    };
  }

  if (parts.length) {
    const i = parts[0]!;
    const cell = db.cells.find((c) => c.name === i.cell);
    if (pick.pad) {
      const number = pick.pad.slice(pick.pad.lastIndexOf(".") + 1);
      const k = cell?.pads?.findIndex((p) => p.number === number) ?? -1;
      const pad = k >= 0 ? cell!.pads![k]! : undefined;
      if (pad) {
        const net = i.pcb?.nets[k] ?? null;
        return {
          kind: "pad",
          title: `${i.name} pad ${pad.number}`,
          lines: [
            net ? `net ${net}` : "no net",
            `${num(pad.size.w, u)} × ${num(pad.size.h, u)} ${u.name} · ${pad.shape} · ${pad.kind === "smd" ? "SMD" : pad.kind === "tht" ? "through hole" : pad.kind === "npth" ? "hole, no copper" : pad.kind}`,
            pad.drill ? `drill ${pad.drill.w === pad.drill.h ? len(pad.drill.w, u) : `${num(pad.drill.w, u)} × ${num(pad.drill.h, u)} ${u.name}`}` : "no drill",
            ...(pad.pinFunction ? [`pin ${pad.pinFunction}`] : []),
          ],
          ...(net ? { net } : {}),
          part: i.name,
        };
      }
    }
    const b = instanceBox(db, i);
    return {
      kind: "part",
      title: i.name,
      lines: [
        i.block ? `the layout of ${i.block.name}, one block of ${plural(cell ? flatCell(db, cell.name).instances.length : 0, "part")}` : [i.pcb?.value, cell?.libId ?? i.cell].filter(Boolean).join(" · "),
        [i.pcb || i.block ? `${i.pcb?.side === "bottom" || (i.block && i.mirror) ? "bottom" : "top"} side` : i.mirror ? "mirrored" : "", `at ${num(i.at.x, u)}, ${num(i.at.y, u)} ${u.name}`, `${i.rotation ?? 0}°`].filter(Boolean).join(" · "),
        [cell?.pads ? plural(cell.pads.length, "pad") : "", b ? `${num(b.x1 - b.x0, u)} × ${num(b.y1 - b.y0, u)} ${u.name}` : "", i.locked ? "locked" : ""].filter(Boolean).join(" · "),
      ].filter(Boolean),
      part: i.name,
      ...(i.block ? { block: true } : {}),
    };
  }

  if (zone) {
    const outline = zone.outline ? Math.abs(poly.area(zoneOutline(zone))) : 0;
    const filled = zone.fills.reduce((s, f) => s + Math.abs(poly.area([f.points])), 0);
    return {
      kind: "pour",
      title: zone.keepout ? `Keep-out ${pick.zone! + 1}` : `Pour ${pick.zone! + 1}${zone.name ? ` “${zone.name}”` : ""}`,
      lines: [
        zone.keepout ? "keep-out (no copper poured)" : zone.net ? `net ${zone.net}` : "no net",
        `on ${zone.layers.map((l) => layerName(db, l)).join(", ")}`,
        [outline ? `area ${area(outline, u)}` : "", zone.clearance !== undefined && zone.clearance !== null ? `clearance ${len(zone.clearance, u)}` : ""].filter(Boolean).join(" · "),
        zone.keepout ? "" : zone.fills.length ? `filled: ${area(filled, u)} of copper` : zone.outline ? "not filled (Refill fills it)" : "fill only (imported)",
      ].filter(Boolean),
      ...(zone.net && !zone.keepout ? { net: zone.net } : {}),
      zone: pick.zone!,
    };
  }

  if (vias.length) {
    const v = vias[0]!;
    return {
      kind: "via",
      title: "Via",
      lines: [
        v.net ? `net ${v.net}` : "no net",
        `⌀ ${len(v.diameter, u)} · drill ${len(v.drill, u)}`,
        `${layerName(db, v.from)} to ${layerName(db, v.to)}${v.tented.length ? ` · tented ${v.tented.join(" and ")}` : ""}`,
        `at ${num(v.at.x, u)}, ${num(v.at.y, u)} ${u.name}`,
      ],
      ...(v.net ? { net: v.net } : {}),
    };
  }

  if (shapes.length) {
    const s = shapes[0]!;
    return {
      kind: s.purpose === "track" ? "track" : s.geom.type === "text" ? "text" : "shape",
      title: shapeWord(s),
      lines: [...(s.net ? [`net ${s.net}`] : s.purpose === "track" ? ["no net"] : []), `on ${layerName(db, s.layer)}`, ...geomLines(s.geom, u)],
      ...(s.net ? { net: s.net } : {}),
    };
  }

  const key = texts[0]!;
  const k = key.lastIndexOf("#");
  const owner = top.instances.find((i) => i.name === key.slice(0, k));
  const t = owner?.pcb?.labels[Number(key.slice(k + 1))];
  return {
    kind: "text",
    title: "Text",
    lines: [...(t?.geom.type === "text" ? [`“${t.geom.text}”`, `${len(t.geom.size, u)} high`] : []), ...(t ? [`on ${layerName(db, t.layer)}`] : []), ...(owner ? [`of ${owner.name}`] : [])],
    ...(owner ? { part: owner.name } : {}),
  };
}

/** The via under a point (nm), within its radius plus `tol`; `ok`: a layer it spans may be picked. Its index in the top cell. */
export function viaAt(db: Layout, at: { x: number; y: number }, tol = 0, ok: (layer: string) => boolean = () => true): number | undefined {
  const vias = topCell(db).vias ?? [];
  let best: { k: number; d: number } | undefined;
  vias.forEach((v, k) => {
    if (!ok(v.from) && !ok(v.to)) return;
    const d = Math.hypot(v.at.x - at.x, v.at.y - at.y);
    if (d <= v.diameter / 2 + tol && (!best || d < best.d)) best = { k, d };
  });
  return best?.k;
}

/** Distance (nm) from a point to a closed ring's edges. */
function ringDistance(ring: readonly { x: number; y: number }[], p: { x: number; y: number }): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return best;
}

/**
 * The pour a click picks (nm), on a layer that may be picked (`ok`): near its outline (within `tol`) on any such
 * layer, or anywhere inside it when it is on the `active` layer (so a ground pour over the whole board on the other
 * side doesn't take every click on empty board); the smallest when several qualify. Its index in the top cell.
 * Without `active`, inside counts on every layer.
 */
export function zoneAt(db: Layout, at: { x: number; y: number }, ok: (layer: string) => boolean = () => true, opts: { active?: string; tol?: number } = {}): number | undefined {
  const zones = topCell(db).zones ?? [];
  let best: { k: number; a: number } | undefined;
  zones.forEach((z, k) => {
    if (z.teardrop || !z.layers.some(ok)) return; // a teardrop is no pour: the pad or track under it is picked (D0551)
    const polys = z.outline && z.outline.length >= 3 ? zoneOutline(z) : z.fills.filter((f) => ok(f.layer)).map((f) => f.points.map((p) => ({ x: p.x, y: p.y })));
    if (!polys.length) return;
    const onEdge = z.outline && z.outline.length >= 3 && ringDistance(z.outline, at) <= (opts.tol ?? 0);
    const inside = (opts.active === undefined || z.layers.includes(opts.active)) && poly.pointInPolys(polys, at);
    if (!onEdge && !inside) return;
    const a = Math.abs(poly.area(polys));
    if (!best || a < best.a) best = { k, a };
  });
  return best?.k;
}

/**
 * What /why answers about with no model (review of e6, D0492): a pad → its schematic pin (else its net), a track / via /
 * pour → its net, a part or a part's text → the part, several on one net → the net; else nothing (the chat gets the chip).
 */
export function subjectOf(card: CardModel, project: Pick<Project, "sheets">): Subject | undefined {
  const sym = (ref: string | undefined) => (ref ? Object.values(project.sheets).flatMap((d) => d.symbols).find((x) => x.annotations.some((a) => a.reference === ref))?.uuid : undefined);
  if (card.kind === "pad") {
    const id = sym(card.part);
    const pin = card.title.slice(card.title.lastIndexOf(" ") + 1);
    if (id) return { type: "pin", id, pin };
  }
  if (card.kind === "part" || card.kind === "text") {
    const id = sym(card.part);
    if (id) return { type: "symbol", id };
  }
  return card.net ? { type: "net", name: card.net } : undefined;
}
