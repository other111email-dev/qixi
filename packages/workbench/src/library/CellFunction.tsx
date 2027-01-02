/**
 * The library view's inputs → output → card (Zhinü D0347 point 14, step 3; D0376), after the mockup
 * apps/zhinu/docs/mockups/library-cells-as-functions.html: a cell is a function, its parameters the domain.
 *
 * - **Inputs**: each typed parameter as a control (library format v2, D0368): a range as a value with its
 *   bounds (given the other inputs, batch 18), a choice as chips (a dropdown past CHIPS_MAX), a table
 *   parameter as chips of its column plus the table's rows to pick from (or, two columns, a matrix), free as
 *   a text box, fixed as its value. Options that don't exist with the inputs before them are faint, still
 *   pickable; the others then move (core cell-choices.ts, Zhinü D0382). The values are checked live against
 *   the domain (core cellPoint / checkDomain); a broken one says why, in words.
 * - **Output**: the views for those inputs (`libraries.output`): the footprint stored (its KiCad name) or
 *   generated ("generated: zhinu.ipc7351b v1", from the cache or made now, D0369), the symbol stored or
 *   generated. Changing an input asks again.
 * - **Card** facts: the source document, family or spec, what it implements, the revision, the picked
 *   row's identity (MPN, maker, LCSC).
 *
 * Shared styles only (`.chip`, `.libview-dl`, the theme variables, packages/ui/src/style.css).
 */
import { candidateText, cellPoint, type CellOutput, type CellPoint, genericSimWords, type InputOption, inputOptions, type LibraryCell, type MaskEvaluation, type MaskInfo, type MaskMark, type MaskMatch, PACKAGE_PARAM, parameterType, rangeGiven, type SessionClient, settleInputs, siFormat, tableMatrix } from "@zhinu/core";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useLibraryInputsMode } from "./LibraryFrame.tsx";

/** The output of a cell for inputs, from the server (debounced; the last answer stays while the next is asked). */
export function useCellOutput(client: SessionClient | undefined, library: string, cell: LibraryCell | undefined, inputs: Record<string, string>): CellOutput | undefined {
  const [out, setOut] = useState<{ key: string; out: CellOutput }>();
  const key = cell ? `${library}:${cell.name}:${cell.revision}:${JSON.stringify(inputs)}` : "";
  useEffect(() => {
    if (!client || !cell) return setOut(undefined);
    let live = true;
    const t = setTimeout(() => {
      client.call("libraries.output", { library, cell: cell.name, inputs }).then((r) => live && setOut({ key, out: r }), () => live && setOut(undefined));
    }, 120);
    return () => (live = false, clearTimeout(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, key]);
  return cell && out?.key.startsWith(`${library}:${cell.name}:`) ? out.out : undefined;
}

/** The point the inputs make, checked here (live, no round trip). */
export const usePoint = (cell: LibraryCell | undefined, inputs: Record<string, string>): CellPoint | undefined =>
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useMemo(() => (cell ? cellPoint(cell, inputs) : undefined), [cell, JSON.stringify(inputs)]);

/** Masks (Zhinü D0389): the list, which are on, and the point's evaluation (options, matrix cells, a spec's values), asked again when masks change. */
export interface MasksState {
  client: SessionClient;
  list: MaskInfo[];
  ev?: MaskEvaluation;
  library: string;
  cell: LibraryCell;
  inputs: Record<string, string>;
}

export function useMasks(client: SessionClient | undefined, library: string, cell: LibraryCell | undefined, inputs: Record<string, string>): MasksState | undefined {
  const [tick, setTick] = useState(0);
  const [list, setList] = useState<MaskInfo[]>([]);
  const [ev, setEv] = useState<{ key: string; ev: MaskEvaluation }>();
  useEffect(() => client?.on("masks", () => setTick((t) => t + 1)), [client]);
  useEffect(() => {
    if (!client) return;
    let live = true;
    client.call("masks.list", {}).then((r) => live && setList(r.masks), () => live && setList([]));
    return () => void (live = false);
  }, [client, tick]);
  const key = cell ? `${library}:${cell.name}:${cell.revision}:${JSON.stringify(inputs)}:${tick}` : "";
  useEffect(() => {
    if (!client || !cell) return setEv(undefined);
    let live = true;
    const t = setTimeout(() => {
      client.call("masks.evaluate", { library, cell: cell.name, inputs }).then((r) => live && setEv({ key, ev: r }), () => live && setEv(undefined));
    }, 150);
    return () => (live = false, clearTimeout(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, key]);
  if (!client || !cell) return undefined;
  return { client, list, library, cell, inputs, ...(ev && ev.key.startsWith(`${library}:${cell.name}:`) ? { ev: ev.ev } : {}) };
}

/** A masked option's class and hover text, with its count ("100 in drawer"). */
const maskOf = (m: MaskMark | undefined) => (m ? { cls: m.masked ? " masked" : "", why: m.text !== "clear" ? m.text : undefined, count: m.count } : { cls: "", why: undefined, count: undefined });

/**
 * The Masks row above the inputs (D0389, the mockup's "JLC assembly · basic only", "In my drawer", "none"): one chip
 * per mask, several on at once, for the open design (the workspace's choice when none is open); Refresh when an
 * availability mask is on (it searches the distributors only with keys set, and only when pressed).
 */
function MasksRow({ m }: { m: MasksState }) {
  const [said, setSaid] = useState<string>();
  const anyOn = m.list.some((x) => x.on);
  const set = (id: string, on: boolean) => void m.client.call("masks.set", { id, on }).catch((e: Error) => setSaid(e.message));
  const none = () => void m.client.call("masks.none", {}).catch((e: Error) => setSaid(e.message));
  const refresh = () => {
    setSaid("Searching…");
    m.client.call("masks.refresh", { library: m.library, cell: m.cell.name }).then((r) => setSaid(r.message), (e: Error) => setSaid(e.message));
  };
  if (!m.list.length) return null;
  return (
    <div className="libview-masks" aria-label="Masks">
      <span className="libview-chips" role="group" aria-label="Masks on">
        <span className="libview-sub">Masks</span>
        {m.list.map((x) => (
          <button key={x.id} className={`chip${x.on ? " on" : ""}`} aria-pressed={x.on} data-mask={x.id} onClick={() => set(x.id, !x.on)} title={`${x.description || x.name}${x.on ? ` (on, ${x.choice === "design" ? "for this cell" : x.choice === "kb" ? "for the knowledge base" : ""})` : ""}`}>{x.name}</button>
        ))}
        <button className={`chip${anyOn ? "" : " on"}`} aria-pressed={!anyOn} data-mask="none" onClick={none} title="No masks: every point is usable">none</button>
        {m.list.some((x) => x.on && x.kind === "availability") && <button className="mini" onClick={refresh} title="Search the distributors for this cell's part numbers with your keys (nothing is fetched otherwise); the results go into the dated cache the mask reads">Refresh</button>}
      </span>
      {m.ev && m.ev.on.length > 0 && <div className="muted libview-note" aria-label="Mask data">{m.ev.data.join(" · ")}</div>}
      {said && <div className="muted libview-note" role="status">{said}</div>}
    </div>
  );
}

const withUnit = (v: string | undefined, u: string | undefined) => (v === undefined ? "" : u && !v.endsWith(u) ? `${v} ${u}` : v);
const labelOf = (name: string, description?: string) => (name === PACKAGE_PARAM ? "Package" : description ?? name);
/** A number as a value with its unit (the range's bound given the other inputs): 4.7k, 1M. */
const valueText = (n: number) => siFormat(Number(n.toPrecision(3)), 3);

/**
 * More options than this and a choice is a dropdown (batch 18 item 3; Ben: "once options get a lot, becomes
 * crowded, maybe dropdowns can help quiet it"). Six chips still fit one or two lines of the inputs box at its
 * narrowest (220 px: chips are 30–50 px), and six is about what can be read at a glance; the n-port editor's
 * pin types (nine) are a dropdown too.
 */
export const CHIPS_MAX = 6;

/**
 * The inputs box: one control per parameter, each on its line with its label and unit; the options that
 * don't exist with the inputs before them faint, with why on hover, still pickable (the others move to the
 * nearest that does exist, said in a line; core cell-choices.ts, Zhinü D0382). A two-column table can be a
 * matrix (Chips / Matrix, the person's choice); other tables keep their rows below.
 */
export function CellInputs({ cell, values, onChange, point, extra, masks, top, foot }: { cell: LibraryCell; values: Record<string, string>; onChange(name: string, value: string): void; point: CellPoint | undefined; extra?: ReactNode; foot?: ReactNode; masks?: MasksState; /** Shown where masks are (a generic cell's Style chips, Zhinü D0511). */ top?: ReactNode }) {
  const entries = Object.entries(cell.parameters).filter(([k]) => !(k === "pins" && cell.kind === "nport"));
  const tableParams = entries.filter(([, d]) => parameterType(d) === "table").map(([k]) => k);
  const shown = point?.inputs ?? values;
  const options = useMemo(() => inputOptions(cell, shown), [cell, JSON.stringify(shown)]); // eslint-disable-line react-hooks/exhaustive-deps
  const matrix = useMemo(() => tableMatrix(cell), [cell]);
  const { mode, set: setMode } = useLibraryInputsMode();
  const asMatrix = !!matrix && mode === "matrix" && !extra;
  const [said, setSaid] = useState<string[]>([]);
  useEffect(() => setSaid([]), [cell.name, cell.revision]);
  /** Set one input, then move the later ones that no longer make a combination that exists. */
  const pick = (name: string, value: string, also: Record<string, string> = {}) => {
    const next = { ...shown, ...also, [name]: value };
    const s = settleInputs(cell, next, Object.keys(also)[0] ?? name);
    for (const [k, v] of Object.entries(s.values)) if (v !== shown[k]) onChange(k, v);
    setSaid(s.moved.map((m) => `${m.why[0]!.toUpperCase()}${m.why.slice(1)}.`));
  };
  return (
    <div className="libview-box libview-inputs" aria-label="Inputs">
      <div className="libview-head libview-inputs-head">
        <span>Inputs <span className="libview-sub">{cell.role === "spec" ? "spec" : "family"} · r{cell.revision}</span></span>
        {matrix && !extra && (
          <span className="libview-chips" role="group" aria-label="Show the table as">
            {(["chips", "matrix"] as const).map((m) => <button key={m} className={`chip${mode === m ? " on" : ""}`} aria-pressed={mode === m} onClick={() => setMode(m)} title={m === "matrix" ? `${labelOf(matrix.rows, cell.parameters[matrix.rows]?.description)} × ${labelOf(matrix.cols, cell.parameters[matrix.cols]?.description).toLowerCase()} as a grid: a cell per combination, empty where none exists` : "Each input as its own row of choices"}>{m === "chips" ? "Chips" : "Matrix"}</button>)}
          </span>
        )}
      </div>
      {masks && !extra && <MasksRow m={masks} />}
      {top}
      {extra}
      {entries.length === 0 && !extra && <div className="muted libview-note">No inputs: one point (nothing to choose).</div>}
      {asMatrix && <InputsMatrix cell={cell} values={shown} onPick={(r, c) => pick(matrix.cols, c, { [matrix.rows]: r })} marks={masks?.ev?.matrix} />}
      {entries.length > 0 && !extra && (
        <dl className="libview-dl libview-params">
          {entries.map(([name, def]) => {
            if (asMatrix && (name === matrix.rows || name === matrix.cols)) return null;
            const type = parameterType(def);
            const v = shown[name] ?? "";
            const label = labelOf(name, def.description);
            const opts: InputOption[] = def.fixed ? [] : options[name] ?? (type === "choice" ? (def.choices ?? []).map((c) => ({ value: c, ok: true })) : []);
            const bound = type === "range" ? rangeGiven(cell, name, Object.fromEntries(Object.entries(shown).filter(([k]) => k !== name))) : undefined;
            const unit = def.unit ? <span className="libview-unit">{def.unit}</span> : null;
            return (
              <div key={name} data-param={name} data-type={def.fixed ? "fixed" : type}>
                <dt title={def.description ?? name}>{label}</dt>
                <dd>
                  {def.fixed ? <span>{withUnit(def.default, def.unit)} <span className="muted">fixed</span></span>
                    : opts.length > CHIPS_MAX ? (
                      <span className="libview-chips">
                        <select value={opts.some((o) => o.value === v) ? v : ""} aria-label={label} onChange={(e) => pick(name, e.target.value)} data-ok={opts.find((o) => o.value === v)?.ok === false ? "0" : "1"}>
                          {!opts.some((o) => o.value === v) && <option value="" disabled>{v || "choose…"}</option>}
                          {opts.map((o) => {
                            const mk = maskOf(masks?.ev?.options[name]?.[o.value]);
                            const notes = [o.ok ? "" : o.why, mk.why].filter(Boolean);
                            return <option key={o.value} value={o.value} data-ok={o.ok ? "1" : "0"} data-masked={mk.cls ? "1" : "0"} title={notes.join("; ") || undefined}>{shownAs(def, o.value)}{notes.length ? ` (${notes.join("; ")})` : ""}</option>;
                          })}
                        </select>
                        {unit}
                        {type === "table" && <span className="muted libview-kind">from the table</span>}
                      </span>
                    ) : opts.length > 0 ? (
                      <span className="libview-chips" role="group" aria-label={label}>
                        {opts.map((o) => {
                          // Greyed by the inputs before it (the domain) and masked (what can be used now) stay apart (D0347 point 13).
                          const mk = maskOf(masks?.ev?.options[name]?.[o.value]);
                          const why = [o.why ?? (def.labels?.[o.value] ? `${name} = ${o.value}` : undefined), mk.why].filter(Boolean).join("; ");
                          return <button key={o.value} className={`chip${o.value === v ? " on" : ""}${o.ok ? "" : " chip-off"}${mk.cls}`} aria-pressed={o.value === v} data-ok={o.ok ? "1" : "0"} data-masked={mk.cls ? "1" : "0"} title={why || undefined} onClick={() => pick(name, o.value)}>{shownAs(def, o.value)}{mk.count !== undefined && mk.count > 0 ? <span className="mask-count">{mk.count}</span> : null}</button>;
                        })}
                        {unit}
                        {type === "table" && <span className="muted libview-kind">from the table</span>}
                      </span>
                    ) : (
                      <span className="libview-chips">
                        <input className="libview-value" value={v} size={8} aria-label={label} onChange={(e) => onChange(name, e.target.value)} />
                        {unit}
                        {name === "value" && masks?.ev?.values && masks.ev.values.length > 0 && (
                          <span className="libview-chips libview-known" role="group" aria-label="Values in your data" title="The values your JLC parts list has for this package; masked ones are struck through, still pickable">
                            {masks.ev.values.map((x) => {
                              const mk = maskOf(x.mark);
                              return <button key={x.value} className={`chip${x.value === v ? " on" : ""}${mk.cls}`} aria-pressed={x.value === v} data-masked={mk.cls ? "1" : "0"} title={mk.why} onClick={() => onChange(name, x.value)}>{x.value}</button>;
                            })}
                          </span>
                        )}
                        <span className="muted libview-kind" data-bound={bound ? "given" : "own"} title={bound && "min" in bound ? "The range for the other inputs (the constraints)" : undefined}>
                          {type === "range"
                            ? bound && "none" in bound ? "none for the other inputs"
                              : bound ? `${withUnit(valueText(bound.min), def.unit)} – ${withUnit(valueText(bound.max), def.unit)}`
                              : `${withUnit(def.min ?? "…", def.unit)} – ${withUnit(def.max ?? "…", def.unit)}`
                            : "any value"}
                        </span>
                      </span>
                    )}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
      {entries.length > 0 && !extra && cell.constraints.length > 0 && <CellRules cell={cell} point={point} />}
      {said.length > 0 && <div className="libview-note libview-moved" role="status" aria-label="Inputs moved">{said.map((x) => <div key={x}>{x}</div>)}</div>}
      {!asMatrix && cell.table && cell.table.rows.length > 0 && tableParams.length > 0 && (
        <div className="libview-table-wrap">
          <table className="libview-table" aria-label="Table">
            <thead><tr>{cell.table.columns.map((c) => <th key={c}>{c}</th>)}<th>MPN</th></tr></thead>
            <tbody>
              {cell.table.rows.map((r, i) => {
                const on = point?.check.row === i;
                return (
                  <tr key={i} className={on ? "on" : ""} aria-selected={on} onClick={() => tableParams.forEach((k) => r.values[k] !== undefined && onChange(k, r.values[k]!))} title="Pick this row">
                    {cell.table!.columns.map((c) => <td key={c}>{r.values[c] ?? ""}</td>)}<td>{r.identity?.mpn ?? ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {point && !point.check.ok && (
        <div className="fp-warn libview-problems" role="alert" aria-label="Not in the domain">
          {point.check.problems.map((p) => <div key={p}>{p[0]!.toUpperCase() + p.slice(1)}.</div>)}
        </div>
      )}
      {point && point.check.unknown.length > 0 && <div className="muted libview-note">Can't check yet: {point.check.unknown.join("; ")}</div>}
      {foot}
    </div>
  );
}

/** A choice's label (format v3, D0386: "2" → "double (7W/3W)"); a plain value as it is. */
const shownAs = (def: { labels?: Record<string, string> }, value: string) => def.labels?.[value] ?? value;

/**
 * The constraints, short (Ben, 2026-11-28: "the constraints stuff in the input is too wordy"): one line, "17 rules ✓"
 * or "17 rules · 1 ✕"; the failing ones are already said above in their own words. Open it for the list, failing
 * first, each its message, the expression on hover (D0386).
 */
function CellRules({ cell, point }: { cell: LibraryCell; point: CellPoint | undefined }) {
  const failed = (c: LibraryCell["constraints"][number]) => !!point?.check.problems.includes(c.message ?? `${c.expr} doesn't hold`);
  const list = [...cell.constraints].sort((a, b) => Number(failed(b)) - Number(failed(a)));
  const bad = list.filter(failed).length;
  const n = cell.constraints.length;
  return (
    <details className="libview-rules" aria-label="Rules">
      <summary>{n} rule{n === 1 ? "" : "s"} {bad ? <span className="fp-warn">· {bad} ✕</span> : <span className="libview-has">✓</span>}</summary>
      <ul>
        {list.map((c) => <li key={c.expr} data-constraint={c.expr} title={c.expr}>{failed(c) ? <span className="fp-warn">✕ </span> : <span className="libview-has">✓ </span>}{c.message ?? c.expr}{c.ref?.page ? <span className="muted"> · p. {c.ref.page}</span> : null}</li>)}
      </ul>
    </details>
  );
}

/**
 * A two-column table as a grid (item 3; Ben: "maybe better to have a matrix table"): the first column down the
 * side, the second across the top, a cell per combination: filled (its MPN, or ●) where the row exists, empty
 * where it doesn't. Click one to pick both.
 */
function InputsMatrix({ cell, values, onPick, marks }: { cell: LibraryCell; values: Record<string, string>; onPick(row: string, col: string): void; marks?: Record<string, MaskMark> }) {
  const m = tableMatrix(cell)!;
  const rl = labelOf(m.rows, cell.parameters[m.rows]?.description), cl = labelOf(m.cols, cell.parameters[m.cols]?.description);
  const cu = cell.parameters[m.cols]?.unit;
  return (
    <div className="libview-matrix-wrap">
      <table className="libview-matrix" aria-label="Matrix">
        <thead><tr><th scope="col" className="muted">{rl} \ {cl}{cu ? ` (${cu})` : ""}</th>{m.colValues.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
        <tbody>
          {m.rowValues.map((r) => (
            <tr key={r}>
              <th scope="row">{r}</th>
              {m.colValues.map((c) => {
                const row = m.at(r, c);
                const on = values[m.rows] === r && values[m.cols] === c;
                const mk = maskOf(marks?.[`${r}\u0000${c}`]);
                return (
                  <td key={c} className={`${row ? "has" : "hole"}${on ? " on" : ""}${mk.cls}`} data-masked={mk.cls ? "1" : "0"}>
                    {row ? <button aria-label={`${r} × ${c}`} aria-pressed={on} title={`${r} × ${withUnit(c, cu)}${row.identity?.mpn ? ` · ${row.identity.mpn}` : ""}${mk.why ? ` · ${mk.why}` : ""}`} onClick={() => onPick(r, c)}>{mk.count !== undefined && mk.count > 0 ? <span className="mask-count">{mk.count}</span> : row.identity?.mpn ?? "●"}</button>
                      : <span aria-label={`no ${r} × ${c}`} title={`No ${r} × ${withUnit(c, cu)} in this family`} />}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Where the footprint for these inputs comes from, in words (the output box's caption). */
export function footprintCaption(out: CellOutput | undefined): ReactNode {
  const f = out?.footprint;
  if (!f) return "…";
  // The maker's pads (D0556), or why this package has KiCad's though the cell has some.
  const pads = out.pads;
  if (pads?.by === "maker") return <><b>the maker's pads</b> · datasheet page {pads.page}{pads.notes?.map((n) => <span key={n} className="fp-warn"> · {n}</span>)}{pads.kicad && <details><summary>KiCad's {pads.kicad.libId.split(":")[1]} is the other choice</summary>{pads.kicad.differ}</details>}</>;
  if (pads && f.source === "stored") return <>KiCad's · {f.libId} <span className="muted">(the maker's pads aren't used: {pads.why})</span></>;
  if (f.source === "generated") return <><b>generated: {f.generator} v{f.version}</b> · {f.cached ? "from the cache" : "made now"}{f.libId ? <> · placed as {f.libId}</> : null}</>;
  if (f.source === "stored") return <>stored · {f.libId}</>;
  if (f.source === "error") return <span className="fp-warn">{f.generator} couldn't make it: {f.error}{f.libId ? ` (placed as ${f.libId})` : ""}</span>;
  return "no footprint";
}

/**
 * The card's facts about the function and the point (D0347 point 14). The essentials first (Ben, 2026-11-28: "info
 * card on bottom right also too wordy"; D0386): what it is, maker, the MPN for the point, its rating for the point,
 * source, revision, verification; the rest in a fold.
 */
export function CellFacts({ cell, out, point }: { cell: LibraryCell; out: CellOutput | undefined; point: CellPoint | undefined }) {
  const id = (point?.row ?? out?.row)?.identity;
  const src = cell.source;
  const mpn = id?.mpn ?? (point?.mpn ?? out?.mpn)?.mpn ?? cell.sourcing?.mpn;
  const noMpn = !mpn ? (point?.mpn ?? out?.mpn)?.why : undefined;
  const data = point?.data ?? out?.data ?? [];
  const what = cell.description.split("\n")[0]?.trim();
  // As placing has it: the row's own number and JLC class, the cell's only where no row has one.
  const own = (k: "lcsc" | "jlc") => id?.[k] ?? (cell.table?.rows.some((r) => r.identity?.[k]) ? undefined : cell.sourcing?.[k]), lcsc = own("lcsc"), jlc = own("jlc");
  const simulates = genericSimWords(cell);
  return (
    <dl className="libview-dl libview-facts" aria-label="Function">
      {what && <div><dt>What</dt><dd>{what}</dd></div>}
      {(id?.manufacturer || cell.sourcing?.manufacturer) && <div><dt>Maker</dt><dd>{id?.manufacturer ?? cell.sourcing?.manufacturer}</dd></div>}
      {mpn ? <div data-fact="mpn"><dt>MPN</dt><dd><b>{mpn}</b></dd></div> : noMpn && cell.mpn ? <div data-fact="mpn"><dt>MPN</dt><dd className="muted">none for these inputs ({noMpn})</dd></div> : null}
      {data.length > 0 && <div data-fact="rating"><dt>Rating</dt><dd>{data.map((d) => d.value).join(", ")}</dd></div>}
      {src && <div><dt>Source</dt><dd>{src.ref ?? src.kind} <span className="muted">({src.kind})</span></dd></div>}
      <div><dt>Revision</dt><dd>r{cell.revision}{cell.revisions.at(-1)?.note ? <span className="muted"> · {cell.revisions.at(-1)!.note}</span> : null}</dd></div>
      <div><dt>Verified</dt><dd>{cell.provenance.verification.level}{cell.proposal ? <span className="fp-warn"> · proposed by {cell.proposal.by}, not kept yet</span> : null}</dd></div>
      <details className="libview-more">
        <summary>More</summary>
        <div><dt>Cell</dt><dd>{cell.role === "spec" ? "spec (a generic part; families implement it)" : "family"}</dd></div>
        {cell.implements.length > 0 && <div><dt>Implements</dt><dd>{cell.implements.map((i) => `${i.library}:${i.cell}`).join(", ")}</dd></div>}
        {data.map((d) => <div key={d.name}><dt>{d.label}</dt><dd>{d.value}{d.ref?.page ? <span className="muted"> · p. {d.ref.page}</span> : null}</dd></div>)}
        {cell.views.model3d ? (
          <div><dt>3D model</dt><dd>{out?.model3d?.source === "generated" ? <>generated: {out.model3d.generator} v{out.model3d.version}<span className="muted"> · {out.model3d.cached ? "from the cache" : "made now"}</span></> : out?.model3d?.source === "error" ? <span className="fp-warn">{out.model3d.error}</span> : cell.views.model3d.generator ? `generated: ${cell.views.model3d.generator.id} v${cell.views.model3d.generator.version}${cell.views.model3d.stored ? " (preview stored)" : ""}` : "stored (a STEP)"}</dd></div>
        ) : <>
        <div><dt>Symbol</dt><dd>{out?.symbol.source === "generated" ? `generated: ${out.symbol.generator}` : "stored"}</dd></div>
        <div><dt>Footprint</dt><dd>{!out ? "…" : out.footprint.source === "generated" ? `generated: ${out.footprint.generator} v${out.footprint.version}` : out.footprint.source === "stored" ? "stored" : out.footprint.source === "error" ? "generator failed" : "none"}</dd></div>
        </>}
        {cell.mpn && <div><dt>MPN template</dt><dd>{cell.mpn.template}</dd></div>}
        {lcsc && <div><dt>LCSC</dt><dd>{lcsc}{jlc ? ` (JLC ${jlc})` : ""}</dd></div>}
        {(cell.sourcing?.alternates ?? []).length > 0 && <div><dt>Alternates</dt><dd>{cell.sourcing!.alternates!.map((a) => `${a.manufacturer} ${a.mpn}`).join(", ")}</dd></div>}
        {simulates && <div data-fact="simulation"><dt>Simulation</dt><dd>{simulates}</dd></div>}
        {id?.companyPn && <div><dt>Company PN</dt><dd>{id.companyPn}</dd></div>}
        {cell.description.includes("\n") && <div><dt>Notes</dt><dd className="libview-notes">{cell.description.split("\n").slice(1).join("\n")}</dd></div>}
        {point && <div><dt>Inputs now</dt><dd>{Object.entries(point.inputs).map(([k, v]) => `${k} ${v}`).join(" · ")}</dd></div>}
      </details>
    </dl>
  );
}

/** The inventory line for this point: by MPN when it has one, else by cell and its table's (or all) inputs. */
function inventoryMatch(m: MasksState): MaskMatch {
  const best = m.ev?.point.best;
  if (best?.mpn && m.cell.role !== "spec" && m.library !== "generic") return { mpn: best.mpn, ...(best.maker ? { maker: best.maker } : {}) };
  const cols = m.cell.table?.columns.filter((k) => m.cell.parameters[k] && parameterType(m.cell.parameters[k]!) === "table") ?? [];
  const keys = cols.length ? cols : Object.keys(m.cell.parameters).filter((k) => !m.cell.parameters[k]!.fixed);
  const point = cellPoint(m.cell, m.inputs).inputs;
  return { cell: m.cell.name, inputs: Object.fromEntries(keys.filter((k) => point[k] !== undefined).map((k) => [k, point[k]!])) };
}

/**
 * The card's masks (D0389): masked and why (Place still works; the release check flags it), else the counts and the
 * part a generic cell would bind to; with an inventory mask on, "I have …" / "Used up" for this point and a CSV import.
 */
export function MaskFacts({ m }: { m: MasksState | undefined }) {
  const [n, setN] = useState("");
  const [said, setSaid] = useState<string>();
  if (!m?.ev || !m.ev.on.length) return null;
  const v = m.ev.point;
  const inv = m.list.find((x) => x.on && x.kind === "inventory");
  const count = (c: number | null) => {
    m.client.call("masks.inventory.set", { mask: inv!.id, match: inventoryMatch(m), count: c }).then(() => setSaid(c === null ? "Removed." : c === 0 ? "Marked used up." : `Set to ${c}.`), (e: Error) => setSaid(e.message));
  };
  const importCsv = (f: File | undefined) => {
    if (!f) return;
    void f.text().then((text) => m.client.call("masks.inventory.import", { mask: inv!.id, text, name: f.name })).then((r) => setSaid(`${r.added} added, ${r.updated} updated${r.warnings.length ? ` (${r.warnings.join("; ")})` : ""}.`), (e: Error) => setSaid(e.message));
  };
  return (
    <div className="libview-maskfacts" aria-label="Masks for this point" data-masked={v.masked ? "1" : "0"}>
      {v.masked
        ? <div className="fp-warn" role="note">Masked: {v.hits.map((h) => `${h.reason} (${h.name})`).join("; ")}. You can still place it; the release check will flag it.</div>
        : <div className="libview-has">Unmasked{v.counts.length ? `: ${v.counts.map((c) => c.text).join(", ")}` : ""}{v.best && (m.cell.role === "spec" || m.library === "generic") ? <span className="muted"> · would buy {candidateText(v.best)}{v.decided?.length ? ` (decided by ${v.decided.join(", ")})` : ""}</span> : null}</div>}
      {inv && (
        <div className="libview-chips" role="group" aria-label={`${inv.name} count`}>
          <span className="muted">{inv.name}:</span>
          <input className="libview-value" value={n} size={5} inputMode="numeric" placeholder="count" aria-label="How many you have" onChange={(e) => setN(e.target.value.replace(/[^\d]/g, ""))} />
          <button className="mini" disabled={!n} onClick={() => count(Number(n))} title="Set how many of this point you have">I have {n || "…"}</button>
          <button className="mini" onClick={() => count(0)} title="None left">Used up</button>
          <label className="mini" title="A CSV with a count column (Count / Qty) and MPN, LCSC, Cell and input columns (Size, Length…)">Import CSV<input type="file" accept=".csv,text/csv" hidden onChange={(e) => importCsv(e.target.files?.[0])} /></label>
        </div>
      )}
      {said && <div className="muted" role="status">{said}</div>}
    </div>
  );
}

/** A Place button's words when the point is masked (D0389): it still places. */
export const maskedPlaceNote = (m: MasksState | undefined): string | undefined =>
  m?.ev?.point.masked ? `Masked: ${m.ev.point.hits.map((h) => `${h.reason} (${h.name})`).join("; ")}. Placing still works; the release check flags it.` : undefined;
