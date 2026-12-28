/**
 * Verilog inside a circuit simulation (D0527): a part's model is a Verilog file of the cell, run by the person's own
 * Icarus Verilog inside the ngspice run, through ngspice's `d_cosim` code model.
 *
 * This file is the portable half: reading a module's ports, matching them to the part's pins by name, and writing the one
 * Verilog module Zhinü puts around every Verilog part of the circuit. The server half (packages/server/src/sim/verilog.ts)
 * compiles, checks and starts it.
 *
 * Why one module around them all (read in ngspice 47's src/xspice/verilog, and tried):
 *  - Icarus's engine can run once in a process ("This VVP simulation has already run and can not be reused"), so a
 *    circuit has one `d_cosim`, whatever the number of Verilog parts, and one transient.
 *  - ngspice's link starts every output at 0 and only hears of changes (vpi.c start_cb, output_cb), so an output that is
 *    unknown from the start would read 0. The module sets each output to 0 and then to its value, so an unknown is heard.
 *  - The link reads at most 32 bits of a port (icarus_shim.h ngvp_port); here every port is one bit.
 *  - Its `$display` line is the proof that the Verilog ran at all: ngspice ends well, with every output at 0 V, when it didn't.
 *
 * Portable (D0019).
 */

/** The part's fields: its Verilog file in the cell (`views/simulation/verilog/`), the module, and ports put on pins by hand. */
export const VERILOG_FIELD = "Zhinu.Sim.Verilog";
export const VERILOG_MODULE_FIELD = "Zhinu.Sim.Verilog.Module";
export const VERILOG_PINS_FIELD = "Zhinu.Sim.Verilog.Pins";
export const VERILOG_DIR = "verilog";
/** Most text of a part's Verilog, all its files together. A chosen limit: what a person can be asked to say yes to, and shown. */
export const VERILOG_MAX_BYTES = 1024 * 1024;

/** The module around the parts, its file, and the `d_cosim` model's name (its `.model` line is the server's alone). */
export const VERILOG_TOP = "zhinu_top";
export const VERILOG_TOP_FILE = "zhinu-top.v";
export const VERILOG_MODEL = "zhinu_verilog_link";
export const VERILOG_ELEMENT = "AZHINU_VERILOG";

/**
 * A file's name in the cell's Verilog folder: plain, no folders, and of a kind Verilog reads. Names Qixi writes in a run's
 * folder (`firmware-…`, `verilog-…`, `zhinu-…`) are taken, since a run's copy of these files lies beside them.
 */
export const verilogNameOk = (n: string) => /^[A-Za-z0-9][\w.+-]{0,80}\.(v|sv|vh|svh|hex|mem)$/i.test(n) && !n.includes("..") && !/^(zhinu|firmware|verilog|digital)[-.]/i.test(n);
/** A file a part can have as its model (the others are included or read by one). */
export const verilogMainOk = (n: string) => verilogNameOk(n) && /\.s?v$/i.test(n);

/** What the simulation leaves out, for the card and the tools. */
export const VERILOG_LIMITS = [
  "Outputs drive ideal levels (0 V and the supply, with the logic family's rise time): no output resistance, no current limit, no supply current of the part.",
  "Pins that go both ways (inout) and outputs switched off (z) onto a net with other parts aren't simulated: the run says so instead of guessing a voltage.",
  "Only a transient (.tran) runs the Verilog, one in each simulation; a sweep of the setup runs each point by itself.",
  "Without a `timescale the file's delays count in nanoseconds.",
];

// ---------- Reading modules ----------

export type VerilogDir = "input" | "output" | "inout";
export interface VerilogPort {
  name: string;
  dir: VerilogDir;
  /** The range as written, evaluated; absent for a single-bit port. */
  msb?: number;
  lsb?: number;
}
export interface VerilogModule {
  name: string;
  ports: VerilogPort[];
  /** Why its ports couldn't be read. */
  error?: string;
}

/** Comments and strings blanked (same length and lines), so words in them mean nothing. */
export function blankVerilog(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; ) {
    const two = text.slice(i, i + 2);
    let end = i;
    if (two === "//") {
      end = text.indexOf("\n", i);
      if (end < 0) end = text.length;
    } else if (two === "/*") {
      end = text.indexOf("*/", i + 2);
      end = end < 0 ? text.length : end + 2;
    } else if (text[i] === '"') {
      end = i + 1;
      while (end < text.length && text[end] !== '"' && text[end] !== "\n") end += text[end] === "\\" ? 2 : 1;
      end = Math.min(text.length, end + 1);
    }
    if (end > i) {
      out += text.slice(i, end).replace(/[^\n]/g, " ");
      i = end;
    } else out += text[i++];
  }
  return out;
}

/** A constant expression of numbers, parameters, + - * / % << >> ( ) and $clog2; undefined when it is anything else. */
function constant(text: string, params: Map<string, number>): number | undefined {
  const toks = text.match(/\$clog2|\d*\s*'\s*s?[bodh]\s*[0-9a-f_]+|\d[\d_]*|[A-Za-z_][\w$]*|<<|>>|[-+*/%()]|\S/gi) ?? [];
  let i = 0;
  const fail = (): never => {
    throw new Error("not a constant");
  };
  const atom = (): number => {
    const t = toks[i++];
    if (t === undefined) return fail();
    if (t === "-") return -atom();
    if (t === "+") return atom();
    if (t === "(") {
      const v = shift();
      if (toks[i++] !== ")") fail();
      return v;
    }
    if (/^\$clog2$/i.test(t)) {
      if (toks[i] !== "(") fail();
      const v = atom();
      return v <= 1 ? 0 : Math.ceil(Math.log2(v));
    }
    const based = /^\d*\s*'\s*s?([bodh])\s*([0-9a-f_]+)$/i.exec(t);
    if (based) return parseInt(based[2]!.replace(/_/g, ""), { b: 2, o: 8, d: 10, h: 16 }[based[1]!.toLowerCase()]!);
    if (/^\d/.test(t)) return Number(t.replace(/_/g, ""));
    return params.get(t) ?? fail();
  };
  const product = (): number => {
    let v = atom();
    while (toks[i] === "*" || toks[i] === "/" || toks[i] === "%") {
      const op = toks[i++];
      const r = atom();
      v = op === "*" ? v * r : op === "/" ? Math.trunc(v / r) : v % r;
    }
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (toks[i] === "+" || toks[i] === "-") v = toks[i++] === "+" ? v + product() : v - product();
    return v;
  };
  const shift = (): number => {
    let v = sum();
    while (toks[i] === "<<" || toks[i] === ">>") v = toks[i++] === "<<" ? v * 2 ** sum() : Math.floor(v / 2 ** sum());
    return v;
  };
  try {
    const v = shift();
    return i === toks.length && Number.isInteger(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

/** Text split at commas outside brackets. */
function commas(text: string): string[] {
  const out: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    if ("([{".includes(text[i]!)) depth++;
    else if (")]}".includes(text[i]!)) depth--;
    else if (text[i] === "," && !depth) (out.push(text.slice(from, i)), (from = i + 1));
  }
  out.push(text.slice(from));
  return out.map((x) => x.trim()).filter(Boolean);
}

/** The bracketed text starting at `at` (an opening "("), without the brackets, and where it ends. */
function bracket(text: string, at: number): { inside: string; end: number } | undefined {
  let depth = 0;
  for (let i = at; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return { inside: text.slice(at + 1, i), end: i + 1 };
  }
  return undefined;
}

const TYPE_WORDS = /^(wire|reg|logic|bit|tri|tri0|tri1|var|signed|unsigned|integer)$/;

/**
 * Bounds on what is read here, chosen well above real modules: this runs in the server whenever a part's card or the
 * netlist is made, before anyone's yes, so a file made to be slow must not hold it up (1 MB of `module a` took minutes).
 */
const MAX_MODULES = 2000;
const MAX_DECLARATION = 1000;
const MAX_PORT_BITS = 4096;

/** Text without what stands between two words ("function" … "endfunction"); an open one stays. */
function without(text: string, open: string, close: string): string {
  const words = new RegExp(`\\b(?:${open}|${close})\\b`, "g");
  let out = "", from = 0, start = -1;
  for (const m of text.matchAll(words)) {
    if (m[0] === open) start = start < 0 ? m.index : start;
    else if (start >= 0) {
      out += `${text.slice(from, start)} `;
      from = m.index + m[0].length;
      start = -1;
    }
  }
  return out + text.slice(from);
}

/** The statements of a module's body that start with one of these words, from the word up to the ";". */
function statements(body: string, words: RegExp): string[] {
  const all = body.split(";");
  // What follows the last ";" isn't a whole statement.
  all.pop();
  return all.flatMap((x) => ((at) => (at < 0 ? [] : [x.slice(at)]))(x.search(words)));
}

/** One port declaration's words: direction, range and names ("input wire [3:0] a"). `before`: what a bare name takes over. */
function declaration(text: string, params: Map<string, number>, before?: VerilogPort): VerilogPort {
  const eq = text.indexOf("=");
  const plain = (eq < 0 ? text : text.slice(0, eq)).trim();
  if (plain.length > MAX_DECLARATION) throw new Error(`the port "${plain.slice(0, 60)}…" isn't one Zhinü can read`);
  const m = /^(?:(input|output|inout)\b)?([\s\S]*?)([A-Za-z_][\w$]*)\s*((?:\[[^\]]*\]\s*)*)$/.exec(plain);
  if (!m) throw new Error(`the port "${plain.replace(/\s+/g, " ").slice(0, 60)}" isn't one Zhinü can read`);
  if (m[4]!.trim()) throw new Error(`port ${m[3]} is an array of values, which has no pins`);
  const middle = m[2]!.trim();
  const ranges = [...middle.matchAll(/\[([^\]]*)\]/g)].map((r) => r[1]!);
  const words = middle.replace(/\[[^\]]*\]/g, " ").trim().split(/\s+/).filter(Boolean);
  const odd = words.find((w) => !TYPE_WORDS.test(w));
  if (odd || words.includes("integer") || ranges.length > 1) throw new Error(`port ${m[3]}'s type (${middle.replace(/\s+/g, " ").slice(0, 60)}) isn't one that fits pins: use a bit or a [msb:lsb] of bits`);
  const dir = (m[1] as VerilogDir | undefined) ?? before?.dir;
  if (!dir) throw new Error(`port ${m[3]} doesn't say input or output`);
  if (!m[1] && !middle && before) return { ...before, name: m[3]! };
  if (!ranges.length) return { name: m[3]!, dir };
  const [a, b, more] = ranges[0]!.split(":");
  const msb = constant(a ?? "", params), lsb = constant(b ?? "", params);
  if (msb === undefined || lsb === undefined || more !== undefined || Math.abs(msb - lsb) > 1023) throw new Error(`port ${m[3]}'s range [${ranges[0]!.trim()}] isn't plain numbers and parameters`);
  return { name: m[3]!, dir, msb, lsb };
}

/**
 * The modules of a Verilog file and their ports, from its text alone (no Icarus needed, so a part's pins can be shown and
 * the netlist written without it). Both ways of declaring ports; ranges may use the module's own parameters. The server
 * compares this with what Icarus compiled before anything runs.
 */
export function parseVerilog(text: string): VerilogModule[] {
  const src = blankVerilog(text);
  const out: VerilogModule[] = [];
  const starts = [...src.matchAll(/\bmodule\s+(?:automatic\s+|static\s+)?([A-Za-z_][\w$]*)\s*/g)].slice(0, MAX_MODULES);
  const ends = [...src.matchAll(/\bendmodule\b/g)].map((m) => m.index);
  let e = 0;
  for (const [i, m] of starts.entries()) {
    const name = m[1]!;
    const module: VerilogModule = { name, ports: [] };
    out.push(module);
    try {
      let at = m.index + m[0].length;
      while (e < ends.length && ends[e]! < at) e++;
      const stop = ends[e];
      if (stop === undefined || (starts[i + 1]?.index ?? Infinity) < stop) throw new Error(`module ${name} has no endmodule before the next module`);
      const text = src.slice(at, stop);
      at = 0;
      const params = new Map<string, number>();
      const learn = (decl: string) => {
        const eq = decl.indexOf("=");
        if (eq < 0 || decl.length > MAX_DECLARATION) return;
        const p = /^(?:parameter\b|localparam\b)?[\s\w]*?(?:\[[^\]]*\]\s*)?([A-Za-z_][\w$]*)$/.exec(decl.slice(0, eq).trim());
        const v = p ? constant(decl.slice(eq + 1).trim(), params) : undefined;
        if (p && v !== undefined) params.set(p[1]!, v);
      };
      if (text[at] === "#") {
        const b = bracket(text, text.indexOf("(", at));
        if (!b) throw new Error("its parameter list isn't closed");
        commas(b.inside).forEach(learn);
        at = b.end + text.slice(b.end).search(/\S|$/);
      }
      let header = "";
      if (text[at] === "(") {
        const b = bracket(text, at);
        if (!b) throw new Error("its port list isn't closed");
        header = b.inside;
        at = b.end;
      }
      if (header.includes("`")) throw new Error("its port list uses a macro or `ifdef, which only Icarus reads: write the ports out");
      // Names in functions and tasks have directions too: they aren't the module's.
      const body = without(without(text.slice(at), "function", "endfunction"), "task", "endtask");
      for (const p of statements(body, /\b(?:parameter|localparam)\b/)) commas(p.replace(/^\w+/, "")).forEach(learn);
      const items = commas(header);
      if (items.some((x) => /^(input|output|inout)\b/.test(x))) {
        let before: VerilogPort | undefined;
        for (const x of items) module.ports.push((before = declaration(x, params, before)));
      } else if (items.length) {
        const declared = new Map<string, VerilogPort>();
        for (const d of statements(body, /\b(?:input|output|inout)\b/)) {
          let before: VerilogPort | undefined;
          for (const x of commas(d)) (before = declaration(x, params, before)), declared.set(before.name, before);
        }
        for (const x of items) {
          const p = declared.get(x);
          if (!p) throw new Error(`port ${x.slice(0, 60)} has no input or output declaration Zhinü can read`);
          module.ports.push(p);
        }
      }
      if (module.ports.reduce((n, p) => n + (p.msb === undefined ? 1 : Math.abs(p.msb - p.lsb!) + 1), 0) > MAX_PORT_BITS) throw new Error(`its ports have more than ${MAX_PORT_BITS} bits together`);
      if (new Set(module.ports.map((p) => p.name)).size !== module.ports.length) throw new Error("two of its ports have the same name");
    } catch (e) {
      module.ports = [];
      module.error = (e as Error).message;
    }
  }
  return out;
}

/** The module a part uses: the one named, else the only one no other module of the file uses, else the file's or the part's name. */
export function chooseModule(text: string, modules: VerilogModule[], named: string | undefined, hints: string[]): VerilogModule | string {
  const list = modules.map((m) => m.name).join(", ");
  if (!modules.length) return "has no module in it";
  if (named) return modules.find((m) => m.name === named) ?? `has no module ${named} (it has ${list})`;
  const src = blankVerilog(text);
  // Used: its name followed by an instance's name or parameters, anywhere but its own "module x". One pass over the words.
  const names = new Set(modules.map((m) => m.name));
  const used = new Set<string>();
  let last = "", before = "";
  for (const m of src.matchAll(/[A-Za-z_$][\w$]*|#|[^\s\w$]/g)) {
    if (names.has(last) && /^[#A-Za-z_]/.test(m[0])) used.add(last);
    // The names in "module x" and "endmodule : x" are no use of x.
    [before, last] = [last, last === "module" || (last === ":" && before === "endmodule") ? "" : m[0]];
  }
  const tops = modules.filter((m) => !used.has(m.name));
  if (tops.length === 1) return tops[0]!;
  const by = hints.map((h) => (tops.length ? tops : modules).find((m) => m.name.toLowerCase() === h.toLowerCase())).find(Boolean);
  return by ?? `has several modules (${list}): say which one the part is`;
}

// ---------- Ports on pins ----------

/** One bit of a port: "clk", or "d[3]". */
export interface VerilogBit {
  label: string;
  port: string;
  dir: VerilogDir;
  bit?: number;
}
/** A port's bits, leftmost first (the order they are written in a `{…}`). */
export function portBits(p: VerilogPort): VerilogBit[] {
  if (p.msb === undefined || p.lsb === undefined) return [{ label: p.name, port: p.name, dir: p.dir }];
  const step = p.msb >= p.lsb ? -1 : 1;
  return Array.from({ length: Math.abs(p.msb - p.lsb) + 1 }, (_, i) => p.msb! + i * step).map((bit) => ({ label: `${p.name}[${bit}]`, port: p.name, dir: p.dir, bit }));
}

export interface VerilogPinMatch extends VerilogBit {
  /** The part's pin number; absent: the port is on no pin. */
  pin?: string;
  pinName?: string;
  /** "name": the names agree; "active low": they agree but for how each writes "active low"; "by hand": the part's field says so. */
  how?: "name" | "active low" | "by hand";
}

const plain = (s: string) => s.toUpperCase().replace(/[\s_[\]<>(){}]/g, "");
/** A pin's names (KiCad's "PA0/TX" is two), each with whether it is drawn active low (`~{RST}`). */
const pinNames = (name: string) => name.split("/").map((n) => ({ low: /^~\{[^}]*\}$/.test(n.trim()), text: plain(n.replace(/~\{([^}]*)\}/g, "$1")) })).filter((n) => n.text && n.text !== "~");
/** A port name without its mark for active low: rst_n, rstn, nrst, n_rst, rst_b, rst_l. Not `en` or `in`: that n is the word's own. */
const lowStem = (port: string) => /^(.+)_[nNbBlL]$|^(.{2,})[nN]$/.exec(port)?.slice(1).find(Boolean) ?? /^[nN]_?(.+)$/.exec(port)?.[1];

/** The field that puts ports on pins by hand: `clk=5 d[3]=12 q=-` ("-": on no pin). */
export function parseVerilogPins(field: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const x of (field ?? "").trim().split(/\s+/)) {
    const m = /^([A-Za-z_][\w$]*(?:\[-?\d+\])?)=(\S+)$/.exec(x);
    if (m) out.set(m[1]!, m[2]!);
  }
  return out;
}
export const verilogPinsText = (pins: Map<string, string>) => [...pins].map(([k, v]) => `${k}=${v}`).join(" ");

/** Each port bit's pin: by hand where the field says so, else by name. Two ports never share a pin. */
export function matchVerilogPins(module: VerilogModule, pins: { number: string; name: string }[], hand: Map<string, string>): { matches: VerilogPinMatch[]; problems: string[] } {
  const problems: string[] = [];
  const bits = module.ports.flatMap(portBits);
  const taken = new Set<string>();
  const found = new Map<string, VerilogPinMatch>();
  const put = (b: VerilogBit, pin: { number: string; name: string }, how: VerilogPinMatch["how"]) => {
    taken.add(pin.number);
    found.set(b.label, { ...b, pin: pin.number, pinName: pin.name, how: how! });
  };
  for (const [label, number] of hand) {
    const b = bits.find((x) => x.label === label);
    if (!b) {
      problems.push(`${VERILOG_PINS_FIELD} names port ${label}, which module ${module.name} doesn't have`);
      continue;
    }
    const pin = pins.find((p) => p.number === number);
    if (number === "-") found.set(label, { ...b, how: "by hand" });
    else if (!pin) problems.push(`${VERILOG_PINS_FIELD} puts port ${label} on pin ${number}, which the part doesn't have`);
    else if (taken.has(number)) problems.push(`${VERILOG_PINS_FIELD} puts two ports on pin ${number}`);
    else put(b, pin, "by hand");
  }
  const free = () => pins.filter((p) => !taken.has(p.number));
  const single = new Map(module.ports.map((p) => [p.name, portBits(p).length === 1]));
  /** What the plain (not active-low) pins are called. */
  const plainPins = new Set(pins.flatMap((p) => pinNames(p.name).filter((n) => !n.low).map((n) => n.text)));
  const byName = (low: boolean, how: VerilogPinMatch["how"]) => {
    for (const b of bits) {
      const want = [plain(b.label), ...(single.get(b.port) ? [plain(b.port)] : [])];
      if (found.has(b.label) || (low && want.some((w) => plainPins.has(w)))) continue;
      const pin = free().find((p) => pinNames(p.name).some((n) => n.low === low && want.includes(n.text)));
      if (pin) put(b, pin, how);
    }
  };
  byName(false, "name");
  for (const b of bits) {
    const stem = b.bit === undefined ? lowStem(b.port) : undefined;
    if (found.has(b.label) || !stem) continue;
    const pin = free().find((p) => pinNames(p.name).some((n) => n.low && n.text === plain(stem)));
    if (pin) put(b, pin, "active low");
  }
  // Last, a port without a mark on an active-low pin (`rst` on ~{RST}), and only on a part without a plain pin of that
  // name: a flip-flop's `q` never lands on ~{Q}.
  byName(true, "active low");
  return { matches: bits.map((b) => found.get(b.label) ?? b), problems };
}

// ---------- The circuit's Verilog ----------

/** A part that runs Verilog in this netlist (`SpiceNetlist.verilog`). */
export interface VerilogUse {
  ref: string;
  symbol: string;
  file: string;
  module: string;
  /** The hash of everything the file is and reads (the host's, a SHA-256): what a person's yes is for. */
  hash: string;
  key: string;
  ports: VerilogPort[];
  /** Every port bit with, when it is connected, its digital node. */
  bits: (VerilogPinMatch & { node?: string; net?: string })[];
}

/** The connected inputs and outputs of the circuit's Verilog, in the order the `d_cosim` line and the module have them. */
export function verilogWires(parts: readonly VerilogUse[]): { ins: string[]; outs: string[] } {
  const of = (dir: VerilogDir) => parts.flatMap((p) => p.bits.filter((b) => b.dir === dir && b.node).map((b) => b.node!));
  return { ins: of("input"), outs: of("output") };
}

/** The circuit's one `d_cosim` line. Its model has no `.model` line here: only the server adds it, to a deck it has checked. */
export function verilogLine(parts: readonly VerilogUse[]): string {
  const { ins, outs } = verilogWires(parts);
  const list = (x: string[]) => (x.length ? `[${x.join(" ")}]` : "null");
  return `${VERILOG_ELEMENT} ${list(ins)} ${list(outs)} null ${VERILOG_MODEL}`;
}

/** The module around the parts. `marker`: printed as it starts, so the host knows it ran. */
export function verilogTop(parts: readonly VerilogUse[], marker: string): string {
  if (!/^[\w -]+$/.test(marker)) throw new Error("verilogTop: a marker is plain words");
  const { ins, outs } = verilogWires(parts);
  let i = 0, o = 0;
  const inst: string[] = [];
  // Numbered in verilogWires' order: part by part, each part's inputs and outputs in port order.
  for (const p of parts) {
    const at = new Map<string, string>();
    for (const b of p.bits) {
      if (b.dir === "input") at.set(b.label, b.node ? `c${i++}` : "1'bz");
      else if (b.node && b.dir === "output") at.set(b.label, `w${o++}`);
    }
    const conn = p.ports.map((port) => {
      const bits = portBits(port);
      if (port.dir === "output" && !bits.some((b) => at.has(b.label))) return `.${port.name}()`;
      // An output bit on no pin still needs a wire in a {…}.
      const wires = bits.map((b) => at.get(b.label) ?? `zhinu_open_${p.key}_${b.port}_${b.bit ?? 0}`.replace(/[^\w]/g, "_"));
      for (const w of wires) if (w.startsWith("zhinu_open_")) inst.push(`  wire ${w};`);
      return `.${port.name}(${wires.length > 1 ? `{${wires.join(", ")}}` : wires[0]})`;
    });
    inst.push(`  ${p.module} zhinu_${p.key}(${conn.join(", ")});`);
  }
  const names = [...ins.map((_, k) => `input i${k}`), ...outs.map((_, k) => `output reg o${k}`)];
  const each = (f: (k: number) => string) => outs.map((_, k) => f(k)).join(" ");
  return [
    "// Written by Zhinü for this run (D0527): the circuit's Verilog parts in one module, one bit for each pin.",
    "`timescale 1ns/1ps",
    `module ${VERILOG_TOP}(${names.join(", ")});`,
    // Inputs begin unknown and get their value once every block is waiting, as in a testbench: a reset that is already
    // high at the start is then an edge that `always @(posedge rst)` sees.
    "  reg zhinu_on = 1'b0;",
    "  initial #0 zhinu_on = 1'b1;",
    ...ins.map((_, k) => `  wire c${k} = zhinu_on ? i${k} : 1'bx;`),
    ...outs.map((_, k) => `  wire w${k};`),
    ...inst,
    `  initial $display("${marker}");`,
    // First 0, which ngspice starts from, then the value there is: a change even when that value is unknown.
    ...(outs.length ? [`  initial begin ${each((k) => `o${k} = 1'b0;`)} #0 ${each((k) => `o${k} = w${k};`)} end`] : []),
    ...outs.map((_, k) => `  always @(w${k}) o${k} = w${k};`),
    "endmodule",
    "",
  ].join("\n");
}

export const verilogKey = (ref: string) => ref.toLowerCase().replace(/[^a-z0-9]/g, "_");
