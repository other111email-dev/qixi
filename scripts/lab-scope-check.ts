/**
 * What does an instrument answer, and does Qixi's driver read it right? For one nobody has tried, over USB or LAN,
 * with Qixi's own connection and driver and nothing of the knowledge base:
 *
 *   node scripts/lab-scope-check.ts --path /dev/usbtmc1 [--save <folder>]
 *   node scripts/lab-scope-check.ts --host <address> [--port 5025] [--save <folder>]
 *
 * It asks its name, says which driver Qixi would pick, reads what that driver can read, and takes three traces where it
 * is a scope. It is done within a minute. --save keeps each question with its raw answer, how it came in pieces and how
 * long it took, so that a driver can be put right away from the instrument and the answers become test data. The serial
 * number is blanked in all of it.
 *
 * It changes nothing: a command that isn't a question is refused here, whatever the driver wants, and a meter isn't
 * read (its driver's question sets the function and range). Only the driver's own questions are asked, and *IDN?, and
 * after a question without an answer the driver's link check (*OPC? for most). Two things only on request:
 * --transfer-setup  some scopes (Tektronix) must first be told which channel to send and in what form. That changes no
 *                   acquisition, trigger or output setting (D0465), but these transfer settings (HEADer, DATa:…) stay
 *                   changed afterwards.
 * --error-list      after something went wrong, ask what the instrument says of it, where the driver knows how. Reading
 *                   an entry takes it off the instrument's own list.
 *
 * Exit code: 0 all answered, 1 something didn't, 2 wrong use.
 */
import { mkdirSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { connect, type ConnectionInfo, describeWaves, type Driver, driverFor, Framed, type Idn, knownMaker, parseIdn, type ScopeSettings, type Transport } from "../packages/lab/src/index.ts";

const usage = "node scripts/lab-scope-check.ts --path /dev/usbtmc1 | --host <address> [--port 5025]  [--save <new or empty folder>] [--transfer-setup] [--error-list]";
/** Stop asking after this long; the last question may take some seconds more. */
const BUDGET_MS = 32_000;

interface Asked {
  question: string;
  ms: number;
  /** The answer as text, where it is text; its raw bytes are in `file`. */
  answer?: string;
  file?: string;
  bytes: number;
  /** The size of each read. */
  pieces: number[];
  error?: string;
  /** Asked again this often in a row with the same answer ("nothing yet"); ms is of all of them. */
  times?: number;
}

/** The driver's connection: refuses what isn't a question, writes down the rest, and never waits past the end. */
class Watched implements Transport {
  readonly asked: Asked[] = [];
  readonly raw: Buffer[] = [];
  readonly refused = new Set<string>();
  /** After a question without an answer, go on with the next one (the answer given to the driver is then "0" and is shown as none). */
  goOn = false;
  private silent = 0;
  private chunks: Uint8Array[] = [];
  private t: Framed;
  private until: number;
  private allowed: RegExp | undefined;
  constructor(t: Framed, until: number) {
    this.t = t;
    this.until = until;
    t.timeoutMs = 5000;
    t.onBytes = (b) => this.chunks.push(b.slice());
  }
  get label() {
    return this.t.label;
  }
  allow(re: RegExp | undefined) {
    this.allowed = re;
  }
  async write(cmd: string): Promise<void> {
    if (!this.allowed?.test(cmd)) {
      this.refused.add(cmd);
      throw new Error(`"${cmd}" isn't a question, so it wasn't sent`);
    }
    await this.t.write(cmd);
  }
  private async ask<T>(q: string, run: () => Promise<T>, text: (r: T) => string | undefined): Promise<T> {
    if (!q.split(";").every((c) => /^\s*[*:\w]+\?(\s|$)/.test(c))) {
      this.refused.add(q);
      throw new Error(`"${q}" isn't a question, so it wasn't sent`);
    }
    if (Date.now() > this.until) throw new OutOfTime("the minute is over");
    this.chunks = [];
    const start = performance.now();
    const note = (more: Partial<Asked>) => {
      const raw = Buffer.concat(this.chunks);
      const last = this.asked.at(-1);
      if (last && last.question === q && !last.error && !more.error && raw.equals(this.raw.at(-1)!)) {
        last.times = (last.times ?? 1) + 1;
        last.ms += Math.round(performance.now() - start);
        return;
      }
      this.raw.push(raw);
      this.asked.push({ question: q, ms: Math.round(performance.now() - start), bytes: raw.length, pieces: this.chunks.map((c) => c.length), ...more });
    };
    try {
      const r = await run();
      const a = text(r);
      note(a === undefined ? {} : { answer: a });
      return r;
    } catch (e) {
      note({ error: (e as Error).message });
      throw e;
    }
  }
  async query(cmd: string): Promise<string> {
    try {
      const r = await this.ask(cmd, () => this.t.query(cmd), (x) => x);
      this.silent = 0;
      return r;
    } catch (e) {
      // Two in a row: the rest won't answer either, and each costs seconds.
      if (++this.silent >= 2 || !this.goOn || this.refused.has(cmd) || e instanceof OutOfTime) throw e;
      return "0";
    }
  }
  queryBlock(cmd: string): Promise<Uint8Array> {
    return this.ask(cmd, () => this.t.queryBlock(cmd), () => undefined);
  }
  queryMessage(cmd: string, sizeOf: (b: Uint8Array) => number | undefined): Promise<Uint8Array> {
    return this.ask(cmd, () => this.t.queryMessage(cmd, sizeOf), () => undefined);
  }
  close(): Promise<void> {
    return this.t.close();
  }
}
class OutOfTime extends Error {}

/**
 * Serial numbers replaced by as many X, in text and in raw bytes: the third part of a name in four parts, whatever is
 * marked as one (SN:123, S/N 123, Serial 123), and in a name of fewer parts any run with five digits or more in a row.
 */
function blanker(name: string) {
  const known = new Set<string>();
  const marked = /\b(S\/?N|serial(?:\s*(?:no\.?|number|#))?)([\s:=#]*)([\w-]*\d[\w-]*)/gi;
  const fields = name.split(",").map((x) => x.trim());
  for (const m of name.matchAll(marked)) known.add(m[3]!);
  if (fields.length >= 3) known.add(fields[2]!);
  else for (const m of name.matchAll(/[\w-]*\d{5,}[\w-]*/g)) known.add(m[0]);
  const x = (s: string) => "X".repeat(s.length);
  const text = (s: string, question = "") => {
    let t = s.replace(marked, (_m, a: string, sep: string, no: string) => a + sep + x(no));
    // A short one ("0", "123") is only blanked in the name itself: elsewhere it is part of other numbers.
    for (const k of known) if (k.length >= 5) t = t.replaceAll(k, x(k));
    if (!/^\s*\*IDN\?/i.test(question)) return t;
    if (fields.length >= 3) return t.replace(/^([^,]*,[^,]*,)(\s*)([^,\r\n]*)/, (_m, a: string, sp: string, no: string) => a + sp + x(no));
    return t;
  };
  return { text, bytes: (b: Uint8Array, question: string) => Buffer.from(text(Buffer.from(b).toString("latin1"), question), "latin1") };
}

export async function check(c: ConnectionInfo, o: { save?: string; transferSetup?: boolean; errorList?: boolean; say: (line: string) => void; budgetMs?: number }): Promise<number> {
  const { say } = o;
  const start = Date.now();
  const until = start + (o.budgetMs ?? BUDGET_MS);
  if (o.save && existsSync(o.save) && readdirSync(o.save).length) {
    say(`${o.save} isn't empty: give a new folder, so nothing is written over`);
    return 2;
  }
  let t: Watched;
  try {
    t = new Watched((await connect(c)) as Framed, until);
  } catch (e) {
    say((e as Error).message);
    return 1;
  }
  let bad = 0;
  let idn: Idn = { manufacturer: "", model: "", serial: "", firmware: "" };
  let blank = blanker("");
  const step = async <T,>(what: string, run: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await run();
    } catch (e) {
      bad++;
      say(`${what}: ${blank.text((e as Error).message)}`);
      return undefined;
    }
  };
  /** What it says went wrong, after something did. */
  const errorOf = async () => {
    const q = o.errorList ? d?.errorList : undefined;
    if (q) await step("Its error list", async () => say(`Its error list says (this entry is now off it): ${blank.text(await t.query(q))}`));
    else if (o.errorList) say("Qixi doesn't know how to ask this instrument for its error list, so it isn't asked.");
  };

  const name = await step("Its name (*IDN?)", () => t.query("*IDN?"));
  let d: Driver | undefined;
  if (name !== undefined) {
    const said = parseIdn(name);
    blank = blanker(name);
    idn = knownMaker(said);
    d = driverFor(idn);
    say(`Name: ${blank.text(name, "*IDN?")}`);
    if (idn.manufacturer !== said.manufacturer) say(`Maker shown in Qixi: ${idn.manufacturer}`);
    say(`Driver: ${d.id}, ${d.label}`);
  } else say("Without a name Qixi picks no driver.");

  if (d) {
    const drv = d;
    t.allow(o.transferSetup ? drv.scope?.transferSetup : undefined);
    const failedBefore = () => t.asked.filter((a) => a.error).length;
    if (drv.scope) {
      const from = t.asked.length;
      t.goOn = true;
      const settings = await step("Settings", () => drv.scope!.settings(t));
      t.goOn = false;
      for (const a of t.asked.slice(from)) say(`  ${a.question} ${a.error ? `no answer (${blank.text(a.error)})` : blank.text(a.answer ?? "")}  [${a.ms} ms]`);
      const silent = t.asked.slice(from).filter((a) => a.error).length;
      bad += silent;
      if (silent) await errorOf();
      const on = channelsOn(settings);
      for (let i = 1; i <= 3 && Date.now() < until; i++) {
        const t0 = performance.now();
        const waves = await step(`Trace ${i}`, () => drv.scope!.capture(t, on));
        if (waves) say(`Trace ${i}: ${describeWaves(waves)} ${waves.map((w) => `${w.y.length} points, ${w.dt} s apart`).join("; ")}, ${Math.round(performance.now() - t0)} ms`);
        else {
          await errorOf();
          break;
        }
      }
    } else if (drv.supply) {
      const supply = drv.supply;
      const n = supply.ratings({}, idn).length;
      t.goOn = true;
      for (let ch = 1; ch <= n && Date.now() < until; ch++) {
        const before = failedBefore();
        const s = await step(`Channel ${ch}`, () => supply.read(t, ch, {}));
        const silent = failedBefore() - before;
        bad += silent;
        if (s && silent) say(`Channel ${ch}: ${silent} of its questions had no answer`);
        else if (s) say(`Channel ${ch}: ${JSON.stringify(s)}`);
      }
      t.goOn = false;
      if (failedBefore()) await errorOf();
    } else if (drv.dmm) say("A meter: its driver's questions set the function and range, so nothing is read here.");
    else say("Qixi has no driver for it, so nothing more is asked.");
  }
  if (o.transferSetup && d?.scope?.transferSetup) say("The scope's transfer settings (which channel it sends and in what form) were changed and stay so.");
  if (t.refused.size) say(`Not sent, because it isn't a question: ${[...t.refused].join(", ")}.${d?.scope?.transferSetup && !o.transferSetup ? " With --transfer-setup the driver may tell the scope which channel to send and in what form; it changes no acquisition, trigger or output setting, but stays changed." : ""}`);
  await t.close().catch(() => undefined);

  if (o.save) {
    mkdirSync(o.save, { recursive: true });
    const questions = t.asked.map((a, i) => {
      const file = `${String(i + 1).padStart(3, "0")}.bin`;
      const raw = t.raw[i]!;
      if (raw.length) writeFileSync(join(o.save!, file), blank.bytes(raw, a.question));
      return { ...a, ...(a.answer !== undefined ? { answer: blank.text(a.answer, a.question) } : {}), ...(a.error ? { error: blank.text(a.error) } : {}), ...(raw.length ? { file } : {}) };
    });
    const about = { maker: idn.manufacturer, model: idn.model, firmware: idn.firmware, driver: d?.id ?? null, connection: c.transport, at: new Date(start).toISOString(), transferSetup: !!o.transferSetup, questions };
    writeFileSync(join(o.save, "answers.json"), `${JSON.stringify(about, null, 2)}\n`);
    say(`Kept ${questions.length} questions and their answers in ${o.save} (serial number blanked).`);
  }
  say(`${bad ? "Not everything answered" : "Everything answered"}, ${((Date.now() - start) / 1000).toFixed(1)} s.`);
  return bad ? 1 : 0;
}

/** The channels that are on, or CH1 when the scope didn't say. */
function channelsOn(s: ScopeSettings | undefined): number[] {
  const on = Object.entries(s?.channels ?? {}).filter(([, c]) => c.enabled).map(([k]) => Number(k));
  return on.length ? on : [1];
}

if (import.meta.main) {
  let v: { path?: string; host?: string; port?: string; save?: string; "transfer-setup"?: boolean; "error-list"?: boolean };
  try {
    v = parseArgs({ options: { path: { type: "string" }, host: { type: "string" }, port: { type: "string" }, save: { type: "string" }, "transfer-setup": { type: "boolean" }, "error-list": { type: "boolean" } } }).values;
  } catch (e) {
    console.error(`${(e as Error).message}\n${usage}`);
    process.exit(2);
  }
  const port = v.port === undefined ? undefined : Number(v.port);
  if (!v.path === !v.host || (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536))) {
    console.error(usage);
    process.exit(2);
  }
  const c: ConnectionInfo = v.path ? { transport: "usbtmc", path: v.path } : { transport: "tcp", host: v.host!, ...(port ? { port } : {}) };
  process.exit(await check(c, { ...(v.save ? { save: v.save } : {}), transferSetup: !!v["transfer-setup"], errorList: !!v["error-list"], say: (l) => console.log(l) }));
}
