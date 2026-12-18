/**
 * `zhinu system | unit | lab …`: the system level, unit records and the lab
 * bench from the command line (D0114–D0116), on a knowledge base folder, no
 * Zhinü session needed. This is also the ad-hoc route's way in for agents
 * where MCP isn't allowed: a CLI agent with a shell reads the device card
 * and records what it measured with these commands.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { applyRow, parseCellTable, pickRow, asBuilt, interconnectCsv, interconnectTable, asBuiltMarks, asBuiltNets, computeNetlist, describeEvent, describeSystem, describeUnit, resolveScan, travelerHtml, unitTree, findUnits, otherEnd, systemNetlist, UnitEventInput, type UnitType } from "@zhinu/core";
import type { Writer } from "@zhinu/kb";
import { createUnit, loadDesignAt, loadSerialConfig, loadUnits, logUnitEvent, resolveDesignDir } from "@zhinu/kb-zhinu";
import { findCellByRef, readCellTableText } from "@zhinu/kb-host";
import { applySupply, railLimitsFromFacts, DutConsole, describePort, fmtA, listSerialPorts, planSupply, startFakeDut, startFakeSupply, supplyAllOff, supplyRead, unitConsoleSettings, saveUnitConsoleSettings, writeConsoleLog } from "@zhinu/lab";
import { captureScope, describeCard, DMM_FUNCTIONS, type DmmFunction, FAKE_MODELS, type FakeModel, identify, keepScript, loadInstruments, readDmm, serialMismatch, setInstrumentStatus, InstrumentStatus, snapshot, startFake, statusOfCard, withInstrument, writeCapture, writeReading } from "@zhinu/lab";

export const benchUsage = `usage:
  zhinu system  <kb> <cell-dir> [--row R]         the netlist one layer up: nets crossing boards, problems (--row: one row of the cell's table, Q0007)
  zhinu system  <kb> <cell-dir> <block> <net|pin> what's on the other end (block A1, net VBAT or pin J1.3)
  zhinu system  <kb> <cell-dir> interconnect [csv] the interconnect table as JSON (boards, cables, connections, pin rows) or CSV, for your own script (D0126)
  zhinu unit list    <kb> [--cell DIR] [--rework REF] [--text T]
  zhinu unit show    <kb> <serial>
  zhinu unit create  <kb> <serial> --type board|assembly|cable|part [--cell DIR] [--revision R] [--row R: its cell's table row, Q0007]
  zhinu unit log     <kb> <serial> --event '<json>'   e.g. '{"kind":"rework","action":"wire","from":"U3.7","to":"R12.1","text":"…"}'
  zhinu unit as-built <kb> <serial> [--cell DIR]   the rework in effect, and where each bodge / cut is (D0119)
  zhinu unit traveler <kb> <serial> [out.html]      the printable traveler sheet, serial as a QR code (stdout when no file)
  zhinu unit scan    <kb> <text> [--create board|assembly|cable|part --cell DIR]   which unit a scanned traveler names; unknown serial: create it
  zhinu unit install <kb> <parent> <slot> <child>
  zhinu unit remove  <kb> <parent> <slot>
  zhinu lab list     <kb>
  zhinu lab card     <kb> <id>                       address, notes and scripts (the ad-hoc route starts here)
  zhinu lab identify <kb> <id>
  zhinu lab read     <kb> <id> <vdc|vac|idc|iac|res|fres|freq|cont|diode|cap> [--target NET] [--unit SERIAL]
  zhinu lab record   <kb> <target> <value> <unit> [--id INSTRUMENT] [--unit SERIAL]   a reading taken by hand or by your own script
  zhinu lab capture  <kb> <id> <ch[:net],…> [--unit SERIAL]
  zhinu lab status   <kb> <id> <status> [--text NOTE]
  zhinu lab keep     <kb> <id> <script-file>         keep a script that worked with the device
  zhinu lab simulate <DPO2014B|DSO2C10|34465A> [--port N]   run a simulated instrument until Ctrl+C
  zhinu lab simulate SUPPLY [--port N] [--serial [--protocol line]]   a simulated 3-channel supply (TCP, or a virtual serial port)
  zhinu lab simulate DUT                             a simulated DUT console on a virtual serial port
  zhinu lab ports                                    serial ports on this computer (USB vendor/product/serial)
  zhinu lab console  <kb> [--path /dev/ttyUSB0] [--baud 115200] [--unit SERIAL]   a terminal to the DUT; the log is kept with the unit
  zhinu lab supply   <kb> <id> status
  zhinu lab supply   <kb> <id> set <ch> <volts> <amps> [--unit SERIAL]   checked against the card's limits
  zhinu lab supply   <kb> <id> on|off <ch> | off all | measure <ch>
                     (--agent: each write is shown and needs a person's y on this terminal, or --yes from that person)
Writers: --actor <name> (a person) or --agent <model id> (an AI, for the person in --actor or git user.name).`;

export interface BenchFlags { actor?: string; agent?: string; type?: string; item?: string; revision?: string; row?: string; event?: string; target?: string; unit?: string; text?: string; rework?: string; id?: string; port?: string; design?: string; create?: string; path?: string; baud?: string; serial?: boolean; protocol?: string; yes?: boolean }

function gitUser(): string | undefined {
  try {
    return execFileSync("git", ["config", "user.name"], { encoding: "utf8" }).trim() || undefined;
  } catch {
    return undefined;
  }
}

function writer(f: BenchFlags): Writer {
  const person = f.actor ?? process.env.ZHINU_HUMAN ?? gitUser();
  const model = f.agent ?? process.env.ZHINU_AGENT_MODEL;
  if (model) return { kind: "agent", id: model, model, ...(process.env.ZHINU_AGENT_PROVIDER ? { provider: process.env.ZHINU_AGENT_PROVIDER } : {}), ...(person ? { onBehalfOf: person } : {}) };
  if (person) return { kind: "human", id: person };
  throw new Error("can't tell who is writing: pass --actor <name> or --agent <model id>, or set git config user.name");
}

const say = (s: string) => console.log(s);

export async function runSystem(args: string[], row?: string): Promise<number> {
  // `--row <row>`: the system as that row of its cell's table builds it (Qixi Q0007: an option's block filled or left out).
  const [kb, dirIn, block, what] = args;
  if (!kb || !dirIn) return (say(benchUsage), 1);
  const dir = resolveDesignDir(kb, dirIn);
  const base = loadDesignAt(kb, dir);
  if (!base) return (say(`No Zhinü design at ${dirIn} in ${kb}`), 1);
  const cell = findCellByRef(kb, dir);
  const tableText = cell ? readCellTableText(kb, cell.dir) : undefined;
  const applied = applyRow(base, tableText ? parseCellTable(tableText) : undefined, row);
  const p = applied.project;
  if (applied.row) say(`Row ${applied.row.row}${applied.applied.length ? `: ${applied.applied.join(", ")}` : ""}`);
  const sn = systemNetlist(p, (item) => loadDesignAt(kb, item), { item: dir, canonical: (item) => resolveDesignDir(kb, item) });
  if (block === "interconnect") {
    const t = interconnectTable(p, sn, (item) => loadDesignAt(kb, item));
    say(what === "csv" ? interconnectCsv(t, p.interconnect).trimEnd() : JSON.stringify(t, null, 2));
    return 0;
  }
  if (block !== undefined && what) {
    const nets = otherEnd(sn, block, what);
    say(nets.length ? nets.map((n) => `${n.members.map((m) => `${m.path || "system"}:${m.net}`).join(" = ")}  via ${n.pins.map((x) => `${x.path}:${x.pin}`).join(", ")}`).join("\n") : `${what} on ${block} doesn't leave the board`);
    return 0;
  }
  say(describeSystem(sn));
  return sn.problems.some((x) => x.severity === "error") ? 1 : 0;
}

export async function runUnit(args: string[], f: BenchFlags): Promise<number> {
  const [sub, kb, a, b, c] = args;
  if (!sub || !kb) return (say(benchUsage), sub ? 1 : 0);
  const data = () => loadUnits(kb);
  switch (sub) {
    case "list": {
      const d = data();
      const q = { ...(f.item ? { item: f.item } : {}), ...(f.rework ? { rework: f.rework } : {}), ...(f.text ? { text: f.text } : {}) };
      const list = Object.keys(q).length ? findUnits(d, q) : [...d.records.keys()].sort();
      say(list.map((s) => `${s}: ${d.records.get(s)?.title ?? ""} (${d.records.get(s)?.type})`).join("\n") || "No units.");
      return 0;
    }
    case "show":
      if (!a) break;
      say(describeUnit(data(), a));
      return data().records.has(a) ? 0 : 1;
    case "create": {
      if (!a || !f.type) break;
      const item = f.item ? resolveDesignDir(kb, f.item) : undefined;
      const design = item ? loadDesignAt(kb, item) : undefined;
      // A configurable cell's unit records its row (Qixi Q0007): asked for when the cell has a table.
      const cell = item ? findCellByRef(kb, item) : undefined;
      const tt = cell ? readCellTableText(kb, cell.dir) : undefined;
      const table = tt ? parseCellTable(tt) : undefined;
      if (table?.rows.length && !f.row) return (say(`${cell!.id} has a table: say which row this unit is built as (--row ${table.rows.map((r) => r.row).join(" | ")})`), 1);
      if (f.row && !table) return (say(`${cell?.id ?? f.item ?? "This cell"} has no table, so no row "${f.row}"`), 1);
      const row = f.row && table ? pickRow(table, f.row)!.row : undefined;
      const r = await createUnit(kb, { serial: a, type: f.type as UnitType, ...(item ? { item } : {}), ...(design ? { design: design.name } : {}), ...(f.revision ? { revision: f.revision } : {}), ...(row ? { row } : {}) }, writer(f));
      say(r.message);
      return r.written ? 0 : 1;
    }
    case "log": {
      if (!a || !f.event) break;
      const ev = UnitEventInput.parse(JSON.parse(f.event));
      if (ev.kind === "install" || ev.kind === "remove") return (say("Use zhinu unit install / remove: they check the slot"), 1);
      const r = await logUnitEvent(kb, a, ev, writer(f));
      say(r.message);
      return r.written ? 0 : 1;
    }
    case "as-built": {
      if (!a) break;
      const d = data();
      const rec = d.records.get(a);
      if (!rec) return (say(`No unit ${a}`), 1);
      const dir = f.design ?? rec.item;
      const p = dir ? loadDesignAt(kb, dir) : undefined;
      const rw = asBuilt(d, a);
      say(`${a}: ${rw.length} rework in effect${p ? ` (design ${dir})` : ""}`);
      if (!p) return (say(rw.map((e) => describeEvent(e)).join("\n")), 0);
      const base = computeNetlist(p).nets;
      for (const m of asBuiltMarks(p, base.map((n) => n.name), d, a)) say(`- ${m.label} [${m.id}]${m.unplaced.length ? `  (not in the design: ${m.unplaced.join(", ")})` : ""}`);
      const built = asBuiltNets(p, base, d, a);
      for (const x of built.changes) say(`nets: ${x.text}`);
      for (const x of built.skipped) say(`not applied to nets: ${x.why}`);
      return 0;
    }
    case "traveler": {
      if (!a) break;
      const d = data();
      const record = d.records.get(a);
      if (!record) return (say(`No unit ${a}`), 1);
      const slots = unitTree(d, a).children.map((x) => ({ slot: x.slot!, ...(x.record?.item ? { item: x.record.item } : {}), occupant: x.serial }));
      const html = travelerHtml({ record, slots, rework: asBuilt(d, a).map(describeEvent), at: new Date().toISOString() });
      if (b) {
        writeFileSync(b, html);
        say(`Wrote ${b}`);
      } else process.stdout.write(html);
      return 0;
    }
    case "scan": {
      if (!a) break;
      const d = data();
      const r = resolveScan(d, args.slice(2).join(" "), loadSerialConfig(kb));
      if (r.found) return (say(`${r.serial}: found (${r.how}).`), 0);
      say(`${r.why}${r.candidates.length ? ` Similar: ${r.candidates.join(", ")}.` : ""}`);
      if (f.create && r.creatable && r.serial) {
        const design = f.item ? loadDesignAt(kb, f.item) : undefined;
        const w = await createUnit(kb, { serial: r.serial, type: f.create as UnitType, ...(f.item ? { item: f.item } : {}), ...(design ? { design: design.name } : {}) }, writer(f));
        say(w.message);
        return w.written ? 0 : 1;
      }
      return 1;
    }
    case "install": {
      if (!a || !b || !c) break;
      const { checkInstall } = await import("@zhinu/core");
      const ok = checkInstall(data(), a, b, c);
      if (!ok.ok) return (say(`Not installed: ${ok.reason}`), 1);
      say((await logUnitEvent(kb, a, { kind: "install", slot: b, child: c }, writer(f))).message);
      return 0;
    }
    case "remove": {
      if (!a || !b) break;
      const { unitTree } = await import("@zhinu/core");
      const child = unitTree(data(), a).children.find((x) => x.slot === b)?.serial;
      if (!child) return (say(`Nothing is in ${a} ${b}`), 1);
      say((await logUnitEvent(kb, a, { kind: "remove", slot: b, child, ...(f.text ? { reason: f.text } : {}) }, writer(f))).message);
      return 0;
    }
  }
  say(benchUsage);
  return 1;
}

/** A person at this terminal approves an agent's hardware action (D0118); without a terminal, only --yes. */
async function personSays(question: string, f: BenchFlags): Promise<boolean> {
  if (!f.agent && !process.env.ZHINU_AGENT_MODEL) return true;
  if (f.yes) return true;
  if (!process.stdin.isTTY) return (say(`${question}\nNot done: an agent's hardware action needs a person's yes (on a terminal, or --yes).`), false);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const a = await new Promise<string>((res) => rl.question(`${question}\nAllow? [y/N] `, res));
  rl.close();
  return /^y(es)?$/i.test(a.trim());
}

export async function runLab(args: string[], f: BenchFlags): Promise<number> {
  const [sub, kb, a, b, c] = args;
  if (sub === "simulate" && kb === "SUPPLY") {
    const fake = await startFakeSupply({ ...(f.serial ? { transport: "serial" as const } : {}), ...(f.protocol === "line" ? { protocol: "line" as const } : {}), ...(f.port ? { port: Number(f.port) } : {}) });
    say(`Simulated supply (serial ${fake.serial}, 3 channels: 30 V/3 A, 30 V/3 A, 6 V/3 A, 50 Ω load each) ${fake.path ? `on ${fake.path}${fake.protocol === "line" ? " (Korad-style line protocol: card driver line-supply, preset korad, eol \"\", replyEnd idle)" : " (SCPI, any baud)"}` : `listening on ${fake.host}:${fake.port}`}. Ctrl+C stops it.`);
    await new Promise(() => undefined);
    return 0;
  }
  if (sub === "simulate" && kb === "DUT") {
    const dut = await startFakeDut();
    say(`Simulated DUT console on ${dut.path} (any baud). Try: zhinu lab console <kb> --path ${dut.path}. Ctrl+C stops it.`);
    await new Promise(() => undefined);
    return 0;
  }
  if (sub === "ports") {
    const ports = listSerialPorts();
    say(ports.length ? ports.map(describePort).join("\n") : "No serial ports found (plug in the adapter; ls /dev/ttyUSB* /dev/ttyACM*).");
    return 0;
  }
  if (sub === "simulate") {
    const model = kb as FakeModel;
    if (!FAKE_MODELS[model]) return (say(`Simulated models: ${Object.keys(FAKE_MODELS).join(", ")}`), 1);
    const fake = await startFake(model, f.port ? { port: Number(f.port) } : {});
    say(`Simulated ${model} (serial ${fake.serial}) listening on ${fake.host}:${fake.port}. Ctrl+C stops it.`);
    await new Promise(() => undefined);
    return 0;
  }
  if (!sub || !kb) return (say(benchUsage), sub ? 1 : 0);
  const card = (id?: string) => {
    const x = loadInstruments(kb).find((i) => i.id === id);
    if (!x) throw new Error(`No instrument ${id} in ${kb}/lab/instruments/`);
    return x;
  };
  switch (sub) {
    case "list":
      say(loadInstruments(kb).map((i) => `${i.id}: ${i.name} (${i.kind}${i.model ? `, ${i.model}` : ""}${i.serial ? ` SN ${i.serial}` : ""}${i.asset ? `, asset ${i.asset}` : ""}) ${statusOfCard(i)}`).join("\n") || "No instruments.");
      return 0;
    case "card":
      say(describeCard(kb, card(a)));
      return 0;
    case "identify": {
      const ca = card(a);
      const idn = await withInstrument(ca, identify);
      say(`${idn.manufacturer} ${idn.model}, serial ${idn.serial}, firmware ${idn.firmware}`);
      const m = serialMismatch(ca, idn);
      if (m) say(m);
      return 0;
    }
    case "read": {
      const ca = card(a);
      if (!b || !(b in DMM_FUNCTIONS)) break;
      const r = await readDmm(ca, b as DmmFunction);
      say(`${r.value} ${r.unit}`);
      if (f.target) say(await writeReading(kb, { ...(f.unit ? { serial: f.unit } : {}), target: f.target, value: r.value, unit: r.unit, quantity: DMM_FUNCTIONS[b as DmmFunction].label, instrument: snapshot(ca, r.idn, `driver ${r.driver}`) }, writer(f)));
      return 0;
    }
    case "record": {
      if (!a || !b || !c) break;
      const ca = f.id ? card(f.id) : undefined;
      say(await writeReading(kb, { ...(f.unit ? { serial: f.unit } : {}), target: a, value: Number(b), unit: c, ...(ca ? { instrument: snapshot(ca, undefined, f.agent ? "script" : "manual") } : {}), ...(f.text ? { text: f.text } : {}) }, writer(f)));
      return 0;
    }
    case "capture": {
      if (!b) break;
      const ca = card(a);
      const labels = b.split(",").map((x) => {
        const [ch, net] = x.split(":");
        return { channel: Number(ch), ...(net ? { net } : {}) };
      });
      const cap = await captureScope(ca, labels.map((l) => l.channel));
      const rec = await writeCapture(kb, { card: ca, idn: cap.idn, driver: cap.driver, waves: cap.waves, labels, settings: cap.settings, ...(f.unit ? { serial: f.unit } : {}) }, writer(f));
      say(`Captured into ${rec.path}`);
      return 0;
    }
    case "status": {
      if (!a || !b) break;
      const st = InstrumentStatus.parse(b);
      say((await setInstrumentStatus(kb, a, st, f.text, writer(f))).message);
      return 0;
    }
    case "keep": {
      if (!a || !b) break;
      say(`Kept as ${keepScript(kb, a, b.split("/").pop()!, readFileSync(b, "utf8"), writer(f))}`);
      return 0;
    }
    case "console": return runConsole(kb, f);
    case "supply": {
      const ca = card(a);
      const ch = Number(c);
      const show = (x: { channel: number; volts: number; currentLimit: number; output: boolean; measuredVolts?: number; measuredCurrent?: number; mode: string }) => `CH${x.channel}: set ${x.volts} V, limit ${fmtA(x.currentLimit)}, ${x.output ? `ON, ${x.measuredVolts?.toFixed(3) ?? "?"} V ${x.measuredCurrent !== undefined ? fmtA(x.measuredCurrent) : "?"} (${x.mode})` : "off"}`;
      if (b === "status") {
        say((await supplyRead(ca)).channels.map(show).join("\n"));
        return 0;
      }
      if (b === "off" && c === "all") {
        const r = await supplyAllOff(ca);
        say(r.confirmed ? `${ca.name}: all outputs off (read back).` : `${ca.name}: "off" sent, but it can't report its outputs: check by hand.`);
        return 0;
      }
      if (b === "measure" && ch) {
        say(show((await supplyRead(ca, [ch])).channels[0]!));
        return 0;
      }
      const req = b === "set" && ch ? { channel: ch, volts: Number(args[5]), currentLimit: Number(args[6]) } : (b === "on" || b === "off") && ch ? { channel: ch, output: b === "on" } : undefined;
      if (!req) break;
      // The rails' limits from the design's knowledge (D0118): the unit's design, so they apply to people too.
      const design = f.unit ? (() => {
        const item = loadUnits(kb).records.get(f.unit!)?.item;
        if (!item) throw new Error(`${f.unit} has no record with a design in ${kb}`);
        return loadDesignAt(kb, item);
      })() : undefined;
      if (!f.unit && Object.values(ca.supply?.limits ?? {}).some((l) => l.rail)) say("(no --unit: only the card's limits are checked, not the rails' limits from the design)");
      const facts = design ? Object.values(design.knowledge ?? {}).filter((x) => !x.retired) : [];
      const railFor = (n: number) => {
        const rail = ca.supply?.limits?.[String(n)]?.rail;
        return rail && design ? railLimitsFromFacts(facts, rail) : undefined;
      };
      if (req.output !== false) {
        const p = await planSupply(ca, req, railFor);
        if (!p.check.ok) return (say(`Refused, nothing sent: ${p.check.problems.join("; ")}`), 1);
        if (!(await personSays(p.summary, f))) return (say("Not done."), 1);
      }
      const r = await applySupply(ca, req, railFor);
      say(show(r.after));
      return 0;
    }
  }
  say(benchUsage);
  return 1;
}

/** `zhinu lab console`: a terminal to the DUT, timestamped; on exit the log is kept with the unit (D0118). */
async function runConsole(kb: string, f: BenchFlags): Promise<number> {
  const saved = f.unit ? unitConsoleSettings(kb, f.unit) : undefined;
  const path = f.path ?? saved?.path;
  if (!path) return (say(`Which port? --path /dev/ttyUSB0 (zhinu lab ports lists them)${f.unit ? `; ${f.unit} has none saved yet` : ""}`), 1);
  const settings = { ...(f.path ? {} : saved), path, baud: f.baud ? Number(f.baud) : (f.path ? undefined : saved?.baud) ?? 115200 };
  const w = f.unit ? writer(f) : undefined;
  // An agent's lines are hardware actions: a person allows agents for this console (until it closes), as
  // "Agents may type" in the Lab panel; the console reads stdin, so it can't also ask per line.
  if (f.agent && !(await personSays(`Allow agent ${f.agent} to send lines to the DUT on ${path} until this console closes?`, f))) return (say("Not opened."), 1);
  const c = await DutConsole.open("cli", settings, f.unit);
  if (f.unit && w) await saveUnitConsoleSettings(kb, f.unit, settings, w);
  c.onLine((l) => {
    if (l.dir === "tx") return;
    process.stdout.write(`${l.at.slice(11, 23)} ${l.dir === "info" ? "# " : ""}${l.text}\n`);
  });
  say(`Console on ${path} at ${settings.baud}. Type a line and Enter to send; Ctrl+D or Ctrl+C ends${f.unit ? ` and keeps the log with ${f.unit}` : ""}.`);
  const rl = createInterface({ input: process.stdin });
  await new Promise<void>((resolve) => {
    rl.on("line", async (line) => {

      await c.send(line, w ? (w.kind === "agent" ? w.model ?? w.id : w.id) : undefined).catch((e: Error) => say(e.message));
    });
    rl.on("close", resolve);
    process.once("SIGINT", () => rl.close());
  });
  await c.close();
  if (f.unit && w) say(`Log kept as ${await writeConsoleLog(kb, { serial: f.unit, settings: c.settings, text: c.logText(), openedAt: c.openedAt, lines: c.lines.length }, w)}`);
  return 0;
}
