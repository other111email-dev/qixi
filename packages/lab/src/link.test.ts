/**
 * What happens after an instrument didn't answer: a command ("output off" above all) still goes out at once, a question
 * gets its own answer or none, and a scope's trace doesn't hang on its settings.
 */
import { createServer } from "node:net";
import { afterEach, expect, it } from "vitest";
import { applySupply, captureScope, connect, describeWaves, InstrumentCard, looksLikeName, setupScope, simulatedUsbtmc, startFake, supplyAllOff, type UsbtmcPort } from "./index.ts";

const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
});
const gone = () => Object.assign(new Error("read"), { code: "ETIMEDOUT" });
let n = 0;
const usb = (port: () => UsbtmcPort) => {
  const path = `test:link:${++n}`;
  simulatedUsbtmc.set(path, port);
  closers.push(() => simulatedUsbtmc.delete(path));
  return path;
};

/** A supply over USB that takes commands but answers nothing any more once a voltage is set. */
const mutedSupply = () => {
  const s = { on: true, mute: false, id: "1", log: [] as string[] };
  let v = "1.0", out = "";
  const path = usb(() => ({
    id: s.id,
    write: async (b) => {
      const c = Buffer.from(b).toString().trim();
      s.log.push(c);
      if (/^VOLTage \+/.test(c)) [v, s.mute] = [c.split(" ")[1]!, true];
      if (c === "OUTPut OFF") s.on = false;
      const answers: Record<string, string> = { "*IDN?": "Keysight,E36312A,S1,1", "*OPC?": "1", "VOLTage?": v, "CURRent?": "0.1", "OUTPut?": s.on ? "1" : "0", "MEASure:VOLTage?": v, "MEASure:CURRent?": "0.01", "VOLTage:PROTection?": "6", "SYSTem:ERRor?": '+0,"No error"' };
      out = answers[c] ?? "";
    },
    read: async (into) => {
      if (s.mute || !out) throw gone();
      const b = Buffer.from(`${out}\n`);
      into.set(b);
      out = "";
      return b.length;
    },
    close: async () => undefined,
  }));
  const card = InstrumentCard.parse({ id: `psu${n}`, name: "PSU", kind: "supply", manufacturer: "Keysight", model: "E36312A", connection: { transport: "usbtmc", path } });
  return { s, card };
};

it("a supply that stops answering is still switched off, and before anything is asked", async () => {
  const { s, card } = mutedSupply();
  await expect(applySupply(card, { channel: 1, volts: 5 })).rejects.toThrow(/"Off" was sent to CH1, but the supply doesn't say whether it is off: check it by hand/);
  expect(s.on).toBe(false);
  const after = s.log.slice(s.log.findIndex((l) => l.startsWith("VOLTage +")) + 1);
  // One question had no answer; nothing more is asked before OFF.
  expect(after.slice(0, 3)).toEqual(["SYSTem:ERRor?", "INSTrument:NSELect 1", "OUTPut OFF"]);
});

it("all off reaches a supply that no longer answers, first thing", async () => {
  const { s, card } = mutedSupply();
  s.mute = true;
  await expect(supplyAllOff(card)).rejects.toThrow(/"all off" was sent, but the supply doesn't say whether it is off .*switch it off by hand/);
  expect(s.log.slice(0, 2)).toEqual(["INSTrument:NSELect 1", "OUTPut OFF"]);
  expect(s.on).toBe(false);
  // Again, on a link already known to be in trouble.
  s.log.length = 0;
  s.on = true;
  await expect(supplyAllOff(card)).rejects.toThrow(/by hand/);
  expect(s.log.slice(0, 2)).toEqual(["INSTrument:NSELect 1", "OUTPut OFF"]);
  // Plugged in again it starts afresh: no questions of the link's own.
  Object.assign(s, { mute: false, on: true, id: "2" });
  s.log.length = 0;
  expect((await supplyAllOff(card)).confirmed).toBe(true);
  expect(s.log.slice(0, 4)).toEqual(["INSTrument:NSELect 1", "OUTPut OFF", "*OPC?", "*IDN?"]);
});

it("in a line with both, the command goes out before the link is checked", async () => {
  const { s, card } = mutedSupply();
  const t = await connect(card.connection);
  s.mute = true;
  await expect(t.query("CURRent?")).rejects.toThrow(/no answer/);
  s.log.length = 0;
  await expect(t.query("OUTPut OFF;*OPC?")).rejects.toThrow(/stopped answering/);
  expect(s.log[0]).toBe("OUTPut OFF");
});

/** Answers come in the order asked, the first one a question too late. */
const lateAnswers = (answers: Record<string, string>, first = 1) => {
  const q: string[] = [];
  let silent = first;
  return usb(() => ({
    write: async (b) => {
      const a = answers[Buffer.from(b).toString().trim()];
      if (a !== undefined) q.push(`${a}\n`);
    },
    read: async (into) => {
      if (silent-- > 0 || !q.length) throw gone();
      const b = Buffer.from(q.shift()!);
      into.set(b);
      return b.length;
    },
    close: async () => undefined,
  }));
};

it("a late answer is never given to another question: a trace in numbers, a name, a number", async () => {
  const answers = { "*IDN?": "TEKTRONIX,DPO2014B,X,1", "*OPC?": "1", "CURVe?": "1,2,3,4,5", "CH1:SCAle?": "0.5", "CH1:OFFSet?": "2", "CH2:SCAle?": "1" };
  for (const late of ["CURVe?", "*IDN?", "CH2:SCAle?"]) {
    const t = await connect({ transport: "usbtmc", path: lateAnswers(answers) });
    await expect(t.query(late)).rejects.toThrow(/no answer/);
    expect(await t.query("CH1:SCAle?"), late).toBe("0.5");
    expect(await t.query("CH1:OFFSet?"), late).toBe("2");
  }
  // An instrument that doesn't pass the second question isn't believed.
  const t = await connect({ transport: "usbtmc", path: lateAnswers({ ...answers, "*OPC?": "?" }) });
  await expect(t.query("CURVe?")).rejects.toThrow();
  await expect(t.query("CH1:SCAle?")).rejects.toThrow(/Unplug/);
});

it("what counts as a name", () => {
  for (const s of ["TEKTRONIX,DPO2014B,X,1", "undefined, DSO2C10, 1, 2.0.0", "Keysight Technologies,34465A,1,A.03"]) expect(looksLikeName(s), s).toBe(true);
  for (const s of ["1,2,3,4,5", "1.0E+05,2.0E-03,3,4", "+0.5", "1", ",,,"]) expect(looksLikeName(s), s).toBe(false);
});

it("over LAN a late answer is left behind with its connection", async () => {
  let connections = 0;
  const srv = createServer((s) => {
    connections++;
    s.on("error", () => undefined);
    s.on("data", (d) => {
      for (const c of d.toString().trim().split("\n")) setTimeout(() => s.writable && s.write(`${c === "SLOW?" ? "late" : c}\n`), c === "SLOW?" ? 150 : 0);
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  closers.push(() => srv.close());
  const t = await connect({ transport: "tcp", host: "127.0.0.1", port: (srv.address() as { port: number }).port });
  closers.unshift(() => t.close());
  (t as unknown as { timeoutMs: number }).timeoutMs = 60;
  await expect(t.query("SLOW?")).rejects.toThrow(/no answer/);
  (t as unknown as { timeoutMs: number }).timeoutMs = 1000;
  await new Promise((r) => setTimeout(r, 150));
  expect(await t.query("A?")).toBe("A?");
  expect(await t.query("B?")).toBe("B?");
  expect(connections).toBe(2);
});

const dso = async (mute: RegExp) => {
  const f = await startFake("DSO2C10", { usbTimeoutMs: 20, mute });
  closers.push(() => f.close());
  return { f, card: InstrumentCard.parse({ id: `dso${++n}`, name: "Hantek", kind: "scope", connection: { transport: "usbtmc", path: f.usbPath } }) };
};

it("a trace comes without a setting the scope doesn't answer for, and that is said", async () => {
  const { card } = await dso(/COUPling\?/i);
  const cap = await captureScope(card, [1, 2]);
  expect(cap.waves).toHaveLength(2);
  expect(cap.unread.slice(0, 2)).toEqual(["CH1 coupling", "CH2 coupling"]);
  expect(cap.settings.channels!["1"]!.scale).toBe(1);
  expect(describeWaves(cap.waves, [], cap.unread)).toMatch(/The scope gave no answer for: CH1 coupling, CH2 coupling/);
});

it("setup stops when the present settings can't be read", async () => {
  const { f, card } = await dso(/COUPling\?/i);
  await expect(setupScope(card, { channels: { 1: { scale: 2 } } })).rejects.toThrow(/Nothing changed: Hantek's present settings couldn't be read first/);
  expect(f.log.every((l) => l.includes("?"))).toBe(true);
});
