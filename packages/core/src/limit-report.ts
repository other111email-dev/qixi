/**
 * What the limit watcher reports (D0599; limit-watch.ts makes it): kept in a run's run.json and, per point, in
 * results.jsonl. Apart from the watcher so the run formats can name it without loading it. Portable (D0019).
 */
import { z } from "zod";

export const LimitMode = z.enum(["stop", "goOn"]);
export type LimitMode = z.infer<typeof LimitMode>;

/** One limit gone over. Times are seconds in a transient; the swept value in a DC sweep (`x` says which). */
export const LimitFinding = z.object({
  ref: z.string(),
  part: z.string(),
  /** In a run of several points or tests: which. */
  point: z.number().int().optional(),
  test: z.string().optional(),
  /** In words: "VBUS voltage". */
  what: z.string(),
  /** The record's row, and the page of the datasheet it is on. */
  limitId: z.string(),
  page: z.number().optional(),
  given: z.string().optional(),
  unit: z.enum(["V", "A", "W"]),
  /** Over its largest value, or under its smallest. */
  side: z.enum(["over", "under"]),
  limit: z.number(),
  /** The furthest it went, and how far past the limit that is. */
  value: z.number(),
  by: z.number(),
  /**
   * "passed": over every limit the record has for it. "depends": over the stricter of two rows only, or a pulse repeated
   * more often than the record speaks of. "short": a load that goes on was over its limit for a part of the run, too
   * short to say what it heats.
   */
  sure: z.enum(["passed", "depends", "short"]),
  /** Judged as a load that goes on (power, average current): `value` is an average. */
  heat: z.literal(true).optional(),
  /** Which result (0 first) and what its x is: "time", or the swept source. None for an operating point. */
  plot: z.number().int(),
  x: z.string().optional(),
  from: z.number().optional(),
  /** All the time over it, in how many goes, and the longest of them. */
  total: z.number().optional(),
  times: z.number().int().optional(),
  longest: z.number().optional(),
  /** Still over it where the results end. */
  open: z.literal(true).optional(),
  /** Begins and ends within the first few time steps of a run that starts from given values (`uic`): the simulator settling, not the circuit. */
  settling: z.literal(true).optional(),
  /** After the first limit passed: a damaged part no longer behaves like its model. */
  after: z.literal(true).optional(),
  standIn: z.string().optional(),
  note: z.string().optional(),
});
export type LimitFinding = z.infer<typeof LimitFinding>;

export const LimitReport = z.object({
  limitsSchemaVersion: z.literal(1),
  mode: LimitMode,
  findings: z.array(LimitFinding),
  /** Where results were cut, by result; empty when nothing was. */
  stopped: z.array(z.object({ plot: z.number().int(), x: z.number() })),
  /** Parts with at least one limit compared, how many, and the stand-in they ran with. */
  checked: z.array(z.object({ ref: z.string(), part: z.string(), limits: z.number().int(), standIn: z.string().optional() })),
  notChecked: z.array(z.object({ ref: z.string(), what: z.string().optional(), why: z.string() })),
  /** Limits a circuit simulation has nothing for: temperature, static. */
  notSimulated: z.array(z.string()),
});
export type LimitReport = z.infer<typeof LimitReport>;

/** What one point of a run keeps of it; the run's own record has the whole. */
export const LimitPoint = LimitReport.pick({ limitsSchemaVersion: true, findings: true, stopped: true });
export type LimitPoint = z.infer<typeof LimitPoint>;

export const limitPoint = (r: LimitReport): LimitPoint => ({ limitsSchemaVersion: 1, findings: r.findings, stopped: r.stopped });

/** At most this many findings are kept for a whole run (every point keeps its own). */
export const MAX_FINDINGS = 200;

/** A run's report with one more point's in it. */
export function addReport(all: LimitReport | undefined, one: LimitReport, where: { point: number; test: string }): LimitReport {
  const mine = one.findings.map((f) => ({ ...f, ...where }));
  if (!all) return { ...one, findings: mine.slice(0, MAX_FINDINGS), stopped: [] };
  // A point that runs again (a run resumed after a crash) replaces what it said.
  const others = all.findings.filter((f) => f.point !== where.point || f.test !== where.test);
  const key = (x: { ref: string; what?: string | undefined; why: string }) => `${x.ref}\n${x.what ?? ""}\n${x.why}`, had = new Set(all.notChecked.map(key)), refs = new Map(all.checked.map((c) => [c.ref, c]));
  for (const c of one.checked) if ((refs.get(c.ref)?.limits ?? 0) < c.limits) refs.set(c.ref, c);
  return { ...all, findings: [...others, ...mine].slice(0, MAX_FINDINGS), checked: [...refs.values()], notChecked: [...all.notChecked, ...one.notChecked.filter((x) => !had.has(key(x)))], notSimulated: [...new Set([...all.notSimulated, ...one.notSimulated])] };
}
