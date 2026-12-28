/** The list of what may reach a shared scope, and USB-TMC over WebUSB (Qixi Q0116), with the stand-in. That the list has all the driver sends: packages/server/src/lab-shared.test.ts. */
import { describe, expect, it } from "vitest";
import { changerInWords, mayChangeHere, mayPass, settingInWords } from "./bench-guard.ts";
import { usbStandIn } from "./usb-stand-in.ts";
import { ASK_BYTES, BenchProblem, linuxLine, systemOf, type UsbDevice, UsbTmc } from "./usb-tmc.ts";

const open = (o: Parameters<typeof usbStandIn>[0] = {}) => {
  const s = usbStandIn(o);
  return { ...s, tmc: () => UsbTmc.open(s.device as unknown as UsbDevice, "linux") };
};
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

describe("what a shared scope lets through", () => {
  it("nothing else, whoever asks", () => {
    for (const cmd of ["*RST", "*TST?", "*CAL?", ":CALibrate:STARt", ":SYSTem:FIRMware:UPDate", ":MMEMory:DELete 1", ":SAVE:WAVeform", ":OUTPut:STATe ON", ":DDS:SWITch ON", ":RUN", ":STOP", ":SINGle", ":AUToscale", ":CHANnel3:SCALe 1", ":CHANnel1:SCALe 1;*RST", ":CHANnel1:SCALe 1\n*RST", ":CHANnel1:SCALe 1e9", ":CHANnel1:SCALe -1", ":TIMebase:SCALe 0", ":CHANnel1:SCALe NaN", "", "x".repeat(200), "VOLT 5", ":SOURce:VOLTage 5"])
      for (const kind of ["write", "text", "bytes"] as const) expect(mayPass(kind, cmd, true).ok, `${kind} ${cmd}`).toBe(false);
    expect(mayPass("write", { toString: () => "*IDN?" }, true).ok).toBe(false);
    // A setting asked for as a question isn't one, and the other way round.
    expect(mayPass("text", ":CHANnel1:SCALe 1", true).ok).toBe(false);
    expect(mayPass("write", "*IDN?", true).ok).toBe(false);
  });

  it("a setting only while the person changes one or lets others", () => {
    expect(mayPass("write", ":CHANnel1:SCALe 1", false)).toMatchObject({ ok: false, why: expect.stringContaining("may not change") });
    expect(mayPass("write", ":CHANnel1:SCALe 1", true)).toEqual({ ok: true, setting: true });
    expect(mayPass("text", ":CHANnel1:SCALe?", false)).toEqual({ ok: true, setting: false });
  });
});

it("whose change it is: the sharer's own and those on the tab's list, whatever the name says", () => {
  expect(mayChangeHere({ id: "a", name: "Lin" }, "a", [])).toBe(true);
  expect(mayChangeHere({ id: "b", name: "Lin" }, "a", [])).toBe(false);
  expect(mayChangeHere({ id: "b", name: "Mo", agent: true }, "a", ["b"])).toBe(true);
  expect(mayChangeHere(undefined, "a", ["b"])).toBe(false);
  expect(mayChangeHere({ id: undefined as never, name: "" }, undefined, [])).toBe(false);
});
it("a setting in words", () => {
  expect([":CHANnel1:SCALe 2", ":TIMebase:SCALe 0.001", ":CHANnel2:DISPlay OFF", ":TRIGger:EDGE:LEVel 1.5", ":TRIGger:EDGE:SOURce CHANnel2", ":CHANnel1:OFFSet -2.5"].map(settingInWords)).toEqual(["CH1 2V/div", "1ms/div", "CH2 off", "trigger at 1.5V", "trigger on CH2", "CH1 position -2.5V"]);
});

describe("USB-TMC over WebUSB", () => {
  it("a long answer in several parts, questions one after another though asked at once", async () => {
    const s = open(), t = await s.tmc();
    const [idn, scale] = await Promise.all([t.ask("*IDN?", 1000), t.ask(":CHANnel1:SCALe?", 1000)]);
    expect(dec(idn!)).toContain("DSO2C10");
    expect(dec(scale!)).toBe("1.00e+0");
    let b = new Uint8Array(0);
    while (b.length < 100) b = (await t.ask("PRIVate:WAVeform:DATA:ALL?", 1000)) as Uint8Array<ArrayBuffer>;
    expect(b.length).toBe(4128);
    expect(b.length).toBeGreaterThan(ASK_BYTES);
    await t.close();
    await expect(t.ask("*IDN?", 100)).rejects.toThrow(/isn't connected/);
  });

  it("silence: a sentence and the raw words, then it is put right and answers again", async () => {
    const t = await open({ silentOnce: [":TIMebase:SCALe?"] }).tmc();
    const e = await t.ask(":TIMebase:SCALe?", 200).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(BenchProblem);
    expect((e as BenchProblem).message).toMatch(/didn't answer in time/);
    expect((e as BenchProblem).details).toContain(":TIMebase:SCALe?");
    expect(dec(await t.ask(":TIMebase:SCALe?", 500))).toBe("2.00e-3");
  });

  it("what a closed tab left in the scope is dropped, and the first answers are the right ones", async () => {
    const s = usbStandIn({ left: 3 });
    const t = await UsbTmc.open(s.device as unknown as UsbDevice, "linux");
    expect(new TextDecoder().decode(await t.ask("*IDN?", 1000))).toContain("DSO2C10");
    expect(new TextDecoder().decode(await t.ask(":CHANnel1:SCALe?", 1000))).not.toContain("DSO2C10");
    await t.close();
  });

  it("so is a short rest, which would swallow the first answer if it were taken for its beginning", async () => {
    for (const left of [[49], [2], [49, 46, 48], [2, 200, 55, 0, 4], [125, 125, 125, 125, 125, 125, 125, 125, 125, 125, 125]]) {
      const s = usbStandIn({ leftBytes: [left] }), t = await UsbTmc.open(s.device as unknown as UsbDevice, "linux");
      expect(dec(await t.ask("*IDN?", 1000)), String(left)).toContain("DSO2C10");
      expect(dec(await t.ask(":CHANnel1:SCALe?", 1000))).toBe("1.00e+0");
      await t.close();
    }
  }, 60_000);

  it("a new connection without an answer says to press Connect again, then to switch it off and on", async () => {
    await expect(open({ silentOnce: ["*IDN?"] }).tmc().then((t) => t.ask(":TIMebase:SCALe?", 100))).rejects.toThrow(/Press Connect again; if that doesn't help, switch it off and on/);
  }, 15_000);

  it("an answer that comes too late is never the next question's", async () => {
    const t = await open({ lateOnce: [":CHANnel1:OFFSet?"] }).tmc();
    await expect(t.ask(":CHANnel1:OFFSet?", 100)).rejects.toThrow(/didn't answer in time/);
    expect(dec(await t.ask(":TIMebase:SCALe?", 500))).toBe("2.00e-3");
    expect(dec(await t.ask(":CHANnel1:SCALe?", 500))).toBe("1.00e+0");
  });

  it("one that stays silent says to switch it off and on", async () => {
    const t = await open({ silentOnce: [":CHANnel1:OFFSet?"], dead: true }).tmc();
    await t.ask(":CHANnel1:OFFSet?", 100).catch(() => undefined);
    await expect(t.ask(":TIMebase:SCALe?", 100)).rejects.toThrow(/Switch it off and on/);
  }, 15_000);

  it("held by the system, or not open to this person: the line for Linux, by the USB id", async () => {
    for (const o of [{ held: true }, { closedFile: true }]) {
      const e = (await open(o).tmc().catch((x: unknown) => x)) as BenchProblem;
      expect(e.line).toBe(linuxLine({ vendorId: 0x049f, productId: 0x505e }));
      expect(e.line).toContain("049f:505e");
      expect(e.lineDoes).toMatch(/Unplugging/);
    }
    expect(systemOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/156")).toBe("windows");
    expect(systemOf("Mozilla/5.0 (X11; Linux x86_64) Chrome/156")).toBe("linux");
  });
});

it("whose change it was: nothing for the sharer's own hand; an AI, and a program of somebody's own, say so", () => {
  const me = { id: "me", name: "Lin" }, ed = { id: "ed", name: "Ed" };
  const said = (who: object | undefined) => changerInWords(who as never, "me");
  expect([undefined, me, { ...me, agent: true }, { ...me, agent: true, program: true }].map(said)).toEqual([undefined, undefined, "You, through the AI", "You, through your own program"]);
  expect([ed, { ...ed, agent: true }, { ...ed, agent: true, program: true }].map(said)).toEqual(["Ed", "Ed, through the AI", "Ed, through their own program"]);
});
