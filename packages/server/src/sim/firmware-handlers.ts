/**
 * The firmware methods (D0526): keep a `.hex` in the cell and set it on a part (through the design's own command, so it is
 * undoable and has its history), and read what a run's code sent over serial. What a part's card shows comes with `sim.part`.
 */
import { readdirSync } from "node:fs";
import { basename, isAbsolute, join, normalize } from "node:path";
import { type Actor, type Engine, FIRMWARE_CHIPS, FIRMWARE_DIR, FIRMWARE_FIELD, FIRMWARE_LIMITS, FIRMWARE_MAX_S, firmwareHash, firmwareNameOk, firmwarePins, type FirmwareChip, type Methods, parseIntelHex, type Project, serialText, type SimPartFirmware, SIMS_DIR, SIM_POINTS_DIR } from "@zhinu/core";
import { hexFromKb, readFirmwareRun, readHex, speedLine, writeHex } from "./firmware.ts";
import { readRun, readRunResults, runDirOf, simViewDir } from "./view.ts";

type FirmwareMethod = "sim.firmware.set" | "sim.firmware.serial";
type Handlers = { [M in FirmwareMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

/** The placed part and its chip, if it is one that can run firmware. */
function chipOf(p: Project, symbol: string): { ref: string; file?: string; chip?: FirmwareChip } | undefined {
  for (const d of Object.values(p.sheets)) {
    const s = d.symbols.find((x) => x.uuid === symbol);
    if (!s) continue;
    const lib = d.libSymbols[s.libId];
    const chip = firmwarePins([s.libId.split(":").pop(), s.fields["Value"], lib?.fields["Value"]], lib?.pins ?? [])?.chip;
    const file = s.fields[FIRMWARE_FIELD]?.trim();
    return { ref: s.annotations[0]?.reference ?? symbol, ...(file ? { file } : {}), ...(chip ? { chip } : {}) };
  }
  return undefined;
}

const hexFiles = (view: string | undefined) => {
  try {
    return view ? readdirSync(join(view, FIRMWARE_DIR)).filter(firmwareNameOk).sort() : [];
  } catch {
    return [];
  }
};

/** The firmware part of a part's card (`sim.part`): undefined for a part that can't run any and has none set. */
export function partFirmware(p: Project, symbol: string, designDir: string | undefined): SimPartFirmware | undefined {
  const c = chipOf(p, symbol);
  if (!c || (!c.chip && !c.file)) return undefined;
  const view = designDir ? simViewDir(designDir) : undefined;
  const out: SimPartFirmware = { ...(c.chip ? { chip: c.chip, label: FIRMWARE_CHIPS[c.chip] } : { label: "not a part that can run firmware" }), files: hexFiles(view), limits: FIRMWARE_LIMITS, maxMs: FIRMWARE_MAX_S * 1000 };
  if (!c.file) return out;
  const text = view ? readHex(view, c.file) : undefined;
  if (text === undefined) return { ...out, file: c.file, error: `${c.file} isn't in the cell (views/simulation/${FIRMWARE_DIR}/)` };
  try {
    return { ...out, file: c.file, hash: firmwareHash(text), bytes: parseIntelHex(text).bytes };
  } catch (e) {
    return { ...out, file: c.file, error: (e as Error).message };
  }
}

export function firmwareHandlers(host: { engine(): Engine; kb(): string | undefined; designFolder(): string | undefined; makeDesignFolder(): string; filesChanged(): void; changed(): void }): Handlers {
  return {
    "sim.firmware.set": ({ symbol, file, text, path, remove, why }, client) => {
      const e = host.engine();
      const c = chipOf(e.state, symbol);
      if (!c) throw new Error(`No part ${symbol}`);
      const set = (value: string, reason: string) => {
        if ((c.file ?? "") !== value) e.dispatch(client.actor, { type: "symbol.setField", args: { uuid: symbol, name: FIRMWARE_FIELD, value } }, { why: why ?? reason });
        host.changed();
        const f = partFirmware(e.state, symbol, host.designFolder());
        return { ref: c.ref, ...(f ? { firmware: f } : {}) };
      };
      if (remove) return set("", `${c.ref}: no firmware`);
      if (!c.chip) throw new Error(`${c.ref} can't run firmware: only an Arduino Uno or Nano or an ATmega328P does, known by its symbol's name and pin names (KiCad's MCU_Module:Arduino_UNO_R3, MCU_Module:Arduino_Nano_v3.x or MCU_Microchip_ATmega:ATmega328P-…)`);
      if (text !== undefined && path !== undefined) throw new Error("Give the .hex file's text or its path, not both");
      const name = file?.trim() || (path ? basename(path.replace(/\\/g, "/")) : `${c.ref.toLowerCase().replace(/[^a-z0-9]/g, "-")}.hex`);
      const hex = text ?? (path !== undefined ? hexFromKb(host.kb(), path) : undefined);
      if (hex !== undefined) {
        writeHex(simViewDir(host.makeDesignFolder()), name, hex);
        host.filesChanged();
      } else {
        const d = host.designFolder();
        if (!d || readHex(simViewDir(d), name) === undefined) throw new Error(`${name} isn't in the cell yet: give its text (or a path in the knowledge base). In the cell: ${hexFiles(d && simViewDir(d)).join(", ") || "none"}`);
      }
      return set(name, `${c.ref} runs ${name}`);
    },
    "sim.firmware.serial": ({ dir, point, test }) => {
      const d = host.designFolder();
      if (!d) throw new Error("This design has no folder, so it has no runs");
      const view = simViewDir(d);
      const rel = normalize(dir.replace(/\\/g, "/").replace(new RegExp(`^${SIMS_DIR}/`), "")).replace(/\\/g, "/");
      if (isAbsolute(rel) || rel.split("/").includes("..")) throw new Error(`${dir} isn't a run of this cell`);
      // The run folder, or a point's test folder inside it (as sim.run gives it).
      const [kind, time, ...inside] = rel.split("/");
      const runRel = `${kind}/${time}`;
      const abs = runDirOf(view, runRel);
      let folder = join(abs, ...inside);
      if (!inside.length && kind !== "scratch") {
        const rec = readRun(view, runRel);
        if (!rec) throw new Error(`No run ${dir}`);
        const lines = readRunResults(view, runRel);
        const line = lines.find((l) => l.point === (point ?? 1));
        if (!line) throw new Error(`${dir} has no point ${point ?? 1} (yet)`);
        folder = join(abs, SIM_POINTS_DIR, line.dir, test ?? rec.tests[0] ?? "");
        if (test && !rec.tests.includes(test)) throw new Error(`${dir} has no test ${test} (it has ${rec.tests.join(", ")})`);
      }
      const r = readFirmwareRun(folder);
      if (!r) return { firmware: null, text: "" };
      const speed = speedLine(r);
      const text = r.parts.map((p) => `${r.parts.length > 1 ? `${p.ref}${p.analysis ? `, analysis ${p.analysis + 1}` : ""}:\n` : ""}${serialText(p)}`).join("\n");
      return { firmware: r, text, ...(speed ? { speed } : {}) };
    },
  };
}
