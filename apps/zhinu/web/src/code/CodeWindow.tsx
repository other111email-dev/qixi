/**
 * The Code window (batch 45 item 5, D0529; mockup docs/mockups/code-view-batch-45.html): a cell's programs. Summary
 * first (what it does, its pins against the schematic, build and run), Source beside it with breakpoints, following the
 * live run this page sees (core live-run.ts). Read-only: Ben hasn't said whether people may edit here.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openLivePlot } from "../live/open.ts";
import type { CodeProblem, CodeProgram, LiveState, SessionClient } from "@zhinu/core";
import type { EditorView } from "@codemirror/view";
import { useZhinu } from "../context.tsx";
import { toast } from "../table/TableView.tsx";
import { ArmLine } from "./ArmLine.tsx";
import { Editor, showLine } from "./Editor.tsx";
import { FindBar } from "./FindBar.tsx";
import type { CodeRequest } from "./open.ts";
import { RunControls, runWords } from "./RunControls.tsx";
import { runMarks, setRunMarks } from "./run-marks.ts";
import { useLive } from "./use-live.ts";
import { buildWords, fileOfRun, pinValues, summaryWords, useWords, wiredWords } from "./words.ts";
import { CODE_TARGETS } from "@zhinu/core";

type Mode = "summary" | "source";
type Goto = { file: string; line: number; key: number };

/** Keys belong to a field or button in focus: Space on Step steps. */
const typing = (t: EventTarget | null) => !!(t as Element | null)?.closest?.("input, textarea, select, button, a");

export function CodeWindow({ req, panelId, onTitle }: { req: CodeRequest; panelId: string; onTitle?(t: string): void }) {
  const z = useZhinu();
  const client = z.src.client;
  const cell = z.src.designId;
  const [list, setList] = useState<{ programs: CodeProgram[]; noBuild?: string }>();
  const [failed, setFailed] = useState<string>();
  const [name, setName] = useState(req.program);
  const [mode, setMode] = useState<Mode>(req.line ? "source" : "summary");
  const [busy, setBusy] = useState<string>();
  const [go, setGo] = useState<Goto>();
  const [finding, setFinding] = useState(false);
  const live = useLive(client);
  const root = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    if (!client) return;
    client.call("code.list", {}).then((r) => (setList(r), setFailed(undefined)), (e: Error) => setFailed(e.message));
  }, [client]);
  useEffect(() => {
    setList(undefined);
    load();
    // The pin table is against the schematic, so it is read again when the schematic changes, a moment after.
    let t: ReturnType<typeof setTimeout> | undefined;
    const offs = [client?.on("code", load), client?.on("txn", () => (clearTimeout(t), (t = setTimeout(load, 800))))];
    return () => (clearTimeout(t), offs.forEach((off) => off?.()));
  }, [client, cell, load]);

  const programs = list?.programs ?? [];
  const p = programs.find((x) => x.name === name) ?? programs[0];
  const s = p && live.state?.program === p.name ? live.state : null;
  useEffect(() => onTitle?.(p ? `Code · ${p.code.main}` : "Code"), [p?.code.main]);
  useEffect(() => {
    if (req.program) setName(req.program);
    if (req.line) (setMode("source"), setGo({ file: req.file ?? "", line: req.line, key: req.v ?? 0 }));
  }, [req.v]);
  // A run started in another window, or stopped at a line, shows here as source.
  useEffect(() => {
    if (live.state && live.state.program !== name) setName(live.state.program);
  }, [live.state?.id]);

  const build = async (): Promise<boolean> => {
    if (!client || !p || busy) return false;
    setBusy("Building…");
    try {
      const r = await client.call("code.build", { program: p.name });
      setList((l) => l && { ...l, programs: l.programs.map((x) => (x.name === r.name ? r : x)) });
      if (r.buildState !== "current") {
        setMode("summary");
        toast("The build failed: see Status.");
      }
      return r.buildState === "current";
    } catch (e) {
      toast((e as Error).message);
      return false;
    } finally {
      setBusy(undefined);
    }
  };
  const run = async () => {
    if (!p) return;
    if (p.buildState !== "current" && !list?.noBuild && !(await build())) return;
    setMode("source");
    await live.start(p.name);
  };
  const running = !!s && (s.status === "playing" || s.status === "paused");
  const space = () => (running && s.may === "watch" ? undefined : running ? void live.act({ do: s.status === "playing" ? "pause" : "play" }) : void run());
  const find = () => (setMode("source"), setFinding(true));
  const keys = (e: React.KeyboardEvent) => {
    if (e.defaultPrevented || !p) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") return e.preventDefault(), find();
    if (mod || e.altKey || e.shiftKey || e.repeat || typing(e.target)) return;
    const act = { " ": space, b: () => void build(), r: () => void run() }[e.key.toLowerCase()];
    if (act) (e.preventDefault(), act());
  };
  const ask = () => {
    if (!client || !p) return;
    window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "chat" }));
    client.call("chat.send", { text: `Write the summary of the program "${p.name}" (${p.code.main}) in this cell: read its source, then say in two or three plain sentences what it does.` }).catch((e: Error) => toast(e.message));
  };
  const add = () => {
    if (!client || busy) return;
    setBusy("Making it…");
    client.call("code.write", { program: "main", title: "New sketch", target: "uno", main: "main.ino", files: { "main.ino": "void setup() {\n}\n\nvoid loop() {\n}\n" }, why: "New sketch, in the Code window" })
      .then((r) => (setName(r.name), load(), window.dispatchEvent(new Event("zhinu-items-changed"))), (e: Error) => toast(e.message))
      .finally(() => setBusy(undefined));
  };

  if (!client) return <div className="code-win"><p className="code-empty muted">The Code window needs the Qixi server.</p></div>;
  if (!p) return (
    <div className="code-win">
      <div className="code-empty">
        {failed ? <p role="alert">Couldn't read this cell's programs: {failed}</p> : !list ? <p className="muted">Loading…</p> : <>
          <p>This cell has no program yet.</p>
          <p className="muted">Ask in the chat for what it should do, or start with an empty Arduino sketch.</p>
          <button className="mini" onClick={add} disabled={!!busy}>New sketch</button>
          {list.noBuild && <p className="muted">{list.noBuild}</p>}
        </>}
      </div>
    </div>
  );

  const target = CODE_TARGETS[p.code.target] ?? p.code.target;
  return (
    <div className="code-win" ref={root} tabIndex={-1} data-own-keys onKeyDown={keys} data-testid="code-window">
      <div className="code-find">
        <button className={`chip${mode === "summary" ? " on" : ""}`} aria-pressed={mode === "summary"} onClick={() => setMode("summary")}>Summary</button>
        <button className={`chip${mode === "source" ? " on" : ""}`} aria-pressed={mode === "source"} onClick={() => setMode("source")}>Source</button>
        {programs.length > 1 && (
          <select value={p.name} onChange={(e) => setName(e.target.value)} aria-label="Program">
            {programs.map((x) => <option key={x.name} value={x.name}>{x.code.title}</option>)}
          </select>
        )}
        <span className="code-meta code-target">{p.ref ? <>Runs on <b>{p.ref}</b> · {target}</> : <>For {target}, on no part yet</>}</span>
      </div>
      {mode === "summary"
        ? <Summary p={p} state={s} noBuild={list?.noBuild} onAsk={ask} onLine={(file, line) => (setMode("source"), setGo({ file, line, key: Date.now() }))} />
        : <Source key={p.name} client={client} p={p} state={s} panelId={panelId} go={go} finding={finding} onFindClosed={() => setFinding(false)} onFind={find}>
            <RunControls live={{ ...live, state: s, start: async (n, paused) => (paused ? live.start(n, true) : run()) }} program={p.name} disabled={busy} main />
          </Source>}
      <ArmLine client={client} state={s} />
      <div className="key-strip" role="toolbar" aria-label="Code">
        <span className="key-strip-ctx">{busy ?? "Code:"}</span>
        <button className="chip key-strip-k" onClick={() => void build()} disabled={!!busy || !!list?.noBuild} title={list?.noBuild ?? "Build with your own Arduino tools and put the result on the part"} aria-keyshortcuts="B">Build <kbd>B</kbd></button>
        <button className="chip key-strip-k" onClick={() => void run()} disabled={!!busy} title="Run it from the start with its circuit, building first if the source changed" aria-keyshortcuts="R">Run <kbd>R</kbd></button>
        <button className="chip key-strip-k" onClick={find} aria-keyshortcuts="Control+F">Find <kbd>Ctrl+F</kbd></button>
        <button className="chip key-strip-k" onClick={openLivePlot} title="The run's waveforms and timeline">Plot</button>
      </div>
    </div>
  );
}

function Summary({ p, state, noBuild, onAsk, onLine }: { p: CodeProgram; state: LiveState | null; noBuild?: string | undefined; onAsk(): void; onLine(file: string, line: number): void }) {
  const sum = summaryWords(p);
  const b = buildWords(p);
  const problems = p.code.build?.problems ?? [];
  const warnings = state ? Object.entries(state.parts).flatMap(([ref, x]) => (x.warning ? [`${ref}: ${x.warning}`] : [])) : [];
  return (
    <div className="code-summary">
      <h2>{p.code.title}</h2>
      {sum ? <>
        <p>{p.code.summary!.text}</p>
        <p className="muted small">{sum.by}</p>
        {sum.old && <p className="warn">The source has changed since this was written. <button className="mini" onClick={onAsk}>Ask the AI to write it again</button></p>}
      </> : <p className="muted">Nobody has written what this program does yet. <button className="mini" onClick={onAsk}>Ask the AI to write it</button></p>}
      <h3>Pins, compared with the schematic</h3>
      {p.pins.length ? (
        <table>
          <thead><tr><th>Pin</th><th>In the code</th><th>In the schematic</th><th /></tr></thead>
          <tbody>
            {p.pins.map((x) => (
              <tr key={x.pin}>
                <td className="code-mono">{x.pin}</td>
                <td>{useWords(x)}{x.at && <>, <button className="link" onClick={() => onLine(x.at!.file, x.at!.line)}>line {x.at.line}</button></>}</td>
                <td title={x.net ? `Net ${x.net}` : undefined}>{wiredWords(x)}</td>
                <td className={x.verdict === "match" ? "good" : "warn"}>{x.verdict === "match" ? "Match" : <>Check{x.why && <span className="code-why">{x.why}</span>}</>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted">No pins found in the source{p.ref ? "" : ", and it is on no part of the schematic yet"}.</p>}
      <h3>Status</h3>
      <dl>
        <dt>Build</dt>
        <dd>
          <span className={b.tone}>{b.text}</span>{p.code.build && <span className="muted">, {p.code.build.at.slice(0, 16).replace("T", " ")} UTC with {p.code.build.tool}</span>}
          {noBuild && <div className="muted">{noBuild}</div>}
          {problems.length > 0 && <ul className="code-problems">{problems.map((x, i) => <Problem key={i} x={x} onLine={onLine} />)}</ul>}
        </dd>
        <dt>Run</dt>
        <dd>{state ? runWords(state) : <span className="muted">Not running</span>}{warnings.map((w) => <div key={w} className="warn">{w}</div>)}</dd>
        {state && state.notes.length > 0 && <><dt>Left out of the quick run</dt><dd>{state.notes.map((n) => <div key={n}>{n}</div>)}</dd></>}
      </dl>
    </div>
  );
}

function Problem({ x, onLine }: { x: CodeProblem; onLine(file: string, line: number): void }) {
  const where = x.line ? `${x.file ? `${x.file}, ` : ""}line ${x.line}` : x.file;
  return <li><span className={x.severity === "error" ? "bad" : "warn"}>{x.severity === "error" ? "Error" : "Warning"}</span> {where && (x.line ? <button className="link" onClick={() => onLine(x.file ?? "", x.line!)}>{where}</button> : where)} {x.text}</li>;
}

function Source({ client, p, state, panelId, go, finding, onFind, onFindClosed, children }: {
  client: SessionClient; p: CodeProgram; state: LiveState | null; panelId: string; go: Goto | undefined;
  finding: boolean; onFind(): void; onFindClosed(): void; children: React.ReactNode;
}) {
  const [file, setFile] = useState(p.code.main);
  const [text, setText] = useState<{ file: string; text: string }>();
  const [error, setError] = useState<string>();
  const [breaks, setBreaks] = useState<Record<string, number[]>>({});
  const [view, setView] = useState<EditorView>();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let gone = false;
    setError(undefined);
    client.call("code.read", { program: p.name, file }).then((r) => gone || setText({ file, text: r.text }), (e: Error) => gone || setError(e.message));
    return () => void (gone = true);
  }, [client, p.name, file, p.sourceHash]);
  // One's own breakpoints; those of someone else's run while that is the one on screen and one may work it (D0532).
  const run = state?.may === "steer" && state.status !== "ended" && state.status !== "error" ? state.id : undefined;
  useEffect(() => {
    const read = () => void client.call("code.breaks", { program: p.name, ...(run ? { run } : {}) }).then((r) => setBreaks(r.breaks), () => undefined);
    read();
    return client.on("code", (e) => { if (e.program === p.name) read(); });
  }, [client, p.name, run]);

  const shown = useRef({ file, breaks });
  shown.current = { file, breaks };
  const toggle = useCallback((line: number) => {
    const { file: f, breaks: all } = shown.current;
    const now = all[f] ?? [];
    const lines = now.includes(line) ? now.filter((n) => n !== line) : [...now, line].sort((a, b) => a - b);
    client.call("code.breaks", { program: p.name, file: f, lines, ...(run ? { run } : {}) }).then((r) => setBreaks(r.breaks), (e: Error) => toast(e.message));
  }, [client, p.name, run]);
  const extensions = useMemo(() => runMarks(toggle), [toggle]);

  // Stopped somewhere else: that file comes up, at that line.
  const at = state && state.status !== "playing" ? state.at : undefined;
  const atFile = at && fileOfRun(p.files, at.file);
  useEffect(() => { if (atFile) setFile(atFile); }, [atFile, state?.t]);
  useEffect(() => { if (go) setFile(fileOfRun(p.files, go.file) ?? p.code.main); }, [go]);
  const ready = view && text?.file === file;
  // A playing run sends a state 20 times a second; the marks are drawn again only when what they show changed.
  const varsNow = JSON.stringify(state?.vars ?? []);
  useEffect(() => {
    if (!ready) return;
    view.dispatch({ effects: setRunMarks.of({ breaks: breaks[file] ?? [], ...(at && atFile === file ? { at: at.line } : {}), vars: state?.vars ?? [] }) });
  }, [ready, view, text, breaks, file, at?.line, atFile, varsNow]);
  useEffect(() => {
    if (!ready || !at || atFile !== file) return;
    const line = view.state.doc.line(Math.min(at.line, view.state.doc.lines));
    const block = view.lineBlockAt(line.from), top = view.scrollDOM.scrollTop;
    if (block.top < top || block.bottom > top + view.scrollDOM.clientHeight) showLine(view, at.line, false);
  }, [ready, at?.line, atFile, file, state?.t]);
  useEffect(() => { if (ready && go) showLine(view, go.line); }, [ready, go]);
  useEffect(() => { if (finding) (input.current?.focus(), input.current?.select()); }, [finding, view]);

  const warnings = state ? Object.entries(state.parts).flatMap(([ref, x]) => (x.warning ? [`${ref}: ${x.warning}`] : [])) : [];
  return (
    <>
      <div className="code-find">
        {children}
        {p.files.length > 1 && <select value={file} onChange={(e) => setFile(e.target.value)} aria-label="File">{p.files.map((f) => <option key={f}>{f}</option>)}</select>}
        {state && <span className="code-meta code-clock" role="status" data-testid="code-clock">{runWords(state)}</span>}
      </div>
      {finding && text && (
        <div onKeyDown={(e) => { if (e.key === "Escape") (e.preventDefault(), onFindClosed(), view?.focus()); }}>
          <FindBar view={view} text={text.text} input={input}><button className="mini" onClick={onFindClosed}>Close</button></FindBar>
        </div>
      )}
      {error && <p className="code-empty" role="alert">Couldn't read {file}: {error}</p>}
      {text && !error && <Editor key={text.file} text={text.text} name={text.file} extensions={extensions} ink={{ fileId: `code:${p.name}/${text.file}`, panelId, name: text.file }} onView={setView} onFind={onFind} />}
      {state && (
        <div className="code-vars" aria-label="Values">
          {state.vars.map((v) => <span key={v.name}>{v.name} <b>{v.value}</b></span>)}
          {pinValues(p, state).map((v) => <span key={v.name}>{v.name} <b>{v.value}</b></span>)}
          {warnings.map((w) => <span key={w} className="warn">{w}</span>)}
        </div>
      )}
    </>
  );
}
