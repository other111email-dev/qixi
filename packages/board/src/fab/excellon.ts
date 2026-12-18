/**
 * Excellon drill file reader (D0065).
 *
 * From the public Excellon format description (Excellon Automation
 * "CNC-7 programming" codes: M48 header, METRIC/INCH, T<n>C<dia>, G85 slots,
 * G00/M15/G01/M16 routed slots) and Ucamco's X2-in-Excellon comment
 * convention (`; #@! TF.…` / `; #@! TA.AperFunction,…`, Gerber spec §5.8).
 * KiCad's writer (pcbnew/exporters/gendrill_excellon_writer.cpp,
 * EXCELLON_WRITER::createDrillFile) and reader (gerbview/excellon_read_drill_file.cpp)
 * were read for which variants KiCad writes; nothing is copied.
 *
 * Coordinates come out in mm, board frame (y down).
 */
import type { Point } from "../model.ts";

export interface DrillHit {
  at: Point;
  /** Slot end (G85 or a routed slot); absent for round holes. */
  end?: Point;
  diameter: number;
  plated: boolean | undefined;
  /** X2 aperture function of the tool, e.g. ["Plated","PTH","ViaDrill"]. */
  function?: string[];
}

export interface DrillFile {
  hits: DrillHit[];
  /** X2 file function, e.g. ["Plated","1","2","PTH"] or ["MixedPlating","1","2"]. */
  fileFunction?: string[];
  generator?: string;
  warnings: string[];
}

export const isExcellon = (text: string) => /^\s*(;[^\n]*\n\s*)*M48\b/.test(text) || /\nM48\s*\n/.test(text.slice(0, 4000));

export function parseExcellon(text: string, fileName = "drill"): DrillFile {
  const warnings = new Set<string>();
  const tools = new Map<number, { diameter: number; function?: string[]; plated?: boolean }>();
  const hits: DrillHit[] = [];
  let fileFunction: string[] | undefined;
  let generator: string | undefined;
  let pendingFunction: string[] | undefined;
  let scale = 25.4; // inch by default (Excellon's default)
  let zeros: "LZ" | "TZ" = "LZ"; // LZ = leading zeros kept, trailing omitted
  let intDigits = 2;
  let decDigits = 4;
  let header = false;
  let tool: number | undefined;
  let x = 0;
  let y = 0;
  let routing = false;
  let routeStart: Point | undefined;
  let incremental = false;
  let filePlated: boolean | undefined;
  if (/NPTH|NON[-_ ]?PLATED/i.test(fileName)) filePlated = false;
  else if (/(^|[-_.])PTH([-_.]|$)/i.test(fileName)) filePlated = true;

  const num = (raw: string): number => {
    if (raw.includes(".")) return Number(raw) * scale;
    let sign = 1;
    let d = raw;
    if (d[0] === "-" || d[0] === "+") {
      if (d[0] === "-") sign = -1;
      d = d.slice(1);
    }
    // LZ: leading zeros present, trailing suppressed → pad right. TZ: the reverse.
    if (zeros === "LZ") d = d.padEnd(intDigits + decDigits, "0");
    return (sign * Number(d)) / 10 ** decDigits * scale;
  };
  const toolPlated = (t: number | undefined) => {
    const info = t === undefined ? undefined : tools.get(t);
    return info?.plated ?? filePlated;
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith(";")) {
      const x2 = /^;\s*#@!\s*(TF|TA)\.(\w+),(.*)$/.exec(line);
      if (x2) {
        const fields = x2[3]!.split(",");
        if (x2[1] === "TF" && x2[2] === "FileFunction") {
          fileFunction = fields;
          if (fields[0] === "NonPlated") filePlated = false;
          else if (fields[0] === "Plated") filePlated = true;
        } else if (x2[1] === "TF" && x2[2] === "GenerationSoftware") generator = fields.join(" ");
        else if (x2[1] === "TA" && x2[2] === "AperFunction") pendingFunction = fields;
      } else if (/TYPE=NON_PLATED/i.test(line)) filePlated = false;
      else if (/TYPE=PLATED/i.test(line)) filePlated = true;
      continue;
    }
    if (line === "M48") {
      header = true;
      continue;
    }
    if (header && (line === "%" || line === "M95")) {
      header = false;
      continue;
    }
    const units = /^(METRIC|INCH)(?:,(LZ|TZ))?(?:,(0+)\.(0+))?/.exec(line);
    if (units) {
      scale = units[1] === "METRIC" ? 1 : 25.4;
      if (units[2]) zeros = units[2] as "LZ" | "TZ";
      if (units[3]) {
        intDigits = units[3].length;
        decDigits = units[4]!.length;
      } else if (units[1] === "METRIC") {
        intDigits = 3;
        decDigits = 3;
      }
      continue;
    }
    if (line === "M71") {
      scale = 1;
      continue;
    }
    if (line === "M72") {
      scale = 25.4;
      continue;
    }
    const tdef = /^T0*(\d+)((?:[CFSBHZ][-+]?[\d.]+)*C([\d.]+)(?:[CFSBHZ][-+]?[\d.]+)*)$/.exec(line);
    if (tdef) {
      const fn = pendingFunction;
      pendingFunction = undefined;
      const plated = fn ? fn[0] === "Plated" : undefined;
      // Tool diameters always have a decimal point in practice; plain digits use the coordinate format.
      tools.set(Number(tdef[1]), { diameter: tdef[3]!.includes(".") ? Number(tdef[3]) * scale : num(tdef[3]!), function: fn, plated });
      continue;
    }
    if (header) continue;
    if (line === "G90") {
      incremental = false;
      continue;
    }
    if (line === "G91") {
      incremental = true;
      continue;
    }
    if (line === "G05" || line === "G81" || line === "M30" || line === "M00" || line === "%") {
      if (line === "G05") routing = false;
      continue;
    }
    const tsel = /^T0*(\d+)$/.exec(line);
    if (tsel) {
      tool = Number(tsel[1]);
      if (tool !== 0 && !tools.has(tool)) warnings.add(`${fileName}: tool T${tool} used but not defined in the header`);
      continue;
    }
    if (line === "M15") {
      routeStart = { x, y };
      continue;
    }
    if (line === "M16" || line === "M17") {
      routeStart = undefined;
      continue;
    }
    // Coordinates, optionally with G00/G01 (routing), and G85 slots: X..Y..G85X..Y..
    const m = /^(G0[0-3])?(?:X([-+]?[\d.]+))?(?:Y([-+]?[\d.]+))?(?:(G85)(?:X([-+]?[\d.]+))?(?:Y([-+]?[\d.]+))?)?$/.exec(line);
    if (!m || (m[2] === undefined && m[3] === undefined && !m[1])) {
      if (!/^(G\d+|M\d+|FMAT|ICI|VER|DETECT|ATC|OFF|R\d)/.test(line)) warnings.add(`${fileName}: unrecognised line "${line.slice(0, 40)}"`);
      continue;
    }
    const nx = m[2] !== undefined ? (incremental ? x : 0) + num(m[2]) : x;
    const ny = m[3] !== undefined ? (incremental ? y : 0) + num(m[3]) : y;
    const info = tool === undefined ? undefined : tools.get(tool);
    const diameter = info?.diameter ?? 0;
    const hit = (a: Point, b?: Point) =>
      hits.push({ at: { x: a.x, y: -a.y || 0 }, end: b && { x: b.x, y: -b.y || 0 }, diameter, plated: toolPlated(tool), function: info?.function });
    if (m[1] === "G00") {
      routing = true;
      routeStart = undefined;
      x = nx;
      y = ny;
      continue;
    }
    if (m[4]) {
      const ex = m[5] !== undefined ? num(m[5]) : nx;
      const ey = m[6] !== undefined ? num(m[6]) : ny;
      hit({ x: nx, y: ny }, { x: ex, y: ey });
      x = ex;
      y = ey;
      continue;
    }
    if (routing && m[1] === "G01" && routeStart) {
      hit(routeStart, { x: nx, y: ny });
      routeStart = { x: nx, y: ny };
    } else if (!routing) hit({ x: nx, y: ny });
    x = nx;
    y = ny;
  }
  return { hits, fileFunction, generator, warnings: [...warnings] };
}
