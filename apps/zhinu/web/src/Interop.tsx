/**
 * Import / export wizards for other EDA tools (D0054): Altium, OrCAD, Allegro,
 * PADS, CADSTAR, Cadence Virtuoso, and KiCad. Works offline: netlists are
 * read and written in the page; with the session server the results are also
 * saved in the design's folder.
 */
import { alsoWords, type CellThere, type CommandCall, fileThereWords, filesHash, EXPORT_FORMATS, EXPORT_SECTIONS, type ExportFormat, type ExportSection, Project, SCHEMA_VERSION } from "@zhinu/core";
import type { Project as ProjectT } from "@zhinu/core";
import { exportNetlist, importAltium, importKicadSchematic, importOrcad, importPadsLogic, isPadsLogic, NETLIST_KINDS, type NetlistData, type NetlistFormat, netlistCommands, parseNetlist } from "@zhinu/kicad-io";
import { useEffect, useState } from "react";
import { useZhinu } from "./context.tsx";
import { canOpen, openThere, thereIn } from "./open-there.ts";
import { jlcPackage } from "./jlc-package.ts";
import { ExportNotes } from "./ExportNotes.tsx";
import { EarlierExports } from "./outputs.tsx";
import { download } from "./local.ts";
import { rootOf } from "./live.ts";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

/** Several Altium files have no one name: this is Qixi's, and the server numbers it when it is taken. */
const ALTIUM_NAME = "Altium design";

/** How to get a netlist out of each tool. Menu names vary between versions. */
const HOW_TO: { tool: string; how: string }[] = [
  { tool: "Altium Designer", how: "choose the project's .SchDoc files directly (all of them, for a multi-sheet design), or a netlist: Design » Netlist For Project » Protel" },
  { tool: "OrCAD Capture", how: "choose the .DSN directly (Capture 16 and later; experimental), or Tools » Create Netlist, PCB II or Allegro format" },
  { tool: "PADS Logic / Designer", how: "choose its ASCII export directly (File » Export, all sections: a .txt starting *PADS-LOGIC), or a PADS-PCB ASCII netlist for layout" },
  { tool: "Cadence Virtuoso", how: "File » Export » CDL" },
  { tool: "KiCad", how: "open the .kicad_sch directly (cell list)" },
];

/** Recognisable binary schematic files that can't be read yet. */
function nativeFormat(bytes: Uint8Array, name: string): string | undefined {
  const ole = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  if (ole && /\.dsn$/i.test(name)) return "an OrCAD Capture design (.DSN)";
  if (ole) return "a binary schematic (Altium .SchDoc / OrCAD .DSN)";
  if (/\.(oa|cdb)$/i.test(name)) return "a Cadence Virtuoso cellview";
  // FITTED from KiCad's QA files: PADS Logic native .sch files start 00 FE, then the version (0x000D).
  if (bytes[0] === 0x00 && bytes[1] === 0xfe && /\.sch$/i.test(name)) return "a PADS Logic native schematic (.sch); in PADS Logic use File » Export to write the ASCII .txt, which Zhinü reads";
  if (bytes.slice(0, 1024).includes(0)) return "a binary file";
  return undefined;
}

export function ImportWizard() {
  const z = useZhinu();
  const [file, setFile] = useState<{ name: string; text: string }>();
  const [data, setData] = useState<NetlistData>();
  /** Schematics read in the page: Altium (D0059) or KiCad files (D0112). */
  const [altium, setAltium] = useState<{ kind: "Altium" | "KiCad" | "PADS Logic" | "OrCAD"; /** Which files these are. */ hash: string; project: ProjectT; warnings: string[]; files: string[] }>();
  const [error, setError] = useState<string>();
  const [name, setName] = useState("");
  const [proposed, setProposed] = useState("");
  const [there, setThere] = useState<CellThere>();
  /** Imported, and another project has a cell of the name (Q0101): said before the wizard closes. */
  const [also, setAlso] = useState<CellThere>();
  /** A name the person gave it: the same file that is here already is said, and not opened. */
  const how = (another: boolean) => (another ? { another } : !!name.trim() && name.trim() !== proposed.trim() ? { named: true } : {});
  const [busy, setBusy] = useState(false);
  const close = () => z.setInterop(undefined);
  const done = (t?: CellThere) => (t ? (setData(undefined), setAltium(undefined), setBusy(false), setAlso(t)) : close());
  // Reading Altium, OrCAD and PADS schematics is an add-on (D0127). Offline there is no workspace setting, and the
  // page reads them by itself, so it keeps doing so; netlists from any tool are core.
  const interop = z.has("interop");
  // With the server, which add-ons are on arrives (features.list) a moment after the page joins. A file chosen before
  // that waits for the answer instead of being refused as "off" (batch 32 e2e fixes 2: the PADS and OrCAD specs
  // picked their file first under a busy server).
  const featuresKnown = z.src.mode === "offline" || !!z.features;
  const [waiting, setWaiting] = useState<File[]>();
  const interopOff = (what: string, list: File[]) =>
    featuresKnown
      ? setError(`Reading ${what} is the "Altium, OrCAD and PADS import" add-on, which is off: turn it on in Settings → Add-ons, or import a netlist from the tool (see below).`)
      : setWaiting(list);
  useEffect(() => {
    if (!featuresKnown || !waiting) return;
    setWaiting(undefined);
    void pick(waiting);
  }, [featuresKnown, waiting]);

  // Files dropped on the window (D0112).
  useEffect(() => {
    if (z.dropped?.length) void pick(z.dropped);
  }, [z.dropped]);

  /** The name read from the file; one the person changed asks for a cell of its own (Q0101). */
  const suggest = (n: string) => (setName(n), setProposed(n));
  const pick = async (list: File[]) => {
    setWaiting(undefined);
    setError(undefined);
    setData(undefined);
    setAltium(undefined);
    setThere(undefined);
    setAlso(undefined);
    const kicad = list.filter((x) => /\.kicad_sch$/i.test(x.name));
    if (kicad.length) {
      // Offline, the page keeps them on the device (D0051); with the server they become a design in the workspace.
      if (z.src.mode !== "live" || !z.src.client || z.src.client.hello.connection === "local") {
        z.src.openLocal(kicad);
        return close();
      }
      try {
        const texts = new Map<string, string>();
        for (const x of kicad) texts.set(x.name, await x.text());
        const root = rootOf(texts);
        const project = await importKicadSchematic(root, async (path) => {
          const t = texts.get(path.split("/").pop()!);
          if (t === undefined) throw new Error(`Also choose ${path} (a sub-sheet of ${root})`);
          return t;
        });
        suggest(root.replace(/\.kicad_sch$/i, ""));
        setFile({ name: kicad.map((x) => x.name).join(", "), text: "" });
        setAltium({ kind: "KiCad", hash: filesHash([...texts.values()].map((t) => new TextEncoder().encode(t))), project, warnings: project.warnings, files: kicad.map((x) => x.name) });
      } catch (e) {
        setError(`Couldn't read the KiCad file: ${(e as Error).message}`);
      }
      return;
    }
    const schdocs = list.filter((x) => /\.schdoc$/i.test(x.name));
    if (schdocs.length) {
      if (!interop) return interopOff("Altium .SchDoc files", list);
      try {
        const files: Record<string, Uint8Array> = {};
        for (const x of schdocs) files[x.name] = new Uint8Array(await x.arrayBuffer());
        const base = schdocs.length === 1 ? schdocs[0]!.name.replace(/\.schdoc$/i, "") : ALTIUM_NAME;
        suggest(base);
        const r = importAltium(files, base);
        setFile({ name: schdocs.map((x) => x.name).join(", "), text: "" });
        setAltium({ kind: "Altium", hash: filesHash(Object.values(files)), ...r, files: schdocs.map((x) => x.name) });
      } catch (e) {
        setError(`Couldn't read the Altium file: ${(e as Error).message}`);
      }
      return;
    }
    const f = list[0];
    if (!f) return;
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (/\.dsn$/i.test(f.name) && bytes[0] === 0xd0 && bytes[1] === 0xcf) {
      // OrCAD Capture (D0061): modern designs, experimental (parts as boxes for now).
      if (!interop) return interopOff("OrCAD .DSN designs", list);
      try {
        const r = importOrcad(bytes, f.name.replace(/\.dsn$/i, ""));
        setFile({ name: f.name, text: "" });
        suggest(f.name.replace(/\.dsn$/i, ""));
        setAltium({ kind: "OrCAD", hash: filesHash([bytes]), ...r, files: [f.name] });
      } catch (e) {
        setError(`Couldn't read the OrCAD design: ${(e as Error).message}. Export a netlist from OrCAD instead (see below).`);
      }
      return;
    }
    const native = nativeFormat(bytes, f.name);
    if (native) return setError(/PADS/.test(native) ? `This looks like ${native}.` : `This looks like ${native}. Zhinü can't read that yet: export a netlist from the tool instead (see below).`);
    const text = new TextDecoder().decode(bytes);
    setFile({ name: f.name, text });
    suggest(f.name.replace(/\.[^.]+$/, ""));
    if (isPadsLogic(text)) {
      // A PADS Logic schematic (D0062): the drawing comes along, like Altium's.
      if (!interop) return interopOff("PADS Logic schematics", list);
      try {
        const r = importPadsLogic(bytes, f.name.replace(/\.[^.]+$/, ""));
        setAltium({ kind: "PADS Logic", hash: filesHash([bytes]), ...r, files: [f.name] });
      } catch (e) {
        setError(`Couldn't read the PADS Logic file: ${(e as Error).message}`);
      }
      return;
    }
    try {
      setData(parseNetlist(text));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const go = async (another = false) => {
    let other: CellThere | undefined;
    if (altium) {
      setBusy(true);
      try {
        const n = name.trim() || ALTIUM_NAME;
        if (z.src.mode === "live" && z.src.client && z.src.client.hello.connection !== "local") {
          const r = await z.src.client.call("cell.importProject", { name: name.trim() === ALTIUM_NAME ? "" : name.trim(), project: altium.project, ref: `${altium.kind}: ${altium.files.join(", ")}`, hash: altium.hash, ...how(another) });
          z.src.open(r.designId);
          if (r.there) return void (toast(fileThereWords(r.there)), close());
          other = r.also;
        } else z.src.openProject(n, altium.project, []);
        toast(`Imported from ${altium.kind}: ${Object.keys(altium.project.sheets).length} sheet(s), ${Object.values(altium.project.sheets).reduce((k, d) => k + d.symbols.length, 0)} parts.${altium.warnings.length ? ` ${altium.warnings.length} warning(s) in the wizard.` : ""}`);
        done(other);
      } catch (e) {
        setError((e as Error).message);
        setThere(thereIn(e));
        setBusy(false);
      }
      return;
    }
    if (!data || !file) return;
    setBusy(true);
    try {
      if (z.src.mode === "live" && z.src.client?.hello.connection !== "local" && z.src.client) {
        const r = await z.src.client.call("cell.importNetlist", { name: name.trim() || file.name, text: file.text, ...how(another) });
        z.src.open(r.designId);
        if (r.there) return void (toast(fileThereWords(r.there)), close());
        other = r.also;
      } else {
        // Offline: build it here and keep it on the device (D0051).
        const rootFile = `${(name.trim() || "imported").replace(/[^\w.-]+/g, "-").toLowerCase()}.kicad_sch`;
        const project = Project.parse({
          schemaVersion: SCHEMA_VERSION, name: name.trim() || "Imported", rootFile, warnings: [], provenance: {},
          sheets: { [rootFile]: { file: rootFile, uuid: crypto.randomUUID(), libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], paper: { x: 297, y: 210 } } },
        });
        z.src.openProject(name.trim() || "Imported", project, netlistCommands(data, rootFile) as CommandCall[]);
      }
      toast(`Drawn from a ${NETLIST_KINDS[data.format].label}: ${data.parts.length} parts, ${data.nets.length} nets. Each part is a box with its pins; the net labels connect them.`);
      done(other);
    } catch (e) {
      setError((e as Error).message);
      setThere(thereIn(e));
      setBusy(false);
    }
  };

  return (
    <div className="help-back" onClick={close}>
      <div className="help interop" role="dialog" aria-label="Import from another tool" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === "Escape" && close()}>
        <div className="help-head">
          <strong>Import from another tool</strong>
          <button className="close" onClick={close} aria-label="Close">×</button>
        </div>
        <p className="muted">Choose (or drop on the window) {interop ? "KiCad, Altium or PADS Logic schematics (.kicad_sch, .SchDoc, PADS ASCII .txt: the drawing comes along)" : "KiCad schematics (.kicad_sch: the drawing comes along; Altium, OrCAD and PADS schematics are an add-on you can turn on in Settings → Add-ons)"}, or a netlist from Altium, OrCAD, Allegro, PADS, CADSTAR or Cadence Virtuoso. A netlist has the parts and their connections but not the drawing, so Zhinü draws each part as a box with its pins and labels every connection with its net name.</p>
        <input type="file" multiple aria-label="Netlist file" onChange={(e) => e.target.files && void pick([...e.target.files])} />
        {altium && (
          <div className="interop-preview">
            <div><b>{altium.kind} schematic{altium.files.length > 1 ? "s" : ""}</b> <span className="muted">({altium.files.join(", ")})</span></div>
            <div>{Object.keys(altium.project.sheets).length} sheet(s) · {Object.values(altium.project.sheets).reduce((k, d) => k + d.symbols.length, 0)} parts · {Object.values(altium.project.sheets).reduce((k, d) => k + d.wires.length, 0)} wires</div>
            {altium.warnings.length > 0 && <details><summary>{altium.warnings.length} warning{altium.warnings.length > 1 ? "s" : ""}</summary><ul>{altium.warnings.slice(0, 30).map((w) => <li key={w}>{w}</li>)}</ul></details>}
            <label>Name <input value={name} onChange={(e) => (setName(e.target.value), setThere(undefined), setError(undefined))} aria-label="Cell name" /></label>
            <button onClick={() => void go()} disabled={busy}>{busy ? "Importing…" : "Import as a new cell"}</button>
          </div>
        )}
        {waiting && <p className="muted" role="status">Checking which add-ons are on…</p>}
        {error && <p className="error" role="alert">{error}{canOpen(there) && <> <button className="mini" onClick={() => (close(), void openThere(z, there))}>Open that one</button></>}{there?.why === "file" && <> <button className="mini" disabled={busy} onClick={() => void go(true)}>Make another</button></>}</p>}
        {also && <p role="status">{`Imported. ${alsoWords(also)}.`}{canOpen(also) && <> <button className="mini" onClick={() => (close(), void openThere(z, also))}>Open that one</button></>}</p>}
        {data && (
          <div className="interop-preview">
            <div><b>{NETLIST_KINDS[data.format].label}</b> <span className="muted">({NETLIST_KINDS[data.format].from})</span></div>
            <div>{data.parts.length} parts · {data.nets.length} nets</div>
            {data.warnings.length > 0 && <details><summary>{data.warnings.length} warning{data.warnings.length > 1 ? "s" : ""}</summary><ul>{data.warnings.slice(0, 20).map((w) => <li key={w}>{w}</li>)}</ul></details>}
            <label>Name <input value={name} onChange={(e) => (setName(e.target.value), setThere(undefined), setError(undefined))} aria-label="Cell name" /></label>
            <button onClick={() => void go()} disabled={busy}>{busy ? "Drawing…" : "Import as a new cell"}</button>
          </div>
        )}
        <details className="muted">
          <summary>How to get a netlist out of…</summary>
          <ul>{HOW_TO.map((h) => <li key={h.tool}><b>{h.tool}:</b> {h.how}</li>)}</ul>
          <p>OrCAD .DSN files and Virtuoso cellviews can't be read yet: use a netlist from those.</p>
        </details>
      </div>
    </div>
  );
}

const EXT: Record<NetlistFormat, string> = { orcadpcb2: ".net", pads: ".asc", cadstar: ".frp", cdl: ".cdl", protel: ".net", allegro: "-allegro.net", edif: ".edf" };

/** The cell menu's Export for another tool (D0054): the Export… form, opened on "For another tool" (batch 28 e5, D0489). */
export function ExportWizard() {
  const z = useZhinu();
  return <ExportForm section="tool" onClose={() => z.setInterop(undefined)} />;
}

/**
 * Export… (batch 28 e5, D0489): one form for the cell, by what the files are for, from the one list the agent's export
 * tools are checked against (EXPORT_FORMATS). The backup for people who don't ask the chat (AI first, D0352). Opens on
 * the section of the window it came from (the layout's row: To make it; the schematic's row and the cell menu: For
 * another tool). Opened from a window's row (`view`), it lists that view's earlier exports too (batch 35 n1, D0516:
 * the Outputs ▾ menus went).
 */
export function ExportForm({ section, view, onClose }: { section: ExportSection; view?: "schematic" | "layout"; onClose(): void }) {
  const z = useZhinu();
  const client = z.src.client;
  const live = !!client && client.hello.connection !== "local";
  const [busy, setBusy] = useState<string>();
  const [open, setOpen] = useState<ExportSection>(section);
  const rows = EXPORT_FORMATS.filter((f) => (!f.module || z.has(f.module)) && (live || f.method === "cell.exportNetlist" || f.method === "cell.export"));
  const some = (refs: string[]) => (refs.length > 8 ? `${refs.slice(0, 8).join(", ")} … ${refs.length - 8} more` : refs.join(", "));
  const run = async (f: ExportFormat): Promise<string | undefined> => {
    const project = z.project;
    if (!project) return undefined;
    switch (f.method) {
      case "cell.export":
        onClose();
        z.exportKicad();
        return undefined;
      case "cell.exportNetlist": {
        const format = f.netlist!;
        // In the page too (offline works): downloaded, and with the server kept in the cell's exports.
        const text = exportNetlist(project, format);
        const base = project.rootFile.replace(/\.kicad_sch$/, "");
        download(`${base}${format === "protel" ? "-protel" : ""}${EXT[format]}`, new Blob([text], { type: "text/plain" }));
        const saved = live ? await client!.call("cell.exportNetlist", { format }).then((r) => r.file, () => undefined) : undefined;
        return `${NETLIST_KINDS[format].label} downloaded${saved ? ` and saved as ${saved}` : ""}.`;
      }
      case "cell.exportPdf": {
        const r = await client!.call("cell.exportPdf", {});
        return `Wrote ${r.files.length} PDF page${r.files.length === 1 ? "" : "s"} to ${r.dir}. Notes: ${r.notes}.`;
      }
      case "fab.jlc": {
        const r = await jlcPackage(client!);
        if (!r) return "No JLC package written.";
        return `${r.notes ? `Notes: ${r.notes}. ` : ""}${r.ok ? "JLC files written" : `JLC files written, but the check found problems (${r.problems.join("; ")})`} in exports/jlc: ${r.files.join(", ")}.${r.unfitted.length ? ` Not ordered (do not populate): ${some(r.unfitted)}.` : ""}${r.markedOnBoardOnly.length ? ` Marked "do not populate" on the board, not in the schematic: ordered: ${some(r.markedOnBoardOnly)}.` : ""}${r.notInConfig.length ? ` Left out by the config: ${some(r.notInConfig)}.` : ""}${r.cellsOld ? ` ${r.cellsOld}` : ""}${r.marksUnsure ? ` ${r.marksUnsure}` : ""}${r.noLcsc.length ? ` No LCSC number: ${some(r.noLcsc)}.` : ""}${r.corrected.length ? ` Check rotation of ${some(r.corrected)} in JLC's preview.` : ""}`;
      }
      case "layout.fab.write": {
        const r = await client!.call("layout.fab.write", {});
        return `Wrote ${r.files.length} fab files in ${r.dir}.${r.warnings.length ? ` ${r.warnings.length} warnings: ${r.warnings.slice(0, 3).join("; ")}` : ""}`;
      }
      case "layout.exportKicad": {
        const r = await client!.call("layout.exportKicad", { drc: true });
        return `Wrote ${r.file}.${r.drc ? ` ${r.drc.text}` : ""}`;
      }
      case "layout.exportStep":
        return (await client!.call("layout.exportStep", {})).text;
      case "layout.route.exportDsn":
        return (await client!.call("layout.route.exportDsn", {})).text.split("\n")[0];
      case "sim.netlist": {
        const n = await client!.call("sim.netlist", { write: true });
        return `Wrote ${n.file ?? "the SPICE netlist"} (a snapshot; Zhinü's own simulations don't use it).`;
      }
    }
  };
  const go = (f: ExportFormat) => {
    setBusy(f.id);
    run(f).then((t) => t && toast(t), (e: Error) => toast(e.message)).finally(() => setBusy(undefined));
  };
  return (
    <div className="help-back" onClick={onClose}>
      <div className="help interop" role="dialog" aria-label="Export" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === "Escape" && onClose()}>
        <div className="help-head">
          <strong>Export {z.project?.name ?? ""}</strong>
          <button className="close" onClick={onClose} aria-label="Close">×</button>
        </div>
        <p className="muted">Or ask the chat, e.g. "export for PCBWay".</p>
        {z.project && live && <ExportNotes project={z.project} client={client} />}
        {(Object.keys(EXPORT_SECTIONS) as ExportSection[]).map((sec) => (
          <details key={sec} open={open === sec} onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && setOpen(sec)} data-section={sec}>
            <summary>{EXPORT_SECTIONS[sec]}</summary>
            <table>
              <tbody>
                {rows.filter((f) => f.section === sec).map((f) => (
                  <tr key={f.id} data-export={f.id}>
                    <td><b>{f.title}</b><div className="muted">{f.writes}. To the cell's {f.where}</div></td>
                    <td><button className="mini" onClick={() => go(f)} disabled={!!busy || !z.project}>{busy === f.id ? "Writing…" : "Write"}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        ))}
        {view && live && <EarlierExports kind={view} onClose={onClose} />}
        <p className="muted">Netlists carry parts and connections; the drawing goes only to KiCad. The KiCad, OrCAD, Allegro, PADS and CADSTAR netlists match what KiCad itself writes.</p>
      </div>
    </div>
  );
}
