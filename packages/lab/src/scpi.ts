/**
 * SCPI basics (IEEE 488.2 / SCPI-1999) shared by the drivers and the
 * simulated instruments: header matching by long or short form, numbers,
 * and definite-length blocks (#<n><length><bytes>).
 */

/**
 * Does a command header match a pattern written as in programmer manuals,
 * where the upper-case letters are the short form: "HORizontal:SCAle"
 * matches "HOR:SCA", "horizontal:scale", ":HOR:SCAle". `<n>` in a pattern
 * stands for a number suffix ("CH<n>:SCAle" matches "CH2:SCA"); the numbers
 * are returned.
 */
export function scpiMatch(pattern: string, header: string): number[] | undefined {
  const pp = pattern.replace(/^:/, "").split(":");
  const hp = header.trim().replace(/^:/, "").split(":");
  if (pp.length !== hp.length) return undefined;
  const nums: number[] = [];
  for (let i = 0; i < pp.length; i++) {
    let p = pp[i]!;
    let h = hp[i]!;
    const q = p.endsWith("?");
    if (q !== h.endsWith("?")) return undefined;
    p = p.replace(/\?$/, "");
    h = h.replace(/\?$/, "");
    if (p.includes("<n>")) {
      const m = /^(.*?)(\d+)$/.exec(h);
      if (!m) return undefined;
      nums.push(Number(m[2]));
      h = m[1]!;
      p = p.replace("<n>", "");
    }
    const short = p.replace(/[a-z]/g, "");
    const H = h.toUpperCase();
    if (H !== short.toUpperCase() && H !== p.toUpperCase()) return undefined;
  }
  return nums;
}

/** Split a program message into commands ("A 1;B?;:C:D 2"). A leading ":" starts again from the root; otherwise SCPI keeps the previous path, which these instruments' manuals don't rely on, so we don't either. */
export function splitCommands(line: string): { header: string; args: string }[] {
  return line
    .split(";")
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => {
      const sp = c.search(/\s/);
      return sp < 0 ? { header: c, args: "" } : { header: c.slice(0, sp), args: c.slice(sp + 1).trim() };
    });
}

/** A number in SCPI form: "1.5", "+1.50000000E+00", "100mV" (unit suffixes with SI prefixes). */
export function scpiNumber(s: string): number {
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z]*)\s*$/.exec(s);
  if (!m) return NaN;
  const v = Number(m[1]);
  const unit = m[2] ?? "";
  const pre = /^(MA|MEG)/i.test(unit) ? 1e6 : /^(m)/.test(unit) ? 1e-3 : /^(u|µ)/.test(unit) ? 1e-6 : /^(n)/.test(unit) ? 1e-9 : /^(p)/.test(unit) ? 1e-12 : /^(k)/i.test(unit) ? 1e3 : /^(G)/.test(unit) ? 1e9 : 1;
  return v * pre;
}

/** Number as these instruments answer: "+1.23456789E+00". */
export function scpiFormat(v: number, digits = 9): string {
  const s = v.toExponential(digits - 1).toUpperCase();
  const [m, e] = s.split("E") as [string, string];
  const exp = Number(e);
  return `${v >= 0 ? "+" : ""}${m}E${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
}

/** An IEEE 488.2 definite-length block. */
export function encodeBlock(data: Uint8Array): Uint8Array {
  const len = String(data.length);
  const head = new TextEncoder().encode(`#${len.length}${len}`);
  const out = new Uint8Array(head.length + data.length);
  out.set(head);
  out.set(data, head.length);
  return out;
}

/** How many bytes a definite-length block starting at `buf[0]` takes in all, or undefined if more are needed. */
export function blockSize(buf: Uint8Array): number | undefined {
  if (buf.length < 2) return undefined;
  const n = buf[1]! - 48;
  if (n < 1 || n > 9) throw new Error("Malformed block header");
  if (buf.length < 2 + n) return undefined;
  const len = Number(new TextDecoder().decode(buf.subarray(2, 2 + n)));
  return 2 + n + len;
}

export function decodeBlock(buf: Uint8Array): Uint8Array {
  const n = buf[1]! - 48;
  const len = Number(new TextDecoder().decode(buf.subarray(2, 2 + n)));
  return buf.subarray(2 + n, 2 + n + len);
}

/** `*IDN?` answer: manufacturer, model, serial, firmware. */
export function parseIdn(s: string): { manufacturer: string; model: string; serial: string; firmware: string } {
  const [manufacturer = "", model = "", serial = "", ...fw] = s.trim().split(",").map((x) => x.trim());
  return { manufacturer, model, serial, firmware: fw.join(",") };
}
