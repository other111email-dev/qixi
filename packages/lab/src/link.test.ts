/**
 * What happens after an instrument didn't answer: a command ("output off" above all) still goes out at once, a question
 * gets its own answer or none, and a scope's trace doesn't hang on its settings.
 */
import { createServer } from "node:net";
import { afterEach, expect, it } from "vitest";
import { applySupply, captureScope, connect, describeWaves, InstrumentCard, looksLikeName, setupScope, simulatedUsbtmc, startFake, supplyAllOff, supplyRead, type UsbtmcPort } from "./index.ts";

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

const supplyAnswers = (s: { on: boolean[]; v: string; sel: number }): Record<string, string> => ({ "*IDN?": "Keysight,E36312A,S1,1", "*OPC?": "1", "VOLTage?": s.v, "CURRent?": "0.1", "OUTPut?": s.on[s.sel - 1] ? "1" : "0", "MEASure:VOLTage?": s.v, "MEASure:CURRent?": "0.01", "VOLTage:PROTection?": "6", "SYSTem:ERRor?": '+0,"No error"' });
interface Sup { on: boolean[]; v: string; sel: number; mute: boolean; muteAfterSet: boolean; badWrites: number; readMs: number; writeMs: number; /** As the kernel: a write waits for the read going on. */ oneAtATime: boolean; id: string; log: string[]; at: number[]; /** What was set or switched on, on which channel. */ sets: string[] }
const newSup = (o: Partial<Sup>): Sup => ({ on: [true], v: "1.0", sel: 1, mute: false, muteAfterSet: false, badWrites: 0, readMs: 0, writeMs: 0, oneAtATime: false, id: "1", log: [], at: [], sets: [], ...o });
/** One command into a simulated supply; its answer, if it was a question. */
const hear = (s: Sup, line: string): string | undefined => {
  s.log.push(line);
  const parts = line.includes("?") ? [line] : line.split(";:");
  for (const c of parts.slice(0, -1)) obey(s, c);
  return obey(s, parts.at(-1)!);
};
const obey = (s: Sup, c: string): string | undefined => {
  const sel = /^INSTrument:NSELect (\d+)/.exec(c);
  if (sel && Number(sel[1]) <= s.on.length) s.sel = Number(sel[1]);
  if (/^VOLTage \+/.test(c)) s.sets.push(`CH${s.sel} ${Number(c.split(" ")[1])} V`);
  if (/^VOLTage \+/.test(c)) [s.v, s.mute] = [c.split(" ")[1]!, s.muteAfterSet];
  if (c === "OUTPut ON") {
    s.on[s.sel - 1] = true;
    s.sets.push(`CH${s.sel} on`);
  }
  if (c === "OUTPut OFF") {
    s.on[s.sel - 1] = false;
    s.at.push(Date.now());
  }
  return supplyAnswers(s)[c];
};
const supplyCard = (connection: unknown, channels: number) => InstrumentCard.parse({ id: `psu${++n}`, name: "PSU", kind: "supply", manufacturer: "Keysight", model: "E36312A", supply: { channels }, connection });

/** A supply over USB: mute, or failing its next `badWrites` writes. */
const usbSupply = (o: Partial<Sup> = {}) => {
  const s = newSup(o);
  let io: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(f: () => Promise<T>): Promise<T> => {
    if (!s.oneAtATime && !s.writeMs) return f();
    const r = io.then(f);
    io = r.catch(() => undefined);
    return r;
  };
  let out = "";
  const path = usb(() => ({
    id: s.id,
    write: (b) => inTurn(async () => {
      if (s.writeMs) await new Promise((r) => setTimeout(r, s.writeMs));
      if (s.badWrites-- > 0) throw gone();
      out = hear(s, Buffer.from(b).toString().trim()) ?? "";
    }),
    read: (into) => inTurn(async () => {
      if (s.mute || !out) {
        await new Promise((r) => setTimeout(r, s.readMs));
        throw gone();
      }
      const b = Buffer.from(`${out}\n`);
      into.set(b);
      out = "";
      return b.length;
    }),
    close: async () => undefined,
  }));
  return { s, card: supplyCard({ transport: "usbtmc", path }, s.on.length) };
};
/** The time from `run` until the first OFF was heard; `run`'s own outcome is its message or "confirmed". */
const timeToOff = async (s: Sup, run: () => Promise<unknown>) => {
  s.at.length = 0;
  const from = Date.now();
  const said = await run().then(() => "confirmed", (e: Error) => e.message);
  return { ms: (s.at[0] ?? Number.POSITIVE_INFINITY) - from, said, took: Date.now() - from };
};
const offOf = { one: (c: InstrumentCard) => applySupply(c, { channel: 1, output: false }), all: supplyAllOff };

it("a mute supply hears off at once, before any question", async () => {
  for (const [k, off] of Object.entries(offOf)) {
    const { s, card } = usbSupply({ mute: true });
    const r = await timeToOff(s, () => off(card));
    expect(r.ms, k).toBeLessThan(200);
    expect(s.log[0], k).toBe("INSTrument:NSELect 1;:OUTPut OFF");
    expect(r.said, k).toMatch(/"off" was sent to whatever is at test:link:\d+, but the supply doesn't confirm it .*switch it off by hand/);
    // Again, on a link already known to be in trouble; then plugged in again, it starts afresh and is confirmed.
    s.log.length = 0;
    expect((await timeToOff(s, () => off(card))).ms, k).toBeLessThan(200);
    expect(s.log[0], k).toBe("INSTrument:NSELect 1;:OUTPut OFF");
    Object.assign(s, { mute: false, on: [true], id: "2" });
    expect((await timeToOff(s, () => off(card))).said, k).toBe("confirmed");
  }
});

it("a supply that stops answering after a setting is switched off again", async () => {
  const { s, card } = usbSupply({ muteAfterSet: true });
  await expect(applySupply(card, { channel: 1, volts: 5 })).rejects.toThrow(/"Off" was sent to CH1, but the supply doesn't say whether it is off: check it, and switch it off by hand/);
  expect(s.on).toEqual([false]);
  const after = s.log.slice(s.log.findIndex((l) => l.startsWith("VOLTage +")) + 1);
  expect(after.slice(0, 2)).toEqual(["SYSTem:ERRor?", "INSTrument:NSELect 1;:OUTPut OFF"]);
});

it("failed writes are tried again, for every channel; off is never said to be sent when it wasn't", async () => {
  for (const badWrites of [1, 2, 3, 5]) {
    const { s, card } = usbSupply({ on: [true, true, true], badWrites });
    const r = await timeToOff(s, () => supplyAllOff(card));
    expect(r.ms, String(badWrites)).toBeLessThan(1500);
    expect(r.said, String(badWrites)).toBe("confirmed");
    expect(s.on, String(badWrites)).toEqual([false, false, false]);
  }
  const { s, card } = usbSupply({ badWrites: Number.POSITIVE_INFINITY });
  const r = await timeToOff(s, () => supplyAllOff(card));
  expect(r.said).toMatch(/"off" did NOT reach CH1 .*Switch it off by hand/);
  expect(r.said).not.toMatch(/was sent/);
}, 20_000);

it("off doesn't wait for a read or a recovery going on, and what was asked before it isn't done after it", async () => {
  for (const [k, off] of Object.entries(offOf)) {
    const { s, card } = usbSupply({ mute: true, readMs: 700 });
    for (const wait of [100, 1000]) {
      // 100 ms: its first question waits; 1 s: it is asking again whether the link is good.
      const reading = supplyRead(card).catch((e: Error) => e.message);
      const queued = applySupply(card, { channel: 1, volts: 1, currentLimit: 0.1, output: true }).catch((e: Error) => e.message);
      await new Promise((r) => setTimeout(r, wait));
      s.on = [true];
      const r = await timeToOff(s, () => off(card));
      expect(r.ms, `${k} ${wait}`).toBeLessThan(200);
      expect(await reading).toMatch(wait === 100 ? /stopped part-way, because (CH1 was|all outputs were) switched off meanwhile/ : /stopped|no answer/);
      s.mute = false;
      expect(await queued).toMatch(/was switched off after this was asked for|no answer|stopped/);
      s.mute = true;
      expect(s.on).toEqual([false]);
    }
  }
}, 60_000);

const say = (p: Promise<unknown>) => p.then(() => "ok", (e: Error) => e.message);

it("no action runs among the off commands, whatever the timing", async () => {
  const wrong: string[] = [];
  await Promise.all(Array.from({ length: 60 }, async (_, k) => {
    const { s, card } = usbSupply({ on: [true, false, false], badWrites: 2 + 2 * (k % 3), writeMs: 3 });
    const off = say(applySupply(card, { channel: 1, output: false }));
    await new Promise((r) => setTimeout(r, 1 + k * 6));
    const set = await say(applySupply(card, { channel: 2, volts: 3, currentLimit: 0.1, output: true }));
    const o = await off;
    if (o !== "ok" || s.on[0] || s.sets.some((x) => !x.startsWith("CH2"))) wrong.push(`${k}: ${o} / ${set} / ${s.sets.join()} / ${s.log.join(" | ")}`);
  }));
  expect(wrong).toEqual([]);
}, 30_000);

it("two offs at once each reach their own channel, and both are confirmed", async () => {
  for (const wait of [0, 5, 20, 40]) {
    const { s, card } = usbSupply({ on: [true, true, true], writeMs: 3 });
    const one = applySupply(card, { channel: 1, output: false });
    await new Promise((r) => setTimeout(r, wait));
    expect(await Promise.all([say(one), say(applySupply(card, { channel: 2, output: false }))]), String(wait)).toEqual(["ok", "ok"]);
    expect(s.on, String(wait)).toEqual([false, false, true]);
  }
});

it("an off for a channel the supply doesn't have sends nothing, and none follows a select that failed", async () => {
  const { s, card } = usbSupply({ on: [true, true, true] });
  expect(await say(applySupply(card, { channel: 9, output: false }))).toMatch(/has channels 1–3, so nothing was sent for CH9/);
  expect(s.log).toEqual([]);
  // CH2 is selected; the first write for CH1 is lost twice.
  Object.assign(s, { sel: 2, badWrites: 2 });
  expect(await say(applySupply(card, { channel: 1, output: false }))).toBe("ok");
  expect(s.on).toEqual([false, true, true]);
});

it("a setting cut off by another channel's off: both persons hear of it", async () => {
  const { s, card } = usbSupply({ on: [true, true, true], writeMs: 3 });
  const set = say(applySupply(card, { channel: 2, volts: 2 }));
  await expect.poll(() => s.sets, { interval: 1 }).toEqual(["CH2 2 V"]);
  const off = await applySupply(card, { channel: 1, output: false });
  expect(await set).toMatch(/stopped part-way, because CH1 was switched off meanwhile. "Off" was sent to CH2 too/);
  expect(off.note).toMatch(/A setting of CH2 was going on: it was stopped part-way, and CH2 was switched off too/);
  expect(s.on).toEqual([false, false, true]);
  expect(s.sets).toEqual(["CH2 2 V"]);
});

it("an off held up behind an unanswered question says so", async () => {
  const { s, card } = usbSupply({ mute: true, readMs: 2000, oneAtATime: true });
  const reading = say(supplyRead(card));
  await new Promise((r) => setTimeout(r, 100));
  expect(await say(applySupply(card, { channel: 1, output: false }))).toMatch(/"Off" went out only after \d\.\d s \(over USB it waits, up to 5 s/);
  expect(s.on).toEqual([false]);
  await reading;
}, 20_000);

/** A supply on LAN that serves one connection at a time and lets it go only `freeMs` after it closed. */
const lanSupply = async (freeMs: number, o: Partial<Sup> = {}, silent?: RegExp) => {
  const s = newSup(o);
  let busy = false;
  const srv = createServer((k) => {
    k.on("error", () => undefined);
    if (busy) return void k.destroy();
    busy = true;
    k.on("close", () => setTimeout(() => (busy = false), freeMs));
    k.on("data", (d) => {
      for (const c of d.toString().trim().split("\n")) {
        const a = hear(s, c);
        if (a !== undefined && !s.mute && !silent?.test(c)) k.write(`${a}\n`);
      }
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  closers.push(() => srv.close());
  return { s, card: supplyCard({ transport: "tcp", host: "127.0.0.1", port: (srv.address() as { port: number }).port }, s.on.length) };
};

it("a LAN supply that takes one connection: off goes over the one that is open, or the next it lets in", async () => {
  // A status read holds the connection and waits for an answer.
  const { s, card } = await lanSupply(1000, { mute: true });
  const reading = supplyRead(card).catch((e: Error) => e.message);
  await new Promise((r) => setTimeout(r, 200));
  s.mute = false;
  const r = await timeToOff(s, () => supplyAllOff(card));
  expect(r.ms).toBeLessThan(200);
  expect(r.said).toBe("confirmed");
  expect(await reading).toMatch(/stopped/);
  // Straight after another connection closed: dialled again until it is let in.
  s.on = [true];
  const again = await timeToOff(s, () => supplyAllOff(card));
  expect(again.ms).toBeLessThan(2500);
  expect(again.said).toBe("confirmed");
  expect(s.on).toEqual([false]);
}, 30_000);

it("a LAN supply that takes one connection doesn't lose it to an unanswered question", async () => {
  const { s, card } = await lanSupply(1500, {}, /PROTection\?/);
  const t = await connect(card.connection);
  closers.unshift(() => t.close());
  (t as unknown as { timeoutMs: number }).timeoutMs = 300;
  await expect(t.query("VOLTage:PROTection?")).rejects.toThrow(/no answer/);
  // A new connection isn't let in: the old one is checked and kept.
  expect(await t.query("VOLTage?")).toBe("1.0");
  await t.write("OUTPut OFF");
  await expect.poll(() => s.on).toEqual([false]);
}, 20_000);

it("a line with a command and a question is sent as typed, at once", async () => {
  const { s, card } = usbSupply();
  const t = await connect(card.connection);
  await expect(t.query("BAD?")).rejects.toThrow(/no answer/);
  s.log.length = 0;
  await expect(t.query("INST:NSEL 1;VOLT?;INST:NSEL 2;VOLT?")).rejects.toThrow(/was sent, but .* Ask again/);
  expect(s.log[0]).toBe("INST:NSEL 1;VOLT?;INST:NSEL 2;VOLT?");
  expect(await t.query("VOLTage?")).toBe("1.0");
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
  // One that doesn't know the second question passes with its name twice; one that gives no name doesn't.
  const { "*OPC?": _, ...noOpc } = answers;
  const t = await connect({ transport: "usbtmc", path: lateAnswers(noOpc) });
  await expect(t.query("CURVe?")).rejects.toThrow();
  expect(await t.query("CH1:SCAle?")).toBe("0.5");
  const { "*IDN?": __, ...noName } = answers;
  const u = await connect({ transport: "usbtmc", path: lateAnswers(noName) });
  await expect(u.query("CURVe?")).rejects.toThrow();
  await expect(u.query("CH1:SCAle?")).rejects.toThrow(/Unplug/);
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

it("setup goes on without settings the scope doesn't answer for, and names them", async () => {
  const { f, card } = await dso(/COUPling\?|TIMebase:SCALe\?/i);
  const r = await setupScope(card, { channels: { 1: { scale: 2 } } });
  expect(f.log).toContain(":CHANnel1:SCALe 2");
  expect(r.settings!.channels!["1"]!.scale).toBe(2);
  expect(r.report.at(-1)).toMatch(/no answer for CH1 coupling, CH2 coupling, .*so check that on the scope/);
});

it("setup changes nothing on a link that can't be trusted", async () => {
  const { f, card } = await dso(/COUPling\?/i);
  const real = simulatedUsbtmc.get(f.usbPath!)!;
  let broken = false;
  simulatedUsbtmc.set(f.usbPath!, () => {
    const p = real();
    return { ...p, write: async (b) => { if (/COUPling/.test(Buffer.from(b).toString())) broken = true; await p.write(b); }, read: async (into) => { if (broken) throw gone(); return p.read(into); }, close: () => p.close() };
  });
  await expect(setupScope(card, { channels: { 1: { scale: 2 } } })).rejects.toThrow(/Nothing changed: .*Unplug/);
  expect(f.log.every((l) => l.includes("?"))).toBe(true);
});
