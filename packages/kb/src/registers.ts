/**
 * Registers (Qixi Q0594): what a chip's bits mean, in CMSIS-SVD's structure and words, one line a register.
 *
 *   <cell>/views/datasheet/registers.jsonl
 *     line 1   {"kind":"registers","schemaVersion":2,"part":{"mpn":…},"sources":[…],"readers":{"r1":{…who read it…}},
 *              "device":{…SVD's device values…}}
 *     then     bus · peripheral · cluster · register (its fields inside) · command · value · sequence, a line each
 *
 * A peripheral's, cluster's or register's `id` is SVD's own path (`TIM3.CR1`), a field is pointed at as `TIM3.CR1.CEN`; the
 * others have ids with their kind before them (`cmd:read-status-1`, `value:temperature`, `seq:lock`, `bus:i2c`). Keys that SVD
 * has are spelled as SVD spells them and mean what SVD says; numbers stay the text that was written (`0x40`, `#01xx`).
 * What SVD has no word for is in OURS, and nowhere else. The order of the lines is kept: it is SVD's order.
 *
 * A state (`when`, `writable`) is { field: value }: all of them hold; a list of values means any of them; a value is binary or a
 * number as SVD writes it. Names in it, as in every reference, are looked up from where they stand outwards, so `MODE0`
 * is the field beside this one and a state in TIM3 is right for TIM2 that is derived from it. In a state beside a repeated
 * field, `%s` is its own number.
 *
 * Format 2 came out of a trial with a sensor, a flash and a microcontroller (Q0594's end); migrateRegisters reads format 1.
 *
 * Portable (D0019). SVD's XML in and out is core's svd.ts.
 */
import type { DsFrom, DsRecordBy, DsSource, DsProblem } from "./datasheet-records.ts";

export const REGISTERS_FILE = "registers.jsonl";
export const REGISTERS_SCHEMA_VERSION = 2;

const DIM = ["dim", "dimIncrement", "dimIndex", "dimName", "dimArrayIndex"];
const PROPS = ["size", "access", "protection", "resetValue", "resetMask"];
/** SVD's elements in the order its schema wants them (CMSIS-SVD 1.3.9). `derivedFrom` is its attribute. */
export const SVD_ORDER = {
  device: ["vendor", "vendorID", "name", "series", "version", "description", "licenseText", "cpu", "headerSystemFilename", "headerDefinitionsPrefix", "addressUnitBits", "width", ...PROPS, "peripherals", "vendorExtensions"],
  peripheral: ["derivedFrom", ...DIM, "name", "version", "description", "alternatePeripheral", "groupName", "prependToName", "appendToName", "headerStructName", "disableCondition", "baseAddress", ...PROPS, "addressBlock", "interrupt", "registers"],
  cluster: ["derivedFrom", ...DIM, "name", "description", "alternateCluster", "headerStructName", "addressOffset", ...PROPS],
  register: ["derivedFrom", ...DIM, "name", "displayName", "description", "alternateGroup", "alternateRegister", "addressOffset", ...PROPS, "dataType", "modifiedWriteValues", "writeConstraint", "readAction", "fields"],
  field: ["derivedFrom", ...DIM, "name", "description", "bitOffset", "bitWidth", "lsb", "msb", "bitRange", "access", "modifiedWriteValues", "writeConstraint", "readAction", "enumeratedValues"],
  enumeratedValues: ["derivedFrom", "name", "headerEnumName", "usage", "enumeratedValue"],
  enumeratedValue: ["name", "description", "value", "isDefault"],
} as const satisfies Record<string, readonly string[]>;
export type SvdLevel = keyof typeof SVD_ORDER;

/** Everything that is ours and not SVD's, by where it stands. */
export const OURS: Record<string, Record<string, string>> = {
  "every line": { from: "where it was read: source, page, table, figure; a field or step has its own when it stands on another page", by: "who read it: an entry of the header's readers", note: "what the format has no place for, in our words" },
  peripheral: { bus: "the ids of the buses that reach it; none: memory", accessSizes: "the sizes in bits that a transfer may have: { read, write }" },
  register: {
    readBy: "the command that reads it",
    writeBy: "the commands that write it: { command, after: the command that must come right before, lasts, value: what it writes when it carries no data }",
    each: "there is one for each of these, picked by the address in the command",
  },
  "register or field": {
    writable: "the state in which a write is taken",
    worksAfter: "a written value counts only after this: { write: a register } or { event }, with `when` if only in a state",
    delivered: "its value as it leaves the factory, for what stays without power",
    resetBy: "what resets it, when not every reset does",
    absent: "the source and page that say this part hasn't got it, where one manual covers several parts",
  },
  field: { lasts: "once: a written 1 stays for ever" },
  "enumerated values": { when: "the state in which these meanings hold (a field may have several sets)" },
  bus: { bus: "i2c, spi, …", address: "device address on the bus", registerNumber: "how the register's number is sent", increment: "whether the number counts up by itself: read, write", order: "which bit or byte comes first", modes: "SPI modes" },
  command: { code: "the command's code", lines: "data lines used for code-address-data", address: "address bytes", dummyClocks: "clocks before the data", data: "what goes in or out", needs: "the command that must come right before; a list: one of them", does: "what it does" },
  value: { parts: "the fields that hold it, high part first", signed: "true: two's complement", readTogether: "true: all parts in one transfer", meaning: "what it is", enumeratedValues: "its meanings, as on a field", table: "the datasheet view's table that says what each value means" },
  sequence: { steps: "in order: { write, value } · { read, value } · { until, value } · { wait: a time or claim } · { run: a command }, each with an optional note", does: "what it is for" },
};
export const REGISTER_KINDS = ["bus", "peripheral", "cluster", "register", "command", "value", "sequence"] as const;
export type RegKind = (typeof REGISTER_KINDS)[number];
const PREFIX: Partial<Record<RegKind, string>> = { bus: "bus:", command: "cmd:", value: "value:", sequence: "seq:" };

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);

export interface RegField extends Obj {
  name: string;
}
export interface RegLine extends Obj {
  kind: RegKind;
  id: string;
  from?: DsFrom;
  by?: string;
  fields?: RegField[];
}
export interface RegHeader extends Obj {
  kind: "registers";
  schemaVersion: number;
  part: { mpn: string; manufacturer?: string };
  sources: DsSource[];
  readers?: Record<string, DsRecordBy>;
  device?: Obj;
}
export interface RegDoc {
  header: RegHeader;
  lines: RegLine[];
  kept: { line: number; text: string }[];
  problems: DsProblem[];
}

const tail = (id: string) => id.slice(id.lastIndexOf(".") + 1);
export const regParent = (id: string) => (id.includes(".") ? id.slice(0, id.lastIndexOf(".")) : undefined);
/** A state: field → the value or values it must have. */
export type RegState = Record<string, string | string[]>;
/** A peripheral's, cluster's or register's name: `name` where the path had to differ from it, else the path's end. */
export const regName = (r: RegLine) => (typeof r.name === "string" ? r.name : tail(r.id));

/** Why a line isn't one of ours (undefined: it is). */
export function regLineProblem(o: unknown): string | undefined {
  if (!isObj(o)) return "not a JSON object";
  const kind = o.kind as RegKind;
  if (!REGISTER_KINDS.includes(kind)) return `unknown kind ${JSON.stringify(o.kind)} (${REGISTER_KINDS.join(", ")})`;
  if (typeof o.id !== "string" || !o.id) return `a ${kind} has an id`;
  const pre = PREFIX[kind];
  if (pre && !(o.id.startsWith(pre) && o.id.length > pre.length)) return `${o.id}: a ${kind}'s id starts with "${pre}"`;
  if (!pre && o.id.includes(":")) return `${o.id}: a ${kind}'s id is its path ("TIM3.CR1")`;
  if (o.fields !== undefined && !(kind === "register" && Array.isArray(o.fields) && o.fields.every((f) => isObj(f) && typeof f.name === "string"))) return `${o.id}: fields is a register's list of { name, … }`;
  if (o.by !== undefined && typeof o.by !== "string") return `${o.id}: by names one of the header's readers`;
  if (o.writeBy !== undefined && !(Array.isArray(o.writeBy) && o.writeBy.every((w) => isObj(w) && typeof w.command === "string"))) return `${o.id}: writeBy is a list of { command, after, lasts, value }`;
  if (kind === "value" && !(Array.isArray(o.parts) && o.parts.length && o.parts.every((p) => typeof p === "string"))) return `${o.id}: parts lists the fields that hold the number, high part first`;
  if (kind === "sequence" && !(Array.isArray(o.steps) && o.steps.length && o.steps.every(isObj))) return `${o.id}: steps is a list`;
  if (kind === "command" && typeof o.code !== "string") return `${o.id}: a command has a code`;
  return undefined;
}

/** registers.jsonl's text → header and lines, in the file's order. A line it can't read is said and kept, never dropped. */
export function parseRegisters(text: string): RegDoc {
  text = migrateRegisters(text);
  const doc: RegDoc = { header: { kind: "registers", schemaVersion: REGISTERS_SCHEMA_VERSION, part: { mpn: "" }, sources: [] }, lines: [], kept: [], problems: [] };
  const seen = new Set<string>();
  let first = true;
  text.split("\n").forEach((raw, i) => {
    if (!raw.trim()) return;
    const bad = (message: string) => (doc.problems.push({ line: i + 1, message }), doc.kept.push({ line: i + 1, text: raw }));
    let o: unknown;
    try {
      o = JSON.parse(raw);
    } catch (e) {
      first = false;
      return void bad(`invalid JSON (${(e as Error).message})`);
    }
    if (first) {
      first = false;
      if (!isObj(o) || o.kind !== "registers" || typeof o.schemaVersion !== "number") return void bad("line 1 is the header: kind \"registers\" and a schemaVersion");
      if (o.schemaVersion > REGISTERS_SCHEMA_VERSION) throw new Error(`registers.jsonl schemaVersion ${o.schemaVersion} is newer than this Qixi knows (${REGISTERS_SCHEMA_VERSION}): update it`);
      doc.header = { ...o, part: isObj(o.part) ? o.part : { mpn: "" }, sources: Array.isArray(o.sources) ? o.sources : [] } as RegHeader;
      return;
    }
    const p = regLineProblem(o);
    if (p) return void bad(p);
    const r = o as RegLine;
    if (seen.has(r.id)) return void bad(`a second line ${r.id}`);
    seen.add(r.id);
    doc.lines.push(r);
  });
  return doc;
}

/** Format 1 → 2: readers once in the header, `writeBy` a list. What the format now has a place for stays a note: no script can tell. */
export function migrateRegisters(text: string): string {
  const nl = text.indexOf("\n");
  let h: unknown;
  try {
    h = JSON.parse(nl < 0 ? text : text.slice(0, nl));
  } catch {
    return text;
  }
  if (!isObj(h) || h.kind !== "registers" || h.schemaVersion !== 1) return text;
  const readers: Record<string, unknown> = {}, known = new Map<string, string>();
  const rest = (nl < 0 ? "" : text.slice(nl + 1)).split("\n").map((raw) => {
    let o: unknown;
    try {
      o = JSON.parse(raw);
    } catch {
      return raw;
    }
    if (!isObj(o)) return raw;
    if (isObj(o.by)) {
      const key = JSON.stringify(o.by), id = known.get(key) ?? `r${known.size + 1}`;
      known.set(key, id);
      readers[id] = o.by;
      o.by = id;
    }
    if (typeof o.writeBy === "string") o.writeBy = [{ command: o.writeBy }];
    return JSON.stringify(o);
  });
  return [JSON.stringify({ ...h, schemaVersion: 2, ...(known.size ? { readers } : {}) }), ...rest].join("\n");
}

const inOrder = (o: Obj, order: readonly string[]): Obj => {
  const ours = Object.keys(o).filter((k) => !order.includes(k));
  return Object.fromEntries([...order.filter((k) => o[k] !== undefined), ...ours.filter((k) => o[k] !== undefined)].map((k) => [k, o[k]]));
};
/** One line: kind and id, SVD's keys in SVD's order, then ours as they were written, `from` and `by` last. */
export function regLineText(r: RegLine): string {
  const { kind, id, from, by, ...rest } = r;
  const body = inOrder(rest, kind in SVD_ORDER ? SVD_ORDER[kind as SvdLevel] : []);
  const sets = (o: Obj): Obj =>
    Array.isArray(o.enumeratedValues)
      ? { ...o, enumeratedValues: (o.enumeratedValues as Obj[]).map((s) => ({ ...inOrder(s, SVD_ORDER.enumeratedValues), ...(Array.isArray(s.enumeratedValue) ? { enumeratedValue: (s.enumeratedValue as Obj[]).map((v) => inOrder(v, SVD_ORDER.enumeratedValue)) } : {}) })) }
      : o;
  if (Array.isArray(body.fields)) body.fields = (body.fields as Obj[]).map((f) => sets(inOrder(f, SVD_ORDER.field)));
  return JSON.stringify({ kind, id, ...sets(body), ...(from ? { from } : {}), ...(by ? { by } : {}) });
}
export function registersText(doc: Pick<RegDoc, "header" | "lines"> & { kept?: { text: string }[] }): string {
  const { kind, schemaVersion, ...h } = doc.header;
  return `${[JSON.stringify({ kind, schemaVersion, ...h }), ...doc.lines.map(regLineText), ...(doc.kept ?? []).map((k) => k.text)].join("\n")}\n`;
}

/** An SVD number: decimal, 0x…, 0b… or #… ; `x` in a binary one is a bit that may be either. undefined: not one. */
export function svdNumber(s: unknown): { value: bigint; care: bigint } | undefined {
  const t = typeof s === "string" ? s.trim().replace(/^\+/, "") : typeof s === "number" && Number.isInteger(s) && s >= 0 ? String(s) : "";
  if (/^0[xX][0-9a-fA-F]+$/.test(t) || /^[0-9]+$/.test(t)) return { value: BigInt(t), care: -1n };
  const b = /^(?:#|0[bB])([01xX]+)$/.exec(t)?.[1];
  if (!b) return undefined;
  const wide = (1n << BigInt(b.length)) - 1n;
  return { value: BigInt(`0b${b.replace(/x/gi, "0")}`), care: ~(wide & BigInt(`0b${b.replace(/[01]/g, "0").replace(/x/gi, "1")}`)) };
}
export const svdInt = (s: unknown): number | undefined => {
  const n = svdNumber(s);
  return n && n.value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n.value) : undefined;
};
/** A field's lowest bit and width, from any of SVD's three ways to say it. */
export function fieldBits(f: Obj): { lsb: number; width: number } | undefined {
  const r = typeof f.bitRange === "string" ? /^\[(\d+):(\d+)\]$/.exec(f.bitRange) : null;
  const lsb = r ? Number(r[2]) : svdInt(f.lsb ?? f.bitOffset);
  const width = r ? Number(r[1]) - Number(r[2]) + 1 : f.msb !== undefined ? svdInt(f.msb)! - (lsb ?? 0) + 1 : f.bitWidth === undefined ? 1 : svdInt(f.bitWidth);
  return lsb === undefined || width === undefined || !(width > 0) ? undefined : { lsb, width };
}

/** The names that one `dim` entry stands for (`CCR%s` with dim 4 → CCR0…CCR3); without `dim`, its name. */
export function dimNames(o: Obj, name: string): string[] {
  const n = svdInt(o.dim);
  if (n === undefined || n > 4096) return [name];
  const given = typeof o.dimIndex === "string" ? o.dimIndex : "";
  const range = /^(\d+)-(\d+)$/.exec(given), letters = /^([A-Z])-([A-Z])$/.exec(given);
  const list = range
    ? Array.from({ length: Math.max(0, Math.min(4096, Number(range[2]) - Number(range[1]) + 1)) }, (_, i) => String(Number(range[1]) + i))
    : letters
      ? Array.from({ length: Math.max(0, letters[2]!.charCodeAt(0) - letters[1]!.charCodeAt(0) + 1) }, (_, i) => String.fromCharCode(letters[1]!.charCodeAt(0) + i))
      : given
        ? given.split(",").map((s) => s.trim())
        : Array.from({ length: n }, (_, i) => String(i));
  return list.slice(0, n).map((i) => name.replace("%s", i));
}

export interface RegFound {
  line: RegLine;
  /** Set when the path ends at a field. */
  field?: RegField;
  /** The lowest bit of this one field, counted for a field that `dim` repeats. */
  lsb?: number;
  /** The path that was asked for went through a `derivedFrom`: the line stands under another name. */
  via?: string;
}
/**
 * What a path names: `TIM3`, `TIM3.CR1`, `TIM3.CR1.CEN`, also through `dim` (GPIOA.CRL.MODE3) and `derivedFrom`
 * (TIM2.CR1 when TIM2 is derived from TIM3). `near` is where the path stands: a shorter one is looked up from there outwards.
 */
export function findRegister(doc: Pick<RegDoc, "lines">, path: string, near?: string): RegFound | undefined {
  for (let at = near; at !== undefined; at = regParent(at)) {
    const hit = walk(doc.lines, `${at}.${path}`);
    if (hit) return hit;
  }
  return walk(doc.lines, path);
}
function walk(lines: RegLine[], path: string): RegFound | undefined {
  const names = path.split(".");
  const child = (parent: string | undefined, name: string) =>
    lines.find((l) => !(l.kind in PREFIX) && regParent(l.id) === parent && (tail(l.id) === name || dimNames(l, regName(l)).includes(name)));
  const base = (l: RegLine): RegLine | undefined => {
    if (typeof l.derivedFrom !== "string") return undefined;
    const p = regParent(l.id);
    return lines.find((x) => x !== l && !(x.kind in PREFIX) && (x.id === (p ? `${p}.${l.derivedFrom as string}` : l.derivedFrom) || x.id === l.derivedFrom));
  };
  let here: RegLine | undefined, via: string | undefined;
  for (let i = 0; i < names.length; i++) {
    const name = names[i]!;
    let owner = here, next = child(here?.id, name);
    for (let hops = 0; !next && owner && hops < 8; hops++) {
      // the last name may be a field of this register, or of the one that it is derived from
      if (owner.kind === "register" && i === names.length - 1)
        for (const f of owner.fields ?? []) {
          const k = f.name === name ? 0 : dimNames(f, f.name).indexOf(name);
          if (k < 0) continue;
          const bits = fieldBits(f);
          return { line: here!, field: f, ...(bits ? { lsb: bits.lsb + k * (svdInt(f.dimIncrement) ?? 0) } : {}), ...(owner !== here || via ? { via: owner !== here ? owner.id : via! } : {}) };
        }
      owner = base(owner);
      if (owner) next = child(owner.id, name);
      if (next) via = next.id;
    }
    if (!next) return undefined;
    if (via) via = next.id;
    here = next;
  }
  return here && { line: here, ...(via ? { via } : {}) };
}

/** What doesn't hold together: names that lead nowhere, bits that overlap or don't fit, lines without a page. */
export function registerFindings(doc: RegDoc): string[] {
  const out = doc.problems.map((p) => `line ${p.line}: ${p.message}`);
  const ids = new Set(doc.lines.map((l) => l.id)), readers = doc.header.readers ?? {}, sources = new Set(doc.header.sources.map((s) => s.id));
  const ref = (who: string, r: unknown, near?: string) => {
    if (typeof r === "string" && !(r.includes(":") ? ids.has(r) : findRegister(doc, r, near))) out.push(`${who}: ${r} isn't here`);
  };
  for (const l of doc.lines) {
    if (!l.from) out.push(`${l.id}: no page`);
    else if (l.from.source && !sources.has(l.from.source)) out.push(`${l.id}: source ${l.from.source} isn't in the header`);
    if (l.by !== undefined && !Object.hasOwn(readers, l.by)) out.push(`${l.id}: reader ${l.by} isn't in the header`);
    const up = regParent(l.id);
    if (!(l.kind in PREFIX) && up && !ids.has(up)) out.push(`${l.id}: ${up} isn't here`);
    if (l.derivedFrom !== undefined) ref(l.id, l.derivedFrom, up);
    if (l.kind === "peripheral") for (const b of Array.isArray(l.bus) ? l.bus : []) ref(l.id, b);
    if (l.kind === "register") checkFields(l, doc, out, ref);
    if (l.kind === "value") for (const p of l.parts as string[]) ref(l.id, p);
    if (l.kind === "command") for (const c of Array.isArray(l.needs) ? l.needs : [l.needs]) ref(l.id, c);
    if (l.kind === "sequence") for (const s of l.steps as Obj[]) for (const k of ["write", "read", "until", "run"]) ref(l.id, s[k]);
  }
  return out;
}
function checkFields(l: RegLine, doc: RegDoc, out: string[], ref: (who: string, r: unknown, near?: string) => void): void {
  const size = svdInt(l.size ?? inherited(doc, l.id, "size") ?? doc.header.device?.size) ?? 32;
  ref(l.id, l.readBy);
  for (const w of (Array.isArray(l.writeBy) ? l.writeBy : []) as Obj[]) for (const k of ["command", "after"]) ref(l.id, w[k]);
  const states = (who: string, o: Obj, f?: Obj) => {
    const after = isObj(o.worksAfter) ? o.worksAfter : {};
    for (const st of [o.writable, o.when, after.when]) for (const k of Object.keys(isObj(st) ? st : {})) for (const n of f ? dimNames(f, k) : [k]) ref(who, n, l.id);
    ref(who, after.write, l.id);
  };
  states(l.id, l);
  const used: { name: string; lsb: number; width: number; access: string }[] = [];
  for (const f of l.fields ?? []) {
    const me = `${l.id}.${f.name}`, bits = fieldBits(f);
    states(me, f, f);
    if (!bits) {
      if (!f.derivedFrom) out.push(`${me}: no bit position`);
      continue;
    }
    dimNames(f, f.name).forEach((name, i) => {
      const lsb = bits.lsb + i * (svdInt(f.dimIncrement) ?? 0), access = String(f.access ?? l.access ?? "");
      if (lsb + bits.width > size) out.push(`${l.id}.${name}: bit ${lsb + bits.width - 1} is outside ${size} bits`);
      // SVD lets a read-only and a write-only field share bits
      const over = used.find((u) => u.lsb < lsb + bits.width && lsb < u.lsb + u.width && !([u.access, access].sort().join() === "read-only,write-only"));
      if (over) out.push(`${l.id}.${name}: shares bits with ${over.name}`);
      used.push({ name, lsb, width: bits.width, access });
    });
    for (const set of (Array.isArray(f.enumeratedValues) ? f.enumeratedValues : []) as Obj[]) {
      if (typeof set.derivedFrom === "string" && !enumSet(doc, set.derivedFrom, l.id)) out.push(`${me}: ${set.derivedFrom} isn't here`);
      states(me, set, f);
      const taken: { value: bigint; care: bigint }[] = [];
      for (const v of (Array.isArray(set.enumeratedValue) ? set.enumeratedValue : []) as Obj[]) {
        if (v.isDefault !== undefined) continue;
        const n = svdNumber(v.value);
        if (!n) out.push(`${me}: ${JSON.stringify(v.value)} isn't a number`);
        else if (n.value >> BigInt(bits.width)) out.push(`${me}: ${String(v.value)} needs more than ${bits.width} bits`);
        else if (taken.some((t) => (t.value ^ n.value) === ((t.value ^ n.value) & ~(t.care & n.care)))) out.push(`${me}: ${String(v.value)} is said twice`);
        else taken.push(n);
      }
    }
  }
}
/** The set of values that SVD's `derivedFrom` names: `OnOff` alone, or after its field's path. */
export function enumSet(doc: Pick<RegDoc, "lines">, path: string, near?: string): Obj | undefined {
  const name = tail(path), up = regParent(path);
  const fields = up ? [findRegister(doc, up, near)?.field] : doc.lines.flatMap((l) => l.fields ?? []);
  return fields.flatMap((f) => (Array.isArray(f?.enumeratedValues) ? (f.enumeratedValues as Obj[]) : [])).find((s) => s.name === name);
}
function inherited(doc: RegDoc, id: string, key: string): unknown {
  for (let at = regParent(id); at; at = regParent(at)) {
    const l = doc.lines.find((x) => x.id === at);
    if (l?.[key] !== undefined) return l[key];
  }
  return undefined;
}

const stateText = (s: unknown) => (isObj(s) ? Object.entries(s).map(([k, v]) => `${k} is ${Array.isArray(v) ? v.join(" or ") : String(v)}`).join(" and ") : "");
/** What a path means, in pieces for a page: what it is, its values, the rules for using it, a note. undefined: not here. */
export function registerFacts(doc: Pick<RegDoc, "lines">, path: string): { at: RegFound; what: string; values: string[]; sets: { when?: string; values: { value: string; text: string }[] }[]; rules: string[]; note?: string } | undefined {
  const at = findRegister(doc, path);
  if (!at) return undefined;
  const { line: l, field: f } = at, o: Obj = f ?? l, values: string[] = [], rules: string[] = [], sets: { when?: string; values: { value: string; text: string }[] }[] = [];
  const num = f && /%s/.test(f.name) ? dimNames(f, f.name).indexOf(tail(path)) : -1, own = num >= 0 ? dimNames({ dim: f!.dim, dimIndex: f!.dimIndex }, "%s")[num]! : "%s";
  const mine = (t: string) => t.replaceAll("%s", own);
  if (o.absent) rules.push("This part hasn't got it");
  if (o.access ?? l.access) rules.push(String(o.access ?? l.access));
  for (const s of (Array.isArray(o.enumeratedValues) ? o.enumeratedValues : []) as Obj[]) {
    const set = typeof s.derivedFrom === "string" ? enumSet(doc, s.derivedFrom, l.id) : s;
    const pairs = ((set?.enumeratedValue ?? []) as Obj[]).map((v) => ({ value: v.isDefault !== undefined ? "others" : String(v.value).replace(/^#/, ""), text: String(v.description ?? v.name ?? "") }));
    const vs = pairs.map((v) => `${v.value} ${v.text}`), when = s.when ? mine(stateText(s.when)) : undefined;
    sets.push({ ...(when ? { when } : {}), values: pairs });
    values.push(`${when ? `${when}: ` : ""}${vs.join(vs.some((v) => v.includes(",")) ? "; " : ", ")}`);
  }
  for (const x of f ? [f, l] : [l]) {
    if (x.writable) rules.push(`written only while ${mine(stateText(x.writable))}`);
    if (isObj(x.worksAfter)) rules.push(`counts only after ${x.worksAfter.write ? `a write to ${String(x.worksAfter.write)}` : String(x.worksAfter.event)}${x.worksAfter.when ? `, when ${stateText(x.worksAfter.when)}` : ""}`);
    if (x.resetBy) rules.push(`reset only by ${String(x.resetBy)}`);
  }
  for (const w of (Array.isArray(l.writeBy) ? l.writeBy : []) as Obj[]) rules.push(`written by ${String(w.command)}${w.after ? ` right after ${String(w.after)}` : ""}${w.lasts ? `: ${String(w.lasts)}` : ""}`);
  if (o.lasts === "once") rules.push("a written 1 stays for ever");
  if (o.delivered !== undefined) rules.push(`delivered as ${String(o.delivered)}`);
  return { at, what: String(o.description ?? ""), values, sets, rules, ...(o.note ? { note: String(o.note).replace(/\.$/, "") } : {}) };
}
/** What a path means, in one short paragraph with its page: for an agent's answer and a mark beside the bit. undefined: not here. */
export function describeRegister(doc: Pick<RegDoc, "lines" | "header">, path: string): string | undefined {
  const facts = registerFacts(doc, path);
  if (!facts) return undefined;
  const { line: l, field: f } = facts.at, bits = f && fieldBits(f), lsb = facts.at.lsb ?? bits?.lsb ?? 0;
  const first = (f ?? l).absent ? 1 : 0, access = (f ?? l).access ?? l.access ? 1 : 0;
  // Access is said before the values, the other rules after them.
  const out = [`${path}${bits ? ` (${bits.width > 1 ? `bits ${lsb + bits.width - 1} to ${lsb}` : `bit ${lsb}`})` : ""}: ${facts.what}${facts.at.via ? ` (as ${facts.at.via})` : ""}`, ...facts.rules.slice(0, first + access), ...facts.values, ...facts.rules.slice(first + access), facts.note ?? ""];
  const at2 = (isObj(f?.from) ? f.from : l.from) as DsFrom | undefined, src = doc.header.sources.find((x) => x.id === (at2?.source ?? l.from?.source));
  return `${out.filter(Boolean).join(". ")}.${at2?.page ? ` (${src ? src.name.split(",")[0] : ""}${src?.rev ? ` rev ${src.rev}` : ""}, page ${at2.page})` : ""}`;
}
