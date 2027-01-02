/**
 * Open… (batch 31 f4 / f7, Qixi Q0017): the shared pop-up file browser. Places on the left: Recent runs (every cell,
 * newest first, with units' captures, D0505), Cells (each with its runs and captures), Knowledge base, This computer (the person only, never an agent). A run
 * is shown by what it is ("tran · 04:31 · divider") with its path under it. Typing filters; Enter opens; arrows
 * move; Escape closes. Folders whose only child is a folder come as one row (VS Code's compact folders, f7).
 *
 * Ben, 2026-12-09: "i'm thinking just a file browser that pops up. then to help people find stuff, we should have
 * sims be placed in somewhere logical". Built to the approved mockup apps/zhinu/docs/mockups/plot-names-batch-31.html
 * (Open… at the bottom). Nothing in it reads the cell open elsewhere: the Plot (f4) mounts it, Niulang can open STEP
 * or STL with it later.
 *
 * Cells (b16, D0513; mockup apps/zhinu/docs/mockups/open-cell-results-batch-33.html, revised to Ben's comments, not
 * approved in words): Ben, 2026-12-11: "clicking that cell should immediately show only the sims related that cell,
 * instead of show one child link which then brings me to knowledge base". Each cell says what it has; With results (on
 * by default) hides cells with no runs or captures of their own, the open cell's project first. A picked cell shows
 * one Runs list, newest first (the agent's quick checks marked in their line), then Captures; a one-point run is one
 * row and opens at once (in its saved view, if any); a run with several points has ▸ and lists its points in place,
 * each with Plot, and Plot all. The folder is one link at the bottom. Only the cell's own runs.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { type BrowseListing, cellNameOf, type Methods, type OpenPlaces, type PlaceCell, type RecentCapture, type RecentRun, type RunPoint } from "@zhinu/core";
import { hasPlot, runWords, sortRuns, withoutWords } from "./open-runs.ts";

/** What the person chose: a file in the knowledge base (relative path) or on This computer (absolute). */
export type OpenChoice =
  /** `also`: more files opened with it as one family (a run's Plot all, b16), knowledge-base paths. */
  | { place: "kb"; path: string; run?: RecentRun; also?: string[] }
  | { place: "computer"; path: string; dir: string; name: string };

export type OpenPlace = "runs" | "cells" | "kb" | "computer";

/** The session calls the dialog makes (any Zhinü or Niulang client). */
export interface OpenDialogClient {
  call<M extends "files.openPlaces" | "files.browse">(method: M, params: Methods[M]["params"]): Promise<Methods[M]["result"]>;
}

export interface OpenDialogProps {
  client: OpenDialogClient;
  /** The heading (default "Open a run or file"). */
  title?: string;
  /** Files that can be opened; others are listed greyed. Default: every file. */
  accept?: (name: string) => boolean;
  /** What accept takes, in words, for the filter's placeholder ("Filter: tran, preamp, .csv…"). */
  placeholder?: string;
  /** Places offered, in order (default all four; This computer only when the server offers it to this person). */
  places?: OpenPlace[];
  /** The place it opens on (default the first). */
  start?: OpenPlace;
  /** The open cell's folder in the knowledge base, if any: Cells lists its project first (b16). Nothing else reads it. */
  near?: string;
  onOpen(choice: OpenChoice): void;
  onClose(): void;
}

const PLACE_NAMES: Record<OpenPlace, string> = { runs: "Recent runs", cells: "Cells", kb: "Knowledge base", computer: "This computer" };

/** "today, Ben" / "2026-12-08, claude-opus-5-5": when and who, short. */
function whenWho(r: RecentRun): string {
  const day = r.at?.slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  return [day ? (day === today ? "today" : day) : undefined, r.by].filter(Boolean).join(", ");
}

/** Does the row match what was typed? Every word, anywhere in its words or path. */
const matches = (q: string, ...hay: (string | undefined)[]) => {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const text = hay.filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => text.includes(w));
};

/** "2026-12-11 21:39": a run's date and time, short (b16). */
function stamp(r: RecentRun): string {
  const m = r.path.split("/").pop()!.match(/^(\d{4}-\d\d-\d\d)_(\d\d)-(\d\d)/);
  if (m) return `${m[1]} ${m[2]}:${m[3]}`;
  return r.at ? r.at.slice(0, 16).replace("T", " ") : "";
}

/** A run's line in a cell (b16): when, who, a quick check or its config, its points, a saved view. */
function runMeta(r: RecentRun): string {
  return [
    stamp(r),
    r.scratch ? undefined : r.config ?? "As drawn",
    r.by,
    r.scratch ? "quick check" : undefined,
    r.pointList ? `${r.pointList.length} points${r.varies ? ` · ${r.varies}` : ""}` : undefined,
    r.savedView ? "saved view" : undefined,
  ].filter(Boolean).join(" · ");
}

type Row =
  | { kind: "run"; run: RecentRun; inCell?: boolean; /** Earlier runs of the same simulation folded under it (D0587). */ earlier?: number; /** It is one of those. */ sub?: boolean }
  /** "2 failed runs: show" (D0587): the runs with nothing to plot come under it. */
  | { kind: "without"; words: string; count: number }
  /** A point of a run with several, under it (b16). */
  | { kind: "point"; run: RecentRun; point: RunPoint }
  /** A multi-point run's Plot all (b16). */
  | { kind: "plotAll"; run: RecentRun }
  /** A heading in a list (a project, Runs, Captures): not picked. */
  | { kind: "head"; label: string }
  /** "38 cells with nothing to plot yet: All cells shows them" (b16). */
  | { kind: "hidden"; count: number }
  /** A line of words in the list ("No runs or captures of this cell yet."): not picked. */
  | { kind: "note"; text: string }
  /** A unit's capture (batch 31 P, D0505), beside the runs. */
  | { kind: "capture"; capture: RecentCapture }
  | { kind: "cell"; cell: PlaceCell; runs: number; captures: number; /** Its runs with nothing to plot, in words. */ without?: string; last?: string }
  | { kind: "entry"; name: string; dir: boolean; size?: number; ok: boolean }
  | { kind: "browse"; label: string; place: "kb"; dir: string };

/** How long a folder may take before the dialog says it's slow (batch 34 e1, t4: about 10 s). */
export const BROWSE_SLOW_MS = 10_000;

const fmtSize = (n?: number) => (n === undefined ? "" : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n > 1e3 ? `${Math.round(n / 1e3)} kB` : `${n} B`);

export function OpenDialog({ client, title = "Open a run or file", accept = () => true, placeholder = "Filter: tran, divider, .csv…", places: wanted = ["runs", "cells", "kb", "computer"], start, near, onOpen, onClose }: OpenDialogProps) {
  const [places, setPlaces] = useState<OpenPlaces>();
  const [error, setError] = useState<string>();
  const [place, setPlace] = useState<OpenPlace>(start ?? wanted[0] ?? "runs");
  /** In Cells: the cell picked (its runs shown). */
  const [cell, setCell] = useState<PlaceCell>();
  /** In Knowledge base / This computer: the folder listed. */
  const [listing, setListing] = useState<BrowseListing>();
  const [query, setQuery] = useState("");
  /** Cells: only those with runs or captures of their own (b16; on by default). */
  const [withResults, setWithResults] = useState(true);
  /** Runs with several points opened in place (▸, b16), by path. */
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  /** Simulations whose earlier runs are shown, by the newest run's path; and the runs with nothing to plot (D0587). */
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const [showWithout, setShowWithout] = useState(false);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    client.call("files.openPlaces", {}).then((p) => live && setPlaces(p), (e: Error) => live && setError(/unknown method/i.test(e.message) ? "This server is older than the Open… dialog: update Zhinü." : e.message));
    return () => void (live = false);
  }, [client]);

  // Only the latest listing asked for is shown: a slow one (the home folder, on a busy machine) arriving after a typed
  // path's must not replace it or clear the filter (batch 31 review: the full e2e run).
  // Nor clear what was typed while it loaded.
  const asked = useRef(0);
  const typing = useRef(0);
  /** The folder being asked for (batch 34 e1, t4): "Loading…" until it comes, never "Empty folder." for the old place. */
  const [loading, setLoading] = useState<{ place: "kb" | "computer"; dir?: string; slow?: boolean }>();
  const slowTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(slowTimer.current), []);
  const browse = (p: "kb" | "computer", dir?: string) => {
    setError(undefined);
    const n = ++asked.current;
    const t = typing.current;
    setLoading({ place: p, ...(dir !== undefined ? { dir } : {}) });
    clearTimeout(slowTimer.current);
    // Over BROWSE_SLOW_MS: say so (Ben, t4: "slow is still issue"). The answer still replaces it if it comes.
    slowTimer.current = setTimeout(() => n === asked.current && setLoading((l) => l && { ...l, slow: true }), BROWSE_SLOW_MS);
    const done = () => {
      clearTimeout(slowTimer.current);
      setLoading(undefined);
    };
    client.call("files.browse", { place: p, ...(dir !== undefined ? { dir } : {}) }).then(
      (l) => {
        if (n !== asked.current) return;
        done();
        setPlace(p);
        setListing(l);
        if (typing.current === t) setQuery("");
        setAt(0);
        input.current?.focus();
      },
      (e: Error) => {
        if (n !== asked.current) return;
        done();
        setError(`Couldn't list ${dir ?? (p === "kb" ? "the knowledge base" : "this folder")}: ${e.message}`);
      },
    );
  };
  // Opening straight on a folder place lists it.
  useEffect(() => {
    if (place === "kb" || place === "computer") browse(place);
  }, []);

  const offered = wanted.filter((p) => p !== "computer" || places?.computer);
  const rows: Row[] = useMemo(() => {
    if (!places) return [];
    const caps = (c?: PlaceCell): Row[] => (places.captures ?? []).filter((x) => (!c || x.cellPath === c.path) && accept(x.path.split("/").pop()!) && matches(query, x.label, x.path)).map((x) => ({ kind: "capture" as const, capture: x }));
    // Runs and captures together, newest first (a capture's time from its name, D0116).
    const when = (r: Row) => (r.kind === "run" ? r.run.at ?? r.run.path.split("/").pop()! : r.kind === "capture" ? r.capture.at ?? "" : "");
    const words = (r: RecentRun) => [r.label, r.path, r.by, r.name, r.why, r.error && `failed ${r.error}`];
    /** Runs as rows (D0587): the newest of each simulation, then the line for those with nothing to plot. What was searched for is found wherever it is, in time order. */
    const sorted = (runs: RecentRun[], row: (r: RecentRun) => Row[]): { rows: Row[][]; without: Row[] } => {
      if (query) return { rows: runs.map(row), without: [] };
      const { groups, without } = sortRuns(runs);
      return {
        rows: groups.map(({ run, earlier }) => {
          const [first, ...rest] = row(run);
          const more = earlier.length && unfolded.has(run.path) ? earlier.flatMap(row).map((r) => (r.kind === "run" ? { ...r, sub: true } : r)) : [];
          return [{ ...first!, ...(earlier.length ? { earlier: earlier.length } : {}) } as Row, ...rest, ...more];
        }),
        without: without.length ? [{ kind: "without", words: withoutWords(without), count: without.length }, ...(showWithout ? without.flatMap(row) : [])] : [],
      };
    };
    if (place === "runs") {
      const { rows, without } = sorted(places.runs.filter((r) => matches(query, ...words(r))), (r) => [{ kind: "run", run: r }]);
      return [...[...rows, ...caps().map((r) => [r])].sort((a, b) => when(b[0]!).localeCompare(when(a[0]!))).flat(), ...without];
    }
    if (place === "cells") {
      if (cell) {
        // One Runs list, newest first (b16): a multi-point run opened in place lists its points and Plot all.
        const own = places.runs.filter((x) => x.cellPath === cell.path && matches(query, ...words(x), x.config, x.varies, ...(x.pointList ?? []).map((pt) => pt.label)));
        const split = sorted(own, (r) => [
          { kind: "run", run: r, inCell: true },
          ...(r.pointList && hasPlot(r) && expanded.has(r.path) ? [...r.pointList.map((pt) => ({ kind: "point" as const, run: r, point: pt })), { kind: "plotAll" as const, run: r }] : []),
        ]);
        const runs: Row[] = [...split.rows.flat(), ...split.without];
        const capt = caps(cell);
        return [
          ...(runs.length ? [{ kind: "head" as const, label: "Runs" }, ...runs] : []),
          ...(capt.length ? [{ kind: "head" as const, label: "Captures" }, ...capt] : []),
          ...(!runs.length && !capt.length ? [{ kind: "note" as const, text: query ? "Nothing matches." : `No runs or captures of ${cell.name} yet: simulate it, or browse its folder.` }] : []),
          { kind: "browse" as const, label: `Browse ${cell.name}'s ${cell.simulation ? "simulation " : ""}folder`, place: "kb" as const, dir: cell.simulation ?? cell.path },
        ];
      }
      // Each cell says what it has; With results hides the empty ones; the open cell's project first (b16).
      const all = places.cells.filter((c) => matches(query, c.name, c.project, c.path)).map((c) => {
        const own = places.runs.filter((r) => r.cellPath === c.path);
        const captures = (places.captures ?? []).filter((x) => x.cellPath === c.path).length;
        const open = own.filter(hasPlot), without = own.filter((r) => !hasPlot(r));
        return { kind: "cell" as const, cell: c, runs: open.length, captures, ...(without.length ? { without: withoutWords(without) } : {}), ...(own[0] ? { last: stamp(open[0] ?? own[0]) } : {}) };
      });
      const shown = withResults ? all.filter((c) => c.runs || c.captures || c.without) : all;
      const nearProject = near ? places.cells.find((c) => c.path === near || near.startsWith(`${c.path}/`))?.project ?? cellNameOf(near.split("/")[1] ?? "") : undefined;
      const groupOf = (c: PlaceCell) => c.project ?? (c.path.startsWith("libraries/") ? `libraries/${c.path.split("/")[1] ?? ""}` : cellNameOf(c.path));
      const groups = [...new Set(shown.map((c) => groupOf(c.cell)))].sort((a, b) => Number(b === nearProject) - Number(a === nearProject) || Number(a.startsWith("libraries/")) - Number(b.startsWith("libraries/")) || a.localeCompare(b));
      const out: Row[] = [];
      for (const g of groups) {
        out.push({ kind: "head", label: g });
        // In a group, cells with results first, newest first; then the rest by name.
        out.push(...shown.filter((c) => groupOf(c.cell) === g).sort((a, b) => (b.last ?? "").localeCompare(a.last ?? "") || a.cell.name.localeCompare(b.cell.name)));
      }
      const hidden = all.length - shown.length;
      if (hidden > 0) out.push({ kind: "hidden", count: hidden });
      return out;
    }
    if (!listing || listing.place !== place || loading) return [];
    return listing.entries.filter((e) => matches(query, e.name)).map((e) => ({ kind: "entry" as const, name: e.name, dir: e.dir, ...(e.size !== undefined ? { size: e.size } : {}), ok: e.dir || accept(e.name) }));
  }, [places, place, cell, listing, query, withResults, expanded, unfolded, showWithout, near, loading]);

  /** Rows that can be picked (headings and the hidden-cells note can't). */
  const pickable = (r: Row | undefined) => !!r && r.kind !== "head" && r.kind !== "hidden" && r.kind !== "note";
  const firstPickable = () => Math.max(0, rows.findIndex(pickable));
  useEffect(() => setAt(firstPickable()), [query, place, cell, withResults, rows.length > 0]);
  useEffect(() => {
    list.current?.querySelector(".open-row.at")?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const join = (dir: string, name: string) => (dir ? `${dir.replace(/\/$/, "")}/${name}` : name);
  const flip = (path: string, open?: boolean) => (s: ReadonlySet<string>) => {
    const next = new Set(s);
    if (open ?? !next.has(path)) next.add(path);
    else next.delete(path);
    return next;
  };
  const toggle = (path: string, open?: boolean) => setExpanded(flip(path, open));
  const choose = (row: Row | undefined) => {
    if (!row || !pickable(row)) return;
    if (row.kind === "without") return setShowWithout((v) => !v);
    // Nothing to plot (D0587): a click says the whole reason, it never looks as if it opened something.
    if (row.kind === "run" && !hasPlot(row.run)) return toggle(row.run.path);
    // A run with several points in a cell: ▸ opens its points in place (b16).
    if (row.kind === "run" && row.inCell && row.run.pointList) return toggle(row.run.path);
    if (row.kind === "run" && row.inCell) {
      // One point: it opens at once, in its saved view if it has one (b16).
      const file = row.run.files.find((f) => accept(f.split("/").pop()!));
      return file ? onOpen({ place: "kb", path: file, run: row.run }) : browse("kb", row.run.path);
    }
    if (row.kind === "point") {
      const file = row.point.files.find((f) => accept(f.split("/").pop()!));
      return file ? onOpen({ place: "kb", path: file, run: row.run }) : browse("kb", `${row.run.path}/points/${row.point.dir}`);
    }
    if (row.kind === "plotAll") {
      const files = (row.run.pointList ?? []).map((pt) => pt.files.find((f) => accept(f.split("/").pop()!))).filter((f): f is string => !!f);
      if (!files.length) return browse("kb", row.run.path);
      return onOpen({ place: "kb", path: files[0]!, run: row.run, ...(files.length > 1 ? { also: files.slice(1) } : {}) });
    }
    if (row.kind === "run") {
      const files = row.run.files.filter((f) => accept(f.split("/").pop()!));
      // A run with one file to open opens it; otherwise its folder is shown, one click from each point's files.
      if (files.length === 1) return onOpen({ place: "kb", path: files[0]!, run: row.run });
      return browse("kb", row.run.path);
    }
    if (row.kind === "capture") return onOpen({ place: "kb", path: row.capture.path });
    if (row.kind === "cell") return setCell(row.cell), setQuery("");
    if (row.kind === "browse") return browse(row.place, row.dir);
    if (!listing) return;
    if (row.dir) return browse(listing.place, join(listing.dir, row.name));
    if (!row.ok) return;
    const path = join(listing.dir, row.name);
    if (listing.place === "computer") onOpen({ place: "computer", path, dir: listing.dir, name: row.name });
    else onOpen({ place: "kb", path });
  };

  const back = () => {
    if (place === "cells" && cell) return setCell(undefined);
    if ((place === "kb" || place === "computer") && listing?.parent !== undefined) browse(listing.place, listing.parent);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") return e.preventDefault(), e.stopPropagation(), onClose();
    const step = (d: 1 | -1) => setAt((i) => {
      for (let j = i + d; j >= 0 && j < rows.length; j += d) if (pickable(rows[j])) return j;
      return i;
    });
    if (e.key === "ArrowDown") return e.preventDefault(), step(1);
    if (e.key === "ArrowUp") return e.preventDefault(), step(-1);
    // ▸ / ▾ on a run with several points (b16).
    const cur = rows[at];
    if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && !query) {
      const open = e.key === "ArrowRight";
      if (cur?.kind === "run" && cur.inCell && cur.run.pointList && hasPlot(cur.run)) return e.preventDefault(), toggle(cur.run.path, open);
      // Else its earlier runs, and the line of those with nothing to plot (D0587).
      if (cur?.kind === "run" && cur.earlier) return e.preventDefault(), setUnfolded(flip(cur.run.path, open));
      if (cur?.kind === "without") return e.preventDefault(), setShowWithout(open);
    }
    // A button reached with Tab does its own thing.
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "BUTTON") return;
    if (e.key === "Backspace" && !query) return e.preventDefault(), back();
    if (e.key === "Enter") {
      e.preventDefault();
      // A path typed on This computer (or in the knowledge base) goes there.
      if (place === "computer" && /^[~/]/.test(query.trim())) return browse("computer", query.trim());
      choose(rows[at]);
    }
  };

  const where =
    place === "cells" && cell ? `Cells › ${cell.name}${cell.project ? ` · ${cell.project}` : ""}` :
    (place === "kb" || place === "computer") && listing?.place === place ? (place === "kb" ? `Knowledge base${listing.dir ? ` / ${listing.dir}` : ""}` : listing.dir) : undefined;

  return (
    <div className="help-back" onClick={onClose}>
      <div className="help open-dialog" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <div className="open-head">
          <b>{title}</b>
          <button className="chip" onClick={onClose}>Close</button>
        </div>
        <div className="open-grid">
          <div className="open-places" role="tablist" aria-label="Places">
            {offered.map((p) => (
              <button key={p} role="tab" aria-selected={place === p} className={`open-place${place === p ? " on" : ""}`}
                onClick={() => {
                  setPlace(p);
                  setCell(undefined);
                  setQuery("");
                  if (p === "kb" || p === "computer") browse(p, p === listing?.place ? listing.dir : undefined);
                  else {
                    // A folder still on its way must not pull the dialog back to its place (e1).
                    asked.current++;
                    clearTimeout(slowTimer.current);
                    setLoading(undefined);
                  }
                  input.current?.focus();
                }}
              >
                {PLACE_NAMES[p]}
              </button>
            ))}
          </div>
          <div className="open-main">
            <input data-kept ref={input} type="text" autoFocus value={query} placeholder={place === "computer" ? "Filter, or a path: ~/Downloads, /tmp…" : place === "cells" && cell ? `Filter ${cell.name}'s results: tran, vout…` : placeholder} aria-label="Filter" onChange={(e) => (typing.current++, setQuery(e.target.value))} />
            {place === "cells" && !cell && (
              <div className="open-where chips" role="group" aria-label="Which cells">
                <button className={`chip${withResults ? " on" : ""}`} aria-pressed={withResults} onClick={() => (setWithResults(true), input.current?.focus())} title="Only cells with runs or captures of their own">With results</button>
                <button className={`chip${withResults ? "" : " on"}`} aria-pressed={!withResults} onClick={() => (setWithResults(false), input.current?.focus())} title="Every cell, with or without results">All cells</button>
              </div>
            )}
            {where && (
              <div className="open-where">
                {((place === "cells" && cell) || listing?.parent !== undefined) && <button className="mini" onClick={() => (back(), input.current?.focus())}>Up</button>}
                <span className="muted small open-path" title={where}>{where}</span>
              </div>
            )}
            {/* A click on a row leaves the focus in the filter: the keys are heard there, and a row can't have it. */}
            <div className="open-list" ref={list} role="listbox" aria-label="Files" onMouseDown={(e) => e.target !== e.currentTarget && e.preventDefault()}>
              {!places && !error && <div className="muted">Loading…</div>}
              {places && loading && (place === "kb" || place === "computer") && (
                <div className={loading.slow ? "error" : "muted"} role="status" data-testid="open-loading">
                  {loading.slow
                    ? `Still waiting for ${loading.dir ?? PLACE_NAMES[loading.place]} after ${BROWSE_SLOW_MS / 1000} s: the server is busy (a long job may be running). It will show when it comes, or pick another place.`
                    : `Loading ${loading.dir ?? PLACE_NAMES[loading.place]}…`}
                </div>
              )}
              {rows.map((row, i) => {
                const cls = `open-row${i === at ? " at" : ""}`;
                const pick = { onClick: () => (setAt(i), choose(row)), onMouseEnter: () => setAt(i), role: "option", "aria-selected": i === at };
                if (row.kind === "head") return <div key={`head:${row.label}:${i}`} className="open-head-row muted small" role="presentation">{row.label}</div>;
                if (row.kind === "note") return <div key={`note:${i}`} className="open-row open-note muted" role="presentation">{row.text}</div>;
                if (row.kind === "hidden") return (
                  <div key="hidden" className="open-row open-note muted small" role="presentation">
                    {row.count} cell{row.count === 1 ? "" : "s"} with nothing to plot yet: <button className="mini" onClick={() => setWithResults(false)}>All cells</button> shows them
                  </div>
                );
                if (row.kind === "without") return (
                  <div key="without" className={`${cls} open-without`} {...pick} data-testid="open-without" aria-expanded={showWithout}>
                    <span className="open-line"><span>{row.words}:</span><span className="mini">{showWithout ? "hide" : "show"}</span></span>
                  </div>
                );
                if (row.kind === "run" && !hasPlot(row.run)) {
                  // A run with nothing to plot (D0587): why first, never like one that opens.
                  const r = row.run, st = runWords(r), open = expanded.has(r.path);
                  return (
                    <div key={r.path} className={`${cls} open-run open-no-plot`} {...pick} data-path={r.path} aria-expanded={open}>
                      <span className="open-line">
                        <span>{row.inCell ? r.name ?? r.what : r.label}</span>
                        <span className="muted small open-meta">{row.inCell ? runMeta(r) : whenWho(r)}</span>
                        {st && <span className={`open-state ${st.cls}`}>{st.text}</span>}
                      </span>
                      {open && <div className="small open-why">{r.error ?? "There is nothing to plot in this run."}<div className="muted open-path">{r.path}/</div></div>}
                    </div>
                  );
                }
                const earlier = row.kind === "run" && row.earlier ? (
                  <button className="mini open-earlier" aria-expanded={unfolded.has(row.run.path)} title="Earlier runs of the same simulation" onClick={(e) => (e.stopPropagation(), setAt(i), setUnfolded(flip(row.run.path)), input.current?.focus())}>{row.earlier} earlier</button>
                ) : null;
                if (row.kind === "run" && row.inCell) {
                  // A run in a cell (b16): one line; ▸ when it has several points.
                  const r = row.run, st = runWords(r) ?? { text: "ok", cls: "good" }, many = !!r.pointList, open = expanded.has(r.path);
                  return (
                    <div key={r.path} className={`${cls} open-run${row.sub ? " open-sub" : ""}`} {...pick} data-path={r.path} {...(many ? { "aria-expanded": open } : {})}>
                      <span className="open-line">
                        {many && <span className="open-twisty" aria-hidden>{open ? "▾" : "▸"}</span>}
                        <b>{r.name ?? r.what}</b>
                        <span className="muted small open-meta">{runMeta(r)}</span>
                        {earlier}
                        <span className={`small open-state ${st.cls}`}>{st.text}</span>
                      </span>
                    </div>
                  );
                }
                if (row.kind === "point") {
                  const pt = row.point;
                  return (
                    <div key={`${row.run.path}#${pt.dir}`} className={`${cls} open-run open-sub`} {...pick} data-path={`${row.run.path}/points/${pt.dir}`}>
                      <span className="open-line">
                        <b>{pt.label}</b>
                        <span className="muted small open-meta">{[row.run.what, pt.savedView ? "saved view" : undefined].filter(Boolean).join(" · ")}</span>
                        <span className="open-state"><span className="mini open-plot">Plot</span></span>
                      </span>
                    </div>
                  );
                }
                if (row.kind === "plotAll") return (
                  <div key={`${row.run.path}#all`} className={`${cls} open-run open-sub`} {...pick} data-path={`${row.run.path}#all`}>
                    <span className="open-line">
                      <b>Plot all {row.run.pointList?.length ?? ""} together</b>
                      <span className="muted small open-meta">{row.run.savedView ? "opens the saved view" : "one window, each point a source"}</span>
                    </span>
                  </div>
                );
                if (row.kind === "run") {
                  const r = row.run, st = runWords(r);
                  return (
                    <div key={r.path} className={`${cls}${r.scratch ? " muted" : ""}${row.sub ? " open-sub" : ""}`} {...pick} data-path={r.path}>
                      <span className="open-line">
                        <span><b>{r.label}</b>{r.name && <> · {r.name}</>}</span>
                        <span className="muted small open-meta">{r.scratch ? "agent's quick check" : whenWho(r)}</span>
                        {earlier}
                        {st && <span className={`small open-state ${st.cls}`}>{st.text}</span>}
                      </span>
                      <div className="muted small open-path">{r.files.length === 1 ? r.files[0] : `${r.path}/`}</div>
                    </div>
                  );
                }
                if (row.kind === "capture") {
                  const x = row.capture;
                  return (
                    <div key={x.path} className={cls} {...pick} data-path={x.path}>
                      <b>{x.label}</b> <span className="muted small">{x.at ? (x.at.slice(0, 10) === new Date().toISOString().slice(0, 10) ? "today" : x.at.slice(0, 10)) : ""}</span>
                      <div className="muted small open-path">{x.path}</div>
                    </div>
                  );
                }
                if (row.kind === "cell") return (
                  <div key={row.cell.path} className={`${cls}${row.runs || row.captures || row.without ? "" : " open-dim"}`} {...pick} data-path={row.cell.path} title={row.cell.path}>
                    <span className="open-line">
                      <b>{row.cell.name}</b>
                      <span className="muted small open-meta">{[row.runs ? `${row.runs} run${row.runs === 1 ? "" : "s"}` : undefined, row.captures ? `${row.captures} capture${row.captures === 1 ? "" : "s"}` : undefined, row.without].filter(Boolean).join(", ") || "nothing to plot yet"}</span>
                      {row.last && <span className="muted small open-state">last {row.last}</span>}
                    </span>
                  </div>
                );
                if (row.kind === "browse") return <div key="browse" className={`${cls} open-browse`} {...pick} data-path={row.dir}><span className="open-line"><b>{row.label}</b></span><div className="muted small open-path">{row.dir}/</div></div>;
                return (
                  <div key={row.name} className={`${cls}${row.ok ? "" : " open-off"}`} {...pick} aria-disabled={!row.ok} title={row.ok ? undefined : "Not a file this window opens"}>
                    <span>{row.name}{row.dir ? "/" : ""}</span>
                    {!row.dir && <span className="muted small open-size">{fmtSize(row.size)}</span>}
                  </div>
                );
              })}
              {places && !rows.length && !error && !(loading && (place === "kb" || place === "computer")) && (
                <div className="muted">
                  {query ? "Nothing matches." : place === "runs" ? "No runs or captures yet: simulate a cell, or open a file from the knowledge base." : place === "cells" && cell ? "No runs or captures of this cell yet." : place === "cells" ? "No cell has runs or captures yet." : "Empty folder."}
                </div>
              )}
              {listing?.truncated && (place === "kb" || place === "computer") && <div className="muted small">More files than are listed: type to filter.</div>}
            </div>
            {error && <p className="error">{error}</p>}
            {place === "cells" && cell && places ? (
              <div className="muted small open-rule">Enter opens the selected run in the Plot · a run with one result opens straight away · ▸ (or →) lists a run's points</div>
            ) : (place === "cells" || place === "runs") && places && <div className="muted small open-rule">{places.runsRule}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
