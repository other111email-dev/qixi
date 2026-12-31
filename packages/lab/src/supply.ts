/**
 * Power supplies (D0118, PLAN §5.18): one API for every bench supply (set
 * volts and current limit per channel, output on/off, measure V and I, CV/CC,
 * OVP/OCP where the supply has them), drivers for the common SCPI dialects
 * and a configurable line protocol for older RS-232 supplies, and the safety
 * checks every write goes through.
 *
 * Command sets. None of these were checked against a real supply in this
 * session, and the manuals were not re-read here: they are FITTED from the
 * vendors' programming guides as remembered, and from the simulated supply
 * (fake-supply.ts) that speaks the generic dialect. Check each against the
 * real instrument (or its manual) before trusting it unattended:
 * - Generic SCPI ("scpi-supply"; Keysight E36xx style, SCPI-1999 SOURce and
 *   MEASure subsystems): INSTrument:NSELect <n>, VOLTage <v>, CURRent <i>,
 *   OUTPut ON|OFF, MEASure:VOLTage?, MEASure:CURRent?, VOLTage:PROTection
 *   <v>. CV/CC is inferred from the measurement (I ≥ 98 % of the limit = CC),
 *   because the status registers that report it differ by model.
 * - Rigol DP800 ("rigol-dp800"): :INSTrument:NSELect, :OUTPut:STATe CH<n>,ON,
 *   :MEASure:VOLTage? CH<n>, :OUTPut:MODE? CH<n> (CV / CC / UR),
 *   :OUTPut:OVP:VALue CH<n>,<v>, :OUTPut:OCP:VALue CH<n>,<i>.
 * - Siglent SPD3303 ("siglent-spd"): CH<n>:VOLTage, CH<n>:CURRent,
 *   OUTPut CH<n>,ON, MEASure:VOLTage? CH<n>. No OVP/OCP commands.
 * - Line protocol ("line-supply"): command templates on the card (Ben's
 *   RS-232 supplies are unknown models). The "korad" preset is the
 *   KA3005P-style protocol (VSET1:5.00, ISET1:0.100, OUT1, VOUT1?, STATUS?,
 *   answers with no terminator), FITTED.
 */
import { scpiFormat, scpiNumber } from "./scpi.ts";
import { isProbeFact } from "@zhinu/core";
import type { Idn } from "./drivers.ts";
import type { Transport } from "./transport.ts";

/** What a channel is allowed to do (the card's limits; tighter than the supply's own range). */
export interface ChannelLimit {
  maxVolts?: number;
  maxCurrent?: number;
  /** The net this channel powers on the unit, e.g. "+5V": its limits come from the design's knowledge too. */
  rail?: string;
  label?: string;
}

/** Limits a rail has in the design's knowledge (expected facts on the net). */
export interface RailLimit {
  rail: string;
  maxVolts?: number;
  maxCurrent?: number;
  /** Where the numbers came from, for the person approving. */
  source: string;
}

/** A line protocol for supplies without SCPI: command templates. {ch} channel, {v}/{v:2} volts (decimals), {i}/{i:3} amps, {on} 1/0. */
export interface LineProtocol {
  preset?: "korad";
  setVolts?: string;
  setCurrent?: string;
  outputOn?: string;
  outputOff?: string;
  /** Setpoint queries. */
  getVolts?: string;
  getCurrent?: string;
  measVolts?: string;
  measCurrent?: string;
  /** Output state: a query and a regex for "on". */
  getOutput?: string;
  outputOnPattern?: string;
  /** Status byte (Korad-style): bit numbers for output on and CV mode. */
  statusQuery?: string;
  statusBits?: { output?: number; cv?: number };
  setOvp?: string;
  setOcp?: string;
  /** Pause after each command, ms (older supplies drop commands sent back to back). */
  gapMs?: number;
  /** The output command switches every channel (one OUT for the whole supply). */
  globalOutput?: boolean;
}

export const LINE_PRESETS: Record<NonNullable<LineProtocol["preset"]>, LineProtocol> = {
  // FITTED: KA3005P-style (also sold under other names). Answers have no terminator: use replyEnd "idle" on the card.
  korad: {
    setVolts: "VSET{ch}:{v:2}", setCurrent: "ISET{ch}:{i:3}", outputOn: "OUT1", outputOff: "OUT0",
    getVolts: "VSET{ch}?", getCurrent: "ISET{ch}?", measVolts: "VOUT{ch}?", measCurrent: "IOUT{ch}?",
    statusQuery: "STATUS?", statusBits: { output: 6, cv: 0 }, setOvp: "OVP{on}", setOcp: "OCP{on}", gapMs: 60, globalOutput: true,
  },
};

/** The supply part of a card. */
export interface SupplyConfig {
  channels?: number;
  /** Card limits per channel ("1", "2", …). */
  limits?: Record<string, ChannelLimit>;
  /** For the line-protocol driver. */
  line?: LineProtocol;
  /** The supply's output switch is global (one switch for every channel); overrides the driver's guess. */
  globalOutput?: boolean;
}

export type SupplyMode = "CV" | "CC" | "off" | "unregulated" | "unknown";

export interface SupplyChannelState {
  channel: number;
  /** Setpoints. */
  volts: number;
  currentLimit: number;
  output: boolean;
  /** Measured at the terminals. */
  measuredVolts?: number;
  measuredCurrent?: number;
  mode: SupplyMode;
  /** "reported" by the supply, or "inferred" from the measurement. */
  modeSource?: "reported" | "inferred";
  ovp?: number;
  ocp?: number;
  /** false: the supply can't report its output state (a line protocol without a status query); `output` is a guess. */
  outputKnown?: false;
}

export interface SupplySet {
  volts?: number;
  currentLimit?: number;
  /** Over-voltage protection level, V (where supported). */
  ovp?: number;
  /** Over-current protection level, A (where supported; some supplies only switch it on/off). */
  ocp?: number;
}

export interface SupplyDriver {
  /** Channels, and each one's own range (the instrument's, not the card's). */
  ratings(cfg: SupplyConfig, idn?: Idn): { maxVolts: number; maxCurrent: number }[];
  read(t: Transport, ch: number, cfg: SupplyConfig): Promise<SupplyChannelState>;
  set(t: Transport, ch: number, s: SupplySet, cfg: SupplyConfig): Promise<void>;
  output(t: Transport, ch: number, on: boolean, cfg: SupplyConfig): Promise<void>;
  /** What switches a channel off: commands only, no question, so that they can be sent to a supply that doesn't answer. */
  off(cfg: SupplyConfig, ch: number): string[];
  /** OVP / OCP supported. */
  protection: { ovp: boolean; ocp: boolean };
  /**
   * The output command switches every channel at once (E3631A-style, Korad
   * `globalOutput`): switching on is then checked against every channel's
   * settings and limits, not only the one asked for.
   */
  globalOutput(cfg: SupplyConfig, idn?: Idn): boolean;
  /** The instrument's error queue, if it has one: undefined = no error. */
  error?(t: Transport): Promise<string | undefined>;
}

/** SCPI error queue: `+0,"No error"` is none; anything else is the error. */
const scpiError = (q: string) => async (t: Transport) => {
  const r = (await t.query(q)).trim();
  return /^[+-]?0\b/.test(r) ? undefined : r;
};

const num = async (t: Transport, q: string) => {
  const v = scpiNumber(await t.query(q));
  if (!Number.isFinite(v)) throw new Error(`${t.label}: "${q}" didn't answer a number`);
  return v;
};
const f = (v: number) => scpiFormat(v, 6);
const inferMode = (on: boolean, i: number | undefined, lim: number): SupplyMode => (!on ? "off" : i === undefined ? "unknown" : i >= 0.98 * lim ? "CC" : "CV");

/** Ratings by model, where known (FITTED from data sheets as remembered; the card's limits are what protects the unit). */
function ratingsByModel(idn?: Idn): { maxVolts: number; maxCurrent: number }[] | undefined {
  const m = idn?.model ?? "";
  if (/^SIM-SUPPLY/i.test(m)) return [{ maxVolts: 30, maxCurrent: 3 }, { maxVolts: 30, maxCurrent: 3 }, { maxVolts: 6, maxCurrent: 3 }];
  if (/^E36313A/i.test(m)) return [{ maxVolts: 6.18, maxCurrent: 10.3 }, { maxVolts: 25.75, maxCurrent: 2.06 }, { maxVolts: 25.75, maxCurrent: 2.06 }];
  if (/^E3631A/i.test(m)) return [{ maxVolts: 6.18, maxCurrent: 5.15 }, { maxVolts: 25.75, maxCurrent: 1.03 }, { maxVolts: 25.75, maxCurrent: 1.03 }];
  if (/^DP83[12]/i.test(m)) return [{ maxVolts: 32, maxCurrent: 3.2 }, { maxVolts: 32, maxCurrent: 3.2 }, { maxVolts: 5.3, maxCurrent: 3.2 }];
  if (/^SPD3303/i.test(m)) return [{ maxVolts: 32, maxCurrent: 3.2 }, { maxVolts: 32, maxCurrent: 3.2 }];
  return undefined;
}
/** How many channels a supply has, where its card or its model says so. */
export const channelCount = (cfg: SupplyConfig, idn?: Idn): number | undefined => cfg.channels ?? ratingsByModel(idn)?.length;
const defaultRatings = (cfg: SupplyConfig, n: number) => Array.from({ length: cfg.channels ?? n }, () => ({ maxVolts: 60, maxCurrent: 10 }));

export const scpiSupply: SupplyDriver = {
  ratings: (cfg, idn) => ratingsByModel(idn)?.slice(0, cfg.channels ?? 99) ?? defaultRatings(cfg, 1),
  protection: { ovp: true, ocp: false },
  // FITTED, not checked against the manual in this session: on the E3631A (and E3630A) OUTPut
  // switches all outputs together (reviewer's and the agent's recollection of the E3631A user's
  // guide); the E36300 series switches per channel. Unknown models: per channel unless the card says so.
  globalOutput: (cfg, idn) => cfg.globalOutput ?? /^E363[0-3]A$/i.test(idn?.model ?? ""),
  error: scpiError("SYSTem:ERRor?"),
  async read(t, ch) {
    await t.write(`INSTrument:NSELect ${ch}`);
    const volts = await num(t, "VOLTage?");
    const currentLimit = await num(t, "CURRent?");
    const output = /^(1|ON)/i.test((await t.query("OUTPut?")).trim());
    const measuredVolts = await num(t, "MEASure:VOLTage?");
    const measuredCurrent = await num(t, "MEASure:CURRent?");
    const ovp = await num(t, "VOLTage:PROTection?").catch(() => undefined);
    return { channel: ch, volts, currentLimit, output, measuredVolts, measuredCurrent, mode: inferMode(output, measuredCurrent, currentLimit), modeSource: "inferred", ...(ovp !== undefined ? { ovp } : {}) };
  },
  async set(t, ch, s) {
    await t.write(`INSTrument:NSELect ${ch}`);
    if (s.currentLimit !== undefined) await t.write(`CURRent ${f(s.currentLimit)}`);
    if (s.volts !== undefined) await t.write(`VOLTage ${f(s.volts)}`);
    if (s.ovp !== undefined) await t.write(`VOLTage:PROTection ${f(s.ovp)}`);
  },
  async output(t, ch, on) {
    await t.write(`INSTrument:NSELect ${ch}`);
    await t.write(`OUTPut ${on ? "ON" : "OFF"}`);
  },
  // One line, so that nothing comes between the two and "off" never follows a select that wasn't sent.
  off: (_cfg, ch) => [`INSTrument:NSELect ${ch};:OUTPut OFF`],
};

/** FITTED: Rigol DP800 (not checked against a real DP832). */
export const rigolDp800: SupplyDriver = {
  ratings: (cfg, idn) => ratingsByModel(idn)?.slice(0, cfg.channels ?? 99) ?? defaultRatings(cfg, 3),
  protection: { ovp: true, ocp: true },
  globalOutput: (cfg) => cfg.globalOutput ?? false,
  error: scpiError(":SYSTem:ERRor?"),
  async read(t, ch) {
    const volts = await num(t, `:SOURce${ch}:VOLTage?`);
    const currentLimit = await num(t, `:SOURce${ch}:CURRent?`);
    const output = /^(1|ON)/i.test((await t.query(`:OUTPut:STATe? CH${ch}`)).trim());
    const measuredVolts = await num(t, `:MEASure:VOLTage? CH${ch}`);
    const measuredCurrent = await num(t, `:MEASure:CURRent? CH${ch}`);
    const m = (await t.query(`:OUTPut:MODE? CH${ch}`)).trim().toUpperCase();
    const mode: SupplyMode = !output ? "off" : m === "CV" ? "CV" : m === "CC" ? "CC" : m === "UR" ? "unregulated" : "unknown";
    return { channel: ch, volts, currentLimit, output, measuredVolts, measuredCurrent, mode, modeSource: "reported" };
  },
  async set(t, ch, s) {
    if (s.currentLimit !== undefined) await t.write(`:SOURce${ch}:CURRent ${f(s.currentLimit)}`);
    if (s.volts !== undefined) await t.write(`:SOURce${ch}:VOLTage ${f(s.volts)}`);
    if (s.ovp !== undefined) {
      await t.write(`:OUTPut:OVP:VALue CH${ch},${f(s.ovp)}`);
      await t.write(`:OUTPut:OVP CH${ch},ON`);
    }
    if (s.ocp !== undefined) {
      await t.write(`:OUTPut:OCP:VALue CH${ch},${f(s.ocp)}`);
      await t.write(`:OUTPut:OCP CH${ch},ON`);
    }
  },
  async output(t, ch, on) {
    await t.write(`:OUTPut:STATe CH${ch},${on ? "ON" : "OFF"}`);
  },
  off: (_cfg, ch) => [`:OUTPut:STATe CH${ch},OFF`],
};

/** FITTED: Siglent SPD3303 (not checked against a real one). */
export const siglentSpd: SupplyDriver = {
  ratings: (cfg, idn) => ratingsByModel(idn)?.slice(0, cfg.channels ?? 99) ?? defaultRatings(cfg, 2),
  protection: { ovp: false, ocp: false },
  globalOutput: (cfg) => cfg.globalOutput ?? false,
  async read(t, ch) {
    const volts = await num(t, `CH${ch}:VOLTage?`);
    const currentLimit = await num(t, `CH${ch}:CURRent?`);
    const measuredVolts = await num(t, `MEASure:VOLTage? CH${ch}`);
    const measuredCurrent = await num(t, `MEASure:CURRent? CH${ch}`);
    // SYSTem:STATus? is a hex word: bit 0/1 = CH1/CH2 CC, bit 4/5 = CH1/CH2 output on (FITTED).
    const st = Number.parseInt((await t.query("SYSTem:STATus?")).trim().replace(/^0x/i, ""), 16);
    const output = Number.isFinite(st) ? !!(st & (1 << (3 + ch))) : false;
    const cc = Number.isFinite(st) ? !!(st & (1 << (ch - 1))) : undefined;
    return { channel: ch, volts, currentLimit, output, measuredVolts, measuredCurrent, mode: !output ? "off" : cc === undefined ? "unknown" : cc ? "CC" : "CV", modeSource: "reported" };
  },
  async set(t, ch, s) {
    if (s.currentLimit !== undefined) await t.write(`CH${ch}:CURRent ${f(s.currentLimit)}`);
    if (s.volts !== undefined) await t.write(`CH${ch}:VOLTage ${f(s.volts)}`);
  },
  async output(t, ch, on) {
    await t.write(`OUTPut CH${ch},${on ? "ON" : "OFF"}`);
  },
  off: (_cfg, ch) => [`OUTPut CH${ch},OFF`],
};

/** Fill a line-protocol template. */
export function fillTemplate(tpl: string, vals: { ch?: number; v?: number; i?: number; on?: boolean }): string {
  return tpl.replace(/\{(ch|v|i|on)(?::(\d))?\}/g, (_m, k: string, d?: string) => {
    if (k === "ch") return String(vals.ch ?? 1);
    if (k === "on") return vals.on ? "1" : "0";
    const x = k === "v" ? vals.v : vals.i;
    if (x === undefined) throw new Error(`template ${tpl} needs ${k}`);
    return d !== undefined ? x.toFixed(Number(d)) : String(Number(x.toPrecision(6)));
  });
}

export function lineProtocol(cfg: SupplyConfig): LineProtocol {
  const l = cfg.line ?? {};
  return { ...(l.preset ? LINE_PRESETS[l.preset] : {}), ...l };
}

const pause = (ms?: number) => (ms ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

export const lineSupply: SupplyDriver = {
  ratings: (cfg) => defaultRatings(cfg, 1),
  protection: { ovp: true, ocp: true },
  globalOutput: (cfg) => cfg.globalOutput ?? lineProtocol(cfg).globalOutput ?? false,
  async read(t, ch, cfg) {
    const p = lineProtocol(cfg);
    const ask = async (tpl?: string) => {
      if (!tpl) return undefined;
      const v = scpiNumber((await t.query(fillTemplate(tpl, { ch }))).replace(/[^\d.eE+-]/g, ""));
      await pause(p.gapMs);
      return Number.isFinite(v) ? v : undefined;
    };
    const volts = await ask(p.getVolts);
    const currentLimit = await ask(p.getCurrent);
    const measuredVolts = await ask(p.measVolts);
    const measuredCurrent = await ask(p.measCurrent);
    let output = false;
    let outputKnown = false;
    let mode: SupplyMode = "unknown";
    let modeSource: SupplyChannelState["modeSource"] = "inferred";
    if (p.statusQuery) {
      const raw = await t.query(fillTemplate(p.statusQuery, { ch }));
      await pause(p.gapMs);
      const b = raw.charCodeAt(0);
      if (p.statusBits?.output !== undefined) {
        output = !!(b & (1 << p.statusBits.output));
        outputKnown = true;
      }
      if (p.statusBits?.cv !== undefined) {
        mode = b & (1 << p.statusBits.cv) ? "CV" : "CC";
        modeSource = "reported";
      }
    } else if (p.getOutput) {
      output = new RegExp(p.outputOnPattern ?? "^(1|ON)", "i").test((await t.query(fillTemplate(p.getOutput, { ch }))).trim());
      outputKnown = true;
      await pause(p.gapMs);
    }
    if (!output) mode = "off";
    else if (modeSource === "inferred" && currentLimit !== undefined) mode = inferMode(true, measuredCurrent, currentLimit);
    return { channel: ch, volts: volts ?? Number.NaN, currentLimit: currentLimit ?? Number.NaN, output, ...(measuredVolts !== undefined ? { measuredVolts } : {}), ...(measuredCurrent !== undefined ? { measuredCurrent } : {}), mode, modeSource, ...(outputKnown ? {} : { outputKnown: false }) };
  },
  async set(t, ch, s, cfg) {
    const p = lineProtocol(cfg);
    const send = async (tpl: string | undefined, vals: Parameters<typeof fillTemplate>[1], what: string) => {
      if (!tpl) throw new Error(`This supply's card has no command for ${what} (line protocol)`);
      await t.write(fillTemplate(tpl, vals));
      await pause(p.gapMs);
    };
    if (s.currentLimit !== undefined) await send(p.setCurrent, { ch, i: s.currentLimit }, "the current limit");
    if (s.volts !== undefined) await send(p.setVolts, { ch, v: s.volts }, "the voltage");
    if (s.ovp !== undefined) await send(p.setOvp, { ch, v: s.ovp, on: s.ovp > 0 }, "OVP");
    if (s.ocp !== undefined) await send(p.setOcp, { ch, i: s.ocp, on: s.ocp > 0 }, "OCP");
  },
  async output(t, ch, on, cfg) {
    const p = lineProtocol(cfg);
    const tpl = on ? p.outputOn : p.outputOff;
    if (!tpl) throw new Error("This supply's card has no output on/off command (line protocol)");
    await t.write(fillTemplate(tpl, { ch, on }));
    await pause(p.gapMs);
  },
  off(cfg, ch) {
    const tpl = lineProtocol(cfg).outputOff;
    if (!tpl) throw new Error("This supply's card has no output off command (line protocol)");
    return [fillTemplate(tpl, { ch, on: false })];
  },
};

export const SUPPLY_DRIVERS = { "scpi-supply": scpiSupply, "rigol-dp800": rigolDp800, "siglent-spd": siglentSpd, "line-supply": lineSupply } as const;

// ---------------------------------------------------------------------------
// Safety (D0118): every supply write is checked before anything is sent.

export interface SupplyRequest {
  channel: number;
  volts?: number;
  currentLimit?: number;
  output?: boolean;
  ovp?: number;
  ocp?: number;
}

export interface SupplyCheck {
  ok: boolean;
  problems: string[];
  /** What the channel will be after the write (for the approval text and the snapshot). */
  after: { volts?: number; currentLimit?: number; output?: boolean };
  /** The limits that applied, and where each came from. */
  limits: { maxVolts?: number; maxCurrent?: number; from: string[] };
}

const fmtV = (v: number) => `${Number(v.toFixed(3))} V`;
export const fmtA = (a: number) => (Math.abs(a) < 1 ? `${Number((a * 1000).toFixed(1))} mA` : `${Number(a.toFixed(3))} A`);

/**
 * Check a write against the supply's range, the card's limits and the rail's
 * limits from the design. Refused writes send nothing. Switching an output on
 * needs a voltage and a current limit that pass (the new ones, or what the
 * supply is set to now), so an old setpoint can't sneak past a new limit.
 */
export function checkSupplyRequest(req: SupplyRequest, ctx: { rating?: { maxVolts: number; maxCurrent: number }; card?: ChannelLimit; rail?: RailLimit; now?: Partial<SupplyChannelState>; channels: number }): SupplyCheck {
  const problems: string[] = [];
  const from: string[] = [];
  let maxVolts: number | undefined, maxCurrent: number | undefined;
  const tighten = (v: number | undefined, a: number | undefined, src: string) => {
    if (v !== undefined && (maxVolts === undefined || v < maxVolts)) maxVolts = v;
    if (a !== undefined && (maxCurrent === undefined || a < maxCurrent)) maxCurrent = a;
    if (v !== undefined || a !== undefined) from.push(`${src}${v !== undefined ? ` ≤ ${fmtV(v)}` : ""}${a !== undefined ? ` ≤ ${fmtA(a)}` : ""}`);
  };
  if (!Number.isInteger(req.channel) || req.channel < 1 || req.channel > ctx.channels) problems.push(`channel ${req.channel} doesn't exist (this supply has ${ctx.channels})`);
  if (ctx.rating) tighten(ctx.rating.maxVolts, ctx.rating.maxCurrent, "the supply's range");
  if (ctx.card) tighten(ctx.card.maxVolts, ctx.card.maxCurrent, "the card's limit");
  if (ctx.rail) tighten(ctx.rail.maxVolts, ctx.rail.maxCurrent, `rail ${ctx.rail.rail} (${ctx.rail.source})`);
  const volts = req.volts ?? (Number.isFinite(ctx.now?.volts) ? ctx.now?.volts : undefined);
  const currentLimit = req.currentLimit ?? (Number.isFinite(ctx.now?.currentLimit) ? ctx.now?.currentLimit : undefined);
  for (const [k, v] of Object.entries({ volts: req.volts, currentLimit: req.currentLimit, ovp: req.ovp, ocp: req.ocp })) {
    if (v !== undefined && (!Number.isFinite(v) || v < 0)) problems.push(`${k} must be a number ≥ 0`);
  }
  const check = (v: number | undefined, a: number | undefined, why: string) => {
    if (v !== undefined && maxVolts !== undefined && v > maxVolts + 1e-9) problems.push(`${why}${fmtV(v)} is over the limit ${fmtV(maxVolts)} (${from.join("; ")})`);
    if (a !== undefined && maxCurrent !== undefined && a > maxCurrent + 1e-9) problems.push(`${why}current limit ${fmtA(a)} is over ${fmtA(maxCurrent)} (${from.join("; ")})`);
  };
  check(req.volts, req.currentLimit, "");
  // Protection levels above the limits don't protect the unit.
  if (req.ovp !== undefined && maxVolts !== undefined && req.ovp > maxVolts + 1e-9) problems.push(`OVP ${fmtV(req.ovp)} is over the limit ${fmtV(maxVolts)} (${from.join("; ")})`);
  if (req.ocp !== undefined && maxCurrent !== undefined && req.ocp > maxCurrent + 1e-9) problems.push(`OCP ${fmtA(req.ocp)} is over ${fmtA(maxCurrent)} (${from.join("; ")})`);
  if (req.currentLimit !== undefined && req.currentLimit === 0) problems.push("a current limit of 0 A doesn't protect anything; set the limit the rail needs");
  if (req.output === true) {
    if (volts === undefined || currentLimit === undefined) problems.push("switching on needs a voltage and a current limit (set them first, or in the same request)");
    else if (req.volts === undefined || req.currentLimit === undefined) check(req.volts === undefined ? volts : undefined, req.currentLimit === undefined ? currentLimit : undefined, "switching on at the present setting: ");
  }
  return { ok: problems.length === 0, problems, after: { ...(volts !== undefined ? { volts } : {}), ...(currentLimit !== undefined ? { currentLimit } : {}), ...(req.output !== undefined ? { output: req.output } : ctx.now?.output !== undefined ? { output: ctx.now.output } : {}) }, limits: { ...(maxVolts !== undefined ? { maxVolts } : {}), ...(maxCurrent !== undefined ? { maxCurrent } : {}), from } };
}

/** One line for a person to approve: "CH1 (+5V): 5 V, limit 100 mA, output ON (now off, 0 V)". */
export function describeRequest(name: string, req: SupplyRequest, c: SupplyCheck, now?: Partial<SupplyChannelState>, label?: string): string {
  const parts: string[] = [];
  if (c.after.volts !== undefined) parts.push(`${fmtV(c.after.volts)}${req.volts !== undefined ? "" : " (as set)"}`);
  if (c.after.currentLimit !== undefined) parts.push(`limit ${fmtA(c.after.currentLimit)}${req.currentLimit !== undefined ? "" : " (as set)"}`);
  if (req.ovp !== undefined) parts.push(`OVP ${fmtV(req.ovp)}`);
  if (req.ocp !== undefined) parts.push(`OCP ${fmtA(req.ocp)}`);
  parts.push(req.output !== undefined ? `output ${req.output ? "ON" : "off"}` : `output stays ${c.after.output === undefined ? "as it is" : c.after.output ? "on" : "off"}`);
  const was = now && now.output !== undefined ? ` (now ${now.output ? "on" : "off"}${Number.isFinite(now.volts) ? `, ${fmtV(now.volts!)}` : ""}${Number.isFinite(now.currentLimit) ? `, limit ${fmtA(now.currentLimit!)}` : ""})` : "";
  return `${name} CH${req.channel}${label ? ` (${label})` : ""}: ${parts.join(", ")}${was}`;
}

/**
 * A rail's limits from the design's knowledge: `expected` facts on the net.
 * Voltage: the fact's max, else nominal + 10 % (FITTED margin). Current: the
 * fact's max only (a nominal current says little about what is safe).
 */
export function railLimitsFromFacts(facts: { kind: string; target: { type: string; name?: string }; expected?: { quantity: string; unit: string; nominal?: number; max?: number } }[], net: string): RailLimit | undefined {
  const norm = (n: string) => n.replace(/^\//, "");
  const mine = facts.filter((x) => isProbeFact(x) && x.target.type === "net" && x.target.name && norm(x.target.name) === norm(net) && x.expected);
  let maxVolts: number | undefined, maxCurrent: number | undefined;
  const src: string[] = [];
  for (const x of mine) {
    const e = x.expected!;
    const scale = /^m/.test(e.unit) && e.unit.length > 1 ? 1e-3 : /^[uµ]/.test(e.unit) ? 1e-6 : 1;
    const base = e.unit.replace(/^[mµu]/, "");
    if (/volt/i.test(e.quantity) || base === "V") {
      const v = e.max !== undefined ? e.max * scale : e.nominal !== undefined ? e.nominal * scale * 1.1 : undefined;
      if (v !== undefined && (maxVolts === undefined || v < maxVolts)) maxVolts = v;
      if (v !== undefined) src.push(e.max !== undefined ? `knowledge: max ${e.max} ${e.unit}` : `knowledge: nominal ${e.nominal} ${e.unit} + 10 %`);
    } else if (/current/i.test(e.quantity) || base === "A") {
      if (e.max !== undefined) {
        const a = e.max * scale;
        if (maxCurrent === undefined || a < maxCurrent) maxCurrent = a;
        src.push(`knowledge: max ${e.max} ${e.unit}`);
      }
    }
  }
  if (maxVolts === undefined && maxCurrent === undefined) return undefined;
  return { rail: norm(net), ...(maxVolts !== undefined ? { maxVolts } : {}), ...(maxCurrent !== undefined ? { maxCurrent } : {}), source: src.join(", ") };
}

/** "at 5.00 V, limit 100 mA" for a reading's text. */
export function describeSupplyConditions(s: { name?: string; id: string; channel: number; volts?: number; currentLimit?: number; output?: boolean; rail?: string }[]): string {
  const on = s.filter((x) => x.output);
  if (!on.length) return "";
  return on.map((x) => `${x.rail ?? `${x.name ?? x.id} CH${x.channel}`} at ${x.volts !== undefined ? `${x.volts.toFixed(2)} V` : "? V"}, limit ${x.currentLimit !== undefined ? fmtA(x.currentLimit) : "?"}`).join("; ");
}
