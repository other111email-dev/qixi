/**
 * Agent edits as proposals (D0006, PLAN §3.4, D0041). An agent's circuit edits
 * apply at once (so it can keep building on them) but are recorded as pending
 * changes of a proposal; the person keeps or drops each change. Dropping
 * restores the objects from the snapshot taken before that change, by id, so
 * it works even after other edits. Proposals are knowledge about the design,
 * not the circuit: off the undo stack, saved with the design.
 */
import { z } from "zod";

// Local (not from model.ts, which imports this file: a cycle would leave it undefined).
const Point = z.object({ x: z.number(), y: z.number() });
type Point = z.infer<typeof Point>;

export const ObjectKind = z.enum(["symbol", "wire", "label", "bus", "busEntry", "sheet"]);
export type ObjectKind = z.infer<typeof ObjectKind>;

/** One object a change touched: its value before and after (null = didn't exist). */
export const ObjectDelta = z.object({
  sheet: z.string(),
  kind: ObjectKind,
  uuid: z.string(),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
});
export type ObjectDelta = z.infer<typeof ObjectDelta>;

export const Decision = z.object({
  status: z.enum(["pending", "accepted", "rejected"]),
  /** The person who decided. */
  by: z.string().optional(),
  at: z.string().optional(),
  /** Their words, when an agent recorded the decision from chat (D0031). */
  quote: z.string().optional(),
  recordedBy: z.string().optional(),
});
export type Decision = z.infer<typeof Decision>;

/** One agent action (a tool call): what it changed. */
export const ProposalChange = z.object({
  /** Transaction that made it. */
  seq: z.number().int(),
  summary: z.array(z.string()),
  why: z.string().optional(),
  objects: z.array(ObjectDelta),
  /** Junction dots of a sheet before the change, if it changed them. */
  junctions: z.array(z.object({ sheet: z.string(), before: z.array(Point), after: z.array(Point) })).default([]),
  decision: Decision,
});
export type ProposalChange = z.infer<typeof ProposalChange>;

export const Proposal = z.object({
  uuid: z.string(),
  title: z.string(),
  /** Agent id that made it (its provenance has the full actor). */
  agent: z.string(),
  changes: z.array(ProposalChange),
});
export type Proposal = z.infer<typeof Proposal>;

export const pendingChanges = (p: Proposal) => p.changes.filter((c) => c.decision.status === "pending");
export const isOpen = (p: Proposal) => pendingChanges(p).length > 0;

type Sheetish = { symbols: { uuid: string }[]; wires: { uuid?: string }[]; labels: { uuid?: string }[]; buses?: { uuid?: string }[]; busEntries?: { uuid?: string }[]; sheets?: { uuid?: string }[]; junctions: Point[] };
/** Each kind of design object and its list on a sheet. */
export const OBJECT_LISTS: [Exclude<ObjectKind, "sheet">, "symbols" | "wires" | "labels" | "buses" | "busEntries"][] = [["symbol", "symbols"], ["wire", "wires"], ["label", "labels"], ["bus", "buses"], ["busEntry", "busEntries"]];
/** What a proposal's change tracks: the objects, and sub-sheet boxes (v18, D0163: a module read from an image). */
export const PROPOSAL_LISTS: [ObjectKind, "symbols" | "wires" | "labels" | "buses" | "busEntries" | "sheets"][] = [...OBJECT_LISTS, ["sheet", "sheets"]];
const KINDS = PROPOSAL_LISTS;

/** What changed between two states of the design, object by object (for one agent change). */
export function diffObjects(before: { sheets: Record<string, Sheetish> }, after: { sheets: Record<string, Sheetish> }): Pick<ProposalChange, "objects" | "junctions"> {
  const objects: ObjectDelta[] = [];
  const junctions: ProposalChange["junctions"] = [];
  for (const sheet of new Set([...Object.keys(before.sheets), ...Object.keys(after.sheets)])) {
    const a = before.sheets[sheet], b = after.sheets[sheet];
    if (a === b) continue; // untouched (immer keeps identity)
    for (const [kind, key] of KINDS) {
      const was = new Map<string, unknown>((a?.[key] ?? []).filter((o) => o.uuid).map((o) => [o.uuid!, o]));
      const now = new Map<string, unknown>((b?.[key] ?? []).filter((o) => o.uuid).map((o) => [o.uuid!, o]));
      for (const uuid of new Set([...was.keys(), ...now.keys()])) {
        const x = was.get(uuid), y = now.get(uuid);
        if (x === y || JSON.stringify(x) === JSON.stringify(y)) continue;
        objects.push({ sheet, kind, uuid, before: x ?? null, after: y ?? null });
      }
    }
    if (JSON.stringify(a?.junctions ?? []) !== JSON.stringify(b?.junctions ?? [])) junctions.push({ sheet, before: a?.junctions ?? [], after: b?.junctions ?? [] });
  }
  return { objects, junctions };
}

/** Readable lines for a change: "added R1 (Device:R 10k)", "added 2 wires", "removed label VIN". */
export function summarizeChange(objects: ObjectDelta[]): string[] {
  const out: string[] = [];
  const counts = new Map<string, number>();
  for (const o of objects) {
    const v = (o.after ?? o.before) as { libId?: string; fields?: Record<string, string>; annotations?: { reference: string }[]; text?: string };
    const verb = o.before === null ? "added" : o.after === null ? "removed" : "changed";
    if (o.kind === "symbol") {
      const ref = v.annotations?.[0]?.reference ?? v.fields?.["Reference"] ?? "a part";
      out.push(`${verb} ${ref}${verb === "added" ? ` (${v.libId ?? ""}${v.fields?.["Value"] ? ` ${v.fields["Value"]}` : ""})` : ""}`);
    } else if (o.kind === "label") out.push(`${verb} label ${v.text ?? ""}`);
    else {
      const what = o.kind === "bus" ? "bus wire" : o.kind === "busEntry" ? "bus entry" : "wire";
      counts.set(`${verb} ${what}`, (counts.get(`${verb} ${what}`) ?? 0) + 1);
    }
  }
  for (const [k, n] of counts) {
    const [verb, ...what] = k.split(" ");
    const noun = what.join(" ");
    out.push(`${verb} ${n} ${n > 1 ? (noun === "bus entry" ? "bus entries" : `${noun}s`) : noun}`);
  }
  return out;
}
