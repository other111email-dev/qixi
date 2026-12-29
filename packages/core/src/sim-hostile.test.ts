/** What a simulation leaves may be written by a script (Q0095): reading a few MB of anything takes well under a second or so, and says what it left out. */
import { afterEach, describe, expect, it } from "vitest";
import { digitalBuses, busValues, parseVcd, VCD_MAX } from "./xspice.ts";
import { withDigital } from "./plot-raw.ts";
import { runFromDeck } from "./sim.ts";
import { parseRaw, RAW_MAX } from "./sim-raw.ts";

const MB = 1_000_000;
const head = (vars: number, points: number) => `Title: t\nPlotname: Transient Analysis\nFlags: real\nNo. Variables: ${vars}\nNo. Points: ${points}\nVariables:\n`;
/** Reading twice as much takes about twice as long, not four times: measured against itself, so a busy computer doesn't matter much. */
function linear(make: (bytes: number) => string, read: (t: string) => unknown) {
  const time = (bytes: number) => {
    const t = make(bytes);
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = Date.now();
      read(t);
      best = Math.min(best, Date.now() - t0);
    }
    return best;
  };
  const small = time(0.5 * MB), large = time(4 * MB);
  // Eight times as much: sixty-four times as long when it is quadratic.
  expect(large, `${Math.round(small)} ms for 0.5 MB, ${Math.round(large)} ms for 4 MB`).toBeLessThan(Math.max(500, small * 24));
}

describe("a raw file written to be slow", () => {
  const kept = { ...RAW_MAX };
  afterEach(() => void Object.assign(RAW_MAX, kept));
  const files: Record<string, (bytes: number) => string> = {
    "variables without end": (n) => head(1e9, 1) + "\n".repeat(n),
    "one line of values": (n) => `${head(1, 1e9)}\t0\ta\tv\nValues:\n${"1 2 ".repeat(n / 4)}`,
    "a line for each value": (n) => `${head(1, 1e9)}\t0\ta\tv\nValues:\n${"1\n2\n".repeat(n / 4)}`,
    "many plots": (n) => `${head(1, 1)} 0 a v\nValues:\n0 1\n`.repeat(n / 110),
    "blank lines": (n) => "\n".repeat(n),
    "one word": (n) => `${head(1, 1e9)} 0 a v\nValues:\n${"x".repeat(n)}`,
  };
  for (const [what, make] of Object.entries(files)) it(what, () => linear(make, (t) => parseRaw(t)), 30_000);

  // Reading isn't all: a run is made of it, which looks at every name again.
  const run = (t: string) => runFromDeck({ nodes: { out: "out" }, elements: [], missing: [], disabled: [], warnings: [], designHash: "", hash: "" } as never, { commands: [], ownControl: true, analyses: [] } as never, parseRaw(t), "ngspice", "", {});
  const names = (name: string) => (n: number) => {
    const k = Math.floor(n / name.length);
    return `${head(k + 1, 2)} 0 time time\n${` 1 ${name} voltage\n`.repeat(k)}Values:\n${`0 ${"1 ".repeat(k + 1)}\n`.repeat(2)}`;
  };
  for (const name of [`v(n.x.${"#".repeat(488)}`, `v(n.x.${"#".repeat(487)})`, `v(${"(".repeat(490)}`, `i(${":".repeat(490)}`, `${"#branch".repeat(70)}x`, `@${"[i]".repeat(160)}x`, `v(${"a.".repeat(245)}`])
    it(`a run with many names like ${name.slice(0, 12)}…`, () => {
      linear(names(name), run);
      // Twice as many take twice as long whatever a name costs, so its own length is measured against plain names as long.
      const took = (n: string) => {
        const t = names(n)(4 * MB), t0 = Date.now();
        run(t);
        return Date.now() - t0;
      };
      const plain = took(`v(${"a".repeat(name.length - 3)})`), hostile = took(name);
      expect(hostile, `${plain} ms for plain names`).toBeLessThan(Math.max(1000, 8 * plain));
    }, 60_000);

  it("keeps to its limits, and says so", () => {
    Object.assign(RAW_MAX, { vectors: 3, plots: 2, values: 12 });
    const said: string[] = [];
    const one = `${head(1, 1)}\t0\ta\tv\nValues:\n0\t1\n`;
    expect(parseRaw(one.repeat(5), said)).toHaveLength(2);
    expect(said).toEqual(["only the first 2 plots were read"]);
    said.length = 0;
    expect(parseRaw(one.repeat(2), said)).toHaveLength(2);
    expect(said).toEqual([]);
    expect(parseRaw(`${one}${head(9, 1)}${"\t0\ta\tv\n".repeat(9)}Values:\n`, said)).toHaveLength(1);
    expect(said.join()).toMatch(/more than 3 signals.*only the 1 before/);
    said.length = 0;
    expect(parseRaw(`${head(1, 100)}\t0\ta\tv\nValues:\n${Array.from({ length: 100 }, (_, i) => `${i}\t${i}\n`).join("")}`, said)[0]).toMatchObject({ points: 6 });
    expect(said).toEqual(["only the first 12 values were read"]);
  });
  it("reads complex values, a run cut off in a point, and a second plot as before", () => {
    const text = `${head(2, 2).replace("real", "complex")}\t0\tfrequency\tfrequency\n\t1\tV(A)\tvoltage\nValues:\n0\t1,0\n\t2,-3\n\n1\t2,0\n\t4,5\n${head(2, 3)}\t0\ttime\ttime\n\t1\tv(b)\tvoltage\nValues:\n0\t0\n\t1\n1\t1\n`;
    const [a, b] = parseRaw(text.replace(/\n/g, "\r\n"));
    expect(a).toMatchObject({ complex: true, points: 2, vectors: [{ name: "frequency", real: [1, 2] }, { name: "v(a)", real: [2, 4], imag: [-3, 5] }] });
    expect(b).toMatchObject({ points: 2, vectors: [{ real: [0, 1] }, { name: "v(b)", real: [1, NaN] }] });
  });
});

describe("a VCD file written to be slow", () => {
  const kept = { ...VCD_MAX };
  afterEach(() => void Object.assign(VCD_MAX, kept));
  it("changes without end, signals without end, one word", () => {
    linear((n) => `$var wire 1 a b $end\n${"#1 0a 1a ".repeat(n / 9)}`, (t) => parseVcd(t));
    linear((n) => "$var wire 1 a b $end\n".repeat(n / 21), (t) => parseVcd(t));
    linear((n) => `$comment ${"x ".repeat(n / 2)}`, (t) => parseVcd(t));
  }, 30_000);
  it("words that are passed over count too", () => {
    Object.assign(VCD_MAX, { words: 1000 });
    for (const t of [`$comment ${"x ".repeat(5000)}$end`, `$var ${"x ".repeat(5000)}$end`, `$timescale ${"x ".repeat(5000)}$end`]) {
      const said: string[] = [];
      expect(parseVcd(`${t} $var wire 1 a late $end #1 1a`, said).map((x) => x.name)).not.toContain("late");
      expect(said.join()).toMatch(/change too often/);
    }
  });
  it("keeps to its limits, and says so", () => {
    Object.assign(VCD_MAX, { signals: 2, words: 40 });
    const said: string[] = [];
    const s = parseVcd(`$timescale 1 ns $end $var wire 1 a a $end $var wire 1 b b $end $var wire 1 c c $end ${Array.from({ length: 50 }, (_, i) => `#${i} ${i % 2}a`).join(" ")}`, said);
    expect(s.map((x) => x.name)).toEqual(["a", "b"]);
    expect(said).toEqual([expect.stringMatching(/change too often: they were read up to .* s/), "only the first 2 digital signals were read, 1 left out"]);
  });
  it("buses of many signals and many changes", () => {
    const names = Array.from({ length: 20_000 }, (_, i) => `D(q${i})`), t0 = Date.now();
    expect(digitalBuses(names)[0]!.members).toHaveLength(20_000);
    const x = Array.from({ length: 50_000 }, (_, i) => i);
    const bit = { x, logic: x.map((i) => String(i % 2)).join("") };
    expect(busValues([bit, bit]).v.slice(0, 3)).toEqual(["0", "3", "0"]);
    expect(Date.now() - t0).toBeLessThan(2000);
    // Too much to write out: its bits are there, the bus isn't.
    const wide = `$timescale 1 ns $end\n${Array.from({ length: 1500 }, (_, i) => `$var wire 1 i${i} q${i} $end`).join("\n")}\n${Array.from({ length: 20 }, (_, t) => `#${t}\n${Array.from({ length: 1500 }, (_, i) => `${t % 2}i${i}`).join("\n")}`).join("\n")}`;
    const [p] = withDigital([{ title: "t", x: { name: "time", unit: "s", values: [0, 1] }, traces: [] } as never], wide);
    expect(p!.traces).toHaveLength(1500);
  }, 20_000);
});
