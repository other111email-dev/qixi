/**
 * Layout settings… (e7, D0492): one form for what is set once per layout, the backup for people who don't ask
 * the chat (AI first, D0352). Ben, 2026-12-07: "users aren't going to be constantly changing stackup. usually it's
 * set once and unchanged, unless you hit a wall. Maybe for backup user gui, have a stackup form…".
 *
 * Opened from the Workspace tree (the Layout row → Layout settings…), find-a-command and the technology name in
 * the layer panel's header, all through `openLayoutSettings()`. It holds:
 * - Technology: the workspace's technologies (D0410–D0413, D0449); Review / copy / import from KiCad are links to
 *   what already does them (the technology file in Files, `layout.technology.save`, the chat), not rebuilt here.
 * - Stackup: the copper layer count (`layout.setTechnology { layers }`), confirmed; going down is refused while
 *   inner layers have copper (the server says what's there).
 * - Board settings the rules use (`layout.settings.set`), and the rules read from knowledge with their facts and
 *   provenance (moved here from the side panel's rules pane, D0260's rules-review).
 * Every change goes through the existing commands, which agents also call (`set_layout_technology`,
 * `set_layout_settings`): the form adds no new way to change the document (hard rule 3, D0004).
 * Read only in view only, and for a role that can't edit: controls disabled, with a line saying why.
 * An IC layout's technology is its PDK with a fixed stack: that part is read only.
 */
import { type CommandCall, deriveLayoutRules, type LayoutRule, type LayoutSettings as Settings, layoutSettings, type Subject, type TechnologySummary } from "@zhinu/core";
import { useEffect, useMemo, useState } from "react";
import { askInChat } from "../../ask-about.tsx";
import { runInChat } from "../../chat-queue.ts";
import { useZhinu } from "../../context.tsx";
import { inspected } from "../../inspect.ts";
import { can } from "../../role.ts";

/** Open the form (from the tree, a command or the layer header); `viewOnly`: it opens read only (e3's View only). */
export const openLayoutSettings = (viewOnly = false) => window.dispatchEvent(new CustomEvent("zhinu-layout-settings", { detail: { viewOnly } }));

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

const KIND: Record<LayoutRule["kind"], string> = { current: "Current", voltage: "Voltage", spacing: "Spacing", pair: "Diff pair", impedance: "Impedance", length: "Length" };
const SETTINGS: { key: keyof Settings; label: string; unit?: string; step?: number; int?: boolean; fromTech?: boolean }[] = [
  // The layer count is the board technology's (D0322): changed with the Stackup above, not here.
  { key: "layers", label: "Copper layers", int: true, fromTech: true },
  { key: "copperOz", label: "Outer copper", unit: "oz", step: 0.5 },
  { key: "tempRise", label: "Temperature rise", unit: "°C", step: 5 },
  { key: "dielectric", label: "Dielectric to plane", unit: "mm", step: 0.01 },
  { key: "er", label: "εr", step: 0.1 },
  { key: "minTrack", label: "Smallest track", unit: "mm", step: 0.05 },
  { key: "minClearance", label: "Smallest clearance", unit: "mm", step: 0.05 },
];

/** Mounted once (App): listens for openLayoutSettings() and shows the form over everything. */
export function LayoutSettingsHost({ first }: { first?: { viewOnly: boolean } } = {}) {
  // `first`: the ask that loaded this chunk (App mounts it lazily on the first ask, so add-on code isn't loaded at start).
  const [open, setOpen] = useState<{ viewOnly: boolean } | undefined>(first);
  useEffect(() => {
    const on = (e: Event) => setOpen({ viewOnly: !!(e as CustomEvent<{ viewOnly?: boolean } | undefined>).detail?.viewOnly });
    window.addEventListener("zhinu-layout-settings", on);
    return () => window.removeEventListener("zhinu-layout-settings", on);
  }, []);
  return open ? <LayoutSettingsForm viewOnly={open.viewOnly} onClose={() => setOpen(undefined)} /> : null;
}

interface TechState {
  id: string;
  name: string;
  kind: string;
  copper: number;
  stackup?: string;
}

export function LayoutSettingsForm({ viewOnly, onClose }: { viewOnly: boolean; onClose(): void }) {
  const z = useZhinu();
  const client = z.src.client;
  const role = !!client && can(client, "edit_design");
  const readOnly = viewOnly || !role;
  const why = !client ? "Changing the layout needs the Qixi server." : viewOnly ? "View only: switch the layout window to editing to change these." : !role ? "Your role here can look, not change the layout." : undefined;
  const [tech, setTech] = useState<TechState>();
  const [all, setAll] = useState<TechnologySummary[]>([]);
  const [stacks, setStacks] = useState<{ id: string; name: string; kind: string; copper: number; stackup?: string }[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [rev, setRev] = useState(0);
  useEffect(() => {
    if (!client) return;
    let live = true;
    void client.call("layout.get", {}).then((s) => {
      const t = s.layout?.technology;
      if (live && t) setTech({ id: t.id, name: t.name, kind: t.kind, copper: t.layers.filter((l) => l.role === "conductor").length, ...(t.stackup?.name ? { stackup: t.stackup.name } : {}) });
    }, (e: Error) => live && setError(e.message));
    void client.call("layout.technology.list", {}).then((r) => live && setAll(r.technologies), () => undefined);
    void client.call("layout.technologies", {}).then((r) => live && setStacks(r.technologies), () => undefined);
    return () => void (live = false);
  }, [client, rev]);
  useEffect(() => {
    if (!client) return;
    return client.on("layout", () => setRev((n) => n + 1));
  }, [client]);
  const ic = tech?.kind === "ic";
  const same = all.filter((t) => t.kind === tech?.kind);
  // Copper counts this fab offers (the same fab's board with that many, D0322); 2 / 4 / 6 when the list hasn't come.
  const counts = useMemo(() => {
    const m = new Map<number, string | undefined>();
    for (const t of stacks.filter((x) => x.kind === "pcb")) if (!m.has(t.copper) || (!m.get(t.copper) && t.stackup)) m.set(t.copper, t.stackup);
    if (!m.size) for (const n of [2, 4, 6]) m.set(n, undefined);
    if (tech && !m.has(tech.copper)) m.set(tech.copper, tech.stackup);
    return [...m].sort((a, b) => a[0] - b[0]);
  }, [stacks, tech]);

  const change = async (args: { technology?: string; layers?: number }, what: string) => {
    if (!client || readOnly) return;
    if (!window.confirm(`${what}?\n\nThis changes the whole board's technology: its layers, rules and stackup. Undo brings it back.`)) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await client.call("layout.setTechnology", { ...args, why: `${what} (Layout settings)` });
      toast(r.text.split("\n")[0] ?? what);
      setRev((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const copy = (t: TechnologySummary) =>
    void client?.call("layout.technology.save", { from: t.id, why: "copied from Layout settings" }).then((r) => (toast(`A workspace copy of ${t.name}: ${r.path}`), z.openFile(`disk:workspace:${r.path}`)), (e: Error) => setError(e.message));
  const review = (t: TechnologySummary) =>
    void client?.call("layout.technology.get", { id: t.id }).then((r) => (r.path ? z.openFile(`disk:workspace:${r.path}`) : setError(`${t.name} is Zhinü's own file: Copy to the workspace to see and change it.`)), (e: Error) => setError(e.message));
  const current = all.find((t) => t.id === tech?.id);

  return (
    <div className="help-back" onClick={onClose}>
      <div className="help layout-settings" role="dialog" aria-label="Layout settings" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === "Escape" && onClose()}>
        <div className="help-head">
          <h2>Layout settings</h2>
          <button className="close" onClick={onClose} aria-label="Close">×</button>
          <p className="muted">Or ask the chat, e.g. "make it a 4-layer board".</p>
          {why && readOnly && <p className="muted" role="note" data-read-only>{why}</p>}
          {error && <p className="bad-text" role="alert">{error}</p>}
        </div>

        <section aria-label="Technology">
          <h3>Technology</h3>
          {!tech && <p className="muted">Loading…</p>}
          {tech && (
            <div className="lay-settings">
              <label>
                Made in
                <select aria-label="Technology" value={tech.id} disabled={readOnly || ic || busy || same.length < 2} onChange={(e) => void change({ technology: e.target.value }, `Technology: ${same.find((t) => t.id === e.target.value)?.name ?? e.target.value}`)}>
                  {/* A board's own technology (read from its KiCad file) isn't in the list: shown as it is. */}
                  {(same.some((t) => t.id === tech.id) ? same : [{ id: tech.id, name: tech.name } as TechnologySummary, ...same]).map((t) => <option key={t.id} value={t.id}>{t.name}{t.where === "kb" ? " (workspace)" : ""}</option>)}
                </select>
              </label>
              {ic && <span className="muted">An IC layout's technology is its PDK, with a fixed stack.</span>}
              <span className="layout-settings-links">
                {current && <button className="link" onClick={() => review(current)} title="Its rules, sources and open proposals, in the technology file (Files)">Review</button>}
                {current && current.where === "shipped" && !readOnly && <button className="link" onClick={() => copy(current)} title="A copy in the workspace's technologies/, used in place of Zhinü's (layout.technology.save)">Copy to the workspace</button>}
                {!readOnly && <button className="link" onClick={() => (askInChat([], "Make a technology from my KiCad rules (.kicad_dru / .kicad_pro): "), onClose())} title="The chat imports it (layout.technology.importKicad): give it the files">Import from KiCad…</button>}
              </span>
            </div>
          )}
        </section>

        {tech && !ic && (
          <section aria-label="Stackup">
            <h3>Stackup</h3>
            <div className="lay-settings">
              <label title="Copper layers: the board's technology (D0322). Going up adds empty inner layers; going down is refused while they have copper.">
                Copper layers
                <select aria-label="Copper layers" value={tech.copper} disabled={readOnly || busy} onChange={(e) => void change({ layers: Number(e.target.value) }, `Stackup: ${e.target.value} copper layers`)}>
                  {counts.map(([n, name]) => <option key={n} value={n}>{n} layers{name ? ` (${name})` : ""}</option>)}
                </select>
              </label>
              {tech.stackup && <span className="muted">Build: {tech.stackup}</span>}
            </div>
          </section>
        )}

        <BoardSettings readOnly={readOnly} />
        <Rules />
      </div>
    </div>
  );
}

/** The board settings the rules use (layout.settings.set), as the rules pane had them. */
function BoardSettings({ readOnly }: { readOnly: boolean }) {
  const z = useZhinu();
  const { project, src } = z;
  if (!project) return null;
  const s = layoutSettings(project);
  const run = (c: CommandCall, done: string) =>
    (src.client ? src.client.call("dispatch", { commands: c as never }) : Promise.reject(new Error("Needs the session server"))).then(() => toast(done), (e: Error) => toast(e.message));
  return (
    <section aria-label="Board settings">
      <h3>Board settings <span className="muted">used by the rules</span></h3>
      <div className="lay-settings">
        {SETTINGS.map((f) => (
          <label key={f.key}>
            {f.label}
            <input
              key={`${f.key}:${s[f.key]}`}
              type="number" step={f.step ?? 1} min={0} defaultValue={String(s[f.key])} disabled={readOnly || f.fromTech} aria-label={f.label}
              title={f.fromTech ? "From the board's technology: change it with Stackup above" : undefined}
              onBlur={(e) => {
                const v = f.int ? parseInt(e.target.value, 10) : parseFloat(e.target.value);
                if (!Number.isFinite(v) || v <= 0 || v === s[f.key]) return;
                void run({ type: "layout.settings.set", args: { [f.key]: v } } as CommandCall, `${f.label}: ${v}${f.unit ? ` ${f.unit}` : ""}.`);
              }}
            />
            {f.unit && <span className="muted">{f.unit}</span>}
            {f.fromTech && <span className="muted">from the stackup</span>}
          </label>
        ))}
        <label>
          <input type="checkbox" checked={s.coated} disabled={readOnly} onChange={(e) => void run({ type: "layout.settings.set", args: { coated: e.target.checked } } as CommandCall, e.target.checked ? "Coated board: IPC-2221 B4 spacing." : "Uncoated board: IPC-2221 B2 spacing.")} /> Coated (conformal or permanent polymer)
        </label>
      </div>
    </section>
  );
}

/** Net classes and custom rules from the cell's knowledge, each with its facts and their provenance (read only: change a rule by changing its fact). */
function Rules() {
  const z = useZhinu();
  const { project, netlist } = z;
  const set = useMemo(() => (project && netlist ? deriveLayoutRules(project, netlist) : undefined), [project, netlist]);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  if (!project || !set) return null;
  const inspect = (subject: Subject) => {
    inspected.set(subject);
    runInChat("/why");
  };
  const factSubject = (uuid: string): Subject | undefined => {
    const t = project.knowledge[uuid]?.target;
    if (!t) return undefined;
    return t.type === "pin" ? { type: "symbol", id: t.id } : t.type === "group" ? { type: "group", id: t.id } : t.type === "net" ? t : { type: "symbol", id: t.id };
  };
  const active = set.rules.filter((r) => r.active);
  const rest = set.rules.filter((r) => !r.active);
  const rule = (r: LayoutRule) => (
    <div key={r.id} className={`rv lay-rule lay-${r.kind}${r.active ? "" : " lay-inactive"}`} data-rule={r.id}>
      <div className="rv-head">
        <span className="rv-kind">{KIND[r.kind]}</span>
        {r.netclass && <code className="lay-class" title="KiCad net class (written to the .kicad_pro)">{r.netclass}</code>}
        {!r.netclass && r.active && <span className="muted" title="Written to the .kicad_dru">custom rule</span>}
        <span className={`lay-level lay-level-${r.level}`} title="The lowest verification among the facts it rests on">{r.level}</span>
        <button className="mini" onClick={() => setOpen((o) => ({ ...o, [r.id]: !o[r.id] }))} aria-expanded={!!open[r.id]}>{open[r.id] ? "Less" : "Why?"}</button>
      </div>
      <div className="rv-title">{r.summary}</div>
      {open[r.id] && <div className="lay-why">{r.why}</div>}
      {r.facts.map((f) => {
        const subj = factSubject(f.uuid);
        return (
          <div key={f.uuid} className="lay-fact">
            <span>“{f.text}”</span> <span className="muted">on {f.on} · {f.origin === "ai" ? "AI" : f.origin ?? "?"}{f.by ? ` (${f.by})` : ""} · {f.level ?? "unverified"}</span>
            {f.stale && <span className="chip chip-stale">out of date</span>}
            {subj && <button className="mini" onClick={() => inspect(subj)}>Inspect</button>}
          </div>
        );
      })}
      {r.warnings.map((w, i) => <div key={i} className="lay-warn">⚠ {w}</div>)}
    </div>
  );
  return (
    <section aria-label="Layout rules">
      <h3>Rules <span className="muted">({active.length})</span></h3>
      <p className="muted">
        From the cell's knowledge: current → track width (IPC-2221), voltage → clearance (IPC-2221 Table 6-1), differential pair groups → pair width and gap (IPC-2141), length limits. The KiCad export writes them as net classes and custom rules; change a rule by changing its fact.
      </p>
      {!set.rules.length && <p className="muted" role="status">No layout knowledge yet. Add facts like “this net carries 2 A” (expected current), “48 V” (expected voltage), or group two nets as a “differential pair” with an expected impedance.</p>}
      {active.map(rule)}
      {rest.length > 0 && (
        <details className="lay-rest">
          <summary>{rest.length} fact{rest.length > 1 ? "s" : ""} read, nothing beyond the board defaults needed</summary>
          {rest.map(rule)}
        </details>
      )}
      {set.skipped.map((k) => (
        <div key={k.fact} className="lay-warn">Skipped {project.knowledge[k.fact] ? `“${project.knowledge[k.fact]!.text}”` : `group ${project.groups[k.fact]?.name ?? ""}`}: {k.why}</div>
      ))}
    </section>
  );
}
