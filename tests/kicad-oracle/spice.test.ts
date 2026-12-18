/**
 * SPICE netlist reference check (D0014, D0097): for designs with simulation
 * models, Zhinü's SPICE elements must match `kicad-cli sch export netlist
 * --format spice`: the same element names, nodes in the same order, and the
 * same value (numerically) or source spec (token by token). Order of lines is
 * free (KiCad's follows its internal symbol order). Parts KiCad writes without
 * a usable model (e.g. "U1 __U1") are the ones Zhinü reports as missing.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildSpice, spiceToNumber } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";

const REPO = join(import.meta.dirname, "../..");
const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const SYMBOLS = process.env.KICAD9_SYMBOL_DIR ?? "/usr/share/kicad/symbols";

const hasKicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const tmp = mkdtempSync(join(tmpdir(), "zhinu-spice-"));

/** Element lines of a SPICE deck: name → tokens after the name. */
function elements(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const raw of text.split("\n")) {
    const l = raw.trim();
    if (!l || l.startsWith(".") || l.startsWith("*") || l.startsWith("+")) continue;
    const [name, ...rest] = l.split(/\s+/);
    out.set(name!.toUpperCase(), rest);
  }
  return out;
}

function stripControl(text: string) {
  return text.replace(/^\.control[\s\S]*?^\.endc\s*$/gim, "").replace(/^\.subckt[\s\S]*?^\.ends.*$/gim, "");
}

const sameToken = (a: string, b: string) => a.toLowerCase() === b.toLowerCase() || (Number.isFinite(spiceToNumber(a)) && spiceToNumber(a) === spiceToNumber(b) && /^[-+\d.]/.test(a));

/**
 * Known differences, on purpose: KiCad's own output there isn't valid SPICE.
 * sallen_key V1: Value "${SIM.PARAMS}" with Sim.Params "ac=1" (type DC) makes
 * kicad-cli write "DC ac=1 AC 1"; Zhinü writes "DC 0 AC 1".
 */
const KNOWN: Record<string, string> = { "sallen_key.kicad_sch:V1": "DC 0 AC 1" };

async function compare(schFile: string) {
  const dir = dirname(schFile);
  const project = await importKicadSchematic(schFile.slice(dir.length + 1), async (p) => readFileSync(join(dir, p), "utf8"));
  const resolve = (p: string) => p.replace(/\$\{KICAD\d*_SYMBOL_DIR\}/g, SYMBOLS).replace(/^(?!\/)/, `${dir}/`);
  // KiCad has no ties for nodes without a DC path (Zhinü adds them for its own runs, D0124): compare without.
  const ours = buildSpice(project, { noTies: true, readLibrary: (p) => (existsSync(resolve(p)) ? readFileSync(resolve(p), "utf8") : undefined) });
  const out = join(tmp, `${Math.random().toString(36).slice(2)}.cir`);
  execFileSync("kicad-cli", ["sch", "export", "netlist", "--format", "spice", "-o", out, schFile], { stdio: "pipe" });
  const theirs = elements(stripControl(readFileSync(out, "utf8")));
  const mine = elements(stripControl(ours.text));
  const missing = new Set(ours.missing.map((m) => m.ref.toUpperCase()));
  const problems: string[] = [];
  for (const [name, toks] of theirs) {
    const m = mine.get(name);
    if (!m) {
      const ref = name.replace(/^X(?=[A-Z])/, "");
      if (!missing.has(name) && !missing.has(ref) && !ours.disabled.map((d) => d.toUpperCase()).includes(name)) problems.push(`${name}: KiCad has it, Zhinü doesn't`);
      continue;
    }
    if (KNOWN[`${schFile.split("/").pop()}:${name}`] && m.join(" ").endsWith(KNOWN[`${schFile.split("/").pop()}:${name}`]!)) continue;
    if (m.length !== toks.length || !m.every((t, i) => sameToken(t, toks[i]!))) problems.push(`${name}: KiCad "${toks.join(" ")}", Zhinü "${m.join(" ")}"`);
  }
  for (const name of mine.keys()) if (!theirs.has(name)) problems.push(`${name}: Zhinü has it, KiCad doesn't`);
  return { ours, problems };
}

describe.skipIf(!hasKicadCli)("SPICE netlist vs kicad-cli", () => {
  for (const name of ["sim_divider", "sim_rc", "sim_opamp", "rc_filter"]) {
    it(`fixture ${name}`, async () => {
      const { problems, ours } = await compare(join(REPO, "fixtures/kicad", name, `${name}.kicad_sch`));
      expect(problems).toEqual([]);
      if (name === "sim_opamp") expect(ours.missing.map((m) => m.ref)).toEqual(["U1"]);
    });
  }

  // g2: a Sim.Pins that names only some ports. KiCad 9.0.8 (sim_model.cpp `ReadDataFields`) runs `createPins`
  // (model pin i → symbol pin i) and then `ParsePins`, which moves only the ports it names: here "-" moves to
  // pin 1 and "+" stays on pin 1 by position. Zhinü writes the same netlist and warns that "+" is only a guess.
  it("a Sim.Pins naming only some ports: the rest keep their position, as KiCad", async () => {
    const src = readFileSync(join(REPO, "fixtures/kicad/sim_divider/sim_divider.kicad_sch"), "utf8");
    const edited = src.replace(/\(property "Sim\.Pins" "1=\+ 2=-"/g, '(property "Sim.Pins" "1=-"');
    expect(edited).not.toBe(src);
    const dir = join(tmp, "partial-pins");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "sim_divider.kicad_sch");
    writeFileSync(file, edited);
    const { problems, ours } = await compare(file);
    expect(problems).toEqual([]);
    const v1 = ours.elements.find((e) => e.ref === "V1")!;
    expect(v1.pins[0]!.node).toBe(v1.pins[1]!.node);
    expect(ours.pinChecks.map((c) => c.ref)).toEqual(["V1"]);
    expect(ours.warnings.join("\n")).toMatch(/V1: .*port \+ → pin 1.* only by position/);
  });

  // KiCad's simulation demos: every element Zhinü models must match; the rest must be reported missing.
  // up-down-counter is KiCad's XSPICE demo (D0510): a SUBCKT whose inside is an XSPICE state machine with bridges.
  const demos = ["v_i_sources/v_i_sources", "sallen_key/sallen_key", "rectifier/rectifier", "generic_models/generic_opamp_bip", "up-down-counter/up-down-c"];
  for (const d of demos) {
    const file = join(DEMOS, "simulation", `${d}.kicad_sch`);
    it.skipIf(!existsSync(file))(`KiCad demo ${d}`, async () => {
      const { problems } = await compare(file);
      expect(problems).toEqual([]);
    });
  }
});

// D0510: KiCad's XSPICE demo imports and simulates. Its counter is a subcircuit holding ngspice's built-in d_state
// state machine (reading state-3bit-count.in by a plain name) between adc and dac bridges. KiCad points ngspice's
// code-model input path at the project folder (eeschema/sim/ngspice.cpp NGSPICE::setCodemodelsInputPath); Zhinü's
// runner does the same through ngspice-shared.py. The run needs libngspice (KiCad's) and Python; it skips without them.
const UPDOWN = join(DEMOS, "simulation", "up-down-counter", "up-down-c.kicad_sch");
const LIBNGSPICE = ["/usr/lib/x86_64-linux-gnu/libngspice.so.0", "/usr/lib/libngspice.so.0"].find((f) => existsSync(f));
describe.skipIf(!existsSync(UPDOWN) || !LIBNGSPICE)("KiCad's XSPICE demo simulates (D0510)", () => {
  it("up-down-counter: the 3-bit counter's outputs count on the clock", async () => {
    const dir = dirname(UPDOWN);
    const project = await importKicadSchematic("up-down-c.kicad_sch", async (p) => readFileSync(join(dir, p), "utf8"));
    const resolve = (p: string) => p.replace(/^(?!\/)/, `${dir}/`);
    const ours = buildSpice(project, { readLibrary: (p) => (existsSync(resolve(p)) ? readFileSync(resolve(p), "utf8") : undefined), includePath: resolve });
    expect(ours.missing).toEqual([]);
    expect(ours.warnings.filter((w) => /XSPICE|code model/i.test(w))).toEqual([]);
    const run = mkdtempSync(join(tmp, "updown-"));
    const deck = ours.text.replace(/\n\.end\s*$/i, "\n.control\nset filetype=ascii\ntran 1u 400u\nwrite out.raw all\n.endc\n.end\n");
    writeFileSync(join(run, "deck.cir"), deck);
    const helper = join(REPO, "packages/server/src/sim/ngspice-shared.py");
    const log = execFileSync("python3", ["-I", helper, LIBNGSPICE!, "run", join(run, "deck.cir"), dir], { cwd: run, encoding: "utf8", timeout: 60_000 });
    expect(log).not.toMatch(/error: circuit not parsed|unable to find definition of model/i);
    expect(existsSync(join(run, "out.raw")), `${log}\n---\n${deck}`).toBe(true);
    const raw = readFileSync(join(run, "out.raw"), "utf8");
    const names = [...raw.matchAll(/^\t(\d+)\t(\S+)\t/gm)].map((m) => m[2]!);
    const values = raw.split("Values:\n")[1]!.trim().split(/\s+/);
    const width = names.length + 1;
    const b0 = names.indexOf("v(/q1)");
    expect(b0).toBeGreaterThan(0);
    const series = Array.from({ length: Math.floor(values.length / width) }, (_, i) => Number(values[i * width + 1 + b0]));
    const edges = series.filter((v, i) => i > 0 && (series[i - 1]! < 2.5) !== (v < 2.5)).length;
    // A 24 µs clock for 400 µs (16 rising edges): the lowest bit (Q1 on the sheet) toggles on each.
    expect(edges).toBeGreaterThan(8);
  }, 90_000);
});

