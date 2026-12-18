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
 * - Hantek DSO2C10 (DSO2000 series SCPI): FITTED, not checked against a real
 *   DSO2C10. Channel, timebase and trigger commands follow the manual's
 *   :CHANnel<n> / :TIMebase / :TRIGger:EDGE tree; the waveform read
 *   (:WAVeform:SOURce, :WAVeform:XINCrement?, :WAVeform:DATA? as a block of
 *   signed bytes, 25 counts per division) is Zhinü's assumption. Check it
 *   with the real scope; the ad-hoc route works meanwhile.
 */
import { parseIdn, scpiFormat, scpiNumber } from "./scpi.ts";
import type { Transport } from "./transport.ts";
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
  y: number[];
  unit: "V";
}

export interface Driver {
  id: string;
  label: string;
  kind: "dmm" | "scope" | "supply" | "other";
  matches(idn: Idn): boolean;
  /** Power supplies (D0118, supply.ts). */
  supply?: SupplyDriver;
  dmm?: {
    functions: DmmFunction[];
    measure(t: Transport, fn: DmmFunction): Promise<{ value: number; unit: string }>;
  };
  scope?: {
    channels: number;
    settings(t: Transport): Promise<ScopeSettings>;
    setup(t: Transport, s: ScopeSettings): Promise<void>;
    /** Arm one acquisition and wait for it (changes the instrument's state). */
    single(t: Transport, timeoutMs?: number): Promise<void>;
    /** Read what was acquired (doesn't change the settings). */
    capture(t: Transport, channels: number[]): Promise<Waveform[]>;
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
        out.push({ channel: ch, t0: xzero - ptoff * xinc, dt: xinc, y: raw.map((r) => (r - yoff) * ymult + yzero), unit: "V" });
      }
      return out;
    },
  },
};

const hantekSlope = { rise: "RISing", fall: "FALLing" } as const;

/** FITTED (see the top of this file): not yet checked against a real DSO2C10. */
export const hantekDso2000: Driver = {
  id: "hantek-dso2000",
  label: "Hantek DSO2000 series (FITTED, unchecked)",
  kind: "scope",
  matches: (i) => /hantek/i.test(i.manufacturer) && /^DSO2[CD]\d{2}/i.test(i.model),
  scope: {
    channels: 2,
    async settings(t) {
      const channels: Record<string, ChannelSettings> = {};
      for (let ch = 1; ch <= 2; ch++) {
        channels[ch] = {
          enabled: /^(1|ON)/i.test((await t.query(`:CHANnel${ch}:DISPlay?`)).trim()),
          scale: await num(t, `:CHANnel${ch}:SCALe?`),
          offset: await num(t, `:CHANnel${ch}:OFFSet?`),
          coupling: (await t.query(`:CHANnel${ch}:COUPling?`)).trim().toUpperCase().slice(0, 3) as ChannelSettings["coupling"],
        };
      }
      const src = Number(/(\d)/.exec(await t.query(":TRIGger:EDGE:SOURce?"))?.[1] ?? 1);
      const slope = /^FALL/i.test((await t.query(":TRIGger:EDGE:SLOPe?")).trim()) ? "fall" : "rise";
      return { timebase: await num(t, ":TIMebase:SCALe?"), channels, trigger: { source: src, level: await num(t, ":TRIGger:EDGE:LEVel?"), slope } };
    },
    async setup(t, s) {
      if (s.timebase !== undefined) await t.write(`:TIMebase:SCALe ${scpiFormat(s.timebase, 4)}`);
      for (const [k, c] of Object.entries(s.channels ?? {})) {
        if (c.enabled !== undefined) await t.write(`:CHANnel${k}:DISPlay ${c.enabled ? "ON" : "OFF"}`);
        if (c.scale !== undefined) await t.write(`:CHANnel${k}:SCALe ${scpiFormat(c.scale, 4)}`);
        if (c.offset !== undefined) await t.write(`:CHANnel${k}:OFFSet ${scpiFormat(c.offset, 4)}`);
        if (c.coupling) await t.write(`:CHANnel${k}:COUPling ${c.coupling}`);
      }
      const tr = s.trigger;
      if (tr?.source !== undefined) await t.write(`:TRIGger:EDGE:SOURce CHANnel${tr.source}`);
      if (tr?.level !== undefined) await t.write(`:TRIGger:EDGE:LEVel ${scpiFormat(tr.level, 4)}`);
      if (tr?.slope) await t.write(`:TRIGger:EDGE:SLOPe ${hantekSlope[tr.slope]}`);
    },
    async single(t, timeoutMs = 10_000) {
      await t.write(":SINGle");
      const deadline = Date.now() + timeoutMs;
      while (!/^STOP/i.test((await t.query(":TRIGger:STATus?")).trim())) {
        if (Date.now() > deadline) throw new Error("No trigger: the acquisition didn't finish (check the trigger level and source)");
        await new Promise((r) => setTimeout(r, 100));
      }
    },
    async capture(t, channels) {
      const out: Waveform[] = [];
      const timebase = await num(t, ":TIMebase:SCALe?");
      for (const ch of channels) {
        await t.write(`:WAVeform:SOURce CHANnel${ch}`);
        const scale = await num(t, `:CHANnel${ch}:SCALe?`);
        const offset = await num(t, `:CHANnel${ch}:OFFSet?`);
        const dt = await num(t, ":WAVeform:XINCrement?");
        const bytes = await t.queryBlock(":WAVeform:DATA?");
        const y = Array.from(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length), (b) => (b / 25) * scale - offset);
        out.push({ channel: ch, t0: -5 * timebase, dt, y, unit: "V" });
      }
      return out;
    },
  },
};

/** Any SCPI instrument: identify and raw queries only. */
export const genericScpi: Driver = { id: "scpi", label: "Generic SCPI", kind: "other", matches: () => true };

/** Supplies (D0118): see supply.ts for the command sets and what is FITTED. */
export const supplyDrivers: Driver[] = [
  { id: "scpi-supply", label: "SCPI supply (Keysight E36xx style; FITTED)", kind: "supply", matches: (i) => (/keysight|agilent/i.test(i.manufacturer) && /^E36\d/i.test(i.model)) || /^SIM-SUPPLY/i.test(i.model), supply: scpiSupply },
  { id: "rigol-dp800", label: "Rigol DP800 (FITTED, unchecked)", kind: "supply", matches: (i) => /rigol/i.test(i.manufacturer) && /^DP8/i.test(i.model), supply: rigolDp800 },
  { id: "siglent-spd", label: "Siglent SPD3303 (FITTED, unchecked)", kind: "supply", matches: (i) => /siglent/i.test(i.manufacturer) && /^SPD/i.test(i.model), supply: siglentSpd },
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
