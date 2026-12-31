/**
 * What people used of the server's AIs (Q0080), in `<config>/ai-use.json` (0600): tokens for each person and
 * model in the running 5 hours, day, week and month, and for everyone together in the month. Counted when an answer
 * came, written at once, read again at the start, so a restart gives nobody anything back. Money is worked out from
 * the tokens with the price the owner has entered now, so it is "about".
 *
 * Not a cache. Its size: a line for each person and model that was used; times that are over are dropped at every write.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AI_SPANS, type AiFull, type AiLimits, type AiModelInfo, type AiPrice, type AiSpan, type AiUse, type AiWhere } from "@zhinu/core";
import { z } from "zod";

const Tokens = z.object({ in: z.number(), cached: z.number(), written: z.number(), out: z.number() });
/** Read by the model, read from the service's cache, written to it, and answered. */
export type Tokens = z.infer<typeof Tokens>;
const Counted = z.object({ from: z.string(), t: Tokens });
const Raise = z.object({ day: z.string(), unit: z.enum(["$", "tokens"]), to: z.partialRecord(z.enum(AI_SPANS), z.number()) });
const File = z.object({
  schemaVersion: z.literal(1),
  /** person key → model id → what they used in each time, and a limit raised for today. */
  people: z.record(z.string(), z.record(z.string(), z.object({ used: z.partialRecord(z.enum(AI_SPANS), Counted), raised: Raise.optional() }))),
  /** model id → everyone's in the month. */
  everyone: z.record(z.string(), Counted),
});
type File = z.infer<typeof File>;

const H5 = 5 * 3600_000;
export const NONE: Tokens = { in: 0, cached: 0, written: 0, out: 0 };
const plus = (a: Tokens, b: Tokens): Tokens => ({ in: a.in + b.in, cached: a.cached + b.cached, written: a.written + b.written, out: a.out + b.out });

/** When the time a moment is in began, on the server's own clock. The 5 hours begin with the first message, so they are the caller's. */
function began(span: Exclude<AiSpan, "h5">, now: number): number {
  const d = new Date(now), y = d.getFullYear(), m = d.getMonth();
  return new Date(y, m, span === "day" ? d.getDate() : span === "week" ? d.getDate() - ((d.getDay() + 6) % 7) : 1).getTime();
}
function ends(span: AiSpan, from: number): number {
  if (span === "h5") return from + H5;
  // By the calendar: a day when the clocks change has 23 or 25 hours.
  const d = new Date(from), y = d.getFullYear(), m = d.getMonth();
  return (span === "month" ? new Date(y, m + 1, 1) : new Date(y, m, d.getDate() + (span === "day" ? 1 : 7))).getTime();
}

/**
 * Tokens as the model's unit. Without a price for what comes from the cache, Anthropic's counts as a tenth of the
 * price in, the most it costs (platform.claude.com, pricing, 2026-12-26: 0.1 of it, 0.05 for Opus and Sonnet 5.5 and
 * 5.6, 0.025 for Fable 5.1 and 5.2), so a limit is never passed by it; the form says so (Q0091). Writing it costs a
 * quarter more. Another service's cache counts in full.
 */
export function amount(t: Tokens, price: AiPrice | undefined, where: AiWhere): number {
  if (!price) return t.in + t.cached + t.written + t.out;
  const claude = where === "anthropic";
  return (t.in * price.in + t.cached * (price.cached ?? (claude ? price.in * 0.1 : price.in)) + t.written * price.in * (claude ? 1.25 : 1) + t.out * price.out) / 1e6;
}

export type Priced = Pick<AiModelInfo, "id" | "where" | "limits"> & { price?: AiPrice | undefined; everyone?: number | undefined };
export const unitOf = (m: { price?: AiPrice | undefined }): "$" | "tokens" => (m.price ? "$" : "tokens");

export class AiUseStore {
  readonly file: string;
  private readonly now: () => number;
  private data: File = { schemaVersion: 1, people: {}, everyone: {} };
  /** Why the counts can't be read: nobody but an owner may use a server AI then (they would start from nothing). */
  broken: string | undefined;

  constructor(configDir: string, now: () => number = Date.now) {
    this.file = join(configDir, "ai-use.json");
    this.now = now;
    if (!existsSync(this.file)) return;
    try {
      this.data = File.parse(JSON.parse(readFileSync(this.file, "utf8")));
    } catch {
      this.broken = `${this.file} can't be read, so what people used isn't known: mend it, or remove it to count from nothing`;
    }
  }

  private save() {
    const now = this.now();
    for (const [p, models] of Object.entries(this.data.people)) {
      for (const [m, x] of Object.entries(models)) {
        for (const s of AI_SPANS) if (x.used[s] && !this.running(s, x.used[s], now)) delete x.used[s];
        if (x.raised && x.raised.day !== this.today()) delete x.raised;
        if (!Object.keys(x.used).length && !x.raised) delete models[m];
      }
      if (!Object.keys(models).length) delete this.data.people[p];
    }
    for (const [m, c] of Object.entries(this.data.everyone)) if (!this.running("month", c, now)) delete this.data.everyone[m];
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(this.data)}\n`, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.file);
  }

  private today = () => new Date(began("day", this.now())).toISOString();
  private running(span: AiSpan, c: { from: string }, now: number): boolean {
    const from = Date.parse(c.from);
    return now >= from && now < ends(span, from);
  }

  /** Add what one answer took. */
  add(person: string, model: string, t: Tokens): void {
    const now = this.now();
    const used = ((this.data.people[person] ??= {})[model] ??= { used: {} }).used;
    for (const s of AI_SPANS) {
      const c = used[s];
      used[s] = c && this.running(s, c, now) ? { from: c.from, t: plus(c.t, t) } : { from: new Date(s === "h5" ? now : began(s, now)).toISOString(), t };
    }
    const all = this.data.everyone[model];
    this.data.everyone[model] = all && this.running("month", all, now) ? { from: all.from, t: plus(all.t, t) } : { from: new Date(began("month", now)).toISOString(), t };
    this.save();
  }

  /** Everyone's this month, in the model's unit. */
  everyone(m: Priced): number {
    const c = this.data.everyone[m.id];
    return c && this.running("month", c, this.now()) ? amount(c.t, m.price, m.where) : 0;
  }

  /** What a person used of a model, against `limits` (their own, or the model's); an owner has none. */
  of(person: string, m: Priced, limits: AiLimits, o: { unlimited?: boolean } = {}): AiUse {
    const now = this.now(), unit = unitOf(m), x = this.data.people[person]?.[m.id];
    const raised = x?.raised && x.raised.day === this.today() && x.raised.unit === unit ? x.raised.to : {};
    const use: AiUse = { unit, amount: { h5: 0, day: 0, week: 0, month: 0 } };
    for (const s of AI_SPANS) {
      const c = x?.used[s];
      if (c && this.running(s, c, now)) use.amount[s] = amount(c.t, m.price, m.where);
      const base = limits[s];
      if (base === undefined || o.unlimited) continue;
      const limit = Math.max(base, raised[s] ?? 0);
      const of = limit > 0 ? Math.min(1, use.amount[s] / limit) : 1;
      if (!use.part || of > use.part.of) use.part = { span: s, of };
      // Of several, the one that holds longest: it says when they can go on.
      if (use.amount[s] >= limit) use.full = { span: s, until: new Date(c && this.running(s, c, now) ? ends(s, Date.parse(c.from)) : ends(s, s === "h5" ? now : began(s, now))).toISOString() };
    }
    if (!o.unlimited && m.everyone !== undefined && this.everyone(m) >= m.everyone) use.full = { span: "everyone", until: new Date(ends("month", began("month", now))).toISOString() };
    return use;
  }

  /** For today, every limit this person reached lets them use as much again as a day's (or as its own, without one). */
  more(person: string, m: Priced, limits: AiLimits): void {
    const now = this.of(person, m, limits), to: Partial<Record<AiSpan, number>> = {};
    const x = ((this.data.people[person] ??= {})[m.id] ??= { used: {} });
    const before = x.raised?.day === this.today() && x.raised.unit === now.unit ? x.raised.to : {};
    for (const s of AI_SPANS) {
      const base = limits[s];
      if (base === undefined) continue;
      if (now.amount[s] >= Math.max(base, before[s] ?? 0)) to[s] = now.amount[s] + (limits.day ?? base);
      else if (before[s] !== undefined) to[s] = before[s];
    }
    x.raised = { day: this.today(), unit: now.unit, to };
    this.save();
  }

  /** A person was removed: limits raised for them today aren't the next one's of that name. What was used stays counted. */
  lower(person: string): void {
    const models = this.data.people[person];
    if (!models || !Object.values(models).some((x) => x.raised)) return;
    for (const x of Object.values(models)) delete x.raised;
    this.save();
  }

  /** Their account is deleted (Q0400). What everybody used together stays counted. */
  erase(person: string): void {
    if (!this.data.people[person]) return;
    delete this.data.people[person];
    this.save();
  }

  /** A model is gone: so is what was used of it. */
  forget(model: string): void {
    for (const models of Object.values(this.data.people)) delete models[model];
    delete this.data.everyone[model];
    this.save();
  }
}

/** For a person: which limit, in the words of the chat and the Server page. */
export const isFull = (u: AiUse): u is AiUse & { full: AiFull } => !!u.full;
