/**
 * System blocks with connector pins (batch 32 g6, D0508; amends D0114): a board or cable on a system sheet is a box
 * with one square per connector, its contacts as the square's members, and each link is one line between two squares
 * (Ben, 2026-12-10: "the wire symbol is small and unintrusive, and the busses also show more simple").
 *
 * - `collapseBlockSymbol`: a block drawn with one pin per contact ("J1.3", D0114) → one connector pin per connector.
 * - `collapseSystemSheets`: the design format v26 → v27 migration. A sheet whose blocks are linked the way
 *   `link_connectors` drew it before (one bus per link, a bus entry, a wire and a member label per contact, member i
 *   of the bus label joining contact i of each end) gets collapsed blocks and one line per link, keeping the bus label,
 *   so every net keeps its name. A sheet with anything else on a contact (a plain wire, a no-connect, a label on the
 *   pin, a link that maps contacts out of order) is left as it is and reported.
 *
 * Portable (D0019).
 */
import { busMembers, isBusName } from "./buses.ts";
import { bundleLines, isBundlePin, placedPinsOf } from "./bundles.ts";
import { onSegment, pointKey } from "./geometry.ts";
import { busEntryEnd } from "./junctions.ts";
import type { Label, LibPin, LibSymbol, Point, Project, SheetDoc, SymbolInstance, Wire } from "./model.ts";

const G = 2.54;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const ITEM = "Zhinu_Item"; // system.ts ITEM_FIELD (not imported: system.ts reads the netlist)
const CONTACT = /^(.+)\.([^.]+)$/;

/**
 * The default fill of a cable's block: the theme's bus colour, light (Ben, 2026-12-10: "cable symbol block can have
 * different color … like maybe same color as wires (not app enforced …)"). A board's block keeps the body colour.
 */
export const CABLE_BLOCK_FILL = "#1f3fbf33";

/**
 * The Fill palette's wire colours (D0508): the light theme's bus and wire colours (render theme.ts), light (alpha 0x33)
 * so pin names stay readable on them. A colour is the symbol's own, the same in both themes (KiCad stores rgba too).
 */
export const FILL_COLOURS = { bus: "#1f3fbf33", wire: "#11811c33" } as const;

/** Is this library symbol a block drawn with one pin per contact ("J1.3"), D0114 before D0508? */
export function isContactBlock(lib: LibSymbol): boolean {
  return lib.pins.length > 0 && lib.pins.every((p) => !isBundlePin(p) && CONTACT.test(p.number));
}

/** A cable's block (its Description says so, or its reference letter is W). */
export const isCableBlock = (lib: LibSymbol) => /^Cable\b/i.test(lib.fields["Description"] ?? "") || (lib.fields["Reference"] ?? "") === "W";

/**
 * One connector pin per connector, its contacts in the block's order as members; the connectors on the side their
 * contacts were, one square a row two grid steps apart, the box narrow (a cable's narrower). Fields and their places
 * are kept; the old per-connector captions (`J1 value`) go, the square's name is the connector.
 */
export function collapseBlockSymbol(lib: LibSymbol, opts: { cable?: boolean } = {}): LibSymbol {
  if (!isContactBlock(lib)) return lib;
  const conns = new Map<string, { members: { number: string; name: string }[]; left: boolean; type: LibPin["type"] }>();
  for (const p of lib.pins) {
    const ref = CONTACT.exec(p.number)![1]!;
    const c = conns.get(ref) ?? conns.set(ref, { members: [], left: Math.round(p.angle) % 360 === 0, type: p.type }).get(ref)!;
    c.members.push({ number: p.number, name: p.name && p.name !== "~" ? p.name : p.number });
  }
  const sorted = [...conns].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  const left = sorted.filter(([, c]) => c.left), right = sorted.filter(([, c]) => !c.left);
  const cable = opts.cable ?? isCableBlock(lib);
  // A cable small (Ben: "the wire symbol is small and unintrusive"), a board a box two rows high at least.
  const rows = Math.max(left.length, right.length, cable ? 1 : 2);
  const w = cable ? 10.16 : 20.32;
  const top = rows * G;
  const pin = (ref: string, c: { members: { number: string; name: string }[]; type: LibPin["type"] }, k: number, onLeft: boolean): LibPin => ({
    number: ref, name: ref, type: c.type, at: { x: r4(onLeft ? -w / 2 : w / 2), y: r4(top - G - 2 * G * k) }, angle: onLeft ? 0 : 180, length: 0,
    hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 1, bodyStyle: 1, members: c.members,
  });
  const pins = [...left.map(([ref, c], k) => pin(ref, c, k, true)), ...right.map(([ref, c], k) => pin(ref, c, k, false))];
  const body = lib.graphics.find((g) => g.kind === "rect");
  const rect = { kind: "rect" as const, a: { x: r4(-w / 2), y: r4(top) }, b: { x: r4(w / 2), y: r4(-top) }, unit: 0, bodyStyle: 1, width: body?.width ?? 0.254, ...(cable ? { fill: "color" as const, fillColor: CABLE_BLOCK_FILL } : { fill: "background" as const }) };
  const { fieldAt: _f, ...rest } = lib;
  return { ...rest, pins, graphics: [rect], pinNumbersHidden: true };
}

interface ContactAt {
  sym: SymbolInstance;
  pin: LibPin;
  at: Point;
  conn: string;
}

/** What the migration did on one sheet, for the design's warnings. */
export interface CollapseReport {
  file: string;
  blocks: string[];
  lines: number;
  /** Why the sheet was left as it is. */
  left?: string;
}

/**
 * Format v26 → v27 (D0508): collapse the system sheets' blocks and their link buses, in place. Returns what happened
 * per sheet with blocks (none when there are none). Idempotent: a collapsed sheet has no contact blocks left.
 */
export function collapseSystemSheets(project: Project): CollapseReport[] {
  const out: CollapseReport[] = [];
  for (const [file, doc] of Object.entries(project.sheets)) {
    const blocks = doc.symbols.filter((s) => s.fields[ITEM] && doc.libSymbols[s.libId] && isContactBlock(doc.libSymbols[s.libId]!));
    if (!blocks.length) continue;
    const r = collapseSheet(doc, blocks);
    if (typeof r === "string") out.push({ file, blocks: blocks.map(refOf), lines: 0, left: r });
    else {
      project.sheets[file] = r.doc;
      out.push({ file, blocks: blocks.map(refOf), lines: r.lines });
    }
  }
  return out;
}

const refOf = (s: SymbolInstance) => s.annotations[0]?.reference ?? s.fields["Reference"] ?? "?";

function collapseSheet(doc: SheetDoc, blocks: SymbolInstance[]): { doc: SheetDoc; lines: number } | string {
  if (blocks.some((b) => b.annotations.length > 1)) return "a block is placed on a sheet used more than once";
  // Every contact, where it is.
  const contacts = new Map<string, ContactAt>();
  const byConn = new Map<string, ContactAt[]>(); // "<uuid>|J1" → contacts in the block's order
  for (const sym of blocks) {
    for (const { pin, at } of placedPinsOf(doc, sym)) {
      const conn = CONTACT.exec(pin.number)![1]!;
      const c = { sym, pin, at, conn };
      if (contacts.has(pointKey(at))) return `two contacts sit on one spot (${refOf(sym)} ${pin.number})`;
      contacts.set(pointKey(at), c);
      byConn.set(`${sym.uuid}|${conn}`, [...(byConn.get(`${sym.uuid}|${conn}`) ?? []), c]);
    }
  }
  const wireEnds = new Map<string, number[]>();
  doc.wires.forEach((w, i) => {
    for (const p of [w.a, w.b]) wireEnds.set(pointKey(p), [...(wireEnds.get(pointKey(p)) ?? []), i]);
  });
  const entryAtEnd = new Map<string, number>();
  doc.busEntries.forEach((e, i) => entryAtEnd.set(pointKey(busEntryEnd(e)), i));
  const labelsAt = new Map<string, number[]>();
  doc.labels.forEach((l, i) => labelsAt.set(pointKey(l.at), [...(labelsAt.get(pointKey(l.at)) ?? []), i]));
  const otherPins = new Set<string>();
  for (const s of doc.symbols) if (!blocks.includes(s)) for (const { at } of placedPinsOf(doc, s)) otherPins.add(pointKey(at));

  // Each linked contact: its wire, the entry at the wire's other end, and the member label there.
  const memberOf = new Map<string, { contact: ContactAt; wire: number; entry: number; label: number }[]>();
  const dropWires = new Set<number>(), dropEntries = new Set<number>(), dropLabels = new Set<number>();
  for (const [k, c] of contacts) {
    const ws = wireEnds.get(k) ?? [];
    if (doc.noConnects.some((n) => pointKey(n) === k) || (labelsAt.get(k) ?? []).length || otherPins.has(k)) return `${refOf(c.sym)} ${c.pin.number} has a label, a no-connect or another pin on it`;
    if (!ws.length) continue;
    if (ws.length > 1) return `${refOf(c.sym)} ${c.pin.number} has more than one wire`;
    const w = doc.wires[ws[0]!]!;
    const far = pointKey(w.a) === k ? w.b : w.a;
    const fk = pointKey(far);
    const e = entryAtEnd.get(fk);
    const ls = (labelsAt.get(fk) ?? []).filter((i) => doc.labels[i]!.kind === "local" && !isBusName(doc.labels[i]!.text));
    if (e === undefined || ls.length !== 1 || (wireEnds.get(fk) ?? []).length !== 1) return `${refOf(c.sym)} ${c.pin.number} is wired to something other than a bus entry with a member label`;
    const name = doc.labels[ls[0]!]!.text;
    memberOf.set(name, [...(memberOf.get(name) ?? []), { contact: c, wire: ws[0]!, entry: e, label: ls[0]! }]);
  }

  // Bus pieces joined to each other.
  const parent = new Map<number, number>();
  const find = (a: number): number => {
    let r = a;
    while ((parent.get(r) ?? r) !== r) r = parent.get(r)!;
    return r;
  };
  doc.buses.forEach((b, i) => {
    parent.set(i, i);
    doc.buses.forEach((c, j) => {
      if (j < i && ([b.a, b.b].some((p) => onSegment(p, c.a, c.b)) || [c.a, c.b].some((p) => onSegment(p, b.a, b.b)))) parent.set(find(i), find(j));
    });
  });
  const busAt = (p: Point) => doc.buses.findIndex((b) => onSegment(p, b.a, b.b));

  interface Link { a: ContactAt[]; b: ContactAt[]; label: Label; labelIndex: number; buses: number[] }
  const links: Link[] = [];
  const usedConn = new Set<string>();
  const aliases = doc.busAliases ?? {};
  const seenMembers = new Set<string>();
  doc.labels.forEach((L, li) => {
    if (L.kind !== "local" || !isBusName(L.text)) return;
    const members = busMembers(L.text, aliases);
    if (!members.some((m) => memberOf.has(m))) return;
    const bi = busAt(L.at);
    if (bi < 0) return;
    const root = find(bi);
    links.push({ a: [], b: [], label: L, labelIndex: li, buses: doc.buses.map((_, i) => i).filter((i) => find(i) === root) });
    const link = links[links.length - 1]!;
    for (const m of members) {
      const got = memberOf.get(m);
      if (!got || got.length !== 2) { link.a = []; return; }
      seenMembers.add(m);
      const [x, y] = got[0]!.contact.sym.uuid === got[1]!.contact.sym.uuid && got[0]!.contact.conn === got[1]!.contact.conn ? [undefined, undefined] : got;
      if (!x || !y) { link.a = []; return; }
      // Each entry must sit on this link's bus.
      for (const g of got) if (!link.buses.some((i) => onSegment(doc.busEntries[g.entry]!.at, doc.buses[i]!.a, doc.buses[i]!.b))) { link.a = []; return; }
      const keyA = link.a[0] ? `${link.a[0].sym.uuid}|${link.a[0].conn}` : `${x.contact.sym.uuid}|${x.contact.conn}`;
      const [first, second] = `${x.contact.sym.uuid}|${x.contact.conn}` === keyA ? [x, y] : [y, x];
      link.a.push(first.contact);
      link.b.push(second.contact);
      dropWires.add(first.wire).add(second.wire);
      dropEntries.add(first.entry).add(second.entry);
      dropLabels.add(first.label).add(second.label);
    }
  });
  for (const m of memberOf.keys()) if (!seenMembers.has(m)) return `the member label ${m} isn't part of a link's bus label`;
  for (const l of links) {
    if (!l.a.length) return `the link ${l.label.text} doesn't join two connectors contact by contact`;
    const ka = `${l.a[0]!.sym.uuid}|${l.a[0]!.conn}`, kb = `${l.b[0]!.sym.uuid}|${l.b[0]!.conn}`;
    const ca = byConn.get(ka)!, cb = byConn.get(kb)!;
    if (l.a.some((c) => `${c.sym.uuid}|${c.conn}` !== ka) || l.b.some((c) => `${c.sym.uuid}|${c.conn}` !== kb)) return `the link ${l.label.text} joins more than two connectors`;
    if (ca.length !== l.a.length || cb.length !== l.b.length || l.a.some((c, i) => c !== ca[i]) || l.b.some((c, i) => c !== cb[i])) return `the link ${l.label.text} doesn't join every contact in order (${refOf(l.a[0]!.sym)}.${l.a[0]!.conn} to ${refOf(l.b[0]!.sym)}.${l.b[0]!.conn})`;
    for (const k of [ka, kb]) {
      if (usedConn.has(k)) return `a connector has two links`;
      usedConn.add(k);
    }
    // Every entry on the link's bus is one of its members'.
    for (const [i, e] of doc.busEntries.entries()) if (!dropEntries.has(i) && l.buses.some((b) => onSegment(e.at, doc.buses[b]!.a, doc.buses[b]!.b))) return `the bus of ${l.label.text} has an entry that isn't one of its contacts`;
  }

  // Apply: collapsed symbols, the old link drawing gone, one line per link with its bus label on it.
  const libSymbols = { ...doc.libSymbols };
  // A cable is one by its W reference too (a cable once placed as A2 and renamed W1 by hand, batch 32 g5).
  for (const b of blocks) libSymbols[b.libId] = collapseBlockSymbol(doc.libSymbols[b.libId]!, { cable: isCableBlock(doc.libSymbols[b.libId]!) || blocks.some((x) => x.libId === b.libId && /^W\d/.test(refOf(x))) });
  // A block whose links all leave on the side away from what they join is turned round (mirrored left to right), so
  // its lines don't run back across it. Only the drawing changes: every wire on its contacts is redrawn here anyway.
  const facing = (sym: SymbolInstance, conn: string, other: SymbolInstance) => {
    const p = doc.libSymbols[sym.libId]!.pins.find((q) => CONTACT.exec(q.number)![1] === conn)!;
    const out = (Math.round(p.angle) % 360 === 0 ? -1 : 1) * (sym.mirror === "y" ? -1 : 1);
    return out * (other.at.x - sym.at.x) >= 0;
  };
  const turn = new Set<string>();
  for (const b of blocks) {
    const ends = links.flatMap((l) => [...(l.a[0]!.sym === b ? [facing(b, l.a[0]!.conn, l.b[0]!.sym)] : []), ...(l.b[0]!.sym === b ? [facing(b, l.b[0]!.conn, l.a[0]!.sym)] : [])]);
    if (ends.length && ends.every((f) => !f) && b.rotation === 0) turn.add(b.uuid);
  }
  const symbols = doc.symbols.map((x) => (turn.has(x.uuid) ? { ...x, mirror: x.mirror === "y" ? null : ("y" as const) } : x));
  const turned = (sym: SymbolInstance) => symbols.find((x) => x.uuid === sym.uuid)!;
  for (const l of links) for (const c of [...l.a, ...l.b]) c.sym = turned(c.sym);
  const collapsed: SheetDoc = { ...doc, libSymbols, symbols };
  const squareOf = (sym: SymbolInstance, conn: string) => placedPinsOf(collapsed, sym).find((p) => p.pin.number === conn)!;
  const outward = (sym: SymbolInstance, conn: string): Point => {
    const sq = squareOf(sym, conn);
    return { x: sq.at.x < sym.at.x ? -1 : 1, y: 0 };
  };
  const dropBuses = new Set(links.flatMap((l) => l.buses));
  const newWires: Wire[] = [];
  const newLabels: Label[] = [];
  const takenX: { x: number; y1: number; y2: number }[] = [];
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
  const clash = (x: number, y1: number, y2: number) => takenX.some((t) => near(t.x, x) && Math.max(Math.min(t.y1, t.y2), Math.min(y1, y2)) <= Math.min(Math.max(t.y1, t.y2), Math.max(y1, y2)) + 0.01);
  links.forEach((l, n) => {
    const A = squareOf(l.a[0]!.sym, l.a[0]!.conn), B = squareOf(l.b[0]!.sym, l.b[0]!.conn);
    const oa = outward(l.a[0]!.sym, l.a[0]!.conn), ob = outward(l.b[0]!.sym, l.b[0]!.conn);
    const a1 = { x: r4(A.at.x + oa.x * 5 * G), y: A.at.y }, b1 = { x: r4(B.at.x + ob.x * 5 * G), y: B.at.y };
    let xm = oa.x > 0 && ob.x > 0 ? Math.max(a1.x, b1.x) : oa.x < 0 && ob.x < 0 ? Math.min(a1.x, b1.x) : r4(Math.round((a1.x + b1.x) / 2 / G) * G);
    for (let i = 0; i < 40 && clash(xm, a1.y, b1.y); i++) xm = r4(xm + (oa.x < 0 && ob.x < 0 ? -2 : 2) * G);
    takenX.push({ x: xm, y1: a1.y, y2: b1.y });
    const pts = [A.at, a1, { x: xm, y: a1.y }, { x: xm, y: b1.y }, b1, B.at];
    const clean = pts.filter((p, i) => i === 0 || !(near(p.x, pts[i - 1]!.x) && near(p.y, pts[i - 1]!.y)));
    for (let i = 1; i < clean.length; i++) newWires.push({ uuid: lineId(l.label.uuid ?? `${n}`, i), a: clean[i - 1]!, b: clean[i]! });
    newLabels.push({ ...l.label, at: { x: r4(A.at.x + oa.x * 2.5 * G), y: A.at.y } });
  });
  const keepLabel = new Set(links.map((l) => l.labelIndex));
  const result: SheetDoc = {
    ...collapsed,
    wires: [...doc.wires.filter((_, i) => !dropWires.has(i)), ...newWires],
    busEntries: doc.busEntries.filter((_, i) => !dropEntries.has(i)),
    buses: doc.buses.filter((_, i) => !dropBuses.has(i)),
    labels: [...doc.labels.filter((_, i) => !dropLabels.has(i) && !keepLabel.has(i)), ...newLabels],
  };
  if (bundleLines(result).some((ln) => ln.plainPins.length)) return "a new line would touch a single pin";
  return { doc: result, lines: links.length };
}

/** A stable uuid for piece `i` of a migrated line, from its bus label's uuid. */
function lineId(seed: string, i: number): string {
  let h = 0x811c9dc5;
  const s = `${seed}/line/${i}`;
  for (let k = 0; k < s.length; k++) h = Math.imul(h ^ s.charCodeAt(k), 0x01000193) >>> 0;
  const t = h.toString(16).padStart(8, "0");
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-/i.test(seed) ? `${seed.slice(0, 24)}${t}${t.slice(0, 4)}` : `00000000-0000-4000-8000-${t}${t.slice(0, 4)}`;
}

/** The migration's words for the design's warnings. */
export function collapseWarnings(reports: CollapseReport[]): string[] {
  return reports.map((r) =>
    r.left
      ? `Format v27 (D0508): ${r.file} keeps one pin per contact on ${r.blocks.join(", ")}: ${r.left}. Nothing changed there.`
      : `Format v27 (D0508): ${r.file}: ${r.blocks.join(", ")} now show one connector pin per connector, and ${r.lines} link(s) became one line each (right-click a part → Show contacts for the old look; nets keep their names).`,
  );
}
