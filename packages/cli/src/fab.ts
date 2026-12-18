/**
 * `zhinu fab jlc <board.kicad_pcb> [<out-dir>] [--writer zhinu|kicad]` (add-on "fab", D0180, D0276): the JLCPCB
 * Gerber zip, BOM and CPL; Gerbers from Zhinü's own writers by default, kicad-cli with `--writer kicad`.
 * `zhinu fab write <board.kicad_pcb | layout.jsonl | views/layout | layout.json> [<out-dir>]` (D0275): Gerber X2 + Excellon from Zhinü's
 * own writers (a layout database file with an IC technology writes GDS).
 * `zhinu parts lookup|jlc-list …` (core parts, D0179): LCSC numbers, basic / extended, from the person's
 * own LCSC key (if any) and the JLC parts list they imported. Keys and the list live in Zhinü's config
 * folder ($ZHINU_CONFIG_DIR, else ~/.config/zhinu), as for the session.
 */
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { writeFabFiles } from "@zhinu/board";
import { importKicadLayout } from "@zhinu/kicad-io";
import { basename, dirname, join, resolve } from "node:path";
import { JLC_LIBRARY_LABEL, jlcOf } from "@zhinu/core";
import { writeJlcFabPackage } from "@zhinu/server/fab";
import { PartSearchHost } from "@zhinu/server/parts";
import { readLayoutPath } from "@zhinu/server/layout-store";
import { kicadFootprintReader } from "@zhinu/server/export";

export const fabUsage = `  zhinu fab jlc <board.kicad_pcb> [<out-dir>] [--keep-dnp] [--writer zhinu|kicad] [--json]   JLCPCB Gerber zip, BOM and CPL (add-on fab; --writer kicad needs kicad-cli)
  zhinu fab write <board.kicad_pcb | layout.jsonl | views/layout | layout.json> [<out-dir>] [--json]   Gerber X2 + Excellon drill (or GDS for an IC) from Zhinü's own writers`;
export const partsUsage = `  zhinu parts lookup <C-number | MPN | words> [--offline]   LCSC numbers, stock, JLC basic / extended
  zhinu parts jlc-list import <file.csv> | status | clear   the JLC parts list used for basic / extended, offline`;

export async function runFab(args: string[], flags: { json?: boolean; "keep-dnp"?: boolean; writer?: string }): Promise<number> {
  const [sub, pcb, out] = args;
  if (sub === "write" && pcb) {
    // A KiCad board, or Zhinü's own layout (D0483): `layout.jsonl`, its view folder, or an old `layout.json`.
    const own = !/\.kicad_pcb$/i.test(pcb);
    const db = own ? readLayoutPath(pcb, kicadFootprintReader() ?? undefined) : importKicadLayout(readFileSync(pcb, "utf8"), basename(pcb));
    const outDir = resolve(out ?? join(statSync(pcb).isDirectory() ? pcb : dirname(pcb), "fab"));
    const r = writeFabFiles(db, { name: statSync(pcb).isDirectory() ? basename(resolve(pcb, "..", "..")) : basename(pcb).replace(/\.(kicad_pcb|jsonl?)$/i, ""), date: new Date().toISOString() });
    mkdirSync(outDir, { recursive: true });
    for (const f of r.files) writeFileSync(join(outDir, f.name), f.bytes ?? f.text ?? "");
    if (flags.json) console.log(JSON.stringify({ dir: outDir, technology: r.technology, files: r.files.map((f) => ({ name: f.name, kind: f.kind, what: f.what, summary: f.summary })), warnings: r.warnings }, null, 2));
    else console.log(`${r.text}\nIn ${outDir}.`);
    return 0;
  }
  if (sub !== "jlc" || !pcb) throw new Error(`usage:\n${fabUsage}`);
  if (flags.writer && flags.writer !== "zhinu" && flags.writer !== "kicad") throw new Error(`--writer is zhinu or kicad, not "${flags.writer}"`);
  const parts = new PartSearchHost();
  const outDir = resolve(out ?? join(dirname(pcb), "jlc"));
  const r = await writeJlcFabPackage(resolve(pcb), { outDir, ...(flags.writer ? { writer: flags.writer as "zhinu" | "kicad" } : {}), ...(flags["keep-dnp"] ? { excludeDnp: false } : {}), ...(parts.jlc.status().imported ? { jlcInfo: (c: string) => parts.jlc.info(c) } : {}) });
  if (flags.json) {
    console.log(JSON.stringify({ dir: outDir, files: [r.gerberZip, r.bom, r.cpl, r.report].map((f) => basename(f)), ok: r.check.ok, problems: r.check.problems, noLcsc: r.assembly.noLcsc, warnings: r.assembly.warnings, library: r.library }, null, 2));
  } else {
    console.log(`${outDir}: ${basename(r.gerberZip)}, ${basename(r.bom)}, ${basename(r.cpl)}, ${basename(r.report)}`);
    console.log("");
    console.log(r.text);
  }
  return r.check.ok ? 0 : 1;
}

export async function runParts(args: string[], flags: { offline?: boolean; json?: boolean }): Promise<number> {
  const [sub, ...rest] = args;
  const host = new PartSearchHost();
  if (sub === "jlc-list") {
    const [what, file] = rest;
    if (what === "import" && file) {
      const r = host.jlc.import(readFileSync(file, "utf8"), basename(file), new Date().toISOString());
      for (const w of r.warnings) console.log(`warning: ${w}`);
    } else if (what === "clear") host.jlc.clear();
    else if (what !== "status" && what !== undefined) throw new Error(`usage:\n${partsUsage}`);
    const s = host.jlc.status();
    console.log(s.imported ? `JLC parts list: ${s.parts} parts (${s.basic} basic, ${s.preferred} preferred extended, ${s.extended} extended) from ${s.source}, imported ${s.importedAt.slice(0, 10)}` : "No JLC parts list imported (basic / extended unknown). `zhinu parts jlc-list import <file.csv>`");
    return 0;
  }
  if (sub === "lookup" && rest.length) {
    const r = await host.search(rest.join(" "), { limit: 10, ...(flags.offline ? { offline: true } : {}) });
    if (flags.json) {
      console.log(JSON.stringify(r, null, 2));
      return 0;
    }
    if (r.message) console.log(r.message);
    for (const p of r.results) {
      const lcsc = p.offers.filter((o) => /^lcsc$/i.test(o.distributor) && o.sku);
      const j = jlcOf(p);
      console.log(`${p.mpn}${p.manufacturer ? ` · ${p.manufacturer}` : ""}${p.package ? ` · ${p.package}` : ""}`);
      if (!lcsc.length) console.log("   no LCSC offer found");
      for (const o of lcsc) console.log(`   LCSC ${o.sku}: ${o.stock !== undefined ? `${o.stock} in stock` : "stock unknown"}${o.jlc ? ` · JLC ${JLC_LIBRARY_LABEL[o.jlc.library]}${o.jlc.stock !== undefined ? `, ${o.jlc.stock} at JLC` : ""} (list of ${o.jlc.asOf.slice(0, 10)})` : j ? "" : " · JLC library type unknown"} (${o.via})`);
    }
    return 0;
  }
  throw new Error(`usage:\n${partsUsage}`);
}
