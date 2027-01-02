/**
 * The hotkey index (?), Zhinü D0035; shared in batch 11 item 9 (Zhinü D0256, Niulang D0025). Since batch 17 item 11
 * (Zhinü D0373, Niulang D0120) it is also where commands are found: **one dialog on `?`** in both apps, the only key
 * that opens a list of keys or commands anywhere (Ben, 2026-11-28: "just have shift? be hotkey index for
 * everything. don't want emacs"). Find a command (D0262's own dialog on `/` and Ctrl+K) folded in here.
 *
 * At the top "Type what you want:" filters by name and words (the registry's search, D0262). Each row is a command
 * or an action of the app's keys: **click the row** runs it, **Enter** runs the chosen row (the first match until
 * ↑↓ choose another), **click its key** rebinds it as before (a key taken from another action is said). With
 * nothing typed, the current window's own commands come first (the sketcher's tools and constraints in the
 * sketcher), then the app's keys in their table's order, then the rest. Works without AI and offline; the chat
 * can do the same by request (get_hotkeys / set_hotkey). The keys are taken in the capture phase while it is
 * open, so ↑↓ Enter Esc work wherever the focus is (Ben, 2026-11-28: "↑↓ Enter doesn't work for me").
 * Styles: the shared `.help` dialog and `.find-command-row` in @qixi/ui style.css.
 */
import { said } from "@zhinu/core/words";
import { type ActionTable, comboOf, rebindIn, showCombo } from "@zhinu/core";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { type CommandDef, commands, currentSituation, searchCommands, useCommandsVersion } from "../commands/registry.ts";
import { typingIn } from "./keys.ts";

export interface HotkeyIndexProps {
  /** The app's actions (core `ACTIONS_OF[app]`). */
  table: ActionTable;
  /** Its keys now (the defaults with the person's changes). */
  keymap: Record<string, readonly string[]>;
  /** The person's changes, as kept in their prefs. */
  overrides: Record<string, string[]>;
  /** Save new changes (the app sends them to the session's prefs). */
  onRebind(overrides: Record<string, string[]>): void;
  /** Everything back to the defaults. */
  onReset(): void;
  onClose(): void;
  /** "Reset to KiCad's". */
  resetLabel: string;
  /** The line under the title (what the chat can do). */
  hint: string;
  /** Mouse and selection words, shown small under the list. */
  foot: string;
  /** More below the keys (preferences). */
  children?: ReactNode;
  /** The words already typed (a command that opens the index at "align"). */
  query?: string;
  /** Where the app's own actions are said to be ("Zhinü", "Niulang"). */
  appName?: string;
  /** Run one of the table's actions that no registered command does (the app's own key routing). */
  runAction?(action: string): void;
  /** Actions with no run from here (held keys such as talk, and help itself): listed for their keys only. */
  keyOnly?: readonly string[];
  /** Hand the words to the chat ("Ask the agent: …"); absent: no such row. */
  onAsk?(text: string): void;
  /** The windows whose command ids name this table's actions ("schematic" for Zhinü's, "layout", "view"); none: any. */
  commandWindows?: readonly string[];
}

/** The keys table with click-to-rebind, on its own: Settings → Hotkeys shows it. */
export function HotkeyTable(p: Pick<HotkeyIndexProps, "table" | "keymap" | "overrides" | "onRebind"> & { onNote?(note: string): void; onEscape?(): void }) {
  const [listening, setListening] = useState<string>();
  useRebind(p, listening, setListening, p.onEscape);
  return (
    <table className="hotkey-table">
      <tbody>
        {Object.keys(p.table).map((id) => (
          <tr key={id} data-action={id}>
            <td>{said(p.table[id]!.label)}</td>
            <td><KeyButton id={id} keymap={p.keymap} listening={listening} onListen={setListening} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** While `listening` is an action: the next key pressed becomes its key (Esc cancels). */
function useRebind(p: Pick<HotkeyIndexProps, "table" | "overrides" | "onRebind"> & { onNote?(note: string): void }, listening: string | undefined, setListening: (a: string | undefined) => void, onEscape?: () => void) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!listening) {
        if (e.key === "Escape") onEscape?.();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return; // wait for the real key
      if (e.key === "Escape") return setListening(undefined);
      const combo = comboOf(e);
      const r = rebindIn(p.table, p.overrides, listening, [combo]);
      p.onRebind(r.overrides as Record<string, string[]>);
      p.onNote?.(`${said(p.table[listening]!.label)}: ${showCombo(combo)}${r.moved.length ? ` (taken from ${r.moved.map((m) => said(p.table[m.action]!.label)).join(", ")})` : ""}`);
      setListening(undefined);
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [listening, p, onEscape]);
}

function KeyButton({ id, keymap, listening, onListen }: { id: string; keymap: Record<string, readonly string[]>; listening: string | undefined; onListen(a: string): void }) {
  if (listening === id) return <span className="key key-wait">press a key… (Esc to cancel)</span>;
  return (
    <button type="button" className="key-btn" onClick={(e) => (e.stopPropagation(), onListen(id))} title="Click, then press the new key" aria-label={`Change the key of ${id}`}>
      {keymap[id]?.length ? keymap[id]!.map((k) => <kbd key={k}>{showCombo(k)}</kbd>) : <span className="muted">none</span>}
    </button>
  );
}

/** One row of the index: a registered command, an action of the table, or both (the command that does the action). */
export interface IndexRow {
  id: string;
  title: string;
  where: string;
  /** The table's action it is: its key can be changed here. */
  action?: string;
  /** A key to show when it isn't one of the table's (the sketcher's L, B…). */
  key?: string;
  disabled?: string;
  run?: () => void;
}

/** The table action a command does: its `action`, else the part of its id after the window ("schematic.wire" → wire). */
export const actionOfCommand = (c: Pick<CommandDef, "id" | "action">, table: ActionTable, windows?: readonly string[]): string | undefined => {
  if (c.action) return c.action in table ? c.action : undefined;
  const dot = c.id.indexOf(".");
  if (windows && !windows.includes(c.id.slice(0, dot))) return undefined; // the layout's Rotate isn't the schematic's
  const tail = c.id.slice(dot + 1);
  return tail in table ? tail : undefined;
};

/**
 * The index's rows for `q` (pure, exported for the unit tests). Typed words: the registry's ranking (D0262) over
 * the commands and the table's own actions. Nothing typed: the current window's commands, then the table's
 * actions in order, then the other commands by title.
 */
export function indexRows(q: string, table: ActionTable, list: CommandDef[], here: string | undefined, p: { appName?: string; runAction?(a: string): void; keyOnly?: readonly string[]; commandWindows?: readonly string[] } = {}): IndexRow[] {
  const byAction = new Map<string, CommandDef>();
  for (const c of list) { const a = actionOfCommand(c, table, p.commandWindows); if (a && !byAction.has(a)) byAction.set(a, c); }
  const keyOnly = new Set(p.keyOnly ?? ["help", "talk"]);
  // The table's actions no command does, as commands of their own (so the same search finds them).
  const own: CommandDef[] = Object.keys(table).filter((a) => !byAction.has(a)).map((a) => ({
    id: `keys.${a}`, title: said(table[a]!.label), where: p.appName ?? "Keys", action: a,
    run: () => (!keyOnly.has(a) && p.runAction ? p.runAction(a) : undefined),
  }));
  const all = [...list, ...own];
  const row = (c: CommandDef): IndexRow => {
    const action = c.id.startsWith("keys.") ? c.action : actionOfCommand(c, table, p.commandWindows);
    const off = c.disabled?.();
    const runnable = !(c.id.startsWith("keys.") && (keyOnly.has(action!) || !p.runAction));
    return { id: c.id, title: c.title, where: c.where, ...(action ? { action } : c.key ? { key: c.key } : {}), ...(off ? { disabled: off } : {}), ...(runnable ? { run: () => c.run() } : {}) };
  };
  if (q.trim()) return searchCommands(q, all, here).map(row);
  const seen = new Set<string>();
  const out: IndexRow[] = [];
  const push = (c: CommandDef | undefined) => { if (c && !seen.has(c.id)) { seen.add(c.id); out.push(row(c)); } };
  for (const c of list) if (here && c.where === here) push(c);
  for (const a of Object.keys(table)) push(byAction.get(a) ?? own.find((o) => o.action === a));
  for (const c of [...list].sort((x, y) => x.title.localeCompare(y.title))) push(c);
  return out;
}

/** The current window's name as commands say it ("layout.selected" → "Layout"; "sketch" → "Sketch"). */
export function hereOf(situation = currentSituation()): string | undefined {
  const w = situation.split(".")[0];
  return w ? w[0]!.toUpperCase() + w.slice(1) : undefined;
}

export function HotkeyIndex(p: HotkeyIndexProps) {
  const version = useCommandsVersion();
  const [note, setNote] = useState("");
  const [q, setQ] = useState(p.query ?? "");
  // The chosen row belongs to the words it was chosen for: new words, the first match, in the same render as their rows.
  // Set back an effect later, an Enter in between took the old number: another command, or none (batch 46 item 1).
  const [chosen, setChosen] = useState({ q, i: 0 });
  const sel = chosen.q === q ? chosen.i : 0;
  const setSel = (i: number) => setChosen({ q, i });
  const [listening, setListening] = useState<string>();
  const box = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const back = useRef<Element | null>(typeof document === "undefined" ? null : document.activeElement);
  useRebind({ ...p, onNote: setNote }, listening, setListening);
  const here = hereOf();
  const rows = useMemo(() => indexRows(q, p.table, commands(), here, p), [q, p.table, here, p.runAction, p.keyOnly, p.appName, p.commandWindows, version]);
  const ask = !!(p.onAsk && q.trim());
  const count = rows.length + (ask ? 1 : 0);

  const close = () => {
    p.onClose();
    (back.current as HTMLElement | null)?.focus?.();
  };
  const run = (i: number) => {
    const r = rows[i];
    if (r) {
      if (r.disabled) return setNote(`${r.title}: ${r.disabled}`);
      if (!r.run) return setNote(r.action ? `${r.title}: press its key (click the key to change it)` : `${r.title}: nothing to run from here`);
      close();
      // After the dialog has gone (the app's keys are no longer held back), as the key itself would.
      setTimeout(() => r.run!(), 0);
    } else if (ask) {
      close();
      p.onAsk!(q.trim());
    }
  };
  const latest = useRef({ count, run, sel, setSel, listening, close });
  latest.current = { count, run, sel, setSel, listening, close };

  useEffect(() => { setTimeout(() => box.current?.focus(), 0); }, []);
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-index="${sel}"]`)?.scrollIntoView?.({ block: "nearest" }); }, [sel]);
  // ↑↓ Enter Esc wherever the focus is while the index is open (captured first, so no view or app key takes them);
  // a button, select or checkbox of the index keeps its own Enter and arrows. Typing a letter elsewhere goes to the box.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const L = latest.current;
      if (L.listening) return; // the rebind listener has it
      const t = e.target as HTMLElement | null;
      const inBox = t === box.current;
      const ownControl = !inBox && !!t && !!dialog.current?.contains(t) && (typingIn(t) || t.tagName === "BUTTON");
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); L.close(); return; }
      if (ownControl) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); e.stopPropagation();
        if (L.count) L.setSel(e.key === "ArrowDown" ? Math.min(L.count - 1, L.sel + 1) : Math.max(0, L.sel - 1));
      } else if (e.key === "Enter") {
        e.preventDefault(); e.stopPropagation();
        L.run(L.sel);
      } else if (!inBox && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && !typingIn(t)) {
        box.current?.focus(); // the key then lands in the box
      }
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);

  return (
    <div className="help-back" onClick={close}>
      <div ref={dialog} className="help help-index" role="dialog" aria-label="Hotkeys" onClick={(e) => e.stopPropagation()}>
        <div className="help-head">
          <strong>Hotkeys and commands</strong>
          <span className="muted">{p.hint}</span>
          <button className="close" onClick={close} aria-label="Close">×</button>
        </div>
        <label className="help-find">
          <span>Type what you want:</span>
          <input data-kept ref={box} className="field-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="rotate, wire, fillet, export…" aria-label="Type what you want" />
        </label>
        <div ref={list} className="help-rows" role="listbox" aria-label="Commands">
          {rows.map((r, i) => (
            <div key={r.id} role="option" data-index={i} data-command={r.id} {...(r.action ? { "data-action": r.action } : {})} aria-selected={i === sel} aria-disabled={!!r.disabled || !r.run}
              className={`find-command-row${i === sel ? " sel" : ""}${r.disabled || !r.run ? " off" : ""}`} onMouseEnter={() => setSel(i)} onClick={() => run(i)}>
              <span className="find-command-title">{r.title}</span>
              <span className="find-command-where">{r.disabled ?? r.where}</span>
              {r.action ? <KeyButton id={r.action} keymap={p.keymap} listening={listening} onListen={setListening} /> : r.key ? <kbd>{showCombo(r.key)}</kbd> : null}
            </div>
          ))}
          {ask && (
            <div role="option" data-index={rows.length} aria-selected={sel === rows.length} className={`find-command-row ask${sel === rows.length ? " sel" : ""}`} onMouseEnter={() => setSel(rows.length)} onClick={() => run(rows.length)}>
              <span className="find-command-title">Ask the agent: “{q.trim()}”</span>
              <span className="find-command-where">chat</span>
            </div>
          )}
          {!count && <div className="find-command-row off">Nothing has those words.</div>}
        </div>
        <p className="muted help-mouse">{p.foot}</p>
        {p.children}
        <div className="help-foot">
          <span className="muted" data-testid="help-note">{note || "Click a row, or Enter for the first. ↑↓ choose; click a key to change it."}</span>
          <button className="mini" onClick={p.onReset}>{p.resetLabel}</button>
        </div>
      </div>
    </div>
  );
}
