/**
 * Session methods for the lab bench (D0116), merged into protocol.ts
 * `Methods`. The server (packages/lab) talks to the instruments; the shapes
 * here mirror packages/lab's registry and drivers without depending on them.
 */
import type { Actor } from "./provenance.ts";
import type { PlotData } from "./plot.ts";
import type { LabReading } from "./table-sources.ts";

export interface LabConnection {
  transport: "tcp" | "usbtmc" | "serial" | "manual";
  host?: string;
  port?: number;
  path?: string;
  baud?: number;
  /** Serial line beyond the baud rate (D0118). */
  serial?: LabSerialLine;
}

/** A serial line (D0118). Defaults: 8N1, no flow control. */
export interface LabSerialLine {
  dataBits?: 7 | 8;
  parity?: "none" | "even" | "odd";
  stopBits?: 1 | 2;
  flow?: "none" | "rtscts" | "xonxoff";
  /** Appended to what is sent. */
  eol?: "\n" | "\r\n" | "\r" | "";
  /** How an answer ends ("idle": no terminator, a pause ends it). */
  replyEnd?: "lf" | "cr" | "idle";
  idleMs?: number;
}

/** A serial port on the computer running the Qixi server (D0118). */
export interface LabSerialPort {
  path: string;
  device: string;
  kind: "usb" | "acm" | "uart" | "pty" | "other";
  vid?: string;
  pid?: string;
  usbSerial?: string;
  manufacturer?: string;
  product?: string;
  driver?: string;
  byId?: string;
  /** A simulated DUT's virtual port. */
  simulated?: boolean;
  /** A console has it open. */
  inUse?: string;
}

/** Limits on one supply channel, on the card (D0118). */
export interface LabChannelLimit {
  maxVolts?: number;
  maxCurrent?: number;
  /** The net it powers, e.g. "+5V": the design's knowledge limits it too. */
  rail?: string;
  label?: string;
}

export interface LabSupplyChannel {
  channel: number;
  volts: number;
  currentLimit: number;
  output: boolean;
  measuredVolts?: number;
  measuredCurrent?: number;
  mode: "CV" | "CC" | "off" | "unregulated" | "unknown";
  modeSource?: "reported" | "inferred";
  ovp?: number;
  ocp?: number;
  /** The supply's own range and the card's limit for this channel. */
  rating?: { maxVolts: number; maxCurrent: number };
  limit?: LabChannelLimit;
}

/** A supply write (D0118): any of volts, current limit, protection and output, on one channel. */
export interface LabSupplyRequest {
  channel: number;
  volts?: number;
  currentLimit?: number;
  output?: boolean;
  ovp?: number;
  ocp?: number;
}

export interface LabConsoleLine {
  n: number;
  at: string;
  dir: "rx" | "tx" | "info";
  text: string;
  by?: string;
  /** Sent by an agent (tx), so the terminal marks it AI (D0016; batch 26 G review). */
  ai?: boolean;
}

export interface LabConsoleInfo {
  id: string;
  path: string;
  baud: number;
  line: string;
  serial?: string;
  open: boolean;
  openedAt: string;
  /** A person let agents send to this console without asking each time (until it closes). */
  agentsMaySend: boolean;
  lines: number;
}

export type LabInstrumentStatus = "in-service" | "broken" | "suspect" | "out-for-calibration" | "out-for-repair" | "retired";

/**
 * Whether Zhinü may change a device (D0463): "read-only" devices answer
 * queries and are read (readings, captures), but nothing that changes their
 * settings or outputs is sent, and the Lab console's send box is grey for
 * them. Cards written before D0463 are read/write.
 */
export type LabAccess = "read-only" | "read-write";

/** A device on the bench (D0463): green connected, orange still connecting, grey not connected or unavailable. */
export type LabLinkState = "connected" | "connecting" | "off";
export interface LabLink {
  state: LabLinkState;
  /** Why it's off (the error), or what it answered (*IDN?). */
  note?: string;
  at: string;
}

/**
 * One line of the Lab console's terminal (D0463): everything sent to and
 * received from the devices, in time order, by whoever wrote it. A line a
 * driver or an agent's script wrapped in other traffic (`*IDN?`, `CONF…`
 * before a `READ?`) carries that traffic as `details`, shown under ▸.
 */
export interface LabTermLine {
  n: number;
  at: string;
  /** The device's card id. */
  device: string;
  dir: "tx" | "rx" | "info" | "error";
  text: string;
  /** Who wrote it (the person's handle, or the agent's model id); a reply carries its asker's. */
  by: string;
  /** Written by an agent. */
  ai?: boolean;
  details?: { at: string; dir: "tx" | "rx"; text: string }[];
}

/**
 * Whether a line sent to a device only asks (D0463): every ";"-separated SCPI
 * command in it ends in "?". "OUTP ON;*OPC?" changes the device, so it is not a
 * query (it needs a person's OK from an agent, and a read-only device refuses it).
 * A query with arguments after the "?" counts as a write: the safe side.
 */
export function isQueryLine(line: string): boolean {
  const parts = line.split(";").map((p) => p.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((p) => p.endsWith("?"));
}

/** What the Lab and agents say of a supply Zhinü has no connection to. Its state isn't known, so none is claimed. */
export const SUPPLY_MAY_BE_ON = "not connected: its outputs may be on";
/**
 * A saved supply that isn't connected: after a server restart (which keeps no connections, D0463) or off the bar,
 * one left on would otherwise go unmentioned. Not for a supply worked by hand: Zhinü never switches it.
 */
export const supplyMayBeOn = (i: Pick<LabInstrument, "kind" | "connection"> & { link?: LabLink }): boolean => i.kind === "supply" && i.connection.transport !== "manual" && i.link?.state !== "connected";

/** The device card format (D0463): version 2 added access, the calibration date, and a kind that may be left out. */
export const LAB_CARD_SCHEMA_VERSION = 2;

export interface LabInstrument {
  /** Card format version (D0463); cards without one are version 1 and read as version 2. */
  schemaVersion?: 2;
  id: string;
  name: string;
  /** Read only, or read/write (the default), D0463. */
  access?: LabAccess;
  /** When it was last calibrated (ISO date), D0463. */
  calibrationDate?: string;
  kind: "scope" | "dmm" | "supply" | "generator" | "analyzer" | "load" | "other";
  manufacturer?: string;
  model?: string;
  serial?: string;
  asset?: string;
  firmware?: string;
  connection: LabConnection;
  driver?: string;
  location?: string;
  calibrationDue?: string;
  notes?: string;
  simulated?: { model: "DPO2014B" | "DSO2C10" | "34465A" | "SUPPLY"; transport?: "tcp" | "serial"; protocol?: "scpi" | "line" };
  /** Power supplies (D0118). */
  supply?: { channels?: number; globalOutput?: boolean; limits?: Record<string, LabChannelLimit>; line?: Record<string, unknown> };
  statusLog?: { status: LabInstrumentStatus; at: string; by: string; note?: string }[];
}

export interface LabScopeSettings {
  timebase?: number;
  channels?: Record<string, { enabled?: boolean; scale?: number; offset?: number; coupling?: "DC" | "AC" | "GND"; /** The probe's factor as the scope has it; must match the switch on the probe. */ probe?: number }>;
  trigger?: { source?: number; level?: number; slope?: "rise" | "fall" };
}

export interface LabSignal {
  shape: "sine" | "square" | "triangle" | "dc" | "trace";
  freq?: number;
  amplitude?: number;
  offset?: number;
  noise?: number;
  duty?: number;
}

export type LabDmmFunction = "vdc" | "vac" | "idc" | "iac" | "res" | "fres" | "freq" | "cont" | "diode" | "cap";

/** An action on hardware an agent asked for, waiting for a person (D0116). */
export interface LabPending {
  id: string;
  by: Actor;
  instrument: string;
  action: "setup" | "single" | "supply" | "console" | "card" | "measure" | "terminal" | "delete";
  summary: string;
  at: string;
  /** For supply writes (D0118): what will be set, what it is now, and the limits that apply. */
  supply?: { channel: number; volts?: number; currentLimit?: number; output?: boolean; now?: { volts?: number; currentLimit?: number; output?: boolean }; limits: { maxVolts?: number; maxCurrent?: number; from: string[] } };
  /** For console sends (D0118): the line. */
  console?: { id: string; path: string; text: string };
}

export interface LabMethods {
  "lab.instruments": { params: Record<string, never>; result: { instruments: (LabInstrument & { status: LabInstrumentStatus; running?: boolean; link?: LabLink })[]; drivers: { id: string; label: string; kind: string }[]; simulatable: string[] } };
  /** Delete a saved device's card (D0463). From an agent, a person approves it first. */
  "lab.instrument.delete": { params: { id: string }; result: { message: string } };
  /** Put a device on the bench (D0463): asks it who it is (*IDN?); orange while that runs, green when it answers, grey with why when it doesn't. */
  "lab.connect": { params: { id: string }; result: LabLink };
  /** Take a device off the bench (its pill goes). */
  "lab.disconnect": { params: { id: string }; result: null };
  /** The Lab console's terminal (D0463): lines after `since` (0 = all kept), of one device or all. */
  "lab.terminal.read": { params: { since?: number; device?: string; limit?: number }; result: { lines: LabTermLine[] } };
  /**
   * Send one line to a device (D0463) and, for a query (it has a `?`), read
   * its answer. Refused, with why, when the device is read only, not
   * connected or still connecting. From an agent, a line that isn't a query
   * waits for a person (it may change the device).
   */
  "lab.terminal.send": { params: { id: string; text: string }; result: { lines: LabTermLine[] } };
  /** Create or update a card. */
  "lab.instrument.save": { params: { card: LabInstrument }; result: { message: string } };
  /** Append a status change (dropped, broken, sent for calibration, …). */
  "lab.instrument.status": { params: { id: string; status: LabInstrumentStatus; note?: string }; result: { message: string } };
  /** Ask a device who it is (*IDN?), by card or by address (to fill a new card). */
  "lab.identify": { params: { id?: string; connection?: LabConnection }; result: { manufacturer: string; model: string; serial: string; firmware: string; driver: string; mismatch?: string } };
  /** The card as text, with scripts kept for it (the ad-hoc route). */
  "lab.card": { params: { id: string }; result: { text: string } };
  /** Read a meter. With `target`, the reading is recorded (on unit `serial`, or in lab/readings.jsonl). */
  "lab.read": { params: { id: string; function: LabDmmFunction; target?: string; serial?: string }; result: { value: number; unit: string; text: string } };
  /** A reading typed in (manual route): still carries the instrument and the unit. */
  "lab.recordReading": { params: { id?: string; serial?: string; target: string; value: number; unit: string; quantity?: string; text?: string }; result: { message: string } };
  /** Recorded readings, newest first: every unit's (or one unit's) and the bench's own (D0141, the table viewer's readings source). */
  "lab.readings": { params: { serial?: string; limit?: number }; result: { readings: LabReading[] } };
  "lab.settings": { params: { id: string }; result: LabScopeSettings };
  /** Change a scope's settings. From an agent, a person approves it first. The message says what the scope made of it, read back. */
  "lab.setup": { params: { id: string; settings: LabScopeSettings }; result: { message: string } };
  /**
   * Read a scope's waveforms into a CSV (on unit `serial`, or lab/captures/).
   * `single`: arm one acquisition first (from an agent, a person approves it).
   * `overlaySim`: add the open design's latest simulated trace of each probed net.
   */
  /**
   * One frame of a scope's channels for the live view (D0465): read like a capture (queries only, so a
   * read-only scope works), nothing written, not shown in the terminal (5–20 a second would bury it).
   * Keep a frame with lab.capture.
   */
  "lab.frame": { params: { id: string; channels: { channel: number; net?: string; label?: string }[] }; result: { plot: PlotData; at: string } };
  "lab.capture": { params: { id: string; channels: { channel: number; net?: string; label?: string }[]; serial?: string; single?: boolean; overlaySim?: boolean }; result: { path: string; plot: PlotData; text: string } };
  "lab.pending": { params: Record<string, never>; result: LabPending[] };
  "lab.decide": { params: { id: string; approve: boolean }; result: null };
  /** Start a simulated instrument (no hardware) and add its card. `fromSim`: channel → net, fed from the open design's latest transient run. */
  "lab.simulate": { params: { model: "DPO2014B" | "DSO2C10" | "34465A" | "SUPPLY"; id?: string; name?: string; signals?: Record<string, LabSignal>; fromSim?: Record<string, string>; transport?: "tcp" | "serial"; protocol?: "scpi" | "line"; loads?: Record<string, { ohms: number; amps?: number }> }; result: { id: string; message: string } };

  // Serial ports, the DUT console, power supplies (D0118).
  /** Serial ports on the server's computer (sysfs), and simulated DUTs' virtual ports. */
  "lab.serial.ports": { params: Record<string, never>; result: LabSerialPort[] };
  /**
   * Open a serial console to the DUT. With `serial` (a unit), the log is kept
   * with it and the port settings are remembered; without `path`, the unit's
   * saved settings are used.
   */
  "lab.console.open": { params: { path?: string; baud?: number; line?: LabSerialLine; serial?: string }; result: LabConsoleInfo };
  "lab.console.list": { params: Record<string, never>; result: LabConsoleInfo[] };
  /** Lines after `since` (a line number; 0 = all scrollback). */
  "lab.console.read": { params: { id: string; since?: number; limit?: number }; result: { lines: LabConsoleLine[]; open: boolean } };
  /** Send a line. From an agent, a person approves it unless they allowed agents for this console. */
  "lab.console.send": { params: { id: string; text: string }; result: { n: number; mark: number } };
  /** Wait for a regex in what the DUT sends (after `mark`, default now). */
  "lab.console.expect": { params: { id: string; pattern: string; flags?: string; timeoutMs?: number; mark?: number }; result: { match: string; groups: string[]; mark: number } };
  /** A person lets agents send to this console without asking each time (until it closes), or takes that back. */
  "lab.console.allow": { params: { id: string; allow: boolean }; result: null };
  /** Close; with a unit, its log is kept under units/<serial>/console/ and linked from the unit's log. */
  "lab.console.close": { params: { id: string }; result: { message: string; path?: string } };
  /** A supply's channels: setpoints, measured V and I, CV/CC, and the limits that apply. */
  "lab.supply.status": { params: { id: string }; result: { channels: LabSupplyChannel[]; driver: string; text: string } };
  /**
   * Set volts / current limit / OVP / OCP / output on one channel. Every
   * write is checked against the supply's range, the card's limits and the
   * rail's limits from the design's knowledge (`serial`: the unit's design;
   * otherwise the open design); refused writes send nothing. From an agent,
   * a person approves it first, seeing volts, limit, channel and output.
   */
  "lab.supply.set": { params: { id: string; serial?: string } & LabSupplyRequest; result: { channel: LabSupplyChannel; text: string } };
  "lab.supply.output": { params: { id: string; channel: number; on: boolean; serial?: string }; result: { channel: LabSupplyChannel; text: string } };
  "lab.supply.measure": { params: { id: string; channel: number }; result: { volts: number; current: number; mode: LabSupplyChannel["mode"]; text: string } };
  /** Every output off on one supply, or on every supply (no id). Never waits for approval, never refused. */
  "lab.supply.allOff": { params: { id?: string }; result: { message: string } };
  /** Start a simulated DUT console (a virtual serial port), optionally powered from a simulated supply's channel. */
  "lab.simulate.dut": { params: { name?: string; poweredBy?: { id: string; channel: number } }; result: { path: string; message: string } };
  /** Keep a script that worked with a device (ad-hoc route). */
  "lab.keepScript": { params: { id: string; name: string; text: string }; result: { path: string } };
}

/** A shared instrument's id starts with this, so no card in `lab/instruments/` is ever meant by it. */
export const SHARED_PREFIX = "shared:";
export const isSharedInstrument = (id: string): boolean => id.startsWith(SHARED_PREFIX);

/** Whether two readings of the settings say the same, as far as both say it. */
export function sameSettings(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-6 * Math.max(Math.abs(a), Math.abs(b), 1e-6);
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return a === b;
  return Object.keys(a).every((k) => !Object.hasOwn(b, k) || sameSettings((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
