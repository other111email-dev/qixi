/**
 * The Code window (batch 45 item 5, D0529; mockup docs/mockups/code-view-batch-45.html): a cell's programs. Summary
 * first (what it does, its pins against the schematic, build and run), Source beside it with breakpoints, following the
 * live run this page sees (core live-run.ts). The source can be typed in and saved (D0534): the run goes on with what was
 * built, and the window says when the text is newer.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openLivePlot } from "../live/open.ts";
import { type CodeProblem, type CodeProgram, lineHunks, textLines, type LiveState, movedLine, type SessionClient, turned } from "@zhinu/core";
import { redo, undo } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { askBeforeClose, PhoneRows } from "@qixi/workbench";
import { useZhinu } from "../context.tsx";
import { cellLoaded, openingStatus } from "../cell-loaded.ts";
import { can } from "../role.ts";
import { toast } from "../table/TableView.tsx";
import { type Draft, keepState, mayLose, programPlace, save, useDrafts } from "./drafts.ts";
import { EditNotes, lastWords, SaveState } from "./EditParts.tsx";
import { ArmLine } from "./ArmLine.tsx";
import { MissingLibrary } from "./MissingLibrary.tsx";
import { Editor, showLine } from "./Editor.tsx";
import { FindBar } from "./FindBar.tsx";
import type { CodeRequest } from "./open.ts";
import { RunControls, runWords } from "./RunControls.tsx";
import { runMarks, setRunMarks } from "./run-marks.ts";
import { runsThisText, useLive } from "./use-live.ts";
import { useTextEdit } from "./use-text-edit.ts";
import { buildWords, fileOfRun, pinValues, summaryWords, useWords, wiredWords } from "./words.ts";
import { cameBuilt, CODE_TARGETS } from "@zhinu/core";

type Mode = "summary" | "source";
type Goto = { file: string; line: number; key: number };

const inField = (t: EventTarget | null) => !!(t as Element | null)?.closest?.("input, textarea, select");
/** Keys belong to a field, the text or a button in focus: Space on Step steps. */
const typing = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('input, textarea, select, button, a, [contenteditable="true"]:not([aria-readonly="true"])');

const isLoaded = (p: CodeProgram) => cameBuilt(p.code, p.files);

export function CodeWindow({ req, panelId, onTitle }: { req: CodeRequest; panelId: string; onTitle?(t: string): void }) {
  const z = useZhinu();
  // Only once the session has the cell this window is on: before, it would answer for the one before.
  const loaded = cellLoaded(z.src), client = loaded ? z.src.client : undefined;
  const cell = z.src.designId;
  const [list, setList] = useState<{ programs: CodeProgram[]; noBuild?: string; picos?: string[] }>();
  const loader = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState<string>();
  const [name, setName] = useState(req.program);
  const [mode, setMode] = useState<Mode>(req.line ? "source" : "summary");
  const [busy, setBusy] = useState<string>();
  const [go, setGo] = useState<Goto>();
  const [finding, setFinding] = useState(false);
  const live = useLive(client, cell);
  const allowed = can(client, "edit_design");
  const drafts = useDrafts().filter((d) => d.place.program !== undefined);
  const place = z.src.designs.find((d) => d.id === cell)?.label ?? cell;
  const pen = useRef<{ undo(): void; redo(): void; save(): void } | undefined>(undefined);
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
  const mine = drafts.filter((d) => d.place.cell === cell && d.place.program === p?.name);
  const elsewhere = drafts.filter((d) => !mine.includes(d));
  useEffect(() => (drafts.length ? askBeforeClose(panelId, () => mayLose(drafts, root.current?.ownerDocument.defaultView ?? window)) : undefined), [panelId, drafts.map((d) => d.place.key).join("\n\n")]);
  useEffect(() => onTitle?.(p ? `Code · ${p.code.main}` : "Code"), [p?.code.main]);
  useEffect(() => {
    if (req.program) setName(req.program);
    if (req.line) (setMode("source"), setGo({ file: req.file ?? "", line: req.line, key: req.v ?? 0 }));
  }, [req.v]);
  // A run started in another window, or stopped at a line, shows here as source.
  useEffect(() => {
    if (live.state && live.state.program !== name) setName(live.state.program);
  }, [live.state?.id]);

  /** What is typed goes into the build, so it is saved first. */
  const saveAll = async () => {
    for (const d of mine) {
      try {
        await save(d.place.key);
      } catch (e) {
        setMode("source");
        setGo({ file: d.place.name, line: 1, key: Date.now() });
        throw e;
      }
    }
  };
  const build = async (): Promise<boolean> => {
    if (!client || !p || busy) return false;
    setBusy(mine.length ? "Saving…" : "Building…");
    try {
      await saveAll();
      setBusy("Building…");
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
    const loaded = isLoaded(p);
    if (!loaded && (p.buildState !== "current" || mine.length) && !list?.noBuild && !(await build())) return;
    if (!loaded) setMode("source");
    await live.start(p.name);
  };
  /** A Pico's program, built elsewhere: the open one's new version, or a new program by the file's name. */
  const loadBuilt = async (f: File | undefined) => {
    if (!client || !f || busy) return;
    setBusy("Loading…");
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      let text = "";
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const program = p && isLoaded(p) ? p.name : f.name.replace(/\.\w+$/, "").replace(/[^\w-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, 60) || "program";
      const r = await client.call("code.load", { program, file: f.name.replace(/[^\w.+-]+/g, "-"), data: btoa(text) });
      setName(r.name);
      setMode("summary");
      load();
      window.dispatchEvent(new Event("zhinu-items-changed"));
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };
  const picos = !!list?.picos?.length;
  const loadButton = (cls: string) => <>
    <button className={cls} onClick={() => loader.current?.click()} disabled={!!busy} title="A .uf2, .elf or .bin for the Raspberry Pi Pico, made with the Arduino IDE, the Pico SDK or another tool">Load a built program</button>
    <input ref={loader} type="file" accept=".uf2,.elf,.bin" hidden aria-label="Built program" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void loadBuilt(f); }} />
  </>;
  const running = !!s && (s.status === "playing" || s.status === "paused");
  const space = () => (running && s.may === "watch" ? undefined : running ? void live.act({ do: s.status === "playing" ? "pause" : "play" }) : void run());
  const find = () => (setMode("source"), setFinding(true));
  const keys = (e: React.KeyboardEvent) => {
    if (e.defaultPrevented || !p) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && !e.altKey && !e.shiftKey && key === "f") return e.preventDefault(), find();
    // Beside the text, on one of the window's buttons, these are still about the text.
    if (mod && !e.altKey && !inField(e.target) && pen.current) {
      const act = key === "s" && !e.shiftKey ? pen.current.save : key === "z" ? (e.shiftKey ? pen.current.redo : pen.current.undo) : key === "y" && !e.shiftKey ? pen.current.redo : undefined;
      if (act) return e.preventDefault(), e.stopPropagation(), act();
    }
    if (mod || e.altKey || e.shiftKey || e.repeat || typing(e.target)) return;
    const act = { " ": space, b: () => (isLoaded(p) ? loader.current?.click() : void build()), r: () => void run() }[e.key.toLowerCase()];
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
    client.call("code.write", { program: "main", title: "New sketch", main: "main.ino", files: { "main.ino": "void setup() {\n}\n\nvoid loop() {\n}\n" }, why: "New sketch, in the Code window" })
      .then((r) => (setName(r.name), load(), window.dispatchEvent(new Event("zhinu-items-changed"))), (e: Error) => toast(e.message))
      .finally(() => setBusy(undefined));
  };

  if (!loaded) return <div className="code-win"><p className="code-empty muted">{openingStatus(z.src.status)}</p></div>;
  if (!client) return <div className="code-win"><p className="code-empty muted">The Code window needs the Qixi server.</p></div>;
  if (!p) return (
    <div className="code-win">
      <div className="code-empty">
        {failed ? <p role="alert">Couldn't read this cell's programs: {failed}</p> : !list ? <p className="muted">Loading…</p> : <>
          <p>This cell has no program yet.</p>
          <p className="muted">Ask in the chat for what it should do, or start with an empty Arduino sketch.{picos ? " For the Raspberry Pi Pico you can also load one built with another tool: a .uf2, .elf or .bin." : ""}</p>
          <button className="mini" onClick={add} disabled={!!busy}>New sketch</button>
          {picos && <> {loadButton("mini")}</>}
          {list.noBuild && <p className="muted">{list.noBuild}</p>}
        </>}
      </div>
    </div>
  );

  const target = CODE_TARGETS[p.code.target] ?? p.code.target, isBuilt = isLoaded(p);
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
      {elsewhere.length > 0 && (
        <div className="file-note" role="note">
          <b>Not saved yet:</b> {elsewhere.map((d, i) => <span key={d.place.key}>{i ? ", " : ""}{d.place.cell === cell ? <button className="link" onClick={() => (setName(d.place.program), setMode("source"), setGo({ file: d.place.name, line: 1, key: Date.now() }))}>{d.place.name}</button> : `${d.place.name} in ${d.place.cellName}`}</span>)}.
          {elsewhere.some((d) => d.place.cell !== cell) && " Open that cell to save it."}
        </div>
      )}
      {mode === "summary"
        ? <Summary p={p} state={s} noBuild={isBuilt ? undefined : list?.noBuild} onAsk={ask} client={client} onBuild={() => void build()} onLine={(file, line) => (setMode("source"), setGo({ file, line, key: Date.now() }))} />
        : <Source key={`${cell}/${p.name}`} client={client} cell={cell} cellName={place} allowed={allowed} drafts={mine} pen={pen} onRun={list?.noBuild || isBuilt ? undefined : () => void run()} p={p} state={s} panelId={panelId} go={go} finding={finding} onFindClosed={() => setFinding(false)} onFind={find}>
            <RunControls live={{ ...live, state: s, start: async (n, paused) => (paused ? live.start(n, true) : run()) }} program={p.name} disabled={busy} main />
          </Source>}
      {/* A change that can't be built here, said before Run is pressed: the greyed Build can't be asked on a touch screen. */}
      {mode === "source" && !isBuilt && list?.noBuild && (mine.length > 0 || p.buildState !== "current") && (
        <div className="file-note" role="note" data-testid="cant-build">{list.noBuild}.{p.code.build?.ok ? " Run plays the program as it was last built, without the change." : ""}</div>
      )}
      {live.ended && <div className="file-note" role="status" data-testid="live-ended">{live.ended}</div>}
      <ArmLine client={client} state={s} refused={live.refused?.program === p.name ? live.refused : undefined} without={(paused) => { setMode("source"); void live.start(p.name, paused, false); }} />
      <PhoneRows order={2}><div className="key-strip" role="toolbar" aria-label="Code">
        <span className="key-strip-ctx">{busy ?? "Code:"}</span>
        {isBuilt ? loadButton("chip key-strip-k") : <button className="chip key-strip-k" onClick={() => void build()} disabled={!!busy || !!list?.noBuild} title={list?.noBuild ?? `${mine.length ? "Save, then build" : "Build"} with your own Arduino tools and put the result on the part`} aria-keyshortcuts="B">{mine.length ? "Save and build" : "Build"} <kbd>B</kbd></button>}
        <button className="chip key-strip-k" onClick={() => void run()} disabled={!!busy} title={isBuilt ? "Run it from the start with its circuit" : "Run it from the start with its circuit, saving and building first if the source changed"} aria-keyshortcuts="R">Run <kbd>R</kbd></button>
        <button className="chip key-strip-k" onClick={find} aria-keyshortcuts="Control+F">Find <kbd>Ctrl+F</kbd></button>
        <button className="chip key-strip-k" onClick={openLivePlot} title="The run's waveforms and timeline">Plot</button>
      </div></PhoneRows>
    </div>
  );
}

function Summary({ p, state, noBuild, onAsk, onLine, client, onBuild }: { client: SessionClient; onBuild(): void; p: CodeProgram; state: LiveState | null; noBuild?: string | undefined; onAsk(): void; onLine(file: string, line: number): void }) {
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
          <MissingLibrary client={client} problems={problems} onBuild={onBuild} />
        </dd>
        {p.before && <><dt>Before a run</dt><dd>{p.before.map((n) => <div key={n} className="warn">{n}</div>)}</dd></>}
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

function Source({ client, cell, cellName, allowed, drafts, pen, p, state, panelId, go, finding, onFind, onFindClosed, onRun, children }: {
  client: SessionClient; cell: string; cellName: string; allowed: boolean; drafts: readonly Draft[]; pen: React.RefObject<{ undo(): void; redo(): void; save(): void } | undefined>;
  p: CodeProgram; state: LiveState | null; panelId: string; go: Goto | undefined;
  finding: boolean; onFind(): void; onFindClosed(): void; /** Save, build and start again; undefined where nothing can be built. */ onRun: (() => void) | undefined; children: React.ReactNode;
}) {
  const [file, setFile] = useState(p.code.main);
  const [breaks, setBreaks] = useState<Record<string, number[]>>({});
  const [view, setView] = useState<EditorView>();
  const input = useRef<HTMLInputElement>(null);

  const place = useMemo(() => programPlace(client, { cell, cellName, program: p.name, file }), [client, cell, cellName, p.name, file]);
  const e = useTextEdit(place, () => client.call("code.read", { program: p.name, file }), allowed);
  const text = e.text;
  useEffect(e.read, [e.read, p.sourceHash]);
  // One's own breakpoints; those of someone else's run while that is the one on screen and one may work it (D0532).
  const run = state?.may === "steer" && state.status !== "ended" && state.status !== "error" ? state.id : undefined;
  useEffect(() => {
    const read = () => void client.call("code.breaks", { program: p.name, ...(run ? { run } : {}) }).then((r) => setBreaks(r.breaks), () => undefined);
    read();
    return client.on("code", (x) => { if (x.program === p.name) (read(), e.read()); });
  }, [client, p.name, run, e.read]);

  // Breakpoints and the run's line are lines of the saved text; what is typed since moves them on screen.
  const hunks = useMemo(() => (e.draft && e.file ? lineHunks(textLines(e.file.text), textLines(e.draft.text)) : []), [e.draft?.text, e.file?.text]);
  const shown = useRef({ file, breaks, hunks });
  shown.current = { file, breaks, hunks };
  const toggle = useCallback((line: number) => {
    const { file: f, breaks: all, hunks: h } = shown.current;
    const saved = h.length ? movedLine(turned(h), line) : line;
    if (saved === undefined) return toast("This line isn't saved yet: save, then set the breakpoint.");
    // One line, on or off: another click on its way, or another person's, isn't undone by this one.
    client.call("code.breaks", { program: p.name, file: f, line: saved, on: !(all[f] ?? []).includes(saved), ...(run ? { run } : {}) }).then((r) => {
      setBreaks(r.breaks);
      if (r.later) toast("Kept for the next start: the text is newer than what runs now.");
    }, (x: Error) => toast(x.message));
  }, [client, p.name, run]);
  const extensions = useMemo(() => runMarks(toggle), [toggle]);

  // Stopped somewhere else: that file comes up, at that line. Only when the run is of this text: else its lines are others.
  const fits = runsThisText(state, p);
  const at = state && fits && state.status !== "playing" ? state.at : undefined;
  const atFile = at && fileOfRun(p.files, at.file);
  const atLine = at && (atFile === file && hunks.length ? movedLine(hunks, at.line) : at.line);
  useEffect(() => { if (atFile) setFile(atFile); }, [atFile, state?.t]);
  useEffect(() => { if (go) setFile(fileOfRun(p.files, go.file) ?? p.code.main); }, [go]);
  // The line it names is the one on screen; none where the run is of another text.
  const { at: builtAt, ...noLine } = state ?? {};
  const said = (builtAt && fits ? { ...noLine, at: { ...builtAt, line: atLine ?? builtAt.line } } : noLine) as LiveState;
  const ready = view && text !== undefined;
  // A playing run sends a state 20 times a second; the marks are drawn again only when what they show changed.
  const varsNow = JSON.stringify(state?.vars ?? []);
  useEffect(() => {
    if (!ready) return;
    const dots = (breaks[file] ?? []).flatMap((l) => (hunks.length ? movedLine(hunks, l) : l) ?? []);
    view.dispatch({ effects: setRunMarks.of({ breaks: dots, ...(atLine !== undefined && atFile === file ? { at: atLine } : {}), vars: fits ? (state?.vars ?? []) : [] }) });
  }, [ready, view, text, breaks, file, atLine, atFile, varsNow, fits, hunks]);
  useEffect(() => {
    if (!ready || atLine === undefined || atFile !== file) return;
    const line = view.state.doc.line(Math.min(atLine, view.state.doc.lines));
    const block = view.lineBlockAt(line.from), top = view.scrollDOM.scrollTop;
    if (block.top < top || block.bottom > top + view.scrollDOM.clientHeight) showLine(view, atLine, false);
    // Not while typing moves the line: only when the run does.
  }, [ready, at?.line, atFile, file, state?.t]);
  useEffect(() => { if (ready && go) showLine(view, go.line); }, [ready, go]);
  useEffect(() => { if (finding) (input.current?.focus(), input.current?.select()); }, [finding, view]);
  useEffect(() => {
    pen.current = e.can ? { save: () => void e.save(), undo: () => void (view && undo(view)), redo: () => void (view && redo(view)) } : undefined;
    return () => void (pen.current = undefined);
  });

  const warnings = state ? Object.entries(state.parts).flatMap(([ref, x]) => (x.warning ? [`${ref}: ${x.warning}`] : [])) : [];
  const running = state && (state.status === "playing" || state.status === "paused");
  return (
    <>
      <div className="code-find">
        {children}
        {p.files.length > 1 && <select value={file} onChange={(x) => setFile(x.target.value)} aria-label="File">{p.files.map((f) => <option key={f} value={f}>{drafts.some((d) => d.place.name === f) ? `${f} (not saved)` : f}</option>)}</select>}
        <SaveState e={e} />
        {state && <span className="code-meta code-clock" role="status" data-testid="code-clock">{runWords(said)}</span>}
      </div>
      {running && (!fits || drafts.length > 0) && (
        <div className="file-note" role="note" data-testid="code-newer">
          <b>The text is newer than what runs.</b> The run goes on with the program as it was built{fits ? "" : ", so no line or value is marked here"}.{" "}
          {onRun && state.may !== "watch" && allowed && <button className="mini" onClick={onRun}>{drafts.length ? "Save, build and start again" : "Build and start again"}</button>}
        </div>
      )}
      <EditNotes e={e} />
      {finding && text !== undefined && (
        <div onKeyDown={(x) => { if (x.key === "Escape") (x.preventDefault(), onFindClosed(), view?.focus()); }}>
          <FindBar view={view} text={text} input={input} state={<></>}><button className="mini" onClick={onFindClosed}>Close</button></FindBar>
        </div>
      )}
      {e.error && !e.file && <p className="code-empty" role="alert">Couldn't read {file}: {e.error}</p>}
      {text !== undefined && <Editor key={place.key} text={text} name={file} extensions={extensions} ink={{ fileId: `code:${p.name}/${file}`, panelId, name: file }} onView={setView} onFind={onFind}
        {...(e.can ? { typing: { onText: e.type, onSave: () => void e.save(), chosen: e.chosen, state: e.draft?.state, onLeave: (x: unknown) => keepState(place.key, x) } } : {})} />}
      {lastWords(e.file) && !state && <div className="code-meta code-last">{lastWords(e.file)}</div>}
      {state && (
        <div className="code-vars" aria-label="Values">
          {fits && state.vars.map((v) => <span key={v.name}>{v.name} <b>{v.value}</b></span>)}
          {pinValues(p, state).map((v) => <span key={v.name}>{v.name} <b>{v.value}</b></span>)}
          {warnings.map((w) => <span key={w} className="warn">{w}</span>)}
        </div>
      )}
    </>
  );
}
