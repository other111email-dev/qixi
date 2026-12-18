/**
 * A simulated bench supply and a simulated DUT (D0118), so the supply API,
 * the console and the bring-up session (D0121) run without hardware.
 *
 * The supply has three channels (30 V/3 A, 30 V/3 A, 6 V/3 A), each with a
 * resistive load standing in for the DUT: with the output on, the channel is
 * in CV at the set voltage until the load wants more than the current limit,
 * then in CC at the limit (V = I_limit × R). OVP trips the output when the
 * set voltage is above the OVP level. It speaks the generic SCPI dialect
 * (supply.ts) over TCP, or over a serial line (a pty pair) in SCPI or the
 * Korad-style line protocol, so both serial drivers are exercised end to end.
 *
 * The simulated DUT is a serial console: a boot log when it is powered (or
 * reset), a prompt, and a few commands, like a small embedded board.
 */
import { createServer, type Server, type Socket } from "node:net";
import { openPtyPair, type PtyPair } from "./pty.ts";
import { scpiFormat, scpiMatch, scpiNumber, splitCommands } from "./scpi.ts";

export interface LoadModel {
  /** The DUT's resistance seen by the channel, Ω (Infinity = nothing connected). */
  ohms: number;
  /** A constant current drawn on top (A), e.g. a regulator's quiescent draw. */
  amps?: number;
}

export interface FakeSupplyChannel {
  volts: number;
  currentLimit: number;
  output: boolean;
  ovp: number;
  ovpTripped: boolean;
  load: LoadModel;
  max: { volts: number; current: number };
}

export interface FakeSupply {
  serial: string;
  /** TCP address (protocol scpi), or the pty path for serial. */
  host?: string;
  port?: number;
  path?: string;
  protocol: "scpi" | "line";
  channels: FakeSupplyChannel[];
  /** What the terminals see now. */
  terminal(ch: number): { volts: number; current: number; mode: "CV" | "CC" | "off" };
  setLoad(ch: number, load: LoadModel): void;
  /** Called when an output switches (the simulated DUT boots on it). */
  onOutput(fn: (ch: number, on: boolean) => void): void;
  log: string[];
  close(): Promise<void>;
}

export interface FakeSupplyOptions {
  transport?: "tcp" | "serial";
  protocol?: "scpi" | "line";
  port?: number;
  host?: string;
  serial?: string;
  loads?: Record<number, LoadModel>;
  /** Measurement noise, relative (default 0.0005). */
  noise?: number;
  /** Commands matching this are logged but ignored, like a supply that drops a command (tests). */
  drop?: RegExp;
}

export async function startFakeSupply(opts: FakeSupplyOptions = {}): Promise<FakeSupply> {
  const protocol = opts.protocol ?? "scpi";
  const serial = opts.serial ?? "SIMPSU0001";
  const maxes = [{ volts: 30, current: 3 }, { volts: 30, current: 3 }, { volts: 6, current: 3 }];
  const channels: FakeSupplyChannel[] = maxes.map((max, i) => ({ volts: 0, currentLimit: 0.1, output: false, ovp: max.volts * 1.1, ovpTripped: false, load: opts.loads?.[i + 1] ?? { ohms: 50 }, max }));
  const log: string[] = [];
  const outputListeners: ((ch: number, on: boolean) => void)[] = [];
  let sel = 1;
  let seed = 7;
  const noise = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5) * 2 * (opts.noise ?? 0.0005);
  const chan = (n: number) => {
    const c = channels[n - 1];
    if (!c) throw new Error(`no channel ${n}`);
    return c;
  };
  const terminal = (n: number) => {
    const c = chan(n);
    if (!c.output) return { volts: 0, current: 0, mode: "off" as const };
    const want = c.volts / c.load.ohms + (c.load.amps ?? 0);
    if (want <= c.currentLimit) return { volts: c.volts, current: want, mode: "CV" as const };
    const v = Math.max(0, (c.currentLimit - (c.load.amps ?? 0)) * c.load.ohms);
    return { volts: Math.min(c.volts, v), current: c.currentLimit, mode: "CC" as const };
  };
  const setOutput = (n: number, on: boolean) => {
    const c = chan(n);
    if (on && c.volts > c.ovp) {
      c.ovpTripped = true;
      on = false;
    }
    if (c.output === on) return;
    c.output = on;
    if (on) c.ovpTripped = false;
    for (const l of outputListeners) l(n, on);
  };
  const setVolts = (n: number, v: number) => {
    const c = chan(n);
    c.volts = Math.max(0, Math.min(c.max.volts, v));
    if (c.output && c.volts > c.ovp) {
      c.ovpTripped = true;
      setOutput(n, false);
    }
  };
  const setCurrent = (n: number, a: number) => void (chan(n).currentLimit = Math.max(0, Math.min(chan(n).max.current, a)));
  const chArg = (args: string) => {
    const m = /CH(\d)/i.exec(args);
    return m ? Number(m[1]) : sel;
  };
  const meas = (x: number) => scpiFormat(x * (1 + noise()) + (x === 0 ? 0 : 0), 6);

  // Generic SCPI dialect (supply.ts scpiSupply), plus "CH<n>" arguments on MEASure and APPLy CH<n>,v,i.
  const scpi = (header: string, args: string): string | undefined => {
    const m = (p: string) => scpiMatch(p, header);
    if (m("*IDN?")) return `Zhinu,SIM-SUPPLY3,${serial},1.0 (simulated by Zhinu)`;
    if (m("*RST")) {
      for (let i = 1; i <= 3; i++) setOutput(i, false);
      return undefined;
    }
    if (m("*CLS")) return undefined;
    if (m("*OPC?")) return "1";
    if (m("SYSTem:ERRor?")) return '+0,"No error"';
    if (m("INSTrument:NSELect")) return void (sel = Math.max(1, Math.min(3, Math.round(scpiNumber(args)))));
    if (m("INSTrument:NSELect?")) return String(sel);
    if (m("INSTrument:SELect") || m("INSTrument")) return void (sel = chArg(args));
    if (m("VOLTage") || m("SOURce:VOLTage")) return void setVolts(sel, scpiNumber(args));
    if (m("VOLTage?") || m("SOURce:VOLTage?")) return scpiFormat(chan(sel).volts, 6);
    if (m("CURRent") || m("SOURce:CURRent")) return void setCurrent(sel, scpiNumber(args));
    if (m("CURRent?") || m("SOURce:CURRent?")) return scpiFormat(chan(sel).currentLimit, 6);
    if (m("VOLTage:PROTection") || m("VOLTage:PROTection:LEVel")) return void (chan(sel).ovp = scpiNumber(args));
    if (m("VOLTage:PROTection?") || m("VOLTage:PROTection:LEVel?")) return scpiFormat(chan(sel).ovp, 6);
    if (m("VOLTage:PROTection:TRIPped?")) return chan(sel).ovpTripped ? "1" : "0";
    if (m("APPLy")) {
      const parts = args.split(",").map((x) => x.trim());
      const ch = /^CH\d/i.test(parts[0] ?? "") ? chArg(parts.shift()!) : sel;
      if (parts[1] !== undefined) setCurrent(ch, scpiNumber(parts[1]));
      if (parts[0] !== undefined) setVolts(ch, scpiNumber(parts[0]));
      return undefined;
    }
    if (m("OUTPut") || m("OUTPut:STATe")) {
      const parts = args.split(",").map((x) => x.trim());
      const ch = /^CH\d/i.test(parts[0] ?? "") ? chArg(parts.shift()!) : sel;
      setOutput(ch, /^(ON|1)/i.test(parts[0] ?? ""));
      return undefined;
    }
    if (m("OUTPut?") || m("OUTPut:STATe?")) return chan(chArg(args)).output ? "1" : "0";
    if (m("OUTPut:MODE?")) return terminal(chArg(args)).mode === "off" ? "CV" : terminal(chArg(args)).mode;
    if (m("MEASure:VOLTage?") || m("MEASure:VOLTage:DC?")) return meas(terminal(chArg(args)).volts);
    if (m("MEASure:CURRent?") || m("MEASure:CURRent:DC?")) return meas(terminal(chArg(args)).current);
    log.push(`unknown: ${header}`);
    return undefined;
  };

  // Korad-style line protocol (supply.ts LINE_PRESETS.korad): one channel, no terminators either way.
  const line = (cmd: string): string | undefined => {
    let x: RegExpExecArray | null;
    if (cmd === "*IDN?") return `ZHINU SIM-PSU1 V1.0 SN:${serial}`;
    if ((x = /^VSET(\d):([\d.]+)$/.exec(cmd))) return void setVolts(Number(x[1]), Number(x[2]));
    if ((x = /^ISET(\d):([\d.]+)$/.exec(cmd))) return void setCurrent(Number(x[1]), Number(x[2]));
    if ((x = /^VSET(\d)\?$/.exec(cmd))) return chan(Number(x[1])).volts.toFixed(2);
    if ((x = /^ISET(\d)\?$/.exec(cmd))) return chan(Number(x[1])).currentLimit.toFixed(3);
    if ((x = /^VOUT(\d)\?$/.exec(cmd))) return terminal(Number(x[1])).volts.toFixed(2);
    if ((x = /^IOUT(\d)\?$/.exec(cmd))) return terminal(Number(x[1])).current.toFixed(3);
    if ((x = /^OUT([01])$/.exec(cmd))) return void setOutput(1, x[1] === "1");
    if (cmd === "STATUS?") {
      const t = terminal(1);
      return String.fromCharCode((chan(1).output ? 1 << 6 : 0) | (t.mode === "CC" ? 0 : 1));
    }
    if ((x = /^OVP([01])$/.exec(cmd))) return undefined;
    if ((x = /^OCP([01])$/.exec(cmd))) return undefined;
    log.push(`unknown: ${cmd}`);
    return undefined;
  };

  /** Feed bytes from one connection; answers go to `reply`. */
  const session = (reply: (s: string) => void) => {
    let pending = "";
    let idle: ReturnType<typeof setTimeout> | undefined;
    return (d: Uint8Array) => {
      pending += Buffer.from(d).toString("latin1");
      if (protocol === "line") {
        // No terminator: a command is what came before a short pause (or a known command followed by the next).
        if (idle) clearTimeout(idle);
        idle = setTimeout(() => {
          const cmd = pending.replace(/[\r\n]+/g, "").trim();
          pending = "";
          if (!cmd) return;
          log.push(cmd);
          if (opts.drop?.test(cmd)) return;
          let r: string | undefined;
          try {
            r = line(cmd);
          } catch {
            r = undefined;
          }
          if (r !== undefined) reply(r);
        }, 25);
        return;
      }
      let i;
      while ((i = pending.search(/[\r\n]/)) >= 0) {
        const ln = pending.slice(0, i);
        pending = pending.slice(i + 1);
        if (!ln.trim()) continue;
        log.push(ln);
        for (const c of splitCommands(ln)) {
          if (opts.drop?.test(`${c.header} ${c.args}`.trim())) continue;
          let r: string | undefined;
          try {
            r = scpi(c.header, c.args);
          } catch {
            r = undefined;
          }
          if (r !== undefined) reply(`${r}\n`);
        }
      }
    };
  };

  const base = {
    serial, protocol, channels, terminal, log,
    setLoad: (ch: number, l: LoadModel) => void (chan(ch).load = l),
    onOutput: (fn: (ch: number, on: boolean) => void) => void outputListeners.push(fn),
  };

  if (opts.transport === "serial") {
    const pty = await openPtyPair();
    const feed = session((s) => pty.write(Buffer.from(s, "latin1")));
    pty.onData(feed);
    return { ...base, path: pty.path, close: () => pty.close() };
  }
  if (protocol === "line") throw new Error("The line protocol is a serial thing: use transport serial");
  const sockets = new Set<Socket>();
  const server: Server = createServer((sock) => {
    sockets.add(sock);
    sock.on("close", () => sockets.delete(sock));
    sock.on("error", () => sockets.delete(sock));
    sock.on("data", session((s) => sock.write(s, "latin1")));
  });
  const host = opts.host ?? "127.0.0.1";
  await new Promise<void>((res, rej) => {
    server.once("error", rej);
    server.listen(opts.port ?? 0, host, () => res());
  });
  return {
    ...base, host, port: (server.address() as { port: number }).port,
    close: () => new Promise<void>((res) => {
      for (const s of sockets) s.destroy();
      server.close(() => res());
    }),
  };
}

export interface FakeDut {
  path: string;
  /** Power the DUT (prints its boot log) or cut it. */
  power(on: boolean): void;
  readonly powered: boolean;
  /** Lines it received. */
  log: string[];
  close(): Promise<void>;
}

/**
 * A simulated DUT console on a pty: boots when powered (a boot log, then a
 * prompt), answers `help`, `version`, `vin`, `led on|off`, `reset`, and
 * says "unknown command" to anything else. Starts powered unless told not to.
 */
export async function startFakeDut(opts: { name?: string; powered?: boolean; bootDelayMs?: number } = {}): Promise<FakeDut> {
  const pty: PtyPair = await openPtyPair();
  const name = opts.name ?? "zhinu-sim-board";
  const log: string[] = [];
  let powered = false;
  let timers: ReturnType<typeof setTimeout>[] = [];
  const say = (s: string) => powered && pty.write(`${s}\r\n`);
  const boot = () => {
    for (const t of timers) clearTimeout(t);
    timers = [];
    const lines = [
      "",
      `${name} bootloader 2.1 (simulated by Zhinü)`,
      "CPU: Cortex-M4 @ 168 MHz",
      "DRAM: 192 KiB",
      "Checking supply... VIN OK",
      "Starting application...",
      `${name} v1.4.2 ready`,
    ];
    lines.forEach((l, i) => timers.push(setTimeout(() => say(l), (opts.bootDelayMs ?? 40) * (i + 1))));
    timers.push(setTimeout(() => powered && pty.write("> "), (opts.bootDelayMs ?? 40) * (lines.length + 1)));
  };
  let pending = "";
  pty.onData((d) => {
    if (!powered) return; // an unpowered board says nothing (and hears nothing)
    pending += Buffer.from(d).toString("latin1");
    let i;
    while ((i = pending.search(/[\r\n]/)) >= 0) {
      const cmd = pending.slice(0, i).trim();
      pending = pending.slice(i + 1).replace(/^[\r\n]/, "");
      if (!cmd) {
        pty.write("> ");
        continue;
      }
      log.push(cmd);
      pty.write(`${cmd}\r\n`); // echo, like most consoles
      if (cmd === "help") say("commands: help, version, vin, led on|off, reset");
      else if (cmd === "version") say(`${name} v1.4.2 (build 2026-11-19)`);
      else if (cmd === "vin") say("VIN = 5.01 V");
      else if (/^led (on|off)$/.test(cmd)) say(`LED ${cmd.slice(4)}`);
      else if (cmd === "reset") {
        boot();
        continue;
      } else say(`unknown command: ${cmd}`);
      pty.write("> ");
    }
  });
  const dut: FakeDut = {
    path: pty.path,
    log,
    get powered() {
      return powered;
    },
    power(on) {
      if (on === powered) return;
      powered = on;
      if (on) boot();
      else for (const t of timers) clearTimeout(t);
    },
    close: () => {
      for (const t of timers) clearTimeout(t);
      return pty.close();
    },
  };
  if (opts.powered !== false) dut.power(true);
  return dut;
}
