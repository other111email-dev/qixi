/**
 * The limit watcher (D0599): a finished simulation's waveforms against the limits in each part's datasheet record
 * (part-limits.ts). Nothing to set up, no AI, no network: whoever ran the simulation gets, beside its results, which
 * part went over which limit, by how much, from when and for how long, and everything that was not checked with why.
 *
 * The finished waveform is the only judge, for stopping at the first limit and for going on alike: ngspice's own
 * `stop when` refuses a difference of two nodes and never fires on a pin current without saying so (measured with
 * ngspice-47, D0599). "Stop" therefore keeps the results up to the first moment.
 *
 * Which pin is which comes from what the netlist already knows (symbol pin → model port → node, sim-models.ts
 * `modelPinMatch`): the record's pin is found on the symbol by name, else by number. What can't be found is said.
 * Portable (D0019).
 */
import type { LimitFinding, LimitMode, LimitReport } from "./limit-report.ts";
import { type LimitBound, type LimitOf, type PartLimit, type PartLimits, pinKey, type RecordPin } from "./part-limits.ts";
import type { RawPlot } from "./sim-raw.ts";
import { formatSi } from "./sim.ts";
import type { SpiceElement } from "./spice.ts";

/** A placed part as the watcher needs it. */
export interface WatchPart {
  ref: string;
  /** The library part's name ("CP2102-GMR"). */
  part: string;
  /** Its symbol's pins with the SPICE node each is on (none: not connected). */
  pins: { number: string; name: string; node?: string }[];
  /** What the record says; undefined: no record, `why` says so. */
  record?: { limits: PartLimits; pins: RecordPin[] };
  why?: string;
  /** Its elements in the netlist (none: no model, so only voltages put on it by others are seen). */
  elements: Pick<SpiceElement, "name" | "pins" | "source">[];
  standIn?: string;
}

/** `tol`: a limit is passed when it is exceeded by more than ngspice's own relative error (reltol 1e-3). */
const RELTOL = 1e-3;
/**
 * A run that starts from given values (`uic`) begins with states that don't fit each other, and the first steps are spent
 * getting them to. FITTED: on the signal generator's static decks that lasted 2 to 4 time steps, on its plugging-in decks
 * a real excursion that also began at once lasted hundreds.
 */
const SETTLE_STEPS = 10;
const LEAST: Record<PartLimit["unit"], number> = { V: 1e-3, A: 1e-9, W: 1e-9 };

const WORD: Record<string, string> = { COLLECTOR: "C", BASE: "B", EMITTER: "E", DRAIN: "D", GATE: "G", SOURCE: "S", ANODE: "A", CATHODE: "K" };
const short = (n: string) => WORD[pinKey(n)] ?? pinKey(n);

/** The symbol's pins a record's pin is: by name, else by number when the record gives one number and nothing contradicts it. */
function symbolPins(part: WatchPart, recordName: string): WatchPart["pins"] {
  // A part with two unnamed ends (part-limits.ts).
  if (/^#[12]$/.test(recordName)) return part.pins.length === 2 ? [part.pins[Number(recordName[1]) - 1]!] : [];
  const byName = part.pins.filter((p) => short(p.name) === short(recordName));
  if (byName.length) return byName;
  const recs = part.record!.pins.filter((p) => p.name === recordName);
  const names = new Set(part.record!.pins.map((p) => short(p.name)));
  return recs.flatMap((r) => (r.numbers.length === 1 ? part.pins.filter((p) => p.number === r.numbers[0] && !names.has(short(p.name))) : []));
}

type Wave = ArrayLike<number>;
type Got = { wave: Wave } | { why: string };

/** One result's signals by what ngspice calls them. */
class Signals {
  private readonly by = new Map<string, number[]>();
  private readonly zero: Float64Array;
  readonly plot: RawPlot;
  constructor(plot: RawPlot) {
    this.plot = plot;
    for (const v of plot.vectors.slice(/^operating point/i.test(plot.plotname) ? 0 : 1)) this.by.set(v.name.toLowerCase(), v.real);
    this.zero = new Float64Array(plot.points);
  }
  volts(node: string): Wave | undefined {
    const n = node.toLowerCase();
    if (n === "0" || n === "gnd") return this.zero;
    const w = this.by.get(`v(${n})`) ?? this.by.get(n);
    return w?.length ? w : undefined;
  }
  /** The current into a symbol pin of an element. */
  into(el: WatchPart["elements"][number], at: number): { wave: Wave; sign: 1 | -1 } | undefined {
    const name = el.name.toLowerCase(), own = this.by.get(`i(${name}:${el.pins[at]!.port.toLowerCase()})`);
    if (own?.length) return { wave: own, sign: 1 };
    if (el.pins.length !== 2) return undefined;
    const both = this.by.get(`i(${name})`) ?? this.by.get(`${name}#branch`) ?? this.by.get(`@${name}[i]`);
    return both?.length ? { wave: both, sign: at === 0 ? 1 : -1 } : undefined;
  }
}

const map = (n: number, f: (i: number) => number): Float64Array => {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = f(i);
  return out;
};

/** A limit's measured quantity over one result, one wave per distinct place it can be measured at. */
function measure(part: WatchPart, of: LimitOf, s: Signals): Got[] {
  const n = s.plot.points;
  if (of.kind === "power") return [powerOf(part, s)];
  if (of.kind === "voltage") {
    const nodeOf = (name: string) => [...new Set(symbolPins(part, name).map((p) => p.node).filter((x): x is string => x !== undefined))];
    const lows = nodeOf(of.minus), low = lows.map((x) => s.volts(x)).find(Boolean);
    if (!symbolPins(part, of.minus).length) return [{ why: `the symbol has no pin ${of.minus}` }];
    if (!lows.length) return [{ why: `its pin ${of.minus} isn't connected` }];
    if (!low) return [{ why: `this run didn't keep the voltage at ${of.minus}` }];
    return of.plus.flatMap((name): Got[] => {
      if (!symbolPins(part, name).length) return [{ why: `the symbol has no pin ${name}` }];
      // An open pin has no voltage anyone put on it.
      return nodeOf(name).map((x) => ((v) => (v ? { wave: of.size ? map(n, (i) => Math.abs(v[i]! - low[i]!)) : low === v ? new Float64Array(n) : map(n, (i) => v[i]! - low[i]!) } : { why: `this run didn't keep the voltage at ${name}` }))(s.volts(x)));
    });
  }
  if (!part.elements.length) return [{ why: "it has no model, so it draws no current here" }];
  const sums = of.pins.map((name): Got => {
    const pins = symbolPins(part, name);
    if (!pins.length) return { why: `the symbol has no pin ${name}` };
    // Pins that carry one name share its current; a part's units may each have them.
    const got: { wave: Wave; sign: number }[] = [];
    for (const el of part.elements) for (let k = 0; k < el.pins.length; k++) {
      if (!pins.some((p) => p.number === el.pins[k]!.pin)) continue;
      const w = s.into(el, k);
      if (!w) return { why: "no currents in this run" };
      got.push(w);
    }
    if (!got.length) return pins.every((p) => p.node === undefined) ? { wave: new Float64Array(n) } : { why: `its model has no pin ${name}` };
    return { wave: map(n, (i) => got.reduce((t, g) => t + g.sign * g.wave[i]!, 0)) };
  });
  const bad = sums.find((x) => "why" in x);
  const shape = (w: Wave) => (of.size ? map(n, (i) => Math.abs(w[i]!)) : of.out ? map(n, (i) => -w[i]!) : w);
  if (!of.sum) return sums.map((x) => ("why" in x ? x : { wave: shape(x.wave) }));
  return bad ? [bad] : [{ wave: shape(map(n, (i) => sums.reduce((t, x) => t + (x as { wave: Wave }).wave[i]!, 0))) }];
}

/** What a part turns into heat: volts times current into every pin. */
function powerOf(part: WatchPart, s: Signals): Got {
  const n = s.plot.points;
  if (!part.elements.length) return { why: "it has no model, so it draws no current here" };
  const terms: { v: Wave; i: Wave; sign: number }[] = [];
  for (const el of part.elements) for (let k = 0; k < el.pins.length; k++) {
    const i = s.into(el, k), v = s.volts(el.pins[k]!.node);
    if (!i) return { why: "no currents in this run" };
    if (!v) return { why: `this run didn't keep the voltage at its pin ${el.pins[k]!.pin}` };
    terms.push({ v, i: i.wave, sign: i.sign });
  }
  // What goes in must come out: a simple model whose output current comes from nowhere has no power to speak of.
  let left = 0, most = 0;
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (const t of terms) {
      const x = t.sign * t.i[i]!;
      sum += x;
      most = Math.max(most, Math.abs(x));
    }
    left = Math.max(left, Math.abs(sum));
  }
  // Under a nanoamp is the solver's own rounding, no heat.
  if (left > 0.01 * most + 1e-9) return { why: "its model's currents don't add up to zero, so its power can't be told" };
  return { wave: map(n, (i) => terms.reduce((t, x) => t + x.sign * x.i[i]! * x.v[i]!, 0)) };
}

interface Over { from: number; to: number; start: number; end: number; peak: number; at: number; open: boolean }

/** The stretches where `past` is over 0 and somewhere over the tolerance, with their ends between the points. */
function stretches(x: Wave, n: number, past: (i: number) => number, tol: (i: number) => number): Over[] {
  const out: Over[] = [];
  const cross = (a: number, b: number) => x[a]! + ((x[b]! - x[a]!) * (0 - past(a))) / (past(b) - past(a));
  for (let i = 0; i < n; i++) {
    if (!(past(i) > 0)) continue;
    const from = i;
    let sure = false, at = i;
    for (; i < n && past(i) > 0; i++) {
      if (past(i) > tol(i)) sure = true;
      if (past(i) > past(at)) at = i;
    }
    if (sure) out.push({ from, to: i - 1, start: from ? cross(from - 1, from) : x[0]!, end: i < n ? cross(i - 1, i) : x[n - 1]!, peak: past(at), at, open: i >= n });
  }
  return out;
}

/** The mean of a wave from x[a] on. */
function mean(x: Wave, w: Wave, a: number): number {
  let area = 0;
  for (let i = a + 1; i < x.length; i++) area += ((w[i]! + w[i - 1]!) / 2) * (x[i]! - x[i - 1]!);
  const t = x[x.length - 1]! - x[a]!;
  return t > 0 ? area / t : w[w.length - 1]!;
}

export interface JudgeOptions {
  mode: LimitMode;
  /** Per result: the time step of a run that starts from given values (`uic`). */
  uicStep?: (plot: number) => number | undefined;
  /** What the results don't hold for this run as a whole ("with digital parts…"), said where currents are missing. */
  noCurrents?: string;
}

/** Judge a run's results. Nothing is changed: `cutAtLimit` does the stopping. */
export function judgeLimits(parts: WatchPart[], plots: RawPlot[], o: JudgeOptions): LimitReport {
  const findings: LimitFinding[] = [], checked = new Map<string, Set<string>>(), missing = new Map<string, LimitReport["notChecked"][number]>();
  const no = (ref: string, why: string, what?: string) => {
    const k = `${ref}\n${why}\n${/^no currents|no model/.test(why) ? "" : what ?? ""}`, had = missing.get(k);
    if (!had) missing.set(k, { ref, ...(what ? { what } : {}), why });
    else if (what && had.what && !had.what.split(", ").includes(what)) had.what += `, ${what}`;
  };
  const notSimulated = new Set<string>();
  for (const p of parts) {
    if (!p.record) { no(p.ref, p.why ?? "Qixi has no datasheet record for it"); continue; }
    for (const x of p.record.limits.notSimulated) notSimulated.add(x);
    for (const x of p.record.limits.notChecked) no(p.ref, x.why, x.what);
    if (!p.record.limits.limits.length && !p.record.limits.notChecked.length) no(p.ref, "its datasheet record has no limits");
  }
  const kindOf = (p: RawPlot) => (/^operating point/i.test(p.plotname) ? "op" : /^transient/i.test(p.plotname) ? "tran" : /^dc/i.test(p.plotname) && !p.complex ? "dc" : undefined);
  const judged = plots.map((p, i) => ({ p, i, kind: kindOf(p) })).filter((x) => x.p.points > 0);
  const withLimits = parts.filter((p) => p.record?.limits.limits.length);
  for (const { p } of judged.filter((x) => !x.kind)) for (const part of withLimits) no(part.ref, `an ${/^ac/i.test(p.plotname) ? "AC" : p.plotname} result has no voltages and currents to compare, only how they change`);

  for (const { p: plot, i: index, kind } of judged) {
    if (!kind) continue;
    const s = new Signals(plot), n = plot.points;
    const x: Wave = kind === "op" ? new Float64Array(n) : plot.vectors[0]!.real;
    const xName = kind === "op" ? undefined : kind === "tran" ? "time" : plot.vectors[0]!.name.replace(/-sweep$/, "");
    const step = kind === "tran" ? o.uicStep?.(index) : undefined;
    const settles = (e: Over) => step !== undefined && !e.open && Math.abs(x[0]!) <= step && span(x[0]!, e.start) <= step && span(x[0]!, e.end) <= SETTLE_STEPS * step;
    // A down-going sweep counts the same way.
    const span = (a: number, b: number) => Math.abs(b - a);
    for (const part of withLimits) {
      const groups = new Map<string, PartLimit[]>();
      for (const l of part.record!.limits.limits) groups.set(l.group, [...(groups.get(l.group) ?? []), l]);
      const waves = new Map<string, Got[]>();
      for (const group of groups.values()) {
        const wavesOf = (l: PartLimit) => {
          const k = JSON.stringify(l.of);
          return waves.get(k) ?? (waves.set(k, measure(part, l.of, s)), waves.get(k)!);
        };
        const base = (l: PartLimit, side: "over" | "under", limit: number) => ({
          ref: part.ref, part: part.part, what: l.what, limitId: l.id, ...(l.page !== undefined ? { page: l.page } : {}), ...(l.given ? { given: l.given } : {}), unit: l.unit, side, limit, plot: index, ...(xName ? { x: xName } : {}), ...(part.standIn ? { standIn: part.standIn } : {}),
        });
        const usable = group.filter((l) => {
          const got = wavesOf(l), bad = got.filter((g): g is { why: string } => "why" in g);
          for (const b of bad) no(part.ref, b.why === "no currents in this run" ? (o.noCurrents ?? b.why) : b.why, l.what);
          if (!got.some((g) => "wave" in g)) return false;
          const ends = [l.min, l.max].filter((b) => b?.above);
          const lost = ends.find((b) => !boundWave(part, b!, l, s));
          if (lost) { no(part.ref, `the voltage at ${lost.above}, which this limit counts from, isn't in the results`, l.what); return false; }
          const seen = checked.get(part.ref) ?? new Set();
          checked.set(part.ref, seen.add(`${l.id} ${l.what}`));
          return true;
        });
        for (const side of ["over", "under"] as const) {
          const end = (l: PartLimit) => (side === "over" ? l.max : l.min);
          const rows = usable.filter((l) => end(l));
          // Without time (a steady state) a load that goes on is the value itself.
          const instant = rows.filter((l) => l.time.kind === "moment" || (kind !== "tran" && l.time.kind === "heat"));
          const pulses = rows.filter((l) => l.time.kind === "pulse");
          const at = (l: PartLimit): ((i: number) => number) => {
            const b = end(l)!, a = b.above ? boundWave(part, b, l, s)! : undefined;
            return a ? (i) => a[i]! + b.value : () => b.value;
          };
          const places = Math.max(0, ...instant.map((l) => wavesOf(l).length));
          for (let k = 0; k < places; k++) {
            const runs = instant.flatMap((l) => {
              const g = wavesOf(l)[k];
              if (!g || !("wave" in g)) return [];
              const limit = at(l), w = g.wave, past = (i: number) => (side === "over" ? w[i]! - limit(i) : limit(i) - w[i]!);
              return [{ l, w, limit, over: stretches(x, n, past, (i) => Math.max(RELTOL * Math.abs(limit(i)), LEAST[l.unit])) }];
            });
            const hit = runs.filter((r) => r.over.length);
            if (!hit.length) continue;
            // Two rows for one thing (single or repeated, case or ambient): over the looser one is over both.
            const all = hit.length === runs.length, size = (r: (typeof runs)[number]) => (side === "over" ? r.limit(0) : -r.limit(0));
            const row = hit.reduce((a, b) => (size(b) > size(a) ? b : a));
            let over = row.over;
            let sure: LimitFinding["sure"] = all ? "passed" : "depends", note = all ? undefined : `another row of its datasheet allows ${formatSi(Math.max(...runs.filter((r) => !r.over.length).map((r) => Math.abs(r.limit(0)))), row.l.unit)}`;
            // A pulse limit for the same thing allows more for a short time.
            if (kind === "tran" && pulses.length) {
              const fits = (e: Over) => pulses.find((l) => {
                const g = wavesOf(l)[k];
                if (!g || !("wave" in g) || l.time.kind !== "pulse" || span(e.start, e.end) > l.time.seconds) return false;
                const lim = at(l);
                for (let i = e.from; i <= e.to; i++) if ((side === "over" ? g.wave[i]! - lim(i) : lim(i) - g.wave[i]!) > RELTOL * Math.abs(lim(i))) return false;
                return true;
              });
              const fit = over.map(fits), rest = over.filter((_, i) => !fit[i]);
              if (!rest.length) {
                const f = fit[0]!, t = f.time as { seconds: number; duty?: number };
                const on = over.reduce((a, e) => a + span(e.start, e.end), 0) / span(x[0]!, x[n - 1]!);
                if (over.length === 1 || (t.duty !== undefined && on <= t.duty)) continue;
                sure = "depends";
                note = `each is within the pulse limit of ${formatSi(Math.abs(end(f)!.value), f.unit)} for ${formatSi(t.seconds, "s")}, but it came ${over.length} times${t.duty !== undefined ? ` and took ${Math.round(on * 100)} % of the time, over the ${Math.round(t.duty * 100)} % it is given for` : " and the record doesn't say how often is allowed"}`;
              } else over = rest;
            }
            // Settling at the start isn't when the circuit itself went over: said only when there is nothing else.
            const settling = over.every(settles);
            if (!settling) over = over.filter((e) => !settles(e));
            const worst = over.reduce((a, b) => (b.peak > a.peak ? b : a)), last = over[over.length - 1]!;
            findings.push({
              ...base(row.l, side, row.limit(worst.at)), value: row.w[worst.at]!, by: worst.peak, sure, ...(note ? { note } : {}),
              ...(kind === "op" ? {} : { from: over[0]!.start, total: over.reduce((a, e) => a + span(e.start, e.end), 0), times: over.length, longest: Math.max(...over.map((e) => span(e.start, e.end))), ...(last.open ? { open: true as const } : {}) }),
              ...(settling ? { settling: true as const } : {}),
            });
          }
          // A load that goes on: its average, still there at the end of the run.
          if (kind !== "tran") continue;
          const heat = rows.filter((l) => l.time.kind === "heat");
          const spots = Math.max(0, ...heat.map((l) => wavesOf(l).length));
          for (let k = 0; k < spots && n > 1; k++) {
            const sized = heat.flatMap((l) => ((g) => (g && "wave" in g ? [{ l, w: g.wave, limit: Math.abs(end(l)!.value) }] : []))(wavesOf(l)[k])).sort((a, b) => a.limit - b.limit);
            if (!sized.length) continue;
            const strict = sized[0]!, loose = sized[sized.length - 1]!, T = x[n - 1]! - x[0]!;
            const from = (part: number) => { let i = 0; while (i < n - 2 && x[i]! - x[0]! < part * T) i++; return i; };
            const size = (w: Wave, a: number) => (side === "over" ? 1 : -1) * mean(x, w, a);
            const late = (r: typeof strict) => Math.min(size(r.w, from(0.5)), size(r.w, from(0.75)));
            const pick = [loose, strict].find((r) => late(r) > r.limit * (1 + RELTOL));
            const whole = size(strict.w, 0);
            if (pick) {
              const avg = size(pick.w, from(0.5));
              findings.push({ ...base(pick.l, side, pick.limit), value: avg, by: avg - pick.limit, sure: pick === loose || loose.limit === strict.limit ? "passed" : "depends", heat: true, total: T, ...(pick !== loose && loose.limit !== strict.limit ? { note: `another row of its datasheet allows ${formatSi(loose.limit, loose.l.unit)}` } : {}) });
            } else if (whole > strict.limit * (1 + RELTOL)) findings.push({ ...base(strict.l, side, strict.limit), value: whole, by: whole - strict.limit, sure: "short", heat: true, total: T });
          }
        }
      }
    }
  }
  const order = { passed: 0, depends: 1, short: 2 };
  const stops = new Map<number, number>();
  for (const f of findings) if (isStop(f) && f.from !== undefined) stops.set(f.plot, earlier(plots[f.plot]!, stops.get(f.plot), f.from));
  for (const f of findings) {
    const t = stops.get(f.plot);
    if (t !== undefined && f.from !== undefined && Math.abs(f.from - t) > 0 && earlier(plots[f.plot]!, t, f.from) === t) f.after = true;
  }
  findings.sort((a, b) => a.plot - b.plot || Number(!!a.settling) - Number(!!b.settling) || order[a.sure] - order[b.sure] || Number(!!a.heat) - Number(!!b.heat) || Math.abs((a.from ?? 0) - (plots[a.plot]!.vectors[0]?.real[0] ?? 0)) - Math.abs((b.from ?? 0) - (plots[b.plot]!.vectors[0]?.real[0] ?? 0)));
  return {
    limitsSchemaVersion: 1, mode: o.mode, findings,
    stopped: o.mode === "stop" ? [...stops].map(([plot, at]) => ({ plot, x: at })) : [],
    checked: parts.filter((p) => checked.has(p.ref)).map((p) => ({ ref: p.ref, part: p.part, limits: checked.get(p.ref)!.size, ...(p.standIn ? { standIn: p.standIn } : {}) })),
    notChecked: [...missing.values()],
    notSimulated: [...notSimulated],
  };
}

/** The wave a bound like "VDD + 4 V" is counted from, against the limit's own lower pin. */
function boundWave(part: WatchPart, { above = "", to }: LimitBound, l: PartLimit, s: Signals): Wave | undefined {
  const minus = to ?? (l.of.kind === "voltage" ? l.of.minus : above);
  const got = pinKey(above) === pinKey(minus) ? { wave: new Float64Array(s.plot.points) } : measure(part, { kind: "voltage", plus: [above], minus }, s)[0];
  return got && "wave" in got ? got.wave : undefined;
}

const earlier = (p: RawPlot, a: number | undefined, b: number) => {
  const x0 = p.vectors[0]!.real[0]!;
  return a === undefined || Math.abs(b - x0) < Math.abs(a - x0) ? b : a;
};

/** Findings a run stops at: a limit certainly passed at a moment. A load that goes on, a doubtful row and settling are said, not stopped at. */
export const isStop = (f: LimitFinding) => f.sure === "passed" && !f.heat && !f.settling;

/** The results up to the first limit passed (each result up to its own). A new list; the same plots where nothing is cut. */
export function cutAtLimit(plots: RawPlot[], report: LimitReport): RawPlot[] {
  return plots.map((p, i) => {
    const at = report.stopped.find((s) => s.plot === i);
    if (!at) return p;
    const x = p.vectors[0]!.real, d = Math.abs(at.x - x[0]!);
    // The first point at or past it, so the plot shows the limit being reached.
    let n = x.findIndex((v) => Math.abs(v - x[0]!) >= d) + 1;
    if (n < 1) n = x.length;
    n = Math.max(n, Math.min(2, x.length));
    return n >= x.length ? p : { ...p, points: n, vectors: p.vectors.map((v) => ({ ...v, real: v.real.slice(0, n), ...(v.imag ? { imag: v.imag.slice(0, n) } : {}) })) };
  });
}

// ---------- In words ----------

const num = (v: number, unit: string) => formatSi(v, unit, 3);

/** "U2 (CP2102-GMR) may be damaged: VBUS voltage reached 6.91 V, 1.11 V over its limit of 5.8 V (datasheet p5), from 12.3 µs, for 4.1 µs." */
export function limitText(f: LimitFinding): string {
  const who = `${f.ref} (${f.part}${f.standIn ? ", a stand-in model" : ""})`, xUnit = f.x === "time" ? "s" : f.x && /^i/i.test(f.x) ? "A" : "V";
  const page = f.page !== undefined ? ` (datasheet p${f.page})` : "";
  const given = f.given ? `; given for: ${f.given}` : "";
  if (f.heat && f.total !== undefined) {
    const t = num(f.total, "s");
    return f.sure === "short"
      ? `${who}: can't be judged from a run this short: ${f.what} averaged ${num(f.value, f.unit)} over ${t}, over its limit of ${num(f.limit, f.unit)} for a load that goes on${page}.`
      : `${who} may be damaged if this goes on: ${f.what} averages ${num(f.value, f.unit)} in the second half of this ${t} run, ${num(f.by, f.unit)} over its limit of ${num(f.limit, f.unit)}${page}${f.note ? `; ${f.note}` : ""}${given}.`;
  }
  const how = `${f.what} reached ${num(f.value, f.unit)}, ${num(f.by, f.unit)} ${f.side} its limit of ${num(f.limit, f.unit)}${page}`;
  const when = f.from === undefined ? " at the operating point" : f.x !== "time" ? `, from ${f.x} = ${num(f.from, xUnit)}` : `, from ${num(f.from, "s")}, ${f.open && f.times === 1 ? "until the end of the results" : `for ${num(f.total!, "s")}${f.times! > 1 ? ` in ${f.times} goes (longest ${num(f.longest!, "s")})` : ""}`}`;
  const start = f.settling ? `${who}: only while the start values settle, so probably not real: ` : f.sure === "depends" ? `${who} may be over a limit: ` : `${who} may be damaged: `;
  return `${start}${how}${when}${f.note ? `; ${f.note}` : ""}${f.after ? ". After the first limit passed, so not to be trusted" : ""}.`;
}

/** The report's first line: what was found, and how much was looked at. */
export function limitSummary(r: LimitReport): string {
  const hit = [...new Set(r.findings.filter((f) => f.sure === "passed" && !f.settling).map((f) => f.ref))];
  const n = r.checked.reduce((t, c) => t + c.limits, 0), left = new Set(r.notChecked.map((x) => x.ref));
  const looked = r.checked.length ? `${n} limit${n === 1 ? "" : "s"} of ${r.checked.length} part${r.checked.length === 1 ? "" : "s"} compared` : "no part's limits could be compared";
  const head = hit.length ? `Past a datasheet limit: ${hit.join(", ")}` : r.checked.length ? (r.findings.length ? "No datasheet limit certainly passed" : "No datasheet limit passed") : "Datasheet limits not checked";
  return `${head} (${looked}${left.size ? `; something not checked on ${left.size} part${left.size === 1 ? "" : "s"}` : ""}).`;
}

/** Everything not checked, a line per reason: "R1, R2: Qixi has no datasheet record for it". */
export function notCheckedLines(r: LimitReport): string[] {
  const by = new Map<string, string[]>();
  for (const x of r.notChecked) by.set(x.why, [...(by.get(x.why) ?? []), x.what ? `${x.ref} ${x.what}` : x.ref]);
  return [...by].map(([why, who]) => `${who.join("; ")}: ${why}`);
}

/** The whole report as an answer: what was passed, where the results stop, and what nobody looked at. `most`: findings listed. */
export function limitLines(r: LimitReport, most = 12): string[] {
  const at = (f: LimitFinding) => (f.point !== undefined ? `Point ${f.point}${f.test ? ` ${f.test}` : ""}: ` : "");
  const stopped = r.stopped.length || (r.mode === "stop" && r.findings.some((f) => f.point !== undefined && f.from !== undefined && isStop(f)));
  const standIns = r.checked.filter((c) => c.standIn).map((c) => c.ref);
  return [
    limitSummary(r),
    ...(stopped ? ["The results stop at the first limit passed: what comes after can't be trusted. Run it again past the limits to see what else would be hit."] : []),
    ...r.findings.slice(0, most).map((f) => `- ${at(f)}${limitText(f)}`),
    ...(r.findings.length > most ? [`- … ${r.findings.length - most} more`] : []),
    ...(standIns.length ? [`Compared with a stand-in model, not the real part's: ${standIns.join(", ")}.`] : []),
    ...(r.notChecked.length ? ["Not checked:", ...notCheckedLines(r).map((l) => `- ${l}`)] : []),
    ...(r.notSimulated.length ? [`Not in a circuit simulation: ${r.notSimulated.join(", ")}.`] : []),
  ];
}
