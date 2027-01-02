/**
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
import { Refused, useAnswer } from "../keep-typed.tsx";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SessionClient, WikiAct, WikiBlock, WikiHistoryRow, WikiInfobox, WikiInline, WikiItem, WikiResult, WikiTab } from "@zhinu/core";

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
  /** The window's title changed (the cell's name). */
  onTitle?(title: string): void;
}

type Spot = { page: string; tab: WikiTab };

const pageKeyOf = (to: string) => !/^(run|datasheet|wiki|bench):/.test(to);

export function KnowledgeWindow(p: KnowledgeWindowProps) {
  const { client } = p;
  const [where, setWhere] = useState<{ dir?: string; cell?: string }>({ ...(p.target.dir ? { dir: p.target.dir } : {}), ...(p.target.cell ? { cell: p.target.cell } : {}) });
  const [stack, setStack] = useState<Spot[]>([{ page: p.target.page ?? "home", tab: "page" }]);
  const [at, setAt] = useState(0);
  const [res, setRes] = useState<WikiResult>();
  const [error, setError] = useState<string>();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<WikiResult["hits"]>();
  const [tick, setTick] = useState(0);
  const pageRef = useRef<HTMLDivElement>(null);
  const spot = stack[at] ?? { page: "home", tab: "page" as WikiTab };

  // The app asked for another cell or page.
  useEffect(() => {
    setWhere({ ...(p.target.dir ? { dir: p.target.dir } : {}), ...(p.target.cell ? { cell: p.target.cell } : {}) });
    setStack([{ page: p.target.page ?? "home", tab: "page" }]);
    setAt(0);
    setQuery("");
    setHits(undefined);
  }, [p.target.dir, p.target.cell, p.target.page, p.target.v]);

  useEffect(() => {
    if (!client) return;
    let live = true;
    client.call("knowledge.wiki", { ...where, page: spot.page, tab: spot.tab }).then(
      (r) => {
        if (!live) return;
        setRes(r);
        setError(undefined);
        p.onTitle?.(`${r.name} · Knowledge`);
      },
      (e: Error) => live && setError(e.message),
    );
    return () => void (live = false);
  }, [client, where.dir, where.cell, spot.page, spot.tab, tick]);

  // Live: a change to the knowledge base (an agent's write, a save) shows without reopening.
  useEffect(() => {
    if (!client) return;
    return client.on("kbChanged", () => setTick((t) => t + 1));
  }, [client]);

  useEffect(() => {
    pageRef.current?.scrollTo?.({ top: 0 });
  }, [spot.page, spot.tab]);

  const go = useCallback((page: string, tab: WikiTab = "page") => {
    setStack((s) => [...s.slice(0, at + 1), { page, tab }]);
    setAt((a) => a + 1);
    setHits(undefined);
  }, [at]);

  const cellInfo = res ? { dir: res.dir, name: res.name, open: res.open } : { dir: where.dir ?? "", name: "", open: false };
  const act = (a: WikiAct) => {
    if (a.act === "wiki") {
      setWhere({ dir: a.dir });
      setStack([{ page: a.page ?? "home", tab: "page" }]);
      setAt(0);
      return;
    }
    p.onAct(a, cellInfo);
  };
  /** A link: a page here; a run, a datasheet, another cell's wiki act. */
  const follow = (to: string) => {
    if (pageKeyOf(to)) {
      go(to);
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
    if (kind === "datasheet" && !/^\d+$/.test(rest)) return p.onAct({ act: "datasheet", target: rest }, cellInfo);
    if (kind === "wiki" || kind === "bench") return act({ act: "wiki", dir: rest });
  };

  const search = (q: string) => {
    setQuery(q);
    if (!client || !q.trim()) return setHits(undefined);
    client.call("knowledge.wiki", { ...where, page: spot.page, search: q }).then((r) => setHits(r.hits ?? []), () => setHits([]));
  };

  const page = res?.page;
  const isIndex = !!page?.index;
  const crumbs = [res?.name ?? "", ...(page?.crumbs ?? [])].filter(Boolean).join(" › ");
  return (
    <div className="wiki">
      <div className="wiki-bar">
        <button type="button" className="mini" title="Back" aria-label="Back" disabled={at <= 0} onClick={() => setAt((a) => Math.max(0, a - 1))}>‹</button>
        <button type="button" className="mini" title="Forward" aria-label="Forward" disabled={at >= stack.length - 1} onClick={() => setAt((a) => Math.min(stack.length - 1, a + 1))}>›</button>
        <span className="wiki-title">Knowledge</span>
        <span className="wiki-crumbs" title={crumbs}>{crumbs}</span>
        <input className="wiki-search" type="search" placeholder="Search knowledge" aria-label="Search knowledge" value={query} onChange={(e) => search(e.target.value)} />
      </div>
      <div className="wiki-body">
        <nav className="wiki-nav" aria-label="Knowledge indexes">
          {(res?.nav ?? []).map((n) => (
            <div key={n.key}>
              {n.sep && <div className="wiki-sep" />}
              <button type="button" className={`wiki-nav-row${page?.under === n.key ? " on" : ""}`} onClick={() => go(n.key)}>
                <span>{n.label}</span>
                {n.count !== undefined && <span className="wiki-count">{n.count}</span>}
              </button>
            </div>
          ))}
        </nav>
        <div className="wiki-main">
          {!isIndex && page && !hits && (
            <div className="wiki-tabs" role="tablist">
              <button type="button" role="tab" className={`wiki-tab${spot.tab === "page" || spot.tab === "info" ? " on" : ""}`} onClick={() => go(spot.page, "page")}>{spot.page === "home" ? "Home" : "Page"}</button>
              <button type="button" role="tab" className={`wiki-tab${spot.tab === "talk" ? " on" : ""}`} onClick={() => go(spot.page, "talk")}>Talk</button>
              <span className="wiki-tabs-sp" />
              <button type="button" role="tab" className={`wiki-tab${spot.tab === "history" ? " on" : ""}`} onClick={() => go(spot.page, "history")}>History</button>
            </div>
          )}
          <div className="wiki-page" ref={pageRef}>
            {error && <p className="wiki-muted">{error}</p>}
            {hits && <Hits hits={hits} query={query} onGo={(k) => go(k)} />}
            {!hits && page && spot.tab === "page" && <Article page={page} isIndex={isIndex} mode={p.mode} setMode={p.setMode} follow={follow} act={act} onInfo={() => go(spot.page, "info")} />}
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
        : <a key={i} className="wiki-link" href={`#${x.to}`} onClick={(e) => { e.preventDefault(); follow(x.to); }}>{x.text}</a>,
      )}
    </>
  );
}

function Infobox({ box, follow, act }: { box: WikiInfobox; follow(to: string): void; act(a: WikiAct): void }) {
  return (
    <aside className="wiki-infobox" aria-label={`${box.title}: infobox`}>
      <div className="wiki-ib-title">{box.title}</div>
      {box.rows.map((r, i) =>
        "section" in r ? <div key={i} className="wiki-ib-sec">{r.section}</div>
        : (
          <div key={i} className="wiki-ib-row">
            <span className="wiki-ib-lab">{r.label}</span>
            <span className={r.missing ? "wiki-missing" : undefined}><Inl xs={r.value} follow={follow} /></span>
          </div>
        ),
      )}
      {box.pills.length > 0 && (
        <>
          <div className="wiki-ib-sec wiki-ib-qixi">In Qixi</div>
          <div className="wiki-ib-pills">
            {box.pills.map((x, i) => <button key={i} type="button" className="chip" title={x.hint} onClick={() => act(x.do)}>{x.label}</button>)}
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

function Block({ b, mode, follow }: { b: WikiBlock; mode: "list" | "tiles"; follow(to: string): void }) {
  if ("h" in b) return <h3>{b.h}</h3>;
  if ("p" in b) return <p className={b.muted ? "wiki-muted" : undefined}><Inl xs={b.p} follow={follow} /></p>;
  if ("math" in b) return <MathBlock tex={b.math} />;
  if ("list" in b) {
    const L = b.ordered ? "ol" : "ul";
    return <L>{b.list.map((x, i) => <li key={i}><Inl xs={x} follow={follow} /></li>)}</L>;
  }
  if ("table" in b) return (
    <table className="wiki-table">
      <thead><tr>{b.table.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{b.table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j === 2 && typeof c[0] === "string" && c[0].startsWith("Missing") ? "wiki-missing" : undefined}><Inl xs={c} follow={follow} /></td>)}</tr>)}</tbody>
    </table>
  );
  return <Items items={b.items} mode={mode} follow={follow} />;
}

function Article(p: { page: NonNullable<WikiResult["page"]>; isIndex: boolean; mode: "list" | "tiles"; setMode(m: "list" | "tiles"): void; follow(to: string): void; act(a: WikiAct): void; onInfo(): void }) {
  const { page } = p;
  const hasItems = page.blocks.some((b) => "items" in b);
  return (
    <article className="wiki-art">
      {!p.isIndex && <a className="wiki-link wiki-toplink" href="#info" onClick={(e) => { e.preventDefault(); p.onInfo(); }}>Page information</a>}
      <div className="wiki-idxbar">
        <h2>{page.title}</h2>
        {hasItems && (
          <span className="wiki-mode" role="group" aria-label="Show as">
            <button type="button" className={`chip${p.mode === "list" ? " on" : ""}`} aria-pressed={p.mode === "list"} onClick={() => p.setMode("list")}>List</button>
            <button type="button" className={`chip${p.mode === "tiles" ? " on" : ""}`} aria-pressed={p.mode === "tiles"} onClick={() => p.setMode("tiles")}>Tiles</button>
          </span>
        )}
      </div>
      {page.lede && <p className="wiki-lede"><Inl xs={page.lede} follow={p.follow} /></p>}
      {page.infobox && <Infobox box={page.infobox} follow={p.follow} act={p.act} />}
      {page.blocks.map((b, i) => <Block key={i} b={b} mode={p.mode} follow={p.follow} />)}
    </article>
  );
}

function Hits({ hits, query, onGo }: { hits: NonNullable<WikiResult["hits"]>; query: string; onGo(k: string): void }) {
  return (
    <div className="wiki-art">
      <h2>Search: {query}</h2>
      {!hits.length && <p className="wiki-muted">Nothing in this cell's knowledge matches.</p>}
      <ul>{hits.map((h) => <li key={h.key}><a className="wiki-link" href={`#${h.key}`} onClick={(e) => { e.preventDefault(); onGo(h.key); }}>{h.title}</a>{h.line ? ` · ${h.line}` : ""}</li>)}</ul>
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
