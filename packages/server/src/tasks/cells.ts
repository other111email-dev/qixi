/**
 * What Qixi says about a task's links (Q0125): they are cells. Which cell a person's words mean, the checks that can run
 * on it, and what its history says. The list itself (tasks.ts) knows none of this.
 *
 * Checks there are today: the electrical rules and whether each footprint's pads fit its symbol. Not yet: a simulation
 * against a stated value, and a footprint against its datasheet. Where none ran, the page says that nothing was checked.
 */
import { type Actor, checkFootprints, type FootprintPadLookup, type HistoryBatch, type Project, runErc, type TaskCheck, type TaskLink, type Transaction } from "@zhinu/core";
import type { Doer } from "./log.ts";

export interface CellNow {
  project: Project;
  history: readonly HistoryBatch[];
}
export interface CellsHost {
  /** Every cell, by the name people see. */
  list(): readonly { id: string; label: string }[];
  /** Its schematic and history now, or as saved. */
  now(id: string): CellNow | undefined;
  /** The footprint libraries, where there are any. */
  pads(): FootprintPadLookup | undefined;
  /** Whether this actor is that person, or their agent. */
  is(actor: Actor, by: Doer): boolean;
}

/** Marks for looking at, gone with a click: no change of the cell. */
const MARKS = /^(overlay|probe|step|proposal\.record|walkthrough\.play)/;
const NOTES = /^(knowledge|provenance|walkthrough|chain|fmea|answer|debug|ink|sketch|comment|note)\./;
/** What a transaction does to a cell; undefined: nothing that counts. */
export function changeIn(t: Pick<Transaction, "kind" | "commands">): "design" | "notes" | undefined {
  if (t.kind !== "do") return "design";
  const real = t.commands.filter((c) => !MARKS.test(c.type));
  return !real.length ? undefined : real.every((c) => NOTES.test(c.type)) ? "notes" : "design";
}
/** The same for a line of a saved history, which has only words (history.ts `describe`). */
const MARK_LINE = /^(drew \S+( .+)? on |(changed|removed) overlay |cleared (overlays|probe|step)|showed (probes|step) |proposed: )/;

const same = (a: string, b: string) => a.normalize("NFKC").trim().toLowerCase() === b.normalize("NFKC").trim().toLowerCase();

export function cellLinks(host: CellsHost) {
  const one = (name: string) => {
    const all = host.list(), hits = all.filter((c) => c.id === name), named = hits.length ? hits : all.filter((c) => same(c.label, name));
    return named.length === 1 ? named[0] : undefined;
  };
  return {
    find(where: string): TaskLink | undefined {
      const whole = one(where);
      if (whole) return { kind: "cell", id: whole.id, label: whole.label };
      const m = /^(.+?)\s*[,·/:]\s*(\S.*)$/.exec(where), c = m && one(m[1]!);
      return c ? { kind: "cell", id: c.id, label: c.label, part: m[2]!.slice(0, 60) } : undefined;
    },
    known(l: TaskLink): TaskLink | undefined {
      const c = l.kind === "cell" ? host.list().find((x) => x.id === l.id) : undefined;
      return c && { kind: "cell", id: c.id, label: c.label, ...(l.part ? { part: l.part } : {}) };
    },
    async check(links: readonly TaskLink[]): Promise<TaskCheck[]> {
      const out: TaskCheck[] = [];
      for (const l of links) {
        await new Promise((r) => setImmediate(r)); // others' calls come in between
        const p = host.now(l.id)?.project;
        if (p) out.push(...checksOf(p, l.label, host.pads()));
      }
      return out;
    },
    changes(l: TaskLink, by: Doer, from: string, to: string): { at: string; text: string }[] | undefined {
      const h = host.now(l.id)?.history;
      return h?.filter((b) => b.to >= from && b.from <= to && host.is(b.actor, by)).flatMap((b) => b.changes.filter((c) => !MARK_LINE.test(c.text)).map((c) => ({ at: b.to, text: c.text })));
    },
  };
}

const n = (k: number, what: string) => `${k} ${what}${k === 1 ? "" : "s"}`;
/** Nothing for a cell without a part: there is nothing they could find. */
export function checksOf(p: Project, on: string, pads: FootprintPadLookup | undefined): TaskCheck[] {
  const at = new Date().toISOString(), out: TaskCheck[] = [];
  if (!Object.values(p.sheets).some((s) => s.symbols.length)) return out;
  const found = runErc(p), errors = found.filter((v) => v.severity === "error").length, warnings = found.length - errors;
  out.push({ name: "Electrical rules", ok: !errors, said: `${errors ? n(errors, "error") : "no errors"}${warnings ? `, ${n(warnings, "warning")}` : ""}`, on, at });
  if (pads) {
    const all = checkFootprints(p, pads), with_ = all.filter((x) => x.footprint), bad = with_.filter((x) => x.issues.some((i) => i.severity === "error")).map((x) => x.ref), none = all.length - with_.length;
    if (with_.length) out.push({ name: "Footprint pads against the symbols' pins", ok: !bad.length, said: `${bad.length ? `${bad.slice(0, 8).join(", ")}${bad.length > 8 ? ` and ${bad.length - 8} more` : ""} ${bad.length === 1 ? "doesn't" : "don't"} fit` : `${n(with_.length, "part")} fit`}${none ? `, ${none} without a footprint` : ""}`, on, at });
  }
  return out;
}
