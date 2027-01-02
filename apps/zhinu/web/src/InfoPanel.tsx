/**
 * Info about the selection (D0032, D0210). Only the basics (Qixi Q0047, batch 38 b9): designator and value (plus
 * fields the person chose in ⚙), its library part as a link with a quiet line of what belongs to the part (footprint,
 * datasheet, model), one status line only when something needs doing, **Ask about R1** as the one main button (with no
 * model it answers with /why, so it works offline, D0009), Fields and Pins, and one quiet **Knowledge** link: the
 * object's page in the Knowledge wiki (Q0043), which has its role, groups, chains, probes, failure modes, notes and
 * history. Ben, 2026-12-15: "i want keep it simple and display only most basic info. we have wiki for knowledge, so
 * doesn't need be shown in those cards". Sections open on request: by the person, or by an agent through
 * `show_details`. System only on a part that is a board in a system.
 * Ben, 2026-11-24: "i want simple ui, no clutter, but at same time not
 * completely desolate where becomes unintuitive to use. aim for the sweet spot".
 */
import { type Subject, KICAD_LIBRARY, datasheetTarget, factHeadline, GENERIC_LIBRARY, librariesOf, netCardTitle, type FootprintCheck, INFO_SECTIONS, type InfoSection, type Project, type ResolvedFact, shortId, systemBlocks, writeKnowledge, knowledgeFileOf, splitKnowledgeText } from "@zhinu/core";
import { lazyPanel } from "@qixi/workbench";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { askInChat, type ChatRef } from "./ask-about.tsx";
import { inspected } from "./inspect.ts";
import { useModelChosen } from "./table/sources/fmea.tsx";
import { createPortal } from "react-dom";
import { FootprintChooser } from "./FootprintChooser.tsx";
import { openKnowledgePage, wikiPageOfInfo } from "./knowledge-link.ts";
import { categoryOfPart, libraryActions } from "./library-actions.tsx";
import { openLibrary } from "./library-open.ts";
import { useSharedVersion } from "./shared-versions.ts";
import { runInChat } from "./chat-queue.ts";
import { useZhinu } from "./context.tsx";
import { SystemInspector } from "./SystemInspector.tsx";
import { PoweredNet } from "./PoweredNet.tsx";
import type { Settings } from "./settings.ts";
import { openDatasheet as openDatasheetTarget, openTab } from "./workbench/tabs.ts";

/** A part's simulation model (stand-ins, firmware, Verilog): its code loads when the section first opens. */
const SimPartModel = lazyPanel(() => import("./sim/SimPartModel.tsx"), "SimPartModel");
/** The resistance, inductance and capacitance of a net on the layout (D0535, add-on). */
const ParasiticsCard = lazyPanel(() => import("./ParasiticsCard.tsx"), "ParasiticsCard", null);

export interface Info {
  kind: "symbol" | "net" | "sheet" | "other";
  title: string;
  /** All fields of a part (name → value), Reference excluded. */
  fields: [string, string][];
  /** Short lines shown under the title for non-parts (e.g. "global label"). */
  lines: string[];
  pins: { pin: string; name: string; net: string }[];
  /** The part's symbols (every unit): the first is the part. */
  ids: string[];
  /** A net's card: the net as KiCad names it ("/IN"), so the title can be its short name (D0502). */
  net?: string;
  /** A cell's layout placed as a block on the open layout (D0541): it needs no footprint. */
  block?: boolean;
  /** Its page in the Knowledge wiki when it isn't the part's or the net's (e.g. a pour's net on the layout). */
  wikiPage?: string;
}

const LABEL: Record<InfoSection, string> = { fields: "Fields", pins: "Pins" };


interface Props {
  info: Info;
  project: Project;
  /** The cell the card is on (its id), for the Knowledge link; none: the open cell. */
  cell?: string;
  open: Set<InfoSection>;
  onToggle(s: InfoSection): void;
  onClose(): void;
  settings: Settings;
  onSettings(s: Settings): void;
  onShowSource?(where: "kicad" | "zhinu"): void;
  /** Editing allowed: fields become editable (Library and Reference stay read-only). */
  onEditField?(name: string, value: string): void;
  /** Its order numbers that were given for another value (D0557), and the sentence that says so. */
  recheck?: { fields: readonly string[]; text: string };
  /** Changes when the person asks to edit the value (V): focus it. */
  editValueKey?: number;
  /** Out-of-date facts it has or inherits (D0086): counted on the status line, listed short on click (D0229). */
  staleFacts?: ResolvedFact[];
  /**
   * The layout's card (e6, D0492): what Ask about puts in the chat, for things that aren't a schematic part or net
   * (a pad, a track, a pour…); the button shows for any kind when it's set.
   */
  ask?: ChatRef;
  /** What `ask` is about for /why with no model (a net, a part's pin, a part): set as inspected first (review of e6, D0492). */
  askSubject?: Subject;
  /** The layout's card (e6, D0492): its own rows (position, a pour's net and fill rules…), under the essentials. */
  children?: ReactNode;
  /** The layout's card (e6, D0492): a label for the card (default: none, the schematic's). */
  label?: string;
}

/** How many out-of-date facts the card lists before "+N more · /stale" (D0229). */
const STALE_SHOWN = 4;

/**
 * A fact's file in the cell's knowledge folder and its line there (0-based; one node per line, e19 / Qixi Q0012), as
 * the design saves it (storage.ts), split by kind since kbSchemaVersion 20 (Qixi Q0042).
 */
export function factLines(project: Project, uuid: string): { file: string; lines?: [number, number] } {
  const kind = project.knowledge[uuid]?.kind;
  const file = knowledgeFileOf(kind);
  const text = writeKnowledge(project);
  const lines = (text ? splitKnowledgeText(text)[file] ?? "" : "").split("\n");
  const start = lines.findIndex((l) => l.startsWith(`{"id":${JSON.stringify(uuid)},`));
  return start < 0 ? { file } : { file, lines: [start, start] };
}

/**
 * The selection's out-of-date facts, short (D0229): the fact's first sentence and what changed, with Still right
 * and Retire (knowledge.reconfirm / knowledge.retire, as the person) and the fact in the knowledge base. Ben,
 * 2026-11-26: "better just have simple buttons and link to knowledge base".
 */
function StaleList({ facts, project }: { facts: ResolvedFact[]; project: Project }) {
  const z = useZhinu();
  const client = z.src.client;
  const [busy, setBusy] = useState<string>();
  const run = (type: "knowledge.reconfirm" | "knowledge.retire", r: ResolvedFact) => {
    if (!client) return;
    setBusy(r.fact.uuid);
    void client
      .call("dispatch", { commands: [{ type, args: { target: r.fact.uuid } }] as never, why: type === "knowledge.reconfirm" ? "still right after the change (info card)" : "no longer holds (info card)" })
      .catch((e: Error) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: e.message })))
      .finally(() => setBusy(undefined));
  };
  const open = (r: ResolvedFact) => {
    const at = factLines(project, r.fact.uuid);
    z.openFile(`disk:design:knowledge/${at.file}`, at.lines?.[0], undefined, at.lines);
  };
  const more = facts.length - STALE_SHOWN;
  return (
    <ul className="info-stale" aria-label="Out of date">
      {facts.slice(0, STALE_SHOWN).map((r) => (
        <li key={r.fact.uuid} title={`${r.fact.text}\n\nOut of date: ${r.staleWhy ?? "changed"} (${shortId(r.fact.uuid)})`}>
          <span className="info-stale-text">{factHeadline(r.fact.text, 48)} <span className="muted">· {r.staleShort ?? r.staleWhy ?? "changed"}</span></span>
          <span className="info-stale-actions">
            {client && <button className="mini" disabled={busy === r.fact.uuid} onClick={() => run("knowledge.reconfirm", r)} title="It still holds after the change: up to date again, verified by you (knowledge.reconfirm)">Still right</button>}
            {client && <button className="mini" disabled={busy === r.fact.uuid} onClick={() => run("knowledge.retire", r)} title="It no longer holds: kept for the record, no longer counted (knowledge.retire)">Retire</button>}
            <button className="link" onClick={() => open(r)} aria-label="Open in knowledge base" title="Open in knowledge base: the fact in its knowledge file">↗</button>
          </span>
        </li>
      ))}
      {more > 0 && (
        <li>
          <button className="link" onClick={() => runInChat("/stale")} title="Every out-of-date fact in the cell, with what changed (/stale)">+{more} more · /stale</button>
        </li>
      )}
    </ul>
  );
}

/** KiCad's own fields (`ki_fp_filters`, `ki_keywords`…): hidden in Fields unless asked for (D0210). */
const isKicadField = (k: string) => k.startsWith("ki_");

/**
 * The part's library part (D0210): the library view on its cell (D0216, batch 7 B), or on its kind in the
 * generic library when it was never placed from a library. `bind`: the view's main button binds it (D0218).
 */
export function openLibraryPart(project: Project, uuid: string | undefined, ref: string, fields: [string, string][], bind = false) {
  const b = uuid ? librariesOf(project).bindings[uuid] : undefined;
  const libId = fields.find(([k]) => k === "Library")?.[1] ?? "";
  const kind = categoryOfPart({ libId, reference: ref });
  // The part itself goes along (D0301): an unbound one is shown first as it is in the design, a bound one's cell notes a changed footprint.
  // An unbound part opens with no library or category chosen (batch 14 item 22, D0335): "Choose a library part…" is the step that picks them.
  openLibrary({ ...(b ? { library: b.library, cell: b.cell } : bind || !uuid ? { library: GENERIC_LIBRARY, ...(kind ? { kind } : {}) } : {}), ...(uuid ? { part: uuid } : {}), ...(bind ? { bind: ref } : {}) });
}

/** "a · b · c" from the items that are there. */
function dotted(items: ReactNode[]): ReactNode[] {
  return items.filter(Boolean).flatMap((x, i) => (i ? [<span key={`s${i}`} className="muted"> · </span>, x] : [x]));
}

/** A field value that can be edited; saved on Enter or when leaving the box. */
function FieldInput({ name, value, onSave, focusKey, recheck }: { name: string; value: string; onSave(v: string): void; focusKey?: number; /** Enter saves it unchanged too: an order number that was looked up and is right (D0557). */ recheck?: boolean }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  // What is being typed stays when the answer to the edit before (or someone else's) arrives; `sent`: saved, not heard back yet.
  const typing = useRef(false), sent = useRef<string | undefined>(undefined);
  useEffect(() => {
    sent.current = undefined;
    if (!typing.current) setV(value);
  }, [value]);
  useEffect(() => {
    if (focusKey) {
      ref.current?.focus();
      ref.current?.select();
    }
  }, [focusKey]);
  // Escape's own blur comes before the old value is drawn again: without this it saved what was typed.
  const dropped = useRef(false);
  const changed = v !== value || (sent.current !== undefined && sent.current !== v);
  const save = () => {
    typing.current = false;
    if (dropped.current) return void (dropped.current = false);
    if (!changed) return;
    sent.current = v;
    onSave(v);
  };
  return (
    <input
      ref={ref}
      className="field-input"
      value={v}
      aria-label={name}
      onChange={(e) => {
        typing.current = true;
        setV(e.target.value);
      }}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          if (recheck && !changed) onSave(v);
          (e.target as HTMLInputElement).blur();
        }
        if (e.key === "Escape") {
          dropped.current = true;
          setV(value);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

export function InfoPanel({ info, project, cell, open, onToggle, onClose, settings, onSettings, onShowSource, onEditField, recheck, editValueKey, staleFacts = [], ask: askRef, askSubject, children, label }: Props) {
  const [config, setConfig] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [systemOpen, setSystemOpen] = useState(false);
  const [kicadFields, setKicadFields] = useState(false);
  // The out-of-date list (D0229): opened from the status line.
  const [staleOpen, setStaleOpen] = useState(false);
  const staleCount = staleFacts.length;
  const z = useZhinu();
  const partId = info.kind === "symbol" ? info.ids[0] : undefined;
  const isPart = info.kind === "symbol" && !info.title.startsWith("#");
  const from = partId ? librariesOf(project).bindings[partId] : undefined;
  const version = useSharedVersion(z.src.client, project, from?.library, from?.cell);
  // Footprint (D0176): the pad ↔ pin check of this part, and the chooser.
  const [fpOpen, setFpOpen] = useState(false);
  const [fpRow, setFpRow] = useState<FootprintCheck>();
  const client = z.src.client;
  const model = useModelChosen(client);
  const fpPart = isPart ? info.title : undefined;
  useEffect(() => {
    setFpRow(undefined);
    if (!client || !fpPart) return;
    let live = true;
    void client.call("footprint.check", { refs: [fpPart] }).then((r) => live && setFpRow(r.parts[0]), () => {});
    return () => void (live = false);
  }, [client, fpPart, project]);
  const fpErrors = fpRow?.issues.filter((x) => x.severity === "error").length ?? 0;
  const fpWarnings = fpRow ? fpRow.issues.length - fpErrors : 0;
  // System only where there is a system link (D0210): a part that is a board's block; a net with the add-on on.
  const isBlock = useMemo(() => !!partId && z.has("system") && systemBlocks(project).some((b) => b.uuid === partId), [partId, project.sheets, z]);
  const systemSubject = partId ? (isBlock ? { type: "symbol" as const, id: partId } : undefined) : info.kind === "net" && z.has("system") ? { type: "net" as const, name: info.title.replace(/^net /, "") } : undefined;
  // What's known about it: its page in the Knowledge wiki (Qixi Q0047), a plain link with no count.
  const wikiPage = wikiPageOfInfo(info);
  const shown = info.fields.filter(([k, v]) => v && settings.defaultFields.includes(k));
  const fields = info.fields.filter(([k]) => kicadFields || !isKicadField(k));
  const hiddenFields = info.fields.length - fields.length;
  // A part's datasheet: the PDF tab, for web addresses and files of the design alike (D0092).
  const datasheet = info.kind === "symbol" ? datasheetTarget(info.fields.find(([k]) => k === "Datasheet")?.[1] ?? "") : undefined;
  const openDatasheet = () => datasheet && openDatasheetTarget({ ...datasheet, part: info.title, title: `${info.title} datasheet` });
  const toggle = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  const libId = info.fields.find(([k]) => k === "Library")?.[1];
  const value = info.fields.find(([k]) => k === "Value")?.[1] ?? "";

  // Ask about R1 (D0210, replacing Why?): with a model, R1 goes into the chat's input for the person's question;
  // without one, /why answers with everything plain code knows about it (D0009, D0137).
  const ask = () => {
    if (askRef && model.has) return askInChat([askRef]);
    if (askRef) {
      // No model: /why answers about what is inspected, so it must be this (else it would answer about the last thing
      // inspected). Nothing plain code can look up (a polygon, a text of its own): the chip goes to the chat instead.
      if (!askSubject) return askInChat([askRef]);
      inspected.set(askSubject);
      return runInChat("/why");
    }
    if (model.has && (partId || info.kind === "net")) {
      const net = info.title.replace(/^net /, "");
      askInChat([partId
        ? { id: partId, kind: "part", label: info.title, text: `${info.title}${value ? ` ${value}` : ""}${libId ? ` (${libId})` : ""}`, anchor: { type: "symbol", id: partId } }
        : { id: net, kind: "net", label: `net ${net}`, text: `net ${net}`, anchor: { type: "net", name: net } }]);
    } else runInChat("/why");
  };

  // One status line, only when something needs doing; each item does it.
  const status: ReactNode[] = [];
  if (fpPart && client && fpRow && !fpRow.footprint && !info.block) status.push(<button key="fp" className="link" onClick={() => setFpOpen(true)} title="Choose a footprint: KiCad's libraries, filtered by this symbol">No footprint</button>);
  // A generic part (D0206 rule 7): bind it to a real one in the library view (batch 7 A).
  const binding = partId ? librariesOf(project).bindings[partId] : undefined;
  // A part never placed from a library gets its way to bind from the library link (no status: imported designs would show it on every part).
  if (isPart && client && binding?.library === GENERIC_LIBRARY) status.push(<button key="bind" className="link" onClick={() => openLibraryPart(project, partId, info.title, info.fields, true)} title="Choose a real part for it in the library view: its footprint, MPN and LCSC number come from there; place and wires stay (D0214)">Generic part: bind to a real one</button>);
  if (version && version.uses < version.newest) status.push(<button key="version" className={`link${version.mistake ? " fp-warn" : ""}`} onClick={() => openLibraryPart(project, partId, info.title, info.fields)} title={`This cell uses version ${version.uses}; see what version ${version.newest} changes`}>{version.mistake ? "Known mistake" : "Newer version"}</button>);
  if (staleCount) status.push(<button key="stale" className="link" aria-expanded={staleOpen} onClick={() => setStaleOpen((o) => !o)} title="Facts it has or inherits whose basis changed: what changed, and Still right / Retire for each (D0229)">{staleCount} out of date</button>);

  // What belongs to the part rather than to this R1: its library part, footprint, datasheet, model.
  const partLine: ReactNode[] = isPart
    ? [
        libId && <button key="lib" className="link" onClick={() => openLibraryPart(project, partId, info.title, info.fields)} title={binding ? `${binding.library}:${binding.cell}: its cell in the library view (symbol, footprint, model, datasheet, sourcing)` : `${libId}: not from a part library yet; the library view shows ${info.title} as it is in this cell, then Choose a library part for ${info.title}… to bind it (D0301)`}>{binding ? (binding.library === KICAD_LIBRARY ? `${binding.cell} · from KiCad 9` : `${binding.library}:${binding.cell}`) : libId} ↗</button>,
        fpPart && client && fpRow?.footprint && (
          <button key="fp" className={`link${fpErrors ? " fp-error" : fpWarnings ? " fp-warn" : ""}`} onClick={() => setFpOpen((o) => !o)} aria-pressed={fpOpen} title={fpRow.issues.length ? fpRow.issues.map((x) => x.message).join("\n") : `${fpRow.footprint}: every pin has a pad and every pad a pin`}>
            Footprint{fpErrors ? ` · ${fpErrors} error${fpErrors > 1 ? "s" : ""}` : fpWarnings ? ` · ${fpWarnings} warning${fpWarnings > 1 ? "s" : ""}` : " ✓"}
          </button>
        ),
        datasheet && <button key="ds" className="link" onClick={openDatasheet} title={`Open the datasheet (${datasheet.url ?? datasheet.file})`}>Datasheet</button>,
        partId && <button key="model" className="link" onClick={() => setModelOpen((o) => !o)} aria-pressed={modelOpen} title="Its simulation model: where it comes from, the SPICE it adds, its parameters">Model</button>,
        ...libraryActions(client, partId, info.title, binding),
      ]
    : [];

  // A net's title is its short name ("IN", not KiCad's "/IN"), an unnamed one in words; its path on hover (D0502 §4). A bus keeps its label.
  const heading = info.net ? netCardTitle(info.net) : { title: info.title, tip: "" };

  // The quiet footer: one link to what's known about it (Qixi Q0047; Ben: "we have wiki for knowledge").
  const footer: ReactNode[] = [
    wikiPage && <button key="knowledge" className="link" data-testid="card-knowledge" onClick={() => openKnowledgePage(cell, wikiPage)} title={`What's known about ${heading.title}: its page in the Knowledge wiki (role, groups, chains, probes, failure modes, notes, history)`}>Knowledge</button>,
  ];

  return (
    <aside className="panel info" {...(label ? { "aria-label": label } : {})}>
      <button className="close" onClick={onClose} aria-label="Close">×</button>
      <button className={`chip chip-icon info-gear${config ? " on" : ""}`} onClick={() => setConfig((c) => !c)} aria-pressed={config} title="What to show by default" aria-label="Display settings">⚙</button>
      <div className="info-head">
        <h2 {...(heading.tip ? { title: heading.tip } : {})}>{heading.title}</h2>
        {shown.map(([k, v]) => (
          <span key={k} className="info-field" title={k}>{v}</span>
        ))}
      </div>
      {partLine.some(Boolean) && <div className="info-line info-part">{dotted(partLine)}</div>}
      {info.lines.map((l) => (
        <div key={l} className="muted info-line">{l}</div>
      ))}
      {info.kind === "net" && <PoweredNet project={project} net={info.title.replace(/^net /, "")} />}
      {info.kind === "net" && z.has("parasitics") && <ParasiticsCard net={info.net ?? info.title.replace(/^net /, "")} />}
      {status.length > 0 && <div className="info-line info-status" role="status">{dotted(status)}</div>}
      {staleOpen && staleCount > 0 && <StaleList facts={staleFacts} project={project} />}
      {children}
      <div className="info-sections">
        {(info.kind === "symbol" || info.kind === "net" || askRef) && (
          <button className="primary" onClick={ask} title={model.has === false ? "No model chosen: the chat answers with everything known about it, own and inherited, with where it came from (/why)" : "Ask the chat about it (with no model, /why answers with everything known about it)"}>
            Ask about {heading.title}
          </button>
        )}
        {info.fields.length > 0 && (
          <button className={`chip${open.has("fields") ? " on" : ""}`} onClick={() => onToggle("fields")} aria-pressed={open.has("fields")}>Fields</button>
        )}
        {info.pins.length > 0 && (
          <button className={`chip${open.has("pins") ? " on" : ""}`} onClick={() => onToggle("pins")} aria-pressed={open.has("pins")}>Pins {info.pins.length}</button>
        )}
        {systemSubject && (
          <button className={`chip${systemOpen ? " on" : ""}`} onClick={() => setSystemOpen((o) => !o)} aria-pressed={systemOpen} title="The system level: a part's board, and where pins and nets go on the other boards">System</button>
        )}
      </div>

      {config && (
        <div className="info-config">
          {info.fields.length > 0 && (
            <>
              <div className="muted">Always show these fields:</div>
              {info.fields.filter(([k]) => !isKicadField(k)).map(([k]) => (
                <label key={k}>
                  <input type="checkbox" checked={settings.defaultFields.includes(k)} onChange={() => onSettings({ ...settings, defaultFields: toggle(settings.defaultFields, k) })} /> {k}
                </label>
              ))}
            </>
          )}
          <div className="muted">Open these sections when something is selected:</div>
          {INFO_SECTIONS.map((s) => (
            <label key={s}>
              <input type="checkbox" checked={settings.defaultSections.includes(s)} onChange={() => onSettings({ ...settings, defaultSections: toggle(settings.defaultSections, s) })} /> {LABEL[s]}
            </label>
          ))}
        </div>
      )}

      {open.has("fields") && info.fields.length > 0 && (
        <section>
          {recheck && <div className="fp-warn">{recheck.text}</div>}
          <dl>
            {fields.map(([k, v]) => (
              <div key={k}>
                <dt>{k === "Library" ? <>Library</> : k}</dt>
                <dd>
                  {onEditField && k !== "Library" ? (
                    <FieldInput key={info.ids[0]} name={k} value={v} onSave={(nv) => onEditField(k, nv)} {...(recheck?.fields.includes(k) ? { recheck: true } : {})} {...(k === "Value" && editValueKey ? { focusKey: editValueKey } : {})} />
                  ) : (
                    v || "—"
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {(hiddenFields > 0 || kicadFields) && (
            <button className="link info-line" onClick={() => setKicadFields((k) => !k)} title="KiCad's own fields (ki_fp_filters, ki_keywords…): footprint filters and search words from the library">
              {kicadFields ? "Hide KiCad's own fields" : `Show KiCad's own fields (${hiddenFields})`}
            </button>
          )}
          {onShowSource && (
            <div className="src-buttons">
              <span>Show in source:</span>
              <button onClick={() => onShowSource("kicad")}>KiCad file</button>
              <button onClick={() => onShowSource("zhinu")}>Zhinü JSON</button>
            </div>
          )}
        </section>
      )}
      {open.has("pins") && info.pins.length > 0 && (
        <table>
          <thead><tr><th>Pin</th><th>Name</th><th>Net</th></tr></thead>
          <tbody>
            {info.pins.map((p) => (
              <tr key={p.pin}><td>{p.pin}</td><td>{p.name}</td><td>{p.net}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {fpRow?.footprint && fpRow.issues.length > 0 && (
        <div className="fp-check info-line">
          {fpRow.issues.map((x) => <div key={x.kind} className={x.severity === "error" ? "fp-error" : "fp-warn"}>{x.message}</div>)}
        </div>
      )}
      {fpOpen && fpPart && client && createPortal(<FootprintChooser client={client} project={project} part={fpPart} onClose={() => setFpOpen(false)} />, document.body)}
      {modelOpen && partId && <SimPartModel symbol={partId} />}
      {systemOpen && systemSubject && <SystemInspector subject={systemSubject} />}
      {footer.some(Boolean) && <div className="info-line info-footer">{dotted(footer)}</div>}
    </aside>
  );
}
