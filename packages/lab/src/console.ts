/**
 * The DUT console (D0118, PLAN §5.18): a serial terminal to the device under
 * test, with timestamped scrollback, sending lines, an "expect" helper (wait
 * for a regex, with a timeout) for scripts and test programs, and the log
 * kept with the unit: `units/<serial>/console/<time>-<port>.log`, a sidecar
 * node saying which port and settings, and a link event on the unit's log
 * (like captures, D0116). Which port and line a unit's console uses is saved
 * per unit (`units/<serial>/console.json`) and restored the next time.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { UNITS_DIR, type Writer } from "@zhinu/kb";
import { writeNode } from "@zhinu/kb-host";
import { loadUnits, logUnitEvent } from "@zhinu/kb-zhinu";
import { describeLine, EOL, SerialPort, type SerialSettings } from "./serial.ts";
import { resolveUnitPath } from "@zhinu/kb-host";

export interface ConsoleLine {
  /** Sequence number (1, 2, …), for reading what's new. */
  n: number;
  at: string;
  /** rx: from the DUT; tx: sent to it; info: opened, closed, errors. */
  dir: "rx" | "tx" | "info";
  text: string;
  /** Who sent it (tx). */
  by?: string;
  /** Sent by an agent (tx). */
  ai?: boolean;
}

export interface ConsoleSettings extends SerialSettings {
  path: string;
}

const MAX_LINES = 20_000;
const MAX_RX_TEXT = 1 << 20;
/** A partial line (a prompt with no newline) shows after this pause. */
const PARTIAL_MS = 120;

export class DutConsole {
  readonly id: string;
  readonly settings: ConsoleSettings;
  /** The unit it is attached to (the log goes there). */
  serial?: string;
  readonly openedAt = new Date().toISOString();
  lines: ConsoleLine[] = [];
  private port: SerialPort;
  private n = 0;
  private partial = "";
  private partialTimer?: ReturnType<typeof setTimeout>;
  /** Everything received, for expect (trimmed to the last MiB). */
  private rx = "";
  private rxBase = 0;
  private listeners = new Set<(l: ConsoleLine) => void>();
  private rxWaiters = new Set<() => void>();
  private constructor(id: string, port: SerialPort, settings: ConsoleSettings, serial?: string) {
    this.id = id;
    this.port = port;
    this.settings = settings;
    if (serial) this.serial = serial;
    port.onData((d) => this.received(Buffer.from(d).toString("utf8")));
    port.onClose((e) => this.push("info", e ? `port closed: ${e.message}` : "closed"));
    this.push("info", `opened ${settings.path} at ${describeLine(settings)}`);
  }

  static async open(id: string, s: ConsoleSettings, serial?: string): Promise<DutConsole> {
    return new DutConsole(id, await SerialPort.open(s.path, s), s, serial);
  }

  get open() {
    return !this.port.closed;
  }

  /** Characters received so far: pass it to expect() to match only what comes after. */
  get mark() {
    return this.rxBase + this.rx.length;
  }

  onLine(fn: (l: ConsoleLine) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private push(dir: ConsoleLine["dir"], text: string, by?: string, ai?: boolean) {
    const l: ConsoleLine = { n: ++this.n, at: new Date().toISOString(), dir, text, ...(by ? { by } : {}), ...(ai ? { ai: true } : {}) };
    this.lines.push(l);
    if (this.lines.length > MAX_LINES) this.lines.splice(0, this.lines.length - MAX_LINES);
    for (const f of this.listeners) f(l);
  }

  private received(s: string) {
    this.rx += s;
    if (this.rx.length > MAX_RX_TEXT) {
      const cut = this.rx.length - MAX_RX_TEXT;
      this.rx = this.rx.slice(cut);
      this.rxBase += cut;
    }
    for (const w of this.rxWaiters) w();
    if (this.partialTimer) clearTimeout(this.partialTimer);
    this.partial += s;
    let i;
    while ((i = this.partial.indexOf("\n")) >= 0) {
      this.push("rx", this.partial.slice(0, i).replace(/\r$/, "").replace(/^\r/, ""));
      this.partial = this.partial.slice(i + 1);
    }
    if (this.partial) {
      this.partialTimer = setTimeout(() => {
        const p = this.partial.replace(/\r/g, "");
        this.partial = "";
        if (p) this.push("rx", p);
      }, PARTIAL_MS);
    }
  }

  /** Send one line (the line ending from the settings is added). Returns the mark to expect() from. */
  async send(text: string, by?: string, ai?: boolean): Promise<number> {
    const mark = this.mark;
    await this.port.write(text + EOL[this.settings.eol ?? "\r\n"]);
    this.push("tx", text, by, ai);
    return mark;
  }

  /**
   * Wait until what the DUT sent (after `from`, default: now) matches
   * `pattern`. Resolves with the match; rejects after `timeoutMs` with the
   * text seen, so a script can say what it got instead.
   */
  expect(pattern: RegExp | string, timeoutMs = 10_000, from = this.mark): Promise<{ match: string; groups: string[]; text: string; mark: number }> {
    const re = typeof pattern === "string" ? new RegExp(pattern) : pattern;
    return new Promise((resolve, reject) => {
      const test = () => {
        const text = this.rx.slice(Math.max(0, from - this.rxBase));
        const m = re.exec(text);
        if (!m) return false;
        done();
        resolve({ match: m[0], groups: m.slice(1).map((g) => g ?? ""), text, mark: from + m.index + m[0].length });
        return true;
      };
      const t = setTimeout(() => {
        done();
        const text = this.rx.slice(Math.max(0, from - this.rxBase));
        reject(new Error(`${this.settings.path}: no ${re} within ${timeoutMs / 1000} s; got ${text.length ? JSON.stringify(text.slice(-400)) : "nothing"}`));
      }, timeoutMs);
      const done = () => {
        clearTimeout(t);
        this.rxWaiters.delete(waiter);
      };
      const waiter = () => void test();
      if (test()) return;
      if (!this.open) {
        done();
        return reject(new Error(`${this.settings.path} is closed`));
      }
      this.rxWaiters.add(waiter);
    });
  }

  read(since = 0, limit = 500): ConsoleLine[] {
    const out = this.lines.filter((l) => l.n > since);
    return out.slice(-limit);
  }

  /** The scrollback as a log file: one line each, "<time> <dir> <text>". */
  logText(): string {
    const arrow = { rx: "<", tx: ">", info: "#" } as const;
    return this.lines.map((l) => `${l.at} ${arrow[l.dir]} ${l.text}${l.by ? `   [${l.by}]` : ""}`).join("\n") + "\n";
  }

  async close(): Promise<void> {
    if (this.partialTimer) clearTimeout(this.partialTimer);
    if (this.partial) this.push("rx", this.partial.replace(/\r/g, ""));
    this.partial = "";
    await this.port.close();
    for (const w of this.rxWaiters) w();
  }
}

/**
 * Keep a console's log with the unit: the file, its sidecar node, and a link
 * on the unit's log. Returns the path (relative to the knowledge base).
 */
export async function writeConsoleLog(root: string, c: { serial: string; settings: ConsoleSettings; text: string; openedAt: string; lines: number }, writer: Writer, at = new Date()): Promise<string> {
  if (!loadUnits(root).records.has(c.serial)) throw new Error(`No unit ${c.serial}`);
  const stamp = at.toISOString().replace(/[:.]/g, "-").replace(/Z$/, "");
  const port = basename(c.settings.path).replace(/[^A-Za-z0-9._-]+/g, "-");
  const path = resolveUnitPath(root, `${UNITS_DIR}/${c.serial}/console/${stamp}-${port}.log`);
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), c.text);
  const title = `Console log of ${c.serial} (${c.settings.path}, ${c.lines} lines)`;
  const node = {
    id: `console-${c.serial}-${stamp}`, kind: "console-log", title, at: at.toISOString(), from: c.openedAt,
    about: [{ unit: c.serial }],
    port: c.settings.path, line: describeLine(c.settings), lines: c.lines,
  };
  const r = await writeNode(root, { path: `${path}.json`, node }, writer);
  if (!r.written) throw new Error(r.message);
  await logUnitEvent(root, c.serial, { kind: "link", rel: "console", to: path, text: title }, writer, at.toISOString());
  return path;
}

const settingsPath = (serial: string) => `${UNITS_DIR}/${serial}/console.json`;

/** The console settings saved for a unit (or, failing that, its record's `dut` connection). */
export function unitConsoleSettings(root: string, serial: string): ConsoleSettings | undefined {
  const p = join(root, resolveUnitPath(root, settingsPath(serial)));
  if (existsSync(p)) {
    try {
      const raw = JSON.parse(readFileSync(p, "utf8")) as { console?: ConsoleSettings };
      if (raw.console?.path && raw.console.baud) return raw.console;
    } catch {
      // reported by the knowledge base check
    }
  }
  const dut = loadUnits(root).records.get(serial)?.dut;
  if (dut?.transport === "serial" && dut.path) return { path: dut.path, baud: dut.baud ?? 115200 };
  return undefined;
}

/** Remember which port and line a unit's console uses. */
export async function saveUnitConsoleSettings(root: string, serial: string, s: ConsoleSettings, writer: Writer): Promise<void> {
  if (!loadUnits(root).records.has(serial)) throw new Error(`No unit ${serial}`);
  const prev = unitConsoleSettings(root, serial);
  if (prev && JSON.stringify(prev) === JSON.stringify(s)) return;
  const r = await writeNode(root, { path: settingsPath(serial), node: { id: `console-settings-${serial}`, kind: "console-settings", title: `${serial} console: ${s.path} at ${describeLine(s)}`, about: [{ unit: serial }], console: s } }, writer);
  if (!r.written) throw new Error(r.message);
}
