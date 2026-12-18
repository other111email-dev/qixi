/**
 * The companion's rules (D0131) as plain functions of a clock, so they can be
 * tested with a fake one: the break timer, the night hours, Zhinü's mood, the
 * sky and the weather. Nothing here reads the time, the network or the DOM;
 * the scene passes `now` in.
 *
 * Moods come from session state only (edits, agents working, checks passing
 * or failing, input or no input), never from watching the person.
 */
import { COMPANION_DEFAULTS, type CompanionSettings } from "./settings.ts";

export const MIN = 60_000;
/** No input for this long counts as a break (D0131). */
export const IDLE_BREAK = 5 * MIN;
/** How long to wait after the last input before a suggestion shows, so it never lands mid-drag or mid-word. */
export const PAUSE_BEFORE_BUBBLE = 2_000;
export const SNOOZE = 10 * MIN;
/** A tick longer than this (a sleeping laptop, a hidden tab) adds only this much active time. */
const MAX_TICK = MIN;

export const settingsOf = (s: Partial<CompanionSettings> | undefined): CompanionSettings => ({ ...COMPANION_DEFAULTS, ...s });

// ── Night ────────────────────────────────────────────────────────────────────

/** Whether a local time is in the night hours (which may wrap past midnight). */
export function isNight(now: Date, s: Pick<CompanionSettings, "nightFrom" | "nightTo">): boolean {
  const h = now.getHours();
  if (s.nightFrom === s.nightTo) return false;
  return s.nightFrom < s.nightTo ? h >= s.nightFrom && h < s.nightTo : h >= s.nightFrom || h < s.nightTo;
}

/** Which night a time belongs to (the date it started), so "it's late" is said once per night. */
export function nightKey(now: Date, s: Pick<CompanionSettings, "nightFrom" | "nightTo">): string {
  const d = new Date(now);
  if (s.nightFrom > s.nightTo && now.getHours() < s.nightTo) d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

// ── Breaks ───────────────────────────────────────────────────────────────────

export interface BreakState {
  /** Active use since the last break (ms). */
  active: number;
  lastInput: number;
  lastTick: number;
  /** A suggestion is showing. */
  suggesting: boolean;
  snoozeUntil?: number;
  /** A break is running until then. */
  breakUntil?: number;
  /** The night "it's late" was said for. */
  lateSaid?: string;
}

export type Bubble = { kind: "break" } | { kind: "late" } | { kind: "back" };

export const startBreaks = (now: number): BreakState => ({ active: 0, lastInput: now, lastTick: now, suggesting: false });

/** The person did something (a key, a click, a scroll). */
export function input(s: BreakState, now: number): BreakState {
  // Back after a long pause: that pause was a break.
  if (!s.breakUntil && now - s.lastInput >= IDLE_BREAK) return { ...s, active: 0, suggesting: false, lastInput: now, lastTick: now };
  return { ...s, lastInput: now };
}

/** Time passes. Returns the new state and a bubble to show, if one is due now. */
export function tick(s: BreakState, now: number, set: CompanionSettings): { state: BreakState; bubble?: Bubble } {
  const dt = Math.max(0, Math.min(now - s.lastTick, MAX_TICK));
  let next: BreakState = { ...s, lastTick: now };
  const date = new Date(now);
  // Night: asleep, said once, no break suggestions.
  if (isNight(date, set)) {
    const key = nightKey(date, set);
    next = { ...next, suggesting: false };
    if (next.lateSaid !== key) return { state: { ...next, lateSaid: key }, bubble: { kind: "late" } };
    return { state: next };
  }
  if (next.breakUntil !== undefined) {
    if (now < next.breakUntil) return { state: next };
    const { breakUntil: _done, ...rest } = next;
    return { state: { ...rest, active: 0, suggesting: false, lastInput: now }, bubble: { kind: "back" } };
  }
  // Idle long enough: that was a break.
  if (now - next.lastInput >= IDLE_BREAK) return { state: { ...next, active: 0, suggesting: false } };
  next.active += dt;
  if (set.breakEvery <= 0 || next.suggesting) return { state: next };
  if (next.snoozeUntil !== undefined && now < next.snoozeUntil) return { state: next };
  if (next.active >= set.breakEvery * MIN && now - next.lastInput >= PAUSE_BEFORE_BUBBLE) {
    const { snoozeUntil: _s, ...rest } = next;
    return { state: { ...rest, suggesting: true }, bubble: { kind: "break" } };
  }
  return { state: next };
}

export const snooze = (s: BreakState, now: number): BreakState => ({ ...s, suggesting: false, snoozeUntil: now + SNOOZE });

export function takeBreak(s: BreakState, now: number, set: CompanionSettings): BreakState {
  const { snoozeUntil: _s, ...rest } = s;
  return { ...rest, suggesting: false, breakUntil: now + set.breakLength * MIN };
}

/** End a running break early: active time still resets, it was a break. */
export function endBreak(s: BreakState, now: number): BreakState {
  const { breakUntil: _b, ...rest } = s;
  return { ...rest, active: 0, suggesting: false, lastInput: now, lastTick: now };
}

/** "4:32" left of a break. */
export function breakLeft(s: BreakState, now: number): string | undefined {
  if (s.breakUntil === undefined) return undefined;
  const sec = Math.max(0, Math.ceil((s.breakUntil - now) / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

// ── Mood ─────────────────────────────────────────────────────────────────────

export type Mood = "asleep" | "resting" | "stretching" | "worried" | "cheering" | "thinking" | "weaving" | "dozing" | "idle";

export interface MoodInput {
  now: number;
  night: boolean;
  breaks: BreakState;
  agentWorking: boolean;
  lastEdit?: number;
  lastOutcome?: { ok: boolean; at: number };
}

/** How long a pass or a failure shows. Worry never lasts. */
export const OUTCOME_SHOWS = 4_000;
/** Weaving keeps going this long after the last edit. */
export const WEAVE_AFTER_EDIT = 8_000;
/** No input for this long: she dozes. */
export const DOZE_AFTER = 3 * MIN;

export function mood(m: MoodInput): Mood {
  if (m.night) return "asleep";
  if (m.breaks.breakUntil !== undefined) return "resting";
  if (m.breaks.suggesting) return "stretching";
  if (m.lastOutcome && m.now - m.lastOutcome.at < OUTCOME_SHOWS) return m.lastOutcome.ok ? "cheering" : "worried";
  if (m.agentWorking) return "thinking";
  if (m.lastEdit !== undefined && m.now - m.lastEdit < WEAVE_AFTER_EDIT) return "weaving";
  if (m.now - m.breaks.lastInput >= DOZE_AFTER) return "dozing";
  return "idle";
}

// ── Sky ──────────────────────────────────────────────────────────────────────

export type Phase = "night" | "dawn" | "day" | "dusk";
export type Season = "winter" | "spring" | "summer" | "autumn";

export type Hemisphere = "north" | "south";

/**
 * Time zones south of the equator, by name (FITTED: the larger southern zones;
 * anything else counts as north). Only the zone's name is read, from the
 * browser, and nothing is sent anywhere (D0147).
 */
const SOUTH = /^(Australia\/|Antarctica\/|Pacific\/(Auckland|Chatham|Fiji|Tongatapu|Apia|Noumea|Efate|Port_Moresby|Tahiti|Rarotonga|Norfolk)|America\/(Argentina\/|Santiago|Sao_Paulo|Montevideo|Asuncion|La_Paz|Lima|Buenos_Aires|Punta_Arenas|Recife|Bahia|Fortaleza|Belem|Manaus|Cuiaba|Campo_Grande|Porto_Velho|Maceio|Araguaina|Rio_Branco)|Africa\/(Johannesburg|Maputo|Harare|Lusaka|Windhoek|Gaborone|Maseru|Mbabane|Blantyre|Lubumbashi|Luanda|Dar_es_Salaam|Kinshasa|Brazzaville|Kigali|Bujumbura)|Indian\/(Mauritius|Reunion|Antananarivo|Mayotte|Comoro|Kerguelen)|Atlantic\/(Stanley|South_Georgia|St_Helena)|Asia\/(Jakarta|Makassar|Jayapura|Dili))/;

/** North or south: the setting, or from the time zone's name when it's "auto". */
export function hemisphereOf(setting: "auto" | Hemisphere | undefined, timeZone?: string): Hemisphere {
  if (setting === "north" || setting === "south") return setting;
  return timeZone && SOUTH.test(timeZone) ? "south" : "north";
}

/** Seasons from the month; the southern hemisphere's are six months on (D0147). */
export function seasonOf(d: Date, hemi: Hemisphere = "north"): Season {
  const m = (d.getMonth() + (hemi === "south" ? 6 : 0)) % 12;
  return m === 11 || m <= 1 ? "winter" : m <= 4 ? "spring" : m <= 7 ? "summer" : "autumn";
}

/**
 * Sunrise and sunset hours (local clock): the day's length from the date at a
 * middle latitude (about 40°, 9.3 h in December to 14.7 h in June in the
 * north; the other way round in the south), around noon, an hour later when
 * the clock is on summer time. FITTED, close enough for a picture; no location
 * is asked for or used.
 */
export function sunHours(d: Date, hemi: Hemisphere = "north"): { rise: number; set: number } {
  const start = new Date(d.getFullYear(), 0, 1);
  const doy = Math.floor((d.getTime() - start.getTime()) / 86_400_000);
  const length = 12 + (hemi === "south" ? -2.7 : 2.7) * Math.sin((2 * Math.PI * (doy - 80)) / 365);
  const jan = new Date(d.getFullYear(), 0, 1).getTimezoneOffset(), jul = new Date(d.getFullYear(), 6, 1).getTimezoneOffset();
  const summerTime = jan !== jul && d.getTimezoneOffset() === Math.min(jan, jul);
  const noon = summerTime ? 13 : 12;
  return { rise: noon - length / 2, set: noon + length / 2 };
}

export interface Sky {
  phase: Phase;
  /** Gradient top and bottom. */
  top: string;
  bottom: string;
  /** 0 (none) to 1 (full night). */
  stars: number;
  /** Where the sun or moon is along its arc, 0 (rising) to 1 (setting); undefined when below the horizon. */
  sun?: number;
  moon?: number;
}

type RGB = [number, number, number];
const hex = (c: RGB) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const SKY: Record<Phase, { top: RGB; bottom: RGB }> = {
  night: { top: [0x10, 0x10, 0x34], bottom: [0x2a, 0x22, 0x5a] },
  dawn: { top: [0x5b, 0x6c, 0xc4], bottom: [0xf7, 0xb0, 0xa0] },
  day: { top: [0x5d, 0xa9, 0xf0], bottom: [0xbf, 0xe4, 0xff] },
  dusk: { top: [0x4a, 0x3c, 0x8f], bottom: [0xf0, 0x8c, 0x6a] },
};

/** The sky at a local time: dawn and dusk an hour either side of sunrise and sunset. */
export function skyAt(d: Date, hemi: Hemisphere = "north"): Sky {
  const h = d.getHours() + d.getMinutes() / 60;
  const { rise, set } = sunHours(d, hemi);
  const phase: Phase = h < rise - 0.75 || h >= set + 0.75 ? "night" : h < rise + 0.75 ? "dawn" : h < set - 0.75 ? "day" : "dusk";
  // Blend into the next phase over the last half of dawn and dusk.
  let top = SKY[phase].top, bottom = SKY[phase].bottom;
  if (phase === "dawn") {
    const t = Math.max(0, (h - rise) / 0.75);
    top = mix(top, SKY.day.top, t);
    bottom = mix(bottom, SKY.day.bottom, t);
  } else if (phase === "dusk") {
    const t = Math.max(0, (h - set) / 0.75);
    top = mix(top, SKY.night.top, t);
    bottom = mix(bottom, SKY.night.bottom, t);
  }
  const sky: Sky = { phase, top: hex(top), bottom: hex(bottom), stars: phase === "night" ? 1 : phase === "dusk" ? Math.max(0, (h - set) / 0.75) : phase === "dawn" ? Math.max(0, (rise - h) / 0.75) : 0 };
  if (h >= rise && h <= set) sky.sun = (h - rise) / (set - rise);
  else {
    const len = 24 - (set - rise);
    sky.moon = ((h - set + 24) % 24) / len;
  }
  return sky;
}

// ── Weather ──────────────────────────────────────────────────────────────────

export type Weather = "clear" | "clouds" | "rain" | "snow";

/** A small seeded hash to [0, 1). */
export function hash01(n: number, seed = 0): number {
  let x = (Math.imul(n | 0, 0x27d4eb2d) ^ Math.imul(seed | 0, 0x165667b1)) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) >>> 0;
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39) >>> 0;
  return ((x ^ (x >>> 15)) >>> 0) / 2 ** 32;
}

/** Hours per step of the walk: the weather changes over hours, not minutes. */
const WEATHER_STEP_H = 2;

/**
 * How cloudy it is, 0–1: a seeded walk over two-hour steps, smoothed between
 * steps, so the same moment always has the same weather (no state to keep) and
 * it changes slowly. Each step moves from the last by a small seeded amount,
 * pulled back toward the season's middle.
 */
export function cloudiness(t: number, seed = 7): number {
  const steps = t / (WEATHER_STEP_H * 3_600_000);
  const n = Math.floor(steps);
  const at = (k: number) => {
    // The walk over the 12 steps (a day) before step k, from a seeded start: enough memory to feel like a walk.
    let v = hash01(k - 12, seed);
    for (let i = k - 11; i <= k; i++) v = Math.min(1, Math.max(0, v + (hash01(i, seed + 1) - 0.5) * 0.35 + (0.5 - v) * 0.15));
    return v;
  };
  const a = at(n), b = at(n + 1), f = steps - n;
  return a + (b - a) * (f * f * (3 - 2 * f));
}

export function weatherAt(d: Date, seed = 7, hemi: Hemisphere = "north"): Weather {
  const season = seasonOf(d, hemi);
  const c = Math.min(1, Math.max(0, cloudiness(d.getTime(), seed) + (season === "winter" ? 0.1 : season === "summer" ? -0.1 : 0)));
  if (c < 0.4) return "clear";
  if (c < 0.68) return "clouds";
  // Snow in winter, and on cold days at the edges of it.
  const edge = hemi === "south" ? [4, 8] : [2, 10];
  const cold = season === "winter" || (edge.includes(d.getMonth()) && hash01(Math.floor(d.getTime() / 86_400_000), seed + 2) < 0.3);
  return cold ? "snow" : "rain";
}
