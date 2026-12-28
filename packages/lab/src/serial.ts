/**
 * Serial ports (D0118, PLAN §5.18): RS-232 / USB-serial instruments and the
 * DUT console, with no native module. On Linux a serial port is a tty: the
 * line is set up with `stty` (coreutils, everywhere), then the port's file is
 * opened non-blocking and read through Node's own tty stream (libuv polls
 * it, so reads never block a thread and closing never hangs).
 *
 * Port discovery reads sysfs: /sys/class/tty/<name>/device → the USB device
 * above it (idVendor, idProduct, serial, manufacturer, product), and the
 * stable names in /dev/serial/by-id/. Built-in UARTs (ttyS*) are listed only
 * when the kernel found a UART there (`type` ≠ 0).
 *
 * Linux only for now; macOS (`stty -f`, /dev/cu.*) and Windows (COM ports)
 * need their own small piece when someone needs them.
 *
 * DTR/RTS: the kernel raises DTR and RTS when a tty is opened (stty itself
 * opens it), which resets boards with an auto-reset circuit (Arduino-style).
 * Keeping them low needs the TIOCMBIC ioctl before the first open, which
 * Node can't do without a native module, so it isn't offered; `-hupcl` at
 * least keeps DTR up on close (no second reset). Boards that reset on open:
 * expect a boot log when the console opens.
 */
import { execFile } from "node:child_process";
import { closeSync, constants, existsSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { ReadStream, WriteStream } from "node:tty";
import { promisify } from "node:util";
import { Framed, LinkLost, NotSent, type SerialLine } from "./transport.ts";

const run = promisify(execFile);

export interface SerialSettings extends SerialLine {
  baud: number;
}

export const BAUD_RATES = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600, 1000000, 1500000, 2000000, 3000000] as const;

export const EOL: Record<NonNullable<SerialLine["eol"]>, string> = { "\n": "\n", "\r\n": "\r\n", "\r": "\r", "": "" };

/** The `stty` arguments for a line (exported for tests and for the device card text). */
export function sttyArgs(path: string, s: SerialSettings): string[] {
  if (!BAUD_RATES.includes(s.baud as (typeof BAUD_RATES)[number])) throw new Error(`${s.baud} baud isn't a rate Linux serial ports take (${BAUD_RATES.join(", ")})`);
  const parity = s.parity ?? "none";
  const flow = s.flow ?? "none";
  return [
    "-F", path, String(s.baud),
    // raw: no line editing, no echo, no CR/LF translation; clocal: ignore modem lines; -hupcl: don't drop DTR on close (it resets many boards).
    "raw", "-echo", "-echoe", "-echok", "-echoctl", "-echoke", "clocal", "-hupcl", "cread",
    s.dataBits === 7 ? "cs7" : "cs8",
    parity === "none" ? "-parenb" : "parenb", parity === "odd" ? "parodd" : "-parodd",
    s.stopBits === 2 ? "cstopb" : "-cstopb",
    flow === "rtscts" ? "crtscts" : "-crtscts",
    ...(flow === "xonxoff" ? ["ixon", "ixoff"] : ["-ixon", "-ixoff"]),
    "min", "1", "time", "0",
  ];
}

export const describeLine = (s: SerialSettings) => `${s.baud} ${s.dataBits ?? 8}${(s.parity ?? "none")[0]!.toUpperCase()}${s.stopBits ?? 1}${s.flow && s.flow !== "none" ? ` ${s.flow}` : ""}`;

function explain(path: string, e: unknown): Error {
  const code = (e as NodeJS.ErrnoException).code;
  if (code === "EACCES") return new Error(`No permission to open ${path}: add your user to the "dialout" group (sudo usermod -aG dialout $USER, then log in again)`);
  if (code === "ENOENT") return new Error(`${path} doesn't exist: is the adapter plugged in? (Lab panel → serial ports lists what is there)`);
  if (code === "EBUSY") return new Error(`${path} is in use by another program (a terminal, ModemManager?)`);
  return e instanceof Error ? e : new Error(String(e));
}

/** Set a port's line (baud, parity, …) with stty. */
export async function configurePort(path: string, s: SerialSettings): Promise<void> {
  if (process.platform !== "linux") throw new Error("Serial ports are only built for Linux so far (stty + /dev/tty*); use the ad-hoc route meanwhile");
  if (!existsSync(path)) throw explain(path, Object.assign(new Error("missing"), { code: "ENOENT" }));
  try {
    await run("stty", sttyArgs(path, s));
  } catch (e) {
    const msg = (e as { stderr?: string }).stderr?.trim();
    if (msg && /Permission denied/i.test(msg)) throw explain(path, Object.assign(new Error(msg), { code: "EACCES" }));
    throw new Error(`Can't set up ${path} (${describeLine(s)}): ${msg || (e as Error).message}`);
  }
}

/** An open serial port as a byte stream (the DUT console uses this directly). */
export class SerialPort {
  readonly path: string;
  readonly settings: SerialSettings;
  private r: ReadStream;
  private w: WriteStream;
  private listeners = new Set<(d: Uint8Array) => void>();
  private closers = new Set<(why?: Error) => void>();
  closed = false;
  private constructor(path: string, settings: SerialSettings, rfd: number, wfd: number) {
    this.path = path;
    this.settings = settings;
    this.r = new ReadStream(rfd);
    this.w = new WriteStream(wfd);
    this.r.on("data", (d: Buffer) => {
      const u = new Uint8Array(d);
      for (const l of this.listeners) l(u);
    });
    const end = (e?: Error) => {
      if (this.closed) return;
      this.closed = true;
      for (const c of this.closers) c(e);
    };
    this.r.on("error", (e) => end(e));
    this.w.on("error", (e) => end(e));
    this.r.on("close", () => end());
  }

  static async open(path: string, settings: SerialSettings): Promise<SerialPort> {
    await configurePort(path, settings);
    let rfd: number, wfd: number;
    try {
      rfd = openSync(path, constants.O_RDONLY | constants.O_NOCTTY | constants.O_NONBLOCK);
    } catch (e) {
      throw explain(path, e);
    }
    try {
      wfd = openSync(path, constants.O_WRONLY | constants.O_NOCTTY | constants.O_NONBLOCK);
    } catch (e) {
      closeSync(rfd); // don't leak the read side
      throw explain(path, e);
    }
    return new SerialPort(path, settings, rfd, wfd);
  }

  onData(fn: (d: Uint8Array) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  onClose(fn: (why?: Error) => void): () => void {
    this.closers.add(fn);
    return () => this.closers.delete(fn);
  }
  write(data: string | Uint8Array): Promise<void> {
    if (this.closed) return Promise.reject(new Error(`${this.path} is closed`));
    return new Promise((res, rej) => this.w.write(data, (e) => (e ? rej(e) : res())));
  }
  async close(): Promise<void> {
    if (this.closed && this.r.destroyed) return;
    this.closed = true;
    for (const c of this.closers) c();
    this.r.destroy();
    this.w.destroy();
  }
}

/** SCPI (or any line protocol) over a serial port. */
export class SerialTransport extends Framed {
  readonly label: string;
  private port: SerialPort;
  private eol: string;
  private waiters: (() => void)[] = [];
  private error?: Error;
  private constructor(port: SerialPort, s: SerialSettings) {
    super();
    this.port = port;
    this.label = `${port.path} @ ${describeLine(s)}`;
    this.eol = EOL[s.eol ?? "\n"];
    this.replyEnd = s.replyEnd ?? "lf";
    if (s.idleMs) this.idleMs = s.idleMs;
    port.onData((d) => {
      const b = new Uint8Array(this.buf.length + d.length);
      b.set(this.buf);
      b.set(d, this.buf.length);
      this.buf = b;
      this.heard(new Uint8Array(d));
      for (const w of this.waiters.splice(0)) w();
    });
    port.onClose((e) => {
      this.error = e ?? new Error(`${port.path} closed`);
      for (const w of this.waiters.splice(0)) w();
    });
  }
  static async open(path: string, s: SerialSettings): Promise<SerialTransport> {
    return new SerialTransport(await SerialPort.open(path, s), s);
  }
  protected more(timeoutMs: number): Promise<void> {
    if (this.error) return Promise.reject(this.error);
    return new Promise((res) => {
      const t = setTimeout(res, Math.max(1, timeoutMs));
      this.waiters.push(() => {
        clearTimeout(t);
        res();
      });
    });
  }
  /** A late answer still comes down the same wire, so it is read past; only SCPI has questions with known answers for that. */
  protected async recover(): Promise<void> {
    const lost = (why: string) => new LinkLost(`${this.label}: a question had no answer, so later answers can't be told apart (${why}). Commands still go out; connect again for more questions.`);
    if (this.replyEnd === "idle") throw lost("this protocol has no question to check with");
    this.discardInput();
    try {
      await this.verify();
    } catch (e) {
      throw lost((e as Error).message);
    }
    this.setLate(false);
  }
  protected async send(cmd: string): Promise<void> {
    if (this.error) throw new NotSent(this.error.message);
    try {
      await this.port.write(cmd + this.eol);
    } catch (e) {
      throw new NotSent(`${this.label}: ${(e as Error).message}`);
    }
  }
  async close(): Promise<void> {
    await this.port.close();
  }
}

/** A serial port found on this computer. */
export interface SerialPortInfo {
  /** The device file to open: the stable /dev/serial/by-id/… name when there is one. */
  path: string;
  /** The kernel name, e.g. /dev/ttyUSB0. */
  device: string;
  kind: "usb" | "acm" | "uart" | "pty" | "other";
  /** USB vendor and product id (hex), e.g. 0403:6001 for an FTDI FT232R. */
  vid?: string;
  pid?: string;
  usbSerial?: string;
  manufacturer?: string;
  product?: string;
  /** The driver, e.g. ftdi_sio, cp210x, ch341, pl2303, cdc_acm. */
  driver?: string;
  byId?: string;
}

const read = (p: string) => {
  try {
    return readFileSync(p, "utf8").trim() || undefined;
  } catch {
    return undefined;
  }
};

/**
 * Serial ports on this computer, from sysfs. `sys` and `dev` are for tests
 * (a fixture tree in place of /sys and /dev).
 */
export function listSerialPorts(opts: { sys?: string; dev?: string } = {}): SerialPortInfo[] {
  const sys = opts.sys ?? "/sys";
  const dev = opts.dev ?? "/dev";
  const cls = join(sys, "class/tty");
  if (!existsSync(cls)) return [];
  const byId = new Map<string, string>();
  const idDir = join(dev, "serial/by-id");
  if (existsSync(idDir)) {
    for (const f of readdirSync(idDir)) {
      try {
        byId.set(basename(resolve(idDir, readlinkSync(join(idDir, f)))), join(idDir, f));
      } catch {
        // a dangling link
      }
    }
  }
  const out: SerialPortInfo[] = [];
  for (const name of readdirSync(cls).sort()) {
    const base = join(cls, name);
    if (!existsSync(join(base, "device"))) continue; // virtual consoles, ptys
    const kind: SerialPortInfo["kind"] = /^ttyUSB/.test(name) ? "usb" : /^ttyACM/.test(name) ? "acm" : /^tty(S|AMA|mxc|THS)/.test(name) ? "uart" : "other";
    if (kind === "uart" && read(join(base, "type")) === "0") continue; // no UART behind it
    const info: SerialPortInfo = { path: byId.get(name) ?? join(dev, name), device: join(dev, name), kind };
    if (byId.has(name)) info.byId = byId.get(name)!;
    let devPath: string;
    try {
      devPath = realpathSync(join(base, "device"));
    } catch {
      devPath = join(base, "device");
    }
    try {
      info.driver = basename(realpathSync(join(devPath, "driver")));
    } catch {
      // no driver link
    }
    // Walk up to the USB device (the directory with idVendor).
    for (let d = devPath, i = 0; i < 6 && d.startsWith(sys) && d !== sys; d = dirname(d), i++) {
      const vid = read(join(d, "idVendor"));
      if (!vid) continue;
      info.vid = vid;
      const pid = read(join(d, "idProduct"));
      if (pid) info.pid = pid;
      const ser = read(join(d, "serial"));
      if (ser) info.usbSerial = ser;
      const man = read(join(d, "manufacturer"));
      if (man) info.manufacturer = man;
      const prod = read(join(d, "product"));
      if (prod) info.product = prod;
      break;
    }
    out.push(info);
  }
  return out;
}

export const describePort = (p: SerialPortInfo) =>
  `${p.path}${p.path !== p.device ? ` (${p.device})` : ""}: ${[p.manufacturer, p.product].filter(Boolean).join(" ") || p.kind}${p.vid ? ` [${p.vid}:${p.pid ?? "?"}]` : ""}${p.usbSerial ? ` SN ${p.usbSerial}` : ""}${p.driver ? `, ${p.driver}` : ""}`;

