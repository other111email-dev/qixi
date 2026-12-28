/**
 * The library window's frame, one layout for Zhinü and Niulang (batch 18 item 2, Zhinü D0382, Niulang D0134;
 * Ben, 2026-11-28: "can you make niulang library consistent with zhinu?"): the search row, the breadcrumb, the
 * browsing columns (Library · Category · Cell · View, left to right), a splitter, then Inputs | Output | card
 * filling the rest of the window's height, with splitters between them too ("would be nice be able drag this
 * up down adjust size"). The app gives what goes in each place: its libraries, categories, cells and views,
 * the one output pane for the picked view, the card. The frame owns only the layout and the sizes.
 *
 * Sizes are the person's (prefs `library`, both apps, `checkLibraryPrefs`): the columns' share of the height,
 * the inputs' and the card's widths; a double-click on a splitter resets that one. While dragging the sizes
 * are local; they are saved when the drag ends. Minimums: the columns 120 px high, the lower part 220 px,
 * inputs 180 px, card 200 px, the output 200 px wide. In a narrow window (the container queries in style.css)
 * everything folds into one column and the splitters hide.
 *
 * Also the person's Chips / Matrix choice for two-column tables (item 3), through `useLibraryInputsMode`, so
 * CellInputs can read it wherever it is drawn inside the frame.
 * Shared styles only (`.libview-*`, `.splitter`, packages/ui/src/style.css).
 */
import type { LibraryLayoutPrefs } from "@zhinu/core";
import { createContext, type CSSProperties, type ReactNode, type Ref, useContext, useEffect, useRef, useState } from "react";
import { savingPrefs } from "../settings/not-saved.ts";
import { Splitter } from "../shell/Splitter.tsx";

interface PrefsClient {
  call(method: "prefs.get", params: Record<string, never>): Promise<{ library?: LibraryLayoutPrefs }>;
  call(method: "prefs.set", params: { prefs: { library: Record<string, unknown> } }): Promise<{ library?: LibraryLayoutPrefs }>;
}

/** The person's library layout (prefs `library`), and a patch saver (null clears a field). Offline: defaults, kept for this window only. */
export function useLibraryLayout(client: unknown): [LibraryLayoutPrefs, (patch: Partial<Record<keyof LibraryLayoutPrefs, unknown>>) => void] {
  const c = client as PrefsClient | undefined;
  const [lay, setLay] = useState<LibraryLayoutPrefs>({});
  useEffect(() => {
    if (!c) return;
    let live = true;
    c.call("prefs.get", {}).then((p) => live && setLay(p.library ?? {}), () => undefined);
    return () => void (live = false);
  }, [c]);
  const save = (patch: Partial<Record<keyof LibraryLayoutPrefs, unknown>>) => {
    setLay((x) => {
      const next: Record<string, unknown> = { ...x };
      for (const [k, v] of Object.entries(patch)) if (v === null || v === undefined) delete next[k]; else next[k] = v;
      return next as LibraryLayoutPrefs;
    });
    if (c) void savingPrefs({ library: patch }, c.call("prefs.set", { prefs: { library: patch } })).then((p) => p?.library && setLay(p.library));
  };
  return [lay, save];
}

type InputsMode = { mode: "chips" | "matrix"; set(m: "chips" | "matrix"): void };
const InputsModeContext = createContext<InputsMode | undefined>(undefined);
/** Chips or Matrix for a two-column table (item 3): the person's choice inside a LibraryFrame, else local. */
export function useLibraryInputsMode(): InputsMode {
  const ctx = useContext(InputsModeContext);
  const [mode, set] = useState<"chips" | "matrix">("chips");
  return ctx ?? { mode, set };
}

export interface LibraryColumn {
  /** Its name (the column's aria-label: "Library", "Category", "Cell", "View"). */
  label: string;
  /** The column's heading (default: the label). */
  head?: ReactNode;
  body: ReactNode;
}

export interface LibraryFrameProps {
  client: unknown;
  /** The search row (search box, the app's own buttons). */
  top?: ReactNode;
  /** The breadcrumb's contents. */
  path: ReactNode;
  error?: ReactNode;
  columns: LibraryColumn[];
  /** Shown under the splitter, before the inputs (Zhinü: a form, a placed part as it is now). */
  below?: ReactNode;
  /** Inputs | Output | card for the picked cell; or, with no cell, `empty` (a line saying what to pick). */
  fn?: { inputs: ReactNode; output: { sub: ReactNode; body: ReactNode }; card: ReactNode };
  empty?: ReactNode;
  viewRef?: Ref<HTMLDivElement>;
  bottomRef?: Ref<HTMLDivElement>;
}

const MIN = { cols: 120, lower: 220, inputs: 180, card: 200, output: 200 };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function LibraryFrame(p: LibraryFrameProps) {
  const [saved, save] = useLibraryLayout(p.client);
  /** Sizes while a splitter is dragged (saved when it ends). */
  const [live, setLive] = useState<LibraryLayoutPrefs>({});
  const lastLive = useRef<LibraryLayoutPrefs>({});
  const lay = { ...saved, ...live };
  const split = useRef<HTMLDivElement>(null), cols = useRef<HTMLDivElement>(null), fn = useRef<HTMLDivElement>(null);
  const start = useRef<{ cols: number; total: number; inputs: number; card: number; width: number }>(undefined);
  const measure = () => {
    const ins = fn.current?.querySelector<HTMLElement>(":scope > .libview-inputs"), card = fn.current?.querySelector<HTMLElement>(":scope > .libview-card");
    start.current = {
      cols: cols.current?.offsetHeight ?? 0,
      total: (split.current?.clientHeight ?? 0) - 10,
      inputs: ins?.offsetWidth ?? 0, card: card?.offsetWidth ?? 0, width: fn.current?.clientWidth ?? 0,
    };
  };
  const drag = (patch: LibraryLayoutPrefs) => { lastLive.current = { ...lastLive.current, ...patch }; setLive(lastLive.current); };
  const done = () => { const l = lastLive.current; lastLive.current = {}; if (Object.keys(l).length) save(l); setLive({}); };
  const modeCtx: InputsMode = { mode: lay.inputs ?? "chips", set: (m) => save({ inputs: m }) };

  const style = {
    ...(lay.split !== undefined ? { "--libview-split": `${lay.split * 100}%` } : {}),
    ...(lay.inputsWidth !== undefined ? { "--libview-in": `${lay.inputsWidth}px` } : {}),
    ...(lay.cardWidth !== undefined ? { "--libview-card": `${lay.cardWidth}px` } : {}),
  } as CSSProperties;
  const room = () => start.current!.width - 2 * 10 - MIN.output;
  return (
    <InputsModeContext.Provider value={modeCtx}>
      <div className="libview" aria-label="Library view" ref={p.viewRef} style={style}>
        {p.top && <div className="libview-top">{p.top}</div>}
        <div className="libview-path" aria-label="Path">{p.path}</div>
        {p.error && <div className="fp-warn" role="alert">{p.error}</div>}
        <div className="libview-split" ref={split}>
          <div className={`libview-cols libview-cols-${p.columns.length}`} ref={cols}>
            {p.columns.map((c) => (
              <div key={c.label} className="libview-col" aria-label={c.label}>
                <div className="libview-head">{c.head ?? c.label}</div>
                {c.body}
              </div>
            ))}
          </div>
          <Splitter orientation="horizontal" label="Resize the columns and the output" className="libview-splitter"
            {...(lay.split !== undefined ? { value: lay.split * 100 } : {})}
            onStart={measure}
            onDrag={(px) => { const s = start.current!; if (s.total <= 0) return; drag({ split: clamp(s.cols + px, MIN.cols, Math.max(MIN.cols, s.total - MIN.lower)) / s.total }); }}
            onDone={done} onReset={() => save({ split: null })} />
          <div className="libview-lower">
            {p.below}
            {p.fn ? (
              <div className="libview-bottom libview-fn" ref={(el) => { fn.current = el; if (typeof p.bottomRef === "function") p.bottomRef(el); else if (p.bottomRef) (p.bottomRef as { current: HTMLDivElement | null }).current = el; }}>
                {p.fn.inputs}
                <Splitter orientation="vertical" label="Resize the inputs" onStart={measure}
                  onDrag={(px) => { const s = start.current!; drag({ inputsWidth: clamp(s.inputs + px, MIN.inputs, Math.max(MIN.inputs, room() - s.card)) }); }}
                  onDone={done} onReset={() => save({ inputsWidth: null })} />
                <div className="libview-box libview-output" aria-label="Output">
                  <div className="libview-head">Output <span className="libview-sub">{p.fn.output.sub}</span></div>
                  {p.fn.output.body}
                </div>
                <Splitter orientation="vertical" label="Resize the card" onStart={measure}
                  onDrag={(px) => { const s = start.current!; drag({ cardWidth: clamp(s.card - px, MIN.card, Math.max(MIN.card, room() - s.inputs)) }); }}
                  onDone={done} onReset={() => save({ cardWidth: null })} />
                {p.fn.card}
              </div>
            ) : p.empty !== undefined && p.empty !== null && p.empty !== false ? (
              <div className="libview-bottom libview-bottom-empty"><div className="muted libview-empty">{p.empty}</div></div>
            ) : null}
          </div>
        </div>
      </div>
    </InputsModeContext.Provider>
  );
}
