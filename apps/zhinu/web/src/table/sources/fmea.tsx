/**
 * The fault library as a table source (D0117, D0141): one page of the FMEA
 * table (a big board has 10k+ rows), sorted and filtered on the server;
 * selecting a row highlights its parts and nets on the schematic (session
 * overlays, through the command API) and selects them. Row actions: Ask
 * (the chat explains the row; with no model the plain explanation opens in
 * place, D0009, batch 3 item 14; the main way in, batch 5 item 3), Mark
 * verified (people only, D0016) and Dispute. A row's ▸ shows only what its
 * columns don't (batch 5 item 1), with what was solved and a quiet link to
 * the ngspice deck (D0182, batch 5 item 2); in a narrow table, the whole row
 * in words. Used in the Faults panel and as its own tab in the table viewer.
 */
import { askAboutFmeaLine, type DiagnosisContext, explainFmeaLine, fmeaLineDetails, type FaultReport, type FaultStaleness, faultRule, type FmeaLine, fmeaTableOf, refIndex } from "@zhinu/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { askInChat } from "../../chat-queue.ts";
import { useZhinu } from "../../context.tsx";
import { can } from "../../role.ts";
import { download, type Sort, TableView, toast } from "../TableView.tsx";

const GROUP = "faults:selection";
const SERVER_SORT: Record<string, "rpn" | "severity" | "id"> = { RPN: "rpn", S: "severity", Row: "id" };

/** The FMEA page and its query, shared by the Faults panel and the viewer's FMEA tab. */
export function useFmea() {
  const z = useZhinu();
  const client = z.src.client;
  const [report, setReport] = useState<FaultReport>();
  const [stale, setStale] = useState<FaultStaleness>();
  const [none, setNone] = useState(false);
  const [error, setError] = useState<string>();
  const [context, setContext] = useState<DiagnosisContext>("bringup");
  const [sort, setSort] = useState<{ sort: "rpn" | "severity" | "id"; dir?: "asc" | "desc" }>({ sort: "rpn" });
  const [filter, setFilter] = useState("");
  const [gapsOnly, setGapsOnly] = useState(false);
  const [limit, setLimit] = useState(200);
  // Big parts' pin-pair groups opened by the person (D0198); the rest show one line each.
  const [open, setOpen] = useState<string[]>([]);
  const togglePairs = (group: string) => setOpen((o) => (o.includes(group) ? o.filter((g) => g !== group) : [...o, group]));
  const [total, setTotal] = useState(0);
  const hasDesign = !!z.project;

  const refresh = useCallback(() => {
    if (!client || !hasDesign) return;
    client.call("faults.report", { context, stale: false, table: { ...sort, filter, gapsOnly, limit, ...(open.length ? { open } : {}) } }).then((r) => {
      setReport(r.report);
      setTotal(r.tableTotal ?? 0);
      setNone(!r.report);
      setError(undefined);
    }, (e: Error) => setError(e.message));
  }, [client, hasDesign, context, sort, filter, gapsOnly, limit, open]);
  useEffect(() => {
    const t = setTimeout(refresh, 200);
    return () => clearTimeout(t);
  }, [refresh]);
  // Staleness after edits, debounced (cheap on the server: cached per design state).
  const checkStale = useCallback(() => {
    if (!client || !hasDesign) return;
    client.call("faults.stale", {}).then((r) => setStale(r.stale), () => undefined);
  }, [client, hasDesign]);
  useEffect(() => {
    const t = setTimeout(checkStale, 1000);
    return () => clearTimeout(t);
  }, [checkStale, z.project]);
  useEffect(() => {
    if (!client) return;
    return client.on("faults", () => (refresh(), checkStale()));
  }, [client, refresh, checkStale]);

  const exportCsv = () => {
    if (!client || !report) return;
    client.call("faults.report", { context, csv: true }).then((r) => {
      download(`${report.design} FMEA.csv`, r.csv ?? "");
      toast(`FMEA downloaded (${report.design} FMEA.csv)`);
    }, (e: Error) => toast(e.message));
  };
  return { report, stale, none, error, context, setContext, sort, setSort, filter, setFilter, gapsOnly, setGapsOnly, limit, setLimit, total, refresh, exportCsv, open, togglePairs };
}
export type Fmea = ReturnType<typeof useFmea>;

type Client = NonNullable<ReturnType<typeof useZhinu>["src"]["client"]>;

/** Whether the chat has a model to ask (as Simulate's notes, D0158); undefined until known. Checked again when the window gets focus. */
export function useModelChosen(client: Client | undefined) {
  const [has, setHas] = useState<boolean>();
  const check = useCallback(
    () => (client ? client.call("chat.status", {}).then((s) => !!s.config.model || s.config.provider !== "openai-compatible", () => false) : Promise.resolve(false)),
    [client],
  );
  useEffect(() => {
    let live = true;
    const run = () => void check().then((m) => live && setHas(m));
    run();
    window.addEventListener("focus", run);
    return () => {
      live = false;
      window.removeEventListener("focus", run);
    };
  }, [check]);
  /** Send a question to the chat if there is a model; false when there isn't (show the explanation instead). */
  const ask = async (question: string) => {
    const m = has ?? (await check());
    setHas(m);
    if (m) askInChat(question);
    return m;
  };
  return { has, ask };
}

/** A row's block in its circuit file: 0-based first and last line. */
const blockOf = (text: string, line?: number): [number, number] => {
  const lines = text.split("\n");
  const from = (line ?? 1) - 1;
  const next = lines.findIndex((l, i) => i > from && (/^\* ==== row /.test(l) || (l === "*" && lines[i + 1] === ".control")));
  return [from, (next < 0 ? lines.length : next) - 1];
};

/**
 * Open a fault row's circuit file at its block (D0182), the block highlighted. A design without a folder
 * yet (a fixture before its first change) has the file only in the session: `inline` gets its block instead.
 */
export function showFaultCircuit(client: Client, openFile: ReturnType<typeof useZhinu>["openFile"], row: string, inline?: (text: string) => void) {
  client.call("faults.circuit", { row }).then((c) => {
    const [from, to] = blockOf(c.text, c.line);
    if (c.saved) return openFile(`disk:design:${c.file}`, from, "tab", [from, to]);
    if (inline) return inline(c.text.split("\n").slice(from, to + 1).join("\n"));
    toast(`${c.file} isn't saved yet: the cell has no folder (it gets one on its first change)`);
  }, (e: Error) => toast(e.message));
}

/** The columns whose words the full explanation repeats: when one of them can't be seen, the details say the whole row. */
const REPEATED = ["S", "O", "D", "RPN", "Effect", "Caught by"];

/**
 * Whether the row's details sit where the row's columns can't be seen (the narrow Faults side panel, or
 * columns turned off): they then say the whole row in words (batch 5 item 1). A column counts as seen when
 * its header starts inside the table's box (scrolled to the left). FITTED: a box under 360 px is narrow anyway.
 */
export function columnsCutOff(box: HTMLElement): boolean {
  if (box.clientWidth < 360) return true;
  const heads = [...box.querySelectorAll<HTMLElement>("thead th")];
  return REPEATED.some((label) => {
    const th = heads.find((h) => (h.querySelector("button")?.textContent ?? "").replace(/[▲▼]/g, "").trim() === label);
    return !th || th.offsetLeft >= box.clientWidth;
  });
}

function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  const [width, setWidth] = useState<number>();
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const box = el?.closest<HTMLElement>(".table-scroll");
    if (!box) return;
    const check = () => (setNarrow(columnsCutOff(box)), setWidth(box.clientWidth));
    check();
    const ro = new ResizeObserver(check);
    ro.observe(box);
    const head = box.querySelector("thead");
    if (head) ro.observe(head);
    return () => ro.disconnect();
  }, [el]);
  return { narrow, width, ref: setEl };
}

/**
 * A row's details (▾): only what the row's columns don't show (batch 5 item 1, Ben 2026-11-23: "this
 * dropdown is redundant, just saying stuff already in that row"): the measured predictions, where the failure
 * mode comes from (FITTED), what was solved in a few lines with a quiet link to the ngspice deck (item 2,
 * Ben's choice "Summary + quiet link"), and Ask (item 3). In a narrow table, or after Ask with no model
 * (D0009), the whole row in words.
 */
function Explanation({ line, client, openFile, full, ask, model }: { line: FmeaLine; client?: Client; openFile: ReturnType<typeof useZhinu>["openFile"]; full?: boolean; ask(): void; model?: boolean }) {
  const [text, setText] = useState<string>();
  const { narrow, width, ref } = useNarrow();
  const whole = full || narrow;
  return (
    <div className="fmea-explain" ref={ref} aria-label={`${line.id}: explanation`} style={width ? { maxWidth: Math.max(200, width - 60) } : undefined}>
      {full && model === false && <p className="muted">Ask needs a chat model (choose one in the chat's settings); here is the row in plain words.</p>}
      {whole ? explainFmeaLine(line).map((t, i) => <p key={i}>{t}</p>) : fmeaLineDetails(line).map((d) => <p key={d.label}><span className="muted">{d.label}:</span> {d.text}</p>)}
      {line.circuit && (
        <div className="fmea-solved" aria-label={`${line.id}: what was solved`}>
          {!whole && line.circuit.summary?.map((t, i) => <p key={i}>{t}</p>)}
          {!line.circuit.summary?.length && <p className="muted">Solved for DC; Regenerate all to get a summary of it here.</p>}
          {client && <p><button className="quiet-link" onClick={() => showFaultCircuit(client, openFile, line.id, setText)} aria-label={`${line.id}: ngspice deck`} title={`Open ${line.circuit.file} at this row's sections; it runs in ngspice`}>ngspice deck ↗</button></p>}
        </div>
      )}
      {text && <><p className="muted">Not saved yet (the cell has no folder until its first change); the row's circuit:</p><pre className="fmea-circuit" aria-label={`${line.id}: circuit`}>{text}</pre></>}
      {model !== false && <p><button className="primary" onClick={ask} title="Ask the chat about this row: it gets the row, what was solved and the deck">Ask about {line.id}</button></p>}
    </div>
  );
}

/** The FMEA table in the viewer: picked row highlighted on the schematic, Ask, Show circuit, verify / dispute. */
export function FmeaTableView({ fm, embedded, picked, onPick }: { fm: Fmea; embedded?: boolean; picked?: string; onPick?(line: FmeaLine | undefined): void }) {
  const z = useZhinu();
  const client = z.src.client;
  const refs = useMemo(() => (z.project ? refIndex(z.project) : new Map()), [z.project]);
  const lines = fm.report?.table ?? [];
  const table = useMemo(() => fmeaTableOf(lines, refs), [lines, refs]);
  const byId = useMemo(() => new Map(lines.map((l) => [l.id, l])), [lines]);
  const [mine, setMine] = useState<string>();
  const cur = picked ?? mine;
  const model = useModelChosen(client);
  const [openRow, setOpenRow] = useState<{ id: string; key: number; full?: boolean }>();
  /** Ask the chat about a row; with no model, the row opens with its whole explanation (D0009). */
  const ask = (l: FmeaLine) => void model.ask(askAboutFmeaLine(l)).then((sent) => !sent && setOpenRow({ id: l.id, key: Date.now(), full: true }));
  const show = (line: FmeaLine | undefined) => {
    setMine(line?.id);
    onPick?.(line);
    if (client) highlightFault(client, refs, line);
  };
  const check = (id: string, level: "verified" | "disputed") => {
    if (!client) return;
    const note = level === "disputed" ? window.prompt(`Why is ${id} wrong?`) ?? "" : undefined;
    if (level === "disputed" && !note?.trim()) return;
    client.call("faults.verify", { row: id, level, ...(note ? { note } : {}) }).then(() => toast(`${id} marked ${level}`), (e: Error) => toast(e.message));
  };
  return (
    <TableView
      table={table}
      embedded={embedded}
      label="FMEA table"
      prefsKey="fmea"
      selected={cur ? [cur] : []}
      onSelect={(ids) => show(ids[0] === cur && ids.length === 1 ? undefined : byId.get(ids[0]!))}
      serverFilter={fm.setFilter}
      serverSort={(s?: Sort) => {
        const k = s && SERVER_SORT[s.key];
        fm.setSort(k ? { sort: k, dir: s!.dir } : { sort: "rpn" });
        return !!k;
      }}
      total={fm.total}
      onMore={() => fm.setLimit(fm.limit + 200)}
      onExport={fm.exportCsv}
      canAct={(a) => (a.id === "verify" && client && !can(client, "review_verify") ? "Only people with the right to review can verify" : true)}
      onAction={(a, r) => {
        const l = byId.get(r.id);
        if (a.id === "pairs") return void (l?.pairs && fm.togglePairs(l.pairs.group));
        check(r.id, a.id === "verify" ? "verified" : "disputed");
      }}
      detail={(r) => {
        const l = byId.get(r.id);
        return l ? <Explanation line={l} {...(client ? { client } : {})} openFile={z.openFile} full={!!openRow?.full && openRow.id === l.id} ask={() => ask(l)} {...(model.has !== undefined ? { model: model.has } : {})} /> : undefined;
      }}
      hasDetail={(r) => {
        const l = byId.get(r.id);
        return !!l && (!!l.circuit || fmeaLineDetails(l).length > 0);
      }}
      openRow={openRow}
      cell={(r, c) => {
        if (c.key === "Row") {
          const l = byId.get(r.id);
          // Ask stands out, next to the id, always in view (batch 5 item 3).
          return <span className="fmea-row-id">{r.cells["Row"]}{l && <button className="primary fmea-ask" onClick={(e) => (e.stopPropagation(), ask(l))} title={model.has === false ? "Ask needs a chat model (choose one in the chat's settings): with none, the row's explanation opens here" : "Ask the chat to explain this row: what fails, what you'd see, why these scores, what was solved"}>Ask</button>}</span>;
        }
        if (c.key === "Caught by" && r.cells[c.key] === "none") return <span className="tag bad">none</span>;
        if (c.key === "S" && Number(r.cells["S"]) >= 8) return <strong className="bad">{r.cells["S"]}</strong>;
        if (c.key === "From") {
          const l = byId.get(r.id);
          const main = l?.rules[0] ? faultRule(l.rules[0]) : undefined;
          return <span className="muted" title={main ? `${main.text}${l!.circuit ? ` Circuit: ${l!.circuit.file}` : ""}` : undefined}>{r.cells["From"]}</span>;
        }
        return undefined;
      }}
      empty={<p className="muted">{fm.none ? "No fault library for this cell yet." : fm.filter ? "No row matches." : "No rows."}</p>}
    />
  );
}

/** Highlight a fault row's parts and nets (this person's session overlays). */
export function highlightFault(client: Client, refs: Map<string, { uuid: string; path: string }>, line: Pick<FmeaLine, "id" | "ref" | "refs" | "nets"> | undefined) {
  const cmds: { type: string; args: unknown }[] = [{ type: "overlay.clear", args: { group: GROUP, mine: true } }];
  if (line) {
    for (const r of line.refs) {
      const a = refs.get(r);
      if (a) cmds.push({ type: "overlay.add", args: { kind: "highlight", anchor: { type: "symbol", id: a.uuid, path: a.path }, group: GROUP, ...(r === line.ref ? { text: line.id } : {}) } });
    }
    for (const n of line.nets.slice(0, 12)) cmds.push({ type: "overlay.add", args: { kind: "highlight", anchor: { type: "net", name: n }, group: GROUP } });
  }
  client.call("dispatch", { commands: cmds as never, why: line ? `show fault ${line.id}` : "clear fault highlight" }).catch((e: Error) => toast(e.message));
}

/** The viewer's FMEA tab: the same table, with priors and gaps. */
export function FmeaSource() {
  const z = useZhinu();
  const fm = useFmea();
  if (!z.src.client) return <div className="wb-message">The fault library needs the Qixi server.</div>;
  if (!z.project) return <div className="wb-message">Open a cell first.</div>;
  if (fm.none) return <div className="wb-message">No fault library for this cell yet: generate it in the Faults panel.</div>;
  return (
    <div className="wb faults-table">
      <div className="wb-bar">
        <label className="muted">Priors{" "}
          <select value={fm.context} onChange={(e) => fm.setContext(e.target.value as DiagnosisContext)} aria-label="Context">
            <option value="bringup">Bring-up</option>
            <option value="production">Production</option>
            <option value="field">Field</option>
          </select>
        </label>
        <button className={`chip${fm.gapsOnly ? " on" : ""}`} aria-pressed={fm.gapsOnly} onClick={() => fm.setGapsOnly(!fm.gapsOnly)} title="Only the rows no test or step catches">Coverage gaps{fm.report ? ` (${fm.report.summary.gaps})` : ""}</button>
        {(fm.stale?.staleRows.length ?? 0) > 0 && <span className="tag warn">{fm.stale!.staleRows.length} rows stale: Update in the Faults panel</span>}
        {fm.error && <span className="error-text">{fm.error}</span>}
        <span className="muted">Numbers are FITTED estimates; nobody has verified them.</span>
      </div>
      <div className="tv-page" style={{ position: "relative", flex: 1, minHeight: 0 }}>
        <FmeaTableView fm={fm} />
      </div>
    </div>
  );
}
