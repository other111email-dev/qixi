/**
 * The Datasheet window is this one too, over the pages of the part's datasheet view (Qixi Q0597): the same blocks and the
 * same look, its own list, and a way to the other window.
 *
 * The Knowledge window (Qixi Q0043, batch 38 b6): a cell's knowledge as a wiki, the same window in Zhinü and Niulang
 * (each in its own palette), for project cells and library cells alike. Approved mockup:
 * apps/zhinu/docs/mockups/knowledge-wiki-batch-38.html (revision 5).
 *
 * Pages come from the session (`knowledge.wiki`), built live from the cell's knowledge folder (never stored). A page
 * reads as prose (Ben: "once click into a page, i wouldn't have card anymore. i'd just render it as markdown like
 * wikipedia"); its infobox floats right under the title rule, only section headers shaded, with Qixi's own pills in an
 * "In Qixi" row at its foot ("clicking those brings you out the wiki and back into qixi other windows"). Each page has
 * Page · Talk · History, and Page information. Indexes of descriptive layers as List or Tiles (the person's
 * `wikiIndexes` preference); Probes and FMEA as tables. Words only in the window's bars and buttons (no emoji).
 *
 * The app says what a pill or an acting link does (`onAct`): Show highlights and never moves the view (Q0044).
 */
import { useKatex } from "../katex-lazy.ts";
import { type CircuitActs, Circuits } from "./Circuits.tsx";
import { Curves } from "./Curves.tsx";
import { Refused, useAnswer } from "../keep-typed.tsx";
import { memo, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { inDatasheet, type SessionClient, type WikiAct, type WikiBlock, type WikiCurve, type WikiFault, type WikiHistoryRow, type WikiInfobox, type WikiInline, type WikiItem, type WikiRegister, type WikiResult, type WikiTab, type WikiValues } from "@zhinu/core";
import { said } from "@zhinu/core/words";

export interface KnowledgeTarget {
  /** The cell's folder from the knowledge base's top. */
  dir?: string;
  /** Or its id (a project cell's, or `lib:<library>/<name>`). */
  cell?: string;
  /** The page to open on (`home`, an index, a subject key). */
  page?: string;
  /** Bumped by the app to bring the window to `page` again when it is already open on that cell. */
  v?: number;
}

export interface KnowledgeWindowProps {
  client: SessionClient | undefined;
  target: KnowledgeTarget;
  /** List or Tiles for the descriptive indexes (the person's `wikiIndexes` preference). */
  mode: "list" | "tiles";
  setMode(mode: "list" | "tiles"): void;
  /** A pill or an acting link: the app opens its window (Show never moves the view, Q0044). `cell`: the wiki's cell. */
  onAct(act: WikiAct, cell: { dir: string; name: string; open: boolean }): void;
  /** A click on a curve: the app's plot window. Left out: a curve is only looked at. */
  onCurve?(c: WikiCurve, part: string): void;
  /** What a circuit's picture and its copy button do; without it they only show. */
  circuits?: CircuitActs;
  /** The Datasheet window; else Knowledge. */
  datasheet?: boolean;
  /** A link into the other of the two windows. */
  openOther(target: KnowledgeTarget): void;
  /** The window's title changed (the cell's name). */
  onTitle?(title: string): void;
}

type Spot = { page: string; tab: WikiTab };

const pageKeyOf = (to: string) => !/^(run|datasheet|wiki|bench|https?):/.test(to);
/** A page's key without the place on it ("datasheet#pins" → "datasheet"): moving on the same page reads nothing again. */
const pageOf = (key: string) => key.split("#")[0]!;
/** An address outside Qixi, as the maker's PDF: a new browser tab. */
const openOutside = (url: string) => void (/^https?:\/\//i.test(url) && window.open(url, "_blank", "noopener,noreferrer"));

export function KnowledgeWindow(p: KnowledgeWindowProps) {
  const { client } = p, first = p.datasheet ? "datasheet" : "home";
  const [where, setWhere] = useState<{ dir?: string; cell?: string }>({ ...(p.target.dir ? { dir: p.target.dir } : {}), ...(p.target.cell ? { cell: p.target.cell } : {}) });
  const [stack, setStack] = useState<Spot[]>([{ page: p.target.page ?? first, tab: "page" }]);
  const [at, setAt] = useState(0);
  const [res, setRes] = useState<WikiResult>();
  const [error, setError] = useState<string>();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<WikiResult["hits"]>();
  const [tick, setTick] = useState(0);
  const pageRef = useRef<HTMLDivElement>(null);
  const spot = stack[at] ?? { page: first, tab: "page" as WikiTab };

  // The app asked for another cell or page.
  useEffect(() => {
    setWhere({ ...(p.target.dir ? { dir: p.target.dir } : {}), ...(p.target.cell ? { cell: p.target.cell } : {}) });
    setStack([{ page: p.target.page ?? first, tab: "page" }]);
    setAt(0);
    setQuery("");
    setHits(undefined);
  }, [p.target.dir, p.target.cell, p.target.page, p.target.v]);

  useEffect(() => {
    if (!client) return;
    let live = true;
    client.call("knowledge.wiki", { ...where, page: pageOf(spot.page), tab: spot.tab }).then(
      (r) => {
        if (!live) return;
        setRes(r);
        setError(undefined);
        p.onTitle?.(`${r.name} · ${said(p.datasheet ? "Datasheet" : "Knowledge")}`);
      },
      (e: Error) => live && setError(e.message),
    );
    return () => void (live = false);
  }, [client, where.dir, where.cell, pageOf(spot.page), spot.tab, tick]);

  // Live: a change to the knowledge base (an agent's write, a save) shows without reopening.
  useEffect(() => {
    if (!client) return;
    return client.on("kbChanged", () => setTick((t) => t + 1));
  }, [client]);

  // To the place on the page, once that page is the one drawn; else its top.
  const drawn = res?.page.key;
  const place = drawn === pageOf(spot.page) ? spot.page.split("#")[1] : undefined, left = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    left.current = undefined;
    showPlace(pageRef.current, place);
  }, [at, spot.page, spot.tab, drawn]);
  // A window behind another one is taken off the page and comes back scrolled to its top (on a phone each time one goes
  // back): then to where the person was, or to the place asked for while it was away.
  const latestPlace = useRef(place);
  latestPlace.current = place;
  useEffect(() => {
    const el = pageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let away = !el.clientHeight;
    const seen = new ResizeObserver(() => {
      if (!el.clientHeight) return void (away = true);
      if (away && left.current === undefined) showPlace(el, latestPlace.current);
      else if (away) el.scrollTo({ top: left.current! });
      away = false;
    });
    const moved = () => { if (el.clientHeight && !away) left.current = el.scrollTop; };
    seen.observe(el);
    el.addEventListener("scroll", moved, { passive: true });
    return () => (seen.disconnect(), el.removeEventListener("scroll", moved));
  }, []);

  const other = (page: string) => inDatasheet(page) !== !!p.datasheet;
  const go = useCallback((page: string, tab: WikiTab = "page") => {
    if (other(page)) return p.openOther({ ...where, page });
    setStack((s) => [...s.slice(0, at + 1), { page, tab }]);
    setAt((a) => a + 1);
    setHits(undefined);
  }, [at, where, p.datasheet, p.openOther]);

  const cellInfo = res ? { dir: res.dir, name: res.name, open: res.open } : { dir: where.dir ?? "", name: "", open: false };
  const act = (a: WikiAct) => {
    if (a.act === "wiki") {
      if (other(a.page ?? "home")) return p.openOther({ dir: a.dir, ...(a.page ? { page: a.page } : {}) });
      setWhere({ dir: a.dir });
      setStack([{ page: a.page ?? "home", tab: "page" }]);
      setAt(0);
      return;
    }
    if (a.act === "link") return openOutside(a.url);
    p.onAct(a, cellInfo);
  };
  /** A link: a page here; a run, a datasheet, another cell's wiki act. */
  const follow = (to: string) => {
    if (pageKeyOf(to)) {
      go(to.startsWith("#") ? `${pageOf(spot.page)}${to}` : to);
      // A part or net page also marks it on the schematic, where the view stays as it is (Q0044).
      if (res?.open && (to.startsWith("part:") || to.startsWith("net:"))) {
        const part = to.startsWith("part:") ? to.slice(5) : undefined;
        p.onAct({ act: "show", refs: part ? [] : [to.slice(4)], ids: part ? [part] : [] }, cellInfo);
      }
      return;
    }
    const at2 = to.indexOf(":");
    const kind = to.slice(0, at2);
    const rest = to.slice(at2 + 1);
    if (kind === "run") {
      const dir = res?.page.infobox?.pills.map((x) => x.do).find((d): d is Extract<WikiAct, { act: "run" }> => d.act === "run" && d.run.startsWith(rest.slice(0, 8)))?.dir ?? "";
      return p.onAct({ act: "run", run: rest, dir }, cellInfo);
    }
    if (/^https?$/.test(kind)) return openOutside(to);
    const pdf = /^(.*)#page=(\d+)$/.exec(rest);
    if (kind === "datasheet" && !/^\d+$/.test(rest)) return p.onAct({ act: "datasheet", target: pdf ? pdf[1]! : rest, ...(pdf ? { page: pdf[2]! } : {}) }, cellInfo);
    if (kind === "wiki" || kind === "bench") return act({ act: "wiki", dir: rest });
  };

  const search = (q: string) => {
    setQuery(q);
    if (!client || !q.trim()) return setHits(undefined);
    client.call("knowledge.wiki", { ...where, page: pageOf(spot.page), search: q }).then((r) => setHits(r.hits ?? []), () => setHits([]));
  };

  const page = res?.page;
  const isIndex = !!page?.index;
  const nav = res?.nav ?? [], at1 = nav.some((n) => n.key === spot.page);
  const chapterAt = useMemo(() => chapterOfPlace(page?.blocks ?? [], spot.page), [page, spot.page]);
  const crumbs = [res?.name ?? "", ...(page?.crumbs ?? [])].filter(Boolean).join(" › ");
  return (
    <div className="wiki">
      <div className="wiki-bar">
        <button type="button" className="mini" title="Back" aria-label="Back" disabled={at <= 0} onClick={() => setAt((a) => Math.max(0, a - 1))}>‹</button>
        <button type="button" className="mini" title="Forward" aria-label="Forward" disabled={at >= stack.length - 1} onClick={() => setAt((a) => Math.min(stack.length - 1, a + 1))}>›</button>
        <span className="wiki-title">{said(p.datasheet ? "Datasheet" : "Knowledge")}</span>
        <span className="wiki-crumbs" title={crumbs}>{crumbs}</span>
        <input className="wiki-search" type="search" placeholder={said(p.datasheet ? "Search the datasheet" : "Search knowledge")} aria-label={said(p.datasheet ? "Search the datasheet" : "Search knowledge")} value={query} onChange={(e) => search(e.target.value)} />
      </div>
      <div className="wiki-body">
        <nav className="wiki-nav" aria-label={said(p.datasheet ? "Parts of the datasheet" : "Knowledge indexes")}>
          {nav.map((n, i) => (
            <div key={`${n.key} ${n.label}`}>
              {n.sep && i > 0 && <div className="wiki-sep" />}
              <button type="button" className={`wiki-nav-row${n.in && nav.some((m) => m.key === n.in) ? " in" : ""}${n.absent ? " unread" : ""}${n.other ? " other" : ""}${(at1 ? spot.page === n.key : (chapterAt ?? page?.under) === n.key) ? " on" : ""}`} onClick={() => go(n.key)}>
                <span>{said(n.label)}{n.other && " ›"}</span>
                {n.absent && <span className="wiki-count">{said(n.absent)}</span>}
                {n.count !== undefined && <span className="wiki-count">{n.count}</span>}
              </button>
            </div>
          ))}
        </nav>
        <div className="wiki-main">
          {!isIndex && page && !hits && (
            <div className="wiki-tabs" role="tablist">
              <button type="button" role="tab" className={`wiki-tab${spot.tab === "page" || spot.tab === "info" ? " on" : ""}`} onClick={() => go(spot.page, "page")}>{pageOf(spot.page) === "home" ? "Home" : "Page"}</button>
              <button type="button" role="tab" className={`wiki-tab${spot.tab === "talk" ? " on" : ""}`} onClick={() => go(spot.page, "talk")}>Talk</button>
              <span className="wiki-tabs-sp" />
              <button type="button" role="tab" className={`wiki-tab${spot.tab === "history" ? " on" : ""}`} onClick={() => go(spot.page, "history")}>History</button>
            </div>
          )}
          <div className="wiki-page" ref={pageRef}>
            {error && <p className="wiki-muted">{error}</p>}
            {hits && <Hits hits={hits} query={query} onGo={(k) => go(k)} />}
            {!hits && page && spot.tab === "page" && <Article page={page} {...(p.circuits ? { circuits: p.circuits } : {})} {...(p.onCurve && res ? { onCurve: (c: WikiCurve) => p.onCurve!(c, res.name) } : {})} isIndex={isIndex} mode={p.mode} setMode={p.setMode} follow={follow} act={act} onInfo={() => go(spot.page, "info")} />}
            {!hits && page && spot.tab === "talk" && res && <Talk res={res} client={client} where={where} follow={follow} refresh={() => setTick((t) => t + 1)} />}
            {!hits && page && spot.tab === "history" && res && <History res={res} client={client} where={where} refresh={() => setTick((t) => t + 1)} />}
            {!hits && page && spot.tab === "info" && res?.info && <PageInfo title={page.title} info={res.info} client={res.open ? client : undefined} />}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Inline runs: text and links. */
function Inl({ xs, follow }: { xs: WikiInline[]; follow(to: string): void }) {
  return (
    <>
      {xs.map((x, i) =>
        typeof x === "string" ? <span key={i}>{x}</span>
        : /^datasheet:\d+$/.test(x.to) ? <span key={i}>{x.text}</span>
        : <a key={i} className={`wiki-link${x.text.startsWith("⚠") ? " wiki-mark" : /^(?:\S+ )?p\. \d+$/.test(x.text) ? " wiki-pg" : ""}`} {...(x.title ? { title: x.title } : {})} href={/^https?:/.test(x.to) ? x.to : `#${x.to}`} onClick={(e) => { e.preventDefault(); follow(x.to); }}>{x.text}</a>,
      )}
    </>
  );
}

function Infobox({ box, follow, act }: { box: WikiInfobox; follow(to: string): void; act(a: WikiAct): void }) {
  return (
    <aside className="wiki-infobox" aria-label={`${box.title}: infobox`}>
      <div className="wiki-ib-title">{box.title}</div>
      {box.rows.map((r, i) =>
        "section" in r ? <div key={i} className="wiki-ib-sec">{said(r.section)}</div>
        : (
          <div key={i} className="wiki-ib-row">
            <span className="wiki-ib-lab">{said(r.label)}</span>
            <span className={r.missing ? "wiki-missing" : undefined}><Inl xs={r.value.map((x) => (typeof x === "string" ? said(x) : x))} follow={follow} /></span>
          </div>
        ),
      )}
      {box.pills.length > 0 && (
        <>
          <div className="wiki-ib-sec wiki-ib-qixi">In Qixi</div>
          <div className="wiki-ib-pills">
            {box.pills.map((x, i) => <button key={i} type="button" className="chip" title={said(x.hint)} onClick={() => act(x.do)}>{said(x.label)}</button>)}
          </div>
        </>
      )}
    </aside>
  );
}

/** TeX as drawn by KaTeX; undefined until it is loaded, or where it can't be drawn: show the TeX then. */
function useTex(tex: string, displayMode: boolean): string | undefined {
  const katex = useKatex();
  return useMemo(() => {
    if (!katex) return undefined;
    try {
      // Trust off (fixK6): a record's TeX gets no \href, \url or \html… (no links or classes out of the wiki); bounded macros and sizes.
      return katex.renderToString(tex, { displayMode, throwOnError: false, strict: "ignore", trust: false, maxExpand: 200, maxSize: 20 });
    } catch {
      return undefined;
    }
  }, [katex, tex, displayMode]);
}

function MathBlock({ tex }: { tex: string }) {
  const html = useTex(tex, true);
  return html ? <div className="wiki-math" dangerouslySetInnerHTML={{ __html: html }} /> : <pre className="wiki-math">{tex}</pre>;
}

/** An equation in a row of a list or on a tile. */
function MathLine({ tex }: { tex: string }) {
  const html = useTex(`\\displaystyle ${tex}`, false);
  return html ? <span className="wiki-item-d wiki-item-math" dangerouslySetInnerHTML={{ __html: html }} /> : <span className="wiki-item-d">{tex}</span>;
}

function Items({ items, mode, follow }: { items: WikiItem[]; mode: "list" | "tiles"; follow(to: string): void }) {
  return (
    <div className={mode === "tiles" ? "wiki-tiles" : "wiki-list"}>
      {items.map((x) => (
        <a key={x.to} className="wiki-item" href={`#${x.to}`} onClick={(e) => { e.preventDefault(); follow(x.to); }}>
          <span className="wiki-item-h">{x.title}</span>
          {x.line && (x.math ? <MathLine tex={x.line} /> : <span className="wiki-item-d">{x.line}</span>)}
          {x.facts && <span className="wiki-item-f">{x.facts}</span>}
        </a>
      ))}
    </div>
  );
}

function Block({ b, mode, follow, onCurve, circuits }: { b: WikiBlock; mode: "list" | "tiles"; follow(to: string): void; onCurve?(c: WikiCurve): void; circuits?: CircuitActs }) {
  if ("h" in b) return <h3 {...(b.id ? { "data-place": b.id } : {})}>{said(b.h)}</h3>;
  if ("sub" in b) return <h4 {...(b.id ? { "data-place": b.id } : {})}><Inl xs={b.sub} follow={follow} /></h4>;
  if ("values" in b) return <Values v={b.values} follow={follow} />;
  if ("curves" in b) return <Curves curves={b.curves} {...(onCurve ? { open: onCurve } : {})} inline={(xs) => <Inl xs={xs} follow={follow} />} />;
  if ("circuits" in b) return <Circuits circuits={b.circuits} acts={circuits} inline={(xs) => <Inl xs={xs} follow={follow} />} />;
  if ("register" in b) return <Register r={b.register} follow={follow} />;
  if ("fault" in b) return <Fault f={b.fault} follow={follow} />;
  if ("p" in b) return <p className={b.muted ? "wiki-muted" : undefined}><Inl xs={b.muted ? b.p.map((x) => (typeof x === "string" ? said(x) : x)) : b.p} follow={follow} /></p>;
  if ("math" in b) return <MathBlock tex={b.math} />;
  if ("list" in b) {
    const L = b.ordered ? "ol" : "ul";
    return <L>{b.list.map((x, i) => <li key={i}><Inl xs={x} follow={follow} /></li>)}</L>;
  }
  if ("table" in b) return (
    <div className="wiki-wide"><table className="wiki-table">
      <thead><tr>{b.table.head.map((h, i) => <th key={i}>{said(h)}</th>)}</tr></thead>
      <tbody>{b.table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j === 2 && typeof c[0] === "string" && c[0].startsWith("Missing") ? "wiki-missing" : undefined}><Inl xs={c} follow={follow} /></td>)}</tr>)}</tbody>
    </table></div>
  );
  return <Items items={b.items} mode={mode} follow={follow} />;
}

/** A symbol as printed: "VOS" → V with OS below, "tPLH", "RθJA"; anything that isn't one letter and its index stays. */
function Sym({ s }: { s: string }) {
  const m = /^([A-Za-zΔηθψ]|R[θΘ]|d?[VIP])_?\{?([A-Z][A-Za-z0-9()]{0,7}|[a-z]{1,4})\}?$/.exec(s);
  return <span className="wiki-sym">{m ? <>{m[1]}<sub>{m[2]}</sub></> : s}</span>;
}
const COL = { min: "Min", typ: "Typ", max: "Max", value: "Value" } as const;
/** A datasheet's values (Qixi Q0597): a parameter's further rows leave its name away, each with its page. */
function Values({ v, follow }: { v: WikiValues; follow(to: string): void }) {
  const conditions = v.rows.some((r) => r.conditions || r.note || r.of), symbols = v.rows.some((r) => r.symbol);
  return (
    <div className="wiki-wide"><table className="wiki-table wiki-vals">
      <thead><tr><th>Parameter</th>{symbols && <th />}{conditions && <th>Conditions</th>}{v.cols.map((c) => <th key={c} className="n">{COL[c]}</th>)}<th>Unit</th><th>Page</th></tr></thead>
      <tbody>{v.rows.map((r, i) => (
        <tr key={i} {...(r.id ? { "data-place": r.id } : {})}>
          <td>{!r.same && r.name}{r.marks && <> <Inl xs={r.marks.flatMap((m) => [m, " "])} follow={follow} /></>}</td>
          {symbols && <td>{!r.same && r.symbol && <Sym s={r.symbol} />}</td>}
          {conditions && <td className="c">{r.conditions}{r.of && <> <Inl xs={r.of.flatMap((o) => [o, " "])} follow={follow} /></>}{r.note && <div className="wiki-note">{r.note}</div>}</td>}
          {r.value !== undefined && v.cols.length > 1 ? <td className="n" colSpan={v.cols.length}>{r.value}</td> : v.cols.map((c) => <td key={c} className="n">{r[c]}</td>)}
          <td>{r.unit}</td>
          <td>{r.page && <Inl xs={[r.page]} follow={follow} />}</td>
        </tr>
      ))}</tbody>
    </table></div>
  );
}
/** A register: its bits as a strip, the highest first, then what each field does. */
function Register({ r, follow }: { r: WikiRegister; follow(to: string): void }) {
  const marks = (m?: WikiInline[]) => m && <> <Inl xs={m.flatMap((x) => [x, " "])} follow={follow} /></>;
  return (
    <section className="wiki-reg" data-place={r.id}>
      <div className="wiki-fault-h"><span><b>{r.name}</b>{r.address && <> <code>{r.address}</code></>}{marks(r.marks)}</span><span className="wiki-meta">{r.facts}{r.page && <>{r.facts && " · "}<Inl xs={[r.page]} follow={follow} /></>}</span></div>
      {r.what && <p>{r.what}</p>}
      {r.note && <p className="wiki-muted">{r.note}</p>}
      <div className="wiki-bits" aria-hidden="true">{r.strip.map((row, i) => <div key={i}>{row.map((b) => <span key={b.bits} className={b.name ? "" : "no"} style={{ flex: `${b.span} 1 0` }} title={b.name ? `${b.bits}: ${b.name}` : b.bits}><small>{b.bits}</small>{b.name ?? "–"}</span>)}</div>)}</div>
      <div className="wiki-wide"><table className="wiki-table"><tbody>{r.fields.map((f) => (
        <tr key={f.bits}>
          <td className="wiki-bitno">{f.bits}</td>
          <td><b>{f.name}</b></td>
          <td>{f.what}{f.page && <> <Inl xs={[f.page]} follow={follow} /></>}{marks(f.marks)}
            {f.sets.map((s, i) => <div key={i}>{s.when && <div className="wiki-note">{s.when}:</div>}{s.values.map((v) => <div key={v.value}><code>{v.value}</code> {v.text}</div>)}</div>)}
            {f.rules && <div className="wiki-note">{f.rules}</div>}
          </td>
        </tr>
      ))}</tbody></table></div>
    </section>
  );
}
/** Where the datasheet contradicts itself, or a chip its datasheet (an erratum). */
function Fault({ f, follow }: { f: WikiFault; follow(to: string): void }) {
  return (
    <div className={`wiki-fault ${f.kind}`} data-place={f.id}>
      <div className="wiki-fault-h"><b>{f.title}</b>{f.from.length > 0 && <span className="wiki-meta"><Inl xs={f.from} follow={follow} /></span>}</div>
      {f.lines.map((l) => <p key={l.label}><i>{said(l.label)}:</i> {said(l.text)}</p>)}
      {f.about.length > 0 && <p className="wiki-meta"><Inl xs={f.about.flatMap((a, i) => (i ? [" · ", a] : [a]))} follow={follow} /></p>}
    </div>
  );
}

/** The chapter a place is in ("datasheet#registers" for one register's "datasheet#W25Q128.SR1"), to mark it in the list. */
function chapterOfPlace(blocks: readonly WikiBlock[], at: string): string | undefined {
  const [name, place] = at.split("#");
  let chapter: string | undefined;
  if (place) for (const b of blocks) {
    if ("h" in b) chapter = b.id;
    const here = "sub" in b ? b.id === place : "register" in b ? b.register.id === place : "fault" in b ? b.fault.id === place : "values" in b && b.values.rows.some((r) => r.id === place);
    if (here) return chapter && `${name}#${chapter}`;
  }
  return undefined;
}

/** Scrolls a page to a place on it (a section, a row, an erratum) and lights it a moment; without one, to its top. */
function showPlace(box: HTMLElement | null, place: string | undefined): void {
  const el = place && box ? [...box.querySelectorAll<HTMLElement>("[data-place]")].find((x) => x.dataset.place === place) : undefined;
  if (!box) return;
  if (!el) return void box.scrollTo?.({ top: 0 });
  box.scrollTo?.({ top: box.scrollTop + el.getBoundingClientRect().top - box.getBoundingClientRect().top - 8 });
  if (/^H\d$/.test(el.tagName)) return;
  el.classList.remove("wiki-lit");
  void el.offsetWidth; // so that a second click lights it again
  el.classList.add("wiki-lit");
}

/**
 * One chapter by itself: the Preview of `datasheet.jsonl`, `registers.jsonl` and `errata.jsonl` in Files (Qixi Q0597).
 * The same page as in the window; a link to another page opens the window. `fallback` where there is no such page.
 */
export function KnowledgeChapter(p: { client: SessionClient | undefined; dir: string; page: string; bar?: ReactNode; fallback: ReactNode; circuits?: CircuitActs; openPage(page: string): void; onCurve?(c: WikiCurve, part: string): void; onAct(act: WikiAct, cell: { dir: string; name: string; open: boolean }): void }) {
  const [res, setRes] = useState<WikiResult | null>();
  const [tick, setTick] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => p.client?.on("kbChanged", () => setTick((t) => t + 1)), [p.client]);
  useEffect(() => {
    if (!p.client) return setRes(null);
    let live = true;
    p.client.call("knowledge.wiki", { dir: p.dir, page: p.page }).then((r) => live && setRes(r.page.key === p.page && !r.page.missing ? r : null), () => live && setRes(null));
    return () => void (live = false);
  }, [p.client, p.dir, p.page, tick]);
  if (res === null) return <>{p.fallback}</>;
  const cell = { dir: p.dir, name: res?.name ?? "", open: res?.open ?? false };
  const act = (a: WikiAct) => (a.act === "link" ? openOutside(a.url) : p.onAct(a, cell));
  const follow = (to: string) => {
    if (/^https?:/i.test(to)) return openOutside(to);
    if (to.startsWith("#") || pageOf(to) === p.page) return showPlace(box.current, to.split("#")[1]);
    const pdf = /^datasheet:(.*?)(?:#page=(\d+))?$/.exec(to);
    if (pdf) return p.onAct({ act: "datasheet", target: pdf[1]!, ...(pdf[2] ? { page: pdf[2] } : {}) }, cell);
    p.openPage(to);
  };
  return (
    <div className="wiki">
      {p.bar && <div className="wiki-bar"><span className="wiki-tabs-sp" />{p.bar}</div>}
      <div className="wiki-page" ref={box}>{res && <Article page={res.page} {...(p.circuits ? { circuits: p.circuits } : {})} {...(p.onCurve ? { onCurve: (c: WikiCurve) => p.onCurve!(c, res.name) } : {})} isIndex mode="list" setMode={() => undefined} follow={follow} act={act} onInfo={() => undefined} />}</div>
    </div>
  );
}

function Article(p: { page: NonNullable<WikiResult["page"]>; isIndex: boolean; mode: "list" | "tiles"; setMode(m: "list" | "tiles"): void; follow(to: string): void; act(a: WikiAct): void; onCurve?(c: WikiCurve): void; circuits?: CircuitActs; onInfo(): void }) {
  const { page } = p, latest = useRef(p.follow), curve = useRef(p.onCurve);
  useLayoutEffect(() => { latest.current = p.follow; curve.current = p.onCurve; });
  const openCurve = useCallback((c: WikiCurve) => curve.current?.(c), []);
  const follow = useCallback((to: string) => latest.current(to), []);
  const hasItems = page.blocks.some((b) => "items" in b);
  return (
    <article className="wiki-art">
      {!p.isIndex && <a className="wiki-link wiki-toplink" href="#info" onClick={(e) => { e.preventDefault(); p.onInfo(); }}>Page information</a>}
      <div className="wiki-idxbar">
        <h2>{said(page.title)}</h2>
        {hasItems && (
          <span className="wiki-mode" role="group" aria-label="Show as">
            <button type="button" className={`chip${p.mode === "list" ? " on" : ""}`} aria-pressed={p.mode === "list"} onClick={() => p.setMode("list")}>List</button>
            <button type="button" className={`chip${p.mode === "tiles" ? " on" : ""}`} aria-pressed={p.mode === "tiles"} onClick={() => p.setMode("tiles")}>Tiles</button>
          </span>
        )}
      </div>
      {page.lede && <p className="wiki-lede"><Inl xs={page.lede.map((x) => (typeof x === "string" ? said(x) : x))} follow={p.follow} /></p>}
      {page.infobox && <Infobox box={page.infobox} follow={p.follow} act={p.act} />}
      <Blocks blocks={page.blocks} mode={p.mode} follow={follow} {...(p.onCurve ? { onCurve: openCurve } : {})} {...(p.circuits ? { circuits: p.circuits } : {})} />
    </article>
  );
}
/** A long datasheet is thousands of elements: drawn when the page changes, not at each letter typed in the search. */
const Blocks = memo(function Blocks({ blocks, mode, follow, onCurve, circuits }: { blocks: WikiBlock[]; mode: "list" | "tiles"; follow(to: string): void; onCurve?(c: WikiCurve): void; circuits?: CircuitActs }) {
  return blocks.map((b, i) => <Block key={i} b={b} mode={mode} follow={follow} {...(onCurve ? { onCurve } : {})} {...(circuits ? { circuits } : {})} />);
});

function Hits({ hits, query, onGo }: { hits: NonNullable<WikiResult["hits"]>; query: string; onGo(k: string): void }) {
  return (
    <div className="wiki-art">
      <h2>Search: {query}</h2>
      {!hits.length && <p className="wiki-muted">Nothing in this cell's knowledge matches.</p>}
      <ul>{hits.map((h, i) => <li key={i}><a className="wiki-link" href={`#${h.key}`} onClick={(e) => { e.preventDefault(); onGo(h.key); }}>{h.title}</a>{h.line ? ` · ${h.line}` : ""}</li>)}</ul>
    </div>
  );
}

const when = (at?: string) => (at ? at.slice(0, 16).replace("T", " ") : "");

function Talk({ res, client, where, follow, refresh }: { res: WikiResult; client: SessionClient | undefined; where: { dir?: string; cell?: string }; follow(to: string): void; refresh(): void }) {
  const [text, setText] = useState("");
  const [record, setRecord] = useState("");
  const [reply, setReply] = useState<Record<string, string>>({});
  /** The box the last answer is about: a topic's reply, or "" the new topic's. */
  const [box, setBox] = useState("");
  const answer = useAnswer(box ? (reply[box] ?? "") : text);
  const posts = res.talk ?? [];
  // A box empties when what was in it is posted, not before (batch 47 item 7).
  const post = async (params: { text: string; topic?: string; record?: string; resolves?: boolean }) => {
    if (!client || answer.waiting) return;
    const at = params.topic ?? "";
    setBox(at);
    if (!await answer.send(() => client.call("knowledge.talk", { ...where, page: res.page.key, ...params }))) return;
    if (at) setReply((r) => ({ ...r, [at]: "" }));
    else setText("");
    refresh();
  };
  const waits = (at: string) => answer.waiting && box === at;
  const whyNot = (at: string) => box === at && <Refused why={answer.why} />;
  return (
    <div className="wiki-talk">
      <h2>Talk: {res.page.title}</h2>
      {!posts.length && <p className="wiki-muted">No discussion yet. Verdicts and disputes on this page's records post here by themselves.</p>}
      {posts.map((t) => (
        <div key={t.id} className={`wiki-post${t.auto ? " auto" : ""}${t.resolved ? " resolved" : ""}`}>
          {t.title && <div className="wiki-post-title">{t.title}</div>}
          <div>{t.about && <>On <a className="wiki-link" href="#" onClick={(e) => { e.preventDefault(); follow(`record:${t.about!.id}`); }}>{t.about.title}</a>: </>}{t.text}</div>
          <div className="wiki-meta"><span className={t.model ? "wiki-who ai" : "wiki-who person"}>{t.by}</span> · {when(t.at)}{t.auto ? ` · ${t.auto}` : ""}{t.resolved ? " · resolved" : ""}</div>
          {t.replies.map((r) => (
            <div key={r.id} className="wiki-reply">
              {r.text}
              <div className="wiki-meta"><span className={r.model ? "wiki-who ai" : "wiki-who person"}>{r.by}</span> · {when(r.at)}{r.resolves ? " · resolved it" : ""}</div>
            </div>
          ))}
          {!t.resolved && (
            <div className="wiki-reply-form">
              <input type="text" aria-label="Reply" placeholder="Reply" readOnly={waits(t.id)} value={reply[t.id] ?? ""} onChange={(e) => setReply({ ...reply, [t.id]: e.target.value })} />
              <button type="button" className="mini" disabled={answer.waiting || !reply[t.id]?.trim()} onClick={() => void post({ text: reply[t.id]!, topic: t.id })}>Reply</button>
              <button type="button" className="mini" disabled={answer.waiting} onClick={() => void post({ text: reply[t.id]?.trim() || "Resolved.", topic: t.id, resolves: true })}>Resolve</button>
            </div>
          )}
          {!t.resolved && whyNot(t.id)}
        </div>
      ))}
      <h3>New topic</h3>
      <textarea aria-label="New topic" readOnly={waits("")} value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask or say something about this page" />
      <div className="wiki-form-row">
        {res.page.records.length > 0 && (
          <select aria-label="About the record" value={record} onChange={(e) => setRecord(e.target.value)}>
            <option value="">About the whole page</option>
            {res.page.records.map((id) => <option key={id} value={id}>{id.length > 24 ? `${id.slice(0, 22)}…` : id}</option>)}
          </select>
        )}
        <button type="button" className="primary" disabled={answer.waiting || !text.trim()} onClick={() => void post({ text, ...(record ? { record } : {}) })}>Post</button>
      </div>
      {whyNot("")}
    </div>
  );
}

function History({ res, client, where, refresh }: { res: WikiResult; client: SessionClient | undefined; where: { dir?: string; cell?: string }; refresh(): void }) {
  const [filter, setFilter] = useState<"all" | "people" | "models" | "verifications">("all");
  const [picked, setPicked] = useState<string[]>([]);
  const [view, setView] = useState<WikiHistoryRow>();
  const [msg, setMsg] = useState<string>();
  const all = res.history ?? [];
  const rows = all.filter((r) => filter === "all" || (filter === "people" ? !r.model : filter === "models" ? r.model : r.change === "verified" || r.change === "disputed"));
  const keyOf = (r: WikiHistoryRow, i: number) => r.id ?? `${r.record}@${r.at}#${i}`;
  const pickedRows = all.filter((r, i) => picked.includes(keyOf(r, i)));
  const restore = (r: WikiHistoryRow) => {
    if (!client || !r.id) return;
    client.call("knowledge.restore", { ...where, history: r.id }).then((x) => { setMsg(x.message); refresh(); }, (e: Error) => setMsg(e.message));
  };
  const toggle = (k: string) => setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p.slice(-1), k]));
  return (
    <div className="wiki-hist">
      <h2>History: {res.page.title}</h2>
      <div className="wiki-form-row">
        <span className="wiki-muted">Changes to the records on this page, newest first. Pick two to compare.</span>
        {(["all", "people", "models", "verifications"] as const).map((f) => <button key={f} type="button" className={`chip${filter === f ? " on" : ""}`} onClick={() => setFilter(f)}>{f[0]!.toUpperCase() + f.slice(1)}</button>)}
      </div>
      {!rows.length && <p className="wiki-muted">No changes recorded for this page.</p>}
      {rows.map((r) => {
        const i = all.indexOf(r);
        const k = keyOf(r, i);
        return (
          <div key={k} className="wiki-hist-row">
            <input type="checkbox" aria-label={`Compare ${when(r.at)}`} checked={picked.includes(k)} onChange={() => toggle(k)} />
            <span className="wiki-when">{when(r.at)}</span>
            <span className={r.model ? "wiki-who ai" : "wiki-who person"}>{r.by}</span>
            <span>{r.change} {r.recordTitle}</span>
            {r.why && <span className="wiki-why">{r.why}</span>}
            {r.after && <button type="button" className="mini" onClick={() => setView(view === r ? undefined : r)}>View</button>}
            {r.after && r.id && <button type="button" className="mini" title="A new change in your name; nothing is erased" onClick={() => restore(r)}>Restore this version</button>}
          </div>
        );
      })}
      {msg && <p className="wiki-muted">{msg}</p>}
      {view?.after && <pre className="wiki-version">{JSON.stringify(view.after, null, 2)}</pre>}
      {pickedRows.length === 2 && <Compare a={pickedRows[1]!} b={pickedRows[0]!} />}
    </div>
  );
}

/** Two versions side by side: the fields that differ. */
function Compare({ a, b }: { a: WikiHistoryRow; b: WikiHistoryRow }) {
  const [older, newer] = a.at <= b.at ? [a, b] : [b, a];
  const x = (older.after ?? {}) as Record<string, unknown>;
  const y = (newer.after ?? {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k]));
  const show = (v: unknown) => (v === undefined ? "—" : typeof v === "string" ? v : JSON.stringify(v, null, 1));
  return (
    <div>
      <h3>Compare {when(older.at)} → {when(newer.at)}{older.record !== newer.record ? " (two records)" : ""}</h3>
      {!keys.length && <p className="wiki-muted">No difference in the record (a verdict may be all that changed).</p>}
      {keys.map((k) => (
        <div key={k} className="wiki-diff">
          <div className="wiki-del"><b>{k}:</b> {show(x[k])}</div>
          <div className="wiki-ins"><b>{k}:</b> {show(y[k])}</div>
        </div>
      ))}
    </div>
  );
}

/**
 * Page information, with **Verify with another model** (Qixi Q0040) for the open cell's records no person has settled:
 * moved here from the part's card when the card went to the basics (Q0047, batch 38 b9). The configured chat model gives
 * its own verdicts (`knowledge.verifyWithModel`); with no model set up the session says so (people verify then).
 */
function PageInfo({ title, info, client }: { title: string; info: NonNullable<WikiResult["info"]>; client?: SessionClient | undefined }): ReactNode {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string>();
  // Settled by a person: verified or disputed by someone who isn't a model.
  const open = info.records.filter((r) => r.verification === "unverified" || / \(a model\)$/.test(r.verification));
  const verify = () => {
    if (!client || !open.length) return;
    setBusy(true);
    setSaid(undefined);
    client.call("knowledge.verifyWithModel", { targets: open.map((r) => r.id) }).then((r) => setSaid(r.message), (e: Error) => setSaid(e.message)).finally(() => setBusy(false));
  };
  return (
    <div className="wiki-hist">
      <h2>Page information: {title}</h2>
      {client && open.length > 0 && (
        <p>
          <button type="button" className="mini" disabled={busy} onClick={verify} title="Another model gives its own verdict on the records no person has settled; it never verifies its own work, and a person's verdict stays final">Verify with another model</button>
          {said && <span className="wiki-muted"> {said}</span>}
        </p>
      )}
      <table className="wiki-table">
        <thead><tr><th>Record</th><th>Written by</th><th>Last edited</th><th>Changes</th><th>Verification</th><th>Sources</th></tr></thead>
        <tbody>
          {info.records.map((r) => (
            <tr key={r.id}>
              <td>{r.kind.replace(/-/g, " ")}: {r.title}</td>
              <td>{r.writtenBy} {when(r.writtenAt)}</td>
              <td>{r.lastBy ? `${r.lastBy} ${when(r.lastAt)}` : "same"}</td>
              <td>{r.changes}</td>
              <td className={r.verification.startsWith("disputed") ? "wiki-missing" : undefined}>{r.verification}{r.stale ? " (stale)" : ""}{r.verdicts ? <div className="wiki-meta">{r.verdicts}</div> : null}</td>
              <td>{r.sources.join(" · ") || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p><b>Summary:</b> {info.summary}</p>
    </div>
  );
}
