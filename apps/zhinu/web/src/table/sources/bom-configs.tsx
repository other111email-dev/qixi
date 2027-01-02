/**
 * BOM & configs (Qixi Q0022, batch 32 g10; mockup apps/zhinu/docs/mockups/config-view-batch-32.html v3): the BOM
 * window and the config view are one window. Ben, 2026-12-10: "i would lean bom merged into surviving config, and bom
 * becomes export". Left: the config tree (As drawn at the root, configs under their bases). Right: the config's header
 * (Name, Kind, Part number, Based on, Simulation models folded), its bill of materials (Changes from <base> · All parts
 * · Compare…), the part card, "Why this config", and the footer's Export BOM… and Release check.
 *
 * What today's BOM window did keeps a place here (the list is in docs/batch-32-reports/g10.md): sorting, filtering,
 * columns, Copy and Export CSV, selecting rows selects their parts (the one table viewer, D0141); editing Value,
 * Footprint and MPN of As drawn edits the design (one command API, D0004); the selected line's part views (D0300); the
 * datasheet link; the Parts table (every field) and distributor search open from here.
 *
 * Every edit of a config goes through `cell.setRow` (the config view's one writer, Q0021) on the config's own row (its
 * differences from its base), never the folded one.
 */
import {
  applyRow, AS_DRAWN, baseOf, bomCsvOf, type CellRow, type CellRowChange, type CellRowsTable, type CellTableInfo, changeCount, changesFrom, compareCell, type ConfigBomLine, type ConfigPart,
  isOrderNumber, checksLine, checksText, configBomRows, configChecks, configParts, configTree, type ConfigUse, inView, type DataTable, datasheetTarget, isAsDrawn, isSimulationOnly, lineRefs, pickRow, releaseCheck, type ReleaseReport, tableEditCommands, valueWords, withoutNumbers,
} from "@zhinu/core";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { askInChat } from "../../ask-about.tsx";
import { jlcPackage } from "../../jlc-package.ts";
import { cellRows, useCellRows } from "../../cell-rows.ts";
import { useZhinu } from "../../context.tsx";
import { placedPart } from "../../PartViews.tsx";
import { can } from "../../role.ts";
import { openDatasheet, openTab } from "../../workbench/tabs.ts";
import { download, TableView, toast } from "../TableView.tsx";
import { lostWords } from "@qixi/workbench";
import { PartViewsPane } from "./design.tsx";
import { WholeBomView } from "./whole-bom.tsx";
import { bomViews, useBomView } from "../bom-view-store.ts";
import { undoRedo } from "../../undo-note.ts";
import { cellLoaded } from "../../live.ts";

type Filter = "changes" | "all";
const LEVELS = ["schematic", "electrical", "functional", "signal-integrity"];
const ask = (q: string) => window.prompt(q)?.trim() || undefined;

/** The config's own row (its differences from its base), as written: what every edit changes. */
const rawOf = (t: CellRowsTable, name: string): CellRow => t.rows.find((r) => r.row === name) ?? { row: name };

/**
 * The window (Qixi Q0115, batch 54): What's in it, To buy, and Edit variants, which is all this window was before
 * (Q0022). `cell`: another cell than the open one, such as an assembly without a schematic; its variants are only shown.
 */
export function BomConfigsSource({ cell }: { cell?: string }) {
  const z = useZhinu(), openCell = z.src.designId, loaded = cellLoaded(z.src);
  const other = cell !== undefined && cell !== openCell ? cell : undefined, id = other ?? openCell;
  const shown = useCellRows(z.src.client, loaded && !other ? openCell : "");
  const v = useBomView(id), view = other && v.view === "edit" ? "tree" : v.view;
  if (!other && !z.project) return <div className="wb-message">Open a cell first.</div>;
  const chip = (k: typeof view, word: string, title?: string) => <button type="button" className={`chip${view === k ? " on" : ""}`} aria-pressed={view === k} title={title} onClick={() => bomViews.set(id, { view: k })}>{word}</button>;
  const listed = other ? z.src.designs.some((d) => d.id === other) : false;
  const tabs = (
    <span className="bc-rule" role="group" aria-label="View">
      {chip("tree", "What's in it")}
      {chip("list", "To buy")}
      {other
        ? <button type="button" className="chip" disabled={!listed} title={listed ? "Opens this cell, to change its variants" : "This cell has no schematic: ask in the chat to change its variants"} onClick={() => { bomViews.set(id, { view: "edit" }); z.src.open(other); openTab({ tab: "table", table: "bom" }); }}>Edit variants</button>
        : chip("edit", "Edit variants", "Make and change variants, edit the parts of this cell, export its own BOM")}
    </span>
  );
  if (view === "edit") return <EditVariants tabs={tabs} />;
  return <div className="bc" aria-label="BOM & configs" data-cell={id}><WholeBomView key={id} cell={other} id={id} shownAs={shown.row} showAs={(row) => !other && shown.setRow(row)} tabs={tabs} /></div>;
}

function EditVariants({ tabs }: { tabs: ReactNode }) {
  const z = useZhinu();
  const client = z.src.client;
  const cell = z.src.designId;
  const loaded = cellLoaded(z.src);
  const shown = useCellRows(client, loaded ? cell : "");
  const t = shown.table;
  const project = z.project;
  // Notes and findings (cell.table): read again when the config view changes.
  const [info, setInfo] = useState<CellTableInfo>();
  const [stamp, setStamp] = useState(0);
  useEffect(() => {
    if (!client || !cell || !loaded) return;
    let live = true;
    client.call("cell.table", {}).then((r) => live && setInfo(r), () => live && setInfo(undefined));
    const off = client.on("kbChanged", (k) => {
      if (k.paths.some((x) => inView(x, "config"))) setStamp((s) => s + 1);
    });
    return () => {
      live = false;
      off?.();
    };
  }, [client, cell, stamp, t, loaded]);

  // The config this window shows: the cell pill's (the shown config), or As drawn when picked here.
  const [drawn, setDrawn] = useState(false);
  const sel = drawn || !t ? AS_DRAWN : (shown.row ?? AS_DRAWN);
  const pick = (name: string) => {
    if (isAsDrawn(name)) setDrawn(true);
    else (setDrawn(false), shown.setRow(name));
  };
  const base = baseOf(t, sel);
  const [filter, setFilter] = useState<Filter>("changes");
  const [compare, setCompare] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const effFilter: Filter = isAsDrawn(sel) ? "all" : filter;

  const parts = useMemo(() => (project ? configParts(project, t, sel) : new Map<string, ConfigPart>()), [project, t, sel]);
  const baseParts = useMemo(() => (project ? configParts(project, t, base) : new Map<string, ConfigPart>()), [project, t, base]);
  const others = useMemo(() => (project ? compare.filter((c) => c !== sel && (isAsDrawn(c) || t?.rows.some((r) => r.row === c))).map((c) => ({ name: c, parts: configParts(project, t, c) })) : []), [project, t, compare, sel]);
  const tree = useMemo(() => configTree(t), [t]);
  const counts = useMemo(() => {
    const out = new Map<string, number>();
    if (!project || !t) return out;
    for (const r of tree) if (!isAsDrawn(r.name)) out.set(r.name, changeCount(configParts(project, t, baseOf(t, r.name)), configParts(project, t, r.name)));
    return out;
  }, [project, t, tree]);

  // Uses (the model each part resolves to, Q0020) for a config, from the session.
  const [uses, setUses] = useState<{ config: string; uses: ConfigUse[] }>();
  useEffect(() => {
    if (!client || !t || isAsDrawn(sel)) return setUses(undefined);
    let live = true;
    client.call("cell.configUses", { config: sel }).then((r) => live && setUses({ config: sel, uses: r.uses }), () => live && setUses(undefined));
    return () => {
      live = false;
    };
  }, [client, t, sel]);
  const useOf = (refs: string[]) => (uses?.config === sel ? uses.uses.filter((u) => refs.includes(u.ref)) : []);

  const lines = useMemo(() => (effFilter === "changes" ? changesFrom(baseParts, parts) : configBomRows(parts)), [effFilter, baseParts, parts]);
  const canEdit = !!client && can(client, "edit_design");
  const editDesign = isAsDrawn(sel) && canEdit;
  const byId = useMemo(() => new Map(lines.map((l) => [l.id, l])), [lines]);

  // A column with nothing in it is left out (batch 54).
  const whole = useMemo<DataTable>(() => ({
    kind: "bom",
    title: `BOM & configs · ${sel}`,
    columns: [
      { key: "Refs", label: "Refs", editable: false, numeric: true },
      { key: "Qty", label: "Qty", editable: false, numeric: true },
      { key: "Part", label: "Part", editable: false },
      { key: "Value", label: "Value / config", editable: editDesign },
      { key: "Footprint", label: "Footprint", editable: editDesign },
      { key: "MPN", label: "MPN", editable: editDesign },
      { key: "Uses", label: "Uses", editable: false },
      ...(effFilter === "changes" ? [{ key: "Change", label: "Change", editable: false }] : []),
      ...others.map((o) => ({ key: `cmp:${o.name}`, label: o.name, editable: false })),
    ],
    rows: lines.map((l) => {
      const u = useOf(l.refs);
      return {
        id: l.id,
        cells: {
          Refs: lineRefs(l),
          Qty: String(l.qty),
          Part: l.none ? "none" : l.part,
          Value: l.none ? "none" : l.config ? valueWords({ value: l.value, part: l.part, config: l.config } as ConfigPart) : l.value,
          Footprint: l.footprint,
          MPN: l.mpn,
          Uses: u.map((x) => (x.entry ? (x.level ?? x.entry) : `no ${x.fallback?.replace(/^no /, "")}`)).join(", ") || "—",
          ...(l.change ? { Change: l.change.join("; ") } : {}),
          ...Object.fromEntries(others.map((o) => [`cmp:${o.name}`, compareCell(l, parts, o.parts)])),
        },
        parts: l.refs.flatMap((r) => {
          const x = parts.get(r);
          return x ? [{ uuid: x.uuid, ref: r, path: x.path }] : [];
        }),
        anchors: l.refs.flatMap((r) => {
          const x = parts.get(r);
          return x ? [{ type: "symbol" as const, id: x.uuid, path: x.path }] : [];
        }),
        ...(u.some((x) => x.fallback) ? { title: u.filter((x) => x.fallback).map((x) => `${x.ref}: ${x.fallback}; it uses its default model`).join("\n") } : {}),
      };
    }),
  }), [lines, others, parts, sel, editDesign, effFilter, uses]); // eslint-disable-line react-hooks/exhaustive-deps
  const table = useMemo<DataTable>(() => ({ ...whole, columns: whole.columns.filter((c) => !["Footprint", "MPN", "Uses"].includes(c.key) || !whole.rows.length || whole.rows.some((r) => r.cells[c.key] && r.cells[c.key] !== "—")) }), [whole]);

  // The part card: the selected line, in a config.
  const [picked, setPicked] = useState<string>();
  useEffect(() => setPicked(undefined), [sel]);
  const line = picked ? byId.get(picked) : undefined;

  if (!project) return <div className="wb-message">Open a cell first.</div>;

  /** Write a config's own row; true when written (a refused write says why). */
  const setRaw = async (next: CellRow, opts: { default?: boolean; note?: string; confirm?: string[] } = {}, done?: string): Promise<boolean> => {
    if (!client) {
      toast("Editing configs needs the session server.");
      return false;
    }
    try {
      // What its numbers were given for is the server's to keep.
      const changes = Object.fromEntries(Object.entries(next.changes ?? {}).map(([k, { givenFor: _g, ...c }]) => [k, c]));
      await client.call("cell.setRow", { row: { ...next, ...(next.changes ? { changes } : {}) }, ...(opts.confirm ? { confirm: opts.confirm } : {}), ...(opts.default ? { default: true } : {}), ...(opts.note ? { note: opts.note } : {}) });
      if (done) toast(done);
      setStamp((s) => s + 1);
      return true;
    } catch (e) {
      toast((e as Error).message);
      return false;
    }
  };
  const newConfig = (basedOn?: string) => {
    const name = ask(basedOn ? `Name of the new config, based on ${basedOn}` : "Name of the new config (based on As drawn)");
    if (!name) return;
    if (name === AS_DRAWN || t?.rows.some((r) => r.row === name)) return toast(`There is a config "${name}" already`);
    void setRaw({ row: name, ...(basedOn && !isAsDrawn(basedOn) ? { basedOn } : {}) }, {}, `Config ${name} made${basedOn && !isAsDrawn(basedOn) ? `, based on ${basedOn}` : ""}.`).then((ok) => ok && pick(name));
  };
  const removeConfig = async (name: string) => {
    if (!client || !window.confirm(`Remove the config ${name}? Its changes go; the cell's drawing stays as it is.`)) return;
    try {
      await client.call("cell.removeRow", { row: name });
      toast(`Config ${name} removed.`);
      setDrawn(false);
      cellRows.setRow(cell, "");
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const simOnly = isSimulationOnly(t, sel);
  const raw = t && !isAsDrawn(sel) ? rawOf(t, sel) : undefined;
  const eff = t && !isAsDrawn(sel) ? pickRow(t, sel) : undefined;

  return (
    <div className="bc" aria-label="BOM & configs" data-config={sel}>
      <div className="bc-grid">
        <nav className="bc-tree" aria-label="Configs">
          <h3>Configs</h3>
          {tree.map((r) => (
            <button
              key={r.name}
              type="button"
              className={`bc-cfg${r.depth > 1 ? " sub" : ""}${r.name === sel ? " on" : ""}`}
              style={{ marginLeft: Math.max(0, r.depth - 1) * 16 + (r.depth > 0 ? 8 : 0) }}
              aria-pressed={r.name === sel}
              data-config={r.name}
              data-depth={r.depth}
              onClick={() => pick(r.name)}
            >
              <span className="t">
                <b>{r.name}</b>
                {r.isDefault && <span className="muted small">default</span>}
                <span className="muted small k">{r.kind === "drawn" ? "the cell itself" : r.kind === "simulation" ? "Simulation only" : "Build"}</span>
              </span>
              <span className="muted small">
                {r.kind === "drawn" ? "schematic and layout as they are" : [r.partNumber, r.title && r.title !== r.partNumber ? r.title : "", `${counts.get(r.name) ?? 0} change${counts.get(r.name) === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
              </span>
            </button>
          ))}
          {canEdit && (
            <div className="bc-rule" style={{ marginTop: 6 }}>
              <button className="mini" onClick={() => newConfig()} title="A new config based on As drawn (the cell as drawn)">New config</button>
              <button className="mini" onClick={() => newConfig(sel)} disabled={isAsDrawn(sel)} title={`A new config based on ${sel}: it keeps only its differences and follows ${sel} for everything else`}>Based on this…</button>
            </div>
          )}
          <p className="muted small">Indented = based on the one above: it keeps only its differences, and follows its base for everything else. A config with no other base is based on As drawn.</p>
          {!!info?.findings.length && (
            <ul className="small" aria-label="Config problems">
              {info.findings.map((f, i) => <li key={i} className={f.level === "error" ? "fallback" : "muted"}>{f.message}</li>)}
            </ul>
          )}
        </nav>

        <div className="bc-main">
          {tabs}
          {raw && eff ? (
            <ConfigHeader t={t!} raw={raw} eff={eff} canEdit={canEdit} setRaw={setRaw} remove={() => void removeConfig(sel)} baseName={base} changes={counts.get(sel) ?? 0} />
          ) : (
            <div className="bc-head">
              <span className="muted">Name</span>
              <span className="v"><b>As drawn</b><span className="muted small">the cell itself: schematic and layout as they are{t ? "" : ". This cell has no configs: this is its BOM"}</span></span>
            </div>
          )}

          <div className="bc-table part-split">
            <div className="part-split-table">
              <TableView
                table={table}
                prefsKey="bom-configs"
                exportName={`${project.name} BOM ${sel}`}
                canEdit={editDesign}
                onEdit={(r, c, value) => {
                  let commands;
                  try {
                    commands = tableEditCommands({ ...table, columns: table.columns.map((x) => (x.key === c.key ? { ...x, editable: true } : x)) }, r.id, c.key, value);
                  } catch (e) {
                    return toast((e as Error).message);
                  }
                  if (!commands.length || !client) return;
                  const who = r.parts?.map((x) => x.ref).join(", ") ?? r.id;
                  void client.call("dispatch", { commands: commands as never, why: `BOM edit: ${who} ${c.key} = ${value}` }).then(() => toast(`${who}: ${c.key} = ${value || "(empty)"}. Undo puts it back.`), (e: Error) => (value.trim() ? lostWords(value, `${who} ${c.key}: ${e.message}`) : toast(e.message)));
                }}
                cell={(r, c) => cellView(byId.get(r.id), c.key, r.cells[c.key] ?? "", useOf(byId.get(r.id)?.refs ?? []))}
                onSelect={(ids) => setPicked(ids[ids.length - 1])}
                note={editDesign ? "As drawn: double-click a value to change the design." : isAsDrawn(sel) ? undefined : "Click a line to change it for this config."}
                empty={effFilter === "changes" ? <div className="wb-message">{sel} changes nothing from {isAsDrawn(base) ? "the drawing" : base}. All parts shows its whole BOM.</div> : <div className="wb-message">No parts in the BOM.</div>}
                bar={
                  <>
                    <span className="wb-sep" />
                    <span className="muted small">Bill of materials</span>
                    {!isAsDrawn(sel) && <button className={`chip${effFilter === "changes" ? " on" : ""}`} aria-pressed={effFilter === "changes"} onClick={() => setFilter("changes")} title="Only the parts this config changes from its base, with the old value struck">{isAsDrawn(base) ? "Changes from the drawing" : `Changes from ${base}`}</button>}
                    <button className={`chip${effFilter === "all" ? " on" : ""}`} aria-pressed={effFilter === "all"} onClick={() => setFilter("all")} title="The whole BOM of this config, grouped by part, value, footprint and MPN">All parts</button>
                    <button className={`chip${comparing || others.length ? " on" : ""}`} aria-pressed={comparing} aria-expanded={comparing} onClick={() => setComparing(!comparing)} title="Add a column per chosen config, filled only where it differs (it doesn't filter rows)">Compare…{others.length ? ` ${others.map((o) => o.name).join(", ")}` : ""}</button>
                    <button className="mini" onClick={() => openTab({ tab: "table", table: "parts" })} title="One row per part with every field (the Parts table)">Fields</button>
                    {editDesign && <button className="mini" onClick={() => void undoRedo(client!, "undo")} title="Undo your last change to the cell (Ctrl+Z in the schematic)">Undo</button>}
                  </>
                }
                above={comparing ? (
                  <div className="bc-pop" role="group" aria-label="Compare with">
                    <span className="muted small">Compare with</span>
                    {tree.filter((r) => r.name !== sel).map((r) => {
                      const on = compare.includes(r.name);
                      return <button key={r.name} className={`chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => setCompare(on ? compare.filter((x) => x !== r.name) : [...compare, r.name])}>{r.name}</button>;
                    })}
                    <button className="mini" onClick={() => setComparing(false)}>Done</button>
                  </div>
                ) : undefined}
              />
            </div>
            {line && <PartViewsPane parts={line?.refs.flatMap((r) => (parts.get(r) ? placedPart(project, parts.get(r)!.uuid) ?? [] : []))} />}
          </div>

          <div className="bc-below">
            {line && raw && t ? <PartCard t={t} raw={raw} line={line} parts={parts} baseName={base} canEdit={canEdit} setRaw={setRaw} uses={useOf(line.refs)} close={() => setPicked(undefined)} /> : <div className="muted small">{isAsDrawn(sel) ? "As drawn is the cell itself: pick a config to change parts for it." : "Click a line to open its part card: fitted or not, replace, value, the part's own config, and its model."}</div>}
            {!isAsDrawn(sel) && <WhyConfig config={sel} notes={(info?.notes ?? []).filter((n) => n.config === sel)} canEdit={canEdit} add={(note) => raw && void setRaw(raw, { note }, "Note added: it's in the config view's knowledge.")} />}
          </div>
        </div>
      </div>
      <Footer t={t} sel={sel} simOnly={simOnly} />
    </div>
  );
}

/** A BOM cell as the mockup draws it: the change with the old value struck, not fitted parts grey and crossed, fallbacks warned. */
function cellView(l: ConfigBomLine | undefined, key: string, v: string, uses: ConfigUse[]): ReactNode | undefined {
  if (!l) return undefined;
  if (key === "Refs" && (!l.fitted || l.none)) return <span className="dnp-refs" title="Not fitted in this config">{v}</span>;
  if (key === "Value" && l.was) {
    const before = l.was.none ? "none" : valueWords({ value: l.was.value, part: l.was.part, config: l.was.config } as ConfigPart);
    if (before !== v || l.was.fitted !== l.fitted) return <span className="chg"><span className="was">{before}</span>{l.none ? "none" : !l.fitted ? "not fitted" : v}</span>;
  }
  if (key === "MPN" && l.was && l.was.mpn !== l.mpn) return <span className="chg">{l.was.mpn && <span className="was">{l.was.mpn}</span>}{v || "—"}</span>;
  if (key === "Part" && l.was && l.was.part !== l.part) return <span className="chg"><span className="was">{l.was.part}</span>{v}</span>;
  if (key === "Uses" && uses.some((u) => u.fallback)) {
    return (
      <span className="fallback">
        {v}{" "}
        <button className="mini" onClick={(e) => (e.stopPropagation(), askInChat(uses.filter((u) => u.fallback).map((u) => ({ id: `uses:${u.ref}`, kind: "table row" as const, label: `${u.ref} model`, text: `${u.ref}: ${u.fallback}; it uses its default model` })), undefined))} title="Ask the chat about this part's model">Ask</button>
      </span>
    );
  }
  if (key.startsWith("cmp:") && v) return <span className="chg">{v}</span>;
  if (key === "Value" && !l.fitted && !l.was) return <span className="dnp">{v}</span>;
  return undefined;
}

/** Name (Make default), Kind, Part number, Based on, Simulation models (folded). */
function ConfigHeader(p: { t: CellRowsTable; raw: CellRow; eff: CellRow; baseName: string; changes: number; canEdit: boolean; setRaw(next: CellRow, opts?: { default?: boolean }, done?: string): Promise<boolean>; remove(): void }) {
  const { t, raw, eff } = p;
  const [pn, setPn] = useState(raw.partNumber ?? "");
  useEffect(() => setPn(raw.partNumber ?? ""), [raw.row, raw.partNumber]);
  const [editRule, setEditRule] = useState(false);
  const isDefault = (t.default ?? t.rows[0]?.row) === raw.row;
  const kind = eff.kind === "simulation" ? "simulation" : "build";
  const inherited = !raw.models && !!eff.models;
  const models = eff.models;
  // A config can't be based on itself or on one based on it.
  const below = useMemo(() => {
    const out = new Set([raw.row]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const r of t.rows) if (r.basedOn && out.has(r.basedOn) && !out.has(r.row)) (out.add(r.row), (grew = true));
    }
    return out;
  }, [t, raw.row]);
  const setKind = (k: "build" | "simulation") => {
    const { kind: _k, ...rest } = raw;
    // Build is the default, but over a Simulation only base it has to be written, or the base's kind wins.
    void p.setRaw(k === "simulation" ? { ...rest, kind: "simulation" } : raw.basedOn && isSimulationOnly(t, raw.basedOn) ? { ...rest, kind: "build" } : rest);
  };
  const savePn = () => {
    if ((raw.partNumber ?? "") === pn.trim()) return;
    const { partNumber: _p, ...rest } = raw;
    void p.setRaw(pn.trim() ? { ...rest, partNumber: pn.trim() } : rest);
  };
  return (
    <div className="bc-head" aria-label="Config">
      <span className="muted">Name</span>
      <span className="v">
        <b>{raw.row}</b>
        {raw.title && <span className="muted small">{raw.title}</span>}
        {isDefault ? <span className="muted small">default</span> : p.canEdit && <button className="mini" onClick={() => void p.setRaw(raw, { default: true }, `${raw.row} is the default config.`)} title="The config windows show when nobody picked one">Make default</button>}
        {p.canEdit && <button className="mini" onClick={p.remove} title="Remove this config (its changes go)">Remove</button>}
      </span>
      <span className="muted">Kind</span>
      <span className="v" role="group" aria-label="Kind">
        <button className={`chip${kind === "build" ? " on" : ""}`} aria-pressed={kind === "build"} disabled={!p.canEdit} onClick={() => setKind("build")} title="A config that is built: it has a BOM and a release check">Build</button>
        <button className={`chip${kind === "simulation" ? " on" : ""}`} aria-pressed={kind === "simulation"} disabled={!p.canEdit} onClick={() => setKind("simulation")} title="Only for simulation (models, extracted layout): Export BOM… and the release check refuse it">Simulation only</button>
        <span className="muted small">Export BOM… and the release check refuse a Simulation only config</span>
      </span>
      <span className="muted">Part number</span>
      <span className="v">
        <input type="text" value={pn} disabled={!p.canEdit || kind === "simulation"} onChange={(e) => setPn(e.target.value)} onBlur={savePn} onKeyDown={(e) => e.key === "Enter" && savePn()} aria-label="Part number" placeholder={kind === "simulation" ? "none (Simulation only)" : "what it is sold as"} />
      </span>
      <span className="muted">Based on</span>
      <span className="v">
        <select aria-label="Based on" value={raw.basedOn ?? AS_DRAWN} disabled={!p.canEdit} onChange={(e) => {
          const { basedOn: _b, ...rest } = raw;
          void p.setRaw(isAsDrawn(e.target.value) ? rest : { ...rest, basedOn: e.target.value });
        }}>
          <option value={AS_DRAWN}>{AS_DRAWN}</option>
          {t.rows.filter((r) => !below.has(r.row)).map((r) => <option key={r.row} value={r.row}>{r.row}</option>)}
        </select>
        <span className="muted small">{p.changes} change{p.changes === 1 ? "" : "s"} from {isAsDrawn(p.baseName) ? "the drawing" : p.baseName}</span>
      </span>
      <span className="muted">Simulation models</span>
      <span className="v">
        {!editRule ? (
          <>
            <span className="small" aria-label="Simulation models rule">▸ {models?.rule.length ? models.rule.join(" › ") : "each part's default model"}{models?.mustRunIn ? `, must run in ${models.mustRunIn}` : ""}{inherited ? ` (from ${eff.basedOn ?? p.baseName})` : ""}</span>
            {p.canEdit && <button className="mini" onClick={() => setEditRule(true)}>Edit</button>}
          </>
        ) : (
          <RuleEditor rule={models?.rule ?? []} mustRunIn={models?.mustRunIn} done={(rule, mustRunIn) => {
            setEditRule(false);
            const { models: _m, ...rest } = raw;
            void p.setRaw(rule.length || mustRunIn ? { ...rest, models: { rule, ...(mustRunIn ? { mustRunIn } : {}) } } : rest);
          }} cancel={() => setEditRule(false)} />
        )}
      </span>
    </div>
  );
}

/** The rule as chips to drag into order, plus "must run in". */
function RuleEditor(p: { rule: string[]; mustRunIn?: string | undefined; done(rule: string[], mustRunIn?: string): void; cancel(): void }) {
  const [rule, setRule] = useState(p.rule);
  const [run, setRun] = useState(p.mustRunIn ?? "");
  const [drag, setDrag] = useState<number>();
  const move = (from: number, to: number) => {
    const next = [...rule];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x!);
    setRule(next);
  };
  return (
    <span className="bc-rule" role="group" aria-label="Simulation models rule">
      {rule.map((r, i) => (
        <span key={r} className="chip on" draggable="true" onDragStart={() => setDrag(i)} onDragOver={(e) => e.preventDefault()} onDrop={() => drag !== undefined && move(drag, i)} title="Drag to change the order: the first that a part has wins">
          {r}
          <button className="link" aria-label={`Remove ${r}`} onClick={() => setRule(rule.filter((x) => x !== r))}>×</button>
        </span>
      ))}
      <select aria-label="Add to the rule" value="" onChange={(e) => e.target.value && setRule([...rule, e.target.value])}>
        <option value="">Add…</option>
        {LEVELS.filter((l) => !rule.includes(l)).map((l) => <option key={l} value={l}>{l}</option>)}
      </select>
      <label className="small">must run in <input type="text" value={run} onChange={(e) => setRun(e.target.value)} placeholder="any" aria-label="Must run in" style={{ width: 80 }} /></label>
      <button className="primary" onClick={() => p.done(rule, run.trim() || undefined)}>Done</button>
      <button className="mini" onClick={p.cancel}>Cancel</button>
    </span>
  );
}

/** The part card: fitted or not, Replace, Value, the part's own config, Uses, and Back to <base>'s. */
function PartCard(p: { t: CellRowsTable; raw: CellRow; line: ConfigBomLine; parts: Map<string, ConfigPart>; baseName: string; canEdit: boolean; uses: ConfigUse[]; setRaw(next: CellRow, opts?: object, done?: string): Promise<boolean>; close(): void }) {
  const z = useZhinu();
  const client = z.src.client;
  const { t, raw, line } = p;
  const refs = line.refs;
  const first = p.parts.get(refs[0]!);
  const option = t.options.find((o) => o.part && refs.includes(o.part));
  // The part's cell's own configs (the screw's stainless / brass / nylon): Replace offers them.
  const drawnCell = first && first.part !== "none" ? first.part : undefined;
  const [cellConfigs, setCellConfigs] = useState<string[]>([]);
  useEffect(() => {
    setCellConfigs([]);
    if (!client || !drawnCell || option) return;
    let live = true;
    client.call("cell.table", { cell: drawnCell }).then((r) => live && setCellConfigs(r.table?.rows.map((x) => x.row) ?? []), () => {});
    return () => {
      live = false;
    };
  }, [client, drawnCell, option]);
  // What there is to check about this part's number: only then is there a button for it.
  const bought = useMemo(() => {
    const parts = z.project ? applyRow(z.project, t, raw.row).parts : undefined;
    return refs.flatMap((r) => parts?.get(r)?.is ?? []);
  }, [z.project, t, raw.row, refs]);
  const doubt = bought.find((x) => x.say || x.unmarked || x.agents), hasNumber = !!doubt && doubt.numbers.some((n) => n.state !== "out" && isOrderNumber(n.field));
  const tell = doubt && (doubt.say ?? (doubt.agents ? `Its number was ${doubt.agents.join(" and ")}, and no person has checked it yet` : hasNumber ? "What its number was given for isn't known (an older config)" : undefined));
  const [value, setValue] = useState(line.value);
  useEffect(() => setValue(line.value), [line.id, line.value]);

  // Change every part of the line in the config's own row.
  const edit = (f: (c: CellRowChange, ref: string) => CellRowChange, notFitted?: boolean, words?: string) => {
    const changes = { ...(raw.changes ?? {}) };
    const nf = new Set(raw.notFitted ?? []);
    // Fitting again a part the base leaves off is `fitted: true` (Q0021); otherwise it just leaves the not-fitted list.
    // So is one the drawing marks DNP.
    const baseOff = new Set(isAsDrawn(p.baseName) ? [] : (pickRow(p.t, p.baseName)?.notFitted ?? []));
    for (const [r, x] of z.project ? configParts(z.project, null) : []) if (!x.fitted) baseOff.add(r);
    for (const r of refs) {
      const c = f({ ...(changes[r] ?? {}) }, r);
      if (notFitted === true) {
        nf.add(r);
        delete c.fitted;
      } else if (notFitted === false) {
        nf.delete(r);
        if (baseOff.has(r)) c.fitted = true;
        else delete c.fitted;
      }
      if (Object.keys(c).length) changes[r] = c;
      else delete changes[r];
    }
    const { changes: _c, notFitted: _n, ...rest } = raw;
    void p.setRaw({ ...rest, ...(nf.size ? { notFitted: [...nf] } : {}), ...(Object.keys(changes).length ? { changes } : {}) }, {}, words);
  };
  const fitted = line.fitted && !line.none;
  const setChoice = (cell: string | null) => {
    // The choice that is on already: nothing to change.
    if (!option || cell === (line.none ? null : line.part)) return;
    // The numbers this config gave were the last choice's (here, on Other part… and on another config of the part's cell).
    const changes = Object.fromEntries(Object.entries(raw.changes ?? {}).map(([r, c]) => [r, refs.includes(r) ? withoutNumbers(c) : c] as const).filter(([, c]) => Object.keys(c).length));
    const { changes: _c, ...rest } = raw;
    void p.setRaw({ ...rest, ...(Object.keys(changes).length ? { changes } : {}), choices: { ...(raw.choices ?? {}), [option.id]: cell } }, {}, `${lineRefs(line)}: ${cell ?? "none"} in ${raw.row}.`);
  };
  const otherPart = () => {
    const cells = z.src.designs.map((d) => d.id.split("/").pop()).filter(Boolean).slice(0, 12).join(", ");
    const c = ask(`Which cell replaces ${lineRefs(line)} in ${raw.row}? (a cell id: ${cells}…)`);
    if (c) edit(({ config: _c, part: _p, ...x }) => ({ ...withoutNumbers(x), replace: c }), undefined, `${lineRefs(line)} ← ${c} in ${raw.row}.`);
  };
  const back = () => {
    const changes = { ...(raw.changes ?? {}) };
    for (const r of refs) delete changes[r];
    const nf = (raw.notFitted ?? []).filter((r) => !refs.includes(r));
    const choices = option && raw.choices ? Object.fromEntries(Object.entries(raw.choices).filter(([k]) => k !== option.id)) : raw.choices;
    const { changes: _c, notFitted: _n, choices: _ch, ...rest } = raw;
    void p.setRaw({ ...rest, ...(nf.length ? { notFitted: nf } : {}), ...(Object.keys(changes).length ? { changes } : {}), ...(choices && Object.keys(choices).length ? { choices } : {}) }, {}, `${lineRefs(line)}: back to ${p.baseName}'s.`);
  };
  const sym = first && z.project ? Object.values(z.project.sheets).flatMap((s) => s.symbols).find((s) => s.uuid === first.uuid) : undefined;
  const ds = sym ? datasheetTarget(sym.fields["Datasheet"] ?? "") : undefined;
  const ed = p.canEdit;
  return (
    <div className="bc-card" role="group" aria-label={`Part card ${lineRefs(line)}`}>
      <div className="bc-sec"><b style={{ color: "var(--fg)", textTransform: "none", letterSpacing: 0 }}>{lineRefs(line)}</b> · in {raw.row}<button className="mini" style={{ marginLeft: "auto" }} onClick={p.close}>Close</button></div>
      <div className="f">
        <span className="muted">Fitted</span>
        <span className="v" role="group" aria-label="Fitted">
          <button className={`chip${fitted ? " on" : ""}`} aria-pressed={fitted} disabled={!ed} onClick={() => edit((c) => c, false, `${lineRefs(line)} fitted in ${raw.row}.`)}>Fitted</button>
          <button className={`chip${!fitted ? " on" : ""}`} aria-pressed={!fitted} disabled={!ed} onClick={() => edit((c) => c, true, `${lineRefs(line)} not fitted in ${raw.row}.`)}>Not fitted</button>
        </span>
        <span className="muted">Replace</span>
        <span className="v" role="group" aria-label="Replace">
          {option
            ? option.choices.map((c) => {
                const on = (line.none ? null : line.part) === c;
                return <button key={c ?? "none"} className={`chip${on ? " on" : ""}`} aria-pressed={on} disabled={!ed} onClick={() => setChoice(c)}>{c ?? "none"}</button>;
              })
            : cellConfigs.map((c) => {
                const on = line.config === c;
                return <button key={c} className={`chip${on ? " on" : ""}`} aria-pressed={on} disabled={!ed} onClick={() => edit((x) => ({ ...(on ? x : withoutNumbers(x)), config: c }), undefined, `${lineRefs(line)}: ${c} in ${raw.row}.`)} title={`${drawnCell}'s config ${c}`}>{c}</button>;
              })}
          {!option && ed && <button className="mini" onClick={otherPart} title="Another cell in its place">Other part…</button>}
          {!option && !cellConfigs.length && <span className="muted small">{drawnCell ? `${drawnCell} has no configs` : ""}</span>}
        </span>
        <span className="muted">Value</span>
        <span className="v">
          {line.value && line.value !== line.part ? (
            <input type="text" value={value} disabled={!ed} aria-label="Value" onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()} onBlur={() => value.trim() !== line.value && edit((c) => ({ ...c, fields: { ...(c.fields ?? {}), Value: value.trim() } }), undefined, `${lineRefs(line)}: Value ${value.trim()} in ${raw.row}.`)} />
          ) : (
            <span className="muted">— (no value field)</span>
          )}
        </span>
        <span className="muted">Uses</span>
        <span className="v">
          {p.uses.length ? p.uses.map((u) => <span key={u.ref} className={u.fallback ? "fallback" : undefined}>{u.ref}: {u.entry ?? `no ${u.fallback?.replace(/^no /, "")}`}</span>) : <span className="muted">—</span>}
          {ed && (
            <select aria-label="Uses" value={raw.changes?.[refs[0]!]?.uses ?? ""} onChange={(e) => edit((c) => {
              const { uses: _u, ...rest } = c;
              return e.target.value ? { ...rest, uses: e.target.value } : rest;
            }, undefined, `${lineRefs(line)} uses ${e.target.value || "the rule's pick"} in ${raw.row}.`)}>
              <option value="">by the rule</option>
              {LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          )}
        </span>
      </div>
      {tell && (
        <div className="small" role="note" aria-label="Its part number">
          <span className="fallback">{tell}.</span>{" "}
          {ed && hasNumber && <button className="mini" onClick={() => void p.setRaw(raw, { confirm: refs }, `${lineRefs(line)}: number checked in ${raw.row}.`)} title="You looked: this number is right for the part as it is in this config">The number is right</button>}
        </div>
      )}
      <div className="bc-rule" style={{ marginTop: 6 }}>
        {ed && <button className="mini" onClick={back} title={`Forget this config's changes to ${lineRefs(line)}: as ${p.baseName} has it`}>Back to {isAsDrawn(p.baseName) ? "the drawing" : `${p.baseName}'s`}</button>}
        {line.value && <button className="mini" onClick={() => openTab({ tab: "table", table: "search", part: line.mpn || line.value })} title="Search the distributors for this part">Find at distributors</button>}
        {ds && <button className="mini" onClick={() => openDatasheet({ ...ds, part: refs[0]! })}>Datasheet</button>}
      </div>
    </div>
  );
}

/** "Why this config": the config view's knowledge (Q0013), Add a note and Ask about this. */
function WhyConfig(p: { config: string; notes: NonNullable<CellTableInfo["notes"]>; canEdit: boolean; add(note: string): void }) {
  return (
    <div className="bc-why" aria-label="Why this config">
      <div className="bc-sec">Why this config</div>
      {p.notes.length ? p.notes.map((n) => (
        <div key={n.id} className="note">
          {n.text}
          <div className="muted small">{[n.by, n.at?.slice(0, 10), "unverified"].filter(Boolean).join(" · ")}</div>
        </div>
      )) : <div className="muted small">No note yet: say why this config exists, so nobody has to guess later.</div>}
      <div className="bc-rule">
        {p.canEdit && <button className="mini" onClick={() => { const n = ask(`Why does ${p.config} exist?`); if (n) p.add(n); }}>Add a note</button>}
        <button className="mini" onClick={() => askInChat([{ id: `config:${p.config}`, kind: "item", label: `config ${p.config}`, text: `The config ${p.config} of this cell (BOM & configs)` }], undefined)}>Ask about this</button>
      </div>
    </div>
  );
}

/** Export BOM… (CSV, JLC, PDF; this config or every Build config) and Release check. Both refuse a Simulation only config. */
function Footer(p: { t: CellRowsTable | null; sel: string; simOnly: boolean }) {
  const z = useZhinu();
  const client = z.src.client;
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<"csv" | "jlc" | "pdf">("csv");
  const [every, setEvery] = useState(false);
  const [report, setReport] = useState<{ config: string; r: ReleaseReport }>();
  const [showRelease, setShowRelease] = useState(false);
  useEffect(() => setReport(undefined), [p.sel, z.project]);
  const project = z.project;
  const builds = useMemo(() => (p.t ? p.t.rows.filter((r) => !isSimulationOnly(p.t, r.row)).map((r) => r.row) : []), [p.t]);
  const checks = useMemo(() => (project && !p.simOnly ? configChecks(project, p.t, p.sel) : []), [project, p.t, p.sel, p.simOnly]);
  const refuse = p.simOnly ? `${p.sel} is Simulation only: Export BOM… and the release check refuse it` : undefined;

  const exportNow = useCallback(async () => {
    if (!project) return;
    const which = every && builds.length ? builds : [p.sel];
    try {
      if (format === "csv") {
        for (const c of which) download(`${project.name} BOM${isAsDrawn(c) ? "" : ` ${c}`}.csv`, bomCsvOf(project, p.t, c));
        // The CSV is KiCad's and has no place for a word: what to check goes beside it.
        for (const c of which) {
          const t = checksText(project.name, c, configChecks(project, p.t, c));
          if (t) download(`${project.name} BOM ${c} check.txt`, t, "text/plain");
        }
        const check = which.flatMap((c) => configChecks(project, p.t, c).map((x) => `${c}: ${x}`));
        toast(`Bill of materials written for ${which.join(", ")}.${check.length ? ` ${checksLine(check)}.` : ""}`);
      } else if (format === "pdf") {
        printBoms(project.name, which.map((c) => ({ config: c, lines: configBomRows(configParts(project, p.t, c)).filter((l) => l.qty > 0), checks: configChecks(project, p.t, c) })));
      } else {
        if (!client) return toast("The JLC package needs the session server.");
        if (!z.has("fab")) return toast("The JLC package comes from the Fab add-on, which is off here (Settings → Add-ons).");
        for (const c of which) {
          const r = await jlcPackage(client, isAsDrawn(c) ? undefined : c);
          if (!r) {
            toast(`No JLC package written for ${c}.`);
            continue;
          }
          toast(`JLC package for ${c}: ${r.bomLines} BOM lines, ${r.placements} placements in ${r.dir}${r.unfitted.length ? `; not ordered (do not populate): ${r.unfitted.slice(0, 6).join(", ")}${r.unfitted.length > 6 ? ` and ${r.unfitted.length - 6} more` : ""}` : ""}${r.notInConfig.length ? `; left out by the config: ${r.notInConfig.slice(0, 6).join(", ")}${r.notInConfig.length > 6 ? ` and ${r.notInConfig.length - 6} more` : ""}` : ""}${r.markedOnBoardOnly.length ? `; marked "do not populate" on the board, not in the schematic: ordered: ${r.markedOnBoardOnly.slice(0, 6).join(", ")}${r.markedOnBoardOnly.length > 6 ? ` and ${r.markedOnBoardOnly.length - 6} more` : ""}` : ""}${r.problems.length ? `; ${r.problems.length} problem${r.problems.length > 1 ? "s" : ""}` : ""}.${r.cellsOld ? ` ${r.cellsOld}` : ""}${r.marksUnsure ? ` ${r.marksUnsure}` : ""}${r.numbers?.length ? ` Check before ordering: ${r.numbers.slice(0, 3).join("; ")}${r.numbers.length > 3 ? ` and ${r.numbers.length - 3} more` : ""}.` : ""}`);
        }
      }
      setOpen(false);
    } catch (e) {
      toast((e as Error).message);
    }
  }, [project, every, builds, p.sel, p.t, format, client, z]);

  const release = async () => {
    if (!project) return;
    const masked = client ? await client.call("masks.check", {}).then((r) => r.parts, () => []) : [];
    const built = p.t && !isAsDrawn(p.sel) ? applyRow(project, p.t, p.sel).project : project;
    const r = releaseCheck(built, undefined, [], undefined, masked, p.t ? { table: p.t, drawn: project } : undefined);
    setReport({ config: p.sel, r });
    setShowRelease(true);
  };

  return (
    <div className="bc-foot" aria-label="Export and release">
      <button className="primary" disabled={!!refuse} title={refuse ?? "Write the bill of materials: CSV, JLC or PDF, for this config or every Build config"} aria-expanded={open} onClick={() => setOpen(!open)}>Export BOM…</button>
      <span className="muted">CSV · JLC · PDF, for {p.sel}{builds.length > 1 ? " (or every Build config)" : ""}</span>
      <span className="muted">·</span>
      <button className="mini" disabled={!!refuse} title={refuse ?? "What blocks a release of this config"} onClick={() => void release()}>Release check</button>
      {report && report.config === p.sel && (
        <button className="link" onClick={() => setShowRelease(!showRelease)} aria-expanded={showRelease}>
          <span className={report.r.ok ? "good" : "fallback"}>{p.sel}: {report.r.ok ? "ready" : `${report.r.blockers.length} blocker${report.r.blockers.length > 1 ? "s" : ""}`}</span>
        </button>
      )}
      {refuse && <span className="muted small">{refuse}</span>}
      {checks.length > 0 && (
        <ul className="bc-release small" aria-label="Check before ordering" style={{ width: "100%", margin: 0 }}>
          {checks.slice(0, 6).map((c) => <li key={c} className="fallback">{c}</li>)}
          {checks.length > 6 && <li className="muted">and {checks.length - 6} more, in the release check</li>}
        </ul>
      )}
      {open && !refuse && (
        <div className="bc-pop" role="dialog" aria-label="Export BOM">
          <span className="muted small">Format</span>
          {(["csv", "jlc", "pdf"] as const).map((f) => <button key={f} className={`chip${format === f ? " on" : ""}`} aria-pressed={format === f} onClick={() => setFormat(f)}>{f.toUpperCase()}</button>)}
          <span className="muted small">For</span>
          <button className={`chip${!every ? " on" : ""}`} aria-pressed={!every} onClick={() => setEvery(false)}>{p.sel}</button>
          {builds.length > 1 && <button className={`chip${every ? " on" : ""}`} aria-pressed={every} onClick={() => setEvery(true)}>Every Build config</button>}
          <button className="primary" onClick={() => void exportNow()}>Export</button>
          <button className="mini" onClick={() => setOpen(false)}>Cancel</button>
        </div>
      )}
      {showRelease && report && report.config === p.sel && (
        <ul className="bc-release small" aria-label="Release check" style={{ width: "100%", margin: 0 }}>
          {report.r.blockers.map((b, i) => <li key={`b${i}`} className="bad">{b.text}</li>)}
          {report.r.warnings.slice(0, 20).map((w, i) => <li key={`w${i}`} className="muted">{w.text}</li>)}
          {!report.r.blockers.length && !report.r.warnings.length && <li className="muted">Nothing blocks a release of {p.sel}.</li>}
        </ul>
      )}
    </div>
  );
}

/** Export BOM… PDF: a plain page of each config's BOM, printed (the browser's Save as PDF). */
function printBoms(name: string, boms: { config: string; lines: ConfigBomLine[]; checks: string[] }[]) {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const html = `<!doctype html><meta charset="utf-8"><title>${esc(name)} BOM</title><style>body{font:12px system-ui,sans-serif;margin:16px}table{border-collapse:collapse;width:100%;margin-bottom:24px}th,td{text-align:left;border-bottom:1px solid #ccc;padding:3px 6px}h2{font-size:14px}</style>${boms
    .map((b) => `<h2>${esc(name)} · ${esc(b.config)}</h2><table><tr><th>Refs</th><th>Qty</th><th>Part</th><th>Value</th><th>Footprint</th><th>MPN</th></tr>${b.lines.map((l) => `<tr><td>${esc(lineRefs(l))}</td><td>${l.qty}</td><td>${esc(l.part)}</td><td>${esc(l.config ? `${l.value} · ${l.config}` : l.value)}</td><td>${esc(l.footprint)}</td><td>${esc(l.mpn)}</td></tr>`).join("")}</table>${b.checks.length ? `<p>Check before ordering:</p><ul>${b.checks.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : ""}`)
    .join("")}`;
  const w = window.open("", "_blank");
  if (!w) return toast("The browser blocked the print window: allow pop-ups for Zhinü, or export CSV.");
  w.document.write(html);
  w.document.close();
  w.focus();
  w.print();
}
