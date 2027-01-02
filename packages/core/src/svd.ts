/**
 * CMSIS-SVD in and out (Qixi Q0594): an SVD file (XML, Arm's format for a microcontroller's registers, version 1.3.9) ↔
 * registers.jsonl's lines (`@zhinu/kb` registers.ts). Reimplemented from Arm's published format description
 * (arm-software.github.io/CMSIS_5/SVD/html/svd_Format_pg.html).
 *
 * In: every element, attribute and text of the file is kept, also what the format doesn't know (an attribute as "@name").
 * Out: the same elements again; what only Qixi has goes into the device's `vendorExtensions`, where SVD allows anything,
 * and comes back from there. Comments, spacing and the order of differently named neighbours aren't kept.
 * `svdDifferences` compares two files, so "nothing was lost" is looked at and not claimed.
 */
import { REGISTERS_SCHEMA_VERSION, SVD_ORDER, regLineProblem, regName, regParent, type RegDoc, type RegHeader, type RegLine, type SvdLevel } from "@zhinu/kb";

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);

export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  /** The text inside, when there are no elements. */
  text: string;
}
const ENTITY: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const NAME = /[A-Za-z_:][\w:.-]*/y;

/** The XML that SVD files are made of: elements, attributes, text, CDATA, comments. A DOCTYPE is refused (nothing is expanded). */
export function parseXml(xml: string): XmlElement {
  const src = xml.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  let i = 0;
  const fail = (why: string): never => {
    throw new Error(`XML line ${src.slice(0, i).split("\n").length}: ${why}`);
  };
  const decode = (s: string) =>
    s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|\w+);|&/g, (_, e: string | undefined) => {
      if (e?.startsWith("#")) {
        const n = e[1] === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : fail(`&${e}; isn't a character`);
      }
      return (e !== undefined && Object.hasOwn(ENTITY, e) ? ENTITY[e] : undefined) ?? fail(e ? `unknown entity &${e};` : "a single &");
    });
  const upTo = (end: string) => {
    const j = src.indexOf(end, i);
    if (j < 0) return fail(`no ${end}`);
    const s = src.slice(i, j);
    i = j + end.length;
    return s;
  };
  const space = () => {
    while (i < src.length && /\s/.test(src[i]!)) i++;
  };
  const name = (): string => {
    NAME.lastIndex = i;
    const m = NAME.exec(src)?.[0] ?? fail("a name is missing");
    i += m.length;
    if (m === "__proto__") fail("__proto__ isn't a name here");
    return m;
  };
  const stack: XmlElement[] = [];
  let root: XmlElement | undefined;
  const texts: string[] = [];
  const addText = (s: string) => {
    if (stack.length) texts[texts.length - 1] += s;
    else if (s.trim()) fail("text outside the document");
  };
  const close = () => {
    const el = stack.pop()!, t = texts.pop()!;
    if (!el.children.length) el.text = t;
    else if (t.trim()) fail(`<${el.name}> has both text and elements`);
  };
  while (i < src.length) {
    if (src[i] !== "<") {
      const j = src.indexOf("<", i);
      const s = src.slice(i, j < 0 ? undefined : j);
      addText(decode(s));
      i += s.length;
    } else if (src.startsWith("<!--", i)) (i += 4), upTo("-->");
    else if (src.startsWith("<![CDATA[", i)) (i += 9), addText(upTo("]]>"));
    else if (src.startsWith("<?", i)) (i += 2), upTo("?>");
    else if (src.startsWith("<!", i)) fail("a DOCTYPE isn't read");
    else if (src.startsWith("</", i)) {
      i += 2;
      const n = name();
      space();
      if (src[i] !== ">" || stack.at(-1)?.name !== n) fail(`</${n}> doesn't close <${stack.at(-1)?.name ?? ""}>`);
      i++;
      close();
    } else {
      i++;
      const el: XmlElement = { name: name(), attrs: Object.create(null) as Record<string, string>, children: [], text: "" };
      for (space(); src[i] !== ">" && !src.startsWith("/>", i); space()) {
        const a = name();
        space();
        if (src[i++] !== "=") fail(`${a} has no value`);
        space();
        const q = src[i++];
        if (q !== '"' && q !== "'") fail(`${a}'s value isn't in quotes`);
        if (a in el.attrs) fail(`${a} is there twice`);
        el.attrs[a] = decode(upTo(q!));
      }
      if (stack.length) stack.at(-1)!.children.push(el);
      else if (root) fail("a second root element");
      else root = el;
      if (stack.length > 63) fail("more than 64 elements inside each other");
      stack.push(el);
      texts.push("");
      if (src[i] === "/") (i += 2), close();
      else i++;
    }
  }
  if (stack.length) fail(`<${stack.at(-1)!.name}> isn't closed`);
  return root ?? fail("no element");
}
const esc = (s: string) => s.replace(/[&<>"\r]/g, (c) => (c === "\r" ? "&#13;" : `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot" }[c]!};`));
export function xmlText(el: XmlElement, pad = ""): string {
  const open = `${pad}<${el.name}${Object.entries(el.attrs).map(([k, v]) => ` ${k}="${esc(v).replace(/\n/g, "&#10;").replace(/\t/g, "&#9;")}"`).join("")}`;
  if (el.children.length) return `${open}>\n${el.children.map((c) => xmlText(c, `${pad}  `)).join("\n")}\n${pad}</${el.name}>`;
  return el.text === "" ? `${open}/>` : `${open}>${esc(el.text)}</${el.name}>`;
}

/** Elements that may stand several times in a row: always a list, also when there is one. */
const LISTS = new Set(["addressBlock", "interrupt", "enumeratedValues", "enumeratedValue", "region"]);
/** An element → JSON: text alone is a string; else an object of its attributes ("@name", `derivedFrom` bare) and elements. */
function toJson(el: XmlElement, leaveOut: readonly string[] = []): unknown {
  const attrs = Object.entries(el.attrs).filter(([k]) => !leaveOut.includes(k));
  if (!el.children.length && !attrs.length) return el.text;
  const o: Obj = {};
  for (const [k, v] of attrs) o[k === "derivedFrom" ? k : `@${k}`] = v;
  if (!el.children.length && el.text) o["#"] = el.text;
  for (const c of el.children) {
    if (leaveOut.includes(c.name)) continue;
    const v = c.name === "fields" ? c.children.map((f) => toJson(f)) : toJson(c);
    const had = Object.hasOwn(o, c.name) ? o[c.name] : undefined;
    if (LISTS.has(c.name)) o[c.name] = [...((had as unknown[] | undefined) ?? []), v];
    else if (had !== undefined) o[c.name] = { "*": [...(isObj(had) && Array.isArray(had["*"]) ? (had["*"] as unknown[]) : [had]), v] };
    else o[c.name] = v;
  }
  return o;
}
const sorted = (o: Obj, level?: SvdLevel) => {
  const order: readonly string[] = level ? SVD_ORDER[level] : [];
  const at = (k: string) => (order.indexOf(k) + 1 || order.length + 1);
  return level ? Object.entries(o).sort(([a], [b]) => at(a) - at(b)) : Object.entries(o);
};
function toXml(name: string, v: unknown, level?: SvdLevel): XmlElement[] {
  const el: XmlElement = { name, attrs: {}, children: [], text: "" };
  if (Array.isArray(v) && name !== "fields") return v.flatMap((x) => toXml(name, x, level));
  if (Array.isArray(v)) el.children = v.flatMap((f) => toXml("field", f, "field"));
  else if (!isObj(v)) el.text = v === undefined || v === null ? "" : String(v);
  else if (Array.isArray(v["*"])) return (v["*"] as unknown[]).flatMap((x) => toXml(name, x, level));
  else
    for (const [k, x] of sorted(v, level)) {
      if (k === "derivedFrom" || k.startsWith("@")) el.attrs[k.replace(/^@/, "")] = String(x);
      else if (k === "#") el.text = String(x);
      else el.children.push(...toXml(k, x, Object.hasOwn(SVD_ORDER, k) ? (k as SvdLevel) : undefined));
    }
  return [el];
}

const EXT = "qixiRegisters";
const svdKey = (level: SvdLevel, k: string) => (SVD_ORDER[level] as readonly string[]).includes(k) || k.startsWith("@") || k === "#";
/** SVD's half of an object and ours. What SVD doesn't know but an SVD file had is marked in `svdOther`, so it goes back. */
function halves(level: SvdLevel, o: Obj): { svd: Obj; ours: Obj } {
  const other = new Set(Array.isArray(o.svdOther) ? (o.svdOther as string[]) : []);
  const svd: Obj = {}, ours: Obj = {};
  for (const [k, v] of Object.entries(o)) {
    if (k === "svdOther") continue;
    // meanings that hold only in a state: SVD would take them as holding always, so all sets go our way and SVD gets the others
    if (k === "enumeratedValues" && Array.isArray(v) && v.some((s) => isObj(s) && s.when !== undefined)) {
      const always = v.filter((s) => !isObj(s) || s.when === undefined);
      ours[k] = v;
      if (always.length) svd[k] = always;
    } else if (svdKey(level, k) || other.has(k)) svd[k] = v;
    else ours[k] = v;
  }
  return { svd, ours };
}
const markOther = (level: SvdLevel, o: Obj): Obj => {
  const other = Object.keys(o).filter((k) => !svdKey(level, k));
  return other.length ? { ...o, svdOther: other } : o;
};

export interface SvdImport {
  doc: RegDoc;
  /** What writing it out again would change, compared with the file that came in; empty: nothing. */
  lost: string[];
}
export function importSvd(text: string, opts: { source?: RegHeader["sources"][number] } = {}): SvdImport {
  const root = parseXml(text);
  if (root.name !== "device") throw new Error(`An SVD file starts with <device>, this one with <${root.name}>`);
  const device = toJson(root, ["peripherals", "vendorExtensions"]) as Obj;
  const ext = root.children.find((c) => c.name === "vendorExtensions");
  const qixi = ext?.children.find((c) => c.name === EXT);
  const others = ext?.children.filter((c) => c !== qixi) ?? [];
  if (ext && (others.length || !qixi)) device.vendorExtensions = toJson({ ...ext, children: others });
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const lines: RegLine[] = [];
  const ids = new Set<string>();
  const from = opts.source ? { source: opts.source.id } : undefined;
  const add = (kind: "peripheral" | "cluster" | "register", el: XmlElement, up?: string) => {
    const { name, ...o } = markOther(kind, toJson(el, kind === "peripheral" ? ["registers"] : kind === "cluster" ? ["register", "cluster"] : []) as Obj);
    const own = typeof name === "string" && name && !/[.:]/.test(name) ? name : "unnamed";
    let id = up ? `${up}.${own}` : own;
    for (let n = 2; ids.has(id); n++) id = `${up ? `${up}.` : ""}${own}~${n}`;
    ids.add(id);
    const line = { kind, id, ...(id.endsWith(own) && own === name ? {} : name === undefined ? {} : { name }), ...o, ...(from ? { from } : {}) } as RegLine;
    if (Array.isArray(line.fields)) line.fields = line.fields.map((f) => markOther("field", f) as typeof f);
    lines.push(line);
    const inner = kind === "peripheral" ? el.children.find((c) => c.name === "registers") : kind === "cluster" ? el : undefined;
    if (kind === "peripheral" && inner && !inner.children.length) line.registers = [];
    for (const c of inner?.children ?? []) if (c.name === "register" || c.name === "cluster") add(c.name, c, id);
  };
  for (const p of root.children.find((c) => c.name === "peripherals")?.children ?? []) add("peripheral", p);
  let header: RegHeader = { kind: "registers", schemaVersion: REGISTERS_SCHEMA_VERSION, part: { mpn: str(device.name), ...(device.vendor ? { manufacturer: str(device.vendor) } : {}) }, sources: opts.source ? [opts.source] : [], device };
  const ours = qixi ? (JSON.parse(qixi.text) as { header: Obj; lines: Obj[]; order: string[] }) : undefined;
  if (ours) {
    const { device: was, ...rest } = ours.header, { device: _d, ...read } = header;
    header = { ...read, ...rest, ...(was === null ? {} : { device: Object.fromEntries(Object.entries({ ...device, ...((was as Obj | undefined) ?? {}) }).filter(([, v]) => v !== null)) }) } as RegHeader;
    const extra = new Map(ours.lines.map((l) => [l.id as string, l]));
    for (const l of lines) {
      const { fields, ...o } = extra.get(l.id) ?? {};
      Object.assign(l, o);
      if (isObj(fields)) for (const f of l.fields ?? []) Object.assign(f, fields[f.name] ?? {});
      extra.delete(l.id);
    }
    for (const l of extra.values()) {
      const p = regLineProblem(l);
      if (p) throw new Error(`The file's Qixi part isn't right: ${p}`);
      lines.push(l as RegLine);
    }
    const at = new Map(ours.order.map((id, i) => [id, i]));
    lines.sort((a, b) => (at.get(a.id) ?? 1e9) - (at.get(b.id) ?? 1e9));
  }
  const doc: RegDoc = { header, lines, kept: [], problems: [] };
  return { doc, lost: svdDifferences(root, parseXml(exportSvd(doc, { plain: !qixi }).text)) };
}

export interface SvdExport {
  text: string;
  /** Lines that other tools won't see, since SVD has no word for them: they are only in Qixi's extension. */
  onlyOurs: string[];
  /** What SVD asks for and this part hasn't (never made up). */
  missing: string[];
}
/** `plain`: without our extension, for a file that should be SVD and nothing else. */
export function exportSvd(doc: Pick<RegDoc, "header" | "lines">, opts: { plain?: boolean } = {}): SvdExport {
  const missing: string[] = [], onlyOurs: string[] = [], extra: Obj[] = [];
  const device: Obj = { name: doc.header.part.mpn, ...(doc.header.device ?? {}) };
  for (const k of ["name", "version", "description", "addressUnitBits", "width"]) if (device[k] === undefined) missing.push(`device: ${k}`);
  const { peripherals: _p, vendorExtensions, ...rest } = device;
  const root = toXml("device", rest, "device")[0]!;
  const els = new Map<string, XmlElement>();
  const top: XmlElement = { name: "peripherals", attrs: {}, children: [], text: "" };
  for (const l of doc.lines) {
    const { kind, id, name: _n, fields, ...o } = l;
    const up = regParent(id), parent = up ? els.get(up) : undefined;
    const block = kind === "peripheral" || kind === "cluster" || kind === "register";
    const address = kind === "peripheral" ? "baseAddress" : "addressOffset";
    const placed = block && (l[address] !== undefined || l.derivedFrom !== undefined || doc.lines.some((x) => regParent(x.id) === id && x.addressOffset !== undefined));
    if (!block || !placed || (up && !parent)) {
      onlyOurs.push(id);
      extra.push(l);
      continue;
    }
    const { svd, ours } = halves(kind, o);
    const ourFields: Obj = {};
    if (fields)
      svd.fields = fields.map((f) => {
        const h = halves("field", f);
        if (Object.keys(h.ours).length) ourFields[f.name] = h.ours;
        return h.svd;
      });
    const empty = svd.registers !== undefined;
    delete svd.registers;
    const el = toXml(kind, { ...svd, name: regName(l) }, kind)[0]!;
    if (l[address] === undefined) missing.push(`${id}: ${address}`);
    els.set(id, el);
    if (!up) top.children.push(el);
    else {
      let into = parent!;
      if (into.name === "peripheral") into = into.children.find((c) => c.name === "registers") ?? (into.children.push({ name: "registers", attrs: {}, children: [], text: "" }), into.children.at(-1)!);
      into.children.push(el);
    }
    if (empty) el.children.push({ name: "registers", attrs: {}, children: [], text: "" });
    if (Object.keys(ours).length || Object.keys(ourFields).length) extra.push({ id, ...ours, ...(Object.keys(ourFields).length ? { fields: ourFields } : {}) });
  }
  root.children.push(top);
  const ext = vendorExtensions === undefined ? { name: "vendorExtensions", attrs: {}, children: [], text: "" } : toXml("vendorExtensions", vendorExtensions)[0]!;
  if (!opts.plain) {
    const { kind: _k, device: d, ...h } = doc.header;
    ext.children.push({ name: EXT, attrs: {}, children: [], text: JSON.stringify({ // SVD needs a device name: null says that Qixi's own had none
      header: d ? { ...h, ...(d.name === undefined ? { device: { name: null } } : {}) } : { ...h, device: null }, lines: extra, order: doc.lines.map((l) => l.id) }) });
  }
  if (!opts.plain || vendorExtensions !== undefined) root.children.push(ext);
  return { text: `<?xml version="1.0" encoding="utf-8"?>\n${xmlText(root)}\n`, onlyOurs, missing };
}

/** What differs between two SVD files: elements, attributes and text; the order among elements of one name counts. */
export function svdDifferences(a: XmlElement, b: XmlElement, at: string = a.name, out: string[] = []): string[] {
  if (out.length > 200) return out;
  for (const k of new Set([...Object.keys(a.attrs), ...Object.keys(b.attrs)])) if (a.attrs[k] !== b.attrs[k]) out.push(`${at}@${k}: ${a.attrs[k] ?? "-"} → ${b.attrs[k] ?? "-"}`);
  if (a.text !== b.text && !(a.text.trim() === "" && b.text.trim() === "")) out.push(`${at}: "${a.text}" → "${b.text}"`);
  const by = (e: XmlElement) => {
    const m = new Map<string, XmlElement[]>();
    for (const c of e.children) m.set(c.name, [...(m.get(c.name) ?? []), c]);
    return m;
  };
  const as = by(a), bs = by(b);
  for (const n of new Set([...as.keys(), ...bs.keys()])) {
    const x = as.get(n) ?? [], y = bs.get(n) ?? [];
    if (x.length !== y.length) out.push(`${at}/${n}: ${x.length} → ${y.length}`);
    x.slice(0, y.length).forEach((c, i) => svdDifferences(c, y[i]!, `${at}/${n}${x.length > 1 ? `[${c.children.find((z) => z.name === "name")?.text ?? i}]` : ""}`, out));
  }
  return out;
}
