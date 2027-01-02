/**
 * Board and assembly records on disk (D0115): `production/units/<serial>/record.md` and
 * `production/units/<serial>/log.jsonl`, written through the knowledge base engine
 * (checked against `_kb/ownership.md`, stamped with provenance, measured;
 * D0111), read back for the portable logic in core/units.ts.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { designKey, SERIAL, type SerialConfig, type UnitEvent, UnitEventInput, type UnitRecord, type UnitsData, unitSubject, type UnitType } from "@zhinu/core";
import { parseFrontMatter, type Writer } from "@zhinu/kb";
import { type CellEntry, cellIndexOnce, findCellByRef, hasDesignFile, newUnitHome, uniqueCellId, unitHome, unitHomes, writeNode, type WriteResult, inTurn } from "@zhinu/kb-host";
import { cellOfDesignDir } from "@zhinu/kb";

/**
 * Where units live (Qixi Q0005, Q0008; kbSchemaVersion 6): with their cell, `<cell>/production/units/<serial>/`;
 * `production/units/<serial>/` (the name every portable path uses) is mapped to it by the host. How serials look
 * (D0119) is `_kb/units.md`'s front matter, shared (`production/units/README.md` before, still read).
 */
export const SERIAL_CONFIG_PATH = "_kb/units.md";

/** `production/units/` since kbSchemaVersion 3 (D0459). */
export { UNITS_DIR } from "@zhinu/kb";
import { UNITS_DIR } from "@zhinu/kb";

const README = `# Units: one record per tracked thing

Every board, assembly, cable or tracked part that exists physically has a folder here, named by its
serial number (Zhinü D0115):

- \`record.md\`: what it is (serial, type, the design and revision it was built from) and free notes.
- \`log.jsonl\`: what happened to it, append-only: built, rework and bodges, repairs, damage, status,
  where it is, readings (with the instrument that took them), links to captures and test logs.
  Putting a board into an assembly (or a tracked part into a board) is logged once, on the parent,
  and shows on both.
- \`captures/\`: measured data (CSV, with a sidecar saying which instrument took it).

Write through Zhinü (the chat's \`/unit\` commands, the unit_* agent tools or \`zhinu unit\`), so every entry is
checked and carries who wrote it.
`;

/**
 * A record's `item:` as its design folder: a cell id (Qixi Q0007, written since batch 27) → the cell's schematic
 * view wherever the cell lives now; a folder path (older records) as written.
 */
function itemDir(root: string, item: string, index: () => CellEntry[]): string {
  if (item.includes("/")) return item;
  const c = findCellByRef(root, item, index());
  if (!c) return item;
  return hasDesignFile(join(root, c.dir, "views", "schematic")) || !hasDesignFile(join(root, c.dir, "hardware")) ? `${c.dir}/views/schematic` : `${c.dir}/hardware`;
}

const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined);

/** Every unit's record and log. */
export function loadUnits(root: string): UnitsData {
  const records = new Map<string, UnitRecord>();
  const logs = new Map<string, UnitEvent[]>();
  const index = cellIndexOnce(root);
  for (const [serial, home] of unitHomes(root)) {
    if (!SERIAL.test(serial)) continue;
    const recPath = join(root, home, "record.md");
    if (existsSync(recPath)) {
      const { fm, body } = parseFrontMatter(readFileSync(recPath, "utf8"));
      const prov = (fm.provenance ?? {}) as Record<string, unknown>;
      records.set(serial, {
        serial: str(fm.serial) ?? serial,
        type: (str(fm.type) as UnitType | undefined) ?? "other",
        ...(str(fm.item) ? { item: itemDir(root, str(fm.item)!, index) } : {}),
        ...(str(fm.design) ? { design: str(fm.design)! } : {}),
        ...(str(fm.revision) ? { revision: str(fm.revision)! } : {}),
        ...(str(fm.row) ? { row: str(fm.row)! } : {}),
        ...(str(fm.designHash) ? { designHash: str(fm.designHash)! } : {}),
        ...(str(fm.title) ? { title: str(fm.title)! } : {}),
        ...(fm.dut && typeof fm.dut === "object" ? { dut: fm.dut as UnitRecord["dut"] } : {}),
        ...(body.trim() ? { notes: body.trim() } : {}),
        path: `${home}/record.md`,
        ...(str(prov.by) ? { created: { by: str(prov.by)!, at: str(prov.date) ?? "" } } : {}),
      });
    }
    const logPath = join(root, home, "log.jsonl");
    if (!existsSync(logPath)) continue;
    const evs: UnitEvent[] = [];
    for (const line of readFileSync(logPath, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const raw = JSON.parse(line) as Record<string, unknown>;
        const parsed = UnitEventInput.safeParse(raw);
        if (!parsed.success) continue; // another tool's line: kept on disk, not a unit event
        const prov = (raw.provenance ?? {}) as Record<string, unknown>;
        evs.push({ ...parsed.data, id: str(raw.id) ?? "", unit: serial, at: str(raw.at) ?? str(prov.date) ?? "", by: str(prov.on_behalf_of) ?? str(prov.by) ?? "", ...(str(prov.model) ? { model: str(prov.model)! } : {}) } as UnitEvent);
      } catch {
        // a broken line is reported by `zhinu kb check`
      }
    }
    logs.set(serial, evs);
  }
  return { records, logs };
}

/** A cell's units folder gets the README the first time a unit is made in it. */
function ensureReadme(root: string, unitsDir: string) {
  const p = join(root, unitsDir, "README.md");
  if (existsSync(p)) return;
  mkdirSync(join(root, unitsDir), { recursive: true });
  writeFileSync(p, README);
}

export interface NewUnit {
  serial: string;
  type: UnitType;
  item?: string;
  design?: string;
  revision?: string;
  /** Its cell's table row (Qixi Q0007). */
  row?: string;
  designHash?: string;
  title?: string;
  notes?: string;
  dut?: UnitRecord["dut"];
}

/** Write a new unit's record. Refuses a serial that already has one. */
export async function createUnit(root: string, u: NewUnit, writer: Writer): Promise<WriteResult> {
  if (!SERIAL.test(u.serial)) throw new Error(`"${u.serial}" can't be a serial number: letters, digits, . _ - only`);
  const there = unitHome(root, u.serial);
  if (there && existsSync(join(root, there, "record.md"))) throw new Error(`${u.serial} already has a record`);
  // With its cell (the design folder's cell, `item`), else the old shared place.
  const asked = u.item ? cellOfDesignDir(u.item) : undefined;
  // Also by a path from before its folder got the ending, or from before it moved.
  const cell = asked && (existsSync(join(root, asked)) ? asked : findCellByRef(root, asked)?.dir);
  const home = there ?? newUnitHome(cell || undefined, u.serial);
  ensureReadme(root, home.slice(0, home.lastIndexOf("/")));
  const node: Record<string, unknown> = {
    id: `unit-${u.serial}`,
    kind: "unit",
    title: u.title ?? `${u.design ?? u.type} ${u.serial}`,
    is: [unitSubject(u.serial)],
    serial: u.serial,
    type: u.type,
    // The cell by id (Q0007: links by id; a cell moved to another project keeps its units' links); a path when the
    // id isn't the cell's alone. `about` names the design for the engine's index (rewritten when the cell moves).
    ...(u.item ? { item: (cell && uniqueCellId(root, cell)) || u.item, about: [{ design: designKey(u.item), context: true }] } : {}),
    ...(u.design ? { design: u.design } : {}),
    ...(u.revision ? { revision: u.revision } : {}),
    ...(u.row ? { row: u.row } : {}),
    ...(u.designHash ? { designHash: u.designHash } : {}),
    ...(u.dut ? { dut: u.dut } : {}),
  };
  return writeNode(root, { path: `${home}/record.md`, node, body: u.notes ?? "" }, writer);
}

/** Append one event to a unit's log. `at` defaults to now. */
export function logUnitEvent(root: string, serial: string, input: UnitEventInput, writer: Writer, at = new Date().toISOString()): Promise<WriteResult & { event?: UnitEvent }> {
  // An event's id is the count of those before it, so two at once must not count the same ones (batch 46 item 1).
  return inTurn(`unit-log:${resolve(root)}:${serial}`, () => logOne(root, serial, input, writer, at));
}

async function logOne(root: string, serial: string, input: UnitEventInput, writer: Writer, at: string): Promise<WriteResult & { event?: UnitEvent }> {
  const ev = UnitEventInput.parse(input);
  const home = unitHome(root, serial);
  if (!home || !existsSync(join(root, home, "record.md"))) throw new Error(`No unit ${serial}`);
  const logPath = join(root, home, "log.jsonl");
  const lines = () => (existsSync(logPath) ? readFileSync(logPath, "utf8").split("\n").filter((l) => l.trim()).length : 0);
  // In files, `about` names subjects as { kind: value } (the engine's form, D0108).
  const about: Record<string, unknown>[] = [{ unit: serial }];
  if (ev.kind === "install" || ev.kind === "remove") about.push({ unit: ev.child });
  const title = (() => {
    switch (ev.kind) {
      case "install": return `${ev.child} into ${serial} ${ev.slot}`;
      case "remove": return `${ev.child} out of ${serial} ${ev.slot}`;
      case "rework": return `${serial} rework: ${ev.text.slice(0, 60)}`;
      case "reading": return `${serial} ${ev.target} = ${ev.value} ${ev.unit}`;
      case "status": return `${serial} ${ev.status}`;
      default: return `${serial} ${ev.kind}`;
    }
  })();
  let count = lines(), id: string, r: WriteResult;
  for (let i = 1; ; i++) {
    id = `${serial}.${count + 1}`;
    r = await writeNode(root, { path: `${home}/log.jsonl`, node: { id, title, at, ...ev, about } }, writer);
    // Refused, and the log grew meanwhile (another process, or this event's turn was passed): its number is taken, so the next.
    const now = lines();
    if (r.written || now === count || i >= 20) break;
    count = now;
  }
  return { ...r, ...(r.written ? { event: { ...ev, id, unit: serial, at, by: writer.onBehalfOf ?? writer.id, ...(writer.model ? { model: writer.model } : {}) } as UnitEvent } : {}) };
}

/**
 * How serials look in this workspace (D0119): `serial_prefix` and `serial_pattern` in the front matter of
 * `units/README.md`. A scan that matches the pattern, or lacks the prefix, still finds the unit.
 */
export function loadSerialConfig(root: string): SerialConfig {
  const p = [join(root, SERIAL_CONFIG_PATH), join(root, UNITS_DIR, "README.md")].find((x) => existsSync(x));
  if (!p) return {};
  const { fm } = parseFrontMatter(readFileSync(p, "utf8"));
  return { ...(str(fm.serial_prefix) ? { prefix: str(fm.serial_prefix)! } : {}), ...(str(fm.serial_pattern) ? { pattern: str(fm.serial_pattern)! } : {}) };
}

/**
 * Change it (a person's choice), through the engine like every other unit write (ownership check,
 * provenance, front matter formatting; D0111, D0016). The README's text is kept.
 */
export async function saveSerialConfig(root: string, c: SerialConfig, writer: Writer): Promise<WriteResult & { config: SerialConfig }> {
  if (c.pattern) new RegExp(c.pattern); // throws on a bad pattern
  // Shared settings (Qixi Q0005): `_kb/units.md`; an old `production/units/README.md` with settings is read until then.
  const p = join(root, SERIAL_CONFIG_PATH);
  const { fm, body } = existsSync(p) ? parseFrontMatter(readFileSync(p, "utf8")) : { fm: {} as Record<string, unknown>, body: "How serial numbers look in this knowledge base (Zhinü D0119): `serial_prefix` and `serial_pattern` above.\n" };
  const keep = Object.fromEntries(Object.entries(fm).filter(([k]) => !["serial_prefix", "serial_pattern", "provenance"].includes(k)));
  const node: Record<string, unknown> = { id: "units-settings", kind: "settings", title: "Units: serial numbers", ...keep, ...(c.prefix ? { serial_prefix: c.prefix } : {}), ...(c.pattern ? { serial_pattern: c.pattern } : {}) };
  const r = await writeNode(root, { path: SERIAL_CONFIG_PATH, node, body: body.replace(/^\n+/, "") }, writer);
  return { ...r, config: loadSerialConfig(root) };
}
