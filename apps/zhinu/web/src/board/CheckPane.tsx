/**
 * The board view's Check pane (D0266, layout mockup v2): DRC + LVS findings of the open design, grouped by
 * rule, each with its rule and where the rule came from; click one to zoom to it on the board; waive it
 * with a reason (a person's waiver is kept; an agent's shows as proposed with Keep / Drop, D0041).
 * Everything here is one session method (layout.drc.*, D0004); agents do the same with run_drc and friends.
 *
 * Keys while the pane has focus (data-own-keys): Ctrl+Alt+C check (the schematic's ERC key: same idea),
 * N / Shift+N next / previous finding, Ctrl+Alt+W waive the selected one, Esc close the waive box.
 * Markers: every finding's box on the board (errors in --bad, warnings in --warn, waived dashed and
 * muted), the selected one thicker, through the board viewer's overlay API (D0066).
 *
 * In the layout editor it's a card on the board (e6 / e7, D0492: the side panel holds layers only), shown when asked
 * for: the layout window's Checks (`showLayoutChecks`, batch 34 w1), the "Show / hide checks" command, or the check key.
 * The layout review against the knowledge is a folded section of it (rules-review.tsx).
 */
import { boardFromLayout, gf180RuleBreakers } from "@zhinu/board";
import type { DrcRunResult, SessionClient } from "@zhinu/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type BoardViewer } from "./api.ts";
import type { ViewHandle } from "./Board2D.tsx";
import { showDesignBoardAgain } from "./design-board.ts";

/** Show the Checks card in the layout windows on a cell (the layout window's Checks, e7, D0492; Q0029). */
export const showLayoutChecks = (designId?: string) => window.dispatchEvent(new CustomEvent("zhinu-layout-checks", { detail: { designId } }));

/** The board view's title while it shows the GF180 rule-breaker cell (IC check in the browser). */
export const GF180_SAMPLE_TITLE = "GF180 rule-breaker cell (drc_demo)";

/** Show the GF180MCU cell made to break each rule, in this board view (the IC side of the same engine). */
export function showGf180Sample(viewer: BoardViewer) {
  viewer.openBoard(boardFromLayout(gf180RuleBreakers()), { from: "example", title: GF180_SAMPLE_TITLE });
}

type Finding = DrcRunResult["report"]["findings"][number];

/** Words for KiCad's type names (and ours), for group headers. */
export const CHECK_WORDS: Record<string, string> = {
  clearance: "Clearance", shorting_items: "Shorts", track_width: "Track width", annular_width: "Annular ring", drill_out_of_range: "Hole size",
  via_diameter: "Via size", hole_clearance: "Hole clearance", hole_to_hole: "Hole to hole", copper_edge_clearance: "Copper to edge",
  silk_edge_clearance: "Silk to edge", courtyards_overlap: "Courtyards overlap", silk_over_copper: "Silk on pads", unconnected_items: "Unconnected",
  track_dangling: "Dangling tracks", via_dangling: "Dangling vias", length_out_of_range: "Net length", width: "Width", spacing: "Space",
  enclosure: "Enclosure", area: "Area", lvs_open: "LVS: open nets", lvs_short: "LVS: shorts", missing_footprint: "LVS: parts missing",
  extra_footprint: "LVS: extra parts", net_conflict: "LVS: net names",
  acid_trap: "Acid traps", track_end_off_pad: "Track ends off pad centre", track_pad_overlap: "Track ends grazing pads", copper_sliver: "Copper slivers",
};

/** For find-a-command and the key strip (layout-place's registry), when it's there. */
export const CHECK_COMMANDS = [
  { id: "check.run", title: "Check the layout (DRC + LVS)", words: ["drc", "lvs", "check", "rules", "design rule check"], key: "Ctrl+Alt+C" },
  { id: "check.next", title: "Next finding", words: ["next", "finding", "error"], key: "N" },
  { id: "check.prev", title: "Previous finding", words: ["previous", "finding"], key: "Shift+N" },
  { id: "check.waive", title: "Waive the finding…", words: ["waive", "accept", "ignore", "exception"], key: "Ctrl+Alt+W" },
];

const nmToMm = (v: number) => v / 1e6;

function cssVar(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

export function CheckSection({ client, designId, viewer, view, canEdit, sample, children, onClose }: { client: SessionClient; designId?: string; viewer: BoardViewer; view: React.RefObject<ViewHandle | null>; canEdit: boolean; /** The board view shows the GF180 sample cell: check that. */ sample?: boolean; /** More sections in the same pane (the Fab files section, D0275). */ children?: React.ReactNode; /** A card on the layout editor's board (e7, D0492): its ×. */ onClose?: () => void }) {
  const [run, setRun] = useState<DrcRunResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [sel, setSel] = useState<string>();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [waiving, setWaiving] = useState<string>();
  const [reason, setReason] = useState("");
  const [showWaived, setShowWaived] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  const load = useCallback(() => (sample ? Promise.resolve() : client.call("layout.drc.get", {}).then(setRun, () => {})), [client, sample]);
  useEffect(() => {
    setRun(null);
    setSel(undefined);
    void load();
    if (sample) return;
    return client.on("drc", (e) => e.designId === designId && void load());
  }, [client, designId, load, sample]);

  const check = useCallback(async () => {
    setBusy(true);
    setError(undefined);
    try {
      const r = await client.call("layout.drc.run", sample ? { sample: "gf180" } : {});
      setRun(r);
      setOpen(new Set(Object.keys(r.report.counts).slice(0, 3)));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [client, sample]);

  // A sample run (the GF180 cell) isn't this board: its findings aren't drawn on it.
  const onBoard = !!run && (run.from === "sample") === !!sample;
  const findings = useMemo(() => (run?.report.findings ?? []).filter((f) => showWaived || f.waived?.status !== "kept"), [run, showWaived]);
  const groups = useMemo(() => {
    const m = new Map<string, Finding[]>();
    for (const f of findings) (m.get(f.check) ?? m.set(f.check, []).get(f.check)!).push(f);
    return [...m].sort((a, b) => sevRank(a[1]) - sevRank(b[1]) || a[0].localeCompare(b[0]));
  }, [findings]);
  const flat = useMemo(() => groups.flatMap(([, l]) => l), [groups]);
  const selected = flat.find((f) => f.id === sel);

  // Markers on the board.
  useEffect(() => {
    if (!onBoard || !findings.length) return;
    const bad = cssVar("--bad", "#e5484d"), warn = cssVar("--warn", "#d9822b"), muted = cssVar("--muted", "#888");
    return viewer.addOverlay((ctx, v) => {
      if (v.mode !== "2d") return;
      for (const f of findings) {
        const a = v.project({ x: nmToMm(f.box.x0), y: nmToMm(f.box.y0) }), b = v.project({ x: nmToMm(f.box.x1), y: nmToMm(f.box.y1) });
        if (!a || !b) continue;
        const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.max(6, Math.abs(b.x - a.x)), h = Math.max(6, Math.abs(b.y - a.y));
        ctx.save();
        ctx.strokeStyle = f.waived ? muted : f.severity === "error" ? bad : warn;
        ctx.lineWidth = f.id === sel ? 3 : 1.5;
        if (f.waived) ctx.setLineDash([4, 3]);
        ctx.strokeRect(x, y, w, h);
        if (f.id === sel) {
          ctx.fillStyle = ctx.strokeStyle;
          ctx.font = "600 11px system-ui, sans-serif";
          ctx.fillText(CHECK_WORDS[f.check] ?? f.check, x, y - 4);
        }
        ctx.restore();
      }
    });
  }, [viewer, findings, sel, onBoard]);

  /** Go to a finding: the person's click (Q0044: picking a finding marks it where it is; only Go to moves the view). */
  const goTo = useCallback((f: Finding) => {
    if (!onBoard) return;
    const pts = [{ x: nmToMm(f.box.x0), y: nmToMm(f.box.y0) }, { x: nmToMm(f.box.x1), y: nmToMm(f.box.y1) }];
    const size = Math.max(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
    const span = Math.max(size * 4, run?.unit === "µm" ? 0.002 : 3);
    // The pane covers the right of the view: frame a box reaching right of the finding, so it lands left of centre.
    view.current?.frame([...pts, { x: pts[1]!.x + span * 0.8, y: (pts[0]!.y + pts[1]!.y) / 2 }], span);
  }, [onBoard, view, run]);
  /** Pick a finding: selected, its box drawn bold, its pads highlighted where they are; the view stays (Q0044). */
  const focus = useCallback((f: Finding) => {
    setSel(f.id);
    setOpen((o) => new Set(o).add(f.check));
    if (!onBoard) return;
    const pads = f.items.map((i) => /^pad (\S+?)\.(\S+?)#/.exec(i.id)).filter((m): m is RegExpExecArray => !!m).map((m) => `${m[1]}.${m[2]}`);
    viewer.highlight(pads);
  }, [onBoard, viewer]);

  const step = (d: 1 | -1) => {
    if (!flat.length) return;
    const i = flat.findIndex((f) => f.id === sel);
    focus(flat[(i + d + flat.length) % flat.length]!);
  };

  const waive = async (id: string) => {
    if (!reason.trim()) return;
    try {
      await client.call("layout.drc.waive", { finding: id, reason: reason.trim() });
      setWaiving(undefined);
      setReason("");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const act = (p: Promise<unknown>) => p.catch((e: Error) => setError(e.message));

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === "INPUT") {
      if (e.key === "Escape") setWaiving(undefined);
      return;
    }
    const k = e.key.toLowerCase();
    if (e.ctrlKey && e.altKey && k === "c") void check();
    else if (e.ctrlKey && e.altKey && k === "w" && selected && canEdit) setWaiving(selected.id);
    else if (!e.ctrlKey && !e.altKey && k === "n") step(e.shiftKey ? -1 : 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const r = run?.report;
  const lvsOk = run?.lvs && !run.lvs.nets.open && !run.lvs.nets.shorted && !run.lvs.parts.missing && !run.lvs.parts.extra;
  const len = (v: number) => (run?.unit === "µm" ? `${+(v / 1000).toFixed(3)} µm` : `${+(v / 1e6).toFixed(3)} mm`);

  return (
    <div className={`check-pane info${onClose ? " layout-checks" : ""}`} ref={root} data-own-keys tabIndex={-1} onKeyDown={onKey} aria-label="Checks">
      {onClose && <button className="close" onClick={onClose} aria-label="Close checks" title="Close (the findings stay; Show / hide checks, or Checks on the layout window's bar, brings it back)">×</button>}
      <h3>
        Checks
        {r && r.errors > 0 && <span className="badge bad" title="errors">{r.errors}</span>}
        {r && r.warnings > 0 && <span className="badge warn" title="warnings">{r.warnings}</span>}
        {r && !r.errors && !r.warnings && <span className="badge good">clean</span>}
        {run?.lvs && <span className={`badge ${lvsOk ? "good" : "bad"}`} title={run.lvs.summary}>{lvsOk ? "LVS ✓" : "LVS ✗"}</span>}
        <button className="mini" onClick={() => void check()} disabled={busy} title="Check the layout: DRC and LVS (Ctrl+Alt+C)">{busy ? "Checking…" : run ? "Check again" : "Check"} <kbd>Ctrl Alt C</kbd></button>
      </h3>
      {error && <div className="why bad-text" role="alert">{error}</div>}
      {sample && <div className="why">The GF180MCU cell made to break one rule per structure (µm). <button className="link" onClick={() => designId ? void showDesignBoardAgain(client, designId) : viewer.closeBoard()}>{designId ? "Back to the cell's layout" : "Close it"}</button></div>}
      {!sample && <div className="why"><button className="link" onClick={() => showGf180Sample(viewer)} title="The same engine on an IC cell: GF180MCU Metal1 / Via1 / Metal2 rules from the PDK's deck">Try it on a GF180 cell</button></div>}
      {!run && !busy && <div className="why">Not checked yet. Ctrl+Alt+C checks clearances, widths, holes, edges, courtyards, connections and LVS against the schematic, with the rules from the technology, the KiCad project and the cell's knowledge.</div>}
      {run && (
        <div className="why">
          {run.from === "sample" ? "The GF180 sample cell (not this board)" : run.from === "layout" ? "The cell's layout" : run.files.join(", ")} · {r!.ms} ms · by {run.by}
          {r!.waived ? <> · <button className="link" onClick={() => setShowWaived(!showWaived)}>{showWaived ? "hide" : "show"} {r!.waived} waived</button></> : null}
          {r!.findings.length === 0 && " · nothing found"}
        </div>
      )}
      {run?.lvs && <div className="why">{run.lvs.summary}</div>}
      {groups.map(([check, list]) => (
        <div key={check} className="check-group">
          <button className="check-group-head" aria-expanded={open.has(check)} onClick={() => setOpen((o) => { const n = new Set(o); if (n.has(check)) n.delete(check); else n.add(check); return n; })}>
            <span className={`dot ${list[0]!.severity}`} aria-hidden="true" />
            {CHECK_WORDS[check] ?? check} <span className="badge">{list.length}</span>
          </button>
          {open.has(check) && list.slice(0, 200).map((f) => (
            <div key={f.id}>
              <div className={`row${f.id === sel ? " sel" : ""}${f.waived ? " waived" : ""}`} role="button" tabIndex={0} onClick={() => focus(f)} onKeyDown={(e) => e.key === "Enter" && focus(f)} title={f.message}>
                <span className="g">{short(f, len)}</span>
                {f.waived && <span className={`badge ${f.waived.status === "proposed" ? "warn" : ""}`}>{f.waived.status === "proposed" ? "waive proposed" : "waived"}</span>}
              </div>
              {f.id === sel && (
                <div className="why">
                  <div>{f.message}{onBoard && <> <button className="mini" onClick={() => goTo(f)} title="Move the view to this finding (picking it leaves the view where it is)">Go to</button></>}</div>
                  {f.rule && <div>Rule <b>{f.rule.id}</b>: {f.rule.why}. <i>From {f.rule.source}.</i></div>}
                  {f.rule?.facts?.map((x) => <div key={x.uuid}>Knowledge: {x.text}</div>)}
                  {f.waived && <div>Waived by {f.waived.by} ({f.waived.origin === "ai" ? "AI" : "person"}, {f.waived.status}): {f.waived.reason}</div>}
                  {canEdit && !sample && f.waived?.status === "proposed" && (
                    <div className="check-actions">
                      <button className="mini" onClick={() => void act(client.call("layout.drc.keepWaiver", { finding: f.id }))} title="Keep the agent's waiver">Keep</button>
                      <button className="mini" onClick={() => void act(client.call("layout.drc.unwaive", { finding: f.id }))} title="Drop the agent's waiver">Drop</button>
                    </div>
                  )}
                  {canEdit && !sample && f.waived?.status === "kept" && <button className="mini" onClick={() => void act(client.call("layout.drc.unwaive", { finding: f.id }))}>Take back the waiver</button>}
                  {canEdit && !sample && !f.waived && waiving !== f.id && <button className="mini" onClick={() => setWaiving(f.id)} title="Accept this one on purpose, with a reason (Ctrl+Alt+W)">Waive…</button>}
                  {waiving === f.id && (
                    <form className="check-actions" onSubmit={(e) => { e.preventDefault(); void waive(f.id); }}>
                      <input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why this is fine (kept with your name)" aria-label="Reason for the waiver" />
                      <button className="mini" type="submit" disabled={!reason.trim()}>Waive</button>
                    </form>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      ))}
      {run && <div className="why">Not checked yet: {r!.notChecked.join("; ")}.</div>}
      <div className="why">Keys here: N / Shift+N next / previous, Ctrl+Alt+W waive.</div>
      {children}
    </div>
  );
}

const sevRank = (l: Finding[]) => (l.some((f) => f.severity === "error") ? 0 : 1);

/** The row text: the numbers first ("0.15 < 0.20 mm"), then what. */
function short(f: Finding, len: (v: number) => string): string {
  const what = f.items.slice(0, 2).map((i) => i.label.replace(/ on [A-Za-z0-9._]+$/, "")).join(" ↔ ");
  if (f.actual !== undefined && f.required !== undefined && f.check !== "area" && f.actual < f.required) return `${len(f.actual)} < ${len(f.required)} · ${what}`;
  if (f.check.endsWith("edge_clearance") && f.actual === 0) return `crosses the edge · ${what}`;
  return f.message.length > 90 ? `${f.message.slice(0, 88)}…` : f.message;
}
