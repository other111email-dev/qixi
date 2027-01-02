/**
 * What "Ask about this" is about at a spot on the schematic (D0165): a mark
 * drawn there (an agent's highlight, a probe, ink, an ERC marker…), else a
 * pending proposal's part, else a pin, part, wire or label (its net). Plain
 * code, sheet millimetres.
 */
import { type Anchor, describeInk, type NetlistResult, type Overlay, type Project, type Proposal } from "@zhinu/core";
import { type Scene, textWidth } from "@zhinu/render";
import type { ChatRef, RefKind } from "./ask-about.tsx";
import { refLabel } from "./ask-about.tsx";
import { powerNet } from "./net-highlight.ts";
import type { DrawOverlay } from "./overlays.ts";

type Pt = { x: number; y: number };
type Boxes = Map<string, { min: Pt; max: Pt; kind: string }>;

const segDist = (p: Pt, a: Pt, b: Pt) => {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};

/** A chip for one overlay item as the schematic shows it (also the note cards, by their id). */
export function refOfItem(it: DrawOverlay, project: Project, netlist: Pick<NetlistResult, "itemNets"> | undefined, sheetPath: string): ChatRef | undefined {
  const id = it.id;
  if (!id) return undefined;
  const text = it.overlay.text ?? it.overlay.label ?? "";
  const by = it.tag;
  if (id.startsWith("erc:")) {
    const p = it.at.points[0];
    return { id, kind: "ERC", label: refLabel("ERC", text), text, by: "Zhinü's electrical check (plain code)", ...(p ? { anchor: { type: "point", at: p, path: sheetPath } } : {}) };
  }
  if (id.startsWith("comment:")) {
    const c = project.comments?.[id.slice(8)];
    return { id: id.slice(8), kind: "comment", label: refLabel("comment", c?.text ?? text), text, ...(by ? { by } : {}), ...(c?.anchor ? { anchor: c.anchor } : {}) };
  }
  if (id.startsWith("stale:") || id.startsWith("stale-block:")) return { id, kind: "out of date", label: refLabel("out of date", by ?? text), text, ...(by ? { by: "Zhinü (plain code)" } : {}) };
  const o = project.overlays[id] as Overlay | undefined;
  if (!o) return undefined;
  const agent = by?.startsWith("AI");
  const kind: RefKind = o.kind === "probe" ? "probe" : o.kind === "ink" ? (agent ? "agent ink" : "ink") : o.text ? (agent ? "agent note" : "note") : agent ? "agent highlight" : "note";
  const words = o.kind === "ink" && o.ink ? describeInk(project, o, netlist ?? { itemNets: new Map() }).text : [o.label, o.text].filter(Boolean).join(": ") || o.kind;
  return { id, kind, label: refLabel(kind, words || o.kind), text: words || o.kind, anchor: o.anchor, ...(by ? { by } : {}) };
}

/** Is the point on this overlay item (its box, segments or points, with a little slack)? Smaller = more specific. */
function hitSize(it: DrawOverlay, p: Pt, slack: number, project: Project, sheetPath: string): number | undefined {
  const o = it.id ? (project.overlays[it.id] as Overlay | undefined) : undefined;
  if (o?.kind === "ink" && o.ink) {
    if (o.ink.space.type !== "sheet" || o.ink.space.path !== sheetPath) return undefined;
    let best = Infinity;
    for (const s of o.ink.strokes) {
      const pts = s.points;
      if (pts.length === 1) best = Math.min(best, Math.hypot(p.x - pts[0]!.x, p.y - pts[0]!.y));
      for (let i = 1; i < pts.length; i++) best = Math.min(best, segDist(p, pts[i - 1]!, pts[i]!));
      // Written words (Draw's Text): anywhere on them, not only their first point (Make it a sheet note, Q0028).
      if (s.shape === "text" && s.text && pts.length === 1) {
        const size = s.size ?? 1.27, lines = s.text.split("\n");
        const w = Math.max(...lines.map((l) => textWidth(l, size))), h = size * 1.6 * lines.length;
        const a = pts[0]!;
        if (p.x >= a.x && p.x <= a.x + w && p.y >= a.y && p.y <= a.y + h) best = Math.min(best, slack);
      }
      if ((s.shape === "rect" || s.shape === "ellipse") && pts.length === 2) {
        const [a, b] = pts as [Pt, Pt];
        if (p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y)) best = Math.min(best, slack);
      }
    }
    return best <= slack + 1 ? 0.5 + best : undefined;
  }
  let best: number | undefined;
  for (const q of it.at.points) if (Math.hypot(p.x - q.x, p.y - q.y) <= slack + 0.5) best = Math.min(best ?? Infinity, 0.2);
  for (const [a, b] of it.at.segments) if (segDist(p, a, b) <= slack) best = Math.min(best ?? Infinity, 1);
  const b = it.at.box;
  if (b && p.x >= b.min.x - slack && p.x <= b.max.x + slack && p.y >= b.min.y - slack && p.y <= b.max.y + slack) best = Math.min(best ?? Infinity, 2 + (b.max.x - b.min.x) * (b.max.y - b.min.y));
  return best;
}

export interface AskContext {
  project: Project;
  scene: Scene;
  boxes: Boxes;
  netlist: NetlistResult | undefined;
  items: DrawOverlay[];
  /** Mm of slack at the zoom shown. */
  slack: number;
}

const refOf = (project: Project, scene: Scene, uuid: string) => project.sheets[scene.file]?.symbols.find((s) => s.uuid === uuid)?.annotations.find((a) => a.path === scene.path)?.reference;

/** The pending proposal that adds, changes or removes this object, if any. */
function proposalOf(project: Project, uuid: string): { p: Proposal; summary: string } | undefined {
  for (const p of Object.values(project.proposals ?? {}) as Proposal[])
    for (const c of p.changes) if (c.decision.status === "pending" && c.objects.some((o) => o.uuid === uuid)) return { p, summary: c.summary.join("; ") || p.title };
  return undefined;
}

/**
 * What a right-click at `p` is about: the mark there (if any) and the design object under it (if any),
 * so a highlight on R4 offers both "Ask about this" and "Ask about R4".
 */
export function askTargetsAt(p: Pt, x: AskContext): ChatRef[] {
  const mark = markAt(p, x);
  const object = objectAt(p, x);
  return [...(mark ? [mark] : []), ...(object ? [object] : [])];
}

function markAt(p: Pt, x: AskContext): ChatRef | undefined {
  const { project, scene, netlist, slack } = x;
  let mark: { it: DrawOverlay; size: number } | undefined;
  for (const it of x.items) {
    const size = hitSize(it, p, slack, project, scene.path);
    if (size !== undefined && (!mark || size < mark.size)) mark = { it, size };
  }
  return mark ? refOfItem(mark.it, project, netlist, scene.path) : undefined;
}

/** A pending proposal's object, a pin, a part, or a wire or label (its net) under the point. */
function objectAt(p: Pt, x: AskContext): ChatRef | undefined {
  const { project, scene, boxes, netlist, slack } = x;
  // A pin end.
  for (const q of scene.prims) {
    if (q.t !== "line" || q.role !== "pin" || !q.ref || q.ref.pin === undefined) continue;
    const end = q.pts[0]!;
    if (segDist(p, q.pts[0]!, q.pts[1]!) > slack * 0.6 && Math.hypot(p.x - end.x, p.y - end.y) > slack) continue;
    const ref = refOf(project, scene, q.ref.id);
    if (!ref || ref.startsWith("#")) continue;
    const net = netlist?.itemNets.get(`${scene.path}|${q.ref.id}|${q.ref.pin}`);
    const name = `${ref}.${q.ref.pin}`;
    return { id: `${q.ref.id}:${q.ref.pin}`, kind: "pin", label: refLabel("pin", name), text: `${name}${net ? ` on net ${net}` : ""}`, anchor: { type: "pin", id: q.ref.id, pin: q.ref.pin, path: scene.path } };
  }
  // What is right under the pointer first, the smallest of it; then what is near, the nearest. Zoomed out, `slack` is
  // many mm: a ground beside a wire must not take the press that is on the wire.
  const near: { id: string; kind: string; on: boolean; d: number; area: number }[] = [];
  for (const [id, b] of boxes) {
    const d = Math.hypot(Math.max(b.min.x - p.x, 0, p.x - b.max.x), Math.max(b.min.y - p.y, 0, p.y - b.max.y));
    if (d <= slack) near.push({ id, kind: b.kind, on: d <= slack / 3, d, area: (b.max.x - b.min.x + slack) * (b.max.y - b.min.y + slack) });
  }
  near.sort((a, b) => Number(b.on) - Number(a.on) || (a.on ? 0 : a.d - b.d) || a.area - b.area);
  // One that has nothing to ask about (a junction, a frame) doesn't hide the next.
  for (const b of near) {
    const prop = proposalOf(project, b.id);
    if (prop) {
      const who = project.provenance[prop.p.uuid]?.createdBy;
      return { id: prop.p.uuid, kind: "proposal", label: refLabel("proposal", prop.p.title), text: `${prop.p.title}: ${prop.summary}`, by: who?.kind === "agent" ? `AI · ${who.model}` : prop.p.agent, anchor: { type: b.kind === "symbol" ? "symbol" : b.kind === "label" ? "label" : "wire", id: b.id, path: scene.path } as Anchor };
    }
    if (b.kind === "symbol") {
      const ref = refOf(project, scene, b.id);
      const sym = project.sheets[scene.file]?.symbols.find((s) => s.uuid === b.id);
      if (ref && !ref.startsWith("#")) return { id: b.id, kind: "part", label: ref, text: `${ref}${sym?.fields.Value ? ` (${sym.fields.Value})` : ""}${sym ? `, ${sym.libId}` : ""}`, anchor: { type: "symbol", id: b.id, path: scene.path } };
      // A ground or a supply: its net.
      const net = netlist && powerNet(project.sheets[scene.file], scene.path, b.id, netlist.itemNets);
      if (net) return { id: net, kind: "net", label: refLabel("net", net), text: `net ${net} (the power symbol right-clicked)`, anchor: { type: "net", name: net } };
    }
    if (b.kind === "wire" || b.kind === "label") {
      const net = netlist?.itemNets.get(`${scene.path}|${b.id}`);
      if (net) return { id: net, kind: "net", label: refLabel("net", net), text: `net ${net} (the ${b.kind} right-clicked)`, anchor: { type: "net", name: net } };
      return { id: b.id, kind: "wire", label: refLabel("wire", b.id.slice(0, 8)), text: `an unconnected ${b.kind}`, anchor: { type: b.kind, id: b.id, path: scene.path } as Anchor };
    }
  }
  return undefined;
}
