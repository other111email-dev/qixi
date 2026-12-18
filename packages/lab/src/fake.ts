/**
 * Simulated instruments (D0116), so the lab bench can be tried and tested
 * without hardware (Ben, 2026-11-19: a Tektronix DPO2014B, a
 * Hantek DSO2C10 100 MHz 2-channel and a Keysight 34465A DMM, common bench
 * instruments). Each one is a TCP server speaking the subset
 * of the real instrument's SCPI that the drivers use, so the drivers are
 * exercised end to end; pointing a device card at the real instrument's
 * address is the only change.
 *
 * Signals come from a spec per channel (sine, square, …, with noise) or from
 * a trace, e.g. a simulated net's transient waveform: the "measured" signal
 * then is the simulation plus noise and the scope's 8-bit quantisation.
 */
import { createServer, type Server, type Socket } from "node:net";
import { encodeBlock, scpiFormat, scpiMatch, scpiNumber, splitCommands } from "./scpi.ts";

export interface SignalSpec {
  shape: "sine" | "square" | "triangle" | "dc" | "trace";
  /** Hz */
  freq?: number;
  /** Peak amplitude, V (A for currents). */
  amplitude?: number;
  offset?: number;
  /** RMS noise added to every sample. */
  noise?: number;
  /** Square wave duty cycle, 0–1. */
  duty?: number;
  /** For "trace": samples (repeats with its own length when `periodic`). */
  trace?: { t: number[]; v: number[]; periodic?: boolean };
}

export type FakeModel = "DPO2014B" | "DSO2C10" | "34465A";

// Replies are 7-bit ASCII, as IEEE 488.2 asks of an instrument (and as real Tektronix, Hantek and Keysight units send):
// the fake writes its socket as latin1 bytes (binary waveform blocks need that), so a non-ASCII letter here would reach
// the client as one byte that isn't UTF-8 ("Zhinü" showed as "Zhin\uFFFD" in the terminal, batch 26 review).
export const FAKE_MODELS: Record<FakeModel, { manufacturer: string; kind: "scope" | "dmm"; idn: (serial: string) => string; channels: number }> = {
  DPO2014B: { manufacturer: "Tektronix", kind: "scope", idn: (s) => `TEKTRONIX,DPO2014B,${s},CF:91.1CT FV:v1.52 (simulated by Zhinu)`, channels: 4 },
  DSO2C10: { manufacturer: "Hantek", kind: "scope", idn: (s) => `Hantek,DSO2C10,${s},3.0.0(simulated by Zhinu)`, channels: 2 },
  "34465A": { manufacturer: "Keysight Technologies", kind: "dmm", idn: (s) => `Keysight Technologies,34465A,${s},A.03.01-02.40-03.01-00.52-02-01 (simulated by Zhinu)`, channels: 1 },
};

/** Gaussian noise (Box–Muller) from a seeded generator, so tests are repeatable. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  const u = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
  return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
}

/** The clean signal at time t. */
export function signalAt(sp: SignalSpec, t: number): number {
  const a = sp.amplitude ?? 1, off = sp.offset ?? 0, f = sp.freq ?? 1000;
  const ph = ((t * f) % 1 + 1) % 1;
  switch (sp.shape) {
    case "dc": return off;
    case "sine": return off + a * Math.sin(2 * Math.PI * ph);
    case "square": return off + (ph < (sp.duty ?? 0.5) ? a : -a);
    case "triangle": return off + a * (ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph);
    case "trace": {
      const tr = sp.trace;
      if (!tr || !tr.t.length) return off;
      const span = tr.t.at(-1)! - tr.t[0]!;
      let x = t;
      if (tr.periodic && span > 0) x = tr.t[0]! + ((((t - tr.t[0]!) % span) + span) % span);
      if (x <= tr.t[0]!) return tr.v[0]! + off;
      if (x >= tr.t.at(-1)!) return tr.v.at(-1)! + off;
      let lo = 0, hi = tr.t.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (tr.t[mid]! <= x) lo = mid;
        else hi = mid;
      }
      const k = (x - tr.t[lo]!) / (tr.t[hi]! - tr.t[lo]! || 1);
      return tr.v[lo]! + k * (tr.v[hi]! - tr.v[lo]!) + off;
    }
  }
}

/** Time of the first edge through `level` in the direction `slope`, within one period (or the trace), so the trigger is at t = 0. */
function triggerShift(sp: SignalSpec, level: number, slope: "rise" | "fall"): number {
  if (sp.shape === "dc") return 0;
  const span = sp.shape === "trace" ? (sp.trace?.t.at(-1) ?? 0) - (sp.trace?.t[0] ?? 0) : 1 / (sp.freq ?? 1000);
  const start = sp.shape === "trace" ? (sp.trace?.t[0] ?? 0) : 0;
  const n = 2000;
  let prev = signalAt(sp, start);
  for (let i = 1; i <= n; i++) {
    const t = start + (span * i) / n;
    const v = signalAt(sp, t);
    if (slope === "rise" ? prev < level && v >= level : prev > level && v <= level) return t;
    prev = v;
  }
  return sp.shape === "trace" ? 0 : 0;
}

interface ScopeState {
  timebase: number;
  record: number;
  ch: { enabled: boolean; scale: number; offset: number; coupling: string }[];
  trigger: { source: number; level: number; slope: "rise" | "fall" };
  running: boolean;
  dataSource: number;
  /** Last acquisition per channel: raw 8-bit counts. */
  acquired: Map<number, Int8Array>;
}

export interface FakeInstrument {
  model: FakeModel;
  serial: string;
  host: string;
  port: number;
  /** Change what a channel (or the DMM's input, channel 1) sees. */
  setSignal(channel: number, spec: SignalSpec): void;
  /** Commands received, for tests and for seeing what Zhinü sent. */
  log: string[];
  close(): Promise<void>;
}

export async function startFake(model: FakeModel, opts: { port?: number; host?: string; serial?: string; signals?: Record<number, SignalSpec>; seed?: number } = {}): Promise<FakeInstrument> {
  const meta = FAKE_MODELS[model];
  const serial = opts.serial ?? (model === "DPO2014B" ? "C0SIM01" : model === "DSO2C10" ? "CN2SIM0001" : "MY5SIM0001");
  const signals = new Map<number, SignalSpec>(Object.entries(opts.signals ?? {}).map(([k, v]) => [Number(k), v]));
  if (!signals.size) {
    signals.set(1, model === "34465A" ? { shape: "dc", offset: 3.3, noise: 0.0005 } : { shape: "square", freq: 1000, amplitude: 1.65, offset: 1.65, noise: 0.01 });
    if (meta.kind === "scope") signals.set(2, { shape: "sine", freq: 1000, amplitude: 0.5, noise: 0.005 });
  }
  const noise = rng(opts.seed ?? 42);
  const log: string[] = [];
  const st: ScopeState = {
    timebase: 200e-6,
    record: 10_000,
    ch: Array.from({ length: meta.channels }, (_, i) => ({ enabled: i < 2, scale: 1, offset: 0, coupling: "DC" })),
    trigger: { source: 1, level: 1.65, slope: "rise" },
    running: true,
    dataSource: 1,
    acquired: new Map(),
  };
  let dmmFn = "VOLT:DC";

  const sample = (ch: number, t: number) => {
    const sp = signals.get(ch);
    if (!sp) return 0;
    let v = signalAt(sp, t) + (sp.noise ?? 0) * noise();
    if (st.ch[ch - 1]?.coupling === "GND") v = 0;
    return v;
  };
  /** One acquisition of every enabled channel: 8-bit counts, 25 per division, around the channel offset. */
  const acquire = () => {
    const trigSp = signals.get(st.trigger.source);
    const shift = trigSp ? triggerShift(trigSp, st.trigger.level, st.trigger.slope) : 0;
    const n = model === "DSO2C10" ? 4000 : st.record;
    const span = 10 * st.timebase;
    for (let ch = 1; ch <= meta.channels; ch++) {
      const c = st.ch[ch - 1]!;
      const out = new Int8Array(n);
      for (let i = 0; i < n; i++) {
        const t = shift - span / 2 + (span * i) / n;
        let v = sample(ch, t);
        if (c.coupling === "AC") v -= signals.get(ch)?.offset ?? 0;
        const counts = Math.round(((model === "DSO2C10" ? v + c.offset : v - c.offset) / c.scale) * 25);
        out[i] = Math.max(-127, Math.min(127, counts));
      }
      st.acquired.set(ch, out);
    }
  };
  acquire();

  type Reply = string | Uint8Array | undefined;
  const handle = (header: string, args: string): Reply => {
    const m = (p: string) => scpiMatch(p, header);
    let n: number[] | undefined;
    if (m("*IDN?")) return meta.idn(serial);
    if (m("*RST")) return undefined;
    if (m("*CLS")) return undefined;
    if (m("*OPC?")) return "1";
    if (m("SYSTem:ERRor?") || m("SYSTem:ERRor:NEXT?")) return '+0,"No error"';

    if (model === "34465A") {
      for (const [k, [fn, unit]] of Object.entries({ "VOLTage:DC": ["VOLT:DC", 1], "VOLTage:AC": ["VOLT:AC", 1], "CURRent:DC": ["CURR:DC", 1], "CURRent:AC": ["CURR:AC", 1], RESistance: ["RES", 1], FRESistance: ["FRES", 1], FREQuency: ["FREQ", 1], CONTinuity: ["CONT", 1], DIODe: ["DIOD", 1], CAPacitance: ["CAP", 1] } as const)) {
        if (m(`MEASure:${k}?`)) {
          dmmFn = fn;
          void unit;
          return dmmValue();
        }
        if (m(`CONFigure:${k}`)) {
          dmmFn = fn;
          return undefined;
        }
      }
      if (m("READ?")) return dmmValue();
      if (m("CONFigure?")) return `"${dmmFn} +1.00000000E+01,+3.00000000E-06"`;
      return unknown(header);
    }

    if (model === "DPO2014B") {
      if (m("HEADer") || m("VERBose")) return undefined;
      if (m("HORizontal:SCAle")) return void (st.timebase = scpiNumber(args));
      if (m("HORizontal:SCAle?")) return scpiFormat(st.timebase, 4);
      if (m("HORizontal:RECOrdlength?")) return String(st.record);
      if (m("HORizontal:RECOrdlength")) return void (st.record = Math.max(100, Math.min(125_000, Math.round(scpiNumber(args)))));
      if ((n = m("SELect:CH<n>"))) return void (chan(n[0]!).enabled = /^(ON|1)/i.test(args));
      if ((n = m("SELect:CH<n>?"))) return chan(n[0]!).enabled ? "1" : "0";
      if ((n = m("CH<n>:SCAle"))) return void (chan(n[0]!).scale = scpiNumber(args));
      if ((n = m("CH<n>:SCAle?"))) return scpiFormat(chan(n[0]!).scale, 4);
      if ((n = m("CH<n>:OFFSet"))) return void (chan(n[0]!).offset = scpiNumber(args));
      if ((n = m("CH<n>:OFFSet?"))) return scpiFormat(chan(n[0]!).offset, 4);
      if ((n = m("CH<n>:COUPling"))) return void (chan(n[0]!).coupling = args.toUpperCase().slice(0, 3));
      if ((n = m("CH<n>:COUPling?"))) return chan(n[0]!).coupling;
      if (m("TRIGger:A:EDGE:SOUrce")) return void (st.trigger.source = Number(/(\d)/.exec(args)?.[1] ?? 1));
      if (m("TRIGger:A:EDGE:SOUrce?")) return `CH${st.trigger.source}`;
      if ((n = m("TRIGger:A:LEVel:CH<n>"))) return void (st.trigger.level = scpiNumber(args));
      if ((n = m("TRIGger:A:LEVel:CH<n>?"))) return scpiFormat(st.trigger.level, 4);
      if (m("TRIGger:A:EDGE:SLOpe")) return void (st.trigger.slope = /^FALL/i.test(args) ? "fall" : "rise");
      if (m("TRIGger:A:EDGE:SLOpe?")) return st.trigger.slope === "fall" ? "FALL" : "RISE";
      if (m("ACQuire:STOPAfter")) return undefined;
      if (m("ACQuire:STATE")) {
        if (/^(RUN|ON|1)/i.test(args)) acquire();
        return undefined;
      }
      if (m("ACQuire:STATE?")) return "0";
      if (m("DATa:SOUrce")) return void (st.dataSource = Number(/(\d)/.exec(args)?.[1] ?? 1));
      if (m("DATa:ENCdg") || m("DATa:WIDth") || m("DATa:STARt") || m("DATa:STOP")) return undefined;
      const span = 10 * st.timebase;
      if (m("WFMOutpre:NR_Pt?")) return String(st.record);
      if (m("WFMOutpre:XINcr?")) return scpiFormat(span / st.record, 6);
      if (m("WFMOutpre:XZEro?")) return scpiFormat(-span / 2, 6);
      if (m("WFMOutpre:PT_Off?")) return "0";
      if (m("WFMOutpre:YMUlt?")) return scpiFormat(chan(st.dataSource).scale / 25, 6);
      if (m("WFMOutpre:YOFf?")) return "0";
      if (m("WFMOutpre:YZEro?")) return scpiFormat(chan(st.dataSource).offset, 6);
      if (m("CURVe?")) return Array.from(st.acquired.get(st.dataSource) ?? []).join(",");
      return unknown(header);
    }

    // DSO2C10 (FITTED command set, see drivers.ts)
    if (m(":TIMebase:SCALe")) return void (st.timebase = scpiNumber(args));
    if (m(":TIMebase:SCALe?")) return scpiFormat(st.timebase, 4);
    if ((n = m(":CHANnel<n>:DISPlay"))) return void (chan(n[0]!).enabled = /^(ON|1)/i.test(args));
    if ((n = m(":CHANnel<n>:DISPlay?"))) return chan(n[0]!).enabled ? "1" : "0";
    if ((n = m(":CHANnel<n>:SCALe"))) return void (chan(n[0]!).scale = scpiNumber(args));
    if ((n = m(":CHANnel<n>:SCALe?"))) return scpiFormat(chan(n[0]!).scale, 4);
    if ((n = m(":CHANnel<n>:OFFSet"))) return void (chan(n[0]!).offset = scpiNumber(args));
    if ((n = m(":CHANnel<n>:OFFSet?"))) return scpiFormat(chan(n[0]!).offset, 4);
    if ((n = m(":CHANnel<n>:COUPling"))) return void (chan(n[0]!).coupling = args.toUpperCase().slice(0, 3));
    if ((n = m(":CHANnel<n>:COUPling?"))) return chan(n[0]!).coupling;
    if (m(":TRIGger:EDGE:SOURce")) return void (st.trigger.source = Number(/(\d)/.exec(args)?.[1] ?? 1));
    if (m(":TRIGger:EDGE:SOURce?")) return `CHANnel${st.trigger.source}`;
    if (m(":TRIGger:EDGE:LEVel")) return void (st.trigger.level = scpiNumber(args));
    if (m(":TRIGger:EDGE:LEVel?")) return scpiFormat(st.trigger.level, 4);
    if (m(":TRIGger:EDGE:SLOPe")) return void (st.trigger.slope = /^FALL/i.test(args) ? "fall" : "rise");
    if (m(":TRIGger:EDGE:SLOPe?")) return st.trigger.slope === "fall" ? "FALLing" : "RISing";
    if (m(":TRIGger:STATus?")) return "STOP";
    if (m(":SINGle")) return void acquire();
    if (m(":RUN") || m(":STOP")) return undefined;
    if (m(":WAVeform:SOURce")) return void (st.dataSource = Number(/(\d)/.exec(args)?.[1] ?? 1));
    if (m(":WAVeform:XINCrement?")) return scpiFormat((10 * st.timebase) / 4000, 6);
    if (m(":WAVeform:DATA?")) {
      const a = st.acquired.get(st.dataSource) ?? new Int8Array(0);
      return encodeBlock(new Uint8Array(a.buffer, a.byteOffset, a.length));
    }
    return unknown(header);
  };
  const chan = (n: number) => {
    const c = st.ch[n - 1];
    if (!c) throw new Error(`no channel ${n}`);
    return c;
  };
  const dmmValue = () => {
    const sp = signals.get(1) ?? { shape: "dc" as const, offset: 0 };
    const t = Date.now() / 1000;
    const base = dmmFn === "VOLT:AC" || dmmFn === "CURR:AC" ? (sp.amplitude ?? 0) / Math.SQRT2 : dmmFn === "FREQ" ? (sp.freq ?? 0) : signalAt(sp, t);
    return scpiFormat(base + (sp.noise ?? 0) * noise());
  };
  const errors: string[] = [];
  const unknown = (header: string): Reply => {
    errors.push(header);
    return undefined;
  };

  const sockets = new Set<Socket>();
  const server: Server = createServer((sock) => {
    sockets.add(sock);
    sock.on("close", () => sockets.delete(sock));
    let pending = "";
    sock.on("data", (d) => {
      pending += d.toString("latin1");
      let i;
      while ((i = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, i).replace(/\r$/, "");
        pending = pending.slice(i + 1);
        log.push(line);
        for (const c of splitCommands(line)) {
          let r: Reply;
          try {
            r = handle(c.header, c.args);
          } catch {
            r = undefined;
          }
          if (r === undefined) continue;
          if (typeof r === "string") sock.write(`${r}\n`, "latin1");
          else {
            sock.write(r);
            sock.write("\n");
          }
        }
      }
    });
    sock.on("error", () => sockets.delete(sock));
  });
  const host = opts.host ?? "127.0.0.1";
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 0, host, () => resolve());
  });
  const port = (server.address() as { port: number }).port;
  return {
    model, serial, host, port, log,
    setSignal(channel, spec) {
      signals.set(channel, spec);
      acquire();
    },
    close: () => new Promise<void>((resolve) => {
      for (const s of sockets) s.destroy();
      server.close(() => resolve());
    }),
  };
}
