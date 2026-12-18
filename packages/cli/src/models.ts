/**
 * 3D model records from the command line (D0425–D0428), no Zhinü session needed. The person running it is the actor.
 *
 *   zhinu models list <kb>                                       footprints with model records
 *   zhinu models show <kb> <Lib:Footprint>                       a footprint's models, checks and choice
 *   zhinu models fetch <kb> <Lib:Footprint> [--tag 9.0.8] [--from auto|installed|fetch]   KiCad's model (D0426)
 *   zhinu models add <kb> <Lib:Footprint> <file.step> --kind manufacturer|easyeda|kicad|zhinu-generator [--url …] [--note …]
 *   zhinu models generate <kb> <Lib:Footprint> [--value …] [--colour red] [--height 0.6] [--mpn …] [--reason …]   Zhinü's generator (D0430)
 *   zhinu models check <kb> <Lib:Footprint> <model-id> [--footprint file.kicad_mod]   box and pads against the footprint
 *   zhinu models choose <kb> <Lib:Footprint> <model-id> --reason … [--differs …] [--mpn …]
 *   zhinu models verify <kb> <Lib:Footprint> <model-id> verified|disputed --note …
 */
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import type { Actor } from "@zhinu/core";
import { parseFootprint } from "@zhinu/kicad-io";
import { cliFootprints, modelRecordHandlers } from "@zhinu/server/model-records";

export const modelsUsage = [
  "  zhinu models list|show <kb> [<Lib:Footprint>]           3D model records: source, URL, date, hash, checks, choice (D0425)",
  "  zhinu models fetch <kb> <Lib:Footprint> [--tag 9.0.8] [--from auto|installed|fetch]   KiCad's 3D model, fetched when KiCad isn't installed (D0426)",
  "  zhinu models add <kb> <Lib:Footprint> <file.step> --kind manufacturer|easyeda|kicad|zhinu-generator [--url …] [--note …]",
  "  zhinu models generate <kb> <Lib:Footprint> [--value 1k] [--colour red] [--height mm] [--mpn …] [--reason …]   generate, record, check (and choose with --reason) a model (D0430)",
  "  zhinu models check <kb> <Lib:Footprint> <model> [--footprint file.kicad_mod]   the model against the footprint's pads (D0428)",
  "  zhinu models choose <kb> <Lib:Footprint> <model> --reason … [--differs …] [--mpn …]   which model, and why (D0427)",
  "  zhinu models verify <kb> <Lib:Footprint> <model> verified|disputed --note …",
].join("\n");

type Flags = { tag?: string; from?: string; kind?: string; url?: string; note?: string; reason?: string; differs?: string; mpn?: string; footprint?: string; json?: boolean; value?: string; colour?: string; height?: string };

export async function runModels(args: string[], flags: Flags, actor: () => Actor): Promise<number> {
  const [sub, kb, fp, a, b] = args;
  if (!sub || !kb) throw new Error(`usage:\n${modelsUsage}`);
  const ws = resolve(kb);
  const own = flags.footprint ? parseFootprint(readFileSync(resolve(flags.footprint), "utf8")) : undefined;
  const libs = cliFootprints();
  const h = modelRecordHandlers({ workspace: () => ws, footprint: (id) => own ?? libs.get(id), changed: () => {} });
  const me = () => ({ actor: actor() });
  const out = (x: unknown, text: string) => console.log(flags.json ? JSON.stringify(x, null, 2) : text);
  const need = (...xs: (string | undefined)[]) => {
    if (xs.some((x) => !x)) throw new Error(`usage:\n${modelsUsage}`);
  };
  switch (sub) {
    case "list": {
      const r = await h["models3d.list"]({}, me());
      out(r, r.footprints.length ? r.footprints.map((f) => `${f.footprint}${f.chosen ? ` → ${f.chosen.model}` : ""}\n${f.models.map((m) => `  ${m.id}  ${m.line}`).join("\n")}`).join("\n") : "No 3D model records here.");
      return 0;
    }
    case "show": {
      need(fp);
      const r = await h["models3d.get"]({ footprint: fp! }, me());
      out(r, r.text);
      return 0;
    }
    case "fetch": {
      need(fp);
      const r = await h["models3d.fetchKicad"]({ footprint: fp!, ...(flags.tag ? { tag: flags.tag } : {}), ...(flags.from ? { from: flags.from as "auto" } : {}) }, me());
      out(r, r.text);
      return 0;
    }
    case "add": {
      need(fp, a, flags.kind);
      const r = await h["models3d.add"]({ footprint: fp!, name: basename(a!), path: resolve(a!), source: { kind: flags.kind as "manufacturer", ...(flags.url ? { url: flags.url } : {}), ...(flags.note ? { note: flags.note } : {}) } }, me());
      out(r, `${r.reused ? "Already recorded" : "Recorded"} ${r.record.id} (${r.record.name}, sha256 ${r.record.sha256.slice(0, 12)}…)`);
      return 0;
    }
    case "generate": {
      need(fp);
      const height = flags.height !== undefined ? Number(flags.height) : undefined;
      if (height !== undefined && !Number.isFinite(height)) throw new Error("--height is in mm, a number");
      const r = await h["models3d.generate"]({ footprint: fp!, ...(flags.value !== undefined ? { value: flags.value } : {}), ...(flags.colour ? { colour: flags.colour as "red" } : {}), ...(height !== undefined ? { height } : {}), ...(flags.mpn ? { mpn: flags.mpn } : {}), ...(flags.reason ? { choose: { reason: flags.reason, ...(flags.differs ? { differsBecause: flags.differs } : {}) } } : {}) }, me());
      out(r, r.text);
      return r.check.ok ? 0 : 1;
    }
    case "check": {
      need(fp, a);
      const r = await h["models3d.check"]({ footprint: fp!, model: a! }, me());
      out(r, r.text);
      return r.check.ok ? 0 : 1;
    }
    case "choose": {
      need(fp, a, flags.reason);
      const r = await h["models3d.choose"]({ footprint: fp!, model: a!, reason: flags.reason!, ...(flags.differs ? { differsBecause: flags.differs } : {}), ...(flags.mpn ? { mpn: flags.mpn } : {}) }, me());
      out(r, r.text);
      return 0;
    }
    case "verify": {
      need(fp, a, b, flags.note);
      if (b !== "verified" && b !== "disputed") throw new Error(`usage:\n${modelsUsage}`);
      const r = await h["models3d.verify"]({ footprint: fp!, model: a!, level: b, note: flags.note! }, me());
      out(r, `${r.record.name}: ${r.record.provenance.verification.level} by ${r.record.provenance.verification.by}`);
      return 0;
    }
  }
  throw new Error(`usage:\n${modelsUsage}`);
}
