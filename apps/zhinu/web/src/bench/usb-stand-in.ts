/**
 * A stand-in for `navigator.usb` with a Hantek DSO2C10 behind it, for tests: it behaves as docs/lab-hantek/README.md
 * says the real one does (its name, no newline at the end of an answer, a trace of 4128 bytes that isn't ready the first
 * times, silence for a question it doesn't know, a stuck endpoint after that until it is cleared), at the level of
 * USB-TMC messages. One function without imports, so a browser test can hand it to a page as text.
 */
export interface StandInOptions {
  /** A 5 V square wave of this many Hz. */
  hertz?: number;
  /** The wave's two levels in volts, in place of 0 and 5, and the share of a period each edge takes (0: at once). */
  wave?: { low: number; high: number; edge?: number };
  /** CH1 as it stood before anybody set it. */
  start?: { scale: number; offset: number; level?: number };
  /** Normal sweep: no trace unless the trigger's level is inside the wave. */
  normal?: boolean;
  /** What it says it is, in place of a DSO2C10. */
  model?: string;
  /** As on Linux with its own driver holding the scope: claiming is refused. */
  held?: boolean;
  /** Opening is refused. */
  closedFile?: boolean;
  /** The person shuts the browser's list. */
  picksNothing?: boolean;
  /** Allowed before in this browser. */
  allowed?: boolean;
  /** Questions that aren't answered, once each. */
  silentOnce?: string[];
  /** Questions answered too late, once each: the answer comes when the next one is asked, before that one's, unless it is cleared after that. */
  lateOnce?: string[];
  /** No trigger: it never has a finished trace. */
  noTrigger?: boolean;
  /** Parts of answers a closed tab left in the scope, read before any answer to a new question. */
  left?: number;
  /** The same, as these bytes. */
  leftBytes?: number[][];
  /** Never answers again once it was silent. */
  dead?: boolean;
}

export function usbStandIn(o: StandInOptions = {}) {
  const set = { disp: [true, false], scale: [o.start?.scale ?? 1, 1], offset: [o.start?.offset ?? -2.48, 0], probe: [10, 10], coup: ["DC", "DC"], time: 0.002, src: 1, slope: "RISing", level: o.start?.level ?? 1.52 };
  const heard: string[] = [];
  const silent = [...(o.silentOnce ?? [])];
  let opened = false, claimed = false, halted = false, notReady = 2, answer: Uint8Array | undefined, waiting: ((r: { status: string; data?: DataView }) => void) | undefined, gone = false;
  const out: Uint8Array[] = [];
  const text = (s: string) => new TextEncoder().encode(s);
  // an answer to an old question, and the end of a long one, which has no header
  for (let i = 0; i < (o.left ?? 0); i++) out.push(i % 2 ? new Uint8Array(500).fill(0x7d) : new Uint8Array([2, 200, 55, 0, 4, 0, 0, 0, 1, 0, 0, 0, 49, 46, 48, 48]));
  for (const b of o.leftBytes ?? []) out.push(new Uint8Array(b));
  const dom = (name: string, message: string) => Object.assign(new Error(message), { name });

  const trace = (): Uint8Array => {
    const { low: least, high: most } = o.wave ?? { low: 0, high: 5 };
    if (o.noTrigger || (o.normal && set.src === 1 && !(set.level > least && set.level < most)) || notReady-- > 0) return text("#9000000000");
    notReady = 2;
    const on = set.disp.map((d, i) => (d ? i : -1)).filter((i) => i >= 0), n = 4000;
    const b = new Uint8Array(128 + n), rate = n / (20 * set.time);
    const put = (at: number, s: string) => b.set(text(s), at);
    put(0, `#9${String(b.length).padStart(9, "0")}${String(n).padStart(9, "0")}000000000`);
    const v = new DataView(b.buffer);
    const exp = (x: number, d: number) => x.toExponential(d).replace(/e([+-])(\d)$/, "e$10$2");
    for (const i of [0, 1]) {
      v.setInt16(39 + 2 * i, Math.round((set.offset[i]! / set.scale[i]!) * 25), true);
      put(47 + 7 * i, exp(set.scale[i]!, 1));
    }
    put(75, `${set.disp[0] ? 1 : 0}${set.disp[1] ? 1 : 0}00`);
    put(79, exp(rate, 3));
    for (let k = 0; k < n; k++) {
      const ch = on.length > 1 ? Math.floor(k / 2000) % 2 : on[0]!;
      const { low, high, edge = 0 } = o.wave ?? { low: 0, high: 5 }, at = ((k * (o.hertz ?? 1000)) / rate) % 1;
      const up = at < 0.5 ? (at < edge ? at / edge : 1) : at - 0.5 < edge ? 1 - (at - 0.5) / edge : 0;
      const volts = ch === 0 ? low + (high - low) * up : 0;
      v.setInt8(128 + k, Math.max(-128, Math.min(127, Math.round(((volts + set.offset[ch]!) / set.scale[ch]!) * 25))));
    }
    return b;
  };
  const step = (x: number, by: number) => Math.round(x / by) * by;
  const late = [...(o.lateOnce ?? [])], behind: Uint8Array[] = [];
  let comes: Uint8Array | undefined, slow = false;
  /** An answer, "" for a setting it took, undefined for silence. */
  const command = (cmd: string): Uint8Array | "" | undefined => {
    heard.push(cmd);
    const s = silent.indexOf(cmd);
    if (s >= 0) return void (o.dead || silent.splice(s, 1));
    if (cmd === "*IDN?") return text(`undefined, ${o.model ?? "DSO2C10"}, CN0000000000000, 2.0.0(220831.00)`);
    if (/^PRIVate:WAVeform:DATA:ALL\?$/i.test(cmd)) return set.disp.some(Boolean) ? trace() : text("#9000000000");
    const m = /^:CHANnel([12]):(DISPlay|SCALe|OFFSet|COUPling|PROBe)(\?| (.+))$/i.exec(cmd);
    if (m) {
      const i = Number(m[1]) - 1, what = m[2]!.toUpperCase(), to = m[4];
      if (to === undefined) return text(what === "DISPLAY" ? (set.disp[i] ? "1" : "0") : what === "SCALE" ? set.scale[i]!.toExponential(2) : what === "OFFSET" ? set.offset[i]!.toExponential(3) : what === "PROBE" ? String(set.probe[i]) : set.coup[i]!);
      if (what === "DISPLAY") set.disp[i] = /^(ON|1)$/i.test(to);
      else if (what === "SCALE") {
        // The trigger's level is kept in divisions (docs/lab-hantek/README.md): it goes along with the V/div.
        if (set.src === i + 1) set.level *= Number(to) / set.scale[i]!;
        set.scale[i] = Number(to);
      }
      else if (what === "OFFSET") set.offset[i] = Number(step(Number(to), set.scale[i]! / 25).toFixed(6));
      else if (what === "PROBE") set.probe[i] = Number(to);
      else set.coup[i] = to;
      return "";
    }
    const t = /^:(TIMebase:SCALe|TRIGger:EDGE:SOURce|TRIGger:EDGE:SLOPe|TRIGger:EDGE:LEVel|TRIGger:STATus)(\?| (.+))$/i.exec(cmd);
    if (t) {
      const what = t[1]!.toUpperCase(), to = t[3];
      if (to === undefined) return text(what.endsWith("STATUS") ? "TRIGed" : what.startsWith("TIME") ? set.time.toExponential(2) : what.endsWith("SOURCE") ? `CHANnel${set.src}` : what.endsWith("SLOPE") ? set.slope : set.level.toExponential(3));
      if (what.startsWith("TIME")) set.time = Number(to);
      else if (what.endsWith("SOURCE")) set.src = Number(/\d/.exec(to)![0]);
      else if (what.endsWith("SLOPE")) set.slope = to;
      else set.level = Number(step(Number(to), set.scale[set.src - 1]! / 25).toFixed(6));
      return "";
    }
    return undefined;
  };
  const give = () => {
    if (waiting && out.length) {
      const p = out.shift()!, w = waiting;
      waiting = undefined;
      setTimeout(() => w({ status: "ok", data: new DataView(p.buffer, p.byteOffset, p.byteLength) }), 1);
    }
  };
  const ready = () => {
    if (gone) throw dom("NotFoundError", "The device was disconnected.");
    if (!opened || !claimed) throw dom("InvalidStateError", "The specified interface has not been claimed.");
    if (halted) throw dom("NetworkError", "A transfer error has occurred.");
  };
  const interfaces = [{ interfaceNumber: 0, alternates: [{ alternateSetting: 0, interfaceClass: 0xfe, interfaceSubclass: 3, interfaceProtocol: 0, endpoints: [{ endpointNumber: 1, direction: "in", type: "bulk" }, { endpointNumber: 1, direction: "out", type: "bulk" }] }] }];
  const device = {
    vendorId: 0x049f, productId: 0x505e, productName: "DSO2C10",
    get opened() { return opened; },
    configuration: { configurationValue: 1, interfaces }, configurations: [{ configurationValue: 1, interfaces }],
    async open() {
      if (gone) throw dom("NotFoundError", "The device was disconnected.");
      if (o.closedFile) throw dom("SecurityError", "Access denied.");
      opened = true;
    },
    async close() {
      opened = claimed = false;
      if (!o.dead) halted = false;
      out.length = 0;
      waiting?.({ status: "babble" });
      waiting = undefined;
    },
    async selectConfiguration() {},
    async claimInterface() {
      if (o.held) throw dom("NetworkError", "Unable to claim interface.");
      claimed = true;
    },
    async releaseInterface() { claimed = false; },
    async clearHalt() { if (!o.dead) halted = false; },
    async controlTransferIn(s: { request: number }) { behind.length = 0; answer = undefined; return { status: "ok", data: new DataView(new Uint8Array([1, 0]).buffer.slice(0, s.request === 5 ? 1 : 2)) }; },
    async transferOut(_e: number, d: Uint8Array) {
      ready();
      const len = new DataView(d.buffer, d.byteOffset).getUint32(4, true);
      if (d[2] !== (d[1]! ^ 0xff) || d.length % 4) throw dom("NetworkError", "not a USB-TMC message");
      if (d[0] === 1) {
        const cmd = new TextDecoder().decode(d.subarray(12, 12 + len)).replace(/\n$/, "");
        const a = command(cmd);
        const l = a ? late.indexOf(cmd) : -1;
        if (comes) (behind.push(comes), (comes = undefined));
        slow = l >= 0;
        if (l >= 0) (late.splice(l, 1), (comes = a as Uint8Array), (answer = undefined));
        else if (a && behind.length) (behind.push(a), (answer = behind.shift()));
        else answer = a === "" ? undefined : a;
      } else if (d[0] === 2 && answer) {
        const part = answer.subarray(0, len), rest = answer.subarray(len);
        const p = new Uint8Array(12 + Math.ceil(part.length / 4) * 4);
        p.set([2, d[1]!, d[2]!, 0]);
        new DataView(p.buffer).setUint32(4, part.length, true);
        p[8] = rest.length ? 0 : 1;
        p.set(part, 12);
        answer = rest.length ? rest : undefined;
        out.push(p);
        give();
      } else if (d[0] === 2 && !slow) halted = true; // asked for an answer it doesn't have: it stalls
      return { status: "ok", bytesWritten: d.length };
    },
    transferIn(): Promise<{ status: string; data?: DataView }> {
      if (gone || !opened || !claimed) return Promise.reject(dom("NotFoundError", "The device was disconnected."));
      return new Promise((r) => ((waiting = r), give()));
    },
  };
  const listeners = new Set<(e: { device: unknown }) => void>();
  const usb = {
    async requestDevice() {
      if (o.picksNothing) throw dom("NotFoundError", "No device selected.");
      return device;
    },
    async getDevices() { return o.allowed ? [device] : []; },
    addEventListener(_t: string, f: (e: { device: unknown }) => void) { listeners.add(f); },
    removeEventListener(_t: string, f: (e: { device: unknown }) => void) { listeners.delete(f); },
  };
  const unplug = () => {
    gone = true;
    waiting?.({ status: "babble" });
    for (const f of listeners) f({ device });
  };
  if (typeof navigator !== "undefined" && typeof window !== "undefined") {
    Object.defineProperty(navigator, "usb", { value: usb, configurable: true });
    Object.assign(window, { benchStandIn: { heard, set, unplug } });
  }
  return { usb, device, heard, set, unplug };
}
