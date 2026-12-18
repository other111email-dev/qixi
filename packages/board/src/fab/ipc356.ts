/**
 * IPC-D-356 / IPC-D-356A bare-board test netlist reader (D0065).
 *
 * Fixed-column 80-character records. The column layout below is FITTED: the
 * IPC standard is not freely available, so it follows the widely published
 * description of the 3xx test records and was checked against what KiCad
 * 9.0.8 writes (pcbnew/exporters/export_d356.cpp, IPC356D_WRITER::build_pad_testpoints
 * and write_D356_records, read for field meaning only):
 *
 *   cols  1-3   record type: 317 through hole, 327 SMD, 367 non-plated tooling hole
 *   cols  4-17  net name (14 chars; longer names are cut, "N/C" = not connected)
 *   cols 21-26  reference designator ("VIA" for vias)
 *   col  27     "-"
 *   cols 28-31  pin
 *   col  32     "M" when the point is mid-net
 *   then        D<dia>[P|U] (hole, plated/unplated)  A<nn> (access: 00 both, 01 top, else the layer)
 *               X<±6> Y<±6>  X<w> Y<h>  R<rot>  S<mask>
 *
 * Coordinates are in the file's own frame (often relative to an auxiliary
 * origin, y up); the importer aligns them to the Gerbers. Here they are only
 * converted to mm with y negated.
 */
import type { Point } from "../model.ts";

export interface TestRecord {
  type: "317" | "327" | "367" | string;
  /** Net name as written (possibly truncated); null for N/C. */
  net: string | null;
  refdes: string;
  pin: string;
  midNet: boolean;
  /** mm, file frame with y negated. */
  at: Point;
  hole?: { diameter: number; plated: boolean };
  /** 0 = both sides (through), 1 = top, otherwise a layer number (the highest is the bottom). */
  access: number;
  size: { w: number; h: number };
  rotation: number;
}

export interface TestNetlist {
  records: TestRecord[];
  units: "inch" | "mm";
  warnings: string[];
}

export const isIpcD356 = (text: string) => /^(P {2}(JOB|CODE|UNITS|VER)|C {2})/m.test(text.slice(0, 2000)) && /^3[1-6]7/m.test(text);

export function parseIpcD356(text: string, fileName = "netlist.ipc"): TestNetlist {
  const warnings = new Set<string>();
  const records: TestRecord[] = [];
  let unit = 0.0254 / 10; // CUST 0 / CUST 2: inch, 0.0001 in → mm
  let units: "inch" | "mm" = "inch";
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("P  UNITS") || line.startsWith("P UNITS")) {
      if (/CUST\s*1|SI/.test(line)) {
        unit = 0.001;
        units = "mm";
      }
      continue;
    }
    if (!/^3[1-6]7/.test(line)) continue;
    const type = line.slice(0, 3);
    const netField = line.slice(3, 17).trim();
    const refdes = line.slice(20, 26).trim();
    const pin = line[26] === "-" ? line.slice(27, 31).trim() : "";
    const midNet = line[31] === "M";
    const rest = line.slice(32);
    const m =
      /^(?:D(\d{4})([PU]))?\s*A(\d\d)X([-+ ]\d{6})Y([-+ ]\d{6})(?:X(\d{4}))?(?:Y(\d{4}))?(?:R(\d{3}))?/.exec(rest.replace(/^ +/, "")) ??
      /^(?:D(\d{4})([PU]))?\s*A(\d\d)X([-+ ]?\d+)Y([-+ ]?\d+)(?:X(\d+))?(?:Y(\d+))?(?:R(\d+))?/.exec(rest.replace(/\s+/g, ""));
    if (!m) {
      warnings.add(`${fileName}: unreadable test record "${line.slice(0, 40)}…"`);
      continue;
    }
    const n = (s: string) => Number(s.replace(" ", "+")) * unit;
    const w = m[6] ? n(m[6]) : m[1] ? n(m[1]) : 0;
    records.push({
      type,
      net: netField === "N/C" || netField === "" ? null : netField,
      refdes,
      pin,
      midNet,
      at: { x: n(m[4]!), y: -n(m[5]!) || 0 },
      hole: m[1] ? { diameter: n(m[1]), plated: m[2] === "P" } : undefined,
      access: Number(m[3]),
      size: { w, h: m[7] && Number(m[7]) > 0 ? n(m[7]) : w },
      rotation: m[8] ? Number(m[8]) : 0,
    });
  }
  return { records, units, warnings: [...warnings] };
}
