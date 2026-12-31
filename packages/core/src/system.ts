/**
 * The system level (PLAN §5.21, D0114): "just another netlist one layer up"
 * (Ben, 2026-11-19). No new kind of sheet: a system (an assembly, a robot) is
 * an ordinary Zhinü design in which each board, cable or sub-assembly is a
 * **block**, a symbol whose pins are that item's connector pins ("J1.3") and
 * whose `Zhinu_Item` field says which design it is. Wires between blocks on
 * the system sheet are mating connectors or harness wires; a cable with its
 * own wiring is an item too (a design with two connectors wired together),
 * placed as a block like a board. The same works one more layer up: a system
 * can be a block in a bigger system.
 *
 * The system netlist joins each block's own netlist with the system sheet's:
 * system net → block pin "J1.3" → the board net on J1 pin 3. A union over all
 * of them gives the nets that cross boards ("mainboard VBAT = cable W1 wire 1 =
 * motor board VIN"), so "what's on the other end of this pin?" is one lookup.
 *
 * Portable (D0019): the host loads the designs (`resolve`).
 */
import { bundleProblems } from "./bundles.ts";
import { computeNetlist, type Net } from "./connectivity.ts";
import { type TraceOptions, type TraceResult, tracePath } from "./trace.ts";
import type { LibSymbol, Project, SymbolInstance } from "./model.ts";

/** Field on a block symbol: the item's design folder, relative to the knowledge base root (e.g. "projects/robot/mainboard/views/schematic"; ".../hardware" before Qixi Q0008, "products/mainboard/hardware" before D0364). */
export const ITEM_FIELD = "Zhinu_Item";
/** The cell a placed part is, as its symbol names it: the block's link, else its Design field. Configs, the layout and the whole BOM follow this one rule. */
export const placedCellOf = (fields: Record<string, string>): string | undefined => [fields[ITEM_FIELD], fields["Design"]].find((x) => x?.trim())?.trim();
/** Field on a block symbol: hash of the item's interface when the block was made (stale when the board's connectors change). */
export const INTERFACE_FIELD = "Zhinu_Interface";
/** Field on a part: "yes" makes it part of the board's interface, "no" leaves a connector out. */
export const INTERFACE_OVERRIDE_FIELD = "Zhinu_Interface";

const CONNECTOR_REF = /^(J|P|CN|X|CON|JP)\d/i;

export interface InterfacePin {
  /** "J1.3": the connector's designator and pin number, the block pin's number. */
  number: string;
  ref: string;
  pin: string;
  pinName: string;
  /** The board net on this pin; "" when nothing else on the board connects to it. */
  net: string;
}

export interface InterfaceConnector {
  ref: string;
  uuid: string;
  value: string;
  pins: InterfacePin[];
}

export interface BoardInterface {
  connectors: InterfaceConnector[];
  /** Changes when a connector, pin or the net on a pin changes. */
  hash: string;
}

function fnv(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return (h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")).slice(0, 12);
}

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

const allSymbols = (p: Project): { sym: SymbolInstance; lib?: LibSymbol }[] =>
  Object.values(p.sheets).flatMap((d) => d.symbols.map((sym) => ({ sym, ...(d.libSymbols[sym.libId] ? { lib: d.libSymbols[sym.libId]! } : {}) })));

/** Is this part one of the board's connectors (its interface)? `Zhinu_Interface` = yes/no decides; else designators J, P, CN, X, CON, JP and Connector libraries. */
export function isInterfacePart(sym: SymbolInstance, lib?: LibSymbol): boolean {
  const o = sym.fields[INTERFACE_OVERRIDE_FIELD]?.trim().toLowerCase();
  if (o === "yes" || o === "true") return true;
  if (o === "no" || o === "false") return false;
  if (sym.fields[ITEM_FIELD]) return false; // a block is not a connector of the system
  if (lib && (lib.power !== "none" || !lib.pins.length)) return false;
  const ref = sym.annotations[0]?.reference ?? sym.fields["Reference"] ?? "";
  return CONNECTOR_REF.test(ref) || /^Connector/i.test(sym.libId);
}

const interfaceOf = new WeakMap<Project, BoardInterface>();

/** A board's interface: its connectors and the board net on each pin. Projects are immutable values (immer), so the answer is remembered per project (D0120). */
export function boardInterface(project: Project): BoardInterface {
  const known = interfaceOf.get(project);
  if (known) return known;
  const r = computeInterface(project);
  interfaceOf.set(project, r);
  return r;
}

function computeInterface(project: Project): BoardInterface {
  const nl = computeNetlist(project);
  const netOf = new Map<string, string>();
  for (const n of nl.nets) {
    const own = n.name.startsWith("unconnected-") ? "" : n.name;
    for (const node of n.nodes) netOf.set(`${node.ref}.${node.pin}`, n.nodes.length > 1 || n.power || !own.startsWith("Net-(") ? own : "");
  }
  const seen = new Set<string>();
  const connectors: InterfaceConnector[] = [];
  for (const { sym, lib } of allSymbols(project)) {
    if (!isInterfacePart(sym, lib)) continue;
    for (const a of sym.annotations) {
      if (seen.has(a.reference)) continue;
      seen.add(a.reference);
      const pins = [...new Map((lib?.pins ?? []).filter((p) => p.type !== "no_connect").map((p) => [p.number, p])).values()]
        .sort((x, y) => natural(x.number, y.number))
        .map((p) => ({ number: `${a.reference}.${p.number}`, ref: a.reference, pin: p.number, pinName: p.name && p.name !== "~" ? p.name : "", net: netOf.get(`${a.reference}.${p.number}`) ?? "" }));
      connectors.push({ ref: a.reference, uuid: sym.uuid, value: sym.fields["Value"] ?? "", pins });
    }
  }
  connectors.sort((a, b) => natural(a.ref, b.ref));
  return { connectors, hash: fnv(connectors.map((c) => `${c.ref}:${c.pins.map((p) => `${p.pin}=${p.net}`).join(",")}`).join(";")) };
}

export interface Block {
  /** The block's designator on the system sheet ("A1"). */
  ref: string;
  uuid: string;
  /** The item's design folder (`Zhinu_Item`). */
  item: string;
  /** Interface hash the block was made from. */
  interfaceHash?: string;
  /** Block pin numbers ("J1.3"). */
  pins: string[];
}

/** The blocks (boards, cables, sub-assemblies) placed in a system design. */
export function systemBlocks(project: Project): Block[] {
  const out: Block[] = [];
  for (const { sym, lib } of allSymbols(project)) {
    const item = sym.fields[ITEM_FIELD]?.trim();
    if (!item) continue;
    for (const a of sym.annotations.slice(0, 1)) {
      out.push({ ref: a.reference, uuid: sym.uuid, item, ...(sym.fields[INTERFACE_FIELD] ? { interfaceHash: sym.fields[INTERFACE_FIELD] } : {}), pins: (lib?.pins ?? []).flatMap((p) => (p.members?.length ? p.members.map((m) => m.number) : [p.number])) }); // a connector pin's contacts (D0508)
    }
  }
  return out.sort((a, b) => natural(a.ref, b.ref));
}

/** A block's fields by block uuid (cable metadata lives here, D0120). */
export function blockFields(project: Project): Map<string, Record<string, string>> {
  return new Map(allSymbols(project).filter(({ sym }) => sym.fields[ITEM_FIELD]).map(({ sym }) => [sym.uuid, sym.fields]));
}

/**
 * A cable-like design: two or more connectors and nothing else but power
 * symbols, and the connectors are wired to each other (every net with more than
 * one pin joins pins of different connectors, and there is at least one). A
 * board that only has connectors, with nothing joining them, is a board.
 */
export function isCableDesign(project: Project): boolean {
  const syms = allSymbols(project).filter(({ lib }) => !lib || (lib.power === "none" && lib.pins.length));
  const conns = syms.filter(({ sym, lib }) => isInterfacePart(sym, lib));
  if (conns.length < 2 || conns.length !== syms.length) return false;
  const nets = computeNetlist(project).nets.filter((n) => n.nodes.length > 1 && !n.power);
  return nets.length > 0 && nets.every((n) => new Set(n.nodes.map((x) => x.ref)).size > 1);
}

/** Is this design a system (does it place any blocks)? */
export const isSystem = (project: Project) => systemBlocks(project).length > 0;

/** One design in the tree: the system itself is "", a block "A1", a block inside it "A1/A3". */
export interface SystemInstance {
  path: string;
  item: string;
  name: string;
  /** The block that placed it (on its parent). */
  block?: string;
  parent?: string;
}

/** A net member: a net of one design instance. */
export interface SystemNetMember {
  path: string;
  item: string;
  net: string;
}

export interface SystemNetPin {
  /** Instance path of the board ("A1"). */
  path: string;
  item: string;
  /** Connector pin on that board ("J1.3"). */
  pin: string;
}

/** A net across boards: board nets joined through connectors, cables and the system sheet. */
export interface SystemNet {
  /** "A1:VBAT = W1:WIRE1 = A2:VIN": every board net it joins, system level first. */
  name: string;
  members: SystemNetMember[];
  /** Connector pins it passes through. */
  pins: SystemNetPin[];
}

export interface SystemProblem {
  severity: "error" | "warn" | "info";
  code: "item-missing" | "item-cycle" | "block-stale" | "pin-not-on-board" | "pin-not-on-block" | "power-conflict" | "unconnected-interface" | "name-mismatch" | "pin-count-mismatch" | "bundle-width";
  path: string;
  message: string;
}

export interface SystemNetlist {
  instances: SystemInstance[];
  nets: SystemNet[];
  problems: SystemProblem[];
}

/** Loads an item's design (the knowledge base path in `Zhinu_Item`); undefined when it isn't there. */
export type ResolveItem = (item: string) => Project | undefined;

const join = (path: string, ref: string) => (path ? `${path}/${ref}` : ref);
const POWER_NAMES = /^(GND|AGND|DGND|PGND|GNDA|GNDD|VSS|0V|EARTH|CHASSIS)$/i;

/**
 * The netlist of a system: every block's own netlist joined through its
 * connector pins (recursively, for blocks that are systems themselves).
 */
export function systemNetlist(system: Project, resolve: ResolveItem, opts: SystemOptions = {}): SystemNetlist {
  const { instances, nets, problems } = buildSystem(system, resolve, opts);
  return { instances, nets, problems };
}

interface BuiltSystem extends SystemNetlist {
  /** Every design instance's own nets, by instance path. */
  designNets: Map<string, Net[]>;
  /** Groups of "path|net" keys joined into one net across the system (keys "path|pin:J1.3" are connector pins with no board net). */
  groups: string[][];
}

/** `item`: the system's own folder; `canonical`: one name for a block's cell however it is linked (id or folder path). */
export interface SystemOptions {
  item?: string;
  canonical?: (item: string) => string;
}

function buildSystem(system: Project, resolve: ResolveItem, opts: SystemOptions): BuiltSystem {
  const designNets = new Map<string, Net[]>();
  const instances: SystemInstance[] = [];
  const problems: SystemProblem[] = [];
  const parent = new Map<string, string>();
  const find = (a: string): string => {
    let r = a;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(a, r);
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a), rb = find(b);
    if (!parent.has(ra)) parent.set(ra, ra);
    if (ra !== rb) parent.set(ra, rb);
  };
  const touch = (k: string) => {
    if (!parent.has(k)) parent.set(k, k);
  };
  const memberOf = new Map<string, SystemNetMember>();
  const pinsAt = new Map<string, SystemNetPin[]>();
  const powerOf = new Map<string, boolean>();

  const visit = (project: Project, path: string, item: string, stack: string[], block?: string) => {
    instances.push({ path, item, name: project.name, ...(block ? { block } : {}) });
    const nl = computeNetlist(project);
    designNets.set(path, nl.nets);
    const blocks = systemBlocks(project);
    // Connector pins joined by a line they can't share (D0508: different widths, or a single contact on the line).
    for (const b of bundleProblems(project)) problems.push({ severity: "error", code: "bundle-width", path, message: `${project.name}: ${b.message}` });
    // This design's nets: each one a member.
    const pinNet = new Map<string, string>();
    for (const n of nl.nets) {
      const key = `${path}|${n.name}`;
      if (!n.name.startsWith("unconnected-")) {
        touch(key);
        memberOf.set(key, { path, item, net: n.name });
        powerOf.set(key, n.power);
      }
      for (const node of n.nodes) pinNet.set(`${node.ref}.${node.pin}`, n.name);
    }
    // Each block: its pins join this design's nets to the block's own board nets.
    for (const b0 of blocks) {
      // A block names its cell by id (Qixi Q0007) or, before that, by folder: one name for both (the host's `canonical`).
      const b = opts.canonical ? { ...b0, item: opts.canonical(b0.item) } : b0;
      const sub = join(path, b.ref);
      if (stack.includes(b.item)) {
        problems.push({ severity: "error", code: "item-cycle", path: sub, message: `${b.ref} places ${b.item}, which contains this design: a cycle` });
        continue;
      }
      const child = resolve(b.item);
      if (!child) {
        problems.push({ severity: "error", code: "item-missing", path: sub, message: `${b.ref}: no design at ${b.item}` });
        continue;
      }
      const iface = boardInterface(child);
      if (b.interfaceHash && b.interfaceHash !== iface.hash) {
        problems.push({ severity: "warn", code: "block-stale", path: sub, message: `${b.ref} (${child.name}): the board's connectors changed since the block was made; update the block` });
      }
      const boardPins = new Map(iface.connectors.flatMap((c) => c.pins.map((p) => [p.number, p] as const)));
      for (const pin of b.pins) {
        const bp = boardPins.get(pin);
        if (!bp) {
          problems.push({ severity: "error", code: "pin-not-on-board", path: sub, message: `${b.ref} pin ${pin}: ${child.name} has no such connector pin` });
          continue;
        }
        const outer = pinNet.get(`${b.ref}.${pin}`);
        const inner = bp.net ? `${sub}|${bp.net}` : `${sub}|pin:${pin}`;
        touch(inner);
        if (bp.net) memberOf.set(inner, { path: sub, item: b.item, net: bp.net });
        pinsAt.set(inner, [...(pinsAt.get(inner) ?? []), { path: sub, item: b.item, pin }]);
        if (outer && !outer.startsWith("unconnected-")) union(`${path}|${outer}`, inner);
        else if (bp.net && !boardPins.get(pin)?.pinName.match(/^(NC|N\.C\.)$/i)) {
          problems.push({ severity: "info", code: "unconnected-interface", path: sub, message: `${b.ref} pin ${pin} (${bp.net}) isn't connected in ${project.name}` });
        }
      }
      for (const p of boardPins.keys()) {
        if (!b.pins.includes(p)) problems.push({ severity: "warn", code: "pin-not-on-block", path: sub, message: `${b.ref}: ${child.name} has connector pin ${p}, but the block doesn't; update the block` });
      }
      visit(child, sub, b.item, [...stack, b.item], b.ref);
    }
  };
  visit(system, "", opts.item ?? "", opts.item ? [opts.item] : []);
  for (const i of instances) if (i.path) i.parent = i.path.includes("/") ? i.path.slice(0, i.path.lastIndexOf("/")) : "";

  const groups = new Map<string, string[]>();
  for (const k of parent.keys()) {
    const r = find(k);
    groups.set(r, [...(groups.get(r) ?? []), k]);
  }
  const depth = (p: string) => (p ? p.split("/").length : 0);
  const nets: SystemNet[] = [];
  for (const keys of groups.values()) {
    // Auto-named nets ("Net-(A1-GND)") join boards but aren't worth naming when the net has a real name somewhere.
    const all = keys.flatMap((k) => (memberOf.has(k) ? [memberOf.get(k)!] : []));
    const named = all.filter((m) => !m.net.startsWith("Net-("));
    const members = (named.length ? named : all).sort((a, b) => depth(a.path) - depth(b.path) || natural(a.path, b.path) || natural(a.net, b.net));
    const pins = keys.flatMap((k) => pinsAt.get(k) ?? []).sort((a, b) => natural(a.path, b.path) || natural(a.pin, b.pin));
    if (!pins.length) continue; // stays inside one board: not a system net
    const name = members.map((m) => `${m.path || "system"}:${m.net}`).join(" = ") || `(${pins.map((p) => `${p.path}:${p.pin}`).join(", ")})`;
    nets.push({ name, members, pins });
    // Two different power nets joined (GND to +5V) is almost always a mistake.
    const power = [...new Set(keys.filter((k) => powerOf.get(k) && memberOf.has(k)).map((k) => memberOf.get(k)!.net.replace(/^\//, "")))];
    const grounds = power.filter((n) => POWER_NAMES.test(n));
    if (power.length > 1 && grounds.length > 0 && grounds.length < power.length) {
      problems.push({ severity: "error", code: "power-conflict", path: pins[0]!.path, message: `${power.join(" and ")} are joined through ${pins.map((p) => `${p.path}:${p.pin}`).join(", ")}` });
    } else if (power.length > 1 && !grounds.length) {
      problems.push({ severity: "info", code: "power-conflict", path: pins[0]!.path, message: `power nets ${power.join(" and ")} are joined (check they're meant to be the same rail)` });
    }
  }
  nets.sort((a, b) => natural(a.name, b.name));
  return { instances, nets, problems, designNets, groups: [...groups.values()] };
}

/**
 * What's on the other end: the system nets touching a board net or a
 * connector pin of one instance ("A1", "VBAT" or "J1.3").
 */
export function otherEnd(sn: SystemNetlist, path: string, what: string): SystemNet[] {
  return sn.nets.filter((n) => n.members.some((m) => m.path === path && (m.net === what || m.net === `/${what}`)) || n.pins.some((p) => p.path === path && p.pin === what));
}

/** Wording (D0154): a block reads "A3 (Power board)" in texts and "A3 · Power board" in chips and titles; the ref is a reference designator, the board its design's name. */
export const blockText = (ref: string, board: string) => (board && board !== ref ? `${ref} (${board})` : ref);
export const blockTitle = (ref: string, board: string) => (board && board !== ref ? `${ref} · ${board}` : ref);

/** A readable system netlist for people and agents. */
export function describeSystem(sn: SystemNetlist): string {
  const lines: string[] = [];
  const inst = (p: string) => sn.instances.find((i) => i.path === p);
  lines.push(`${sn.instances.length} design(s): ${sn.instances.map((i) => `${i.path || "system"} = ${i.name}${i.item ? ` (${i.item})` : ""}`).join("; ")}`);
  lines.push(`${sn.nets.length} net(s) crossing boards:`);
  for (const n of sn.nets) {
    const via = n.pins.map((p) => `${blockText(p.path, inst(p.path)?.name ?? "")} ${p.pin}`).join(", ");
    lines.push(`  ${n.members.map((m) => `${m.path ? blockText(m.path, inst(m.path)?.name ?? "") : (inst("")?.name ?? "system")} ${m.net}`).join(" = ") || "(no named net)"}  via ${via}`);
  }
  if (sn.problems.length) {
    lines.push(`${sn.problems.length} problem(s):`);
    for (const p of sn.problems) lines.push(`  ${p.severity}: ${p.message}`);
  }
  return lines.join("\n");
}

/** A net of one design instance, or several joined across boards; its nodes carry the instance path ("A2:U9"). */
export interface CrossNet extends Net {
  members: { path: string; net: string }[];
}

/** "A2:U9": a part, pin or net of a board inside the system; plain names mean the design being looked from. */
export const qualify = (path: string, ref: string) => (path ? `${path}:${ref}` : ref);

/** Every net of every instance, with the ones joined across boards merged: what a trace across the system walks (D0120). */
export function crossBoardNets(system: Project, resolve: ResolveItem, opts: SystemOptions = {}): { netlist: SystemNetlist; nets: CrossNet[] } {
  const built = buildSystem(system, resolve, opts);
  const blockRefs = new Map<string, Set<string>>();
  const blocksAt = (path: string) => {
    let s = blockRefs.get(path);
    if (!s) {
      const proj = path === "" ? system : resolve(built.instances.find((i) => i.path === path)?.item ?? "");
      s = new Set(proj ? systemBlocks(proj).map((b) => b.ref) : []);
      blockRefs.set(path, s);
    }
    return s;
  };
  const byKey = new Map<string, { path: string; net: Net }>();
  for (const [path, nets] of built.designNets) for (const n of nets) if (!n.name.startsWith("unconnected-")) byKey.set(`${path}|${n.name}`, { path, net: n });
  const used = new Set<string>();
  const out: CrossNet[] = [];
  const make = (keys: string[]): CrossNet | undefined => {
    const parts = keys.flatMap((k) => (byKey.has(k) ? [byKey.get(k)!] : []));
    if (!parts.length) return undefined;
    for (const k of keys) used.add(k);
    const members = parts.map((x) => ({ path: x.path, net: x.net.name })).sort((a, b) => a.path.split("/").length - b.path.split("/").length || natural(a.path, b.path) || natural(a.net, b.net));
    const nodes = parts.flatMap((x) => x.net.nodes.filter((nd) => !blocksAt(x.path).has(nd.ref)).map((nd) => ({ ...nd, ref: qualify(x.path, nd.ref) })));
    return { name: members.map((m) => qualify(m.path, m.net)).join(" = "), nodes, power: parts.some((x) => x.net.power), members };
  };
  for (const g of built.groups) {
    const n = make(g);
    if (n) out.push(n);
  }
  for (const k of byKey.keys()) if (!used.has(k)) out.push(make([k])!);
  return { netlist: { instances: built.instances, nets: built.nets, problems: built.problems }, nets: out };
}

export interface SystemTraceResult extends TraceResult {
  /** For each net step, the board nets it is made of (several when it crosses a connector). */
  crossings: { name: string; members: { path: string; net: string }[] }[];
}

/**
 * Trace a signal path across boards: the same search as `tracePath`, over the
 * nets of the whole system, so it continues through connectors, cables and the
 * system sheet. Endpoints are "A2:U9", "A2:U9.1" or "A2:VIN" (instance path,
 * colon, point); `from` and `to` as given are already qualified.
 */
export function traceAcrossBoards(nets: CrossNet[], from: string, to: string, opts: TraceOptions = {}): SystemTraceResult | undefined {
  const lookup = new Map<string, CrossNet>();
  for (const n of nets) for (const m of n.members) lookup.set(qualify(m.path, m.net), n);
  const netEnd = (s: string) => lookup.get(s)?.name ?? lookup.get(s.replace(/:(?!\/)/, ":/"))?.name ?? (s.includes(":") ? undefined : lookup.get(`/${s}`)?.name) ?? s;
  const r = tracePath(nets, netEnd(from), netEnd(to), opts);
  if (!r) return undefined;
  const byName = new Map(nets.map((n) => [n.name, n]));
  return { ...r, crossings: r.steps.flatMap((s) => (s.kind === "net" && byName.has(s.name) ? [{ name: s.name, members: byName.get(s.name)!.members }] : [])) };
}

/** The instance paths where an item is placed in a system ("A2", "A1/A3"). */
export const instancePaths = (sn: SystemNetlist, item: string): string[] => sn.instances.filter((i) => i.path && i.item === item).map((i) => i.path);
