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

/**
 * The most that is read of one file (chosen, far over any circuit): whatever wrote the file may be a script, and reading
 * must not hold everybody else up (Q0095). `said` hears what was left out, in words.
 */
export const RAW_MAX = { plots: 10_000, vectors: 20_000, allVectors: 200_000, values: 25_000_000, name: 500 };

export const parseRaw = (text: string, said?: string[]): RawPlot[] => readRaw(text, false, said);

/** The longest number that is read; ngspice writes 22 characters, twice for a complex one. */
const WORD = 100;

/** The lines a plot's header is read from; whatever is between them is passed over. */
const HEADER = /^(title|plotname|flags|no\. variables|no\. points|variables)[ \t]*:([^\n]*)/gim;

/**
 * Line by line, once through. `onlyHeader`: only a binary file's header is here, so its number of points is given as it
 * says. Else a plot has the points that are there: what the counts say comes from whatever wrote the file (Q0095).
 */
export function readRaw(text: string, onlyHeader = false, said?: string[]): RawPlot[] {
  const plots: RawPlot[] = [];
  let at = 0, all = 0, values = 0;
  /** The line at hand, and where it starts; undefined at the end. */
  let line = undefined as string | undefined, start = 0;
  const next = () => {
    start = at;
    if (at >= text.length) return (line = undefined);
    const nl = text.indexOf("\n", at), end = nl < 0 ? text.length : nl;
    line = text.slice(at, end).replace(/\r/g, "");
    at = end + 1;
    return line;
  };
  const headers = new RegExp(HEADER);
  for (;;) {
    const header: Record<string, string> = {};
    headers.lastIndex = start;
    let m = headers.exec(text);
    for (; m && m[1]!.toLowerCase() !== "variables"; m = headers.exec(text)) header[m[1]!.toLowerCase()] = m[2]!.slice(0, 1000).trim();
    if (!m) break;
    at = text.indexOf("\n", m.index) + 1 || text.length;
    next();
    const nVars = Number(header["no. variables"]);
    const nPoints = Number(header["no. points"]);
    if (!Number.isFinite(nVars) || !Number.isFinite(nPoints)) throw new Error("This isn't a simulation's waveform file (it doesn't say how many signals and points it has)");
    const complex = /complex/i.test(header["flags"] ?? "");
    const vectors: RawVector[] = [];
    let k = 0;
    for (; k < nVars && line !== undefined && !/^Values:/i.test(line); k++, next()) {
      if (k >= RAW_MAX.vectors || all + k >= RAW_MAX.allVectors) {
        const why = k >= RAW_MAX.vectors ? `a plot has more than ${RAW_MAX.vectors} signals` : `its plots have more than ${RAW_MAX.allVectors} signals together`;
        // A binary file is somebody's own, opened to look at; and what follows can't be found without this one's size.
        if (onlyHeader) throw new Error(`The file is more than Qixi reads: ${why}`);
        said?.push(`${why}, so only the ${plots.length} before were read`);
        return plots;
      }
      const parts = line.slice(0, 2 * RAW_MAX.name).trim().split(/\s+/);
      vectors.push({ name: (parts[1] ?? `v${k}`).toLowerCase().slice(0, RAW_MAX.name), type: parts[2] ?? "", real: [], ...(complex ? { imag: [] } : {}) });
    }
    const width = k + 1, kept = vectors.length;
    all += kept;
    while (line !== undefined && !/^Values:/i.test(line)) next();
    next();
    // Values: in order, each point starting with its index.
    const most = k ? Math.min(Math.max(0, Math.floor(nPoints)) * width, RAW_MAX.values - values) : 0;
    let n = 0;
    // Word by word from here, without lines of their own: most of a file is this.
    let i = line === undefined ? text.length : start;
    while (n < most) {
      while (i < text.length && text.charCodeAt(i) <= 32) i++;
      if (i >= text.length) break;
      const from = i, first = text.charCodeAt(i) | 32;
      // The next plot's header.
      if (first >= 97 && first <= 122 && (from === 0 || text[from - 1] === "\n") && /^[A-Za-z][A-Za-z. ]*:/.test(text.slice(from, from + 200))) break;
      while (i < text.length && text.charCodeAt(i) > 32) i++;
      const v = (n++ % width) - 1;
      if (v < 0) continue;
      const tok = text.slice(from, Math.min(i, from + WORD));
      if (complex) {
        const [re, im] = tok.split(",", 2);
        vectors[v]!.real.push(Number(re));
        vectors[v]!.imag!.push(Number(im ?? 0));
      } else vectors[v]!.real.push(Number(tok));
    }
    at = i;
    next();
    const points = onlyHeader && kept ? Math.max(0, Math.floor(nPoints)) : Math.ceil(n / width);
    values += n;
    // A run that ended in the middle of a point.
    if (!onlyHeader && n % width) for (const v of vectors) if (v.real.length < points) (v.real.push(NaN), v.imag?.push(0));
    // Nothing but a header: a run that ended there, or a binary file.
    if (points || onlyHeader) plots.push({ title: header["title"] ?? "", plotname: header["plotname"] ?? "", complex, points, vectors });
    if (values >= RAW_MAX.values) {
      said?.push(`only the first ${RAW_MAX.values} values were read`);
      break;
    }
    if (plots.length >= RAW_MAX.plots) {
      if (/^Variables:/im.test(text.slice(at))) said?.push(`only the first ${plots.length} plots were read`);
      break;
    }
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

/** Every host has it; core's types don't (D0019), as with TextDecoder in plot-raw.ts. */
declare const TextEncoder: new () => { encode(text: string): Uint8Array };

/** The same in ngspice's binary form, as Qixi's own runs are written (D0587): a third of the text's size. */
export function writeRawBinary(plots: RawPlot[]): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const p of plots) {
    const head = [`Title: ${p.title}`, `Date: `, `Plotname: ${p.plotname}`, `Flags: ${p.complex ? "complex" : "real"}`, `No. Variables: ${p.vectors.length}`, `No. Points: ${p.points}`, "Variables:", ...p.vectors.map((v, i) => `\t${i}\t${v.name}\t${v.type}`), "Binary:", ""];
    parts.push(new TextEncoder().encode(head.join("\n")));
    const per = p.complex ? 2 : 1, d = new DataView(new ArrayBuffer(p.points * p.vectors.length * per * 8));
    let at = 0;
    for (let k = 0; k < p.points; k++) for (const v of p.vectors) {
      d.setFloat64(at, v.real[k] ?? NaN, true);
      if (p.complex) d.setFloat64(at + 8, v.imag?.[k] ?? 0, true);
      at += per * 8;
    }
    parts.push(new Uint8Array(d.buffer));
  }
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of parts) (out.set(x, at), (at += x.length));
  return out;
}
