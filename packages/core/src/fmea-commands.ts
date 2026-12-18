/**
 * FMEA row commands (Qixi Q0039, batch 37 H3), spread into engine.ts `commands`. An FMEA row is a knowledge node of kind
 * `failure-mode` (fmea.ts), off the undo stack like the rest of the knowledge, with provenance.
 *
 *  - `fmea.sync`: the generator's side. Writes rows from the regenerated fault library (generated fields only), marks a
 *    row whose run changed out of date when it carries judgement, and a row no longer generated out of date; never
 *    touches judgement, never deletes.
 *  - `fmea.write`: a row written by a person or an agent (a Niulang feature, a mode the catalogue lacks), or new
 *    judgement on a row (severity, effect words, how to detect it, a note, its stages). Clears its out-of-date mark.
 *  - `knowledge.faultNote` (engine.ts) writes the same node (the Faults window's severity, notes and checks).
 *
 * Note on imports: engine.ts imports this file, so CommandError is only used inside functions here (ES module cycle).
 */
import { z } from "zod";
import { CommandError, type CommandDef } from "./engine.ts";
import { FMEA_KIND, type FmeaNode, fmeaId, hasJudgement, isFmeaNode, legacyFaultNoteId } from "./fmea.ts";
import { FAULT_NOTE_KIND } from "./knowledge.ts";
import type { Actor } from "./provenance.ts";

const About = z.object({ subject: z.string().min(1), alias: z.string().optional() });
const Stage = z.object({ chain: z.string().min(1), stage: z.string().min(1), name: z.string().min(1) });
const Effect = z.object({ row: z.string().min(1), method: z.string().min(1), basis: z.string(), circuit: z.string().optional(), solver: z.string().optional() });
const RowInput = z.object({
  row: z.string().min(1),
  title: z.string().min(1),
  text: z.string().min(1),
  about: z.array(About).default([]),
  mode: z.string().min(1),
  cause: z.string().optional(),
  stages: z.array(Stage).default([]),
  effect: Effect,
});
type RowInput = z.output<typeof RowInput>;

const def = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

type Nodes = Record<string, Record<string, unknown>>;

/**
 * The node of a row, with a fault-note of the same row (e19) folded in and removed: its reasoned row, check, severity
 * and note become the node's judgement. Returns the node as it is now (undefined: none yet).
 */
export function foldFaultNote(nodes: Nodes, row: string, touched: (id: string) => void, provenance?: Record<string, { createdBy?: unknown; modifiedBy?: unknown }>): FmeaNode | undefined {
  const id = fmeaId(row);
  const legacy = legacyFaultNoteId(row);
  const old = nodes[legacy];
  let node = nodes[id] as FmeaNode | undefined;
  if (node && !isFmeaNode(node)) return node; // not an FMEA row: the caller refuses it, nothing folded into it
  if (old && old.kind === FAULT_NOTE_KIND) {
    const text = typeof old.text === "string" && old.text !== `About FMEA row ${row}.` ? old.text : undefined;
    // Who judged it (fixE, batch 37): the fault-note's provenance (the session's record, or the line's `prov` in a
    // knowledge.jsonl the migration folds) goes with its judgement, so a person's verdict stays theirs and guarded.
    const rec = provenance?.[legacy];
    const person = (a: unknown) => (a && typeof a === "object" && (a as { kind?: unknown }).kind === "human" ? String((a as { id?: unknown }).id ?? "") : undefined);
    const lineProv = old.prov && typeof old.prov === "object" ? (old.prov as Record<string, unknown>) : undefined;
    const judgedBy = person(rec?.modifiedBy) || person(rec?.createdBy) || (lineProv && lineProv.origin === "human" && typeof lineProv.by === "string" ? lineProv.by : undefined);
    node = def({
      id,
      kind: FMEA_KIND,
      row,
      title: node?.title ?? row,
      text: node?.text ?? `FMEA row ${row}.`,
      mode: node?.mode ?? (row.split(".").slice(1).join(".") || row),
      ...(node ?? {}),
      // What the row already has stays (a late fault-note never replaces its subjects, status or links).
      ...(old.about && !node?.about ? { about: old.about } : {}),
      ...(old.reasoned && !node?.reasoned ? { reasoned: old.reasoned } : {}),
      ...(old.check && !node?.check ? { check: old.check } : {}),
      ...(typeof old.severity === "number" && node?.severity === undefined ? { severity: old.severity } : {}),
      ...(text && !node?.note ? { note: text } : {}),
      ...(old.status && !node?.status ? { status: old.status, statusHistory: old.statusHistory } : {}),
      ...(old.links && !node?.links ? { links: old.links } : {}),
      ...(lineProv && !node?.prov ? { prov: lineProv } : {}),
      ...(judgedBy && !node?.judgedBy ? { judgedBy } : {}),
    }) as FmeaNode;
    nodes[id] = node as never;
    delete nodes[legacy];
    if (provenance && rec && !provenance[id]) {
      provenance[id] = rec;
      delete provenance[legacy];
    }
    touched(legacy);
    touched(id);
  }
  return node;
}

export const fmeaCommands = {
  /**
   * Sync rows from a regenerated fault library (`faults.generate`). `rows`: the generated fields of the rows to write;
   * `present`: every row id the library has now (a node whose row isn't there is no longer generated). Judgement is
   * never rewritten: a judged row whose run changed is marked out of date instead.
   */
  "fmea.sync": {
    args: z.object({ rows: z.array(RowInput), present: z.array(z.string()) }),
    annotation: true,
    capability: "annotate",
    apply(d, a, ctx) {
      d.knowledgeNodes ??= {};
      const nodes = d.knowledgeNodes as Nodes;
      const day = ctx.now.slice(0, 10);
      for (const r of a.rows as RowInput[]) {
        const id = fmeaId(r.row);
        const was = foldFaultNote(nodes, r.row, (x) => ctx.touched(x), d.provenance as never);
        if (was && !isFmeaNode(was)) continue; // an id taken by something else: left alone
        const gen = def({ row: r.row, title: r.title, text: r.text, about: r.about.length ? r.about : undefined, mode: r.mode, cause: r.cause, stages: r.stages.length ? r.stages : undefined, effect: def(r.effect) });
        if (!was) {
          nodes[id] = { id, kind: FMEA_KIND, ...gen } as never;
          ctx.created(id);
          continue;
        }
        // A row written by hand (no effect pointer) keeps its own words; only the pointer and stages follow.
        const byHand = !was.effect;
        const next: FmeaNode = { ...was, ...(byHand ? { effect: gen.effect, stages: gen.stages } : gen) } as FmeaNode;
        if (!gen.stages) delete next.stages;
        if (!gen.about && !byHand) delete next.about;
        const runChanged = !!was.effect && was.effect.basis !== r.effect.basis;
        let out = was.outOfDate ?? [];
        // Back in the library: a "no longer generated" mark goes.
        out = out.filter((x) => !x.startsWith("no longer generated"));
        if (runChanged && hasJudgement(was)) out = [...out.filter((x) => !x.startsWith("its effect's run changed")), `its effect's run changed (generated again ${day}): check the judgement on it`];
        if (out.length) next.outOfDate = out;
        else delete next.outOfDate;
        if (same(next, was)) continue;
        nodes[id] = next as never;
        ctx.touched(id);
      }
      const present = new Set(a.present);
      for (const [id, n] of Object.entries(nodes)) {
        if (!isFmeaNode(n) || !n.effect || n.reasoned || present.has(n.row) || n.status === "retired") continue;
        if ((n.outOfDate ?? []).some((x) => x.startsWith("no longer generated"))) continue;
        n.outOfDate = [...(n.outOfDate ?? []), `no longer generated (${day}): its part or mode is gone from the design`];
        ctx.touched(id);
      }
    },
  } satisfies CommandDef<{ rows: RowInput[]; present: string[] }>,

  /**
   * Write a row by hand, or judge one (any field given replaces that field; `""` clears a text field). A new row needs
   * `mode` and `about` (a part `part:<uuid>`, a Niulang feature `feature:<id>`, …). An agent may not change a row a person
   * wrote, nor a person's judgement on one. New judgement clears the out-of-date mark.
   */
  "fmea.write": {
    args: z.object({
      row: z.string().min(1).regex(/^[^\s/#"'<>]+$/, "a row id without spaces or / # quotes"),
      title: z.string().optional(),
      text: z.string().optional(),
      about: z.array(About).optional(),
      mode: z.string().optional(),
      cause: z.string().optional(),
      stages: z.array(Stage).optional(),
      severity: z.number().int().min(1).max(10).nullable().optional(),
      effectText: z.string().optional(),
      detect: z.string().optional(),
      note: z.string().optional(),
    }),
    annotation: true,
    capability: "annotate",
    apply(d, a, ctx) {
      d.knowledgeNodes ??= {};
      const nodes = d.knowledgeNodes as Nodes;
      const id = fmeaId(a.row);
      const was = foldFaultNote(nodes, a.row, (x) => ctx.touched(x), d.provenance as never) ?? (nodes[id] as FmeaNode | undefined);
      if (was && !isFmeaNode(was)) throw new CommandError(`${id} is a ${String((was as Record<string, unknown>).kind)}, not an FMEA row`);
      if (was && ctx.actor.kind !== "human") {
        const p = d.provenance[id];
        const human = (x: Actor | undefined) => x?.kind === "human";
        if (human(p?.createdBy as Actor | undefined) && !was.effect) throw new CommandError("This row was written by a person: an agent may suggest a change (suggest_knowledge), not rewrite it");
        // `judgedBy`: a person's judgement stays guarded after a regeneration (run by anyone) touched the row (fixE).
        if ((human(p?.modifiedBy as Actor | undefined) || typeof was.judgedBy === "string") && hasJudgement(was)) throw new CommandError("A person judged this row: an agent may add a note of its own with suggest_knowledge, not change theirs");
      }
      if (!was && (!a.mode || !a.about?.length)) throw new CommandError("A new FMEA row needs its mode and what it is about (a part:, feature: or other subject)");
      const node: FmeaNode = { ...(was ?? { id, kind: FMEA_KIND, row: a.row, title: a.title ?? a.row, text: a.text ?? a.cause ?? a.row, mode: a.mode! }) } as FmeaNode;
      for (const k of ["title", "text", "mode", "cause", "effectText", "detect", "note"] as const) {
        const v = a[k];
        if (v === undefined) continue;
        if (v === "" && k !== "title" && k !== "text" && k !== "mode") delete node[k];
        else if (v !== "") (node as Record<string, unknown>)[k] = v;
      }
      if (a.about) node.about = a.about;
      if (a.stages) {
        if (a.stages.length) node.stages = a.stages;
        else delete node.stages;
      }
      if (a.severity === null) delete node.severity;
      else if (a.severity !== undefined) node.severity = a.severity;
      const judged = a.severity !== undefined || a.effectText !== undefined || a.detect !== undefined || a.note !== undefined;
      if (judged) delete node.outOfDate;
      // Who judged it last, if a person (the guard above reads it; a regeneration's touch doesn't change it).
      if (judged && ctx.actor.kind === "human") node.judgedBy = ctx.actor.id;
      nodes[id] = node as never;
      if (was) ctx.touched(id);
      else ctx.created(id);
    },
  } satisfies CommandDef<{ row: string; title?: string | undefined; text?: string | undefined; about?: { subject: string; alias?: string | undefined }[] | undefined; mode?: string | undefined; cause?: string | undefined; stages?: { chain: string; stage: string; name: string }[] | undefined; severity?: number | null | undefined; effectText?: string | undefined; detect?: string | undefined; note?: string | undefined }>,
};
