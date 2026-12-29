/**
 * Kept layout measurements (batch 28 e11, D0495): `layout.measure`, `layout.measure.get`, `layout.measure.keep` and
 * `layout.measure.remove`, which the Measure tool, the Measurements group in the Workspace tree and the agent's
 * `measure_layout` tool all call (D0004).
 *
 * Stored as Niulang keeps its own (Niulang D0102, D0123; Qixi Q0012): nodes `kind: "measurement"` in the layout view's
 * knowledge, `views/layout/knowledge/knowledge.jsonl`, each with provenance (`prov`: who, for whom, when; an agent's
 * `origin: ai`). Not layout edits: they don't change the board, so they aren't on the layout's undo stack and are
 * allowed in view only (e3); an agent's is kept at once (no proposal), marked as the agent's. Each end is kept against
 * what it snapped to (`@zhinu/board` measure.ts), so every read re-measures it against the layout now.
 */
import { dirname, join } from "node:path";
import { type Layout, LAYOUT_MEASUREMENT_SCHEMA_VERSION, type LayoutMeasurement, type LayoutMeasurementNode, liveMeasurements, measureBetween, type MeasureAnchor, resolveAnchor, angleAt, topCell } from "@zhinu/board";
import type { Actor, Methods } from "@zhinu/core";
import { KNOWLEDGE_DIR, type KnowledgeNode } from "@zhinu/kb";
import { readKnowledgeDir, updateKnowledgeDir } from "@zhinu/kb-host";
import { isSchematicView, layoutDirOf } from "./cell-views.ts";

export interface MeasureEnv {
  /** The open cell's folder (its schematic view or the old design folder); undefined without a knowledge base. */
  folder(): string | undefined;
  layout(): Layout | undefined;
  /** Windows read the list again (`layoutMeasure` event). */
  changed(by: string): void;
}

/**
 * Where kept layout measurements are: the cell's knowledge (Qixi Q0037, kbSchemaVersion 19; was the layout view's), its
 * notes.jsonl since kbSchemaVersion 20 (Qixi Q0042: a measurement is a note's kind).
 */
export const measureFileOf = (designDir: string) => (isSchematicView(designDir) ? join(dirname(dirname(designDir)), KNOWLEDGE_DIR, "notes.jsonl") : join(layoutDirOf(designDir), KNOWLEDGE_DIR, "notes.jsonl"));

const who = (a: Actor) => (a.kind === "human" ? a.id : a.model);

/** The knowledge folder's records (every file by kind; the old knowledge.jsonl until v20 splits it). */
function readFile(path: string): KnowledgeNode[] {
  return readKnowledgeDir(dirname(path)).nodes;
}

/**
 * A layout measurement among the cell's knowledge (Qixi Q0037: one file per cell, Niulang's 3D measurements beside):
 * marked `view: "layout"`; one kept before kbSchemaVersion 19 and not migrated yet by its shape (two-end `uses`, no
 * `type` / `value`, which Niulang's carry).
 */
export function isLayoutMeasure(n: KnowledgeNode | Record<string, unknown>): boolean {
  const x = n as Record<string, unknown>;
  if (x.kind !== "measurement") return false;
  if (x.view !== undefined) return x.view === "layout";
  const u = x.uses as Record<string, unknown> | undefined;
  // Niulang's have a `type` (distance, angle…) and a `value`; the layout's neither.
  return x.type === undefined && x.value === undefined && !!u && typeof u === "object" && !Array.isArray(u) && "a" in u && "b" in u;
}

/** The measurement nodes, oldest first. A node of a newer format is refused, not misread (D0013). */
export function readMeasureNodes(designDir: string): (LayoutMeasurementNode & { prov?: Record<string, unknown> })[] {
  const nodes = readFile(measureFileOf(designDir)).filter(isLayoutMeasure) as unknown as (LayoutMeasurementNode & { prov?: Record<string, unknown> })[];
  for (const n of nodes) {
    if ((n.schemaVersion ?? 1) > LAYOUT_MEASUREMENT_SCHEMA_VERSION) throw new Error(`Measurement ${n.id} is format v${n.schemaVersion}; this Zhinü reads up to v${LAYOUT_MEASUREMENT_SCHEMA_VERSION}. Please update.`);
  }
  return nodes.sort((a, b) => String(a.prov?.at ?? "").localeCompare(String(b.prov?.at ?? "")) || a.id.localeCompare(b.id));
}

function writeMeasureNodes(designDir: string, nodes: readonly Record<string, unknown>[]) {
  // Through the engine (Qixi Q0042): each kind in its file, each changed record in the folder's history.
  updateKnowledgeDir(dirname(measureFileOf(designDir)), (all) => [...all.filter((n) => !isLayoutMeasure(n)), ...(nodes as KnowledgeNode[])]);
}

/**
 * Where an agent (or the CLI) names a point: an anchor as the tool gives it, "R1.2" (a pad's centre), "R1" (the part's
 * origin), "via:<id>", or "x,y" in the layout's unit (mm on a board, µm on a chip), which is a free point.
 */
export type MeasurePointInput = MeasureAnchor | string;

export function anchorOf(db: Layout, p: MeasurePointInput): MeasureAnchor {
  if (typeof p !== "string") return p;
  const s = p.trim();
  const perNm = db.technology.kind === "pcb" ? 1e6 : 1e3;
  const xy = /^\(?\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)?$/.exec(s);
  if (xy) return { on: "point", at: { x: Math.round(Number(xy[1]) * perNm), y: Math.round(Number(xy[2]) * perNm) } };
  const via = /^via:(.+)$/.exec(s);
  if (via) return { on: "via", id: via[1]! };
  const parts = topCell(db).instances;
  const pad = /^([^.\s]+)\.(.+)$/.exec(s);
  if (pad && parts.some((i) => i.name === pad[1])) return { on: "pad", part: pad[1]!, pad: pad[2]! };
  if (parts.some((i) => i.name === s)) return { on: "part", part: s, local: { x: 0, y: 0 }, what: "origin" };
  throw new Error(`"${p}" isn't a point here: use a pad (R1.2), a part (R1), via:<id> or x,y in ${db.technology.kind === "pcb" ? "mm" : "µm"}`);
}

type H<M extends keyof Methods> = (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"];

export function layoutMeasureHandlers(env: MeasureEnv): { [M in "layout.measure" | "layout.measure.get" | "layout.measure.keep" | "layout.measure.remove"]: H<M> } {
  const db = () => {
    const l = env.layout();
    if (!l) throw new Error("This cell has no layout to measure: start one (layout_start) first");
    return l;
  };
  const folder = () => {
    const f = env.folder();
    if (!f) throw new Error("This cell has no folder to keep measurements in (no knowledge base)");
    return f;
  };
  const unitOf = (l: Layout) => (l.technology.kind === "pcb" ? "mm" as const : "µm" as const);
  const list = (): LayoutMeasurement[] => {
    const f = env.folder(), l = env.layout();
    if (!f || !l) return [];
    return liveMeasurements(l, readMeasureNodes(f), (n) => {
      const p = (n as { prov?: Record<string, unknown> }).prov ?? {};
      return { ...(typeof p.by === "string" ? { by: p.by } : {}), ...(p.origin === "ai" || p.origin === "human" ? { origin: p.origin } : {}), ...(typeof p.at === "string" ? { at: p.at } : {}) };
    });
  };
  return {
    "layout.measure": ({ a, b, c }) => {
      const l = db();
      const ra = resolveAnchor(l, anchorOf(l, a)), rb = resolveAnchor(l, anchorOf(l, b));
      const rc = c ? resolveAnchor(l, anchorOf(l, c)) : undefined;
      return { from: ra.at, to: rb.at, ...(rc ? { third: rc.at, angle: angleAt(ra.at, rb.at, rc.at) } : {}), between: [ra.words, rb.words, ...(rc ? [rc.words] : [])], numbers: measureBetween(ra.at, rb.at), unit: unitOf(l) };
    },
    "layout.measure.get": () => ({ measurements: list(), unit: env.layout() ? unitOf(env.layout()!) : "mm" }),
    "layout.measure.keep": ({ a, b, c, label }, { actor }) => {
      const l = db(), dir = folder();
      const uses = { a: anchorOf(l, a), b: anchorOf(l, b), ...(c ? { c: anchorOf(l, c) } : {}) };
      const ra = resolveAnchor(l, uses.a), rb = resolveAnchor(l, uses.b), rc = uses.c ? resolveAnchor(l, uses.c) : undefined;
      for (const r of [ra, rb, rc]) if (r?.lost) throw new Error(`Can't keep it: ${r.lost}`);
      const nodes = readMeasureNodes(dir);
      const n = Math.max(0, ...nodes.map((x) => Number(/^Measurement (\d+)$/.exec(x.name)?.[1] ?? 0))) + 1;
      const at = new Date().toISOString();
      const id = `measure-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const node = {
        id, kind: "measurement", view: "layout", schemaVersion: LAYOUT_MEASUREMENT_SCHEMA_VERSION, name: label?.trim() || `Measurement ${n}`, uses, from: ra.at, to: rb.at, ...(rc ? { third: rc.at } : {}),
        ...(label?.trim() ? { label: label.trim() } : {}),
        prov: { by: who(actor), origin: actor.kind === "human" ? "human" : "ai", at, ...(actor.kind === "agent" ? { provider: actor.provider, ...(actor.onBehalfOf ? { for: actor.onBehalfOf } : {}) } : {}) },
      };
      writeMeasureNodes(dir, [...nodes, node]);
      env.changed(who(actor));
      const kept = list().find((m) => m.id === id)!;
      return { measurement: kept, unit: unitOf(l) };
    },
    "layout.measure.remove": ({ ids, all }, { actor }) => {
      const dir = folder();
      const nodes = readMeasureNodes(dir);
      const gone = all ? nodes : nodes.filter((x) => ids?.includes(x.id));
      if (!all && ids?.length && gone.length !== ids.length) throw new Error(`No measurement ${ids.filter((i) => !nodes.some((x) => x.id === i)).join(", ")} on this layout`);
      // An agent takes back only its own (as a person's waiver, drc-host.ts): a person's measurement stays.
      const theirs = actor.kind === "agent" ? gone.filter((x) => x.prov?.origin !== "ai") : [];
      if (theirs.length && !all) throw new Error(`${theirs.map((x) => x.name).join(", ")} ${theirs.length === 1 ? "was" : "were"} kept by a person; only a person removes ${theirs.length === 1 ? "it" : "them"}`);
      const drop = new Set(gone.filter((x) => !theirs.includes(x)).map((x) => x.id));
      if (drop.size) {
        writeMeasureNodes(dir, nodes.filter((x) => !drop.has(x.id)));
        env.changed(who(actor));
      }
      return { removed: drop.size, measurements: list() };
    },
  };
}
