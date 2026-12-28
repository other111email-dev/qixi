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
 *
 * The DSO2C10 behaves as a real one did over USB (docs/lab-hantek/README.md): the maker "undefined", empty answers before
 * a trace, the packet with its 128 bytes in front, offset and trigger level on steps of 1/25 division, the level kept in
 * divisions, no answer to a command it doesn't know. What wasn't measured (both channels, more than one packet, single
 * shot) follows the driver's FITTED reading, so it only shows that the two agree. `usbPath` is the same instrument as a
 * USB-TMC device in this process, with messages that end without a newline and a link that sticks after a timeout. A LAN
 * socket has no message ends, so there each answer still gets a newline (the real one has no LAN).
 */
import { createServer, type Server, type Socket } from "node:net";
import { scpiFormat, scpiMatch, scpiNumber, splitCommands } from "./scpi.ts";
import { simulatedUsbtmc, type UsbtmcPort } from "./transport.ts";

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
  DSO2C10: { manufacturer: "Hantek", kind: "scope", idn: (s) => `undefined, DSO2C10, ${s}, 2.0.0(simulated by Zhinu)`, channels: 2 },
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
  ch: { enabled: boolean; scale: number; offset: number; coupling: string; probe: number }[];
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
  /** The DSO2C10 as a USB-TMC device in this process: a path for a card with transport "usbtmc". */
  usbPath?: string;
  /** Commands received, for tests and for seeing what Zhinü sent. */
  log: string[];
  close(): Promise<void>;
}

let usbCount = 0;

/**
 * The USB side as measured: an answer is one message without a newline, given in pieces of what each read asks for. A
 * read with nothing to give times out, and the question after a timeout fails once more. A long answer read with
 * another size than 4096, 2048 or 1024 bytes stalls the same way. (On the real one the clear commands came in between;
 * whether closing and opening does as much isn't known, so that isn't shown by this.)
 */
function usbPort(run: (line: string, reply: (r: string | Uint8Array) => void) => void, timeoutMs: number): () => UsbtmcPort {
  let out = new Uint8Array(0);
  let stuck = false;
  const fail = async (code: string): Promise<never> => {
    out = new Uint8Array(0);
    await new Promise((r) => setTimeout(r, timeoutMs));
    throw Object.assign(new Error(`${code}: read`), { code });
  };
  return () => ({
    async write(bytes) {
      out = new Uint8Array(0);
      const answers: Uint8Array[] = [];
      run(Buffer.from(bytes).toString("latin1").replace(/\n$/, ""), (r) => answers.push(typeof r === "string" ? Buffer.from(r, "latin1") : r));
      out = new Uint8Array(Buffer.concat(answers));
    },
    async read(into) {
      if (stuck) {
        stuck = false;
        return fail("EPIPE");
      }
      if (!out.length || (out.length > 128 && ![4096, 2048, 1024].includes(into.length))) {
        stuck = true;
        return fail("ETIMEDOUT");
      }
      const n = Math.min(into.length, out.length);
      into.set(out.subarray(0, n));
      out = out.slice(n);
      return n;
    },
    close: async () => undefined,
  });
}

export async function startFake(model: FakeModel, opts: { port?: number; host?: string; serial?: string; signals?: Record<number, SignalSpec>; seed?: number; /** DSO2C10: points per channel. */ points?: number; /** DSO2C10: no trigger, so no trace, while this says so (tests). */ noTrigger?: () => boolean; /** Questions that get no answer (tests). */ mute?: RegExp; /** DSO2C10 over USB: how long a read waits (the kernel driver: 5 s). */ usbTimeoutMs?: number } = {}): Promise<FakeInstrument> {
  const meta = FAKE_MODELS[model];
  const serial = opts.serial ?? (model === "DPO2014B" ? "C0SIM01" : model === "DSO2C10" ? "CN2SIM0001" : "MY5SIM0001");
  const signals = new Map<number, SignalSpec>(Object.entries(opts.signals ?? {}).map(([k, v]) => [Number(k), v]));
  if (!signals.size) {
    signals.set(1, model === "34465A" ? { shape: "dc", offset: 3.3, noise: 0.0005 } : { shape: "square", freq: 1000, amplitude: 1.65, offset: 1.65, noise: 0.01 });
    if (meta.kind === "scope") signals.set(2, { shape: "sine", freq: 1000, amplitude: 0.5, noise: 0.005 });
  }
  const errors: string[] = [];
  const noise = rng(opts.seed ?? 42);
  const log: string[] = [];
  const st: ScopeState = {
    timebase: 200e-6,
    record: 10_000,
    ch: Array.from({ length: meta.channels }, (_, i) => ({ enabled: i < 2, scale: 1, offset: 0, coupling: "DC", probe: 1 })),
    trigger: { source: 1, level: 1.65, slope: "rise" },
    running: true,
    dataSource: 1,
    acquired: new Map(),
  };
  const points = opts.points ?? 4000;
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
    const n = model === "DSO2C10" ? points : st.record;
    const span = 10 * st.timebase;
    for (let ch = 1; ch <= meta.channels; ch++) {
      const c = st.ch[ch - 1]!;
      const out = new Int8Array(n);
      for (let i = 0; i < n; i++) {
        const t = shift - span / 2 + (span * i) / n;
        let v = sample(ch, t);
        if (c.coupling === "AC") v -= signals.get(ch)?.offset ?? 0;
        const counts = Math.round(((model === "DSO2C10" ? v + c.offset : v - c.offset) / c.scale) * 25);
        out[i] = Math.max(model === "DSO2C10" ? -128 : -127, Math.min(127, counts));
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
    if (m("SYSTem:ERRor?") || m("SYSTem:ERRor:NEXT?")) {
      const e = errors.pop();
      return e ? `-113,"Undefined header"` : '+0,"No error"';
    }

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

    // DSO2C10 (docs/lab-hantek/README.md)
    const step = (v: number, scale: number) => (Math.round((v / scale) * 25) / 25) * scale;
    if (m(":TIMebase:SCALe")) return void (st.timebase = scpiNumber(args));
    if (m(":TIMebase:SCALe?")) return scpiFormat(st.timebase, 4);
    if ((n = m(":CHANnel<n>:DISPlay"))) return void (chan(n[0]!).enabled = /^(ON|1)/i.test(args));
    if ((n = m(":CHANnel<n>:DISPlay?"))) return chan(n[0]!).enabled ? "1" : "0";
    if ((n = m(":CHANnel<n>:SCALe"))) {
      const c = chan(n[0]!), scale = scpiNumber(args);
      // The trigger level stays where it is on the screen: its volts change.
      if (n[0] === st.trigger.source) st.trigger.level *= scale / c.scale;
      return void (c.scale = scale);
    }
    if ((n = m(":CHANnel<n>:SCALe?"))) return scpiFormat(chan(n[0]!).scale, 4);
    if ((n = m(":CHANnel<n>:OFFSet"))) return void (chan(n[0]!).offset = step(scpiNumber(args), chan(n[0]!).scale));
    if ((n = m(":CHANnel<n>:OFFSet?"))) return scpiFormat(chan(n[0]!).offset, 4);
    if ((n = m(":CHANnel<n>:PROBe"))) {
      const c = chan(n[0]!), probe = scpiNumber(args);
      const k = probe / c.probe;
      if (n[0] === st.trigger.source) st.trigger.level *= k;
      return void Object.assign(c, { probe, scale: c.scale * k, offset: c.offset * k });
    }
    if ((n = m(":CHANnel<n>:PROBe?"))) return String(chan(n[0]!).probe);
    if ((n = m(":CHANnel<n>:COUPling"))) return void (chan(n[0]!).coupling = args.toUpperCase().slice(0, 3));
    if ((n = m(":CHANnel<n>:COUPling?"))) return chan(n[0]!).coupling;
    if (m(":TRIGger:EDGE:SOURce")) return void (st.trigger.source = Number(/(\d)/.exec(args)?.[1] ?? 1));
    if (m(":TRIGger:EDGE:SOURce?")) return `CHANnel${st.trigger.source}`;
    if (m(":TRIGger:EDGE:LEVel")) return void (st.trigger.level = step(scpiNumber(args), chan(st.trigger.source).scale));
    if (m(":TRIGger:EDGE:LEVel?")) return scpiFormat(st.trigger.level, 4);
    if (m(":TRIGger:EDGE:SLOPe")) return void (st.trigger.slope = /^FALL/i.test(args) ? "fall" : "rise");
    if (m(":TRIGger:EDGE:SLOPe?")) return st.trigger.slope === "fall" ? "FALLing" : "RISing";
    if (m(":TRIGger:STATus?")) return "STOP";
    if (m(":SINGle")) return void acquire();
    if (m(":RUN") || m(":STOP")) return undefined;
    if ((n = m(":MEASure:CHANnel<n>:ITEM?"))) return "0";
    if (m("PRIVate:WAVeform:DATA:ALL?")) return tracePacket();
    return unknown(header);
  };
  /** The next answer to the trace question: nothing yet twice, then the trace in packets of 4000 bytes. */
  let asked = 0;
  let sending: { on: number[]; data: Uint8Array; at: number } | undefined;
  const tracePacket = (): Uint8Array => {
    const latin = (t: string) => Uint8Array.from(t, (c) => c.charCodeAt(0));
    const nine = (v: number) => String(v).padStart(9, "0");
    /** "5.000e+04": C's %e, whose exponent has two digits. */
    const e = (v: number, digits: number) => v.toExponential(digits).replace(/e([+-])(\d)$/, "e$10$2");
    if (!sending) {
      if (opts.noTrigger?.() || asked++ < 2) return latin("#9000000000");
      asked = 0;
      acquire();
      const on = st.ch.flatMap((c, i) => (c.enabled ? [i + 1] : []));
      const data = new Uint8Array(points * on.length);
      // FITTED (drivers.ts, parseHantekTrace): several channels in turns of 2000 points.
      on.forEach((ch, k) => st.acquired.get(ch)!.forEach((c, i) => (data[on.length === 1 ? i : (Math.floor(i / 2000) * on.length + k) * 2000 + (i % 2000)] = c)));
      if (!data.length) return latin("#9000000000");
      sending = { on, data, at: 0 };
    }
    const { on, data, at } = sending;
    const part = data.subarray(at, at + 4000);
    const p = new Uint8Array(128 + part.length);
    p.set(latin(`#9${nine(p.length)}${nine(data.length)}${nine(at)}`));
    if (at === 0) {
      p.set(latin("00"), 29);
      const v = new DataView(p.buffer);
      st.ch.forEach((c, i) => {
        v.setInt16(39 + 2 * i, Math.round((c.offset / c.scale) * 25), true);
        p.set(latin(e(c.scale, 1)), 47 + 7 * i);
      });
      for (const i of [2, 3]) p.set(latin("1.0e+00"), 47 + 7 * i);
      p.set(latin([1, 2, 3, 4].map((c) => (on.includes(c) ? "1" : "0")).join("")), 75);
      p.set(latin(e(points / (10 * st.timebase), 3)), 79);
      p.set(latin("000001"), 88);
      p.set(latin("+0.00e+00"), 103);
    }
    p.set(part, 128);
    sending = at + part.length < data.length ? { on, data, at: at + part.length } : undefined;
    return p;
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
  const unknown = (header: string): Reply => {
    errors.push(header);
    return undefined;
  };

  /** One line from the client: its commands run in turn, `reply` for each answer. */
  const run = (line: string, reply: (r: string | Uint8Array) => void) => {
    log.push(line);
    for (const c of splitCommands(line)) {
      let r: Reply;
      try {
        r = opts.mute?.test(c.header) ? undefined : handle(c.header, c.args);
      } catch {
        r = undefined;
      }
      if (r !== undefined) reply(r);
    }
  };

  const usbPath = model === "DSO2C10" ? `simulated:usbtmc:${serial}:${++usbCount}` : undefined;
  if (usbPath) simulatedUsbtmc.set(usbPath, usbPort(run, opts.usbTimeoutMs ?? 5000));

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
        run(line, (r) => {
          sock.write(r, "latin1");
          sock.write("\n");
        });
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
    model, serial, host, port, log, ...(usbPath ? { usbPath } : {}),
    setSignal(channel, spec) {
      signals.set(channel, spec);
      acquire();
    },
    close: () => new Promise<void>((resolve) => {
      if (usbPath) simulatedUsbtmc.delete(usbPath);
      for (const s of sockets) s.destroy();
      server.close(() => resolve());
    }),
  };
}
