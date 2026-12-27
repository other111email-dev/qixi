/**
 * ngspice raw files (ASCII, `set filetype=ascii` + `write`), the runner's
 * output (D0098). Format FITTED to what ngspice 43 writes and the ngspice
 * manual's description of rawfiles (§17.5 "write"): a header (Title, Date,
 * Plotname, Flags real|complex, No. Variables, No. Points), "Variables:" lines
 * `<index> <name> <type>`, then "Values:" with each point's index followed by
 * one value per variable (complex: "re,im"). A file may hold several plots.
 *
 * Portable (D0019).
 */

export interface RawVector {
  /** As ngspice names it, lower-case: "time", "v(/out)", "i(r1)", "v1#branch". */
  name: string;
  /** "time", "frequency", "voltage", "current", … */
  type: string;
  real: number[];
  /** Imaginary parts (complex plots only). */
  imag?: number[];
}

export interface RawPlot {
  title: string;
  /** "Operating Point", "Transient Analysis", "AC Analysis", "DC transfer characteristic". */
  plotname: string;
  complex: boolean;
  points: number;
  vectors: RawVector[];
}

export const parseRaw = (text: string): RawPlot[] => readRaw(text);

/**
 * `onlyHeader`: only a binary file's header is here, so its number of points is given as it says. Else a plot has the points
 * that are there: what the counts say comes from whatever wrote the file, and a script can write any (Q0095).
 */
export function readRaw(text: string, onlyHeader = false): RawPlot[] {
  const lines = text.replace(/\r/g, "").split("\n");
  const plots: RawPlot[] = [];
  let i = 0;
  while (i < lines.length) {
    const header: Record<string, string> = {};
    while (i < lines.length && !/^Variables:/i.test(lines[i]!)) {
      const m = lines[i]!.match(/^([A-Za-z. ]+):\s*(.*)$/);
      if (m) header[m[1]!.trim().toLowerCase()] = m[2]!.trim();
      i++;
    }
    if (i >= lines.length) break;
    i++; // "Variables:"
    const nVars = Number(header["no. variables"]);
    const nPoints = Number(header["no. points"]);
    if (!Number.isFinite(nVars) || !Number.isFinite(nPoints)) throw new Error("Not an ngspice raw file (no variable or point count)");
    const complex = /complex/i.test(header["flags"] ?? "");
    const vectors: RawVector[] = [];
    for (let k = 0; k < nVars && i < lines.length && !/^Values:/i.test(lines[i]!); k++, i++) {
      const parts = (lines[i] ?? "").trim().split(/\s+/);
      vectors.push({ name: (parts[1] ?? `v${k}`).toLowerCase(), type: parts[2] ?? "", real: [], ...(complex ? { imag: [] } : {}) });
    }
    while (i < lines.length && !/^Values:/i.test(lines[i]!)) i++;
    i++;
    // Values: tokens in order, each point starting with its index.
    const tokens: string[] = [];
    while (i < lines.length && tokens.length < nPoints * (nVars + 1)) {
      if (/^[A-Za-z][A-Za-z. ]*:/.test(lines[i]!)) break;
      for (const t of lines[i]!.trim().split(/\s+/)) if (t) tokens.push(t);
      i++;
    }
    let t = 0;
    const points = vectors.length ? Math.max(0, Math.min(Math.floor(nPoints), Math.ceil(tokens.length / (vectors.length + 1)))) : 0;
    for (let p = 0; p < points; p++) {
      t++; // point index
      for (const v of vectors) {
        const tok = tokens[t++] ?? "NaN";
        if (complex) {
          const [re, im] = tok.split(",");
          v.real.push(Number(re));
          v.imag!.push(Number(im ?? 0));
        } else v.real.push(Number(tok));
      }
    }
    // Nothing but a header: a run that ended there, or a binary file.
    if (!points && !onlyHeader) continue;
    plots.push({ title: header["title"] ?? "", plotname: header["plotname"] ?? "", complex, points: onlyHeader && vectors.length ? Math.max(0, Math.floor(nPoints)) : points, vectors });
  }
  return plots;
}

/** |z| in dB and phase in degrees, for AC results. */
export const magDb = (re: number, im: number) => 20 * Math.log10(Math.hypot(re, im) || 1e-300);
export const phaseDeg = (re: number, im: number) => (Math.atan2(im, re) * 180) / Math.PI;

/**
 * An ASCII raw file in ngspice's layout (the reverse of `parseRaw`): used to
 * bring runs saved inside a design (format ≤ 13) out into run folders (D0124).
 */
export function writeRaw(plots: RawPlot[]): string {
  const out: string[] = [];
  for (const p of plots) {
    out.push(`Title: ${p.title}`, `Date: `, `Plotname: ${p.plotname}`, `Flags: ${p.complex ? "complex" : "real"}`, `No. Variables: ${p.vectors.length}`, `No. Points: ${p.points}`, "Variables:");
    p.vectors.forEach((v, i) => out.push(`\t${i}\t${v.name}\t${v.type}`));
    out.push("Values:");
    for (let k = 0; k < p.points; k++) {
      p.vectors.forEach((v, i) => {
        const val = p.complex ? `${v.real[k] ?? 0},${v.imag?.[k] ?? 0}` : String(v.real[k] ?? NaN);
        out.push(i === 0 ? ` ${k}\t${val}` : `\t${val}`);
      });
    }
  }
  return out.join("\n") + "\n";
}
