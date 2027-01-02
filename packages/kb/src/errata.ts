/**
 * Errata (Qixi Q0595): where a chip differs from its datasheet, `<cell>/knowledge/errata.jsonl`, one a line. The datasheet's
 * facts stay as printed; whoever shows a fact asks `errataFor` and shows what it gives beside it.
 *
 *   {"kind":"erratum","id":"e.2.1","about":["reg:TIM.CFG.EN"],"holdsFor":{"revisions":["A","B"]},"when":"…","text":"…",
 *    "workaround":{"helps":"yes","text":"…"},"source":[{"document":"Errata sheet","rev":"3","page":4,"section":"2.1"}],"by":{…}}
 *
 * A source is the maker's sheet (document, rev, page, section) or a finding (measured, setup, unit, record), and there may be
 * both. Portable (D0019).
 */
import type { DsRecordBy } from "./datasheet-records.ts";

export const ERRATA_FILE = "errata.jsonl";
export const ERRATUM_HELPS = ["yes", "in part", "none"] as const;

export interface ErratumSource {
  document?: string;
  rev?: string;
  page?: number;
  section?: string;
  measured?: string;
  setup?: string;
  unit?: string;
  record?: string;
}
export interface Erratum {
  kind: "erratum";
  id: string;
  /** What it is about: `reg:TIM3.CR1.CEN`, `claim:<id>`, `pin:PA9`, or `part`. */
  about: string[];
  /** Which chips: revisions and date codes as marked, `all`, or `unknown`. */
  holdsFor: "all" | "unknown" | { revisions?: string[]; dateCodes?: string[] };
  when?: string;
  text: string;
  workaround: { helps: (typeof ERRATUM_HELPS)[number]; text?: string };
  source: ErratumSource[];
  by?: DsRecordBy;
}
type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const texts = (x: unknown) => Array.isArray(x) && x.length > 0 && x.every((s) => typeof s === "string" && s);

export function erratumProblem(o: unknown): string | undefined {
  if (!isObj(o) || o.kind !== "erratum" || typeof o.id !== "string" || !o.id) return "an erratum has kind and id";
  const e = o as Obj & { id: string };
  if (!texts(e.about) || !(e.about as string[]).every((a) => a === "part" || /^(reg|claim|pin):./.test(a))) return `${e.id}: about names reg:, claim:, pin: or the part`;
  const h = e.holdsFor;
  if (h !== "all" && h !== "unknown" && !(isObj(h) && (texts(h.revisions) || texts(h.dateCodes)))) return `${e.id}: holdsFor is { revisions, dateCodes }, "all" or "unknown"`;
  if (typeof e.text !== "string" || !e.text) return `${e.id}: text says what happens`;
  if (!isObj(e.workaround) || !(ERRATUM_HELPS as readonly unknown[]).includes(e.workaround.helps)) return `${e.id}: workaround.helps is ${ERRATUM_HELPS.join(", ")}`;
  if (e.workaround.helps !== "none" && !e.workaround.text) return `${e.id}: a workaround that helps says what to do`;
  if (!Array.isArray(e.source) || !e.source.length || !e.source.every((s) => isObj(s) && ((s.document && s.page) || (s.measured && s.setup)))) return `${e.id}: a source is the maker's sheet (document, page) or a finding (measured, setup)`;
  return undefined;
}
export function parseErrata(text: string): { errata: Erratum[]; problems: string[] } {
  const errata: Erratum[] = [], problems: string[] = [];
  text.split("\n").forEach((l, i) => {
    if (!l.trim()) return;
    try {
      const o = JSON.parse(l) as unknown;
      if (isObj(o) && o.kind !== "erratum" && !i) return; // the file's header
      const p = erratumProblem(o);
      if (p) problems.push(`line ${i + 1}: ${p}`);
      else errata.push(o as unknown as Erratum);
    } catch (e) {
      problems.push(`line ${i + 1}: invalid JSON (${(e as Error).message})`);
    }
  });
  return { errata, problems };
}

/**
 * The errata of a subject: `here`, about it or something inside it (`reg:TIM3.CR1.CEN` for `reg:TIM3.CR1`), and `around`, about
 * a whole block that it is a part of: those are worth a count beside a bit, not their text at every bit of the block. The ones
 * about the whole part only when `part` is asked for.
 */
export function errataFor(errata: readonly Erratum[], subject: string): { here: Erratum[]; around: Erratum[] } {
  const within = (a: string, b: string) => a === b || (a.startsWith("reg:") && a.startsWith(`${b}.`));
  const here = errata.filter((e) => e.about.some((a) => within(a, subject)));
  return { here, around: errata.filter((e) => !here.includes(e) && e.about.some((a) => within(subject, a))) };
}
/** One erratum as a sentence or two, with where it comes from, for a mark beside the fact and an agent's answer. */
export function erratumText(e: Erratum): string {
  const s = e.source[0]!;
  const from = s.document ? `${s.document}${s.rev ? ` rev ${s.rev}` : ""}, page ${s.page}${s.section ? `, ${s.section}` : ""}` : `found by ${e.by?.id ?? "somebody"}: ${s.measured}${s.unit ? ` on ${s.unit}` : ""}`;
  const chips = e.holdsFor === "all" ? "all chips" : e.holdsFor === "unknown" ? "it isn't known which chips" : [e.holdsFor.revisions?.length ? `revision ${e.holdsFor.revisions.join(", ")}` : "", e.holdsFor.dateCodes?.length ? `date code ${e.holdsFor.dateCodes.join(", ")}` : ""].filter(Boolean).join("; ");
  return `${e.text}${e.when ? ` When: ${e.when}.` : ""} ${e.workaround.helps === "none" ? "No way around it." : `Way around it${e.workaround.helps === "in part" ? " (helps in part)" : ""}: ${e.workaround.text}`} (${chips}; ${from})`;
}
