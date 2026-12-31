/**
 * Drivers for well-known instruments (D0116, PLAN §5.18 path 1): typed
 * actions on top of SCPI, chosen by what the instrument says in `*IDN?`.
 * Everything else goes through the generic SCPI driver (identify, raw
 * queries) or the ad-hoc route (an agent with a script).
 *
 * Command sets, from the vendors' programmer manuals:
 * - Keysight 34465A (Truevolt 34460A/61A/65A/70A Operating and Service Guide,
 *   SCPI reference): MEASure:<function>? configures and reads in one step.
 * - Tektronix DPO2014B (MSO2000B/DPO2000B Series Programmer Manual):
 *   HORizontal / CH<x> / TRIGger:A, waveform transfer with DATa:SOUrce,
 *   DATa:ENCdg ASCIi, WFMOutpre:* scaling and CURVe?.
 * - Hantek DSO2C10: measured on one real scope (2026-12-27, firmware
 *   2.0.0(220831.00), docs/lab-hantek/README.md): its name, a trace of CH1 with
 *   only CH1 on, scale, offset, probe factor and trigger level. FITTED: the
 *   other settings' commands (channel on, coupling, time per division, trigger
 *   channel and slope: from the manual, not noted as tried), CH2, both channels
 *   on, more than 4000 points, where time 0 is, single shot, the
 *   stopped state, other firmware and other DSO2000 models. Its quirks stay in
 *   its driver: other instruments needn't share them.
 */
import { parseIdn, scpiFormat, scpiNumber } from "./scpi.ts";
import { LinkLost, type Transport } from "./transport.ts";
import { rigolDp800, scpiSupply, siglentSpd, lineSupply, type SupplyDriver } from "./supply.ts";

export type Idn = ReturnType<typeof parseIdn>;

export const DMM_FUNCTIONS = {
  vdc: { label: "DC voltage", unit: "V", scpi: "VOLTage:DC" },
  vac: { label: "AC voltage", unit: "V", scpi: "VOLTage:AC" },
  idc: { label: "DC current", unit: "A", scpi: "CURRent:DC" },
  iac: { label: "AC current", unit: "A", scpi: "CURRent:AC" },
  res: { label: "Resistance (2-wire)", unit: "Ω", scpi: "RESistance" },
  fres: { label: "Resistance (4-wire)", unit: "Ω", scpi: "FRESistance" },
  freq: { label: "Frequency", unit: "Hz", scpi: "FREQuency" },
  cont: { label: "Continuity", unit: "Ω", scpi: "CONTinuity" },
  diode: { label: "Diode", unit: "V", scpi: "DIODe" },
  cap: { label: "Capacitance", unit: "F", scpi: "CAPacitance" },
} as const;
export type DmmFunction = keyof typeof DMM_FUNCTIONS;

export interface ChannelSettings {
  enabled?: boolean;
  /** Volts per division. */
  scale?: number;
  /** Volts. */
  offset?: number;
  coupling?: "DC" | "AC" | "GND";
  /** The probe's factor as the instrument has it (1, 10): volts are already multiplied by it. Must match the switch on the probe. */
  probe?: number;
}

export interface ScopeSettings {
  /** Seconds per division. */
  timebase?: number;
  channels?: Record<string, ChannelSettings>;
  trigger?: { source?: number; level?: number; slope?: "rise" | "fall" };
}

export interface Waveform {
  channel: number;
  /** Time of the first sample, s (0 = trigger). */
  t0: number;
  /** Sample interval, s. */
  dt: number;
  /** Volts; NaN where the point was cut off (see `clipped`). */
  y: number[];
  unit: "V";
  /** Volts per code of the converter: nothing smaller can be told from noise. */
  step?: number;
  /** Points at the end of the instrument's range, where the signal went further: how many at each end. */
  clipped?: { low: number; high: number };
  /** With `clipped`: the volts at the two ends of the instrument's range, and at which end each point was cut off (1 the top, -1 the bottom, 0 not). To draw it, never to measure. */
  cut?: { low: number; high: number; sides: Int8Array };
  /** What the driver assumed for this trace and nobody has checked on the instrument. */
  notes?: string[];
}

export interface Driver {
  id: string;
  label: string;
  kind: "dmm" | "scope" | "supply" | "other";
  matches(idn: Idn): boolean;
  /**
   * A question with a known kind of answer that isn't a name, to see after a timeout that answers belong to their
   * questions again. Left out: *OPC?, which answers 1 (IEEE 488.2 asks it of every instrument).
   */
  linkCheck?: { question: string; ok: RegExp };
  /**
   * How to ask what it says went wrong, where that is known. Reading it takes the entry off the instrument's list, so
   * it is asked only on request.
   */
  errorList?: string;
  /** The maker's name, for an instrument that doesn't give one. */
  maker?: string;
  /** Power supplies (D0118, supply.ts). */
  supply?: SupplyDriver;
  dmm?: {
    functions: DmmFunction[];
    measure(t: Transport, fn: DmmFunction): Promise<{ value: number; unit: string }>;
  };
  scope?: {
    channels: number;
    /** Commands `settings` and `capture` send that only choose what the instrument sends back and in what form (D0465). */
    transferSetup?: RegExp;
    /** With `unread`, a question without an answer is named there and left out; without, it throws. */
    settings(t: Transport, unread?: string[]): Promise<ScopeSettings>;
    setup(t: Transport, s: ScopeSettings): Promise<void>;
    /** Arm one acquisition and wait for it (changes the instrument's state). */
    single(t: Transport, timeoutMs?: number): Promise<void>;
    /** Read what was acquired (doesn't change the settings). */
    /** `between`: called while waiting for the instrument, so that somebody else's action can go in. */
    capture(t: Transport, channels: number[], between?: () => Promise<void>): Promise<Waveform[]>;
  };
}

const num = async (t: Transport, q: string) => {
  const v = scpiNumber(await t.query(q));
  if (!Number.isFinite(v)) throw new Error(`${t.label}: "${q}" didn't answer a number`);
  return v;
};

export const keysight344xx: Driver = {
  id: "keysight-344xx",
  label: "Keysight Truevolt DMM (34460A/61A/65A/70A)",
  kind: "dmm",
  errorList: "SYSTem:ERRor?",
  matches: (i) => /keysight|agilent/i.test(i.manufacturer) && /^344(6|7)\dA$/i.test(i.model),
  dmm: {
    functions: ["vdc", "vac", "idc", "iac", "res", "fres", "freq", "cont", "diode", "cap"],
    async measure(t, fn) {
      const f = DMM_FUNCTIONS[fn];
      const value = await num(t, `MEASure:${f.scpi}?`);
      // 9.9E37 is the overload answer.
      if (Math.abs(value) >= 9.9e37) throw new Error("Overload (OL): the value is out of range");
      return { value, unit: f.unit };
    },
  },
};

const tekSlope = { rise: "RISe", fall: "FALL" } as const;

export const tekDpo2000: Driver = {
  id: "tek-dpo2000",
  label: "Tektronix DPO/MSO2000(B)",
  kind: "scope",
  matches: (i) => /tektronix/i.test(i.manufacturer) && /^(DPO|MSO)2\d{3}B?$/i.test(i.model),
  scope: {
    channels: 4,
    transferSetup: /^(HEADer|DATa:(SOUrce|ENCdg|WIDth|STARt|STOP))\s/i,
    async settings(t) {
      await t.write("HEADer OFF");
      const channels: Record<string, ChannelSettings> = {};
      for (let ch = 1; ch <= 4; ch++) {
        channels[ch] = {
          enabled: (await t.query(`SELect:CH${ch}?`)).trim() === "1",
          scale: await num(t, `CH${ch}:SCAle?`),
          offset: await num(t, `CH${ch}:OFFSet?`),
          coupling: (await t.query(`CH${ch}:COUPling?`)).trim().toUpperCase().slice(0, 3) as ChannelSettings["coupling"],
        };
      }
      const src = Number(/(\d)/.exec(await t.query("TRIGger:A:EDGE:SOUrce?"))?.[1] ?? 1);
      const slope = (await t.query("TRIGger:A:EDGE:SLOpe?")).trim().toUpperCase().startsWith("FALL") ? "fall" : "rise";
      return { timebase: await num(t, "HORizontal:SCAle?"), channels, trigger: { source: src, level: await num(t, `TRIGger:A:LEVel:CH${src}?`), slope } };
    },
    async setup(t, s) {
      if (Object.values(s.channels ?? {}).some((c) => c.probe !== undefined)) throw new Error("Nothing sent: Qixi can't set the probe factor on this scope yet; set it on the scope");
      if (s.timebase !== undefined) await t.write(`HORizontal:SCAle ${scpiFormat(s.timebase, 4)}`);
      for (const [k, c] of Object.entries(s.channels ?? {})) {
        if (c.enabled !== undefined) await t.write(`SELect:CH${k} ${c.enabled ? "ON" : "OFF"}`);
        if (c.scale !== undefined) await t.write(`CH${k}:SCAle ${scpiFormat(c.scale, 4)}`);
        if (c.offset !== undefined) await t.write(`CH${k}:OFFSet ${scpiFormat(c.offset, 4)}`);
        if (c.coupling) await t.write(`CH${k}:COUPling ${c.coupling}`);
      }
      const tr = s.trigger;
      if (tr?.source !== undefined) await t.write(`TRIGger:A:EDGE:SOUrce CH${tr.source}`);
      if (tr?.level !== undefined) await t.write(`TRIGger:A:LEVel:CH${tr.source ?? 1} ${scpiFormat(tr.level, 4)}`);
      if (tr?.slope) await t.write(`TRIGger:A:EDGE:SLOpe ${tekSlope[tr.slope]}`);
    },
    async single(t, timeoutMs = 10_000) {
      await t.write("ACQuire:STOPAfter SEQuence");
      await t.write("ACQuire:STATE RUN");
      const deadline = Date.now() + timeoutMs;
      while ((await t.query("ACQuire:STATE?")).trim() !== "0") {
        if (Date.now() > deadline) throw new Error("No trigger: the acquisition didn't finish (check the trigger level and source)");
        await new Promise((r) => setTimeout(r, 100));
      }
    },
    async capture(t, channels) {
      await t.write("HEADer OFF");
      const out: Waveform[] = [];
      for (const ch of channels) {
        await t.write(`DATa:SOUrce CH${ch}`);
        await t.write("DATa:ENCdg ASCIi");
        await t.write("DATa:WIDth 1");
        await t.write("DATa:STARt 1");
        const n = await num(t, "HORizontal:RECOrdlength?");
        await t.write(`DATa:STOP ${n}`);
        const xinc = await num(t, "WFMOutpre:XINcr?");
        const xzero = await num(t, "WFMOutpre:XZEro?");
        const ptoff = await num(t, "WFMOutpre:PT_Off?");
        const ymult = await num(t, "WFMOutpre:YMUlt?");
        const yoff = await num(t, "WFMOutpre:YOFf?");
        const yzero = await num(t, "WFMOutpre:YZEro?");
        const raw = (await t.query("CURVe?")).split(",").map(Number);
        out.push({ channel: ch, t0: xzero - ptoff * xinc, dt: xinc, y: raw.map((r) => (r - yoff) * ymult + yzero), unit: "V", step: Math.abs(ymult) });
      }
      return out;
    },
  },
};

const hantekSlope = { rise: "RISing", fall: "FALLing" } as const;

/** Written out in full: the DSO2C10 was only given plain numbers. */
const plain = (v: number) => (v === 0 ? "0" : v.toFixed(Math.min(20, Math.max(0, 5 - Math.floor(Math.log10(Math.abs(v)))))).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""));

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(E[+-]?\d+)?$/i;
const HANTEK_TRACE = "PRIVate:WAVeform:DATA:ALL?";
/** Before the data in every packet (measured on a trace of one packet; that later packets have it too is FITTED, see below). */
const HANTEK_HEADER = 128;
/** With several channels on, each one's points come in turns of this many (FITTED, see below). */
const HANTEK_BLOCK = 2000;
/** How long to go on asking for a trace. */
const HANTEK_WAIT_MS = 15_000;

/** `#9` and nine digits: the length of the whole packet, those included (4128 for 4000 points); 0 is "nothing yet", which ends there. */
export function hantekPacketSize(b: Uint8Array): number | undefined {
  if (b[0] !== 35 || (b.length > 1 && b[1] !== 57)) return b.length; // something else: let the reader say so
  if (b.length < 11) return undefined;
  const n = Number(ascii(b, 2, 11));
  return Number.isInteger(n) ? Math.max(11, n) : b.length;
}
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

export interface HantekTrace {
  /** Which channels were on. */
  enabled: number[];
  /** Samples a second. */
  rate: number;
  /** Per channel that was on: its zero (codes), volts per division (probe factor included) and codes. */
  channels: Map<number, { zero: number; scale: number; codes: Int8Array }>;
}

/**
 * The packets of one trace, put together by their place. Layout (docs/lab-hantek/README.md): `#9`, then nine digits
 * each for this packet's length, the trace's bytes in all and this packet's place among them; from byte 128 one signed
 * byte a point.
 * Measured with CH1 on alone: CH1's zero (bytes 39-40, signed, low byte first), CH1's V/div (47-53), the sample rate (79-87).
 * FITTED, from two other projects that read this scope family (github.com/phmarek/hantek-dso2000 and
 * p96xl/hantek-dso2000-esu-tester, read for the facts; no code taken):
 * - the V/div of CH2 follows CH1's (54-60), and four flags at 75-78 say which channels are on ("1000" was seen);
 * - every packet has the 128 bytes, only the first one filled in;
 * - with two channels on, their points come in turns, 2000 of CH1, 2000 of CH2, and so on.
 * CH2's zero right after CH1's (41-42) is this driver's own guess. `capture` compares CH2's numbers with the scope's
 * settings and refuses the trace when they differ.
 */
export function parseHantekTrace(packets: Map<number, Uint8Array>): HantekTrace {
  const odd = (what: string) => new Error(`The scope sent a trace Qixi can't read safely (${what}), so none is shown`);
  const head = packets.get(0);
  if (!head || head.length < HANTEK_HEADER) throw odd("its first part is missing");
  const total = Number(ascii(head, 11, 20));
  const flags = ascii(head, 75, 79);
  if (!/^[01]{4}$/.test(flags)) throw odd("it doesn't say which channels are on");
  const enabled = [1, 2, 3, 4].filter((c) => flags[c - 1] === "1");
  const rate = Number(ascii(head, 79, 88));
  if (!(rate > 0) || !Number.isFinite(rate)) throw odd("no sample rate");
  if (!enabled.length || !(total > 0) || total % enabled.length) throw odd(`${total} points for ${enabled.length} channels`);
  const per = total / enabled.length;
  if (enabled.length > 1 && per % HANTEK_BLOCK) throw odd(`${total} points for ${enabled.length} channels; switch the other channel off and capture again`);
  const data = new Uint8Array(total);
  let at = 0;
  for (const [place, p] of [...packets].sort((a, b) => a[0] - b[0])) {
    if (place !== at || place + p.length - HANTEK_HEADER > total) throw odd("its parts don't fit together");
    data.set(p.subarray(HANTEK_HEADER), place);
    at += p.length - HANTEK_HEADER;
  }
  if (at !== total) throw odd(`${at} of ${total} points came`);
  const channels: HantekTrace["channels"] = new Map();
  const view = new DataView(head.buffer, head.byteOffset, head.length);
  enabled.forEach((ch, k) => {
    const text = ascii(head, 47 + 7 * (ch - 1), 54 + 7 * (ch - 1));
    const scale = Number(text);
    if (!(scale > 0) || !Number.isFinite(scale)) throw odd(`no volts per division for CH${ch}`);
    const codes = new Int8Array(per);
    for (let i = 0; i < per; i++) codes[i] = data[enabled.length === 1 ? i : (Math.floor(i / HANTEK_BLOCK) * enabled.length + k) * HANTEK_BLOCK + (i % HANTEK_BLOCK)]!;
    channels.set(ch, { zero: view.getInt16(39 + 2 * (ch - 1), true), scale, codes });
  });
  return { enabled, rate, channels };
}

/** Ask until a whole trace has come: the scope answers "nothing yet" a few times first (ready at the third asking when measured). */
async function hantekTrace(t: Transport, between?: () => Promise<void>): Promise<HantekTrace> {
  let deadline = Date.now() + HANTEK_WAIT_MS;
  let packets = new Map<number, Uint8Array>();
  let total = 0, have = 0;
  while (Date.now() < deadline) {
    const p = await t.queryMessage(HANTEK_TRACE, hantekPacketSize);
    if (p[0] !== 35 || p[1] !== 57 || p.length < 11) throw new Error(`${t.label}: "${HANTEK_TRACE}" got an answer Qixi doesn't know (${p.length} bytes)`);
    if (Number(ascii(p, 2, 11)) === 0) {
      await new Promise((r) => setTimeout(r, 50));
      // Nothing yet, perhaps for want of a trigger: whoever wants to change its level gets in here.
      if (between && !packets.size) {
        const from = Date.now();
        await between();
        deadline += Date.now() - from;
      }
      continue;
    }
    if (p.length <= HANTEK_HEADER) throw new Error("The scope sent a trace without points, so none is shown");
    const place = Number(ascii(p, 20, 29));
    // A new trace starts at place 0; the rest of one whose start was missed, or of another one, is left.
    if (place === 0) {
      packets = new Map();
      have = 0;
      total = Number(ascii(p, 11, 20));
    }
    if (!packets.size && place !== 0) continue;
    if (Number(ascii(p, 11, 20)) !== total || (place !== 0 && packets.has(place))) {
      packets = new Map();
      continue;
    }
    packets.set(place, p);
    have += p.length - HANTEK_HEADER;
    if (have >= total) return parseHantekTrace(packets);
  }
  throw new Error(`The scope had no finished trace to give in ${HANTEK_WAIT_MS / 1000} s. It may be waiting for a trigger (check the trigger's level and channel), or be stopped, or its time per division is long.`);
}

export const hantekDso2000: Driver = {
  id: "hantek-dso2000",
  label: "Hantek DSO2C10 (one channel measured on firmware 2.0.0(220831.00); both channels, single shot and other DSO2000 models FITTED)",
  kind: "scope",
  // The DSO2C10's own name for its maker is the word "undefined".
  maker: "Hantek",
  errorList: ":SYSTem:ERRor?",
  // *OPC? wasn't tried on it; the offset was read back.
  linkCheck: { question: ":CHANnel1:OFFSet?", ok: NUMBER },
  matches: (i) => /^(hantek\b.*|undefined|)$/i.test(i.manufacturer) && /^DSO2[CD]\d{2}/i.test(i.model),
  scope: {
    channels: 2,
    async settings(t, unread) {
      let silent = 0;
      /** One question; when it has no answer and `unread` is kept, go on without it, and after two stop asking. */
      const ask = async <T>(what: string, run: () => Promise<T>): Promise<T | undefined> => {
        if (!unread) return run();
        if (silent < 2) {
          try {
            return await run();
          } catch (e) {
            // The link itself is in trouble: no answer can be trusted.
            if (e instanceof LinkLost) throw e;
            silent++;
          }
        }
        unread.push(what);
        return undefined;
      };
      const channels: Record<string, ChannelSettings> = {};
      for (let ch = 1; ch <= 2; ch++) {
        const enabled = await ask(`CH${ch} on or off`, async () => /^(1|ON)/i.test((await t.query(`:CHANnel${ch}:DISPlay?`)).trim()));
        const scale = await ask(`CH${ch} V/div`, () => num(t, `:CHANnel${ch}:SCALe?`));
        const offset = await ask(`CH${ch} offset`, () => num(t, `:CHANnel${ch}:OFFSet?`));
        const coupling = await ask(`CH${ch} coupling`, async () => (await t.query(`:CHANnel${ch}:COUPling?`)).trim().toUpperCase().slice(0, 3) as "DC" | "AC" | "GND");
        // "10" or, on another firmware perhaps, "10X".
        const probe = await ask(`CH${ch} probe factor`, async () => parseFloat(await t.query(`:CHANnel${ch}:PROBe?`)));
        channels[ch] = { ...(enabled !== undefined ? { enabled } : {}), ...(scale !== undefined ? { scale } : {}), ...(offset !== undefined ? { offset } : {}), ...(coupling ? { coupling } : {}), ...(probe ? { probe } : {}) };
      }
      const source = await ask("trigger channel", async () => Number(/(\d)/.exec(await t.query(":TRIGger:EDGE:SOURce?"))?.[1] ?? 1));
      const slope = await ask("trigger slope", async () => (/^FALL/i.test((await t.query(":TRIGger:EDGE:SLOPe?")).trim()) ? ("fall" as const) : ("rise" as const)));
      const timebase = await ask("time per division", () => num(t, ":TIMebase:SCALe?"));
      const level = await ask("trigger level", () => num(t, ":TRIGger:EDGE:LEVel?"));
      return { ...(timebase !== undefined ? { timebase } : {}), channels, trigger: { ...(source !== undefined ? { source } : {}), ...(level !== undefined ? { level } : {}), ...(slope ? { slope } : {}) } };
    },
    async setup(t, s) {
      if (s.timebase !== undefined) await t.write(`:TIMebase:SCALe ${plain(s.timebase)}`);
      for (const [k, c] of Object.entries(s.channels ?? {})) {
        if (c.enabled !== undefined) await t.write(`:CHANnel${k}:DISPlay ${c.enabled ? "ON" : "OFF"}`);
        if (c.coupling) await t.write(`:CHANnel${k}:COUPling ${c.coupling}`);
        // The probe factor is in the V/div, and the V/div in the offset's steps: in this order.
        if (c.probe !== undefined) await t.write(`:CHANnel${k}:PROBe ${plain(c.probe)}`);
        if (c.scale !== undefined) await t.write(`:CHANnel${k}:SCALe ${plain(c.scale)}`);
        if (c.offset !== undefined) await t.write(`:CHANnel${k}:OFFSet ${plain(c.offset)}`);
      }
      // The level last: the scope keeps it in divisions, so a new V/div moves its volts.
      const tr = s.trigger;
      if (tr?.source !== undefined) await t.write(`:TRIGger:EDGE:SOURce CHANnel${tr.source}`);
      if (tr?.slope) await t.write(`:TRIGger:EDGE:SLOPe ${hantekSlope[tr.slope]}`);
      if (tr?.level !== undefined) await t.write(`:TRIGger:EDGE:LEVel ${plain(tr.level)}`);
    },
    /** FITTED: neither :SINGle nor the state it leaves was tried on the real scope. */
    async single(t, timeoutMs = 10_000) {
      await t.write(":SINGle");
      const deadline = Date.now() + timeoutMs;
      while (!/^STOP/i.test((await t.query(":TRIGger:STATus?")).trim())) {
        if (Date.now() > deadline) throw new Error("No trigger: the acquisition didn't finish (check the trigger level and source)");
        await new Promise((r) => setTimeout(r, 100));
      }
    },
    async capture(t, channels, between) {
      const tr = await hantekTrace(t, between);
      const off = channels.filter((c) => !tr.channels.has(c));
      if (off.length) throw new Error(`CH${off.join(" and CH")} ${off.length > 1 ? "are" : "is"} off on the scope: switch ${off.length > 1 ? "them" : "it"} on to capture ${off.length > 1 ? "them" : "it"}`);
      // Only CH1 on by itself was measured. Otherwise the numbers in the trace must be the scope's settings.
      const measured = tr.enabled.length === 1 && tr.enabled[0] === 1;
      if (!measured) {
        for (const [ch, c] of tr.channels) {
          const scale = await num(t, `:CHANnel${ch}:SCALe?`);
          const zero = ((await num(t, `:CHANnel${ch}:OFFSet?`)) / scale) * 25;
          if (Math.abs(c.scale - scale) > 0.06 * scale || Math.abs(c.zero - zero) > 1.5)
            throw new Error(`The trace doesn't fit CH${ch}'s settings on the scope (${c.scale} V/div and zero at ${c.zero} in the trace, ${scale} V/div and ${Math.round(zero)} on the scope), so none is shown. Reading with ${tr.enabled.length > 1 ? "both channels" : "only CH2"} on hasn't been checked on a real scope: put the signal on CH1, switch CH2 off and capture again.`);
        }
      }
      return channels.map((ch) => {
        const { zero, scale, codes } = tr.channels.get(ch)!;
        const clipped = { low: 0, high: 0 };
        const volts = (c: number) => ((c - zero) / 25) * scale;
        const sides = new Int8Array(codes.length);
        const y = Array.from(codes, (c, i) => {
          if (c === -128) return clipped.low++, (sides[i] = -1), NaN;
          if (c === 127) return clipped.high++, (sides[i] = 1), NaN;
          return volts(c);
        });
        const dt = 1 / tr.rate;
        const notes = [
          // FITTED: the trigger is taken to be in the middle. The scope sends "+0.00e+00" at bytes 103-111, which may be its place.
          "time 0 is taken to be the middle of the trace",
          ...(measured ? [] : [tr.enabled.length > 1 ? "how the points of two channels are told apart comes from other projects" : "reading CH2 was never compared with a real signal"]),
          ...(codes.length * tr.enabled.length > 4000 ? ["how a trace of more than 4000 points is put together comes from other projects"] : []),
        ];
        return { channel: ch, t0: (-codes.length / 2) * dt, dt, y, unit: "V" as const, step: scale / 25, ...(clipped.low || clipped.high ? { clipped, cut: { low: volts(-128), high: volts(127), sides } } : {}), notes };
      });
    },
  },
};

/** Any SCPI instrument: identify and raw queries only. */
export const genericScpi: Driver = { id: "scpi", label: "Generic SCPI", kind: "other", matches: () => true };

/** Supplies (D0118): see supply.ts for the command sets and what is FITTED. */
export const supplyDrivers: Driver[] = [
  { id: "scpi-supply", label: "SCPI supply (Keysight E36xx style; FITTED)", kind: "supply", errorList: "SYSTem:ERRor?", matches: (i) => (/keysight|agilent/i.test(i.manufacturer) && /^E36\d/i.test(i.model)) || /^SIM-SUPPLY/i.test(i.model), supply: scpiSupply },
  { id: "rigol-dp800", label: "Rigol DP800 (FITTED, unchecked)", kind: "supply", errorList: ":SYSTem:ERRor?", matches: (i) => /rigol/i.test(i.manufacturer) && /^DP8/i.test(i.model), supply: rigolDp800 },
  { id: "siglent-spd", linkCheck: { question: "CH1:VOLTage?", ok: NUMBER }, label: "Siglent SPD3303 (FITTED, unchecked)", kind: "supply", matches: (i) => /siglent/i.test(i.manufacturer) && /^SPD/i.test(i.model), supply: siglentSpd },
  // Chosen on the card (older RS-232 supplies don't answer *IDN? in SCPI form).
  { id: "line-supply", label: "Line-protocol supply (command templates on the card)", kind: "supply", matches: () => false, supply: lineSupply },
];

export const DRIVERS: Driver[] = [keysight344xx, tekDpo2000, hantekDso2000, ...supplyDrivers];

export function driverFor(idn: Idn, wanted?: string): Driver {
  if (wanted && wanted !== "auto") {
    const d = [...DRIVERS, genericScpi].find((x) => x.id === wanted);
    if (!d) throw new Error(`No driver "${wanted}" (built in: ${DRIVERS.map((x) => x.id).join(", ")})`);
    return d;
  }
  return DRIVERS.find((d) => d.matches(idn)) ?? genericScpi;
}
