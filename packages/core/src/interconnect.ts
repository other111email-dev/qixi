/**
 * The interconnect table (D0126): for each board its connectors, what each one
 * connects to (mated, or through a cable), and pin by pin the net name on
 * each side. Derived from the system netlist, never stored: the schematics and
 * the system wiring stay the one source of truth. Plain code, no AI (D0009).
 *
 * Name match grades (how two net names for the same node compare):
 * - exact: identical (a leading "/" ignored);
 * - similar: equal once case, separators (`. _ - space`), the sheet path before
 *   the last "/", a leading "+" and "3V3"-style decimals are normalised, so
 *   vdd3.3 ≈ vdd3_3 ≈ VDD_3V3 ≈ +3V3 ≈ 3.3V is judged on the digits and letters only;
 * - different: anything else (CAN_TX vs C3_net5);
 * - unnamed: a side has no name of its own (auto names `Net-(…)`, `unconnected-…`, empty).
 */
import { computeNetlist } from "./connectivity.ts";
import { blockText, blockTitle, boardInterface, blockFields, isCableDesign, systemBlocks, type SystemNetlist, type SystemProblem } from "./system.ts";
import type { Interconnect } from "./interconnect-model.ts";
import type { Project } from "./model.ts";

export type NameMatch = "exact" | "similar" | "different" | "unnamed";

const unnamed = (n: string) => !n.trim() || /^(\/)?(Net-\(|unconnected-)/i.test(n.trim());
const lastSeg = (n: string) => n.replace(/^\//, "").split("/").pop() ?? n;
export const normaliseNetName = (n: string): string =>
  lastSeg(n).toLowerCase().replace(/(\d)v(\d)/g, "$1.$2").replace(/^\+/, "").replace(/(\d)v$/, "$1").replace(/[^a-z0-9]/g, "");

export function gradeNames(a: string, b: string): NameMatch {
  if (unnamed(a) || unnamed(b)) return "unnamed";
  if (a.replace(/^\//, "") === b.replace(/^\//, "")) return "exact";
  return normaliseNetName(a) === normaliseNetName(b) ? "similar" : "different";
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

export type CableSource = "purchased" | "in-house" | "";
/** Cable metadata fields on the cable's block symbol (edited like any field). */
/** The cable fields on its part (D0126); `stock` (Qixi Q0025, batch 33 n2): a bought cable's stock lengths ("150, 300, 500 mm"), read by Niulang's length proposal. */
export const CABLE_FIELDS = { partNumber: "Cable_PartNumber", description: "Cable_Description", source: "Cable_Source", type: "Cable_Type", length: "Cable_Length", gauge: "Cable_Gauge", stock: "Cable_Stock_Lengths" } as const;

export interface CableInfo {
  /** Block designator on the system ("W1"). */
  ref: string;
  uuid: string;
  name: string;
  item: string;
  partNumber: string;
  /** What it is: "power, 2-pin, 300 mm". */
  description: string;
  source: CableSource;
  /** ribbon, power, coax, … (free text). */
  type: string;
  length: string;
  gauge: string;
  /** Conductors that carry a connection through this cable (derived). */
  conductors: number;
}

export interface IcEnd {
  ref: string;
  board: string;
  item: string;
  connector: string;
  /** Pins on that connector (all of them, wired or not). */
  pinCount: number;
}

export interface IcPin {
  key: string;
  hash: string;
  nearPin: string;
  nearNet: string;
  /** Through a cable: "W1 J1.2 → J2.6". */
  conductor: string;
  farPin: string;
  farNet: string;
  match: NameMatch;
}

export interface Connection {
  key: string;
  hash: string;
  near: IcEnd;
  far: IcEnd;
  /** Cable refs between the boards, in order found ([] = mated: plugged straight into each other). */
  via: string[];
  pins: IcPin[];
}

export interface InterconnectTable {
  /** One table per cable: its conductors against the boards' headers at each end (Y cables, splices, conductors not reaching every end). */
  cableTables: CableTable[];
  boards: { ref: string; name: string; item: string; uuid: string }[];
  cables: CableInfo[];
  connections: Connection[];
}

/** What the Connection column says: the cable refs ("W1", "W1 + W3"), or "Mated" when two connectors plug straight into each other. */
export const MATED = "Mated";
export const MATED_TITLE = "Mated: plugged straight into each other (a card in a slot, a mezzanine, board-to-board connectors). A mated connection has no designator; its connector pair names it.";
export const connectionText = (c: Pick<Connection, "via">) => (c.via.length ? c.via.join(" + ") : MATED);
/** One connection in a sentence: "A1 (Main) J3 ↔ A2 (Power) P1, mated" or "… through W1". */
export const describeConnection = (c: Connection) => `${blockText(c.near.ref, c.near.board)} ${c.near.connector} ↔ ${blockText(c.far.ref, c.far.board)} ${c.far.connector}, ${c.via.length ? `through ${c.via.join(" + ")}` : "mated"}`;

const connOf = (pin: string) => pin.slice(0, pin.lastIndexOf("."));
const numOf = (pin: string) => pin.slice(pin.lastIndexOf(".") + 1);
const nat = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/**
 * The table for the open system, from what is drawn at the system level and the designs of its blocks (`resolve`, like `systemNetlist`).
 *
 * Links come only from the system sheet's own nets (wires, labels, bus members between block pins) and,
 * through a cable, from that cable's own conductors (its design's net between its ends), one hop at a
 * time. A board's internal nets never make a link: GND on eight pins of A1's DB25 and on its JP1 meets
 * A2 only through the pins that were drawn, so JP1 gets no row (D0126, amended by D0154). The joined
 * system nets (`_sn`) stay for tracing, other-end and the problem checks.
 */
export function interconnectTable(system: Project, _sn: SystemNetlist, resolve: (item: string) => Project | undefined): InterconnectTable {
  const blocks = systemBlocks(system);
  const fields = blockFields(system);
  const byRef = new Map(blocks.map((b) => [b.ref, b]));
  const board = new Map<string, { net: Map<string, string>; counts: Map<string, number>; cable: boolean; name: string }>();
  for (const b of blocks) {
    const p = resolve(b.item);
    if (!p) continue;
    const net = new Map<string, string>(), counts = new Map<string, number>();
    for (const c of boardInterface(p).connectors) {
      counts.set(c.ref, c.pins.length);
      for (const pin of c.pins) net.set(pin.number, pin.net);
    }
    const f = fields.get(b.uuid) ?? {};
    board.set(b.ref, { net, counts, cable: !!(f[CABLE_FIELDS.type] || f[CABLE_FIELDS.partNumber] || f[CABLE_FIELDS.description]) || isCableDesign(p), name: p.name });
  }
  const isCable = (ref: string) => board.get(ref)?.cable ?? false;
  // Block pins ("A1|J1.3") joined by the system sheet's nets and by cable conductors only.
  const parent = new Map<string, string>();
  const find = (a: string): string => {
    let r = a;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(a, r);
    return r;
  };
  const add = (k: string) => (parent.has(k) ? k : (parent.set(k, k), k));
  const union = (a: string, b: string) => {
    const ra = find(add(a)), rb = find(add(b));
    if (ra !== rb) parent.set(ra, rb);
  };
  const pinKey = (ref: string, pin: string) => `${ref}|${pin}`;
  for (const n of computeNetlist(system).nets) {
    const nodes = n.nodes.filter((x) => board.has(x.ref)).map((x) => add(pinKey(x.ref, x.pin)));
    for (let i = 1; i < nodes.length; i++) union(nodes[0]!, nodes[i]!);
  }
  for (const [ref, b] of board) {
    if (!b.cable) continue;
    const byConductor = new Map<string, string>();
    for (const [pin, net] of b.net) {
      if (!net || !parent.has(pinKey(ref, pin))) continue; // a conductor end wired to nothing joins nothing
      const first = byConductor.get(net);
      if (first) union(first, pinKey(ref, pin));
      else byConductor.set(net, pinKey(ref, pin));
    }
  }
  const groups = new Map<string, { path: string; pin: string }[]>();
  for (const k of parent.keys()) {
    const r = find(k), bar = k.indexOf("|");
    (groups.get(r) ?? groups.set(r, []).get(r)!).push({ path: k.slice(0, bar), pin: k.slice(bar + 1) });
  }
  const conns = new Map<string, Connection>();
  const cableUse = new Map<string, Set<string>>();
  for (const group of groups.values()) {
    const ends = group.filter((p) => !isCable(p.path)).sort((a, b) => nat(a.path, b.path) || nat(a.pin, b.pin));
    const cablePins = group.filter((p) => isCable(p.path)).sort((a, b) => nat(a.path, b.path) || nat(a.pin, b.pin));
    const via = [...new Set(cablePins.map((p) => p.path))].sort(nat);
    const conductor = cablePins.map((p) => `${p.path} ${p.pin}`).join(" → ");
    // One row per near pin and far connector: far pins tied together there share the row ("5, 6"), so row keys stay unique.
    for (const a of ends) {
      const ac = connOf(a.pin);
      const far = new Map<string, typeof ends>();
      for (const b of ends) {
        if (b.path === a.path || nat(b.path, a.path) < 0) continue; // each pair once, the lower block near
        const k = `${b.path}.${connOf(b.pin)}`;
        (far.get(k) ?? far.set(k, []).get(k)!).push(b);
      }
      for (const bs of far.values()) {
        const b0 = bs[0]!, bc = connOf(b0.pin);
        const base = `${a.path}.${ac}>${b0.path}.${bc}`;
        const key = via.length ? `${base}~${via.join("+")}` : base;
        const end = (path: string, c: string): IcEnd => ({ ref: path, board: board.get(path)!.name, item: byRef.get(path)!.item, connector: c, pinCount: board.get(path)!.counts.get(c) ?? 0 });
        let conn = conns.get(key);
        if (!conn) conns.set(key, (conn = { key, hash: "", near: end(a.path, ac), far: end(b0.path, bc), via, pins: [] }));
        const nearNet = board.get(a.path)!.net.get(a.pin) ?? "";
        const farNet = [...new Set(bs.map((b) => board.get(b.path)!.net.get(b.pin) ?? ""))].join(", ");
        const row = { nearPin: numOf(a.pin), nearNet, conductor, farPin: bs.map((b) => numOf(b.pin)).join(", "), farNet };
        conn.pins.push({ key: `${key}#${row.nearPin}`, hash: fnv(`${row.nearPin}|${nearNet}|${conductor}|${row.farPin}|${farNet}`), ...row, match: gradeNames(nearNet, farNet) });
        for (const v of via) (cableUse.get(v) ?? cableUse.set(v, new Set()).get(v)!).add(`${key}#${row.nearPin}`);
      }
    }
  }
  const connections = [...conns.values()].sort((x, y) => nat(x.near.ref, y.near.ref) || nat(x.near.connector, y.near.connector) || nat(x.far.ref, y.far.ref));
  for (const c of connections) {
    c.pins.sort((x, y) => nat(x.nearPin, y.nearPin));
    c.hash = fnv(c.pins.map((p) => p.hash).join(";") + c.via.join(","));
  }
  const cables: CableInfo[] = blocks.filter((b) => isCable(b.ref)).map((b) => {
    const f = fields.get(b.uuid) ?? {};
    const src = (f[CABLE_FIELDS.source] ?? "").trim().toLowerCase();
    return { ref: b.ref, uuid: b.uuid, name: board.get(b.ref)!.name, item: b.item, partNumber: f[CABLE_FIELDS.partNumber] ?? "", description: f[CABLE_FIELDS.description] ?? "", source: src === "purchased" || src === "in-house" ? src : "", type: f[CABLE_FIELDS.type] ?? "", length: f[CABLE_FIELDS.length] ?? "", gauge: f[CABLE_FIELDS.gauge] ?? "", conductors: cableUse.get(b.ref)?.size ?? 0 };
  });
  const cableTables = cablePinTables(system, resolve, cables, board);
  return { cableTables, boards: blocks.filter((b) => !isCable(b.ref)).map((b) => ({ ref: b.ref, name: board.get(b.ref)?.name ?? b.item, item: b.item, uuid: b.uuid })), cables, connections };
}

export interface CableEndCell {
  /** The cable's connector ("J1") and the pins of this conductor on it. */
  pins: string[];
  /** The boards' headers wired to those pins ("A1 J4"), their pins and the net names there. */
  mates: string[];
  /** The same headers split (D0154): block refs ("A1"), board names ("Main") and connectors ("J4"), in the order of `mates`. */
  refs: string[];
  boards: string[];
  headers: string[];
  matePins: string[];
  nets: string[];
}
export interface CableTable {
  cable: CableInfo;
  /** One column group per end: the cable's connector, its pin count, and what it mates with (the headers' pin counts in `mates` order). */
  ends: { connector: string; pinCount: number; mates: string[]; matePinCounts: number[]; cableMates?: string[]; cableMatePinCounts?: number[] }[];
  /** One row per conductor (a cable-internal net; a pin on no net is a stub). A conductor that doesn't reach an end has an empty cell there. */
  rows: { conductor: string; cells: CableEndCell[] }[];
}

/**
 * The per-cable pin tables: each conductor (the cable design's net, so splices
 * and Y cables fall out of its own wiring) against the boards' connector pins
 * wired to its pins on the system sheet.
 */
function cablePinTables(system: Project, resolve: (item: string) => Project | undefined, cables: CableInfo[], board: Map<string, { net: Map<string, string>; counts: Map<string, number>; name: string }>): CableTable[] {
  if (!cables.length) return [];
  const sysNets = computeNetlist(system).nets;
  const cableRefs = new Set(cables.map((c) => c.ref));
  const netOfPin = new Map<string, (typeof sysNets)[number]>(); // "W1.J1.2" → system-sheet net
  for (const n of sysNets) for (const x of n.nodes) netOfPin.set(`${x.ref}.${x.pin}`, n);
  const boardNet = (ref: string, pin: string) => board.get(ref)?.net.get(pin) ?? "";
  // Each cable's connectors' pin counts, for a cable plugged into another cable (W1.J2 → W2.J1; batch 32 review, Y finding 7).
  const cableCounts = new Map<string, Map<string, number>>();
  for (const cb of cables) {
    const q = resolve(cb.item);
    cableCounts.set(cb.ref, new Map((q ? boardInterface(q).connectors : []).map((c) => [c.ref, c.pins.length])));
  }
  return cables.map((cable) => {
    const p = resolve(cable.item);
    const iface = p ? boardInterface(p) : undefined;
    const conns = iface?.connectors ?? [];
    const byConductor = new Map<string, { connector: string; pin: string; sysPin: string }[]>();
    for (const c of conns) for (const pin of c.pins) {
      const internal = pin.net && !/^Net-\(/.test(pin.net) ? pin.net : "";
      const key = internal || `${c.ref}.${pin.pin}`;
      (byConductor.get(key) ?? byConductor.set(key, []).get(key)!).push({ connector: c.ref, pin: pin.pin, sysPin: pin.number });
    }
    const mates = new Map<string, Set<string>>(conns.map((c) => [c.ref, new Set<string>()]));
    const cableMates = new Map<string, Set<string>>(conns.map((c) => [c.ref, new Set<string>()]));
    const rows = [...byConductor.entries()].sort((a, b) => nat(a[0], b[0])).map(([name, pins]) => {
      const cells: CableEndCell[] = conns.map((c) => {
        const mine = pins.filter((x) => x.connector === c.ref);
        const mate: { header: string; pin: string; net: string }[] = [];
        for (const m of mine) {
          const sn = netOfPin.get(`${cable.ref}.${m.sysPin}`);
          for (const node of sn?.nodes ?? []) {
            if (node.ref !== cable.ref && cableRefs.has(node.ref)) cableMates.get(c.ref)!.add(`${node.ref} ${node.pin.slice(0, node.pin.lastIndexOf("."))}`);
            if (node.ref === cable.ref || cableRefs.has(node.ref) || !board.has(node.ref)) continue;
            const header = `${node.ref} ${node.pin.slice(0, node.pin.lastIndexOf("."))}`;
            mate.push({ header, pin: node.pin.slice(node.pin.lastIndexOf(".") + 1), net: boardNet(node.ref, node.pin) });
            mates.get(c.ref)!.add(header);
          }
        }
        const headers = [...new Set(mate.map((x) => x.header))];
        const split = headers.map((h) => h.split(" ") as [string, string]);
        return { pins: mine.map((x) => x.pin), mates: headers, refs: split.map((x) => x[0]), boards: split.map((x) => board.get(x[0])?.name ?? ""), headers: split.map((x) => x[1]), matePins: mate.map((x) => x.pin), nets: [...new Set(mate.map((x) => x.net).filter(Boolean))] };
      });
      return { conductor: name.includes(".") && pins.length === 1 ? `${pins[0]!.connector}.${pins[0]!.pin}` : name, cells };
    });
    const count = (header: string) => { const [ref, conn] = header.split(" ") as [string, string]; return board.get(ref)?.counts.get(conn) ?? 0; };
    const cableCount = (header: string) => { const [ref, conn] = header.split(" ") as [string, string]; return cableCounts.get(ref)?.get(conn) ?? 0; };
    return {
      cable,
      ends: conns.map((c) => {
        const m = [...mates.get(c.ref)!].sort(nat), cm = [...cableMates.get(c.ref)!].sort(nat);
        return { connector: c.ref, pinCount: c.pins.length, mates: m, matePinCounts: m.map(count), ...(cm.length ? { cableMates: cm, cableMatePinCounts: cm.map(cableCount) } : {}) };
      }),
      rows,
    };
  });
}

/** A connection seen from the other end (for the table of the far board). The key and hashes stay the same. */
export const flip = (c: Connection): Connection => ({ ...c, near: c.far, far: c.near, pins: c.pins.map((p) => ({ ...p, nearPin: p.farPin, nearNet: p.farNet, farPin: p.nearPin, farNet: p.nearNet })) });

/** The connections going out of one board (by block ref), each seen from that board. */
export const connectionsOf = (t: InterconnectTable, ref: string): Connection[] => t.connections.flatMap((c) => (c.near.ref === ref ? [c] : c.far.ref === ref ? [flip(c)] : []));

export type PivotBy = "board" | "cable" | "net";
export interface PivotGroup { label: string; connections: Connection[]; pins?: IcPin[] }
/** The table grouped like a pivot: by board (every connection of each), by cable (what each carries) or by net name. */
export function pivot(t: InterconnectTable, by: PivotBy): PivotGroup[] {
  if (by === "board") return t.boards.map((b) => ({ label: blockTitle(b.ref, b.name), connections: connectionsOf(t, b.ref) })).filter((g) => g.connections.length);
  if (by === "cable") {
    const direct = t.connections.filter((c) => !c.via.length);
    return [...t.cables.map((cb) => ({ label: `${cb.ref} ${cb.partNumber || cb.name}`, connections: t.connections.filter((c) => c.via.includes(cb.ref)) })).filter((g) => g.connections.length), ...(direct.length ? [{ label: "Mated directly", connections: direct }] : [])];
  }
  const groups = new Map<string, PivotGroup>();
  for (const c of t.connections) for (const p of c.pins) {
    const name = p.nearNet || p.farNet || "(unnamed)";
    const g = groups.get(name) ?? { label: name, connections: [], pins: [] };
    if (!g.connections.includes(c)) g.connections.push(c);
    g.pins!.push(p);
    groups.set(name, g);
  }
  return [...groups.values()].sort((a, b) => nat(a.label, b.label));
}

// ---------- Checks as problems (Release check, ERC-like) ----------

/** Name mismatches and pin-count mismatches as warnings, each with a "rename to match" suggestion (a suggestion for a proposal, never applied by itself). */
export function interconnectProblems(t: InterconnectTable): SystemProblem[] {
  const out: SystemProblem[] = [];
  for (const c of t.connections) {
    const where = `${blockText(c.near.ref, c.near.board)} ${c.near.connector} ↔ ${blockText(c.far.ref, c.far.board)} ${c.far.connector}`;
    // Mated connectors are compared with each other. Through a cable, each board's connector is compared with the cable end
    // it plugs into (below), never with the board at the far end: a Y cable's 8-pin trunk feeds a 2-pin and a 6-pin branch
    // (batch 32 g5: "8 pins vs 2" on a correct Y harness).
    if (!c.via.length && c.near.pinCount !== c.far.pinCount) out.push({ severity: "warn", code: "pin-count-mismatch", path: c.near.ref, message: `${where}: ${c.near.connector} has ${c.near.pinCount} pins, ${c.far.connector} has ${c.far.pinCount}` });
    for (const p of c.pins) {
      if (p.match !== "different" && p.match !== "unnamed") continue;
      const want = p.nearNet && !unnamed(p.nearNet) ? p.nearNet : p.farNet;
      const rename = !unnamed(p.nearNet) && !unnamed(p.farNet) ? `${c.far.board}: ${p.farNet} → ${p.nearNet}` : unnamed(p.nearNet) ? `${c.near.board}: name the net on ${c.near.connector}.${p.nearPin} ${want}` : `${c.far.board}: name the net on ${c.far.connector}.${p.farPin} ${want}`;
      out.push({ severity: "warn", code: "name-mismatch", path: c.near.ref, message: `${where} pin ${p.nearPin}→${p.farPin}: "${p.nearNet || "(unnamed)"}" vs "${p.farNet || "(unnamed)"}" (${p.match}). Suggest renaming: ${rename}` });
    }
  }
  for (const ct of t.cableTables) for (const end of ct.ends) end.mates.forEach((header, i) => {
    const n = end.matePinCounts[i] ?? 0;
    if (!n || n === end.pinCount) return;
    const [ref, conn] = header.split(" ") as [string, string];
    const name = t.boards.find((b) => b.ref === ref)?.name ?? "";
    out.push({ severity: "warn", code: "pin-count-mismatch", path: ref, message: `${blockText(ref, name)} ${conn} ↔ ${blockText(ct.cable.ref, ct.cable.name)} ${end.connector}: ${conn} has ${n} pins, ${ct.cable.ref}'s ${end.connector} has ${end.pinCount}` });
  });
  // A cable plugged into another cable: their two ends compared, each pair once.
  const seen = new Set<string>();
  for (const ct of t.cableTables) for (const end of ct.ends) (end.cableMates ?? []).forEach((header, i) => {
    const n = end.cableMatePinCounts?.[i] ?? 0;
    const pair = [`${ct.cable.ref} ${end.connector}`, header].sort(nat).join(" ↔ ");
    if (!n || n === end.pinCount || seen.has(pair)) return;
    seen.add(pair);
    const [ref, conn] = header.split(" ") as [string, string];
    const other = t.cables.find((c) => c.ref === ref);
    out.push({ severity: "warn", code: "pin-count-mismatch", path: ct.cable.ref, message: `${blockText(ct.cable.ref, ct.cable.name)} ${end.connector} ↔ ${blockText(ref, other?.name ?? "")} ${conn}: ${ct.cable.ref}'s ${end.connector} has ${end.pinCount} pins, ${ref}'s ${conn} has ${n}` });
  });
  return out;
}

// ---------- Verification (D0016) ----------

export type RowState = { level: "unverified" | "verified" | "disputed"; by?: string; at?: string; note?: string; reset?: string };

/** A row's verification, sticking to its content: a check made on different content has no effect and says why. */
export function rowState(ic: Interconnect | undefined, key: string, hash: string): RowState {
  const c = ic?.checks[key];
  if (!c) return { level: "unverified" };
  if (c.hash !== hash) return { level: "unverified", reset: `changed since ${c.level} by ${c.by} on ${c.at.slice(0, 10)}` };
  return { level: c.level, by: c.by, at: c.at, ...(c.note ? { note: c.note } : {}) };
}

export interface Progress { total: number; verified: number; disputed: number; unverified: number }
export function progress(t: InterconnectTable, ic: Interconnect | undefined): Progress {
  let verified = 0, disputed = 0, total = 0;
  for (const c of t.connections) for (const p of c.pins) {
    total++;
    const s = rowState(ic, p.key, p.hash).level;
    if (s === "verified") verified++;
    else if (s === "disputed") disputed++;
  }
  return { total, verified, disputed, unverified: total - verified - disputed };
}

/** The first row after `afterKey` (wrapping) that nobody verified: the quick review flow. */
export function nextUnverified(t: InterconnectTable, ic: Interconnect | undefined, afterKey?: string): IcPin | undefined {
  const rows = t.connections.flatMap((c) => c.pins);
  const start = afterKey ? rows.findIndex((r) => r.key === afterKey) + 1 : 0;
  return [...rows.slice(start), ...rows.slice(0, start)].find((r) => rowState(ic, r.key, r.hash).level === "unverified");
}

// ---------- CSV export ----------

/** A CSV cell safe to open in a spreadsheet: quoted, and a leading = + - @ tab or CR is defused with an apostrophe (formula injection). */
export function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function interconnectCsv(t: InterconnectTable, ic?: Interconnect): string {
  const head = ["Ref", "Board", "Connector", "Connection", "Cable part number", "Cable description", "Cable type", "Cable source", "Cable length", "Cable gauge", "Far ref", "Far board", "Far connector", "Pin", "Net", "Conductor", "Far pin", "Far net", "Name match", "Verification"];
  const lines = [head.map(csvCell).join(",")];
  const cab = new Map(t.cables.map((c) => [c.ref, c]));
  for (const c of t.connections) {
    const cb = c.via.map((v) => cab.get(v)).filter((x): x is CableInfo => !!x);
    for (const p of c.pins) {
      const st = rowState(ic, p.key, p.hash);
      lines.push([c.near.ref, c.near.board, c.near.connector, connectionText(c), cb.map((x) => x.partNumber).join("+"), cb.map((x) => x.description).join("+"), cb.map((x) => x.type).join("+"), cb.map((x) => x.source).join("+"), cb.map((x) => x.length).join("+"), cb.map((x) => x.gauge).join("+"), c.far.ref, c.far.board, c.far.connector, p.nearPin, p.nearNet, p.conductor, p.farPin, p.farNet, p.match, st.level].map(csvCell).join(","));
    }
  }
  return `${lines.join("\n")}\n`;
}
