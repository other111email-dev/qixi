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
import { driverFor } from "./drivers.ts";
import { blockSize, decodeBlock, parseIdn } from "./scpi.ts";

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
  /**
   * Send a query and read its whole answer as bytes, whatever is in it. `sizeOf` says from the first bytes how long
   * the answer is (undefined: not known yet): a LAN or serial connection has no other way to tell where it ends.
   */
  queryMessage(cmd: string, sizeOf: (sofar: Uint8Array) => number | undefined): Promise<Uint8Array>;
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

/** The instrument didn't answer (a timeout or a stalled transfer), as against an answer that makes no sense. */
export class NoAnswer extends Error {}
/** The line itself couldn't be handed over, so the instrument hasn't heard it. */
export class NotSent extends Error {}
/** It doesn't answer known questions any more either: nothing it says can be trusted until it is connected anew. */
export class LinkLost extends Error {}

/** A name as *IDN? gives it: maker, model, serial, … with a word in the first two. Not a list of numbers (a late trace). */
export function looksLikeName(answer: string): boolean {
  const f = answer.split(",").map((x) => x.trim());
  return f.length >= 3 && f.slice(0, 2).every((x) => x !== "") && f.slice(0, 2).some((x) => /[A-Za-z]{2}/.test(x) && !Number.isFinite(Number(x)));
}

/** Read helpers on top of "give me more bytes". */
export abstract class Framed implements Transport {
  protected buf: Uint8Array = new Uint8Array(0);
  /** Hears the bytes of each read as they came (scripts/lab-scope-check.ts keeps them). */
  onBytes?: (chunk: Uint8Array) => void;
  /** A block's terminating newline may arrive later than the block: skip it then. */
  private afterBlock = false;
  abstract readonly label: string;
  protected abstract more(timeoutMs: number): Promise<void>;
  /** Put a line on the wire, whatever the state of the link. */
  protected abstract send(cmd: string): Promise<void>;
  /** After a question without an answer: see to it that the next answer belongs to its own question, or throw LinkLost. */
  protected abstract recover(): Promise<void>;
  private lateAnswer = false;
  /** A question had no answer: one that still comes would be taken for the next question's. */
  protected isLate(): boolean {
    return this.lateAnswer;
  }
  protected setLate(late: boolean): void {
    this.lateAnswer = late;
  }
  protected silence(why: string): Error {
    this.setLate(true);
    return new NoAnswer(why);
  }
  /**
   * A command goes out at once whatever happened before it; only a question waits for the link to be put right. A line
   * with both goes out at once and as typed, but its answer can't be told from a late one, so it is given up.
   */
  async write(cmd: string): Promise<void> {
    const parts = cmd.split(";");
    const isQuestion = (c: string) => /^\s*[^\s"']*\?/.test(c);
    if (this.isLate() && parts.some(isQuestion)) {
      if (parts.some((c) => c.trim() && !isQuestion(c))) {
        await this.send(cmd);
        await this.recover();
        throw new NoAnswer(`${this.label}: "${cmd}" was sent, but a question before it had no answer, so this one's can't be told apart. Ask again.`);
      }
      await this.recover();
      this.goingOn();
    }
    return this.send(cmd);
  }
  /** Put a command on the wire past everything else ("output off"): no check, no turn to wait for. */
  now(cmd: string): Promise<void> {
    return this.send(cmd);
  }
  /** After `now`: throws NotSent when the connection turns out to be gone, so what was handed over may be lost. */
  async settled(): Promise<void> {}
  /** Nothing more of what is going on here is wanted: a recovery stops at its next step. `now` still works. */
  halt(): void {
    this.halted = true;
  }
  protected halted = false;
  protected goingOn(): void {
    if (this.halted) throw new LinkLost(`${this.label}: stopped`);
  }
  /**
   * Ask two questions whose answers are known, reading past answers that are still on their way: first the name, then
   * one whose answer can't be a name (each driver's own, `linkCheck`). Answers come in the order asked, so after both
   * nothing is left over. An instrument that doesn't know the second one passes with the same name twice in a row.
   * Not covered: after several unanswered questions in a row an answer may still come after both (rare).
   */
  protected async verify(): Promise<void> {
    const ask = async (q: string, ok: (answer: string) => boolean): Promise<string> => {
      this.goingOn();
      await this.send(q);
      for (let i = 0; i < 4; i++) {
        this.goingOn();
        const got = await this.line();
        if (ok(got)) return got;
      }
      throw new NoAnswer(`${this.label}: "${q}" got other answers`);
    };
    this.checking = true;
    try {
      const name = await ask("*IDN?", looksLikeName);
      const { question, ok } = driverFor(parseIdn(name)).linkCheck ?? { question: "*OPC?", ok: /^\+?1$/ };
      try {
        await ask(question, (x) => ok.test(x.trim()));
      } catch (e) {
        if (!(e instanceof NoAnswer)) throw e;
        await ask("*IDN?", (x) => x === name);
      }
    } finally {
      this.checking = false;
    }
  }
  private checking = false;
  /** Tell `onBytes`, except of the link's own questions. */
  protected heard(chunk: Uint8Array): void {
    if (!this.checking) this.onBytes?.(chunk);
  }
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
        if (Date.now() > deadline) throw this.silence(`${this.label}: no answer within ${this.timeoutMs / 1000} s`);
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
      if (Date.now() > deadline) throw this.silence(`${this.label}: no answer within ${this.timeoutMs / 1000} s`);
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
      if (Date.now() > deadline) throw this.silence(`${this.label}: block answer incomplete after ${this.timeoutMs / 1000} s`);
      await this.more(deadline - Date.now());
    }
  }

  async queryMessage(cmd: string, sizeOf: (sofar: Uint8Array) => number | undefined): Promise<Uint8Array> {
    await this.write(cmd);
    const deadline = Date.now() + this.timeoutMs;
    for (;;) {
      // The newline after the block before this one.
      if (this.afterBlock && this.buf[0] === 10) {
        this.buf = this.buf.subarray(1);
        this.afterBlock = false;
      }
      const size = this.buf.length ? sizeOf(this.buf) : undefined;
      if (size !== undefined && this.buf.length >= size) {
        const out = this.buf.slice(0, size);
        this.buf = this.buf.subarray(size);
        if (this.buf[0] === 10) this.buf = this.buf.subarray(1);
        else this.afterBlock = true;
        return out;
      }
      if (Date.now() > deadline) throw this.silence(`${this.label}: ${this.buf.length ? "the answer stopped part-way" : "no answer"} within ${this.timeoutMs / 1000} s`);
      await this.more(deadline - Date.now());
    }
  }
}

export class TcpTransport extends Framed {
  readonly label: string;
  private sock: Socket;
  private waiters: (() => void)[] = [];
  private error?: Error;
  private address: [string, number];
  private constructor(sock: Socket, host: string, port: number) {
    super();
    this.label = `${host}:${port}`;
    this.address = [host, port];
    this.sock = sock;
    this.listen(sock);
  }
  private listen(sock: Socket) {
    sock.on("data", (d: Buffer) => {
      if (sock !== this.sock) return;
      this.buf = concat(this.buf, new Uint8Array(d));
      this.heard(new Uint8Array(d));
      for (const w of this.waiters.splice(0)) w();
    });
    sock.on("error", (e) => {
      if (sock !== this.sock) return;
      this.error = e;
      for (const w of this.waiters.splice(0)) w();
    });
    sock.on("close", () => {
      if (sock !== this.sock) return;
      this.error ??= new Error(`${this.label}: connection closed`);
      for (const w of this.waiters.splice(0)) w();
    });
  }
  static async connect(host: string, port: number, timeoutMs = 5000): Promise<TcpTransport> {
    return new TcpTransport(await TcpTransport.dial(host, port, timeoutMs), host, port);
  }
  private static dial(host: string, port: number, timeoutMs: number): Promise<Socket> {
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
        sock.removeAllListeners("error");
        sock.on("error", () => undefined); // the transport listens in a moment
        resolve(sock);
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
  /**
   * A late answer goes to the connection that asked, so a new one is free of it. The old one is given up only once the
   * new one answers: some instruments serve one connection at a time, and "off" may still need it.
   */
  protected async recover(): Promise<void> {
    let why: Error;
    let fresh: TcpTransport | undefined;
    try {
      fresh = await TcpTransport.connect(...this.address);
      fresh.timeoutMs = Math.min(3000, this.timeoutMs);
      await fresh.query("*IDN?");
      this.goingOn();
      const old = this.sock;
      this.sock = fresh.sock;
      for (const e of ["data", "error", "close"]) this.sock.removeAllListeners(e);
      old.destroy();
      delete this.error;
      this.discardInput();
      this.listen(this.sock);
      this.setLate(false);
      return;
    } catch (e) {
      why = e as Error;
      await fresh?.close();
      this.goingOn();
    }
    if (!this.error) {
      try {
        await this.verify();
        this.setLate(false);
        return;
      } catch {
        // said below
      }
    }
    throw new LinkLost(`${this.label}: no answer to a question, and none on a new connection (${why.message})`);
  }
  protected async send(cmd: string): Promise<void> {
    if (this.error) throw new NotSent(this.error.message);
    await new Promise<void>((resolve, reject) => this.sock.write(enc.encode(`${cmd}\n`), (e) => (e ? reject(new NotSent(`${this.label}: ${e.message}`)) : resolve())));
  }
  /** Handing over to the kernel says nothing about the other end: a closed connection shows a moment later. */
  override async settled(): Promise<void> {
    await new Promise((r) => setTimeout(r, 100));
    if (this.error) throw new NotSent(this.error.message);
  }
  async close(): Promise<void> {
    this.sock.end();
    this.sock.destroy();
  }
}

/** An open /dev/usbtmcN: each write is one message to the instrument, each read one request for (part of) its answer. */
export interface UsbtmcPort {
  read(into: Uint8Array): Promise<number>;
  write(bytes: Uint8Array): Promise<void>;
  close(): Promise<void>;
  /** Another one after the instrument was unplugged or switched off and is back. */
  id?: string;
}

/** Paths that aren't a device file but a simulated instrument in this process (fake.ts, tests). */
export const simulatedUsbtmc = new Map<string, () => UsbtmcPort>();

/**
 * How much one read asks for. The kernel driver passes this on as the transfer size, and an instrument may send less,
 * so by the USB-TMC standard any size works and a small one is harmless; a long answer takes more reads. Not larger:
 * the one instrument tried (a Hantek DSO2C10, docs/lab-hantek) stalls when asked for 16384 or 65536.
 */
export const USBTMC_READ = 4096;

/** Links whose last question got no answer (path → the port's id): kept across connections, because each bench action opens its own. */
const unsureLinks = new Map<string, string | undefined>();

/**
 * USB-TMC through Linux's usbtmc kernel driver. What is right by the standard (USBTMC 1.0, USB488), for every
 * instrument:
 * - the end of a message ends an answer; a newline is usual at the end but not needed. The kernel's read() doesn't
 *   hand on the end-of-message bit, so the end is seen as a read that returned less than was asked for.
 * - *IDN? is answered by every USB488 instrument and changes nothing: it is how a link is tried after a timeout.
 * What is Qixi's own care, harmless for the others:
 * - an instrument that has ended an answer on this link with a newline is held to it: a short read without one is
 *   then only a part, and reading goes on.
 * - an answer as long as a whole number of reads looks unfinished. A known length (a block) or a newline settles it;
 *   without either one more read is made, and if nothing comes what is there is the answer.
 * - after a timeout the device is closed and opened, and the next question waits until two others got their own answers
 *   (`verify`). A command doesn't wait. An instrument that was plugged in again starts afresh.
 *   NOT PROVEN on a real instrument: closing and opening gives the kernel driver a fresh start, but Node has no ioctl,
 *   so the USB clear commands (CLEAR, CLEAR_HALT) that freed the Hantek after a stall can't be sent. If it stays stuck,
 *   the message says to unplug it.
 */
export class UsbtmcTransport extends Framed {
  readonly label: string;
  private path: string;
  private port: UsbtmcPort;
  /** Its answers end in a newline (seen on this connection). */
  private newlineEnds = false;
  private constructor(port: UsbtmcPort, path: string) {
    super();
    this.port = port;
    this.path = path;
    this.label = path;
  }
  static async open(path: string): Promise<UsbtmcTransport> {
    return new UsbtmcTransport(await openUsbtmc(path), path);
  }

  private async readOnce(): Promise<Uint8Array> {
    const chunk = new Uint8Array(USBTMC_READ);
    try {
      return chunk.subarray(0, await this.port.read(chunk));
    } catch (e) {
      throw this.lost(e);
    }
  }
  private lost(e: unknown): Error {
    const code = (e as NodeJS.ErrnoException).code ?? "";
    this.setLate(true);
    if (code === "ENODEV" || code === "ESHUTDOWN") return new Error(`${this.label}: the instrument is gone (unplugged or switched off)`);
    if (code === "ETIMEDOUT") return new NoAnswer(`${this.label}: no answer (it may not know this command)`);
    return new NoAnswer(`${this.label}: no answer${code ? ` (${code})` : `: ${(e as Error).message}`}`);
  }
  protected async more(): Promise<void> {
    const got = await this.readOnce();
    if (got.length) this.heard(got.slice());
    this.buf = concat(this.buf, got);
  }

  /** One answer. `sizeOf` as in queryMessage; without it the answer is text, ended by its message. */
  private async message(sizeOf?: (sofar: Uint8Array) => number | undefined): Promise<Uint8Array> {
    const deadline = Date.now() + this.timeoutMs;
    for (;;) {
      const before = this.buf.length;
      let read = 0;
      try {
        await this.more();
        read = this.buf.length - before;
      } catch (e) {
        // Asked once more to be sure of the end, and there was nothing: what came is the answer.
        if (before && !sizeOf && e instanceof NoAnswer) return this.take();
        throw e;
      }
      const size = this.buf.length ? sizeOf?.(this.buf) : undefined;
      if (size !== undefined) {
        if (this.buf.length >= size) {
          // The newline after a block that filled its last read exactly is still to come: fetch it, or the next question finds it.
          if (this.buf.length === size && read === USBTMC_READ && this.newlineEnds) await this.more().catch(() => undefined);
          return this.take();
        }
        if (!read) throw this.silence(`${this.label}: the answer stopped after ${this.buf.length} of ${size} bytes`);
      } else {
        if (!this.buf.length) throw new Error(`${this.label}: no answer`);
        const newline = this.buf[this.buf.length - 1] === 10;
        if (!read || (newline && !sizeOf)) return this.take();
        if (read < USBTMC_READ && (!this.newlineEnds || sizeOf)) return this.take();
      }
      if (Date.now() > deadline) throw this.silence(`${this.label}: the answer didn't end within ${this.timeoutMs / 1000} s`);
    }
  }
  private take(): Uint8Array {
    const b = this.buf;
    this.buf = new Uint8Array(0);
    return b;
  }

  protected override async line(): Promise<string> {
    const b = await this.message();
    this.newlineEnds = b[b.length - 1] === 10;
    return dec.decode(b).replace(/^\n/, "").replace(/[\r\n]+$/, "");
  }
  override async queryBlock(cmd: string): Promise<Uint8Array> {
    await this.write(cmd);
    const hash = (b: Uint8Array) => b.indexOf(35);
    const b = await this.message((x) => {
      const n = hash(x) < 0 ? undefined : blockSize(x.subarray(hash(x)));
      return n === undefined ? undefined : hash(x) + n;
    });
    const block = hash(b) < 0 ? undefined : b.subarray(hash(b));
    if (!block || blockSize(block) === undefined) throw new Error(`${this.label}: "${cmd}" wasn't answered with a block of data`);
    return decodeBlock(block).slice();
  }
  override async queryMessage(cmd: string, sizeOf: (sofar: Uint8Array) => number | undefined): Promise<Uint8Array> {
    await this.write(cmd);
    return this.message(sizeOf);
  }

  protected override isLate(): boolean {
    return unsureLinks.has(this.path) && unsureLinks.get(this.path) === this.port.id;
  }
  protected override setLate(late: boolean): void {
    if (late) unsureLinks.set(this.path, this.port.id);
    else unsureLinks.delete(this.path);
  }
  private closed = false;
  private reopening: Promise<void> = Promise.resolve();
  private reopen(): Promise<void> {
    const run = async () => {
      await this.port.close().catch(() => undefined);
      this.port = await openUsbtmc(this.path);
      this.discardInput();
    };
    const p = run();
    this.reopening = p.catch(() => undefined);
    return p;
  }
  protected async recover(): Promise<void> {
    const until = Date.now() + 20_000;
    for (let i = 0; i < 4 && Date.now() < until; i++) {
      this.goingOn();
      await this.reopen();
      try {
        await this.verify();
        this.setLate(false);
        return;
      } catch {
        // the first question after a stall may fail; asked again
      }
    }
    throw new LinkLost(`${this.label}: the instrument stopped answering after a question it didn't answer. Unplug its USB cable and plug it in again, or switch it off and on.`);
  }
  /** Writes go one after the other: the system doesn't promise the order of two at once. */
  private wire: Promise<unknown> = Promise.resolve();
  protected send(cmd: string): Promise<void> {
    const p = this.wire.then(() => this.put(cmd));
    this.wire = p.catch(() => undefined);
    return p;
  }
  /** On Linux the kernel holds a write back while a read is waiting (up to its timeout, 5 s): nothing here can shorten that. */
  private async put(cmd: string): Promise<void> {
    await this.reopening;
    if (this.closed) throw new NotSent(`${this.label}: closed`);
    // What is left of an answer nobody read isn't the answer to this.
    this.discardInput();
    const bytes = enc.encode(`${cmd}\n`);
    try {
      await this.port.write(bytes);
    } catch (e) {
      this.setLate(true);
      const why = new NotSent(`${this.label}: "${cmd}" couldn't be sent (${(e as NodeJS.ErrnoException).code ?? (e as Error).message})`);
      if (cmd.includes("?")) throw why;
      // A command: once more on a freshly opened device.
      try {
        await this.reopen();
        await this.port.write(bytes);
      } catch {
        throw why;
      }
    }
  }
  async close(): Promise<void> {
    this.halt();
    this.closed = true;
    await this.reopening;
    await this.port.close();
  }
}

async function openUsbtmc(path: string): Promise<UsbtmcPort> {
  const sim = simulatedUsbtmc.get(path);
  if (sim) return sim();
  if (process.platform !== "linux") throw new Error("USB-TMC is only built for Linux so far (the kernel's usbtmc driver); use the instrument's LAN port, or the ad-hoc route");
  let fh: FileHandle;
  try {
    fh = await open(path, "r+");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EACCES") throw new Error(`No permission to open ${path}: add a udev rule for the instrument (or your user to its group)`);
    if (code === "ENOENT") throw new Error(`${path} doesn't exist: is the instrument plugged in and on? (ls /dev/usbtmc*)`);
    throw e;
  }
  return {
    // The device file is made anew each time the instrument appears.
    id: String((await fh.stat()).ino),
    read: async (into) => (await fh.read(into, 0, into.length, null)).bytesRead,
    write: async (bytes) => void (await fh.write(bytes)),
    close: () => fh.close(),
  };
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
