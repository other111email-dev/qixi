/**
 * How an agent's pending proposal looks on a sheet (D0041, D0162): what goes away is drawn faint
 * and dashed under everything else, with no pin numbers or fields and one "(removed)" label; what
 * is new is drawn in its normal colours on top with a soft green edge; a change shows at its new
 * place with a ghost at the old one. Before / After (held) show only one version. Plain drawing
 * and wording, no state: SchematicPanel and the board view use it.
 */
import type { Actor, Proposal, ProposalChange, SheetDoc } from "@zhinu/core";
import { libSymbolPrims, type Prim, type Scene, type Theme } from "@zhinu/render";
import { drawScene, FONT, type View } from "./draw.ts";

type Delta = ProposalChange["objects"][number];
type Pt = { x: number; y: number };
type Box = { min: Pt; max: Pt };

/** One pending change, as the card lists it. */
export interface PendingItem {
  key: string;
  agent: string;
  summary: string;
  /** Objects it touches (to highlight on hover). */
  uuids: string[];
}

export interface Pending {
  added: Set<string>;
  /** Changed objects, by id: what they were before (for the ghost at the old place and Before). */
  changed: Map<string, Delta>;
  removed: Delta[];
  /** Pending changes (agent actions), not objects. */
  count: number;
  agents: Set<string>;
  items: PendingItem[];
  /** Each touched object's latest delta, in first-touched order (for the grouped list, D0191). */
  objects: Map<string, Delta>;
}

export function pendingOf(proposals: Record<string, Proposal> | undefined): Pending {
  const out: Pending = { added: new Set(), changed: new Map(), removed: [], count: 0, agents: new Set(), items: [], objects: new Map() };
  const firstBefore = new Map<string, Delta>();
  for (const p of Object.values(proposals ?? {})) {
    for (const c of p.changes) {
      if (c.decision.status !== "pending") continue;
      out.count++;
      out.agents.add(p.agent);
      out.items.push({ key: `${p.uuid}:${c.seq}`, agent: p.agent, summary: c.summary.join(", ") || c.why || "a change", uuids: c.objects.map((o) => o.uuid) });
      for (const o of c.objects) {
        if (!firstBefore.has(o.uuid)) firstBefore.set(o.uuid, o);
        out.objects.set(o.uuid, o);
        if (o.after === null) out.removed.push(o);
        else if (o.before === null) out.added.add(o.uuid);
        else out.changed.set(o.uuid, o);
      }
    }
  }
  // Added then changed is still just added; changed several times: the ghost is where it was first.
  for (const id of out.added) out.changed.delete(id);
  for (const [id, o] of out.changed) {
    const first = firstBefore.get(id);
    if (first && first !== o && first.before !== null) out.changed.set(id, { ...o, before: first.before });
  }
  // Removed after being added in the same proposal: never there before, nothing to show.
  for (const o of out.removed) out.added.delete(o.uuid), out.changed.delete(o.uuid);
  out.removed = out.removed.filter((o) => firstBefore.get(o.uuid)?.before !== null);
  return out;
}

/** "8 changes: 10 added, 2 changed, 1 removed" (the numbers after the colon count parts, wires and labels). */
export function countsText(p: Pick<Pending, "count" | "added" | "changed" | "removed">): string {
  const parts = [[p.added.size, "added"], [p.changed.size, "changed"], [p.removed.length, "removed"]].filter(([n]) => n).map(([n, w]) => `${n} ${w}`);
  return `${p.count} change${p.count === 1 ? "" : "s"}${parts.length ? `: ${parts.join(", ")}` : ""}`;
}

/** One line of the grouped list: one object (D0191). */
export interface ChangeLine {
  key: string;
  /** "+" added, "~" changed, "−" removed. */
  mark: "+" | "~" | "−";
  /** Short: "BAT1 Battery", "VIN", "(10, 20)→(30, 20)". */
  text: string;
  /** On hover: the library id, the label's kind. */
  title?: string;
  uuids: string[];
}
export interface ChangeGroup {
  key: string;
  /** "Parts", "Wires", … */
  name: string;
  lines: ChangeLine[];
  uuids: string[];
}

const KINDS: [Delta["kind"], string, string, string][] = [
  ["symbol", "Parts", "part", "parts"],
  ["wire", "Wires", "wire", "wires"],
  ["label", "Labels", "label", "labels"],
  ["bus", "Buses", "bus", "buses"],
  ["busEntry", "Bus entries", "bus entry", "bus entries"],
  ["sheet", "Sheets", "sheet", "sheets"],
];
const fmt = (n: number) => String(Math.round(n * 100) / 100);
const pt = (p: Pt | undefined) => (p ? `(${fmt(p.x)}, ${fmt(p.y)})` : "");

/**
 * A big proposal (one change touching many objects, or many objects in all) is listed by kind,
 * one short line per object; a few small changes keep one line per change as before (D0191).
 */
export function isBig(p: Pick<Pending, "objects" | "items">): boolean {
  return p.objects.size > 8 || p.items.some((i) => i.uuids.length > 3);
}

/** What one object is, in a few words. */
function lineOf(o: Delta, mark: ChangeLine["mark"]): ChangeLine {
  const v = ((mark === "−" ? o.before : o.after) ?? o.before ?? {}) as Before & { kind?: string; name?: string; file?: string; uuid?: string };
  let text = "", title: string | undefined;
  if (o.kind === "symbol") {
    const ref = v.annotations?.[0]?.reference ?? v.fields?.["Reference"] ?? "part";
    const value = v.fields?.["Value"];
    text = value && value !== ref ? `${ref} ${value}` : ref;
    title = v.libId;
  } else if (o.kind === "label") {
    text = v.text ?? "label";
    title = v.kind ? `${v.kind} label` : undefined;
  } else if (o.kind === "sheet") {
    text = v.name ?? "sheet";
    title = v.file;
  } else if (v.a && v.b) text = `${pt(v.a)}→${pt(v.b)}`;
  else text = pt(v.at) || o.kind;
  return { key: `o:${o.uuid}`, mark, text, ...(title ? { title } : {}), uuids: [o.uuid] };
}

/** The pending objects by kind (Parts · Wires · Labels …), parts in designator order. */
export function changeGroups(p: Pick<Pending, "objects" | "added" | "changed" | "removed">): ChangeGroup[] {
  const removed = new Set(p.removed.map((o) => o.uuid));
  const by = new Map<string, ChangeLine[]>();
  for (const [id, o] of p.objects) {
    const mark = p.added.has(id) ? "+" : p.changed.has(id) ? "~" : removed.has(id) ? "−" : undefined;
    if (!mark) continue;
    const list = by.get(o.kind) ?? [];
    list.push(lineOf(mark === "−" ? p.removed.find((r) => r.uuid === id)! : o, mark));
    by.set(o.kind, list);
  }
  const out: ChangeGroup[] = [];
  for (const [kind, name] of KINDS) {
    const lines = by.get(kind);
    if (!lines?.length) continue;
    if (kind === "symbol") lines.sort((a, b) => a.text.localeCompare(b.text, undefined, { numeric: true }));
    out.push({ key: `g:${kind}`, name, lines, uuids: lines.flatMap((l) => l.uuids) });
  }
  return out;
}

/** "140 parts, 212 wires"; with changes or removals too: "added 3 parts · 2 changed · 1 removed" (D0191). */
export function kindCountsText(p: Pick<Pending, "objects" | "added" | "changed" | "removed">): string {
  const counts = (ids: Iterable<string>) => {
    const n = new Map<string, number>();
    for (const id of ids) {
      const k = p.objects.get(id)?.kind;
      if (k) n.set(k, (n.get(k) ?? 0) + 1);
    }
    return KINDS.filter(([k]) => n.get(k)).map(([k, , one, many]) => `${n.get(k)} ${n.get(k) === 1 ? one : many}`).join(", ");
  };
  const added = counts(p.added);
  const rest = [[p.changed.size, "changed"], [p.removed.length, "removed"]].filter(([n]) => n).map(([n, w]) => `${n} ${w}`);
  if (!rest.length) return added || "no changes";
  return [added && `added ${added}`, ...rest].filter(Boolean).join(" · ");
}

/**
 * A readable name for an agent instead of its session id (Ben, 2026-11-21: "claude-code-ee2dafe1"):
 * the chat's agent is "Claude (chat)" (or its model, for other models); others go by their model,
 * or by the client's name when the model isn't known ("Claude Code").
 */
export function agentName(id: string, actor?: Actor): string {
  if (actor?.kind === "agent") {
    const known = actor.model && actor.model !== "unknown";
    const name = /^claude/i.test(actor.model) ? "Claude" : known ? actor.model : undefined;
    if (/(Qixi|Zhinü) chat/.test(actor.provider)) return `${name ?? "Agent"} (chat)`;
    if (known) return actor.model;
  }
  const client = id.replace(/-[0-9a-f]{8}$/, "");
  if (client === "claude-code") return "Claude Code";
  if (client === "chat") return "Agent (chat)";
  return client;
}

/** Agents of a design by id, from its provenance (a proposal only keeps the id). */
export function agentActors(provenance: Record<string, { createdBy: Actor; modifiedBy?: Actor | undefined }> | undefined): Map<string, Actor> {
  const out = new Map<string, Actor>();
  for (const r of Object.values(provenance ?? {})) for (const a of [r.createdBy, r.modifiedBy]) if (a?.kind === "agent" && !out.has(a.id)) out.set(a.id, a);
  return out;
}

/** The names of the agents, each once: two Claude Code chats are one "Claude (chat)". */
export function agentNames(ids: Iterable<string>, actors: Map<string, Actor>): string {
  return [...new Set([...ids].map((id) => agentName(id, actors.get(id))))].join(", ");
}

type Before = { a?: Pt; b?: Pt; at?: Pt; text?: string; libId?: string; rotation?: 0 | 90 | 180 | 270; mirror?: "x" | "y" | null; unit?: number; annotations?: { reference: string }[]; fields?: Record<string, string> };

/** What an object looked like in a state (its before or after value), as primitives; text left out unless `text`. */
export function deltaPrims(o: Delta, value: unknown, doc: SheetDoc | undefined, text: boolean): Prim[] {
  const b = value as Before | null;
  if (!b) return [];
  const ref = { kind: o.kind === "symbol" ? "symbol" : o.kind === "label" ? "label" : "wire", id: o.uuid } as const;
  if ((o.kind === "wire" || o.kind === "bus" || o.kind === "busEntry") && b.a && b.b) return [{ t: "line", pts: [b.a, b.b], width: o.kind === "bus" ? 0.3 : 0.15, role: o.kind === "bus" ? "bus" : "wire", ref }];
  if (o.kind === "label" && b.at) return text ? [{ t: "text", at: b.at, text: b.text ?? "", size: 1.27, angle: 0, h: "left", v: "bottom", bold: false, italic: false, role: "label", ref }] : [];
  if (o.kind === "symbol" && b.at && b.libId && doc?.libSymbols[b.libId]) {
    const prims = libSymbolPrims(doc.libSymbols[b.libId]!, b.at, b.rotation ?? 0, b.mirror ?? null, b.unit ?? 1).map((p) => ({ ...p, ref }) as Prim);
    return text ? prims : prims.filter((p) => p.t !== "text").map((p) => ("fill" in p ? { ...p, fill: undefined } : p) as Prim);
  }
  return [];
}

/** A ghost: lines only, faint, dashed, one colour (no fills, no text). */
export function drawGhost(ctx: CanvasRenderingContext2D, prims: Prim[], v: View, color: string, alpha: number): void {
  const X = (p: Pt) => ({ x: p.x * v.scale + v.ox, y: p.y * v.scale + v.oy });
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const p of prims) {
    // Thinner than the real thing, dashes in step with the line, so it reads as "was here" at any zoom.
    const w = Math.max(1.2, ("width" in p ? p.width : 0.15) * v.scale * 0.6);
    ctx.lineWidth = w;
    ctx.setLineDash([Math.max(5, w * 2.5), Math.max(4, w * 2)]);
    ctx.beginPath();
    if (p.t === "line" || p.t === "bezier") {
      if (p.pts.length < 2) continue;
      const q = p.pts.map(X);
      ctx.moveTo(q[0]!.x, q[0]!.y);
      if (p.t === "bezier" && q.length === 4) ctx.bezierCurveTo(q[1]!.x, q[1]!.y, q[2]!.x, q[2]!.y, q[3]!.x, q[3]!.y);
      else for (const r of q.slice(1)) ctx.lineTo(r.x, r.y);
      if (p.t === "line" && p.closed) ctx.closePath();
    } else if (p.t === "circle") {
      const c = X(p.c);
      ctx.arc(c.x, c.y, p.r * v.scale, 0, Math.PI * 2);
    } else if (p.t === "arc") {
      const c = X(p.c);
      ctx.arc(c.x, c.y, p.r * v.scale, p.a0, p.a1, p.ccw);
    } else continue;
    ctx.stroke();
  }
  ctx.restore();
}

export function boxOf(prims: Prim[]): Box | undefined {
  let b: Box | undefined;
  const grow = (x: number, y: number) => {
    if (!b) b = { min: { x, y }, max: { x, y } };
    else (b.min.x = Math.min(b.min.x, x)), (b.min.y = Math.min(b.min.y, y)), (b.max.x = Math.max(b.max.x, x)), (b.max.y = Math.max(b.max.y, y));
  };
  for (const p of prims) {
    if (p.t === "line" || p.t === "bezier") for (const q of p.pts) grow(q.x, q.y);
    else if (p.t === "circle" || p.t === "arc") grow(p.c.x - p.r, p.c.y - p.r), grow(p.c.x + p.r, p.c.y + p.r);
    else grow(p.at.x, p.at.y);
  }
  return b;
}

/** The one small label of a removed thing: "J7 (removed)", above its ghost. */
export function drawRemovedLabel(ctx: CanvasRenderingContext2D, o: Delta, box: Box, v: View, color: string): void {
  const b = o.before as Before;
  const name = o.kind === "symbol" ? (b.annotations?.[0]?.reference ?? b.fields?.["Reference"] ?? "part") : o.kind === "label" ? (b.text ?? "label") : undefined;
  if (!name) return;
  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = color;
  ctx.font = `11px ${FONT}`;
  ctx.textBaseline = "bottom";
  ctx.fillText(`${name} (removed)`, box.min.x * v.scale + v.ox, box.min.y * v.scale + v.oy - 3);
  ctx.restore();
}

/** A soft coloured edge round something new or changed (drawn under it, so it shows as a glow round its normal colours). */
export function drawSoftEdge(ctx: CanvasRenderingContext2D, box: Box, v: View, color: string, strong = false): void {
  const pad = Math.min(Math.max(4, 0.8 * v.scale), 12);
  const x = box.min.x * v.scale + v.ox - pad, y = box.min.y * v.scale + v.oy - pad;
  const w = (box.max.x - box.min.x) * v.scale + pad * 2, h = (box.max.y - box.min.y) * v.scale + pad * 2;
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = strong ? 14 : 8;
  ctx.fillStyle = color;
  ctx.globalAlpha = strong ? 0.22 : 0.1;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(pad * 1.5, w / 2, h / 2));
  ctx.fill();
  ctx.globalAlpha = strong ? 0.9 : 0.5;
  ctx.strokeStyle = color;
  ctx.lineWidth = strong ? 2.5 : 1.5;
  ctx.stroke();
  ctx.restore();
}

export type Compare = "before" | "after" | undefined;

export interface DiffColors {
  added: string;
  changed: string;
  removed: string;
}

/** Whether a changed object really moved (else its ghost would sit right under it). */
function moved(o: Delta): boolean {
  const a = o.before as Before, b = o.after as Before;
  return JSON.stringify([a?.at, a?.a, a?.b, a?.rotation, a?.mirror]) !== JSON.stringify([b?.at, b?.a, b?.b, b?.rotation, b?.mirror]);
}

/**
 * Under the sheet: the proposal's ghosts and edges. `boxes` are the scene's object boxes (sheet mm);
 * `hot` the objects of the change hovered on the card. Before: the old version in its normal colours
 * (the scene is drawn without the new things); After: nothing.
 */
export function drawPendingUnder(ctx: CanvasRenderingContext2D, v: View, opts: { pending: Pending; scene: Scene; doc: SheetDoc | undefined; boxes: Map<string, Box>; colors: DiffColors; theme: Theme; compare: Compare; hot: Set<string> }): void {
  const { pending, scene, doc, boxes, colors, compare, hot } = opts;
  if (compare === "after") return;
  const here = (o: Delta) => o.sheet === scene.file;
  if (compare === "before") {
    const old = [...pending.removed, ...pending.changed.values()].filter(here).flatMap((o) => deltaPrims(o, o.before, doc, true));
    if (old.length) drawScene(ctx, { ...scene, prims: old }, v, opts.theme);
    return;
  }
  for (const o of pending.removed) {
    if (!here(o)) continue;
    const prims = deltaPrims(o, o.before, doc, false);
    const box = boxOf(prims);
    if (hot.has(o.uuid) && box) drawSoftEdge(ctx, box, v, colors.removed, true);
    drawGhost(ctx, prims, v, colors.removed, hot.has(o.uuid) ? 0.9 : 0.4);
    if (box) drawRemovedLabel(ctx, o, box, v, colors.removed);
  }
  for (const o of pending.changed.values()) {
    if (!here(o) || !moved(o)) continue;
    drawGhost(ctx, deltaPrims(o, o.before, doc, false), v, colors.changed, hot.has(o.uuid) ? 0.8 : 0.35);
  }
  for (const id of pending.added) {
    const b = boxes.get(id);
    if (b) drawSoftEdge(ctx, b, v, colors.added, hot.has(id));
  }
  for (const id of pending.changed.keys()) {
    const b = boxes.get(id);
    if (b) drawSoftEdge(ctx, b, v, colors.changed, hot.has(id));
  }
}
