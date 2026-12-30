/**
 * What's in it and To buy (Qixi Q0115, batch 54; mockup docs/mockups/exploded-bom.html): the two views of BOM & configs
 * that show the whole product, through all its cells. The numbers are @zhinu/core's (whole-bom.ts, buy-list.ts); here they
 * are only drawn. The tree draws what is open, up to a limit, so a robot with thousands of parts opens as fast as a lamp.
 */
import {
  type ApprovedPart, AS_DRAWN, BOM_COLUMN_WORD, BOM_COLUMNS, BOM_COLUMNS_DEFAULT, type BomColumn, type BomPart, type BomShop, BUY_GROUPS, buyCsv, type BuyGroup, type BuyLine, type BuyList, buyList, type BuyPlan, type BuyPlanChange,
  buyQuestions, changePlan, checkShop, childRows, differsInside, emptyPlan, fewOf, findInBom, groupOf, makerOf, placeIn, refRanges, stillToGet, topRow, type TreeCell, type TreeRow, type WholeBom, wholeBom,
} from "@zhinu/core";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useZhinu } from "../../context.tsx";
import { can } from "../../role.ts";
import { type BomView, bomViews, useBomView } from "../bom-view-store.ts";
import { copyText, toast } from "../TableView.tsx";
import { LineCard, type Lines, LinesBar, useLines } from "./bom-lines-form.tsx";
import { saveBoardFiles, saveWorkshopFiles, openInSlicer } from "./buy-files.ts";

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));
const refsOf = (refs: readonly string[]) => refRanges([...refs]).replace(/-(?=[A-Z]*\d)/g, "–");
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** A cell's whole BOM, read again a moment after anything of a design changed. `cell` undefined: the open one. */
export function useWholeBom(cell: string | undefined, on: boolean): { w?: WholeBom; error?: string } {
  const z = useZhinu(), client = z.src.client, project = z.project, id = z.src.designId;
  const [got, setGot] = useState<{ key: string; w?: WholeBom; error?: string }>({ key: "" });
  const [stamp, setStamp] = useState(0);
  const key = cell ?? id;
  useEffect(() => client?.on("kbChanged", (k) => { if (k.paths.some((p) => /(^|\/)views(\/|$)/.test(p) || /(^|\/)README\.md$|(^|\/)libraries\//.test(p))) setStamp((s) => s + 1); }), [client]);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const put = (g: { w?: WholeBom; error?: string }) => live && setGot({ key, ...g });
    // Without a server there is one cell: this page's.
    if (!client || client.hello.connection === "local") {
      if (!project) return;
      try {
        put({ w: wholeBom(id, (ref) => (ref === id ? { id, title: project.name, drawing: project } : undefined)) });
      } catch (e) {
        put({ error: words(e) });
      }
      return;
    }
    const t = setTimeout(() => void client.call("bom.whole", cell ? { cell } : {}).then((w) => put({ w }), (e) => put({ error: words(e) })), got.key === key ? 400 : 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [client, key, project, stamp, on]); // eslint-disable-line react-hooks/exhaustive-deps
  return got.key === key ? got : {};
}

/** The cell's buying file, and changing it: at once here, then on the server, which tells everybody who has it open. */
export function useBuyPlan(cell: string | undefined, key: string, on: boolean) {
  const z = useZhinu(), client = z.src.client, view = useBomView(key);
  const [got, setGot] = useState<{ key: string; kept: boolean; plan: BuyPlan; error?: string }>({ key: "", kept: false, plan: emptyPlan() });
  const pending = useRef(0);
  const read = useCallback(() => {
    if (!client || client.hello.connection === "local") return setGot({ key, kept: false, plan: emptyPlan() });
    void client.call("bom.plan", cell ? { cell } : {}).then((r) => setGot({ key, kept: r.kept, plan: r.plan }), (e) => setGot({ key, kept: false, plan: emptyPlan(), error: words(e) }));
  }, [client, cell, key]);
  useEffect(() => {
    if (!on) return;
    read();
    return client?.on("buying", (e) => { if (e.cell === key && !pending.current) setGot((g) => ({ ...g, key, plan: e.plan })); });
  }, [client, key, on, read]);
  const mine = got.key === key ? got : { kept: false, plan: emptyPlan() };
  const shared = mine.kept && !!client && can(client, "edit_design");
  const plan = shared ? mine.plan : (view.plan ?? mine.plan);
  const change = (c: BuyPlanChange) => {
    let next: BuyPlan;
    try {
      next = changePlan(plan, c);
    } catch (e) {
      return toast(words(e));
    }
    if (!shared) return bomViews.set(key, { plan: next });
    setGot({ key, kept: true, plan: next });
    pending.current++;
    client!.call("bom.setPlan", { ...(cell ? { cell } : {}), change: c }).then(
      (r) => { if (!--pending.current) setGot({ key, kept: true, plan: r.plan }); },
      (e) => { pending.current--; toast(words(e)); read(); },
    );
  };
  return { plan, change, shared, ready: got.key === key, error: got.key === key ? got.error : undefined };
}

type Plan = ReturnType<typeof useBuyPlan>;

export interface WholeBomProps {
  /** The window's cell, and its name for the view kept here. */
  cell: string | undefined;
  id: string;
  /** The config the cell is shown as, and showing another. */
  shownAs?: string | undefined;
  showAs(config: string): void;
  tabs: ReactNode;
}

export function WholeBomView({ cell, id, shownAs, showAs, tabs }: WholeBomProps) {
  const z = useZhinu(), view = useBomView(id), set = (p: Partial<BomView>) => bomViews.set(id, p);
  const { w, error } = useWholeBom(cell, true), plan = useBuyPlan(cell, id, true);
  const lines = useLines(w);
  const prefs = z.prefs.bom ?? {};
  const columns = view.columns ?? prefs.columns ?? BOM_COLUMNS_DEFAULT;
  const setColumns = (c: BomColumn[]) => (view.columns ? set({ columns: c }) : z.setPrefs({ bom: { ...prefs, columns: c } }));
  // Another config picked in the cell's pill is what this window shows too.
  const was = useRef(shownAs);
  useEffect(() => {
    if (was.current !== shownAs) (was.current = shownAs), bomViews.unpick(id);
  }, [shownAs, id]);
  if (!w) return <div className="bw">{tabs}<div className="wb-message" role={error ? "alert" : "status"}>{error ?? "Reading what is in it…"}</div></div>;
  const names = w.variants.map((v) => v.name);
  const variant = [view.variant, shownAs].find((v) => v !== undefined && names.includes(v)) ?? names[0]!;
  const tree = view.view !== "list", all = view.all && names.length > 1;
  const build = view.build ?? plan.plan.build;
  const setBuild = (v: string, n: number) => (view.build ? set({ build: { ...view.build, [v]: Math.max(0, n) } }) : plan.change({ build: { [v]: Math.max(0, n) } }));
  const keep = () => {
    const k = bomViews.keep(id);
    if (k.columns) z.setPrefs({ bom: { ...prefs, columns: k.columns } });
    // Every variant, so that one left at 0 is 0 in the file too.
    if (k.build) plan.change({ build: Object.fromEntries(names.map((v) => [v, k.build![v] ?? 0])) });
  };
  const p: ViewProps = { w, view, set, plan, columns, setColumns, tabs, variant, all, build, setBuild, lines };
  return (
    <div className="bw" data-view={tree ? "tree" : "list"}>
      <div className="bw-grid">
        <nav className="bc-tree" aria-label="Variants">
          <h3>Variants</h3>
          {w.variants.map((v) => {
            const on = tree && !all && v.name === variant;
            return (
              <button key={v.name} type="button" className={`bc-cfg${v.depth ? " sub" : ""}${on ? " on" : ""}`} style={{ marginLeft: v.depth * 14, width: `calc(100% - ${v.depth * 14}px)` }} aria-pressed={on} data-config={v.name} onClick={() => { set({ view: "tree", all: false, diff: false, variant: v.name }); if (v.name !== AS_DRAWN) showAs(v.name); }}>
                <b>{v.name}</b>
                <span className="muted small bw-sub">{[v.title && v.title !== v.name ? v.title : "", v.basedOn ? `based on ${v.basedOn}` : names.length > 1 ? "" : "the cell itself"].filter(Boolean).join(" · ")}</span>
              </button>
            );
          })}
          {names.length > 1 && <button type="button" className={`chip${tree && all ? " on" : ""}`} aria-pressed={tree && all} onClick={() => set({ view: "tree", all: true })}>Compare all</button>}
        </nav>
        <div className="bw-main">{tree ? <Tree {...p} ai={<><AiLine id={id} view={view} keep={keep} /><LinesBar lines={lines} /></>} /> : <Buy {...p} ai={<><AiLine id={id} view={view} keep={keep} /><LinesBar lines={lines} /></>} />}</div>
      </div>
    </div>
  );
}

interface ViewProps {
  w: WholeBom;
  view: BomView;
  set(p: Partial<BomView>): void;
  plan: Plan;
  columns: readonly BomColumn[];
  setColumns(c: BomColumn[]): void;
  tabs: ReactNode;
  variant: string;
  all: boolean;
  build: Record<string, number>;
  setBuild(variant: string, n: number): void;
  lines: Lines;
  ai?: ReactNode;
}

function AiLine({ id, view, keep }: { id: string; view: BomView; keep(): void }) {
  if (!view.ai) return null;
  return (
    <div className="bw-ai bw-line" role="status">
      <span title={view.ai.by}><b>Set up by the AI.</b> {view.ai.note}</span>
      <button type="button" className="mini" title="Back to how the window was before" onClick={() => bomViews.undo(id)}>Undo</button>
      <button type="button" className="mini" title={view.build ? "Keep it, and the numbers to build with the cell" : "Keep it this way"} onClick={keep}>Keep</button>
    </div>
  );
}

/** A button with a small menu under it; Esc or a click elsewhere closes it. */
function Menu({ label, right, children }: { label: string; right?: boolean; children(close: () => void): ReactNode }) {
  const [open, setOpen] = useState(false), ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const doc = ref.current!.ownerDocument;
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    doc.addEventListener("pointerdown", away);
    return () => doc.removeEventListener("pointerdown", away);
  }, [open]);
  return (
    <span className="bw-pop" ref={ref} onKeyDown={(e) => { if (e.key === "Escape" && open) (e.stopPropagation(), setOpen(false), ref.current?.querySelector("button")?.focus()); }}>
      <button type="button" className="mini" aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>
      {open && <div className={`bw-menu${right ? " right" : ""}`} role="group" aria-label={label}>{children(() => setOpen(false))}</div>}
    </span>
  );
}

const Columns = ({ columns, setColumns, list }: { columns: readonly BomColumn[]; setColumns(c: BomColumn[]): void; list: boolean }) => (
  <Menu label="Columns">
    {() => BOM_COLUMNS.filter((c) => list || c !== "price").map((c) => (
      <label key={c}><input type="checkbox" checked={columns.includes(c)} onChange={(e) => setColumns(BOM_COLUMNS.filter((x) => (x === c ? e.target.checked : columns.includes(x))))} /> {BOM_COLUMN_WORD[c]}</label>
    ))}
  </Menu>
);
const shownColumns = (columns: readonly BomColumn[], list: boolean) => BOM_COLUMNS.filter((c) => columns.includes(c) && (list || c !== "price"));

/** One column of a part: the maker is the one chosen, else the preferred one. */
function columnText(c: BomColumn, p: BomPart, plan: BuyPlan, refs: string): string {
  if (c === "refs") return refs;
  if (c === "partNumber") return p.partNumber ?? "";
  if (p.kind === "program" || p.kind === "make" || p.kind === "unit" || p.kind === "board") return "";
  if (c === "price") return "Not looked up";
  const m = makerOf(p, plan);
  return c === "maker" ? (m?.maker ?? (plan.maker[p.id] === "any" ? "any" : "")) : (m?.mpn ?? "");
}

function Tags({ p, plan, dnp, noConfig }: { p: BomPart; plan: BuyPlan; dnp?: boolean; noConfig?: boolean }) {
  const t = p.kind === "program" ? "program" : p.kind === "board" ? `board, ${plan.boards[p.cell!] === "bare" || p.id.startsWith("bare:") ? "bare" : "assembled"}` : p.kind === "make" ? (p.how ?? "to make") : p.approved.length > 1 ? `${p.approved.length} approved` : "";
  return (
    <>
      {p.config && !noConfig && <span className="bw-tag" title="Its own variant">{p.config}</span>}
      {t && <span className="bw-tag">{t}</span>}
      {p.drawnOnly && <span className="bw-tag" title="A schematic without a layout: its parts are listed, there is no board to order yet">no layout yet</span>}
      {dnp && <span className="bw-tag">not fitted</span>}
    </>
  );
}

// ── What's in it ──

interface Drawn {
  path: string;
  depth: number;
  row: TreeRow;
  /** The part the row is named after: the first variant's that has it. */
  base: BomPart;
  cell: TreeCell;
  trail: { cell: string; refs: readonly string[] }[];
  opens: boolean;
  open: boolean;
}
const STEP = 500;

function Tree({ w, view, set, plan, columns, setColumns, tabs, variant, all, lines, ai }: ViewProps) {
  const [picked, setPicked] = useState<string>(), [limit, setLimit] = useState(STEP);
  const variants = useMemo(() => (all ? w.variants.map((v) => v.name) : [variant]), [w, all, variant]);
  const diff = all && view.diff;
  const { rows, more } = useMemo(() => {
    const out: Drawn[] = [], found = findInBom(w, view.find), memo = new Map<string, boolean>();
    let more = false;
    const nodeOf = (c: TreeCell | null) => (c && !c.unsure ? w.nodes[w.parts[c.part]!.node ?? ""] : undefined);
    const put = (row: TreeRow, depth: number, path: string, trail: Drawn["trail"]) => {
      if (out.length >= limit) return void (more = true);
      const cell = row.cells.find((c) => c)!, inside = row.cells.some((c) => c && !c.unsure && found?.inside(c.part));
      if (found && depth && !inside && !row.cells.some((c) => c && found.hit(c.part, c.refs))) return;
      const changed = diff && differsInside(w, row.cells, memo);
      if (diff && depth && !row.differs && !changed) return;
      const opens = row.cells.some((c) => nodeOf(c)?.lines.length);
      const open = opens && (found && inside ? true : changed || (depth === 0) !== view.toggled.has(path) !== (view.openAll && depth > 0));
      out.push({ path, depth, row, base: w.parts[cell.part]!, cell, trail, opens, open });
      if (!open) return;
      for (const r of childRows(w, row.cells)) {
        const at = row.cells[r.cells.findIndex((c) => c)]!;
        put(r, depth + 1, `${path} > ${r.id}`, [...trail, { cell: nodeOf(at)!.cell, refs: r.cells.flatMap((c) => c?.refs ?? []) }]);
        if (more) return;
      }
    };
    put(topRow(w, variants), 0, "top", []);
    return { rows: out, more };
  }, [w, variants, view.find, view.toggled, view.openAll, diff, limit]);
  const cols = shownColumns(columns, false), span = 1 + cols.length + variants.length;
  const toggle = (path: string) => {
    const t = new Set(view.toggled);
    if (!t.delete(path)) t.add(path);
    set({ toggled: t });
  };
  const list = useMemo(() => buyList(w, { boards: Object.fromEntries(Object.values(w.nodes).map((n) => [n.cell, "bare" as const])) }, Object.fromEntries(variants.map((v) => [v, 1]))), [w, variants]);
  return (
    <>
      <div className="bw-line">{tabs}<span className="muted small bw-right" aria-live="polite">{all ? "All variants" : variant}: {more ? `the first ${rows.length} lines` : plural(rows.length, "line")} shown</span></div>
      {ai}
      <div className="bw-line">
        <input type="search" className="field-input" placeholder="Find a part" aria-label="Find a part" value={view.find} onChange={(e) => set({ find: e.target.value })} />
        <button type="button" className="mini" onClick={() => set({ openAll: true, toggled: new Set() })}>Open all</button>
        <button type="button" className="mini" onClick={() => (setLimit(STEP), set({ openAll: false, toggled: new Set() }))}>Top level only</button>
        <Columns columns={columns} setColumns={setColumns} list={false} />
        {lines.may && <AddPart w={w} lines={lines} />}
        {all && <button type="button" className={`chip${view.diff ? " on" : ""}`} aria-pressed={view.diff} onClick={() => set({ diff: !view.diff })}>Only differences</button>}
      </div>
      <div className="bw-table" tabIndex={0} role="region" aria-label="What's in it">
        <table>
          <thead><tr><th>Part</th>{cols.map((c) => <th key={c}>{BOM_COLUMN_WORD[c]}</th>)}{variants.map((v) => <th key={v} className="n">{all ? v : "In each"}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => {
              const dnp = !all && r.cell.qty === 0 && !r.cell.unsure, name = r.depth ? r.base.name : all ? w.title : r.base.name;
              return [
                <tr key={r.path} data-part={r.base.id} data-depth={r.depth} className={`${r.opens ? "holds" : ""}${dnp ? " dnp" : ""}${picked === r.path ? " sel" : ""}`}>
                  <td>
                    <div className="bw-name" style={{ paddingLeft: r.depth * 18 }}>
                      {r.opens ? <button type="button" className="bw-fold" aria-expanded={r.open} aria-label={`${r.open ? "Close" : "Open"} ${name}`} onClick={() => toggle(r.path)}>{r.open ? "▾" : "▸"}</button> : <span className="bw-fold" />}
                      <button type="button" className="bw-part" aria-expanded={picked === r.path} onClick={() => setPicked(picked === r.path ? undefined : r.path)}>{name}</button>
                      <Tags p={r.base} noConfig={r.depth === 0 || (all && new Set(r.row.cells.map((c) => c?.part)).size > 1)} plan={plan.plan} dnp={dnp} />
                    </div>
                    {r.base.problem && <small className="bw-warn">{r.base.problem}</small>}
                  </td>
                  {cols.map((c) => <td key={c} className={`muted${c === "refs" ? " refs" : ""}`} title={c === "refs" ? r.cell.refs.join(", ") : undefined}>{columnText(c, r.base, plan.plan, refsOf(r.cell.refs))}</td>)}
                  {r.row.cells.map((c, i) => <Quantity key={variants[i]} w={w} r={r} c={c} all={all} />)}
                </tr>,
                picked === r.path && <tr key={`${r.path} card`} className="bw-card"><td colSpan={span}><Card w={w} plan={plan} lines={lines} p={r.base} places={(v) => placeIn(w, v, r.trail)} /></td></tr>,
              ];
            })}
          </tbody>
        </table>
      </div>
      {rows.length <= 1 && view.find.trim() && !findInBom(w, view.find)!.inside(rows[0]?.cell.part ?? "") && <div className="muted small">Nothing in it is called “{view.find.trim()}”.</div>}
      {more && <div><button type="button" className="mini" onClick={() => setLimit(limit * 4)}>Show more</button></div>}
      <Missing missing={list.missing} />
      <Said said={list.said} />
    </>
  );
}

/** Opens the form for something that isn't drawn. */
const AddPart = ({ w, lines }: { w: WholeBom; lines: Lines }) => <button type="button" className="mini" title={`Something of ${w.title} that isn't drawn: a battery, wires, glue, a phone app`} onClick={() => lines.open(w.cell)}>Add a part…</button>;

/** What isn't in the numbers: first of all, and never folded away whole. */
const Missing = ({ missing }: { missing: string[] }) => (missing.length ? (
  <div className="bw-ask" role="note" aria-label="Not complete">
    <b>Not complete: these numbers aren't everything</b>
    <ul>{missing.slice(0, 6).map((s) => <li key={s}>{s}</li>)}</ul>
    {missing.length > 6 && <details><summary>and {missing.length - 6} more</summary><ul>{missing.slice(6).map((s) => <li key={s}>{s}</li>)}</ul></details>}
  </div>
) : null);
const Said = ({ said }: { said: string[] }) => (said.length ? <div className="bw-said small" role="note" aria-label="To check"><b>To check</b><ul>{said.slice(0, 12).map((s) => <li key={s}>{s}</li>)}{said.length > 12 && <li>and {said.length - 12} more</li>}</ul></div> : null);

function Quantity({ w, r, c, all }: { w: WholeBom; r: Drawn; c: TreeCell | null; all: boolean }) {
  if (!c) return <td className={`n${all && r.row.cells[0] ? " diff" : ""}`} title="Not in this variant">–</td>;
  const p = w.parts[c.part]!, first = r.row.cells[0], other = c.part !== r.base.id;
  const changed = all && r.depth > 0 && (!first || first.part !== c.part || first.qty !== c.qty || first.unsure !== c.unsure);
  const configs = r.row.cells.some((x) => x && x.part !== c.part && w.parts[x.part]!.name === p.name);
  const under = c.unsure ?? (!all ? "" : c.qty === 0 ? "not fitted" : r.depth === 0 ? "" : other && p.name !== r.base.name ? p.name : configs ? (p.config ?? p.partNumber ?? p.approved[0]?.mpn ?? p.value ?? "another one") : "");
  return <td className={`n${changed ? " diff" : ""}`}><span className="q">{c.unsure ? "?" : c.qty}</span>{under && <small className={c.unsure ? "bw-warn" : undefined}>{under}</small>}</td>;
}

/** A part's card, under its row: each variant, how a board is ordered, a program, its approved makers. */
function Card({ w, plan, lines, p, places, line }: { w: WholeBom; plan: Plan; lines: Lines; p: BomPart; places?(variant: string): TreeCell[]; line?: BuyLine }) {
  const cell = p.cell, bare = !!cell && plan.plan.boards[cell] === "bare";
  const name = (c: TreeCell) => { const x = w.parts[c.part]!; return `${x.name}${x.config && x.id !== `cell:${w.cell}@${x.config}` ? `, ${x.config}` : ""}`; };
  const perVariant = useMemo(() => (line ? w.variants.map((v) => buyList(w, { boards: plan.plan.boards }, { [v.name]: 1 }).lines.find((l) => l.part === p.id)) : []), [w, plan.plan, p.id, line]);
  const node = p.node ? w.nodes[p.node] : undefined, notes = node?.notes ?? [], missing = [...new Set([...(p.missing ?? []), ...(node?.missing ?? []), ...(line?.check ?? [])])];
  const [typed, setTyped] = useState<ApprovedPart>({ maker: "", mpn: "" });
  const chosen = plan.plan.maker[p.id], pick = (m: ApprovedPart | "any" | null) => plan.change({ maker: { [p.id]: m } });
  const buys = p.kind === "part" && !p.problem;
  return (
    <div className="bw-cols">
      <div>
        <b>In each variant</b>
        <ul>
          {w.variants.map((v, i) => {
            if (places) {
              const at = places(v.name);
              return <li key={v.name}>{v.name}: {!at.length ? "not in it" : at.map((c) => (c.unsure ? `can't be worked out: ${c.unsure}` : c.qty === 0 ? "not fitted, its place stays empty" : `${c.qty} × ${name(c)}`)).join(", ")}</li>;
            }
            const l = perVariant[i];
            return (
              <li key={v.name}>{v.name}: {l ? `${l.need} for one` : "none"}
                {l?.unsure.map((u) => <small key={u} className="bw-warn">{u}</small>)}
                {l?.from.map((f) => {
                  const holder = f.in ? w.parts[f.in]! : undefined, top = f.in === v.part;
                  return <small key={`${f.in} ${f.refs.join()}`}>{!holder ? "It is what you build" : top ? `${f.each} placed in it directly` : `${f.times * f.each} = ${f.times} × ${holder.name}${holder.config ? ` (${holder.config})` : ""}, ${f.each} in ${f.times === 1 ? "it" : "each"}`}{holder && f.refs.length && !p.id.startsWith("cell:") ? `: ${refsOf(f.refs)}` : ""}</small>;
                })}
              </li>
            );
          })}
        </ul>
        {missing.map((n) => <div key={n} className="bw-warn small">{n}</div>)}
        {notes.map((n) => <div key={n} className="muted small">{n}</div>)}
      </div>
      {p.kind === "board" && cell && !p.problem && (
        <div>
          <b>How it is ordered</b>
          <div className="bw-line" role="group" aria-label="How it is ordered">
            <button type="button" className={`chip${bare ? "" : " on"}`} aria-pressed={!bare} onClick={() => plan.change({ boards: { [cell]: "assembled" } })}>Assembled</button>
            <button type="button" className={`chip${bare ? " on" : ""}`} aria-pressed={bare} onClick={() => plan.change({ boards: { [cell]: "bare" } })}>Bare</button>
          </div>
          <small className="muted">{bare ? "You solder it: its parts are on To buy too." : "Its parts come with it, so To buy leaves them out."}</small>
        </div>
      )}
      {p.kind === "program" && !p.added && <div><b>Program</b><div>{p.runsOn ? `Runs on ${p.runsOn}.` : "What it runs on isn't set."} {p.builtAt ? `Last built ${p.builtAt.slice(0, 10)}.` : "It hasn't been built yet."}</div><small className="muted">Made from its source in Qixi. Nothing to buy.</small></div>}
      <LineCard w={w} p={p} lines={lines} />
      {buys && (
        <div>
          <b>{p.approved.length ? "Approved makers" : "Maker"}</b>
          <div role="radiogroup" aria-label={p.approved.length ? "Approved makers" : "Maker"}>
            {p.approved.map((a, i) => {
              const on = typeof chosen === "object" ? chosen.maker === a.maker && chosen.mpn === a.mpn : !chosen && i === 0;
              return <label key={`${a.maker} ${a.mpn}`}><input type="radio" name={`maker ${p.id}`} checked={on} onChange={() => pick(i ? { maker: a.maker, mpn: a.mpn } : null)} /> {[a.mpn, a.maker].filter(Boolean).join(", ")}{a.note ? <span className="muted"> {a.note}</span> : null}</label>;
            })}
            {!p.approved.length && <label><input type="radio" name={`maker ${p.id}`} checked={chosen === "any"} onChange={() => pick("any")} /> Any maker is fine</label>}
            {typeof chosen === "object" && !p.approved.some((a) => a.maker === chosen.maker && a.mpn === chosen.mpn) && <label><input type="radio" name={`maker ${p.id}`} checked readOnly /> {[chosen.mpn, chosen.maker].filter(Boolean).join(", ")}</label>}
          </div>
          {!p.approved.length && (
            <form className="bw-line" onSubmit={(e) => { e.preventDefault(); if (typed.maker.trim() || typed.mpn.trim()) (pick({ maker: typed.maker.trim(), mpn: typed.mpn.trim() }), setTyped({ maker: "", mpn: "" })); }}>
              <input className="field-input" aria-label="Maker" placeholder="Maker" value={typed.maker} onChange={(e) => setTyped({ ...typed, maker: e.target.value })} />
              <input className="field-input" aria-label="Maker's number" placeholder="Maker's number" value={typed.mpn} onChange={(e) => setTyped({ ...typed, mpn: e.target.value })} />
              <button type="submit" className="mini">Use it</button>
            </form>
          )}
          <small className="muted">{p.approved.length ? "The first is preferred. The choice counts wherever the part is used in this product; its own part number stays." : "Kept with this shopping list, not in the design."}</small>
        </div>
      )}
      {line && p.kind !== "program" && (
        <div>
          <b>Ordered</b>
          <div className="bw-line"><Count label={`${p.name}, ordered`} value={plan.plan.ordered[p.id] ?? 0} set={(n) => plan.change({ ordered: { [p.id]: n } })} /></div>
          <small className="muted">Move it to I have when it arrives.</small>
        </div>
      )}
    </div>
  );
}

/** A whole number from 0, taken when one leaves the field or presses Enter. */
function Count({ label, value, set }: { label: string; value: number; set(n: number): void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const done = () => {
    const n = Math.max(0, Math.floor(Number(text)));
    if (!Number.isFinite(n)) return setText(String(value));
    setText(String(n));
    if (n !== value) set(n);
  };
  return <input type="number" min={0} className="field-input bw-count" aria-label={label} value={text} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === "Enter" && done()} />;
}

// ── To buy ──

function Buy({ w, view, set, plan, columns, setColumns, tabs, build, setBuild, lines: added, ai }: ViewProps) {
  const [picked, setPicked] = useState<string>(), [noMaker, setNoMaker] = useState(false);
  const count = w.variants.reduce((n, v) => n + (build[v.name] ?? 0), 0);
  const list = useMemo(() => buyList(w, plan.plan, build), [w, plan.plan, build]), { lines } = list;
  const ask = useMemo(() => buyQuestions(w, { ...plan.plan, build }, list), [w, plan.plan, build, list]);
  const found = findInBom(w, view.find), cols = shownColumns(columns, true);
  const real = lines.filter((l) => w.parts[l.part]!.kind !== "program"), open = real.filter((l) => stillToGet(l, plan.plan) || l.unsure.length);
  const unnamed = new Set(ask.noMaker.map((l) => l.part)), only = noMaker && unnamed.size > 0;
  const shown = (l: BuyLine) => (!found || found.hit(l.part)) && (!only || unnamed.has(l.part));
  const allOf = <T,>(ids: string[], v: T) => Object.fromEntries(ids.map((i) => [i, v]));
  return (
    <>
      <div className="bw-line">{tabs}<span className="muted small bw-right" aria-live="polite">{count ? `To build ${count}: ${open.length} of ${plural(real.length, "part")} still to get${!list.complete ? ", and the list isn't complete" : list.sure ? "" : ", and some of it is to be checked"}` : ""}</span></div>
      {ai}
      <div className="bw-build">
        <b>How many are you building?</b>
        <div className="bw-line">
          {w.variants.map((v) => {
            const n = build[v.name] ?? 0, name = v.name === AS_DRAWN ? w.title : v.name;
            return (
              <div key={v.name} className="bw-step" role="group" aria-label={name}>
                <span>{name}</span>
                <button type="button" aria-label={`One ${name} fewer`} disabled={!n} onClick={() => setBuild(v.name, n - 1)}>−</button>
                <Count label={`How many ${name}`} value={n} set={(x) => setBuild(v.name, x)} />
                <button type="button" aria-label={`One more ${name}`} onClick={() => setBuild(v.name, n + 1)}>+</button>
              </div>
            );
          })}
        </div>
        {plan.ready && !plan.shared && <small className="muted">{plan.error ?? "Kept in this window only: this cell can't be written here."}</small>}
      </div>
      {!count ? <div className="bw-empty muted">Press + beside a variant, and its shopping list appears here.</div> : (
        <>
          <Missing missing={list.missing} />
          {(ask.boards.length > 0 || ask.noMaker.length > 0 || list.power.length > 0) && (
            <div className="bw-ask" role="group" aria-label="Decide first">
              <b>Decide first</b>
              {list.power.map((p) => (
                <div key={p.cell}>What powers {fewOf(p.feeds) || p.title}? <span className="muted">{p.sources.join(", ")} {p.sources.length === 1 ? "is" : "are"} only in the simulation, so nothing for it is on the list.</span>
                  {added.may && (
                    <div className="bw-line">
                      <button type="button" className="chip" onClick={() => added.open(p.cell, { powers: true })}>Add what does…</button>
                      <button type="button" className="chip" onClick={() => added.change(p.cell, { power: "none" }, `Nothing need be bought to power ${p.title}.`)}>Nothing to buy</button>
                    </div>
                  )}
                </div>
              ))}
              {ask.boards.length > 0 && (
                <div>Who solders {ask.boards.length === 1 ? "the board" : "the boards"}? <span className="muted">It decides whether you buy {ask.boards.length === 1 ? "its" : "their"} parts. Until then they count as assembled.</span>
                  <div className="bw-line">
                    <button type="button" className="chip" onClick={() => plan.change({ boards: allOf(ask.boards, "assembled") })}>They come assembled</button>
                    <button type="button" className="chip" onClick={() => plan.change({ boards: allOf(ask.boards, "bare") })}>I solder them</button>
                  </div>
                </div>
              )}
              {ask.noMaker.length > 3 ? (
                <div>{ask.noMaker.length} parts have no maker. <span className="muted">A shop needs to know which one to send.</span>
                  <div className="bw-line">
                    <button type="button" className="chip" onClick={() => (setNoMaker(false), plan.change({ maker: allOf([...unnamed], "any") }))}>Any maker is fine</button>
                    <button type="button" className={`chip${only ? " on" : ""}`} aria-pressed={only} onClick={() => setNoMaker(!only)}>Show only these</button>
                  </div>
                </div>
              ) : ask.noMaker.map((l) => (
                <div key={l.part}>{w.parts[l.part]!.name} has no maker. <span className="muted">{l.need} {l.need === 1 ? "is" : "are"} needed.</span>
                  <div className="bw-line">
                    <button type="button" className="chip" onClick={() => plan.change({ maker: { [l.part]: "any" } })}>Any maker is fine</button>
                    <button type="button" className="chip" onClick={() => { const g = new Set(view.shut); g.delete(groupOf(w.parts[l.part]!)); set({ shut: g, find: "" }); setPicked(l.part); }}>Choose a maker</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="bw-line">
            <input type="search" className="field-input" placeholder="Find a part" aria-label="Find a part" value={view.find} onChange={(e) => set({ find: e.target.value })} />
            <Columns columns={columns} setColumns={setColumns} list />
            {added.may && <AddPart w={w} lines={added} />}
          </div>
          {BUY_GROUPS.map((g) => {
            const es = lines.filter((l) => groupOf(w.parts[l.part]!) === g), ls = es.filter(shown);
            return ls.length ? <Group key={g} g={g} list={list} es={es} ls={ls} w={w} plan={plan} added={added} cols={cols} shut={view.shut.has(g) && !found && !only} fold={() => { const s = new Set(view.shut); if (!s.delete(g)) s.add(g); set({ shut: s }); }} picked={picked} pick={setPicked} /> : null;
          })}
          {found && !lines.some(shown) && <div className="muted small">Nothing on the list is called “{view.find.trim()}”.</div>}
          <Said said={list.said} />
        </>
      )}
    </>
  );
}

function Group({ g, list, es, ls, w, plan, added, cols: asked, shut, fold, picked, pick }: { g: BuyGroup; list: BuyList; es: BuyLine[]; ls: BuyLine[]; w: WholeBom; plan: Plan; added: Lines; cols: BomColumn[]; shut: boolean; fold(): void; picked: string | undefined; pick(p: string | undefined): void }) {
  const programs = g === "Programs to load", left = es.filter((l) => stillToGet(l, plan.plan)), unsure = es.some((l) => l.unsure.length);
  // A column with nothing in it here is left out, which is most of a phone's width.
  const cols = asked.filter((c) => c === "refs" || es.some((l) => columnText(c, w.parts[l.part]!, plan.plan, "")));
  const span = 1 + cols.length + (programs ? 1 : 3);
  return (
    <section className="bw-group" aria-label={g}>
      <div className="bw-line bw-head">
        <button type="button" className="bw-part" aria-expanded={!shut} onClick={fold}>{shut ? "▸" : "▾"} {g}</button>
        <span className="muted small">{programs ? "nothing to buy" : left.length ? `${left.length} still to get` : unsure ? "some can't be worked out" : "all sorted"}</span>
        {!programs && <span className="bw-right"><OrderMenu g={g} list={list} es={es} w={w} plan={plan} /></span>}
      </div>
      {!shut && (
        <div className="bw-scroll">
          <table>
            <thead><tr><th>Part</th>{cols.map((c) => <th key={c} className={c === "refs" ? "refs" : undefined}>{BOM_COLUMN_WORD[c]}</th>)}{programs ? <th className="n">Load onto</th> : <><th className="n">Need</th><th className="n">I have</th><th className="n">Get</th></>}</tr></thead>
            <tbody>
              {ls.map((l) => {
                const p = w.parts[l.part]!, n = stillToGet(l, plan.plan);
                const refs = [...new Set(l.from.filter((f) => f.refs.length).map((f) => `${f.in && w.nodes[w.parts[f.in]!.node ?? ""]?.cell !== w.cell ? `${w.parts[f.in]!.name} ` : ""}${refsOf(f.refs)}`))].join("; ");
                return [
                  <tr key={l.part} data-part={l.part} className={`${!programs && !n && !l.unsure.length ? "done" : ""}${picked === l.part ? " sel" : ""}`}>
                    <td><div className="bw-name"><button type="button" className="bw-part" aria-expanded={picked === l.part} onClick={() => pick(picked === l.part ? undefined : l.part)}>{p.name}</button><Tags p={p} plan={plan.plan} /></div>{p.problem && <small className="bw-warn">{p.problem}</small>}{l.check.length > 0 && <small className="bw-warn" title={l.check.join("\n")}>{l.check[0]}{l.check.length > 1 ? ` (and ${l.check.length - 1} more)` : ""}</small>}</td>
                    {cols.map((c) => <td key={c} className={`muted${c === "refs" ? " refs" : ""}`} title={c === "refs" ? refs : undefined}>{columnText(c, p, plan.plan, refs)}</td>)}
                    <td className="n">{l.unsure.length ? <span className="bw-warn" title={l.unsure.join("\n")}>{l.need ? `${l.need} + ?` : "?"}</span> : programs && !p.added ? plural(l.need, "board") : l.need}</td>
                    {!programs && <><td className="n"><Count label={`${p.name}, I have`} value={plan.plan.have[l.part] ?? 0} set={(x) => plan.change({ have: { [l.part]: x } })} /></td><td className="n">{n ? <b>{n}</b> : l.unsure.length ? "?" : <span className="bw-good">{plan.plan.ordered[l.part] ? "Ordered" : "Have it"}</span>}</td></>}
                  </tr>,
                  picked === l.part && <tr key={`${l.part} card`} className="bw-card"><td colSpan={span}><Card w={w} plan={plan} lines={added} p={p} line={l} /></td></tr>,
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** What one does with a group: nothing is bought or sent, lists are copied and files are saved. */
function OrderMenu({ g, list, es, w, plan }: { g: BuyGroup; list: BuyList; es: BuyLine[]; w: WholeBom; plan: Plan }) {
  const z = useZhinu(), client = z.src.client, prefs = z.prefs.bom ?? {};
  const [busy, setBusy] = useState(false);
  const left = es.filter((l) => stillToGet(l, plan.plan)), listed = es.filter((l) => stillToGet(l, plan.plan) || l.unsure.length), parts = left.map((l) => w.parts[l.part]!);
  const key = g === "Boards" ? "boardMakers" as const : "shops" as const, mine = prefs[key] ?? [];
  const setMine = (list: BomShop[]) => z.setPrefs({ bom: { ...prefs, [key]: list } });
  const run = (close: () => void, f: () => Promise<string>) => () => {
    close();
    setBusy(true);
    void f().then(toast, (e) => toast(words(e))).finally(() => setBusy(false));
  };
  const copy = async (then?: BomShop) => {
    if (!listed.length) return "Nothing here is still to get";
    if (!(await copyText(buyCsv(w, plan.plan, list, es)))) throw new Error("The browser didn't let the list be copied");
    if (then?.url) window.open(then.url, "_blank", "noopener");
    return `Copied ${plural(listed.length, "line")}: part, maker, number and quantity.${list.sure ? "" : list.complete ? " Some of it is to be checked: what is in its last column and its last lines." : " The list isn't complete: why is in its last lines."}${then?.url ? ` Paste them at ${then.name}.` : ""}`;
  };
  const needsServer = !client || client.hello.connection === "local" ? "Needs the Qixi server" : undefined;
  return (
    <Menu label={busy ? "Working…" : g === "Boards" ? "Prepare order…" : g === "Parts to make" ? "Export files…" : "Order…"} right>
      {(close) => (
        <>
          {g === "Boards" && <button type="button" disabled={!!needsServer || busy || !parts.length || !z.has("layout")} title={needsServer ?? (z.has("layout") ? "The files any board maker takes, saved with each board" : "Needs the Layout add-on")} onClick={run(close, () => saveBoardFiles(client!, z.src.me!, parts))}>Save the board files</button>}
          {g === "Parts to make" && (
            <>
              {parts.filter((p) => p.cell && (!p.how || /print/i.test(p.how))).slice(0, 8).map((p) => <button key={p.id} type="button" disabled={!!needsServer || busy || !z.has("niulang-slicer")} title={needsServer ?? (z.has("niulang-slicer") ? undefined : "Needs the Your slicer add-on")} onClick={run(close, () => openInSlicer(client!, p))}>Open {p.name} in my slicer</button>)}
              <button type="button" disabled={!!needsServer || busy || !parts.length} title={needsServer ?? "A STEP file of each part, and the pieces to saw for frames"} onClick={run(close, () => saveWorkshopFiles(client!, parts))}>Files for a workshop</button>
            </>
          )}
          {g !== "Parts to make" && <button type="button" disabled={!left.length} onClick={run(close, () => copy())}>Copy list</button>}
          {g !== "Parts to make" && <Shops mine={mine} setMine={setMine} word={g === "Boards" ? "board maker" : "shop"} go={(s) => run(close, () => copy(s))()} />}
          <button type="button" disabled={!left.length} onClick={() => { close(); plan.change({ ordered: Object.fromEntries(left.map((l) => [l.part, (plan.plan.ordered[l.part] ?? 0) + stillToGet(l, plan.plan)])) }); toast(`${g}: ${plural(left.length, "line")} marked as ordered`); }}>Mark as ordered</button>
        </>
      )}
    </Menu>
  );
}

/** The person's own shops: Qixi names none. */
function Shops({ mine, setMine, word, go }: { mine: BomShop[]; setMine(l: BomShop[]): void; word: string; go(s: BomShop): void }) {
  const [form, setForm] = useState<{ name: string; url: string }>();
  return (
    <>
      {mine.map((s) => (
        <span key={s.name} className="bw-shop">
          <button type="button" title={s.url ? `Copies the list and opens ${s.url}` : "Copies the list"} onClick={() => go(s)}>{s.name}</button>
          <button type="button" className="chip-x" aria-label={`Remove ${s.name}`} title={`Remove ${s.name} from your list`} onClick={() => setMine(mine.filter((x) => x !== s))}>×</button>
        </span>
      ))}
      {!form ? <button type="button" onClick={() => setForm({ name: "", url: "" })}>Add a {word}…</button> : (
        <form onSubmit={(e) => {
          e.preventDefault();
          try {
            const s = checkShop({ name: form.name, url: form.url.trim() && !/^[a-z]+:/i.test(form.url.trim()) ? `https://${form.url.trim()}` : form.url });
            if (mine.some((x) => x.name.toLowerCase() === s.name.toLowerCase())) throw new Error(`${s.name} is there already`);
            setMine([...mine, s]);
            setForm(undefined);
          } catch (x) {
            toast(words(x));
          }
        }}>
          <input className="field-input" autoFocus aria-label="Name" placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className="field-input" aria-label="Address" placeholder="Address (if you like)" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
          <button type="submit" className="mini">Add</button>
        </form>
      )}
    </>
  );
}

