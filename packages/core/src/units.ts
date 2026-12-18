/**
 * Board and assembly records (PLAN §5.20, D0115). Every tracked thing has its
 * own serial number and its own record; the structure is hierarchical, like
 * the designs (D0114): an assembly holds boards in its slots (the blocks of
 * its system design), a board can later hold tracked parts (an expensive
 * image sensor) the same way. Boards move between assemblies and parts
 * between boards, so what is installed where is history, not a field:
 *
 *   units/<serial>/record.md    the record: serial, type, which design and revision (front matter) + notes
 *   units/<serial>/log.jsonl    append-only events: built, install/remove (on the parent's log only),
 *                               rework, repair, damage, status, location, reading, note, link
 *
 * An install is written once, in the parent's log (one home, D0108), and is
 * `about` both units, so each one's timeline shows it. Portable (D0019): the
 * host reads and writes the files through the knowledge base engine.
 */
import { z } from "zod";

/**
 * v1 (2026-11-19): first version (D0115).
 * v2 (2026-11-19): a reading's instrument snapshot can say which supplies were on and how they
 * were set (`instrument.supplies`, D0118). Optional and additive: v1 files read unchanged, no migration.
 * Unit files carry no per-file version (record.md and log.jsonl lines are knowledge base nodes with
 * provenance), so nothing reads this number yet: it names the contract's version for code and docs.
 * A v1 reader (zod object, unknown keys stripped) also reads v2 lines, without the supplies.
 */
export const UNITS_SCHEMA_VERSION = 2;

export const SERIAL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const Serial = z.string().regex(SERIAL, "a serial number: letters, digits, . _ - (no spaces or slashes)");

export const UnitType = z.enum(["assembly", "board", "cable", "part", "other"]);
export type UnitType = z.infer<typeof UnitType>;

export const UnitStatus = z.enum(["in-build", "built", "in-test", "working", "failed", "in-repair", "shipped", "returned", "scrapped", "lost"]);
export type UnitStatus = z.infer<typeof UnitStatus>;

/** The record (front matter of record.md). */
export interface UnitRecord {
  serial: string;
  type: UnitType;
  /** The design it was built from: its folder in the knowledge base (as in a block's Zhinu_Item). */
  item?: string;
  /** The design's name when the record was made. */
  design?: string;
  revision?: string;
  /** The row of its cell's table it was built as (Qixi Q0007: a SKU or variant, "WS-A", "low-cost"). */
  row?: string;
  /** The design's hash when it was built (which exact design). */
  designHash?: string;
  title?: string;
  /** How to talk to it on the bench (lab bench, D0116): a DUT connection. */
  dut?: { transport: "serial" | "tcp" | "usbtmc"; path?: string; host?: string; port?: number; baud?: number; notes?: string };
  /** Free notes (the Markdown body). */
  notes?: string;
  /** Where the record file is, relative to the knowledge base. */
  path?: string;
  created?: { by: string; at: string };
}

/** An instrument as it was when it measured (lab bench, D0116): provenance for measurements. */
export const InstrumentSnapshot = z.object({
  id: z.string(),
  name: z.string().optional(),
  model: z.string().optional(),
  serial: z.string().optional(),
  asset: z.string().optional(),
  firmware: z.string().optional(),
  calibrationDue: z.string().optional(),
  /** "driver", "mcp", "script", "manual" (D0116: how it was read). */
  via: z.string().optional(),
  /** Supplies that were on when it measured, and how they were set (D0118): "at 5.00 V, limit 100 mA". */
  supplies: z.array(z.object({
    id: z.string(),
    name: z.string().optional(),
    channel: z.number().int(),
    rail: z.string().optional(),
    volts: z.number().optional(),
    currentLimit: z.number().optional(),
    output: z.boolean(),
    measuredVolts: z.number().optional(),
    measuredCurrent: z.number().optional(),
    mode: z.string().optional(),
  })).optional(),
});
export type InstrumentSnapshot = z.infer<typeof InstrumentSnapshot>;

const Text = z.string().trim().max(4000);
/** Where on the design something happened: a part (R12), a pin (U3.7) or a net (VIN). */
const Anchor = z.string().trim().min(1).max(200);

/** What can be logged. Every event also gets id, at and provenance from the host. */
export const UnitEventInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("built"), text: Text.optional(), revision: z.string().optional(), designHash: z.string().optional() }),
  /** A child unit put into a slot (a block ref like "A2", or a part ref like "U5"). Logged on the parent. */
  z.object({ kind: z.literal("install"), slot: Anchor, child: Serial, text: Text.optional() }),
  z.object({ kind: z.literal("remove"), slot: Anchor, child: Serial, reason: Text.optional() }),
  /**
   * A change to the hardware against its design (the as-built layer):
   * wire = a bodge wire from → to; cut = a trace cut (at, or between from and to);
   * value = a different value on ref; add / remove / replace a part; other.
   */
  z.object({
    kind: z.literal("rework"),
    action: z.enum(["wire", "cut", "value", "add", "remove", "replace", "other"]),
    ref: Anchor.optional(),
    from: Anchor.optional(),
    to: Anchor.optional(),
    value: z.string().max(200).optional(),
    text: Text,
    /** Undoes an earlier rework event (by id). */
    reverts: z.string().optional(),
  }),
  z.object({ kind: z.literal("repair"), text: Text, ref: Anchor.optional() }),
  z.object({ kind: z.literal("damage"), text: Text, ref: Anchor.optional() }),
  z.object({ kind: z.literal("status"), status: UnitStatus, text: Text.optional() }),
  z.object({ kind: z.literal("location"), where: z.string().max(200).optional(), holder: z.string().max(200).optional(), text: Text.optional() }),
  /** A measured value, with the instrument that took it. */
  z.object({
    kind: z.literal("reading"),
    target: Anchor,
    value: z.number(),
    unit: z.string().max(20),
    quantity: z.string().max(80).optional(),
    instrument: InstrumentSnapshot.optional(),
    text: Text.optional(),
  }),
  z.object({ kind: z.literal("note"), text: Text.pipe(z.string().min(1)) }),
  /** Data about this unit elsewhere (a capture CSV, a test log, a diagnosis), by knowledge base id or path. */
  z.object({ kind: z.literal("link"), rel: z.string().max(40), to: z.string().max(400), text: Text.optional() }),
]);
export type UnitEventInput = z.infer<typeof UnitEventInput>;

export type UnitEvent = UnitEventInput & {
  id: string;
  /** The unit whose log holds it. */
  unit: string;
  at: string;
  by: string;
  /** Agent model, when an agent logged it. */
  model?: string;
};

export interface UnitsData {
  records: Map<string, UnitRecord>;
  /** Events by the unit whose log holds them, oldest first. */
  logs: Map<string, UnitEvent[]>;
}

/** The subject a unit is in the knowledge base graph. */
export const unitSubject = (serial: string) => `unit:${serial}`;

const byTime = (a: UnitEvent, b: UnitEvent) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id, undefined, { numeric: true });

/** Every install/remove anywhere, oldest first. */
function moves(data: UnitsData, until?: string): UnitEvent[] {
  const out: UnitEvent[] = [];
  for (const evs of data.logs.values()) for (const e of evs) if ((e.kind === "install" || e.kind === "remove") && (!until || e.at <= until)) out.push(e);
  return out.sort(byTime);
}

/** What is in each slot of every unit (at a time, or now). */
export function installed(data: UnitsData, at?: string): Map<string, Map<string, string>> {
  const slots = new Map<string, Map<string, string>>();
  for (const e of moves(data, at)) {
    if (e.kind !== "install" && e.kind !== "remove") continue;
    const m = slots.get(e.unit) ?? new Map<string, string>();
    if (e.kind === "install") m.set(e.slot, e.child);
    else if (m.get(e.slot) === e.child) m.delete(e.slot);
    slots.set(e.unit, m);
  }
  return slots;
}

/** Where a unit is installed (its parent and slot), at a time or now. */
export function whereInstalled(data: UnitsData, serial: string, at?: string): { parent: string; slot: string } | undefined {
  for (const [parent, m] of installed(data, at)) for (const [slot, child] of m) if (child === serial) return { parent, slot };
  return undefined;
}

export interface UnitTree {
  serial: string;
  record?: UnitRecord;
  slot?: string;
  children: UnitTree[];
}

/** A unit and everything installed in it, recursively (at a time, or now). */
export function unitTree(data: UnitsData, serial: string, at?: string): UnitTree {
  const slots = installed(data, at);
  const walk = (s: string, slot: string | undefined, seen: Set<string>): UnitTree => {
    const kids = [...(slots.get(s) ?? new Map()).entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
    return {
      serial: s,
      ...(data.records.get(s) ? { record: data.records.get(s)! } : {}),
      ...(slot ? { slot } : {}),
      children: kids.filter(([, c]) => !seen.has(c)).map(([sl, c]) => walk(c, sl, new Set([...seen, c]))),
    };
  };
  return walk(serial, undefined, new Set([serial]));
}

/** A unit's history: its own log, plus installs and removals of it written on its parents' logs. */
export function timeline(data: UnitsData, serial: string): UnitEvent[] {
  const own = data.logs.get(serial) ?? [];
  const elsewhere = [...data.logs.entries()].filter(([u]) => u !== serial).flatMap(([, evs]) => evs.filter((e) => (e.kind === "install" || e.kind === "remove") && e.child === serial));
  return [...own, ...elsewhere].sort(byTime);
}

/** The rework that is in effect on a unit (as built vs as designed): rework events not reverted later. */
export function asBuilt(data: UnitsData, serial: string): Extract<UnitEvent, { kind: "rework" }>[] {
  const evs = (data.logs.get(serial) ?? []).filter((e): e is Extract<UnitEvent, { kind: "rework" }> => e.kind === "rework");
  const reverted = new Set(evs.flatMap((e) => (e.reverts ? [e.reverts] : [])));
  return evs.filter((e) => !e.reverts && !reverted.has(e.id));
}

/** The latest status of a unit. */
export function statusOf(data: UnitsData, serial: string): UnitStatus | undefined {
  const s = (data.logs.get(serial) ?? []).filter((e) => e.kind === "status").at(-1);
  return s && s.kind === "status" ? s.status : undefined;
}

export interface UnitQuery {
  item?: string;
  type?: UnitType;
  status?: UnitStatus;
  /** Rework touching this part, pin or net (R12, U3.7, VIN). */
  rework?: string;
  /** Free text in notes, rework, repairs. */
  text?: string;
}

/** "Every unit with this bodge", "every failed board of this design", … */
export function findUnits(data: UnitsData, q: UnitQuery): string[] {
  const touches = (e: UnitEvent, a: string) => e.kind === "rework" && [e.ref, e.from, e.to].some((x) => x && (x === a || x.startsWith(`${a}.`)));
  const out: string[] = [];
  for (const [serial, rec] of data.records) {
    if (q.item && rec.item !== q.item) continue;
    if (q.type && rec.type !== q.type) continue;
    if (q.status && statusOf(data, serial) !== q.status) continue;
    if (q.rework && !asBuilt(data, serial).some((e) => touches(e, q.rework!))) continue;
    if (q.text) {
      const t = q.text.toLowerCase();
      const hay = [rec.notes ?? "", rec.title ?? "", ...(data.logs.get(serial) ?? []).map((e) => ("text" in e && e.text) || "")].join("\n").toLowerCase();
      if (!hay.includes(t)) continue;
    }
    out.push(serial);
  }
  return out.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/** The next free serial with a prefix: "RB-" → "RB-0001", "RB-0002", … */
export function nextSerial(existing: Iterable<string>, prefix: string): string {
  const taken = new Set(existing);
  for (let n = 1; ; n++) {
    const s = `${prefix}${String(n).padStart(4, "0")}`;
    if (!taken.has(s)) return s;
  }
}

/**
 * Check an install before it is written: the child exists, isn't in another
 * slot (unless `move`), the slot is free. `slotItem`: which design the slot
 * expects (the block's Zhinu_Item in the parent's design), when known.
 */
export function checkInstall(data: UnitsData, parent: string, slot: string, child: string, opts: { slotItem?: string; move?: boolean } = {}): { ok: true; moveFrom?: { parent: string; slot: string } } | { ok: false; reason: string } {
  if (!data.records.has(parent)) return { ok: false, reason: `no unit ${parent}` };
  const rec = data.records.get(child);
  if (!rec) return { ok: false, reason: `no unit ${child}; create its record first` };
  if (parent === child) return { ok: false, reason: "a unit can't be installed in itself" };
  // Not into one of its own descendants.
  const below = (t: UnitTree): string[] => t.children.flatMap((c) => [c.serial, ...below(c)]);
  if (below(unitTree(data, child)).includes(parent)) return { ok: false, reason: `${parent} is inside ${child}` };
  if (opts.slotItem && rec.item && rec.item !== opts.slotItem) return { ok: false, reason: `slot ${slot} of ${parent} takes ${opts.slotItem}, but ${child} is ${rec.item}` };
  const occupant = installed(data).get(parent)?.get(slot);
  if (occupant === child) return { ok: false, reason: `${child} is already in ${parent} ${slot}` };
  if (occupant) return { ok: false, reason: `${parent} ${slot} holds ${occupant}; remove it first` };
  const where = whereInstalled(data, child);
  if (where && !opts.move) return { ok: false, reason: `${child} is in ${where.parent} ${where.slot}; remove it there first (or move it)` };
  return { ok: true, ...(where ? { moveFrom: where } : {}) };
}

const day = (at: string) => at.slice(0, 16).replace("T", " ");

/** One line for an event, for people and agents. */
export function describeEvent(e: UnitEvent): string {
  const who = e.model ? `${e.model} for ${e.by}` : e.by;
  const what = (() => {
    switch (e.kind) {
      case "built": return `built${e.revision ? ` (rev ${e.revision})` : ""}`;
      case "install": return `${e.child} installed in ${e.unit} ${e.slot}`;
      case "remove": return `${e.child} removed from ${e.unit} ${e.slot}${e.reason ? `: ${e.reason}` : ""}`;
      case "rework": {
        const where = e.action === "wire" ? `wire ${e.from ?? "?"} → ${e.to ?? "?"}` : e.action === "cut" ? `cut ${e.from && e.to ? `${e.from} – ${e.to}` : (e.ref ?? e.from ?? "")}` : e.action === "value" ? `${e.ref ?? "?"} = ${e.value ?? "?"}` : `${e.action} ${e.ref ?? ""}${e.value ? ` (${e.value})` : ""}`;
        return `${e.reverts ? `reverted ${e.reverts}: ` : "rework: "}${where}`;
      }
      case "repair": return `repair${e.ref ? ` ${e.ref}` : ""}`;
      case "damage": return `damage${e.ref ? ` ${e.ref}` : ""}`;
      case "status": return `status: ${e.status}`;
      case "location": return `now ${[e.where, e.holder && `with ${e.holder}`].filter(Boolean).join(", ")}`;
      case "reading": return `${e.quantity ?? "reading"} at ${e.target}: ${e.value} ${e.unit}${e.instrument ? ` (${[e.instrument.model, e.instrument.serial && `SN ${e.instrument.serial}`, e.instrument.asset && `asset ${e.instrument.asset}`].filter(Boolean).join(", ")})` : ""}${e.instrument?.supplies?.some((x) => x.output) ? `, ${e.instrument.supplies.filter((x) => x.output).map((x) => `${x.rail ?? `${x.name ?? x.id} CH${x.channel}`} at ${x.volts !== undefined ? `${x.volts.toFixed(2)} V` : "? V"}, limit ${x.currentLimit === undefined ? "?" : x.currentLimit < 1 ? `${Number((x.currentLimit * 1000).toFixed(1))} mA` : `${Number(x.currentLimit.toFixed(3))} A`}`).join("; ")}` : ""}`;
      case "note": return "note";
      case "link": return `${e.rel}: ${e.to}`;
    }
  })();
  const text = "text" in e && e.text && e.kind !== "note" ? `: ${e.text}` : e.kind === "note" ? `: ${e.text}` : "";
  return `${day(e.at)} ${what}${text} [${who}]`;
}

/** A unit for people and agents: record, where it is, what's in it, rework in effect, history. */
export function describeUnit(data: UnitsData, serial: string): string {
  const rec = data.records.get(serial);
  if (!rec) return `No unit ${serial}.`;
  const lines = [`${serial}: ${rec.title ?? rec.design ?? rec.type} (${rec.type}${rec.item ? `, design ${rec.item}` : ""}${rec.revision ? `, rev ${rec.revision}` : ""}${rec.row ? `, row ${rec.row}` : ""})`];
  const st = statusOf(data, serial);
  if (st) lines.push(`status: ${st}`);
  const where = whereInstalled(data, serial);
  lines.push(where ? `installed in ${where.parent} slot ${where.slot}` : "not installed in anything");
  const tree = unitTree(data, serial);
  const show = (t: UnitTree, depth: number): string[] => t.children.flatMap((c) => [`${"  ".repeat(depth)}${c.slot}: ${c.serial}${c.record?.design ? ` (${c.record.design})` : ""}`, ...show(c, depth + 1)]);
  if (tree.children.length) lines.push("contains:", ...show(tree, 1));
  const rw = asBuilt(data, serial);
  if (rw.length) lines.push(`rework in effect (${rw.length}):`, ...rw.map((e) => `  ${describeEvent(e)}`));
  const tl = timeline(data, serial);
  if (tl.length) lines.push(`history (${tl.length}):`, ...tl.map((e) => `  ${describeEvent(e)}`));
  if (rec.notes?.trim()) lines.push("notes:", rec.notes.trim());
  return lines.join("\n");
}
