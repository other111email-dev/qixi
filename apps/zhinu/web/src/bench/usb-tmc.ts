/**
 * USB-TMC over WebUSB (Qixi Q0116): an oscilloscope on the person's own desk, spoken to by their browser. By the
 * standard (USB Test and Measurement Class 1.0): each command is one DEV_DEP_MSG_OUT message on the bulk-out endpoint,
 * each answer is asked for with REQUEST_DEV_DEP_MSG_IN and read from bulk-in until its end-of-message bit.
 *
 * Tried on one real Hantek DSO2C10 with a page of the same shape (docs/lab-hantek/README.md); putting a stuck device
 * right (`recover`) follows the standard and was only tried on a stand-in.
 *
 * Every failure is a BenchProblem: a sentence with what to do, and the raw error for "Copy details".
 */

/** The parts of WebUSB used here (its types aren't in TypeScript's library). */
export interface UsbEndpoint { endpointNumber: number; direction: "in" | "out"; type: "bulk" | "interrupt" | "isochronous" }
export interface UsbAlternate { alternateSetting: number; interfaceClass: number; interfaceSubclass: number; endpoints: UsbEndpoint[] }
export interface UsbInterface { interfaceNumber: number; alternates: UsbAlternate[] }
export interface UsbDevice {
  vendorId: number; productId: number; productName?: string; opened: boolean;
  configuration: { interfaces: UsbInterface[] } | null;
  configurations: { configurationValue: number; interfaces: UsbInterface[] }[];
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(n: number): Promise<void>;
  claimInterface(n: number): Promise<void>;
  releaseInterface(n: number): Promise<void>;
  clearHalt(direction: "in" | "out", endpoint: number): Promise<void>;
  transferOut(endpoint: number, data: Uint8Array): Promise<{ status: string; bytesWritten: number }>;
  transferIn(endpoint: number, length: number): Promise<{ status: string; data?: DataView }>;
  controlTransferIn(setup: { requestType: "class"; recipient: "interface" | "endpoint"; request: number; value: number; index: number }, length: number): Promise<{ status: string; data?: DataView }>;
}
export interface Usb {
  requestDevice(o: { filters: object[] }): Promise<UsbDevice>;
  getDevices(): Promise<UsbDevice[]>;
  addEventListener(type: "disconnect", fn: (e: { device: UsbDevice }) => void): void;
  removeEventListener(type: "disconnect", fn: (e: { device: UsbDevice }) => void): void;
}
export const usbHere = (): Usb | undefined => (navigator as { usb?: Usb }).usb;

/** Only instruments that say they speak USB-TMC, and only in the browser's own list. */
export const TMC_FILTERS = [{ classCode: 0xfe, subclassCode: 0x03 }, { vendorId: 0x049f, productId: 0x505e }];

export class BenchProblem extends Error {
  /** A line to copy into a terminal, where there is one. */
  readonly line?: string;
  /** What that line does. */
  readonly lineDoes?: string;
  /** Which step, and the browser's own words, for whoever looks into it. */
  readonly details: string;
  constructor(step: string, message: string, raw?: unknown, more: { line?: string; lineDoes?: string } = {}) {
    super(message);
    const e = raw as { name?: string; message?: string } | undefined;
    this.details = `${step}: ${e ? `${e.name ?? "Error"}: ${e.message ?? String(raw)}` : "no error from the browser"}`;
    if (more.line) this.line = more.line;
    if (more.lineDoes) this.lineDoes = more.lineDoes;
  }
}

const hex = (n: number) => (n & 0xffff).toString(16).padStart(4, "0");
export type System = "linux" | "windows" | "mac" | "other";
export const systemOf = (ua: string): System => (/Windows/i.test(ua) ? "windows" : /Mac OS X|Macintosh/i.test(ua) ? "mac" : /Android/i.test(ua) ? "other" : /Linux|X11|CrOS/i.test(ua) ? "linux" : "other");

/**
 * Linux: opens the device file of the plugged-in instrument to this person, and makes the system's usbtmc driver let go
 * of it. It finds the device by its USB id, and unplugging undoes both. The ids are numbers from the device.
 */
export const linuxLine = (d: { vendorId: number; productId: number }): string =>
  `for d in /sys/bus/usb/devices/*; do [ "$(cat $d/idVendor 2>/dev/null):$(cat $d/idProduct 2>/dev/null)" = "${hex(d.vendorId)}:${hex(d.productId)}" ] || continue; sudo setfacl -m "u:$(id -un):rw" "$(printf /dev/bus/usb/%03d/%03d $(cat $d/busnum) $(cat $d/devnum))"; for i in $d:*; do [ -e /sys/bus/usb/drivers/usbtmc/\${i##*/} ] && echo "\${i##*/}" | sudo tee /sys/bus/usb/drivers/usbtmc/unbind; done; done`;
const LINUX_DOES = "It finds this instrument by its USB id, lets you (your login on this computer) use it, and makes Linux's own usbtmc driver let go of it. It asks for your password. Unplugging the instrument undoes it.";
const WINDOWS = "On Windows a browser can only use a device that has Microsoft's WinUSB driver. Close the instrument maker's own program first. If it still doesn't work, the instrument needs the WinUSB driver (the free program Zadig can set it); the maker's program may not find the instrument until its own driver is put back. Qixi has not been tried on Windows with a scope yet.";

/** Why the browser couldn't take the device, in words, by the system it runs on. */
export function takenProblem(step: "open" | "claim", raw: unknown, d: { vendorId: number; productId: number }, system: System): BenchProblem {
  if (system === "linux") return new BenchProblem(step, step === "open" ? "Linux doesn't let your browser use this instrument yet. Copy this line into a terminal, press Enter, then press Connect a scope again." : "Another program holds this instrument, most likely Linux's own usbtmc driver (or another tab). Copy this line into a terminal, press Enter, then press Connect a scope again.", raw, { line: linuxLine(d), lineDoes: LINUX_DOES });
  if (system === "windows") return new BenchProblem(step, `The browser couldn't take this instrument. ${WINDOWS}`, raw);
  return new BenchProblem(step, "Another program holds this instrument. Close the maker's own program and other tabs that use it, unplug it and plug it in again, then press Connect a scope again.", raw);
}

const HEADER = 12;
/** How much one request asks for. Not more: through Linux's driver a real DSO2C10 stalled at 16384 (docs/lab-hantek). A longer answer comes in several. */
export const ASK_BYTES = 4096;
/** Room for one request's answer, its header and padding, in whole packets of 512. */
const READ_BYTES = 4608;
/** Nothing Lab asks for is longer. */
const MAX_ANSWER = 256 * 1024;
/** Parts of older answers that are read and dropped before Qixi gives a question up. */
const MAX_LEFT = 8;
const enc = new TextEncoder();

function join(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}
class Late extends Error {}
/** `p`, or an error after `ms`. The transfer itself goes on: WebUSB can't call one back, closing the device does. */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  p.catch(() => undefined);
  return Promise.race([p, new Promise<never>((_, no) => (t = setTimeout(() => no(new Late(`nothing in ${ms / 1000} s`)), ms)))]).finally(() => clearTimeout(t));
}

export class UsbTmc {
  readonly device: UsbDevice;
  private number = 0;
  private in = 0;
  private out = 0;
  private tag = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private closed = false;
  /**
   * An answer may still be under way: put right before the next question. So it is at the start too: a tab closed in the
   * middle of a question leaves its answer in the scope (seen on the real one).
   */
  private unsure = true;
  private fresh = true;
  private constructor(device: UsbDevice) {
    this.device = device;
  }

  static async open(device: UsbDevice, system: System): Promise<UsbTmc> {
    const t = new UsbTmc(device);
    try {
      await t.take(system);
    } catch (e) {
      await device.close().catch(() => undefined);
      throw e;
    }
    return t;
  }

  private async take(system: System): Promise<void> {
    const d = this.device;
    try {
      if (!d.opened) await within(d.open(), 5000);
    } catch (e) {
      throw takenProblem("open", e, d, system);
    }
    const find = (list: UsbInterface[] | undefined) => {
      for (const i of list ?? []) for (const a of i.alternates) if (a.interfaceClass === 0xfe && a.interfaceSubclass === 3) return { n: i.interfaceNumber, a };
      return undefined;
    };
    try {
      if (!d.configuration) await within(d.selectConfiguration(d.configurations[0]?.configurationValue ?? 1), 5000);
    } catch (e) {
      throw takenProblem("claim", e, d, system);
    }
    const it = find(d.configuration?.interfaces);
    const end = (dir: "in" | "out") => it?.a.endpoints.find((x) => x.type === "bulk" && x.direction === dir)?.endpointNumber;
    if (!it || end("in") === undefined || end("out") === undefined) throw new BenchProblem("interface", "This device doesn't speak USB-TMC, the language of scopes on USB, so Qixi can't read it.");
    [this.number, this.in, this.out] = [it.n, end("in")!, end("out")!];
    try {
      await within(d.claimInterface(this.number), 5000);
    } catch (e) {
      throw takenProblem("claim", e, d, system);
    }
  }

  /** One question or command at a time, in the order they came. */
  private alone<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.queue.then(async () => {
      if (this.closed) throw new BenchProblem("closed", "The scope isn't connected any more.");
      if (this.unsure) await this.recover();
      return fn();
    });
    this.queue = r.catch(() => undefined);
    return r;
  }

  write(cmd: string, ms: number): Promise<void> {
    return this.alone(() => this.guarded(cmd, () => this.send(cmd, ms)));
  }

  /** A question's whole answer. */
  ask(cmd: string, ms: number): Promise<Uint8Array> {
    return this.alone(() => this.guarded(cmd, () => this.exchange(cmd, ms)));
  }

  private async guarded<T>(cmd: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      this.unsure = true;
      if (e instanceof BenchProblem) throw e;
      if (e instanceof Late) throw new BenchProblem(`"${cmd}"`, "The scope didn't answer in time. If it goes on, switch the scope off and on, then connect it again.", e);
      throw new BenchProblem(`"${cmd}"`, "The scope's USB connection stopped in the middle. If it goes on, unplug the scope, plug it in again and connect it again.", e);
    }
  }

  private message(id: 1 | 2, length: number, body?: Uint8Array): Uint8Array {
    this.tag = (this.tag % 255) + 1;
    const b = new Uint8Array(HEADER + (body ? Math.ceil(body.length / 4) * 4 : 0));
    b.set([id, this.tag, this.tag ^ 0xff, 0]);
    new DataView(b.buffer).setUint32(4, length, true);
    if (body) {
      b[8] = 1; // the end of the message is in this transfer
      b.set(body, HEADER);
    }
    return b;
  }

  private async put(b: Uint8Array, ms: number): Promise<void> {
    const r = await within(this.device.transferOut(this.out, b), ms);
    if (r.status !== "ok") throw new Error(`sending: ${r.status}`);
  }

  private send(cmd: string, ms: number): Promise<void> {
    const body = enc.encode(`${cmd}\n`);
    return this.put(this.message(1, body.length, body), ms);
  }

  private async exchange(cmd: string, ms: number): Promise<Uint8Array> {
    const until = Date.now() + ms;
    const left = () => Math.max(1, until - Date.now());
    await this.send(cmd, left());
    let answer = new Uint8Array(0);
    for (;;) {
      await this.put(this.message(2, ASK_BYTES), left());
      const got = await this.part(this.tag, left);
      answer = join(answer, got.subarray(HEADER));
      if (answer.length > MAX_ANSWER) throw new Error("reading: the answer is longer than Qixi takes");
      if (got[8]! & 1) return answer;
      if (got.length === HEADER) throw new Error("reading: an empty part");
    }
  }

  /** The part that answers request `tag`, with its header. What an earlier request left in the scope is read and dropped. */
  private async part(tag: number, left: () => number): Promise<Uint8Array> {
    for (let dropped = 0; dropped <= MAX_LEFT; dropped++) {
      let got = new Uint8Array(0), need = HEADER;
      while (got.length < need) {
        const r = await within(this.device.transferIn(this.in, READ_BYTES), left());
        if (r.status !== "ok" || !r.data) throw new Error(`reading: ${r.status}`);
        const piece = new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength);
        if (!piece.length && got.length) break;
        got = join(got, piece);
        // The rest of an older answer can be shorter than a header, and what comes next isn't its end: seen by its first bytes.
        if (got.length < 3 || (got.length < HEADER && (got[0] !== 2 || got[1] !== tag || got[2] !== (tag ^ 0xff)))) break;
        if (got.length < HEADER) continue;
        if (got[0] !== 2 || (got[1]! ^ got[2]!) !== 0xff) break; // the rest of an answer that was cut off
        need = HEADER + new DataView(got.buffer).getUint32(4, true);
        if (need > HEADER + ASK_BYTES) {
          if (got[1] === tag) throw new Error(`reading: a part of ${need} bytes was announced`);
          break;
        }
      }
      if (got[0] !== 2 || got[1] !== tag || got[2] !== (tag ^ 0xff)) continue;
      if (got.length < need) throw new Error(`reading: ${got.length} of ${need} bytes`);
      return got.subarray(0, need);
    }
    throw new Error("reading: that isn't the answer to this question");
  }

  /**
   * After a stall: the standard's clear (INITIATE_CLEAR, then CHECK_CLEAR_STATUS until it is done), both endpoints
   * un-halted, and the device closed and opened, which ends a transfer that still waits. Then two questions whose answers
   * can't be mistaken for each other's: a late answer to an old question would otherwise pass for the next one's, and every
   * one after it be one behind. The first question afterwards can fail once (docs/lab-hantek/README.md, 6).
   */
  private async recover(): Promise<void> {
    if (this.fresh) return this.first();
    let last: unknown;
    for (let round = 0; round < 2; round++) {
      await this.clear();
      try {
        const ask = async (q: string) => new TextDecoder().decode(await this.exchange(q, 1200));
        const idn = await ask("*IDN?").catch(() => ask("*IDN?")), state = await ask(":TRIGger:STATus?");
        if (idn.split(",").length >= 3 && state && !state.includes(",")) return void (this.unsure = false);
        last = new Error("the answers don't belong to the questions");
      } catch (e) {
        last = e;
      }
    }
    throw new BenchProblem("after a stall", "The scope stopped answering. Switch it off and on, then connect it again.", last);
  }

  /**
   * A new connection: what a closed tab left in the scope is read and dropped, then two answers that can't be mistaken for
   * each other. No clear here and no second try: on 2026-12-27, after a tab closed in the middle of a question, the real
   * DSO2C10 stopped answering on USB altogether when the first question got no answer and the clear followed. Which of the
   * two did it isn't known; only switching it off and on helps then.
   */
  private async first(): Promise<void> {
    const ask = async (q: string) => new TextDecoder().decode(await this.exchange(q, 5000));
    let why: unknown;
    try {
      const idn = await ask("*IDN?"), state = await ask(":TRIGger:STATus?");
      if (idn.split(",").length >= 3 && state && !state.includes(",")) return void (this.unsure = this.fresh = false);
      why = new Error("the answers don't belong to the questions");
    } catch (e) {
      why = e;
    }
    throw new BenchProblem("first questions", "The scope doesn't answer. Press Connect again; if that doesn't help, switch it off and on.", why);
  }

  private async clear(): Promise<void> {
    const d = this.device;
    const step = (p: () => Promise<unknown>) => within(Promise.resolve().then(p), 1000).catch(() => undefined);
    const control = (request: number, length: number) => d.controlTransferIn({ requestType: "class", recipient: "interface", request, value: 0, index: this.number }, length);
    const started = (await step(() => control(5, 1))) as { data?: DataView } | undefined;
    if (started?.data?.byteLength && started.data.getUint8(0) === 1) {
      for (let i = 0; i < 5; i++) {
        const s = (await step(() => control(6, 2))) as { data?: DataView } | undefined;
        if (!s?.data?.byteLength || s.data.getUint8(0) !== 2) break; // 2: still at it
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    await step(() => d.clearHalt("out", this.out));
    await step(() => d.clearHalt("in", this.in));
    await step(() => d.close());
    try {
      await within(d.open(), 2000);
      if (!d.configuration) await within(d.selectConfiguration(d.configurations[0]?.configurationValue ?? 1), 2000);
      await within(d.claimInterface(this.number), 2000);
    } catch (e) {
      throw new BenchProblem("open again", "The scope stopped answering and couldn't be opened again. Unplug it, plug it in again and connect it again.", e);
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await within(this.device.releaseInterface(this.number), 1000).catch(() => undefined);
    await within(this.device.close(), 1000).catch(() => undefined);
  }
}
