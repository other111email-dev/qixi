/**
 * Part search as the "distributors" table source (PLAN §5.12, D0092, D0101, D0141): a search box above
 * the table viewer, no window of its own. Search the
 * distributors the person set up with their own keys, through the Zhinü
 * server (web pages can't call them directly). One row per part, merged
 * across distributors; sortable by stock, price at a quantity, package and
 * lifecycle. A row opens its offers; Use this part sets the chosen symbol's
 * fields by one command (undoable, with where the data came from). Without
 * keys, offline or without a server it still finds parts already used,
 * cached or in the libraries, and says so.
 */
import {
  bestOffer, datasheetTarget, designParts, filterForPart, LIFECYCLE_LABEL, partFit, partTarget, targetLabel, matchesQuery, mergeResults, PART_SEARCH_SCHEMA_VERSION, type PartProviderInfo, type PartResult,
  type JlcListStatus, type PartSearchResponse, partQuery, partSearchTable, partsTable, sourceLabel, type DataTable, type TableAction, unitPriceAt, usePartCommand, usePartFields,
} from "@zhinu/core";
import { clockTime } from "@qixi/workbench";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useZhinu } from "../../context.tsx";
import { can } from "../../role.ts";
import { type OpenTab, openDatasheet } from "../../workbench/tabs.ts";
import { TableView, toast } from "../TableView.tsx";
import { openLibrary } from "../../LibraryView.tsx";
import { LinkBar, openWebPage as openPage, productLinkIn, ShopLinks } from "../../workbench/web-links.tsx";

const USE: TableAction = { id: "use", label: "Use this part", primary: true, right: "edit_design" };
/** Save the part as a cell of a workspace library (D0231): the library view's Add to library form. */
const ADD: TableAction = { id: "add-to-library", label: "Add to library…", title: "Make it a cell of one of your libraries: a KiCad symbol and footprint with this part's MPN, LCSC and datasheet", right: "edit_design" };

export function DistributorsSource(p: OpenTab) {
  const z = useZhinu();
  const client = z.src.client;
  const parts = useMemo(() => (z.project ? partsTable(z.project).rows : []), [z.project]);
  const [target, setTarget] = useState<string>(p.part ?? "");
  const targetRow = parts.find((r) => r.id === target);
  const targetUuid = targetRow?.parts?.[0]?.uuid;
  const startQuery = p.query ?? (targetRow ? partQuery(targetRow.cells, symbolOf(z.project, targetUuid)?.libId) : "");
  const [query, setQuery] = useState(startQuery);
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<PartSearchResponse>();
  const [error, setError] = useState<string>();
  const [keys, setKeys] = useState(false);
  // Results of another kind or pin count than the part (D0209): left out, shown on request.
  const [showHidden, setShowHidden] = useState(false);
  const editable = !!client && can(client, "edit_design");
  // A pasted or shared product link (D0146): its part bar, until closed.
  const [link, setLink] = useState(p.link);
  useEffect(() => setLink(p.link), [p.link]);

  // Opened again for another part (Find part on U3): follow it.
  useEffect(() => {
    if (p.part) setTarget(p.part);
    if (p.query !== undefined) setQuery(p.query);
  }, [p.part, p.query]);
  // One part selected on the schematic: that's the one Use this part is for.
  useEffect(() => {
    if (!client) return;
    return client.on("selection", (sel) => {
      const syms = sel?.anchors.filter((a) => a.type === "symbol") ?? [];
      if (syms.length !== 1) return;
      const row = parts.find((r) => r.parts?.some((x) => x.uuid === syms[0]!.id));
      if (row) setTarget(row.id);
    });
  }, [client, parts]);

  const search = useCallback(async (q: string, n: number, offline = false, forUuid = targetUuid) => {
    if (!q.trim()) return;
    setBusy(true);
    setError(undefined);
    setShowHidden(false);
    try {
      // For a part (D0209): only parts of its kind and pin count.
      if (client) setRes(await client.call("parts.search", { query: q, qty: n, limit: 25, ...(offline ? { offline } : {}), ...(forUuid ? { part: forUuid } : {}) }));
      else {
        // No Qixi server (the offline web app): only the open design's parts.
        const at = new Date().toISOString();
        const all = z.project ? mergeResults([designParts(z.project, at).filter((r) => matchesQuery(r, q))]) : [];
        const t = z.project && forUuid ? partTarget(z.project, forUuid) : undefined;
        const fit = t ? filterForPart(all, t) : { results: all, hidden: [] };
        setRes({
          schemaVersion: PART_SEARCH_SCHEMA_VERSION, query: q, qty: n, results: fit.results, providers: [], offline: true, message: "No Qixi server here, so only this cell's parts are searched: distributors can't be called from a web page.", at,
          ...(t ? { for: { ref: t.ref, ...(t.kind ? { kind: t.kind } : {}), ...(t.pins ? { pins: t.pins } : {}), label: targetLabel(t) }, hidden: fit.hidden } : {}),
        });
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [client, z.project, targetUuid]);

  // Opened with something to search for: search right away.
  useEffect(() => {
    if (startQuery) void search(startQuery, qty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.query, p.part]);

  const shown = useMemo(() => (res ? [...res.results, ...(showHidden ? (res.hidden ?? []).map((h) => h.result) : [])] : []), [res, showHidden]);
  const table = useMemo<DataTable>(() => {
    const t = res ? partSearchTable(shown, res.qty, res.at) : { kind: "search" as const, columns: partSearchTable([], qty, "").columns, rows: [] };
    return { ...t, title: res ? `Distributors: ${res.query}` : "Distributors", actions: [USE, ...(client ? [ADD] : [])] };
  }, [res, shown, qty]);
  const byKey = useMemo(() => new Map(shown.map((r) => [r.key, r])), [shown]);

  const look = (key: string) => void client?.call("parts.remember", { key }).catch(() => undefined);
  const use = async (r: PartResult) => {
    if (!client || !z.project || !targetUuid) return;
    // Another kind of part or pin count (D0209): never applied without saying so.
    const t = partTarget(z.project, targetUuid);
    const fit = t ? partFit(t, r) : { ok: true, problems: [] };
    if (!fit.ok && !window.confirm(`${fit.problems.join(". ")}.\n\nPut ${r.mpn}'s part number on ${target} anyway? ${target} keeps its symbol.`)) return;
    try {
      const cmd = usePartCommand(z.project, targetUuid, r);
      if (!cmd) return toast(`${target} already has ${r.mpn}'s fields.`);
      await client.call("dispatch", { commands: [cmd as never], why: `Use this part: ${r.mpn} for ${target}` });
      await client.call("parts.remember", { key: r.key, used: true }).catch(() => undefined);
      toast(`${target}: ${Object.entries((cmd.args as { fields: Record<string, string> }).fields).map(([k, v]) => `${k} = ${v}`).join(", ")}. Undo puts it back.`);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const status = res && (
    <div className="parts-status" role="status">
      {res.providers.filter((x) => !["cache", "design", "library"].includes(x.id) || x.count).map((x) => (
        <span key={x.id} className={`chip${x.ok ? "" : " chip-stale"}`} title={x.message ?? ""}>{sourceLabel(x.id)} {x.ok ? x.count : "✕"}</span>
      ))}
      {res.message && <span className="muted">{res.message}</span>}
      {res.for && (
        <span className="muted" data-testid="parts-for">
          Only parts that fit {res.for.ref}{res.for.label ? ` (${res.for.label})` : ""}.
          {res.hidden?.length ? <> {res.hidden.length} of another kind left out{" "}<button type="button" className="link" onClick={() => setShowHidden(!showHidden)} title={res.hidden.slice(0, 8).map((h) => h.why).join("\n")}>{showHidden ? "hide them" : "show them"}</button></> : null}
        </span>
      )}
    </div>
  );

  return (
    <TableView
      table={table}
      prefsKey="search"
      className="parts-panel"
      link={false}
      exportName={res ? `parts ${res.query}` : "parts"}
      top={
        <>
          <form className="wb-bar" onSubmit={(e) => { e.preventDefault(); void search(query, qty); }}>
            <input data-kept className="parts-query" value={query} onChange={(e) => setQuery(e.target.value)} onPaste={(e) => { const u = productLinkIn(e.clipboardData.getData("text")); if (u) (e.preventDefault(), setLink(u)); }} placeholder="Part number or description, e.g. LM358DR or 10k 0603" aria-label="Search parts" />
            <label className="muted">Qty <input type="number" min={1} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))} aria-label="Quantity" style={{ width: "5em" }} /></label>
            <button type="submit" className="primary" disabled={busy || !query.trim()}>{busy ? "Searching…" : "Search"}</button>
            <button type="button" className="mini" disabled={busy || !query.trim() || !client} onClick={() => void search(query, qty, true)} title="Search only this computer: parts you looked at or used before, this cell, your libraries">Offline</button>
            <span className="wb-sep" />
            <label className="muted" title="The part Use this part puts the fields on (select one on the schematic, or pick it here)">
              For{" "}
              <select value={target} onChange={(e) => { setTarget(e.target.value); const u = parts.find((r) => r.id === e.target.value)?.parts?.[0]?.uuid; if (res) void search(res.query, qty, false, u); }} aria-label="Use this part for">
                <option value="">(choose a part)</option>
                {parts.map((r) => <option key={r.id} value={r.id}>{r.id}{r.cells["Value"] ? ` · ${r.cells["Value"]}` : ""}</option>)}
              </select>
            </label>
            <span className="wb-sep" />
            <button type="button" className={`chip${keys ? " on" : ""}`} aria-pressed={keys} onClick={() => setKeys(!keys)} disabled={!client} title="Your own Digi-Key, Mouser, Octopart and LCSC keys, and the JLC parts list">Keys</button>
            <span className="wb-sep" />
            <ShopLinks query={query} />
          </form>
          {link && <LinkBar url={link} onClose={() => setLink(undefined)} />}
          {keys && client && <KeysPanel />}
        </>
      }
      above={
        <>
          {error && <div className="wb-message error" role="alert">{error}</div>}
          {status}
        </>
      }
      empty={!res ? (!error ? <div className="wb-message">Search Digi-Key, Mouser and Octopart with your own keys (Keys), or parts you already use, libraries and the cache without them. Only what you type is sent to them.</div> : null) : <div className="wb-message">Nothing found for “{res.query}”.</div>}
      canAct={(a, row) => {
        const r = byKey.get(row.id);
        if (!r) return "Not found";
        if (a.id === ADD.id) return !editable ? "Your role can't make library parts" : r.sources.every((s) => s === "library") ? "A library symbol, not a part you can buy" : true;
        const changes = targetUuid && z.project ? Object.keys(usePartFields(r, symbolOf(z.project, targetUuid)?.fields ?? {})).length : 0;
        if (!editable) return "Your role can't edit the cell";
        if (r.sources.every((s) => s === "library")) return "A library symbol, not a part you can buy";
        if (!targetUuid) return "Choose the part it's for (select it on the schematic)";
        if (!changes) return `${target} already has these fields`;
        return true;
      }}
      onAction={(a, row) => {
        const r = byKey.get(row.id);
        if (!r) return;
        if (a.id === ADD.id) return void (look(r.key), openLibrary({ add: { key: r.key, mpn: r.mpn } }));
        void use(r);
      }}
      cell={(row, c) => {
        const r = byKey.get(row.id);
        const misfit = c.key === "MPN" ? res?.hidden?.find((h) => h.result.key === row.id)?.why : undefined;
        if (misfit) return <>{row.cells[c.key]} <span className="stale" title={misfit}>other kind</span></>;
        if (c.key === "MPN" && r?.datasheet && datasheetTarget(r.datasheet))
          return <>{row.cells[c.key]} <button className="link" onClick={() => { look(r.key); openDatasheet({ ...datasheetTarget(r.datasheet!)!, title: `${r.mpn} datasheet` }); }} title="Datasheet">PDF</button></>;
        if (c.key === "Updated" && row.cells["Updated"]?.startsWith("stale")) return <span className="stale">{row.cells[c.key]}</span>;
        return undefined;
      }}
      detail={(row) => { const r = byKey.get(row.id); return r ? <Details r={r} qty={res!.qty} onPage={(u) => { look(r.key); openPage(u); }} /> : undefined; }}
      onOpenDetail={(row) => look(row.id)}
    />
  );
}

export function symbolOf(project: ReturnType<typeof useZhinu>["project"], uuid: string | undefined) {
  if (!project || !uuid) return undefined;
  for (const s of Object.values(project.sheets)) for (const sym of s.symbols) if (sym.uuid === uuid) return sym;
  return undefined;
}

function Details({ r, qty, onPage }: { r: PartResult; qty: number; onPage(url: string): void }) {
  const best = bestOffer(r, qty);
  return (
    <div className="parts-offers">
      <table className="data-table">
        <thead>
          <tr><th>Distributor</th><th>Part number</th><th>Packaging</th><th>Stock</th><th>MOQ</th><th>Price breaks</th><th>@ {qty}</th><th /></tr>
        </thead>
        <tbody>
          {r.offers.map((o, i) => {
            const at = unitPriceAt(o, qty);
            return (
              <tr key={i} className={o === best?.offer ? "best" : ""}>
                <td>{o.distributor}{o.via !== "digikey" && o.via !== "mouser" ? <span className="muted"> · via {sourceLabel(o.via)}</span> : null}</td>
                <td>{o.sku ?? ""}</td>
                <td>{o.packaging ?? ""}</td>
                <td className="num">{o.stock ?? "?"}</td>
                <td className="num">{o.moq ?? ""}</td>
                <td>{o.prices.map((b) => `${b.qty}+ ${b.price}`).join(" · ")} {o.currency ?? ""}</td>
                <td className="num">{at !== undefined ? `${at} ${o.currency ?? ""}` : ""}</td>
                <td>{o.url && <button className="link" onClick={() => onPage(o.url!)} title="Product page">Page ↗</button>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="muted parts-params">
        {r.lifecycleText && r.lifecycleText !== LIFECYCLE_LABEL[r.lifecycle] ? <span>Lifecycle: {r.lifecycleText} · </span> : null}
        {r.parameters.map((x) => `${x.name}: ${x.value}`).join(" · ")}
        <div>From {r.sources.map(sourceLabel).join(", ")}, fetched {clockTime(r.fetchedAt)}.{r.usedBy?.length ? ` Used by ${r.usedBy.join(", ")}.` : ""}</div>
      </div>
    </div>
  );
}

/** Add, test and remove the person's own distributor keys. They go to the server once and never come back. */
function KeysPanel() {
  const z = useZhinu();
  const client = z.src.client!;
  const [list, setList] = useState<PartProviderInfo[]>();
  const [draft, setDraft] = useState<Record<string, Record<string, string>>>({});
  const [note, setNote] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [busy, setBusy] = useState<string>();
  const admin = can(client, "admin");
  useEffect(() => {
    void client.call("parts.providers", {}).then(setList, (e: Error) => toast(e.message));
  }, [client]);
  const run = async (id: string, f: () => Promise<{ ok: boolean; text: string }>) => {
    setBusy(id);
    try {
      setNote({ ...note, [id]: await f() });
    } catch (e) {
      setNote({ ...note, [id]: { ok: false, text: (e as Error).message } });
    } finally {
      setBusy(undefined);
      setList(await client.call("parts.providers", {}));
    }
  };
  if (!list) return <div className="parts-keys muted">Loading…</div>;
  const where = list[0]?.storage === "keychain" ? "Keys are kept in your computer's keychain." : "Keys are kept in part-keys.json in Zhinü's settings folder, readable only by you.";
  return (
    <div className="parts-keys">
      <div className="muted">Your own keys, free from each distributor. Only what you search for is sent to them, never your design. {where} They never go into design files or the chat.</div>
      {list.map((p) => (
        <form key={p.id} className="parts-key" data-provider={p.id} onSubmit={(e) => { e.preventDefault(); void run(p.id, async () => { await client.call("parts.setKey", { provider: p.id, credentials: draft[p.id] ?? {} }); setDraft({ ...draft, [p.id]: {} }); return { ok: true, text: "Saved and working." }; }); }}>
          <div className="parts-key-head">
            <strong>{p.label}</strong>{" "}
            <span className={`chip${p.configured ? (p.lastError ? " chip-stale" : " on") : ""}`}>{p.configured ? (p.lastError ? "problem" : "set up") : "no key"}</span>{" "}
            <button type="button" className="link" onClick={() => openPage(p.signup)} title={p.signup}>Get a key ↗</button>
          </div>
          <div className="muted">{p.note}</div>
          {p.lastError && <div className="error-text">{p.lastError}</div>}
          {admin && (
            <div className="parts-key-fields">
              {p.fields.map((f) => (
                <input
                  key={f.key}
                  type={f.secret ? "password" : "text"}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={p.configured && !f.optional ? `${f.label} (saved; type to replace)` : f.label}
                  aria-label={`${p.label} ${f.label}`}
                  value={draft[p.id]?.[f.key] ?? ""}
                  onChange={(e) => setDraft({ ...draft, [p.id]: { ...draft[p.id], [f.key]: e.target.value } })}
                />
              ))}
              <button type="submit" disabled={busy === p.id || !p.fields.filter((f) => !f.optional).every((f) => draft[p.id]?.[f.key]?.trim())}>{busy === p.id ? "Checking…" : "Save"}</button>
              {p.configured && <button type="button" disabled={busy === p.id} onClick={() => void run(p.id, async () => { const r = await client.call("parts.testKey", { provider: p.id }); return { ok: r.ok, text: r.message }; })}>Test</button>}
              {p.configured && <button type="button" disabled={busy === p.id} onClick={() => void run(p.id, async () => { await client.call("parts.removeKey", { provider: p.id }); return { ok: true, text: "Removed." }; })}>Remove</button>}
            </div>
          )}
          {note[p.id] && <div className={note[p.id]!.ok ? "muted" : "error-text"} role="status">{note[p.id]!.text}</div>}
        </form>
      ))}
      <JlcListRow admin={admin} />
    </div>
  );
}

/** The JLC parts list (D0179): a CSV the person brings from JLC, for basic / extended and JLC's stock, offline. */
function JlcListRow({ admin }: { admin: boolean }) {
  const z = useZhinu();
  const client = z.src.client!;
  const [status, setStatus] = useState<JlcListStatus>();
  const [note, setNote] = useState<{ ok: boolean; text: string }>();
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    void client.call("parts.jlcList.status", {}).then(setStatus, () => undefined);
  }, [client]);
  const load = async (f: File) => {
    try {
      const r = await client.call("parts.jlcList.import", { name: f.name, text: await f.text() });
      setStatus(r.status);
      setNote({ ok: true, text: `Imported ${r.parts} parts.${r.warnings.length ? ` ${r.warnings.join(" ")}` : ""}` });
    } catch (e) {
      setNote({ ok: false, text: (e as Error).message });
    }
  };
  return (
    <div className="parts-key" data-provider="jlc-list">
      <div className="parts-key-head">
        <strong>JLC parts list</strong>{" "}
        <span className={`chip${status?.imported ? " on" : ""}`}>{status?.imported ? `${status.parts} parts` : "none"}</span>{" "}
        <button type="button" className="link" onClick={() => openPage("https://jlcpcb.com/parts")} title="https://jlcpcb.com/parts">JLC parts library ↗</button>
      </div>
      <div className="muted">
        Basic or extended, and JLC's stock, for LCSC numbers, with no network: a CSV with an LCSC number column and a Library Type column, from JLC's parts library or your own.{" "}
        {status?.imported ? `From ${status.source}, imported ${status.importedAt.slice(0, 10)}: ${status.basic} basic, ${status.preferred} preferred extended, ${status.extended} extended.` : ""}
      </div>
      {admin && (
        <div className="parts-key-fields">
          <button type="button" className="mini" onClick={() => file.current?.click()}>{status?.imported ? "Replace…" : "Import…"}</button>
          {status?.imported && <button type="button" className="mini" onClick={() => void client.call("parts.jlcList.clear", {}).then((s) => { setStatus(s); setNote({ ok: true, text: "Removed." }); }, (e: Error) => setNote({ ok: false, text: e.message }))}>Remove</button>}
          <input ref={file} type="file" accept=".csv,text/csv" hidden aria-label="JLC parts list file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void load(f); }} />
        </div>
      )}
      {note && <div className={note.ok ? "muted" : "error-text"} role="status">{note.text}</div>}
    </div>
  );
}
