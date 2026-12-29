/**
 * The Verilog methods (D0527): keep a part's files in the cell and set them on it (through the design's own commands, so
 * it is undoable and has its history), compile them without running anything, and a person's yes to running that content
 * on this computer. What a part's card shows comes with `sim.part`.
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { type Actor, type Engine, type Methods, parseVerilog, parseVerilogPins, type Project, type SimPartVerilog, type SpiceNetlist, VERILOG_DIR, VERILOG_FIELD, VERILOG_LIMITS, VERILOG_MODULE_FIELD, VERILOG_PINS_FIELD, verilogMainOk, verilogOnPins, verilogPinsText } from "@zhinu/core";
import type { NgspiceInfo } from "./ngspice.ts";
import { checkVerilog, compileVerilog, findIcarus, readVerilogSources, verilogFiles, verilogFromKb, verilogTool, VerilogYes, writeVerilog } from "./verilog.ts";
import { simViewDir } from "./view.ts";
import { notLinked, writeFileWhole } from "../code/programs.ts";
import { textHash, writeLogged } from "../code/text-files.ts";
import { itemDir } from "../workspace.ts";

type VerilogMethod = "sim.verilog.set" | "sim.verilog.check" | "sim.verilog.approve";
type Handlers = { [M in VerilogMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> };

interface Placed {
  ref: string;
  value: string;
  fields: Record<string, string>;
  pins: { number: string; name: string }[];
}
function placed(p: Project, symbol: string): Placed | undefined {
  for (const d of Object.values(p.sheets)) {
    const s = d.symbols.find((x) => x.uuid === symbol);
    if (!s) continue;
    const pins = new Map((d.libSymbols[s.libId]?.pins ?? []).map((x) => [x.number, { number: x.number, name: x.name }]));
    return { ref: s.annotations[0]?.reference ?? symbol, value: s.fields["Value"] ?? "", fields: s.fields, pins: [...pins.values()] };
  }
  return undefined;
}

/** A file's text as a person reads it before the yes: characters that hide or turn round what stands beside them are written out. */
const shown = (text: string) => text.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, (c) => `⟨U+${c.charCodeAt(0).toString(16).toUpperCase()}⟩`);

/** The Verilog part of a part's card (`sim.part`): undefined when it has none and the cell has no Verilog files. */
export async function partVerilog(p: Project, symbol: string, designDir: string | undefined, configDir: string | undefined, ngspice: () => Promise<NgspiceInfo>): Promise<SimPartVerilog | undefined> {
  const part = placed(p, symbol);
  const view = designDir ? simViewDir(designDir) : undefined;
  const files = verilogFiles(view);
  const file = part?.fields[VERILOG_FIELD]?.trim();
  if (!part || (!file && !files.length)) return undefined;
  const base = { files, limits: VERILOG_LIMITS, tool: await verilogTool(await ngspice()) };
  if (!file) return base;
  const src = view ? readVerilogSources(view, file) : "this design has no folder";
  if (typeof src === "string") return { ...base, file, pins: part.pins, error: src };
  const text = src.files[0]!.text;
  const yes = configDir ? new VerilogYes(configDir).get(src.hash) : undefined;
  const known = {
    ...base, file, pins: part.pins, hash: src.hash, modules: parseVerilog(text).map((m) => m.name), ...(yes ? { approved: yes } : {}),
    sources: src.files.map((f) => ({ name: f.name, hash: textHash(Buffer.from(f.text, "latin1")), text: shown(Buffer.from(f.text, "latin1").toString("utf8")) })),
  };
  const on = verilogOnPins(file, text, part.value, part.fields, part.pins);
  if (typeof on === "string") return { ...known, error: on };
  return { ...known, module: on.module.name, ports: on.matches, ...(on.problems.length ? { error: on.problems.join("; ") } : {}) };
}

export interface VerilogHost {
  engine(): Engine;
  kb(): string | undefined;
  designFolder(): string | undefined;
  makeDesignFolder(): string;
  configDir(): string | undefined;
  ownersCall(): boolean;
  netlist(): SpiceNetlist;
  ngspice(): Promise<NgspiceInfo>;
  filesChanged(): void;
  changed(): void;
}

export function verilogHandlers(host: VerilogHost): Handlers {
  const find = (symbol: string): Placed => {
    const p = placed(host.engine().state, symbol);
    if (!p) throw new Error(`No part ${symbol}`);
    return p;
  };
  const owner = () => {
    if (!host.ownersCall()) throw new Error("Verilog is a program on the computer Qixi runs on: only the owner of this Qixi can set, check or allow it (D0527)");
  };
  const now = async (symbol: string, ref: string) => {
    const verilog = await partVerilog(host.engine().state, symbol, host.designFolder(), host.configDir(), host.ngspice);
    return { ref, ...(verilog ? { verilog } : {}) };
  };
  return {
    "sim.verilog.set": async ({ symbol, file, text, path, also, module, pins, baseHashes, remove, why, chosen }, client) => {
      owner();
      const e = host.engine();
      const c = find(symbol);
      const set = (name: string, value: string, reason: string) => {
        if ((find(symbol).fields[name] ?? "") !== value) e.dispatch(client.actor, { type: "symbol.setField", args: { uuid: symbol, name, value } }, { why: why ?? reason });
      };
      if (remove) {
        for (const f of [VERILOG_PINS_FIELD, VERILOG_MODULE_FIELD, VERILOG_FIELD]) set(f, "", `${c.ref}: no Verilog`);
        host.changed();
        return now(symbol, c.ref);
      }
      if (text !== undefined && path !== undefined) throw new Error("Give the Verilog file's text or its path, not both");
      const old = c.fields[VERILOG_FIELD]?.trim() ?? "";
      const name = file?.trim() || (path ? basename(path.replace(/\\/g, "/")) : old || `${c.ref.toLowerCase().replace(/[^a-z0-9]/g, "-")}.v`);
      if (!verilogMainOk(name)) throw new Error(`"${name.slice(0, 80)}" can't be a part's Verilog file here: letters, digits, "-", "_", ".", ending in .v or .sv, and not starting with zhinu-, firmware-, verilog- or digital`);
      const src = text ?? (path !== undefined ? verilogFromKb(host.kb(), path) : undefined);
      // Everything that can refuse the fields comes before a file is written.
      const d = host.designFolder();
      const there = d ? readVerilogSources(simViewDir(d), name) : "this design has no folder";
      if (src === undefined && typeof there === "string") throw new Error(`${name} isn't in the cell yet: give its text (or a path in the knowledge base). In the cell: ${verilogFiles(d && simViewDir(d)).join(", ") || "none"}`);
      const main = src ?? (there as Exclude<typeof there, string>).files[0]!.text;
      const wantModule = (module ?? (old === name ? c.fields[VERILOG_MODULE_FIELD] : "") ?? "").trim();
      const has = parseVerilog(main).map((m) => m.name);
      if (module && !has.includes(wantModule)) throw new Error(`${name} has no module ${wantModule.slice(0, 80)} (it has ${has.join(", ") || "none"})`);
      const hand = parseVerilogPins(old === name && (module === undefined || module === c.fields[VERILOG_MODULE_FIELD]) ? c.fields[VERILOG_PINS_FIELD] : undefined);
      for (const [port, pin] of Object.entries(pins ?? {})) {
        if (pin === "") hand.delete(port);
        else hand.set(port, pin);
      }
      if (pins) {
        const on = verilogOnPins(name, main, c.value, { [VERILOG_MODULE_FIELD]: wantModule, [VERILOG_PINS_FIELD]: verilogPinsText(hand) }, c.pins);
        if (typeof on === "string") throw new Error(`${c.ref}: ${on}`);
        if (on.problems.length) throw new Error(`${c.ref}: ${on.problems.join("; ")}`);
      }
      if (src !== undefined || also?.length) {
        const design = host.makeDesignFolder(), view = simViewDir(design), cell = itemDir(design);
        const given = [...(also ?? []), ...(src !== undefined ? [{ name, text: src }] : [])].map((f) => {
          checkVerilog(f.name, f.text);
          const path = join(view, VERILOG_DIR, f.name);
          notLinked(path);
          return { ...f, path, was: existsSync(path) ? readFileSync(path) : undefined };
        }).filter((f) => !f.was?.equals(Buffer.from(f.text)));
        // As every change of text (D0534): not over what nobody read. All are checked before any is written.
        const unread = given.filter((f) => f.was && textHash(f.was) !== baseHashes?.[f.name]);
        if (unread.length) throw new Error(`${unread.map((f) => f.name).join(", ")} ${unread.length === 1 ? "is" : "are"} in the cell already with other text: read it first, then write with the hash it was read at (baseHashes)`);
        for (const f of given) writeLogged(cell, { file: relative(cell, f.path).split(/[\\/]/).join("/"), text: f.text, by: client.actor, why }, () => writeVerilog(view, f.name, f.text), () => (f.was ? writeFileWhole(f.path, f.was) : rmSync(f.path, { force: true })));
        host.filesChanged();
        // A person's own choice of files is their yes (D0527), when these are all it reads: a file that was in the cell
        // already may be someone else's, so then the card asks as before.
        const config = host.configDir();
        if (chosen && client.actor.kind === "human" && config && text !== undefined) {
          const given = new Map([...(also ?? []), { name, text }].map((f) => [f.name, f.text]));
          const all = readVerilogSources(view, name);
          if (typeof all !== "string" && all.files.every((f) => given.get(f.name) === Buffer.from(f.text, "latin1").toString("utf8"))) new VerilogYes(config).set(all.hash, client.actor.id, name);
        }
      }
      set(VERILOG_FIELD, name, `${c.ref} is the Verilog ${name}`);
      set(VERILOG_MODULE_FIELD, wantModule, `${c.ref} is module ${wantModule || "of the file"}`);
      set(VERILOG_PINS_FIELD, verilogPinsText(hand), `${c.ref}: its Verilog's ports on pins`);
      host.changed();
      return now(symbol, c.ref);
    },
    "sim.verilog.check": async ({ symbol }) => {
      owner();
      const c = find(symbol);
      const file = c.fields[VERILOG_FIELD]?.trim();
      if (!file) throw new Error(`${c.ref} has no Verilog`);
      const no = (text: string) => ({ ref: c.ref, ok: false, problems: [{ text }] });
      const n = host.netlist();
      const use = n.verilog.find((v) => v.symbol === symbol);
      if (!use) return no(n.missing.find((m) => m.symbolId === symbol)?.why ?? `${c.ref} isn't in the simulation (left out, or not fitted)`);
      const d = host.designFolder();
      const src = d ? readVerilogSources(simViewDir(d), use.file) : "this design has no folder";
      if (typeof src === "string") return no(src);
      const icarus = await findIcarus(true);
      if (!icarus.tool.available) return no(icarus.tool.why ?? "Icarus Verilog isn't installed");
      const made = await compileVerilog(icarus, [use], new Map([[use.file, src]]));
      return "problems" in made ? { ref: c.ref, ok: false, problems: made.problems } : { ref: c.ref, ok: true, problems: made.warnings };
    },
    "sim.verilog.approve": async ({ symbol, hash, remove }, client) => {
      owner();
      if (client.actor.kind !== "human") throw new Error(`Only a person can allow Verilog to run on this computer: ask them to look at it and press Allow it to run, on the part's card (D0527)`);
      const c = find(symbol);
      const config = host.configDir();
      const d = host.designFolder();
      const file = c.fields[VERILOG_FIELD]?.trim();
      if (!config || !d || !file) throw new Error(`${c.ref} has no Verilog in this cell's ${VERILOG_DIR} folder`);
      const src = readVerilogSources(simViewDir(d), file);
      if (typeof src === "string") throw new Error(`${c.ref}: ${src}`);
      if (src.hash !== hash) throw new Error(`${file} changed since it was shown: look at it again`);
      const yes = new VerilogYes(config);
      if (remove) yes.remove(hash);
      else yes.set(hash, client.actor.id, file);
      host.changed();
      return now(symbol, c.ref);
    },
  };
}
