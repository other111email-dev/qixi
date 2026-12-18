/**
 * How Zhinü talks to an instrument or DUT (D0116): raw SCPI over TCP (LXI
 * instruments' socket port: 5025 on Keysight, set on the Tektronix's
 * Utility > I/O menu), and USB-TMC through the Linux kernel driver
 * (/dev/usbtmc0, no extra library), and serial ports (serial.ts, D0118:
 * `stty` + the port's file, no native module). VXI-11/HiSLIP are not built
 * yet; those devices go the ad-hoc route (scripts) until they are.
 */
import { Socket } from "node:net";
import { open, type FileHandle } from "node:fs/promises";
import { blockSize, decodeBlock } from "./scpi.ts";

export const Connection = {
  describe(c: ConnectionInfo): string {
    if (c.transport === "tcp") return `${c.host}:${c.port ?? 5025}`;
    if (c.transport === "usbtmc") return c.path ?? "/dev/usbtmc0";
    if (c.transport === "serial") return `${c.path ?? "?"} @ ${c.baud ?? 115200}`;
    return c.transport;
  },
};

export interface ConnectionInfo {
  transport: "tcp" | "usbtmc" | "serial" | "manual";
  host?: string;
  port?: number;
  path?: string;
  baud?: number;
  /** Serial line settings beyond the baud rate (D0118). */
  serial?: SerialLine;
}

/** How a serial line is set up (D0118). Defaults: 8N1, no flow control, "\n" both ways. */
export interface SerialLine {
  dataBits?: 7 | 8;
  parity?: "none" | "even" | "odd";
  stopBits?: 1 | 2;
  flow?: "none" | "rtscts" | "xonxoff";
  /** Appended to what is sent. */
  eol?: "\n" | "\r\n" | "\r" | "";
  /** How an answer ends: a newline, a carriage return, or "idle" (no terminator: the answer is what came before a pause, e.g. older supplies). */
  replyEnd?: "lf" | "cr" | "idle";
  /** For replyEnd "idle": the pause that ends an answer, ms. */
  idleMs?: number;
}

export interface Transport {
  write(cmd: string): Promise<void>;
  /** Send a query, read one line back (without the newline). */
  query(cmd: string): Promise<string>;
  /** Send a query whose answer is a definite-length block (#<n><len><bytes>). */
  queryBlock(cmd: string): Promise<Uint8Array>;
  close(): Promise<void>;
  readonly label: string;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

/** Read helpers on top of "give me more bytes". */
export abstract class Framed implements Transport {
  protected buf: Uint8Array = new Uint8Array(0);
  /** A block's terminating newline may arrive later than the block: skip it then. */
  private afterBlock = false;
  abstract readonly label: string;
  protected abstract more(timeoutMs: number): Promise<void>;
  abstract write(cmd: string): Promise<void>;
  abstract close(): Promise<void>;
  timeoutMs = 10_000;
  /** How an answer ends (serial devices differ; LAN and USB-TMC are always "lf"). */
  replyEnd: "lf" | "cr" | "idle" = "lf";
  idleMs = 150;

  /** Drop whatever arrived unasked (a device's banner, a late answer). */
  discardInput() {
    this.buf = new Uint8Array(0);
  }

  protected async line(): Promise<string> {
    const deadline = Date.now() + this.timeoutMs;
    if (this.replyEnd === "idle") {
      for (;;) {
        if (this.buf.length) {
          const n = this.buf.length;
          await this.more(this.idleMs);
          if (this.buf.length === n) {
            const s = dec.decode(this.buf).replace(/[\r\n]+$/, "");
            this.buf = new Uint8Array(0);
            return s;
          }
          continue;
        }
        if (Date.now() > deadline) throw new Error(`${this.label}: no answer within ${this.timeoutMs / 1000} s`);
        await this.more(deadline - Date.now());
      }
    }
    const term = this.replyEnd === "cr" ? 13 : 10;
    for (;;) {
      if (this.afterBlock && (this.buf[0] === 10 || this.buf[0] === 13)) {
        this.buf = this.buf.subarray(this.buf[0] === 13 && this.buf[1] === 10 ? 2 : 1);
        this.afterBlock = false;
      }
      const i = this.buf.indexOf(term);
      if (i >= 0) {
        this.afterBlock = false;
        const s = dec.decode(this.buf.subarray(0, i)).replace(/\r$/, "").replace(/^\n/, "");
        this.buf = this.buf.subarray(i + 1);
        return s;
      }
      if (Date.now() > deadline) throw new Error(`${this.label}: no answer within ${this.timeoutMs / 1000} s`);
      await this.more(deadline - Date.now());
    }
  }

  async query(cmd: string): Promise<string> {
    await this.write(cmd);
    return this.line();
  }

  async queryBlock(cmd: string): Promise<Uint8Array> {
    await this.write(cmd);
    const deadline = Date.now() + this.timeoutMs;
    for (;;) {
      // Skip anything before the block's '#'.
      const start = this.buf.indexOf(35);
      if (start > 0) this.buf = this.buf.subarray(start);
      const size = start >= 0 ? blockSize(this.buf) : undefined;
      if (size !== undefined && this.buf.length >= size) {
        const data = decodeBlock(this.buf).slice();
        this.buf = this.buf.subarray(size);
        if (this.buf[0] === 13) this.buf = this.buf.subarray(1);
        if (this.buf[0] === 10) this.buf = this.buf.subarray(1);
        else this.afterBlock = true;
        return data;
      }
      if (Date.now() > deadline) throw new Error(`${this.label}: block answer incomplete after ${this.timeoutMs / 1000} s`);
      await this.more(deadline - Date.now());
    }
  }
}

export class TcpTransport extends Framed {
  readonly label: string;
  private sock: Socket;
  private waiters: (() => void)[] = [];
  private error?: Error;
  private constructor(sock: Socket, label: string) {
    super();
    this.sock = sock;
    this.label = label;
    sock.on("data", (d: Buffer) => {
      this.buf = concat(this.buf, new Uint8Array(d));
      for (const w of this.waiters.splice(0)) w();
    });
    sock.on("error", (e) => {
      this.error = e;
      for (const w of this.waiters.splice(0)) w();
    });
    sock.on("close", () => {
      this.error ??= new Error(`${label}: connection closed`);
      for (const w of this.waiters.splice(0)) w();
    });
  }
  static connect(host: string, port: number, timeoutMs = 5000): Promise<TcpTransport> {
    return new Promise((resolve, reject) => {
      const sock = new Socket();
      const t = setTimeout(() => {
        sock.destroy();
        reject(new Error(`Can't reach ${host}:${port} (no answer in ${timeoutMs / 1000} s). Is it on, on this network, and is its socket port enabled?`));
      }, timeoutMs);
      sock.once("error", (e) => {
        clearTimeout(t);
        reject(new Error(`Can't connect to ${host}:${port}: ${e.message}`));
      });
      sock.connect(port, host, () => {
        clearTimeout(t);
        sock.setNoDelay(true);
        resolve(new TcpTransport(sock, `${host}:${port}`));
      });
    });
  }
  protected more(timeoutMs: number): Promise<void> {
    if (this.error) return Promise.reject(this.error);
    return new Promise((resolve) => {
      const t = setTimeout(resolve, Math.max(1, timeoutMs));
      this.waiters.push(() => {
        clearTimeout(t);
        resolve();
      });
    });
  }
  async write(cmd: string): Promise<void> {
    if (this.error) throw this.error;
    await new Promise<void>((resolve, reject) => this.sock.write(enc.encode(`${cmd}\n`), (e) => (e ? reject(e) : resolve())));
  }
  async close(): Promise<void> {
    this.sock.end();
    this.sock.destroy();
  }
}

/** USB-TMC through Linux's usbtmc kernel driver: each read returns what the instrument sent. */
export class UsbtmcTransport extends Framed {
  readonly label: string;
  private fh: FileHandle;
  private constructor(fh: FileHandle, label: string) {
    super();
    this.fh = fh;
    this.label = label;
  }
  static async open(path: string): Promise<UsbtmcTransport> {
    if (process.platform !== "linux") throw new Error("USB-TMC is only built for Linux so far (the kernel's usbtmc driver); use the instrument's LAN port, or the ad-hoc route");
    try {
      return new UsbtmcTransport(await open(path, "r+"), path);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "EACCES") throw new Error(`No permission to open ${path}: add a udev rule for the instrument (or your user to its group)`);
      if (code === "ENOENT") throw new Error(`${path} doesn't exist: is the instrument plugged in and on? (ls /dev/usbtmc*)`);
      throw e;
    }
  }
  protected async more(): Promise<void> {
    const chunk = new Uint8Array(65536);
    const { bytesRead } = await this.fh.read(chunk, 0, chunk.length, null);
    if (!bytesRead) throw new Error(`${this.label}: no answer`);
    this.buf = concat(this.buf, chunk.subarray(0, bytesRead));
  }
  async write(cmd: string): Promise<void> {
    await this.fh.write(enc.encode(`${cmd}\n`));
  }
  async close(): Promise<void> {
    await this.fh.close();
  }
}

export async function connect(c: ConnectionInfo): Promise<Transport> {
  if (c.transport === "tcp") {
    if (!c.host) throw new Error("This device has no IP address or host name");
    return TcpTransport.connect(c.host, c.port ?? 5025);
  }
  if (c.transport === "usbtmc") return UsbtmcTransport.open(c.path ?? "/dev/usbtmc0");
  if (c.transport === "serial") {
    if (!c.path) throw new Error("This device has no serial port set (e.g. /dev/ttyUSB0)");
    const { SerialTransport } = await import("./serial.ts");
    return SerialTransport.open(c.path, { baud: c.baud ?? 9600, ...c.serial });
  }
  throw new Error("This device is manual: type its readings in");
}
