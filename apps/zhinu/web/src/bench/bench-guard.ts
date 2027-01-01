/**
 * What a shared scope lets through (Qixi Q0116). This runs in the browser of the person whose scope it is, before
 * anything reaches the instrument: the server asks, this decides. It is a list of what is allowed and everything else
 * is refused, so a server that was taken over, or a driver changed later, reaches no more than this.
 *
 * Today: the questions Lab's Hantek DSO2000 driver asks, and the settings it makes. Not in it: anything that starts or
 * stops the scope, saves or loads, calibrates, resets, writes files or firmware, or drives an output (the DSO2D's
 * generator); other instruments.
 */
import { type LabAsker, siFormat } from "@zhinu/core";

export type Passes = { ok: true; setting: boolean } | { ok: false; why: string };

const CH = ":?CHANnel[12]";
const QUESTIONS = [
  /^\*IDN\?$/i,
  new RegExp(`^${CH}:(DISPlay|SCALe|OFFSet|COUPling|PROBe)\\?$`, "i"),
  /^:?TIMebase:SCALe\?$/i,
  /^:?TRIGger:(STATus|EDGE:(SOURce|SLOPe|LEVel))\?$/i,
  /^PRIVate:WAVeform:DATA:ALL\?$/i,
];
const NUMBER = "[+-]?\\d{1,9}(?:\\.\\d{0,20})?(?:E[+-]?\\d{1,2})?";
/** With the range each number has to be in: wider than any scope's own, so a slip is caught and no setting is missing. */
const SETTINGS: { is: RegExp; from?: number; to?: number }[] = [
  { is: new RegExp(`^${CH}:DISPlay (ON|OFF|1|0)$`, "i") },
  { is: new RegExp(`^${CH}:COUPling (DC|AC|GND)$`, "i") },
  { is: new RegExp(`^${CH}:SCALe (${NUMBER})$`, "i"), from: 1e-5, to: 1e4 },
  { is: new RegExp(`^${CH}:OFFSet (${NUMBER})$`, "i"), from: -1e5, to: 1e5 },
  { is: new RegExp(`^${CH}:PROBe (${NUMBER})$`, "i"), from: 1e-3, to: 1e4 },
  { is: new RegExp(`^:?TIMebase:SCALe (${NUMBER})$`, "i"), from: 1e-9, to: 1e3 },
  { is: /^:?TRIGger:EDGE:SOURce CHANnel[12]$/i },
  { is: /^:?TRIGger:EDGE:SLOPe (RISing|FALLing)$/i },
  { is: new RegExp(`^:?TRIGger:EDGE:LEVel (${NUMBER})$`, "i"), from: -1e5, to: 1e5 },
];

/** The instruments whose settings may pass at all, by what the scope itself answered to *IDN? as this tab heard it, not as the server says. */
export const isDso2000 = (idn: string): boolean => {
  const [maker = "", model = ""] = idn.split(",").map((x) => x.trim());
  return /^(hantek\b.*|undefined|)$/i.test(maker) && /^DSO2[CD]\d{2}/i.test(model);
};

/**
 * Whether somebody may change settings, by the list kept in the tab. The tab has to believe the server about who asks:
 * against a server that lies about that, only the list of commands holds.
 */
export const mayChangeHere = (who: LabAsker | undefined, you: string | undefined, change: readonly string[]): boolean => !!who && you !== undefined && (who.id === you || change.includes(who.id));

/** Whose change it was, for the same line; undefined: the sharer's own hand, which needs no line. */
export function changerInWords(who: LabAsker | undefined, you: string | undefined): string | undefined {
  if (!who) return undefined;
  const own = who.id === you, name = own ? "You" : who.name;
  if (who.program) return `${name}, through ${own ? "your" : "their"} own program`;
  return who.agent ? `${name}, through the AI` : own ? undefined : name;
}

/** A setting in words, for the line that says who changed what. */
export function settingInWords(cmd: string): string {
  const m = /^:?(?:CHANnel(\d):)?(?:TRIGger:EDGE:|TIMebase:)?(\w+) (.+)$/i.exec(cmd), v = Number(m?.[3]);
  if (!m) return cmd;
  const what = m[2]!.toUpperCase(), ch = m[1] ? `CH${m[1]} ` : "", volts = Number.isFinite(v) ? `${siFormat(v)}V` : m[3]!;
  if (what === "SCALE") return m[1] ? `${ch}${volts}/div` : `${siFormat(v)}s/div`;
  if (what === "OFFSET") return `${ch}position ${volts}`;
  if (what === "DISPLAY") return `${ch}${/^(on|1)$/i.test(m[3]!) ? "on" : "off"}`;
  if (what === "PROBE") return `${ch}probe ${v}x`;
  if (what === "COUPLING") return `${ch}${m[3]}`;
  if (what === "SOURCE") return `trigger on ${m[3]!.replace(/channel/i, "CH")}`;
  if (what === "SLOPE") return `trigger ${/^ris/i.test(m[3]!) ? "rising" : "falling"}`;
  return `trigger at ${volts}`;
}

/**
 * `kind`: as the server asks for it. `mayChange`: whoever
 * the server says is asking is the person whose scope it is, or on their list in this tab (see mayChangeHere).
 * One command only: no ";", no line end, nothing longer than the longest above.
 */
export function mayPass(kind: "write" | "text" | "bytes", cmd: unknown, mayChange: boolean): Passes {
  if (typeof cmd !== "string" || cmd.length > 80 || !/^[\x20-\x7e]+$/.test(cmd)) return { ok: false, why: "it isn't one plain command" };
  if (kind !== "write") return QUESTIONS.some((q) => q.test(cmd)) ? { ok: true, setting: false } : { ok: false, why: "that question isn't on the list of what may be asked" };
  const s = SETTINGS.find((x) => x.is.test(cmd));
  if (!s) return { ok: false, why: "that isn't one of the settings that may be changed" };
  if (s.from !== undefined) {
    const v = Number(s.is.exec(cmd)![1]);
    if (!(v >= s.from && v <= s.to!)) return { ok: false, why: "that number is outside what a scope has" };
  }
  return mayChange ? { ok: true, setting: true } : { ok: false, why: "whoever asks may not change this scope's settings" };
}
