/**
 * The instrument registry (D0116, PLAN §5.18): one card per instrument in
 * `lab/instruments/<id>.json`, a knowledge base node (`instrument:<id>`), so
 * readings and captures can point at the instrument and audits find them
 * ("everything taken with scope A-0412 after it was dropped"). Cards are data:
 * how to reach the device, which driver, serial and asset number, calibration
 * and a status history. Scripts the ad-hoc route wrote for a device are kept
 * beside its card, in `lab/instruments/<id>/scripts/`.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Writer } from "@zhinu/kb";
import { writeNode, type WriteResult } from "@zhinu/kb-host";
import { z } from "zod";
import { DRIVERS } from "./drivers.ts";
import { FAKE_MODELS, type FakeModel } from "./fake.ts";
import { describeLine } from "./serial.ts";
import { Connection } from "./transport.ts";

export const LAB_DIR = "lab";
export const INSTRUMENTS_DIR = "lab/instruments";

export const InstrumentStatus = z.enum(["in-service", "broken", "suspect", "out-for-calibration", "out-for-repair", "retired"]);
export type InstrumentStatus = z.infer<typeof InstrumentStatus>;

/** The card format (Zhinü D0463): 2 added access (read only / read-write) and the calibration date. Version 1 cards (none written) read as 2. */
export const INSTRUMENT_CARD_VERSION = 2;

export const InstrumentCard = z.object({
  schemaVersion: z.literal(INSTRUMENT_CARD_VERSION).default(INSTRUMENT_CARD_VERSION),
  /** Short id, also the file name: letters, digits, . _ - */
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, "an id: letters, digits, . _ -"),
  name: z.string().min(1).max(120),
  kind: z.enum(["scope", "dmm", "supply", "generator", "analyzer", "load", "other"]),
  manufacturer: z.string().max(80).optional(),
  model: z.string().max(80).optional(),
  serial: z.string().max(80).optional(),
  /** The company's own asset number (on the sticker). */
  asset: z.string().max(80).optional(),
  firmware: z.string().max(200).optional(),
  connection: z.object({
    transport: z.enum(["tcp", "usbtmc", "serial", "manual"]),
    host: z.string().max(200).optional(),
    port: z.number().int().min(1).max(65535).optional(),
    path: z.string().max(200).optional(),
    baud: z.number().int().positive().optional(),
    /** Serial line beyond the baud rate (D0118): 8N1, no flow control, "\n" by default. */
    serial: z.object({
      dataBits: z.union([z.literal(7), z.literal(8)]).optional(),
      parity: z.enum(["none", "even", "odd"]).optional(),
      stopBits: z.union([z.literal(1), z.literal(2)]).optional(),
      flow: z.enum(["none", "rtscts", "xonxoff"]).optional(),
      eol: z.enum(["\n", "\r\n", "\r", ""]).optional(),
      replyEnd: z.enum(["lf", "cr", "idle"]).optional(),
      idleMs: z.number().int().min(10).max(5000).optional(),
    }).optional(),
  }),
  /** Power supplies (D0118): channels, the card's limits per channel, and the line protocol for non-SCPI supplies. */
  supply: z.object({
    channels: z.number().int().min(1).max(8).optional(),
    /** One output switch for every channel (E3631A-style): switching on is checked against every channel. */
    globalOutput: z.boolean().optional(),
    limits: z.record(z.string(), z.object({ maxVolts: z.number().nonnegative().optional(), maxCurrent: z.number().nonnegative().optional(), rail: z.string().max(80).optional(), label: z.string().max(80).optional() })).optional(),
    line: z.object({
      preset: z.enum(["korad"]).optional(),
      setVolts: z.string().max(80).optional(), setCurrent: z.string().max(80).optional(),
      outputOn: z.string().max(80).optional(), outputOff: z.string().max(80).optional(),
      getVolts: z.string().max(80).optional(), getCurrent: z.string().max(80).optional(),
      measVolts: z.string().max(80).optional(), measCurrent: z.string().max(80).optional(),
      getOutput: z.string().max(80).optional(), outputOnPattern: z.string().max(80).optional(),
      statusQuery: z.string().max(80).optional(), statusBits: z.object({ output: z.number().int().min(0).max(7).optional(), cv: z.number().int().min(0).max(7).optional() }).optional(),
      setOvp: z.string().max(80).optional(), setOcp: z.string().max(80).optional(),
      gapMs: z.number().int().min(0).max(2000).optional(), globalOutput: z.boolean().optional(),
    }).optional(),
  }).optional(),
  /** Driver id, or "auto" (chosen from *IDN?). */
  driver: z.string().default("auto"),
  location: z.string().max(200).optional(),
  /** Read only: queries and reads only, nothing that changes its settings or outputs (D0463). Default read/write. */
  access: z.enum(["read-only", "read-write"]).optional(),
  /** ISO date it was last calibrated (D0463). */
  calibrationDate: z.string().max(40).optional(),
  /** ISO date. */
  calibrationDue: z.string().max(40).optional(),
  notes: z.string().max(4000).optional(),
  /** A simulated instrument (no hardware): which model it imitates. */
  simulated: z.object({
    model: z.enum(["SUPPLY", ...(Object.keys(FAKE_MODELS) as FakeModel[])] as [SimModel, ...SimModel[]]),
    /** SUPPLY (D0118): over TCP or a virtual serial port, SCPI or the Korad-style line protocol. */
    transport: z.enum(["tcp", "serial"]).optional(),
    protocol: z.enum(["scpi", "line"]).optional(),
  }).optional(),
  /** Append-only: what happened to the instrument (dropped, sent for calibration, …). */
  statusLog: z.array(z.object({ status: InstrumentStatus, at: z.string(), by: z.string(), note: z.string().max(2000).optional() })).default([]),
});
export type InstrumentCard = z.infer<typeof InstrumentCard>;
/** What can be simulated: the scopes and the meter (D0116), and a supply (D0118). */
export type SimModel = FakeModel | "SUPPLY";

export const instrumentSubject = (id: string) => `instrument:${id}`;
export const statusOfCard = (c: InstrumentCard): InstrumentStatus => c.statusLog.at(-1)?.status ?? "in-service";

/** Every card in the knowledge base. Cards that don't parse are skipped (and `zhinu kb check` still sees the file). */
export function loadInstruments(root: string): InstrumentCard[] {
  const dir = join(root, INSTRUMENTS_DIR);
  if (!existsSync(dir)) return [];
  const out: InstrumentCard[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try {
      const raw = JSON.parse(readFileSync(join(dir, f), "utf8")) as Record<string, unknown>;
      // On disk `kind` is the node kind ("instrument"); the card's own kind is `type`.
      const p = InstrumentCard.safeParse(migrateCard({ ...raw, id: raw.card_id ?? f.replace(/\.json$/, ""), kind: raw.type }));
      if (p.success) out.push(p.data);
    } catch {
      // reported by the knowledge base check
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * A card as read from disk, brought to the current version (D0013, D0463):
 * version 1 (no schemaVersion) gains nothing it must have (access defaults to
 * read/write, the calibration date is optional), so only the number changes.
 * A newer version than this Zhinü knows is left alone (it fails to parse and
 * the knowledge base check reports it), rather than guessed at.
 */
export function migrateCard(raw: Record<string, unknown>): Record<string, unknown> {
  const v = raw.schemaVersion;
  if (v === undefined || v === 1) return { ...raw, schemaVersion: INSTRUMENT_CARD_VERSION };
  return raw;
}

/** A card's files, relative to the knowledge base (its card and its scripts folder), for a delete (D0463: moved to the trash by the server, D0327). */
export function instrumentFiles(root: string, id: string): string[] {
  return [`${INSTRUMENTS_DIR}/${id}.json`, `${INSTRUMENTS_DIR}/${id}`].filter((rel) => existsSync(join(root, rel)));
}

const README = `# Lab

- \`instruments/\`: one card per instrument (scopes, meters, supplies, …): how to reach it, which
  driver, serial and asset number, calibration, and a status history (dropped, sent for
  calibration, broken). Readings and captures name the card, so measurements can be audited later.
- \`instruments/<id>/scripts/\`: scripts an agent wrote to talk to a device Zhinü has no driver for
  (the ad-hoc route, Zhinü D0116), kept so the next time starts from what worked.
- \`readings.jsonl\`, \`captures/\`: measurements not taken on a particular unit (those go in
  \`production/units/<serial>/\`).
`;

function ensureReadme(root: string) {
  const p = join(root, LAB_DIR, "README.md");
  if (existsSync(p)) return;
  mkdirSync(join(root, LAB_DIR), { recursive: true });
  writeFileSync(p, README);
}

/** Create or replace a card (the status log is kept: it is append-only). */
export async function saveInstrument(root: string, input: z.input<typeof InstrumentCard>, writer: Writer): Promise<WriteResult & { card: InstrumentCard }> {
  const card = InstrumentCard.parse(input);
  const prev = loadInstruments(root).find((c) => c.id === card.id);
  if (prev && card.statusLog.length < prev.statusLog.length) card.statusLog = prev.statusLog;
  ensureReadme(root);
  const { id, kind, ...rest } = card;
  const node = {
    id: `instrument-${id}`,
    card_id: id,
    kind: "instrument",
    type: kind,
    title: `${card.name}${card.model ? ` (${card.model}${card.serial ? ` SN ${card.serial}` : ""})` : ""}`,
    is: [instrumentSubject(id)],
    aliases: [card.name, ...(card.asset ? [card.asset] : []), ...(card.serial ? [card.serial] : [])],
    ...rest,
  };
  const r = await writeNode(root, { path: `${INSTRUMENTS_DIR}/${id}.json`, node }, writer);
  return { ...r, card };
}

/** Append a status change (broken, dropped, sent for calibration, …). */
export async function setInstrumentStatus(root: string, id: string, status: InstrumentStatus, note: string | undefined, writer: Writer, at = new Date().toISOString()) {
  const card = loadInstruments(root).find((c) => c.id === id);
  if (!card) throw new Error(`No instrument ${id}`);
  card.statusLog.push({ status, at, by: writer.onBehalfOf ?? writer.id, ...(note ? { note } : {}) });
  return saveInstrument(root, card, writer);
}

/** Scripts kept with a device (ad-hoc route). */
export function scriptsOf(root: string, id: string): string[] {
  const dir = join(root, INSTRUMENTS_DIR, id, "scripts");
  return existsSync(dir) ? readdirSync(dir).filter((f) => !f.startsWith(".")).sort() : [];
}

/** Keep a script that worked with a device (ad-hoc route), so the next time starts from it. */
export function keepScript(root: string, id: string, name: string, text: string, writer: Writer): string {
  if (!/^[\w.-]{1,80}$/.test(name)) throw new Error("Script name: letters, digits, . _ - only");
  if (!loadInstruments(root).some((c) => c.id === id)) throw new Error(`No instrument ${id}`);
  const dir = join(root, INSTRUMENTS_DIR, id, "scripts");
  mkdirSync(dir, { recursive: true });
  const who = writer.kind === "agent" ? `${writer.model ?? writer.id}${writer.onBehalfOf ? ` for ${writer.onBehalfOf}` : ""}` : writer.id;
  writeFileSync(join(dir, name), text);
  writeFileSync(join(dir, `${name}.json`), JSON.stringify({ id: `script-${id}-${name}`, kind: "script", title: `${name} (for ${id})`, about: [{ instrument: id }], provenance: { origin: writer.kind === "agent" ? "ai" : "human", by: who, date: new Date().toISOString(), verification: { level: "unverified" } } }, null, 2) + "\n");
  return `${INSTRUMENTS_DIR}/${id}/scripts/${name}`;
}

/** The device card as text, for people and for agents taking the ad-hoc route (no MCP needed). */
export function describeCard(root: string, c: InstrumentCard): string {
  const lines = [
    `${c.name} [${c.id}]: ${c.kind}${c.manufacturer || c.model ? `, ${[c.manufacturer, c.model].filter(Boolean).join(" ")}` : ""}`,
    `serial ${c.serial ?? "?"}${c.asset ? `, asset ${c.asset}` : ""}${c.firmware ? `, firmware ${c.firmware}` : ""}`,
    `status: ${statusOfCard(c)}${c.calibrationDue ? `, calibration due ${c.calibrationDue}` : ""}${c.location ? `, at ${c.location}` : ""}`,
    `connection: ${c.connection.transport} ${Connection.describe(c.connection)}${c.connection.transport === "serial" ? ` (${describeLine({ baud: c.connection.baud ?? 9600, ...c.connection.serial })}${c.connection.serial?.eol !== undefined ? `, sends ${JSON.stringify(c.connection.serial.eol)}` : ""}${c.connection.serial?.replyEnd ? `, answers end ${c.connection.serial.replyEnd}` : ""})` : ""}${c.simulated ? ` (simulated ${c.simulated.model}, no hardware)` : ""}`,
    `driver: ${c.driver === "auto" ? `auto (built in: ${DRIVERS.map((d) => d.id).join(", ")})` : c.driver}`,
  ];
  if (c.supply?.limits) lines.push(`supply limits: ${Object.entries(c.supply.limits).map(([ch, l]) => `CH${ch}${l.rail ? ` (${l.rail})` : ""}${l.maxVolts !== undefined ? ` ≤ ${l.maxVolts} V` : ""}${l.maxCurrent !== undefined ? ` ≤ ${l.maxCurrent} A` : ""}`).join(", ")}`);
  if (c.supply?.line) lines.push(`line protocol: ${JSON.stringify(c.supply.line)}`);
  if (c.notes) lines.push(`notes: ${c.notes}`);
  const scripts = scriptsOf(root, c.id);
  if (scripts.length) lines.push(`scripts that worked before (${INSTRUMENTS_DIR}/${c.id}/scripts/): ${scripts.filter((s) => !s.endsWith(".json")).join(", ")}`);
  if (c.statusLog.length) lines.push("history:", ...c.statusLog.map((s) => `  ${s.at.slice(0, 10)} ${s.status} (${s.by})${s.note ? `: ${s.note}` : ""}`));
  return lines.join("\n");
}
