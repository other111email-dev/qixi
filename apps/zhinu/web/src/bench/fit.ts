/**
 * "Fit it to the signal" for a shared scope (Qixi Q0116): V/div goes up and the trace moves, by the ordinary settings,
 * until nothing is cut off. The scope's own automatic setup isn't used: it changes more than this, and the tab doesn't
 * let it through.
 *
 * The scope keeps its trigger's level in divisions, so V/div carries it along (docs/lab-hantek/README.md): each step sets
 * it where the signal is, and at the end the old level comes back if the signal still crosses it.
 * What doesn't end well is put back, unless somebody else changed the settings meanwhile: theirs stay.
 */
import { type LabChanged, type LabScopeSettings, type LabSharedFrame, sameSettings, siFormat } from "@zhinu/core";

/** Chosen: enough to get from 2 mV/div to a signal of 5 V, by two values of V/div a step. */
export const FIT_STEPS = 6;
/** The largest V/div offered for this kind of scope, as in the strip's list. */
const MOST = 100;

/** 1, 2, 5, 10 … and what it has now, if that is none of them. */
export function steps(from: number, to: number, now?: number): number[] {
  const out: number[] = [];
  for (let e = Math.floor(Math.log10(from)); e <= Math.ceil(Math.log10(to)); e++) for (const m of [1, 2, 5]) {
    const v = Number(`${m}e${e}`);
    if (v >= from * 0.999 && v <= to * 1.001) out.push(v);
  }
  return now === undefined || out.some((v) => Math.abs(v - now) < 1e-6 * v) ? out : [...out, now].sort((a, b) => a - b);
}

type Channels = NonNullable<LabScopeSettings["channels"]>;

const traceOf = (f: Pick<LabSharedFrame, "plot">, channel: number) => f.plot.traces.find((t) => t.name === `CH${channel}`);
const seenOf = (t: { y: readonly (number | null)[] }) => t.y.filter((v): v is number => typeof v === "number" && Number.isFinite(v));

/** The next settings for the channels that are cut off; undefined when none is, or none can go further. */
export function nextFit(f: Pick<LabSharedFrame, "cut" | "plot" | "settings">): Channels | undefined {
  const out: Channels = {};
  for (const { channel } of f.cut ?? []) {
    const now = f.settings.channels?.[channel], t = traceOf(f, channel), c = t?.cut;
    if (!now?.scale || !c) continue;
    const larger = steps(0.002, MOST).filter((v) => v > now.scale! * 1.001);
    const top = c.sides.includes("^"), bottom = c.sides.includes("_");
    const seen = seenOf(t);
    // Past one end: the other end of the signal (or, out of sight, where the range ended) goes three divisions from the middle, which leaves eight for the rest.
    const from = top ? (seen.length ? Math.min(...seen) : c.high) : seen.length ? Math.max(...seen) : c.low;
    const place = (scale: number) => Number((top ? -from - 3 * scale : -from + 3 * scale).toPrecision(4));
    // Past both ends, nothing of it in sight, or moved already: no telling how far it goes, so two values up. Else one.
    const far = (top && bottom) || !seen.length || Math.abs(place(now.scale) - (now.offset ?? 0)) < now.scale / 2;
    const scale = larger[Math.min(far ? 1 : 0, larger.length - 1)] ?? now.scale;
    if (top && bottom) {
      if (scale !== now.scale) out[channel] = { scale };
      continue;
    }
    const offset = place(scale);
    if (scale !== now.scale || Math.abs(offset - (now.offset ?? 0)) > scale / 10) out[channel] = { scale, offset };
  }
  return Object.keys(out).length ? out : undefined;
}

const at = (c: Channels[string]) => [...(c.scale !== undefined ? [`${siFormat(c.scale)}V/div`] : []), ...(c.offset !== undefined ? [`position ${siFormat(c.offset, 3)}V`] : [])].join(", ");
/** "CH1 500mV/div, position -340mV; trigger at 2.28V" */
export const inWords = (s: LabScopeSettings) => [...Object.entries(s.channels ?? {}).map(([ch, c]) => `CH${ch} ${at(c)}`), ...(s.trigger?.level !== undefined ? [`trigger at ${siFormat(s.trigger.level, 3)}V`] : [])].join("; ");
const near = (a: number | undefined, b: number | undefined, by: number) => Math.abs((a ?? 0) - (b ?? 0)) <= by;
/** The level lands on 25ths of a division; a level closer than one of them to an end of the signal isn't inside it. */
const grain = (s: LabScopeSettings, ch: number) => (s.channels?.[ch]?.scale ?? 1) / 25;
const levelIn = (level: number, low: number, high: number, by: number) => (level > low + by && level < high - by ? level : (low + high) / 2);

/**
 * Where the trigger's level is sure to meet what is known of a signal that is cut off: the old one if it can stay, else
 * the nearest that can. `scale` is the V/div it is set with: the level lands on that one's steps, so it stays one of them
 * inside an end of the signal that is in sight. Past an edge where it was cut off the signal goes on.
 */
function reach(f: LabSharedFrame, ch: number, level: number, scale: number): number {
  const t = traceOf(f, ch), c = t?.cut;
  if (!t || !c) return level;
  const seen = seenOf(t), under = c.sides.includes("_"), over = c.sides.includes("^"), by = scale / 25;
  // Nothing of it in sight and only past one end: beyond that end, where the old level may be already.
  if (!seen.length && under !== over) return Number((over ? Math.max(level, c.high + by) : Math.min(level, c.low - by)).toPrecision(4));
  const low = under ? c.low : Math.min(...seen) + by, high = over ? c.high : Math.max(...seen) - by;
  return Number((low > high ? (low + high) / 2 : Math.max(low, Math.min(high, level))).toPrecision(4));
}

export interface FitWith {
  /** Take the scope for this Fit: one at a time. Throws who has it. */
  begin(): Promise<LabScopeSettings>;
  /** The newest trace after this one. */
  frame(after: number): Promise<LabSharedFrame>;
  /** Set, unless the settings aren't `was` any more. */
  set(s: LabScopeSettings, was?: LabScopeSettings): Promise<{ settings: LabScopeSettings; n: number; changed?: LabChanged }>;
  /** The settings the scope has now. */
  settings(): Promise<LabScopeSettings>;
  /** Let go of the scope; whether the settings still are `was`. */
  end(was?: LabScopeSettings): Promise<{ changed?: LabChanged }>;
  say(text: string): void;
  /** False: whoever pressed it wants it to stop. */
  on(): boolean;
}

/**
 * After a step that broke off halfway: whether every setting is still as it was before the step or as the step asked. The
 * scope rounds a position and a level to 25ths of a division, and carries the level along with V/div. Whether
 * it carries the position too isn't known (docs/lab-hantek/README.md, reading d), so a carried one counts as the step's.
 */
function ofStep(now: LabScopeSettings, was: LabScopeSettings, asked: LabScopeSettings): boolean {
  const channels = { ...now.channels }, trigger = { ...now.trigger };
  for (const [ch, to] of Object.entries(asked.channels ?? {})) {
    const { scale, offset, ...rest } = channels[ch] ?? {}, old = was.channels?.[ch];
    channels[ch] = rest;
    const by = (Math.max(scale ?? 0, old?.scale ?? 0) / 25) * 0.51;
    if (scale !== undefined && ![old?.scale, to.scale].some((v) => v !== undefined && near(scale, v, 1e-6 * v))) return false;
    if (offset !== undefined && ![old?.offset, to.offset, old?.offset !== undefined && old.scale && scale ? (old.offset * scale) / old.scale : undefined].some((v) => v !== undefined && near(offset, v, by))) return false;
  }
  const source = was.trigger?.source ?? 1, s0 = was.channels?.[source]?.scale, s1 = now.channels?.[source]?.scale, l0 = was.trigger?.level;
  if (trigger.level !== undefined) {
    const carried = l0 !== undefined && s0 && s1 ? (l0 * s1) / s0 : undefined;
    if (![l0, asked.trigger?.level, carried].some((v) => v !== undefined && near(trigger.level, v, (Math.max(s0 ?? 0, s1 ?? 0) / 25) * 0.51))) return false;
    delete trigger.level;
  }
  return sameSettings({ ...now, channels, trigger }, was);
}

/** Why it ended without fitting, with nothing wrong in the page. */
class Ends extends Error {}

/** Step by step, each looked at in a trace taken after it. `say` hears each step before it is set. The answer says how it ended, in words. */
export async function fitScope(after: number, o: FitWith): Promise<{ fits: boolean; text: string }> {
  let before: LabScopeSettings;
  try {
    before = await o.begin();
  } catch (e) {
    return { fits: false, text: (e as Error).message };
  }
  const source = before.trigger?.source ?? 1, level = before.trigger?.level;
  const touched = new Set<string>();
  let ended = false;
  /** What the last step left; undefined after a step that broke off, when nobody knows. */
  let held: LabScopeSettings | undefined = before;
  /** The step that broke off, and what was there before it. */
  let half: { was: LabScopeSettings; asked: LabScopeSettings } | undefined;
  /** The channels it changed, and the trigger where that is one of them, as they were. */
  const old = (): LabScopeSettings => ({
    channels: Object.fromEntries([...touched].map((ch) => [ch, { ...(before.channels?.[ch]?.scale !== undefined ? { scale: before.channels[ch].scale } : {}), ...(before.channels?.[ch]?.offset !== undefined ? { offset: before.channels[ch].offset } : {}) }])),
    ...(touched.has(String(source)) && level !== undefined ? { trigger: { level } } : {}),
  });
  const theirs = (c: LabChanged) => {
    const what = c.you ? "You changed the settings in another window" : c.by ? `${c.by} changed the settings` : c.unknown ? "The settings were changed, by whom isn't known" : "The settings were changed, on the scope itself it seems";
    return `${what}, and they stay as they are now.${touched.size ? ` Before Fit it was ${inWords(old())}.` : ""}`;
  };
  const stopped = (c: LabChanged) => ({ fits: false, text: `Stopped. ${theirs(c)}` });
  const set = async (s: LabScopeSettings) => {
    const was = held!;
    half = { was, asked: s };
    held = undefined;
    const r = await o.set(s, was);
    half = undefined;
    if (!r.changed) held = r.settings;
    return r;
  };
  try {
    let f: LabSharedFrame;
    for (let step = 1; ; step++) {
      if (!o.on()) throw new Ends("Stopped.");
      f = await o.frame(after);
      if (!o.on()) throw new Ends("Stopped.");
      if (!f.cut?.length) break;
      const still = (why: string) => new Ends(`It still doesn't fit: ${f.cut!.map((c) => `CH${c.channel} is cut off at ${siFormat(f.settings.channels?.[c.channel]?.scale ?? NaN)}V/div`).join(", ")}, ${why}`);
      if (step > FIT_STEPS) throw still(`after ${FIT_STEPS} steps.`);
      const to = nextFit(f);
      if (!to) throw still("and there is no larger V/div to set.");
      o.say(`Step ${step}: ${inWords({ channels: to })}`);
      for (const ch of Object.keys(to)) touched.add(ch);
      const was = f.settings.channels ?? {};
      const r = await set({ channels: to, ...(to[source] && level !== undefined ? { trigger: { level: reach(f, source, level, to[source]!.scale!) } } : {}) });
      if (r.changed) return stopped(r.changed);
      const is = r.settings.channels ?? {};
      if (Object.keys(to).every((ch) => near(is[ch]?.scale, was[ch]?.scale, 1e-6) && near(is[ch]?.offset, was[ch]?.offset, (was[ch]?.scale ?? 1) / 25))) throw still("and the scope took no other setting.");
      after = r.n;
    }
    let text = touched.size ? "It fits now." : "Nothing is cut off any more.";
    if (touched.has(String(source)) && level !== undefined) {
      const m = f.measured.find((x) => x.channel === source), by = grain(held!, source);
      const to = m?.low !== undefined && m.high !== undefined ? Number(levelIn(level, m.low, m.high, by).toPrecision(4)) : level;
      if (!near(held!.trigger?.level, to, by * 0.6)) {
        o.say(`Trigger at ${siFormat(to, 3)}V`);
        const r = await set({ trigger: { level: to } });
        if (r.changed) return stopped(r.changed);
      }
      const now = held!.trigger?.level;
      if (now !== undefined && !near(now, to, by * 1.1)) text += ` But the scope left its trigger at ${siFormat(now, 3)}V instead of ${siFormat(to, 3)}V: set the trigger level yourself.`;
    }
    ended = true;
    // It fits, whether or not the scope could still be let go of.
    const { changed } = await o.end(held).catch((): { changed?: LabChanged } => ({}));
    if (changed) return stopped(changed);
    const probes = [...touched].flatMap((ch) => (held!.channels?.[ch]?.probe ?? 1) !== 1 ? [`CH${ch} is set to a ${held!.channels![ch]!.probe}x probe on the scope: check the switch on the probe.`] : []);
    return { fits: true, text: [text, ...probes].join(" ") };
  } catch (e) {
    const why = e instanceof Ends ? e.message : `Stopped: ${(e as Error).message.replace(/[.\s]*$/, ".")}`;
    if (!touched.size) return { fits: false, text: why };
    try {
      // Halfway through a step nobody knows what is there: read it, and leave what neither the step nor Fit made.
      if (half) {
        const now = await o.settings();
        if (!ofStep(now, half.was, half.asked)) {
          ended = true;
          const { changed } = await o.end(half.was).catch((): { changed: LabChanged } => ({ changed: { unknown: true } }));
          return { fits: false, text: `${why} ${theirs(changed ?? {})}` };
        }
        held = now;
      }
      const to = old(), r = await o.set(to, held);
      if (r.changed) return { fits: false, text: `${why} ${theirs(r.changed)}` };
      const back = Object.entries(to.channels!).every(([ch, c]) => near(r.settings.channels?.[ch]?.scale, c.scale, 1e-6) && near(r.settings.channels?.[ch]?.offset, c.offset, (c.scale ?? 1) / 25)) && (!to.trigger || near(r.settings.trigger?.level, level, grain(before, source)));
      if (back) return { fits: false, text: `${why} The settings are back as they were: ${inWords(to)}.` };
    } catch {
      // not allowed any more, or the scope is gone
    }
    return { fits: false, text: `${why} The settings couldn't be put back. Before Fit it was ${inWords(old())}.` };
  } finally {
    if (!ended) await o.end().catch(() => undefined);
  }
}
