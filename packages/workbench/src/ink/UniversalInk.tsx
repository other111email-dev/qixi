/**
 * One Draw for the whole app (D0107, building on D0073/D0074/D0084). Draw in
 * the top bar (or its hotkey, D or Ctrl+Alt+P by default) lays one drawing surface
 * over everything, with one toolbar: Select, Pen, Shapes, Text, colours,
 * Undo, Redo, Clear, Show the chat, Done. A stroke can go anywhere: over the
 * schematic, the board, a datasheet, a table, the 3D view, across two windows.
 *
 * - **Splitting:** when a stroke ends, it is cut into one piece per place it
 *   crossed (core `splitStroke`): each view says which place a screen point is
 *   in and how it maps (draw-mode.ts). Each piece is an ink overlay in its
 *   place's units (sheet mm, board mm, PDF page, window px), so it pans,
 *   zooms and scrolls with what it was drawn on. One stroke is one dispatch,
 *   one undo step.
 * - **Show the chat** attaches the places with ink you haven't shown it yet
 *   (or, if there are none, every place on screen with ink): per place, a
 *   picture cropped round the ink and the ink in words (plain code). A stroke
 *   across two windows gives two attachments that say they belong together.
 * - **Releasing the talk key** (D0356) sends the same attachments with the spoken words at once, for ink
 *   of mine the chat hasn't seen from this visit (`inkToChat`, media/talk-send.ts); no click. Ink on a 3D
 *   view also carries its raw strokes and camera, so an agent can read it by code (D0357).
 * - Undo and redo are the ink's own while drawing, and go through commands;
 *   strokes on a board sketch (Board shapes, D0077) are the design's undo.
 *
 * Shared by Zhinü and Niulang (batch 9, D0227): the ink is kept in an `InkStore` the app supplies (Zhinü:
 * the design's ink overlays; Niulang: the knowledge base's `kb.ink.*`), and "Show the chat" goes through
 * the app's `ChatHost.attachInk`. What only one app has (agent-ink toggles, whiteboards, talking while
 * drawing) comes in through props.
 */
import { said } from "@zhinu/core/words";
import { fitStrokes, acrossIsWhole, acrossWords, type InkAcross, type InkAcrossAnchor, actionIn, comboOf, DRAW_ACTIONS, type DrawAction, inkCrossings, keymapOf, type InkDescription, type InkPlaces, inkSpaceKey, type InkSpace, isDesignSpace, placeName, showCombo, splitStroke, type Stroke, strokeOutline, type ChatAttachment, wholeStroke } from "@zhinu/core";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Refused } from "../keep-typed.tsx";
import { plainError } from "../plain-error.ts";
import { lostWords } from "../settings/not-saved.ts";
import { usePopoutWindows } from "../shell/popout-windows.ts";
import type { AcrossStore, ChatHost, InkAsKept, InkMark, InkStore, NewInk } from "../adapters.ts";
import { distanceToStroke, drawStroke, inkColor } from "./draw.ts";
import { applyInkChange, describeMarks, inkRemoval, putBack, newInk, sameFlat, sameKept, strokeKey, withLook } from "./ink-ops.ts";
import { inkPlayback, usePlaybackFrame, usePlaying } from "./playback.ts";
import { registerCommands } from "../commands/registry.ts";
import { type DrawScope, type DrawTarget, drawMode, drawTargets, useDrawing, useDrawScope, useTargetsVersion, wordsUnder } from "./draw-mode.ts";
import { INK_COLORS } from "./InkLayer.tsx";
import { type InkForChat, inkToChat, PAGE_START, viewStrokesText } from "../media/talk-send.ts";
import { chatClock, inkForMessage, sameDrawing } from "./chat-ink.ts";
import { talkInk } from "../media/talk-ink.ts";
import { type InkTool, InkSurface, TEXT_PX } from "./InkSurface.tsx";
import { usePhoneLayout } from "../shell/narrow.ts";
import { usePhoneSide } from "../shell/phone-side.ts";
import { chatBar } from "../chat/chat-bar.ts";
import { DrawTools } from "./DrawTools.tsx";
import { WhoseInk } from "./WhoseInk.tsx";

type Pt = { x: number; y: number };
type Rect = { left: number; top: number; right: number; bottom: number };
/** A stroke in its place. */
/** `flat`: on a 3D view, kept flat at its camera (Qixi Q0088). */
/** `kept`, `dragged`, `from`: as `NewInk` has them (Niulang 0269). */
type Item = { space: InkSpace; stroke: Stroke; flat?: boolean; kept?: InkAsKept; dragged?: boolean; from?: string };
/** A stroke across places as this page keeps it (Qixi Q0030): who and when are the session's. */
type Across = Omit<InkAcross, "by" | "at" | "origin">;
type Step =
  | { kind: "add" | "erase"; items: Item[] }
  /** `look`: another colour or other words, at the same place. */
  | { kind: "replace"; before: Item[]; after: Item[]; look?: boolean }
  | { kind: "design" }
  | { kind: "multi"; steps: Step[] }
  | { kind: "acrossAdd" | "acrossErase"; list: Across[] }
  | { kind: "acrossReplace"; before: Across; after: Across };
const noAcross: InkAcross[] = [];
const ACROSS = "across\u0001";
const acrossOnly = ({ by: _b, at: _a, origin: _o, ...rest }: InkAcross): Across => rest;
const noMarks: InkMark[] = [];
const noSubscribe = () => () => undefined;

const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const itemKey = strokeKey;

const SCREEN: InkSpace = { type: "screen" };
/** The surface's ids for board sketch shapes (picked with Select) start with this after the target and place. */
const SHAPE = "shape:";
/** The app window itself: ink drawn outside every window (over the header) lands here. */
const mainTarget: DrawTarget = {
  id: "app",
  el: () => document.body,
  spaceAt: () => SCREEN,
  spaces: () => [SCREEN],
  toSpace: (_s, x, y) => ({ x, y }),
  toClient: (_s, p) => p,
  pxPerUnit: () => 1,
  name: () => "the app window",
  info: () => ({ name: "the app window", size: { w: window.innerWidth, h: window.innerHeight }, wordsIn: (b, not) => wordsUnder(document.body, { left: b.min.x, top: b.min.y, right: b.max.x, bottom: b.max.y }, 12, not) }),
};

/**
 * A popped-out window's own area (batch 37 s7): ink drawn there over no view (its title bar) is kept in px from the
 * window's top-left as a place of its own, not as the main window's "screen" ink (that would show in the main window).
 */
const POPOUT_SPACE: InkSpace = { type: "panel", panel: "popout", view: "popped-out window", title: "popped-out window" };
function popoutTarget(w: Window): DrawTarget {
  return {
    id: "app:popout",
    el: () => w.document.body,
    spaceAt: () => POPOUT_SPACE,
    spaces: () => [POPOUT_SPACE],
    toSpace: (_s, x, y) => ({ x, y }),
    toClient: (_s, p) => p,
    pxPerUnit: () => 1,
    name: () => "a popped-out window",
    info: () => ({ name: "a popped-out window", size: { w: w.innerWidth, h: w.innerHeight }, wordsIn: (b) => wordsUnder(w.document.body, { left: b.min.x, top: b.min.y, right: b.max.x, bottom: b.max.y }) }),
  };
}

type ShapeTool = "line" | "arrow" | "rect" | "ellipse" | "step";
/** The strip's short words for the draw keys, and which of them the strip shows while drawing (Zhinü D0384). */
const DRAW_SHORT: Record<DrawAction, string> = { drawUndo: "Undo", drawRedo: "Redo", drawClear: "Clear", drawSelect: "Select", drawPen: "Pen", drawEraser: "Eraser", drawShapes: "Shapes", drawText: "Text", drawColor1: "Red", drawColor2: "Blue", drawColor3: "Green", drawColor4: "Black", drawDelete: "Delete", drawShowChat: "Show the chat", drawFaces: "In 3D / flat" };
// Redo (R) joined in batch 23 item 5 (D0442); Select (V) left the strip to keep it at 8, still on its button and in the index.
const DRAW_STRIP: DrawAction[] = ["drawPen", "drawEraser", "drawShapes", "drawText", "drawUndo", "drawRedo", "drawClear", "drawShowChat"];

/** `short`: in a phone's row, where the whole word found no room. */
const SHAPES: { tool: ShapeTool; label: string; short?: string }[] = [
  { tool: "line", label: "Line" },
  { tool: "arrow", label: "Arrow" },
  { tool: "rect", label: "Rectangle", short: "Box" },
  { tool: "ellipse", label: "Ellipse" },
  { tool: "step", label: "Step" },
];
const TOOLS = new Set<string>(["select", "pen", "marker", "eraser", "line", "arrow", "rect", "ellipse", "step", "text"]);
const loadPrefs = (key: string): { tool: InkTool; color: string; shape: ShapeTool } => {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "{}") as { tool?: string; color?: string; shape?: ShapeTool };
    const tool = v.tool && TOOLS.has(v.tool) && v.tool !== "marker" && v.tool !== "eraser" ? (v.tool as InkTool) : "pen";
    return { tool, color: v.color ?? "red", shape: v.shape && SHAPES.some((x) => x.tool === v.shape) ? v.shape : "rect" };
  } catch {
    return { tool: "pen", color: "red", shape: "rect" };
  }
};

/**
 * Which mark the "shown" record means: its id and when it was kept. The knowledge base numbers ink per place, so
 * after a Clear a new drawing can get an old one's id; with the time it isn't taken for the one already shown (D0356).
 */
const shownId = (o: Pick<InkMark, "id" | "at">) => (o.at ? `${o.id}@${o.at}` : o.id);
/** Ink marks already shown to the chat, per design (or knowledge base), on this device: "Show the chat" sends what's new (D0107). */
const shownKey = (prefix: string, design: string) => `${prefix}.shown.${design}`;
function loadShown(prefix: string, design: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(shownKey(prefix, design)) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}
function saveShown(prefix: string, design: string, ids: Set<string>, alive: Set<string>) {
  try {
    localStorage.setItem(shownKey(prefix, design), JSON.stringify([...ids].filter((id) => alive.has(id))));
  } catch {
    /* private window: not remembered */
  }
}

/**
 * Is the target's area on screen in the OS window `doc` is (not a hidden tab, not another window); without `doc`, in
 * any window open now, the main one or a pop-out (what the chat is shown, batch 37 s7).
 */
function visibleRect(t: DrawTarget, doc?: Document): DOMRect | undefined {
  const el = t.el();
  if (!el || !el.isConnected || (doc ? el.ownerDocument !== doc : el.ownerDocument.defaultView?.closed !== false)) return undefined;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? r : undefined;
}
const cut = (a: Rect, b: Rect): Rect | undefined => {
  const r = { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) };
  return r.right > r.left && r.bottom > r.top ? r : undefined;
};

/** A saved or pending stroke as the surface shows it: in screen px, where it shows. */
interface Shown {
  /** The surface's id for it: target, place and stroke. */
  did: string;
  t: DrawTarget;
  space: InkSpace;
  src: Stroke;
  shown: Stroke;
  clip: Rect;
  /** A board-sketch stroke (D0077), not ink. */
  sketch: boolean;
  /** A stroke across places (Q0030): shown whole (`src` its whole stroke) or this piece of it. */
  across?: InkAcross;
}

function toClientStroke(t: DrawTarget, space: InkSpace, s: Stroke, did: string): Stroke | undefined {
  const k = t.pxPerUnit(space);
  const points: Stroke["points"] = [];
  for (const p of s.points) {
    const c = t.toClient(space, p);
    if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.y)) return undefined;
    points.push(p.p !== undefined ? { ...c, p: p.p } : c);
  }
  return { ...s, id: did, points, width: s.width * k, ...(s.size !== undefined ? { size: s.size * k } : {}) };
}

/** A stroke's chip words while talking (D0165, D0356): what it marks, else what it is and where. */
function talkChip(d: InkDescription, space: InkSpace): string {
  const words = d.marks.map((m) => m.text).join("; ") || d.text || `a stroke ${d.where || `on ${placeName(space)}`}`;
  return words.length > 70 ? `${words.slice(0, 69)}…` : words;
}

// Undo/redo outlive draw mode (Draw, Done, Draw again: Ctrl+Z still takes the last stroke back).
const history = { design: "", undo: [] as Step[], redo: [] as Step[] };

/** The keys the ink layer answers to (combos as core `comboOf` gives them). */
export interface InkKeys {
  ink: string[];
  undo: string[];
  redo: string[];
  cancel: string[];
}

export interface UniversalInkProps {
  /** Where the ink is kept. */
  store: InkStore | undefined;
  /** Where strokes across places are kept, once each (Qixi Q0030); without it (or with no knowledge base) one piece per place. */
  across?: AcrossStore | undefined;
  /** The cell open in this window (a stroke across places names the cells it touched). */
  item?: string | undefined;
  /** What the ink is kept with (a design id, a knowledge base): undo history and "shown to the chat" are per key. */
  historyKey: string;
  /** Whether a change of `historyKey` is the same cell under a new id (Qixi Q0084): what is being typed and Undo go on. */
  sameItem?: (was: string, now: string) => boolean;
  /** This person's id: "Show the chat" sends their own new ink. */
  me?: string | undefined;
  dark: boolean;
  keys: InkKeys;
  /** A dialog that owns the keyboard is open (the hotkeys help). */
  keysOff?: boolean;
  /** The draw tool's own keys while drawing (core `DRAW_ACTIONS`, the person's `keymaps.draw`; batch 18 item 11, Zhinü D0384). */
  drawKeys?: Record<string, readonly string[]>;
  /** Where the tool, colour and shape are remembered, and (with ".shown.<key>") what the chat has seen. */
  storageKey?: string;
  /** Changes when something the views draw from changes (Zhinü: the design's sketches). */
  redrawKey?: unknown;
  /** "Show the chat" hands its attachments to the chat (which opens itself). */
  chat?: Pick<ChatHost, "attachInk"> | undefined;
  toast?: (text: string) => void;
  /** Said while drawing, until something is drawn: where it will be kept, when that isn't where others see it (Qixi Q0575). */
  note?: string | undefined;
  /** The Whiteboards button. */
  whiteboards?: { open(): void; disabled?: boolean } | undefined;
  /** More toolbar controls after Clear (Zhinü: agents' ink), given the agents' marks shown. */
  agentTools?: (agentMarks: InkMark[]) => ReactNode;
  /** Each stroke drawn, with its time (Zhinü: talking while drawing, D0165) and a describer for it. */
  onStrokes?: (items: { space: InkSpace; stroke: Stroke }[], time: { start: number; end: number } | undefined, describe: (space: InkSpace, strokes: Stroke[]) => InkDescription) => void;
  /**
   * The OS window this layer covers (batch 37 s7, D0107 amended): a popped-out window. Left out: the main window,
   * which also puts a layer of its own into every pop-out open (`popoutWindows`), so each OS window has its canvas.
   */
  win?: Window;
}

/** The Text tool's box. `edit`: Draw text already there, opened again (D0175); `why`: refused; `cell`: the one it was for;
 * `left`: the person had gone elsewhere, so it doesn't take the focus back. */
interface Typing { at: Pt; text: string; edit?: { did: string; color: string; px: number; was: string }; why?: string; cell?: string; left?: boolean }

export function UniversalInk(props: UniversalInkProps) {
  const popouts = usePopoutWindows();
  return (
    <>
      <InkLayerIn {...props} />
      {/* One Draw canvas per OS window (Qixi Q0030; batch 37 s7): each pop-out gets its own, in its own document. */}
      {!props.win && popouts.map((w) => {
        const host = popoutHost(w);
        return host ? createPortal(<InkLayerIn {...props} win={w} />, host, host.dataset["uink"]) : null;
      })}
    </>
  );
}

/** Where a pop-out's ink layer goes: a div of its own at the end of the window's body, made once per window. */
const hosts = new WeakMap<Window, HTMLElement>();
let hostCount = 0;
function popoutHost(w: Window): HTMLElement | undefined {
  if (w.closed) return undefined;
  const had = hosts.get(w);
  if (had?.isConnected) return had;
  const body = w.document.body;
  if (!body) return undefined;
  const el = w.document.createElement("div");
  el.className = "uink-host";
  // The portal's key: stable while the window is open.
  el.dataset["uink"] = `uink-${++hostCount}`;
  body.appendChild(el);
  hosts.set(w, el);
  return el;
}

/** A pen's width, in px on screen. */
const widthOf = (tool: InkTool) => (tool === "marker" ? 14 : 3);

function InkLayerIn({ store, across, item, historyKey: designId, sameItem, me, dark, keys: keymap, drawKeys, keysOff, storageKey = "qixi.ink", redrawKey, chat, toast = () => undefined, note, whiteboards, agentTools, onStrokes, win }: UniversalInkProps) {
  /** The OS window this layer covers, and whether it is a pop-out (one layer per OS window, batch 37 s7). */
  const W = win ?? window;
  const D = W.document;
  const nested = W !== window;
  const appTarget = useMemo(() => (nested ? popoutTarget(W) : mainTarget), [W, nested]);
  const drawing = useDrawing(), layout = usePhoneLayout(), side = usePhoneSide();
  /** On a phone the tools are in the bar at the bottom (Q0126); a popped-out window has them itself. */
  const place = !nested && layout ? side.ink : null, phone = !!place;
  const scopeNow = useDrawScope();
  const targetsVersion = useTargetsVersion();
  const root = useRef<HTMLDivElement>(null);
  const passive = useRef<HTMLCanvasElement>(null);
  const [prefs, drawPrefs] = useState(() => loadPrefs(storageKey));
  /** What is chosen, from the key or click on: the page draws it a moment later, and a stroke may have begun by then (batch 51 item 4). */
  const chosen = useRef(prefs);
  const setPrefs = (change: (p: typeof prefs) => typeof prefs) => drawPrefs((chosen.current = change(chosen.current)));
  const [menu, setMenu] = useState(false);
  const [selected, drawSelected] = useState<string>();
  /** The picked drawing, from the click or key on, as `chosen` is: P, 3 and a stroke at once recoloured the one picked before. */
  const picked = useRef<string>(undefined);
  const setSelected = (id: string | undefined) => drawSelected((picked.current = id));
  const [typing, setTyping] = useState<Typing>();
  /** Words that were refused, waiting for their box to open again: another may be open, or Draw off (batch 47 item 7). */
  const refused = useRef<Typing[]>([]);
  const [, setRefusals] = useState(0);
  /** The cell in front: Zhinü's by `historyKey`, Niulang's by `item` (its history is one for all). */
  const cell = `${designId}\u0001${item ?? ""}`, cellNow = useRef(cell), keyWas = useRef(designId);
  const typingNow = useRef(typing), gone = useRef(false);
  typingNow.current = typing;
  // A popped-out window closed: nothing opens here again, so its refused words are said under the bar.
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      for (const t of [...refused.current, typingNow.current]) if (t?.why) lostWords(t.text.trim(), t.why);
    };
  }, []);
  // Words not kept yet stay with the cell they are for: their box opens again when that cell is back.
  useLayoutEffect(() => {
    const was = cellNow.current;
    cellNow.current = cell;
    if (was === cell) return;
    if (sameItem?.(keyWas.current, designId)) {
      for (const t of refused.current) if (t.cell === was) t.cell = cell;
      return; // the same cell under its new id: what is being typed goes on
    }
    if (!typing) return;
    if (typing.text.trim() && (typing.why || typing.text.trim() !== typing.edit?.was.trim())) {
      refused.current.unshift({ ...typing, cell: was });
      toast(`Not saved: “${typing.text.trim()}”. It opens again with the cell it is for.`);
    }
    setTyping(undefined);
  }, [cell]);
  /** Bumps when a target moves, pans, zooms or scrolls. */
  const [frame, setFrame] = useState(0);
  /** On a narrow phone only the colour in use is shown; a tap on it shows the others. */
  const [colours, setColours] = useState(false);
  // Draw begins with its menu shut.
  useEffect(() => { if (!drawing) setColours(false); }, [drawing]);
  /** Bumps while an agent's sketch plays (D0128). */
  const playFrame = usePlaybackFrame();
  const playing = usePlaying();
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(prefs));
    } catch {
      /* private window: not remembered */
    }
  }, [prefs]);
  if (history.design !== designId) Object.assign(history, { design: designId, ...(sameItem?.(history.design, designId) ? {} : { undo: [], redo: [] }) });
  useLayoutEffect(() => void (keyWas.current = designId), [designId]);
  useEffect(() => {
    if (drawing) return;
    if (typing?.why) refused.current.unshift({ ...typing, cell });
    (setTyping(undefined), setSelected(undefined), setMenu(false));
  }, [drawing]);
  useEffect(() => {
    const i = drawing && !typing ? refused.current.findIndex((t) => t.cell === cell) : -1;
    if (i >= 0) setTyping(refused.current.splice(i, 1)[0]);
  });

  // Saved ink, by place.
  const ink = useSyncExternalStore(store?.subscribe ?? noSubscribe, store ? () => store.marks() : () => noMarks, () => noMarks);
  const shownOf = (m: InkMark, target?: string) => store?.shown?.(m, target) ?? m.strokes;
  const byPlace = useMemo(() => {
    const m = new Map<string, { space: InkSpace; marks: InkMark[]; strokes: Stroke[] }>();
    for (const o of ink) {
      const k = inkSpaceKey(o.space);
      const g = m.get(k) ?? { space: o.space, marks: [], strokes: [] };
      g.marks.push(o);
      // Zhinü: sheet ink anchored to a part is drawn where the part is now (D0128).
      // Over a 3D view: in px of the place's size (its marks may be drawn at several).
      g.strokes.push(...fitStrokes(shownOf(o), o.space, g.space));
      m.set(k, g);
    }
    return m;
  }, [ink, store]);
  /** Strokes sent but not back from the session yet (so they don't flicker), and ones being erased. */
  const [pending, setPending] = useState<Item[]>([]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const savedKeys = useMemo(() => new Set(ink.flatMap((o) => o.strokes.map((s) => itemKey(o.space, s.id)))), [ink]);
  /** Strokes this page sent, by key: the uuid of the overlay each became (see add, erase). */
  const sentAdds = useRef(new Map<string, Promise<string | undefined>>());
  useEffect(() => {
    for (const k of savedKeys) sentAdds.current.delete(k);
    setPending((p) => (p.some((i) => savedKeys.has(itemKey(i.space, i.stroke.id))) ? p.filter((i) => !savedKeys.has(itemKey(i.space, i.stroke.id))) : p));
    setHidden((h) => (h.size && [...h].some((k) => !savedKeys.has(k)) ? new Set([...h].filter((k) => savedKeys.has(k))) : h));
  }, [savedKeys]);
  // Strokes across places (Q0030), kept once each.
  const acrossList = useSyncExternalStore(across?.subscribe ?? noSubscribe, across ? () => across.list() : () => noAcross, () => noAcross);
  const hasPassive = ink.some((o) => !isDesignSpace(o.space) || store?.onPage?.(o.id)) || acrossList.length > 0;
  const agentInk = useMemo(() => ink.filter((o) => o.origin === "ai"), [ink]);
  /** Other people's ink: the pointer over it says whose (batch 50 item 13). */
  const isOthers = (o: { origin: string; by: string }) => o.origin === "human" && !!me && !!o.by && o.by !== "human" && o.by !== me;
  const othersInk = useMemo(() => ink.filter(isOthers).map((o) => ({ space: o.space as InkSpace, by: o.by, strokes: shownOf(o) })), [ink, store, me]);

  // Follow the views: redraw when any of them moves, pans, zooms or scrolls.
  useEffect(() => {
    if (!drawing && !hasPassive) return;
    let raf = 0, last = "";
    const tick = () => {
      const parts: string[] = [String(W.innerWidth), String(W.innerHeight)];
      for (const t of drawTargets.all()) {
        const r = visibleRect(t, D);
        if (!r) continue;
        parts.push(t.id, r.left.toFixed(1), r.top.toFixed(1), r.width.toFixed(1), r.height.toFixed(1));
        for (const s of t.spaces()) {
          const a = t.toClient(s, { x: 0, y: 0 }), b = t.toClient(s, { x: 100, y: 100 });
          parts.push(inkSpaceKey(s), a ? `${a.x.toFixed(1)},${a.y.toFixed(1)}` : "-", b ? `${b.x.toFixed(1)},${b.y.toFixed(1)}` : "-");
        }
      }
      const sig = parts.join("|");
      if (sig !== last) {
        last = sig;
        setFrame((f) => f + 1);
      }
      raf = W.requestAnimationFrame(tick);
    };
    tick();
    return () => W.cancelAnimationFrame(raf);
  }, [drawing, hasPassive, W]);

  /** Is this the OS window's own place ("screen" in the main window, the pop-out's own area in a pop-out). */
  const isOwnPlace = (space: InkSpace) => inkSpaceKey(space) === inkSpaceKey(appTarget.spaces()[0]!);
  /** The window showing a place now in this OS window (the app window for its own place), if any. */
  const targetShowing = (space: InkSpace): DrawTarget | undefined => {
    if (isOwnPlace(space)) return appTarget;
    if (space.type === "screen") return undefined;
    const k = inkSpaceKey(space);
    return drawTargets.all().find((t) => visibleRect(t, D) && t.spaces().some((sp) => inkSpaceKey(sp) === k));
  };
  /** Where a piece of a stroke across places is on screen now, and its place's zoom (Q0030). */
  const pieceNow = (x: InkAcrossAnchor) => {
    const t = targetShowing(x.space), p = x.piece.points[0];
    const at = t && p ? t.toClient(x.space, p) : undefined;
    return t && at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { at, scale: t.pxPerUnit(x.space) } : undefined;
  };
  /** Every stroke on screen, in screen px, by target and place. */
  const shownList = useMemo(() => {
    const out: Shown[] = [];
    const win: Rect = { left: 0, top: 0, right: W.innerWidth, bottom: W.innerHeight };
    for (const t of [...drawTargets.all(), appTarget]) {
      // Such a view doesn't know the ink only this page has (Q0575): that is drawn here.
      const own = !drawing && !!t.drawsOwn;
      const r = t === appTarget ? win : visibleRect(t, D);
      if (!r) continue;
      for (const space of t.spaces()) {
        const k = inkSpaceKey(space);
        const c = t.clip?.(space);
        const clip = cut(r, c ?? r);
        if (!clip) continue;
        const add = (s: Stroke, sketch: boolean, at: InkSpace = space) => {
          const did = `${t.id}\u0001${k}\u0001${sketch ? "sketch:" : ""}${s.id}`;
          const shown = toClientStroke(t, at, s, did);
          if (shown) out.push({ did, t, space: at, src: s, shown, clip, sketch });
        };
        const all = byPlace.get(k), here = own ? (all?.marks.filter((o) => store?.onPage?.(o.id)) ?? []) : [];
        const g = own ? here.length ? { space: all!.space, marks: here, strokes: here.flatMap((o) => fitStrokes(shownOf(o), o.space, all!.space)) } : undefined : all;
        // Over a 3D view each mark as this window has its part, in px of the view as it was drawn.
        const kept: [Stroke, InkSpace][] = !g ? [] : space.type === "view" ? g.marks.flatMap((o) => shownOf(o, t.id).map((s): [Stroke, InkSpace] => [s, o.space])) : g.strokes.map((s) => [s, space]);
        for (const [s, at] of kept) if (!hidden.has(itemKey(space, s.id))) add(s, false, at);
        if (!own) for (const i of pending) if (inkSpaceKey(i.space) === k && !savedKeys.has(itemKey(space, i.stroke.id))) add(i.stroke, false, i.space);
        if (drawing && t.shapes?.on && t.spaces()[0] === space) for (const s of t.shapes.strokes) add(s, true);
      }
    }
    // Strokes across places (Q0030): whole while every piece is where it was drawn, else each window its own piece.
    // Drawn by this layer in every place, also on views that draw their own ink (they don't know these).
    for (const a of acrossList) {
      if (acrossIsWhole(a, (x) => pieceNow(x))) {
        const did = `${ACROSS}${a.id}\u0001*`;
        out.push({ did, t: appTarget, space: SCREEN, src: a.stroke!, shown: { ...a.stroke!, id: did }, clip: win, sketch: false, across: a });
        continue;
      }
      a.anchors.forEach((x, i) => {
        const t = targetShowing(x.space), r = t && (t === appTarget ? win : visibleRect(t, D));
        if (!t || !r) return;
        const c = t.clip?.(x.space);
        const clip = cut(r, c ?? r);
        const did = `${ACROSS}${a.id}\u0001${i}`;
        const shown = clip && toClientStroke(t, x.space, x.piece, did);
        if (shown) out.push({ did, t, space: x.space, src: x.piece, shown, clip: clip!, sketch: false, across: a });
      });
    }
    return out;
  }, [drawing, byPlace, pending, hidden, savedKeys, frame, targetsVersion, redrawKey, playFrame, acrossList, appTarget]);
  const byDid = useMemo(() => new Map(shownList.map((s) => [s.did, s])), [shownList]);
  /** What each stroke across places shows now (Q0030), for tests and a look in the inspector: "<id>:whole" or "<id>:<pieces>". */
  const acrossShownText = useMemo(() => {
    const n = new Map<string, string>();
    for (const x of shownList) if (x.across) n.set(x.across.id, x.did.endsWith("\u0001*") ? "whole" : String(Number(n.get(x.across.id) ?? 0) + 1));
    return [...n].map(([id, v]) => `${id}:${v}`).join(" ");
  }, [shownList]);

  // While draw mode is off: ink in places that don't draw their own (a PDF page, a window), on a see-through canvas.
  useEffect(() => {
    const el = passive.current;
    if (!el || drawing) return;
    const dpr = W.devicePixelRatio || 1;
    el.width = Math.round(W.innerWidth * dpr);
    el.height = Math.round(W.innerHeight * dpr);
    const ctx = el.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W.innerWidth, W.innerHeight);
    for (const s of shownList) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(s.clip.left, s.clip.top, s.clip.right - s.clip.left, s.clip.bottom - s.clip.top);
      ctx.clip();
      drawStroke(ctx, s.shown, (p) => p, 1, dark);
      ctx.restore();
    }
  }, [shownList, drawing, dark]);

  // ---------- Commands ----------

  const fail = (e: Error) => toast(e.message);
  const change = (c: { erase: string[]; add: NewInk[] }) => (store ? applyInkChange(store, c) : undefined);
  const removal = (keys: Set<string>) => inkRemoval(ink, keys, store?.flat?.bind(store), store?.asKept?.bind(store));
  /** Is a stroke flat on its 3D view now (kept so, or on its way)? Undefined: this page doesn't have it. */
  const isFlat = (space: InkSpace, id: string): boolean | undefined => {
    if (space.type !== "view") return false;
    const k = itemKey(space, id);
    const kept = ink.find((o) => o.strokes.some((s) => s.id === id) && inkSpaceKey(o.space) === inkSpaceKey(space));
    if (kept) return !!store?.flat?.(kept, id);
    const sent = pending.find((i) => itemKey(i.space, i.stroke.id) === k);
    return sent && !!sent.flat;
  };
  /** A stroke on a 3D view as it is kept now, also one still on its way (the store has it at once). */
  const keptNow = (space: InkSpace, id: string): InkAsKept | undefined => {
    if (space.type !== "view" || !store?.asKept) return undefined;
    const k = inkSpaceKey(space), o = store.marks().find((m) => m.strokes.some((s) => s.id === id) && inkSpaceKey(m.space) === k);
    return o && store.asKept(o, id);
  };
  /** Before strokes go: the undo step remembers which only this page had (Q0575), which were flat then ("Keep it flat" and "Put it in 3D" change it), and how they are kept: put back, they are not read again. */
  const noteFlat = (items: Item[]) => {
    for (const i of items) {
      i.stroke = store?.asDrawn?.(i.stroke) ?? i.stroke;
      const flat = isFlat(i.space, i.stroke.id);
      if (flat) i.flat = true;
      else if (flat === false) delete i.flat;
      const kept = keptNow(i.space, i.stroke.id);
      if (kept) i.kept = kept;
      else sameKept(i, flat, kept);
    }
  };
  /** Ink that wasn't saved is still shown by a store that tries again; words that go back into their box aren't also left there. */
  const giveUp = (e: Error, no: (e: Error) => void) => {
    const kept = (e as Error & { kept?: string[] }).kept;
    if (no !== fail && kept?.length) void store?.erase(kept).catch(() => undefined);
  };
  /** The line with Try again says it (below): no passing message as well. */
  const toldBelow = (e: Error, no: (e: Error) => void) => no === fail && !!(e as Error & { kept?: string[] }).kept?.length && !!store?.refused?.();
  /** `no`: instead of a passing message when it is refused. */
  const add = (list: Item[], no: (e: Error) => void = fail) => {
    if (!list.length) return;
    const items = list.map((i) => ({ ...i })); // the history's own may get a new id later (putBack)
    setPending((p) => [...p, ...items]);
    const keys = new Set(items.map((i) => itemKey(i.space, i.stroke.id)));
    setHidden((h) => ([...h].some((k) => keys.has(k)) ? new Set([...h].filter((k) => !keys.has(k))) : h));
    const sent = change({ erase: [], add: newInk(items) });
    // Each stroke becomes one mark; remember which, until this page has the change back (see erase).
    items.forEach((it, i) => {
      const k = itemKey(it.space, it.stroke.id);
      const made = sent?.then((r) => r[i], () => undefined);
      if (made) sentAdds.current.set(k, made);
    });
    void sent?.catch((e: Error) => {
      setPending((p) => p.filter((i) => !items.includes(i)));
      giveUp(e, no);
      if (!toldBelow(e, no)) no(e);
    });
  };
  /** Of these strokes, the ones sent but not back in this page's state yet: erased once their add has landed. */
  const eraseUnsaved = (keys: Set<string>) => {
    const unsaved = [...keys].filter((k) => !savedKeys.has(k));
    for (const k of unsaved) {
      const made = sentAdds.current.get(k);
      if (made)
        void made.then((uuid) => {
          if (uuid) void change({ erase: [uuid], add: [] })?.catch(fail);
        });
    }
    return unsaved;
  };
  const erase = (items: Item[]) => {
    noteFlat(items);
    const keys = new Set(items.map((i) => itemKey(i.space, i.stroke.id)));
    setPending((p) => p.filter((i) => !keys.has(itemKey(i.space, i.stroke.id))));
    // Strokes sent but not back in this page's state yet (an undo right after drawing, on a busy server):
    // the server has them or soon will, so remove the overlays they became once the add has landed.
    // Before, these were only dropped here and stayed on the server, and the undo step was used up.
    const unsaved = eraseUnsaved(keys);
    if (unsaved.length === keys.size) return;
    for (const k of unsaved) keys.delete(k);
    setHidden((h) => new Set([...h, ...keys]));
    void change(removal(keys))?.catch((e: Error) => {
      setHidden(new Set());
      fail(e);
    });
  };
  /** Swap strokes for changed copies (moved, recoloured) in one batch: one undo step. */
  const swap = (before: Item[], changed: Item[], no: (e: Error) => void = fail) => {
    noteFlat(before);
    const after = changed.map((i) => ({ ...i }));
    const gone = new Set(before.map((i) => itemKey(i.space, i.stroke.id)));
    setHidden((h) => new Set([...h, ...gone]));
    setPending((p) => [...p.filter((i) => !gone.has(itemKey(i.space, i.stroke.id))), ...after]);
    // A stroke not back from the server yet (edited or moved right after drawing, on a busy server) isn't in
    // this page's marks, so removal() can't see it: it's erased when its add lands, as erase() does. Before,
    // the old one stayed on the server beside its changed copy (a full e2e run, draw-text-edit).
    eraseUnsaved(gone);
    const r = removal(gone);
    const sent = change({ erase: r.erase, add: [...r.add, ...newInk(after)] });
    // The changed copies' marks too, for the next change made before they're back.
    after.forEach((it, i) => {
      const made = sent?.then((ids) => ids[r.add.length + i], () => undefined);
      if (made) sentAdds.current.set(itemKey(it.space, it.stroke.id), made);
    });
    void sent?.catch((e: Error) => {
      setHidden(new Set());
      setPending((p) => p.filter((i) => !after.includes(i)));
      giveUp(e, no);
      if (!toldBelow(e, no)) no(e);
    });
  };
  // Strokes across places (Q0030): kept and removed as whole strokes, one undo step each change.
  const acrossPut = (list: Across[]) => { for (const a of list) void across?.put(a).catch(fail); };
  const acrossRemove = (list: Across[]) => { if (list.length) void across?.remove(list.map((a) => a.id)).catch(fail); };
  const record = (s: Step) => {
    history.undo.push(s);
    history.redo = [];
  };
  /** Not done after all: nothing of it to undo. */
  const unrecord = (s: Step | undefined) => void (history.undo = history.undo.filter((x) => x !== s));
  const designStep = (which: "undo" | "redo") => store?.undoOther?.(which);
  const run = (s: Step, back: boolean) => {
    if (s.kind === "multi") return (back ? [...s.steps].reverse() : s.steps).forEach((x) => run(x, back));
    if (s.kind === "design") return designStep(back ? "undo" : "redo");
    // What comes back is sent anew: under new ids, which the steps kept follow (putBack).
    const again = (items: Item[]) => putBack(items, [...history.undo, ...history.redo], newId);
    if (s.kind === "replace") {
      // "Put it in 3D" or "Keep it flat" since: this step changed only the look or the place, so that stays (Q0088).
      const from = back ? s.after : s.before, to = back ? s.before : s.after;
      sameFlat(from, to, (i) => isFlat(i.space, i.stroke.id));
      to.forEach((i, n) => {
        const f = from[n];
        if (f) sameKept(i, isFlat(f.space, f.stroke.id), keptNow(f.space, f.stroke.id), s.look ? i.stroke : undefined);
      });
      return back ? swap(s.after, again(s.before)) : swap(s.before, again(s.after));
    }
    if (s.kind === "acrossAdd" || s.kind === "acrossErase") return (s.kind === "acrossAdd") === back ? acrossRemove(s.list) : acrossPut(s.list);
    if (s.kind === "acrossReplace") return acrossPut([back ? s.before : s.after]);
    if (s.kind !== "add" && s.kind !== "erase") return;
    // Undoing an add erases; undoing an erase adds the same strokes back.
    if ((s.kind === "add") === back) erase(s.items);
    else add(again(s.items));
  };
  const undoStep = () => {
    const s = history.undo.pop();
    if (!s) return;
    history.redo.push(s);
    setSelected(undefined);
    run(s, true);
  };
  const redoStep = () => {
    const s = history.redo.pop();
    if (!s) return;
    history.undo.push(s);
    setSelected(undefined);
    run(s, false);
  };

  // ---------- Where a stroke goes ----------

  /** The places on screen now, for splitting a stroke (core splitStroke). */
  const placesNow = (): InkPlaces & { fallback: string; viewAt(p: Pt): string | undefined } => {
    const byEl = new Map<Element, DrawTarget>();
    for (const t of drawTargets.all()) if (visibleRect(t, D)) byEl.set(t.el()!, t);
    const keyed = new Map<string, { t: DrawTarget; space: InkSpace }>();
    const keyOf = (t: DrawTarget, space: InkSpace) => {
      const k = `${t.id}\u0001${inkSpaceKey(space)}`;
      keyed.set(k, { t, space });
      return k;
    };
    const fallback = keyOf(appTarget, appTarget.spaces()[0]!);
    /** Under a point: what is there, topmost first, without this surface and its toolbar. */
    const under = (p: Pt) => D.elementsFromPoint(p.x, p.y).find((e) => !root.current?.contains(e));
    return {
      fallback,
      /** The 3D view of the window a point is on, also on that window's own title, key strip or lists (Qixi Q0088). */
      viewAt(p) {
        const e = under(p);
        const frame = e?.closest(".dv-groupview");
        for (const [el, t] of byEl) {
          if (!e || !(el.contains(e) || (frame && el.closest(".dv-groupview") === frame))) continue;
          const sp = t.spaces()[0];
          if (sp?.type === "view") return keyOf(t, sp);
        }
        return undefined;
      },
      at(p) {
        // The topmost thing under the point that isn't this surface or its toolbar, then up to the view it's in.
        for (const e of D.elementsFromPoint(p.x, p.y)) {
          if (root.current?.contains(e)) continue;
          for (let n: Element | null = e; n; n = n.parentElement) {
            const t = byEl.get(n);
            if (!t) continue;
            const sp = t.spaceAt(p.x, p.y);
            return sp ? keyOf(t, sp) : undefined;
          }
          return undefined;
        }
        return undefined;
      },
      space: (k) => keyed.get(k)!.space,
      toSpace: (k, p) => {
        const { t, space } = keyed.get(k)!;
        return t.toSpace(space, p.x, p.y);
      },
      pxPerUnit: (k) => {
        const { t, space } = keyed.get(k)!;
        return t.pxPerUnit(space);
      },
    };
  };
  /**
   * A stroke over two or more windows as it is kept (Q0030): the whole stroke as drawn, and per place it touches, in
   * order, its piece in the place's units, the place's name, what the piece marks there, and where it was on screen.
   */
  const acrossOf = (s: Stroke, pieces: ReturnType<typeof splitStroke>): Across => {
    const cut300 = (t: string) => (t.length > 300 ? `${t.slice(0, 299)}…` : t);
    const anchors = pieces.map((p) => {
      const t = drawTargets.get(p.key.split("\u0001")[0]!) ?? appTarget;
      const d = describePlaceInk(p.space, [{ id: p.stroke.id, space: p.space, strokes: [p.stroke], by: me ?? "human", origin: "human", kept: false }], t);
      const at = p.stroke.points[0] ? t.toClient(p.space, p.stroke.points[0]) : undefined;
      return {
        space: p.space,
        name: cut300(d.where.replace(/^on /, "") || t.name(p.space) || placeName(p.space)),
        piece: p.stroke,
        ...(at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { drawnAt: { x: at.x, y: at.y }, scale: t.pxPerUnit(p.space) } : {}),
        touches: d.marks.map((m) => cut300(m.text)).filter(Boolean).slice(0, 32),
        marks: d.anchors.slice(0, 32),
      };
    });
    const items = [...new Set([...(item ? [item] : []), ...pieces.flatMap((p) => (p.space.type === "view" ? [p.space.item] : []))])];
    return { id: s.id, items, stroke: s, window: { w: W.innerWidth, h: W.innerHeight }, anchors };
  };
  type Piece = ReturnType<typeof splitStroke>[number];
  const targetOf = (p: Piece) => drawTargets.get(p.key.split("\u0001")[0]!) ?? appTarget;
  /** The sketch a piece belongs to, on a view with one on. */
  const shapesAt = (p: Piece) => {
    const t = targetOf(p), first = t.shapes?.on ? t.spaces()[0] : undefined;
    return first && inkSpaceKey(first) === inkSpaceKey(p.space) ? t.shapes : undefined;
  };
  const itemsOf = (pieces: Piece[], in3d: boolean): Item[] => pieces.map((p) => ({ space: p.space, stroke: p.stroke, ...(p.space.type === "view" ? { from: targetOf(p).id, ...(in3d ? {} : { flat: true }) } : {}) }));
  /** A stroke drawn on the surface (screen px): one piece per place it crosses, one command batch, one undo step. */
  const onStroke = (s: Stroke, time?: { start: number; end: number }, no?: (e: Error) => void) => {
    const pl = placesNow();
    // Where a stroke starts decides (Qixi Q0088): on a 3D window it is that window's, whole, and in 3D, unless flat was asked for.
    const on3d = drawMode.scope === "in3d" && s.points[0] ? pl.viewAt(s.points[0]) : undefined;
    // A dock window's own area around a view (its toolbar) is only passed over on the way from one view to another.
    const pieces = on3d ? [wholeStroke(s, pl, on3d)] : splitStroke(s, pl, pl.fallback, { minor: (k) => k.startsWith("panel:") });
    // Over two or more windows (Q0030): kept once, whole, with every place it touches as an anchor.
    const onSketch = pieces.some(shapesAt);
    if (across?.available() && !onSketch && new Set(pieces.map((p) => p.key)).size > 1) {
      const a = acrossOf(s, pieces), whole: Step = { kind: "acrossAdd", list: [a] };
      record(whole);
      // Refused, it doesn't go: its pieces are each place's own, where a drawing that can't be saved stays in sight (Q0575).
      void across.put(a).catch(() => {
        if (history.redo.includes(whole)) return; // undone meanwhile
        const items = itemsOf(pieces, false);
        history.undo = history.undo.map((x) => (x === whole ? { kind: "add", items } : x));
        add(items);
      });
      if (talkInk.active && time) talkInk.add(time.start, time.end, acrossWords({ ...a, by: me ?? "you", at: new Date().toISOString(), origin: "human" }).replace(/ \[ink [^\]]*\]$/, "").slice(0, 70));
      return;
    }
    const inkItems = itemsOf(pieces.filter((p) => !shapesAt(p)), !!on3d);
    let sketched = false;
    for (const p of pieces) {
      // On a view whose strokes mean something (the board sketch, D0077), they go to its sketch.
      const shapes = shapesAt(p);
      if (shapes) (shapes.onStroke(p.stroke), (sketched = true));
    }
    let step: Step | undefined;
    add(inkItems, no && ((e) => (unrecord(step), no(e))));
    // Zhinü: talking while drawing (D0165), each stroke's words kept with its time for the transcript.
    const describeOne = (space: InkSpace, strokes: Stroke[]) => describePlaceInk(space, [{ id: strokes[0]?.id ?? "", space, strokes, by: me ?? "human", origin: "human", kept: false }], targetFor(space));
    if (onStrokes && inkItems.length) onStrokes(inkItems, time, describeOne);
    // Without the app's own (Niulang): each stroke's chip in words, by plain code, for the transcript (D0356).
    else if (talkInk.active && time) for (const it of inkItems) talkInk.add(time.start, time.end, talkChip(describeOne(it.space, [it.stroke]), it.space));
    const steps: Step[] = [...(inkItems.length ? [{ kind: "add", items: inkItems } as Step] : []), ...(sketched ? [{ kind: "design" } as Step] : [])];
    step = steps.length > 1 ? { kind: "multi", steps } : steps[0];
    if (step) record(step);
  };
  /** Strokes under the eraser that a window draws itself (the 3D view's of other cameras), by the id the surface gets for them. */
  const drawnThere = useRef(new Map<string, Item>());
  const eraseAlso = (x: number, y: number, reach: number): string[] => {
    const under = D.elementsFromPoint(x, y).find((e) => !root.current?.contains(e));
    const t = under && shownTargets.find((k) => k.drawnAt && k.el()?.contains(under));
    return (t?.drawnAt?.(x, y, reach, true) ?? []).flatMap(({ space, stroke: id }) => {
      const g = byPlace.get(inkSpaceKey(space)), stroke = g?.strokes.find((s) => s.id === id);
      if (!g || !stroke) return [];
      const key = `there:${itemKey(g.space, id)}`;
      drawnThere.current.set(key, { space: g.space, stroke });
      return [key];
    });
  };
  const onErase = (dids: string[]) => {
    const items: Item[] = dids.flatMap((d) => drawnThere.current.get(d) ?? []);
    drawnThere.current.clear();
    const sketch = new Map<DrawTarget, string[]>();
    const gone = new Map<string, Across>();
    for (const d of dids) {
      const s = byDid.get(d);
      if (!s) continue;
      // Any piece of a stroke across places erases the whole stroke (Q0030): it is one mark.
      if (s.across) {
        gone.set(s.across.id, acrossOnly(s.across));
        continue;
      }
      if (s.sketch) sketch.set(s.t, [...(sketch.get(s.t) ?? []), s.src.id]);
      else if (!items.some((i) => i.stroke.id === s.src.id && inkSpaceKey(i.space) === inkSpaceKey(s.space))) items.push({ space: s.space, stroke: s.src });
    }
    for (const [t, ids] of sketch) t.shapes?.onErase(ids);
    const acrossGone = [...gone.values()];
    if (acrossGone.length) acrossRemove(acrossGone);
    if (items.length) erase(items);
    const steps: Step[] = [...(items.length ? [{ kind: "erase", items } as Step] : []), ...(acrossGone.length ? [{ kind: "acrossErase", list: acrossGone } as Step] : [])];
    if (steps.length) record(steps.length === 1 ? steps[0]! : { kind: "multi", steps });
    if (picked.current && dids.includes(picked.current)) setSelected(undefined);
  };
  /** `look`: another colour or other words; else it is dragged. */
  const replaceShown = (d: Shown, change: (s: Stroke) => Stroke, look: boolean, no?: (e: Error) => void) => {
    if (d.sketch) return;
    // A stroke across places: the same change to the whole stroke and every piece (a new colour), kept under its id.
    if (d.across) {
      const before = acrossOnly(d.across);
      const after: Across = { ...before, ...(before.stroke ? { stroke: { ...change(before.stroke), id: before.stroke.id } } : {}), anchors: before.anchors.map((x) => ({ ...x, piece: { ...change(x.piece), id: x.piece.id } })) };
      record({ kind: "acrossReplace", before, after });
      acrossPut([after]);
      return;
    }
    const before: Item = { space: d.space, stroke: d.src }, after: Item = { space: d.space, stroke: { ...change(d.src), id: newId() }, ...(isFlat(d.space, d.src.id) ? { flat: true } : {}), from: d.t.id };
    // Not read into the model again: another look keeps its place there, a drag keeps it on its part (Niulang 0269).
    const kept = keptNow(d.space, d.src.id);
    if (kept && look) after.kept = withLook(kept, after.stroke);
    else if (kept && !kept.flat) (after.kept = kept, after.dragged = true);
    const step: Step = { kind: "replace", before: [before], after: [after], ...(look ? { look } : {}) };
    record(step);
    swap([before], [after], no && ((e) => (unrecord(step), no(e))));
    // Where the drag put it is the store's to say (an undo asks it): a redo doesn't drag again.
    if (after.dragged) (delete after.dragged, delete after.kept);
    const k = d.did.split("\u0001");
    setSelected(`${k[0]}\u0001${k[1]}\u0001${after.stroke.id}`);
  };
  // ---------- Board sketch shapes under Select (D0085 follow-up) ----------

  /** A picked board-sketch shape (not ink): its view, place and shape id, from the surface's id for it. */
  const shapeOf = (did: string | undefined) => {
    const [tid, , rest] = did?.split("\u0001") ?? [];
    if (!tid || !rest?.startsWith(SHAPE)) return undefined;
    const t = drawTargets.get(tid), space = t?.spaces()[0];
    return t?.shapes?.on && space ? { t, space, id: rest.slice(SHAPE.length) } : undefined;
  };
  /** Select: a board shape at a screen point (its mark or edge; with `inside`, anywhere in the outline), on a view whose Board shapes are on. */
  const pickExtra = (at: Pt, reach: number, inside: boolean): string | undefined => {
    for (const t of drawTargets.all()) {
      const space = t.spaces()[0], r = visibleRect(t, D);
      if (!t.shapes?.on || !t.shapes.pick || !space || !r || at.x < r.left || at.x > r.right || at.y < r.top || at.y > r.bottom) continue;
      const id = t.shapes.pick(t.toSpace(space, at.x, at.y), reach / t.pxPerUnit(space), inside);
      if (id) return `${t.id}\u0001${inkSpaceKey(space)}\u0001${SHAPE}${id}`;
    }
    return undefined;
  };
  /** The picked board shape's box, in screen px (the surface's units), for the dashed box. */
  const extraBox = (did: string) => {
    const x = shapeOf(did);
    const b = x && x.t.shapes?.box?.(x.id);
    if (!x || !b) return undefined;
    const a = x.t.toClient(x.space, { x: b.x, y: b.y }), c = x.t.toClient(x.space, { x: b.x + b.w, y: b.y + b.h });
    return a && c ? { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y), w: Math.abs(c.x - a.x), h: Math.abs(c.y - a.y) } : undefined;
  };

  const onMove = (did: string, dx: number, dy: number) => {
    // A board shape: dragged through the design's commands (an outline brings its connectors along); the design's undo.
    const x = shapeOf(did);
    if (x) {
      const o = x.t.toSpace(x.space, 0, 0), q = x.t.toSpace(x.space, dx, dy);
      x.t.shapes?.move?.(x.id, q.x - o.x, q.y - o.y);
      return record({ kind: "design" });
    }
    const d = byDid.get(did);
    if (!d) return;
    // A stroke across places stays where its windows are (Q0030): it moves with them, not on its own.
    if (d.across) return toast("A stroke drawn across windows stays with them: erase it and draw it again to move it.");
    replaceShown(d, (s) => ({
      ...s,
      points: s.points.map((p) => {
        const c = d.t.toClient(d.space, p) ?? { x: 0, y: 0 };
        const q = d.t.toSpace(d.space, c.x + dx, c.y + dy);
        return p.p !== undefined ? { ...q, p: p.p } : q;
      }),
    }), false);
  };
  const setTool = (tool: InkTool) => (setPrefs((p) => ({ ...p, tool, ...(SHAPES.some((x) => x.tool === tool) ? { shape: tool as ShapeTool } : {}) })), setMenu(false), tool !== "select" && setSelected(undefined));
  /** Text pressed again lets go of it: the pen is in hand again (Ben, 2026-12-31). */
  const pressTool = (tool: InkTool) => setTool(tool === "text" && prefs.tool === "text" ? "pen" : tool);
  const setColor = (color: string) => {
    setPrefs((p) => ({ ...p, color, tool: p.tool === "eraser" ? "pen" : p.tool }));
    const d = picked.current ? byDid.get(picked.current) : undefined;
    if (d && d.src.color !== color) replaceShown(d, (s) => ({ ...s, color }), true);
  };
  const deleteSelected = () => {
    const did = picked.current;
    if (!did) return;
    const x = shapeOf(did);
    if (!x) return onErase([did]);
    x.t.shapes?.remove?.(x.id);
    record({ kind: "design" });
    setSelected(undefined);
  };
  /** Draw text under a screen point (topmost first), saved or pending, not a board sketch's. */
  const textAt = (at: Pt): Shown | undefined => {
    const inClip = (d: Shown) => at.x >= d.clip.left && at.x <= d.clip.right && at.y >= d.clip.top && at.y <= d.clip.bottom;
    return [...shownList].reverse().find((d) => !d.sketch && d.src.shape === "text" && inClip(d) && distanceToStroke(at, d.shown) <= 4);
  };
  /** Open Draw text for editing in place, in its own font, colour and size (D0175). */
  const editText = (d: Shown) => {
    const at = d.shown.points[0]!;
    setSelected(undefined);
    setTyping({ at: { x: at.x, y: at.y }, text: d.src.text ?? "", edit: { did: d.did, color: d.src.color, px: d.shown.size ?? TEXT_PX, was: d.src.text ?? "" } });
  };
  /** The mark a saved stroke is in. */
  const markOf = (d: Shown) => ink.find((o) => inkSpaceKey(o.space) === inkSpaceKey(d.space) && o.strokes.some((s) => s.id === d.src.id));
  const nextStep = String(Math.max(0, ...shownList.filter((s) => s.src.shape === "step").map((s) => Number(s.src.text) || 0)) + 1);
  const finishText = (left = false) => {
    const t = typing;
    setTyping(undefined);
    // Shown at once, as every stroke; refused, it goes and its box opens again with the words and why.
    const no = (e: Error) => {
      if (!t) return;
      const why = plainError(e);
      if (gone.current) return lostWords(t.text.trim(), why);
      refused.current.push({ ...t, why, cell, left });
      if (cellNow.current !== cell) toast(`Not saved: “${t.text.trim()}”. ${why} It opens again with the cell it is for.`);
      else if (!drawMode.on) toast(`Not saved: “${t.text.trim()}”. ${why} Turn Draw on to have it back.`);
      setRefusals((n) => n + 1);
    };
    if (t?.edit) {
      // Edited Draw text (D0175): one edit with the editor's provenance, on the design's undo; empty deletes it.
      const d = byDid.get(t.edit.did);
      const text = t.text.trim();
      if (!d) return toast(`Not saved: “${text}”. The drawing it was in isn't there any more.`);
      if (text === (d.src.text ?? "")) return;
      const o = markOf(d);
      if (!o || !store?.editText || store.editsText?.(o) === false) return text ? replaceShown(d, (s) => ({ ...s, text }), true, no) : onErase([d.did]);
      // The undo step is recorded now, not when the reply comes, so an Undo pressed right away takes this edit back.
      const step: Step = { kind: "design" };
      record(step);
      void store.editText(o, d.src, text).catch((e: Error) => {
        unrecord(step);
        no(e);
      });
      return;
    }
    if (!t || !t.text.trim()) return;
    onStroke({ id: newId(), points: [t.at], width: 3, color: prefs.color, tool: "pen", shape: "text", text: t.text.trim(), size: TEXT_PX }, undefined, no);
  };

  // Clear: every drawing in the windows shown, ink and sketches (blocks, board shapes) alike.
  const shownTargets = drawTargets.all().filter((t) => visibleRect(t, D));
  /** The windows on screen in every OS window (main and pop-outs): what's open, for the chat (D0375; batch 37 s7). */
  const openTargets = drawTargets.all().filter((t) => visibleRect(t));
  // A 3D window shown (Niulang's view registers places of type "view"): Shift+D and the In 3D / Flat chips (Q0035, Q0088).
  const has3d = shownTargets.some((t) => t.spaces().some((sp) => sp.type === "view"));
  const switchFlat = (to?: DrawScope) => {
    const r = drawMode.switchFlat(live.current.has3d, to);
    if (typeof r !== "string") toast(r.why);
  };
  const sketchedTargets = shownTargets.filter((t) => t.shapes && ((t.shapes.strokes.length ?? 0) > 0 || t.shapes.hasShapes));
  const inkShown = shownList.filter((s) => !s.sketch);
  // With the places a shown window clears along with its own (the 3D view's other cameras, Niulang D0081).
  const alsoCleared = shownTargets.flatMap((t) => t.clearsAlso?.() ?? []).flatMap((sp) => {
    const g = byPlace.get(inkSpaceKey(sp));
    return g ? g.strokes.filter((s) => !hidden.has(itemKey(g.space, s.id))).map((stroke) => ({ space: g.space, stroke })) : [];
  });
  /** Others' ink, for who may only look: Clear leaves it, and so does the undo after it. */
  const lasting = new Set(ink.filter((o) => store?.erasable?.(o.id) === false).flatMap((o) => o.strokes.map((s) => itemKey(o.space, s.id))));
  const goes = (s: { space: InkSpace; src: Stroke; across?: InkAcross }) => (s.across ? !!across?.available() : !lasting.has(itemKey(s.space, s.src.id)));
  const clearable = [...inkShown, ...alsoCleared.map((s) => ({ space: s.space, src: s.stroke }))].some(goes);
  const clear = () => {
    const items: Item[] = [], mine = inkShown.filter(goes);
    if (mine.length < inkShown.length) toast("Others' drawings stay: you can look here, not change them.");
    const seen = new Set<string>();
    // Strokes across places shown (whole or a piece of them): the whole stroke goes, one step with the rest.
    const acrossGone = [...new Map(mine.filter((s) => s.across).map((s) => [s.across!.id, acrossOnly(s.across!)])).values()];
    if (acrossGone.length) acrossRemove(acrossGone);
    for (const it of [...mine.filter((s) => !s.across).map((s) => ({ space: s.space, stroke: s.src })), ...alsoCleared.filter((s) => goes({ space: s.space, src: s.stroke }))]) {
      const k = itemKey(it.space, it.stroke.id);
      if (!seen.has(k)) (seen.add(k), items.push(it));
    }
    if (items.length) erase(items);
    const steps: Step[] = [...(items.length ? [{ kind: "erase", items } as Step] : []), ...(acrossGone.length ? [{ kind: "acrossErase", list: acrossGone } as Step] : [])];
    if (steps.length) record(steps.length === 1 ? steps[0]! : { kind: "multi", steps });
    for (const t of sketchedTargets) t.shapes?.clear?.();
    setSelected(undefined);
  };

  // ---------- Show the chat ----------

  /** A PNG cropped round the ink in a place (with a margin), at most 1600 px on its long side. */
  const picture = (t: DrawTarget, space: InkSpace, strokes: Stroke[], snap?: { image: CanvasImageSource; rect: DOMRect }): string | undefined => {
    const r = t === appTarget ? new DOMRect(0, 0, W.innerWidth, W.innerHeight) : visibleRect(t);
    if (!r || !strokes.length) return undefined;
    const pts = strokes.flatMap((s) => strokeOutline(s).map((p) => t.toClient(space, p))).filter((p): p is Pt => !!p);
    if (!pts.length) return undefined;
    const k0 = t.pxPerUnit(space), m = 48 + Math.max(...strokes.map((s) => s.width * k0));
    const box = { left: Math.min(...pts.map((p) => p.x)) - m, top: Math.min(...pts.map((p) => p.y)) - m, right: Math.max(...pts.map((p) => p.x)) + m, bottom: Math.max(...pts.map((p) => p.y)) + m };
    // At least 320 × 240 px round the ink, so a short line still shows what it's on.
    for (const [lo, hi, min] of [["left", "right", 320], ["top", "bottom", 240]] as const) {
      const grow = (min - (box[hi] - box[lo])) / 2;
      if (grow > 0) (box[lo] -= grow, box[hi] += grow);
    }
    const c = t.clip?.(space);
    const crop = cut(box, c ? cut(r, c) ?? r : r);
    if (!crop) return undefined;
    const w = crop.right - crop.left, h = crop.bottom - crop.top;
    const k = Math.min(W.devicePixelRatio || 1, 1600 / Math.max(w, h));
    const out = D.createElement("canvas");
    out.width = Math.max(1, Math.round(w * k));
    out.height = Math.max(1, Math.round(h * k));
    const ctx = out.getContext("2d")!;
    // The view's background, then its canvases where they are under the crop, then the ink.
    let bg = "";
    for (let n: Element | null = t.el() ?? null; n && !bg; n = n.parentElement) {
      const b = (n.ownerDocument.defaultView ?? W).getComputedStyle(n).backgroundColor;
      if (b && b !== "transparent" && !/rgba\(.*,\s*0\)$/.test(b)) bg = b;
    }
    ctx.fillStyle = bg || (dark ? "#1b1b1f" : "#ffffff");
    ctx.fillRect(0, 0, out.width, out.height);
    // A captured page (D0146): the picture under the ink.
    if (snap) {
      const i = cut(crop, snap.rect);
      const iw = (snap.image as { width: number }).width, ih = (snap.image as { height: number }).height;
      if (i && iw && ih) {
        const sx = iw / snap.rect.width, sy = ih / snap.rect.height;
        ctx.drawImage(snap.image, (i.left - snap.rect.left) * sx, (i.top - snap.rect.top) * sy, (i.right - i.left) * sx, (i.bottom - i.top) * sy, (i.left - crop.left) * k, (i.top - crop.top) * k, (i.right - i.left) * k, (i.bottom - i.top) * k);
      }
    }
    const canvases = t.under?.() ?? [...(t.el()?.querySelectorAll("canvas") ?? [])];
    for (const cv of canvases) {
      if (root.current?.contains(cv) || !cv.width || !cv.height) continue;
      const cr = cv.getBoundingClientRect();
      const i = cut(crop, cr);
      if (!i || !cr.width || !cr.height) continue;
      const sx = cv.width / cr.width, sy = cv.height / cr.height;
      try {
        ctx.drawImage(cv, (i.left - cr.left) * sx, (i.top - cr.top) * sy, (i.right - i.left) * sx, (i.bottom - i.top) * sy, (i.left - crop.left) * k, (i.top - crop.top) * k, (i.right - i.left) * k, (i.bottom - i.top) * k);
      } catch {
        /* a canvas we may not read: leave it out */
      }
    }
    ctx.setTransform(k, 0, 0, k, -crop.left * k, -crop.top * k);
    for (const s of strokes) drawStroke(ctx, s, (p) => t.toClient(space, p) ?? { x: -1e6, y: -1e6 }, k0, dark);
    return out.toDataURL("image/png").replace(/^data:image\/png;base64,/, "");
  };
  /** The target showing a place now, if any: in this OS window first, else in another (a pop-out's, for the chat). */
  const targetFor = (space: InkSpace): DrawTarget | undefined => {
    const k = inkSpaceKey(space);
    if (isOwnPlace(space)) return appTarget;
    if (space.type === "screen") return nested ? mainTarget : undefined;
    const has = (t: DrawTarget) => t.spaces().some((s) => inkSpaceKey(s) === k);
    return shownTargets.find(has) ?? openTargets.find(has);
  };
  const describePlaceInk = (space: InkSpace, list: InkMark[], t: DrawTarget | undefined): InkDescription =>
    store?.describe ? store.describe(space, list, t) : describeMarks(space, list, shownOf, t?.info?.(space) ?? { name: t?.name(space) ?? placeName(space) });
  const attach = (list: ChatAttachment[]) => chat?.attachInk?.(list);
  /** Pictures of targets that need one taken first (a web page, D0146). */
  const takeSnaps = async () => {
    const snaps = new Map<DrawTarget, { image: CanvasImageSource; rect: DOMRect }>();
    await Promise.all(shownTargets.filter((t) => t.snapshot).map(async (t) => {
      const s = await t.snapshot!().catch(() => undefined);
      if (s) snaps.set(t, s);
    }));
    return snaps;
  };
  /** Per place (by space key): its ink, words, picture and name. */
  const placesFor = (keys: string[], snaps: Map<DrawTarget, { image: CanvasImageSource; rect: DOMRect }>) =>
    keys.flatMap((k) => {
      const g = byPlace.get(k);
      if (!g) return [];
      const t = targetFor(g.space);
      const d = describePlaceInk(g.space, g.marks, t);
      const as = g.space.type === "view" && t ? g.marks.flatMap((o) => fitStrokes(shownOf(o, t.id), o.space, g.space)) : g.strokes;
      const image = t ? picture(t, g.space, as, snaps.get(t)) : undefined;
      const name = d.where.replace(/^on /, "") || (t?.name(g.space) ?? placeName(g.space));
      return [{ g, d, image, name, t }];
    });
  /** One attachment per place; on a 3D view, the raw strokes with their camera too (niulang_draw_read, D0357). */
  const attachmentsFor = (places: ReturnType<typeof placesFor>): ChatAttachment[] => {
    // "One drawing in N places" only for places drawn close together in time (D0375), not everything unseen.
    const drawings = sameDrawing(places.map((p) => ({ key: inkSpaceKey(p.g.space), times: p.g.marks.flatMap((o) => (o.at ? [o.at] : [])) })));
    const words = new Map<string, { together: string; crossing: string }>();
    for (const group of new Set(drawings.values())) {
      const ps = places.filter((p) => group.includes(inkSpaceKey(p.g.space)));
      const w = ps.length > 1 ? { together: `Part of one drawing in ${ps.length} places: ${ps.map((p) => p.name).join(", ")}.`, crossing: inkCrossings(ps.map((p) => ({ name: p.name, strokes: p.g.strokes }))) } : { together: "", crossing: "" };
      for (const p of ps) words.set(inkSpaceKey(p.g.space), w);
    }
    return places.map((p) => {
      const w = words.get(inkSpaceKey(p.g.space));
      return {
        title: `Ink ${p.d.where || `on ${p.name}`}`,
        ...(p.image ? { image: { mediaType: "image/png" as const, data: p.image } } : {}),
        text: [p.d.text || `Ink on ${p.name} (nothing recognisable under it).`, w?.together, w?.crossing, 
          // As kept, not as shown: the agent reads them on the parts where the assembly has them.
          viewStrokesText(p.g.space, p.g.marks.flatMap((o) => fitStrokes(o.strokes, o.space, p.g.space)))].filter(Boolean).join(" "),
        anchors: p.d.anchors,
        overlays: p.g.marks.map((o) => o.id),
      };
    });
  };
  /**
   * What's open (D0375): the places the windows on screen show, and the ones they hold though not shown
   * (`clearsAlso`: the 3D view's other cameras of the open item). Another item's ink, a whiteboard not open: out.
   */
  const scopeKeys = () => new Set([...openTargets.flatMap((t) => t.spaces()), ...openTargets.flatMap((t) => t.clearsAlso?.() ?? [])].map(inkSpaceKey));
  /** My ink for the next message, oldest first: in what's open, not shown yet, kept since the last message (D0375). */
  const freshInk = (shown: Set<string>, since = chatClock.since(PAGE_START)) => {
    const scope = scopeKeys();
    return inkForMessage(ink, { me, shown, shownId, since, inScope: (o) => o.space.type === "screen" || scope.has(inkSpaceKey(o.space)) });
  };
  /** "Shown to the chat" for a stroke across places (Q0030): its id and when it was kept. */
  const acrossShownId = (a: InkAcross) => `across:${a.id}@${a.at}`;
  /** My strokes across places for the next message, oldest first: not shown yet, kept since `since`. */
  const freshAcross = (shown: Set<string>, since = chatClock.since(PAGE_START)) =>
    acrossList.filter((a) => a.origin === "human" && (!me || a.by === me) && !shown.has(acrossShownId(a)) && (!since || a.at >= since));
  /** One attachment per stroke across places: one mark, its places in order, a picture of it whole when it shows whole. */
  const acrossAttachments = (list: InkAcross[]): ChatAttachment[] =>
    list.map((a) => {
      const whole = acrossIsWhole(a, (x) => pieceNow(x)) && a.stroke ? picture(appTarget, SCREEN, [a.stroke]) : undefined;
      return {
        title: `Ink across ${a.anchors.length} places`,
        ...(whole ? { image: { mediaType: "image/png" as const, data: whole } } : {}),
        text: acrossWords(a),
        anchors: a.anchors.flatMap((x) => x.marks),
        // Its id, so showing it again replaces the attachment instead of adding a second (chat-store attachInk).
        overlays: [a.id],
      };
    });
  /** `took`: what the chat answered; what it handed back wasn't shown to it, and that is said. */
  const markShown = (shown: Set<string>, places: ReturnType<typeof placesFor>, acrossSent: InkAcross[] = [], took?: ReturnType<typeof attach>) => {
    const left = new Set(Array.isArray(took) ? took.flatMap((a) => a.overlays ?? []) : []);
    if (left.size) toast("A drawing wasn't added: where it was drawn has moved or isn't in sight, so there is no picture of it. Show it as it was, then Add to chat again.");
    for (const p of places) for (const o of p.g.marks) if (!left.has(o.id)) shown.add(shownId(o));
    for (const a of acrossSent) if (!left.has(a.id)) shown.add(acrossShownId(a));
    saveShown(storageKey, designId, shown, new Set([...ink.map(shownId), ...acrossList.map(acrossShownId)]));
  };
  const showChat = async () => {
    if (!store) return;
    // A stroke let go just before the click may still be on its way to the store (the 18:39 line, D0375): wait for it.
    await settled();
    return talkLive.current.show();
  };
  const showNow = async () => {
    if (!store) return;
    const snaps = await takeSnaps();
    const shown = loadShown(storageKey, designId);
    // The places with ink of mine the chat hasn't seen, in the order they were drawn.
    let keys = [...new Set(freshInk(shown).map((o) => inkSpaceKey(o.space)))];
    let acrossNew = freshAcross(shown);
    // Nothing new: every place on screen with ink (and every stroke across places shown).
    if (!keys.length && !acrossNew.length) {
      keys = [...new Set(inkShown.filter((s) => !s.across).map((s) => inkSpaceKey(s.space)))];
      acrossNew = [...new Map(inkShown.filter((s) => s.across).map((s) => [s.across!.id, s.across!])).values()];
    }
    const places = placesFor(keys, snaps);
    if (acrossNew.length) {
      const took = attach([...attachmentsFor(places), ...acrossAttachments(acrossNew)]);
      return took === false ? undefined : markShown(shown, places, acrossNew, took);
    }
    // Only a board sketch drawn here (Board shapes, D0077): show that.
    if (!places.length) {
      const t = shownTargets.find((x) => x.shapes?.on && x.shapes.strokes.length);
      const sp = t?.spaces()[0];
      if (!t || !sp) return toast("Draw something first, then show it to the chat.");
      const image = picture(t, sp, t.shapes!.strokes);
      attach([{ title: `Sketch on ${t.name(sp)}`, ...(image ? { image: { mediaType: "image/png", data: image } } : {}), text: `A sketch drawn on ${t.name(sp)}${t.shapes!.label ? ` (${t.shapes!.label})` : ""}.`, anchors: [], overlays: [] }]);
      return;
    }
    const took = attach(attachmentsFor(places));
    if (took !== false) markShown(shown, places, [], took);
  };
  /**
   * Releasing the talk key (D0356): the ink of mine the chat hasn't seen, drawn in this visit, for the chat to
   * send with the words at once. Only fresh ink: never the "everything on screen" fallback of Show the chat.
   */
  const collectForTalk = async ({ since }: { since?: string }): Promise<InkForChat | undefined> => {
    if (!store) return undefined;
    const shown = loadShown(storageKey, designId);
    const from = since && since > chatClock.since(PAGE_START) ? since : undefined;
    const keys = [...new Set(freshInk(shown, from).map((o) => inkSpaceKey(o.space)))];
    const acrossNew = freshAcross(shown, from);
    if (!keys.length && !acrossNew.length) return undefined;
    const places = keys.length ? placesFor(keys, await takeSnaps()) : [];
    if (!places.length && !acrossNew.length) return undefined;
    return { attachments: [...attachmentsFor(places), ...acrossAttachments(acrossNew)], commit: () => markShown(loadShown(storageKey, designId), places, acrossNew) };
  };
  const onTheWay = () => pending.length + (store?.saving?.() ?? 0);
  const talkLive = useRef({ collect: collectForTalk, show: showNow, pending: onTheWay });
  talkLive.current = { collect: collectForTalk, show: showNow, pending: onTheWay };
  /** Strokes let go but not back from the store yet: wait for them (at most 3 s), then one more frame for the render. */
  const settled = async () => {
    for (const t0 = performance.now(); talkLive.current.pending() && performance.now() - t0 < 3000;) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 0));
  };
  // One registration per page (the main window's layer); it sees the ink in every OS window (openTargets).
  useEffect(() => (nested ? undefined : inkToChat.register(async (o) => {
    // A stroke let go just before the key (or Send) may still be on its way to the store: wait for it.
    await settled();
    return talkLive.current.collect(o);
  })), [nested]);

  // On a phone Draw's row has no room for "Show the chat", so "Add to chat" stands over it while the chat hasn't seen what was drawn.
  // Leaving Draw puts nothing in the chat (Ben, 2026-12-31: "I might just wanted to show another person viewing live"; Q0126).
  const [, addedNow] = useState(0);
  const addTo = place && drawing ? side.inkTalk : null;
  const toAdd = () => { const shown = loadShown(storageKey, designId); return freshInk(shown).length > 0 || freshAcross(shown).length > 0; };
  const addToChat = addTo && toAdd() ? <button type="button" className="chip ink-to-chat" onPointerDown={(e) => e.stopPropagation()} onClick={() => void showChat().then(() => addedNow((n) => n + 1))} title="A picture of what you drew waits in the chat for your next message">Add to chat</button> : null;

  // ---------- Keys ----------

  // The Draw key works wherever the person is (not while typing); while drawing, undo/redo are the ink's, Escape leaves.
  // The draw tool's letters (batch 18 item 11, Zhinü D0384): while drawing they are its, not the app's.
  const dk = useMemo(() => (drawKeys ?? keymapOf({}, "draw")) as Record<DrawAction, readonly string[]>, [drawKeys]);
  const drawAct = (a: DrawAction) => {
    if (a === "drawUndo") return undoStep();
    if (a === "drawRedo") return redoStep();
    if (a === "drawClear") return clear();
    if (a === "drawSelect") return setTool("select");
    if (a === "drawPen") return setTool("pen");
    if (a === "drawEraser") return setTool("eraser");
    if (a === "drawText") return setTool("text");
    if (a === "drawShapes") {
      const i = SHAPES.findIndex((x) => x.tool === chosen.current.tool);
      return setTool(i >= 0 ? SHAPES[(i + 1) % SHAPES.length]!.tool : chosen.current.shape);
    }
    if (a === "drawDelete") return deleteSelected();
    if (a === "drawShowChat") return void showChat();
    if (a === "drawFaces") return switchFlat();
    const n = Number(a.slice("drawColor".length)) - 1;
    const c = INK_COLORS[n];
    if (c) setColor(c);
  };
  const live = useRef({ undoStep, redoStep, deleteSelected, selected, typing: !!typing, helpOpen: !!keysOff, drawAct, has3d });
  live.current = { undoStep, redoStep, deleteSelected, selected, typing: !!typing, helpOpen: !!keysOff, drawAct, has3d };
  // Named, in the hotkey index (under "Drawing") and on the key strip while drawing (its "drawing" situation).
  // The main window's layer names them once (a pop-out's keys go to its own layer, below).
  useEffect(() => (nested ? undefined : registerCommands((Object.keys(DRAW_ACTIONS) as DrawAction[]).map((a) => ({
    id: `draw.${a}`,
    title: said(DRAW_ACTIONS[a].label).replace(/^(Drawing: |手绘：)/, ""),
    short: DRAW_SHORT[a],
    where: "Drawing",
    words: ["draw", "ink", "sketch"],
    ...(dk[a]?.[0] ? { key: dk[a][0] } : {}),
    strip: DRAW_STRIP.includes(a) ? ["drawing"] : [],
    // In 3D / flat needs a 3D window (Q0035); find a command shows why when there's none.
    ...(a === "drawFaces" ? { disabled: () => (live.current.has3d ? false : "Open a 3D window first (Niulang)") } : {}),
    run: () => { if (!drawMode.on) drawMode.set(true); live.current.drawAct(a); },
  })))), [dk, nested]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (live.current.helpOpen) return;
      const c = comboOf(e);
      const km = keymap;
      // A window that uses plain letters itself (data-own-keys: the interconnect table's D = dispute) keeps them; Ctrl+Alt+P still works there.
      const ownKeys = !c.includes("+") && !!t?.closest?.("[data-own-keys]");
      if (km.ink.includes(c) && !ownKeys) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return drawMode.toggle();
      }
      if (!drawMode.on) return;
      const del = (picked.current || live.current.selected) && (e.key === "Delete" || e.key === "Backspace");
      const act = del ? "delete" : km.undo.includes(c) ? "undo" : km.redo.includes(c) ? "redo" : km.cancel.includes(c) ? "cancel" : undefined;
      if (!act) {
        // The draw tool's own keys (Zhinü D0384), before the app sees them: Niulang's C is Clear here, Chamfer after Done.
        const d = actionIn(dk, c);
        if (!d) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        return live.current.drawAct(d);
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (act === "delete") live.current.deleteSelected();
      else if (act === "undo") live.current.undoStep();
      else if (act === "redo") live.current.redoStep();
      else drawMode.set(false);
    };
    W.addEventListener("keydown", on, true);
    return () => W.removeEventListener("keydown", on, true);
  }, [keymap, dk, W]);
  /** A draw button's key, shown on it as the strip does (Zhinü D0384). Hidden from its accessible name, which stays the
   *  plain word ("Text", "Clear"): the key is in the hotkey index and on the key strip, and screen readers / tests find the button by its word. */
  const kb = (a: DrawAction) => (dk[a]?.[0] ? <kbd aria-hidden>{showCombo(dk[a][0])}</kbd> : null);

  const keys = (a: "undo" | "redo" | "ink") => (keymap[a] ?? []).map(showCombo).join(" / ");
  /** Undo / Redo's tooltip: the draw tool's own keys first (U; R, Shift+U), then the app's (Ctrl+Z; Ctrl+Y, Ctrl+Shift+Z). */
  const both = (d: DrawAction, a: "undo" | "redo") => [...(dk[d] ?? []), ...(keymap[a] ?? [])].map(showCombo).join(" / ");
  const toggles = shownTargets.filter((t) => t.shapes?.label);
  const undo = <button className="mini" onClick={undoStep} title={`Undo (${both("drawUndo", "undo")})`} aria-label="Undo ink">Undo {kb("drawUndo")}</button>;
  const done = <button className="mini" onClick={() => drawMode.set(false)} title={`Stop drawing (Esc${keys("ink") ? ` or ${keys("ink")}` : ""})`}>Done</button>;
  const clipOf = (id: string) => {
    const c = byDid.get(id)?.clip;
    return c && { x: c.left, y: c.top, w: c.right - c.left, h: c.bottom - c.top };
  };

  const swatches = <>
            <span className="sep" />
            {INK_COLORS.map((c, i) => (
              <button key={c} className={`chip ink-swatch${prefs.color === c && prefs.tool !== "eraser" ? " on" : ""}`} aria-pressed={prefs.color === c} aria-label={`Colour ${c === "ink" ? "black" : c}`} title={`${c === "ink" ? "black" : c}${dk[`drawColor${i + 1}` as DrawAction]?.[0] ? ` (${showCombo(dk[`drawColor${i + 1}` as DrawAction][0]!)})` : ""}`} onClick={() => setColor(c)}>
                <span style={{ background: inkColor(c, dark) }} />
              </button>
            ))}
  </>;
  const rest = <>
            <button className="mini" onClick={redoStep} title={`Redo (${both("drawRedo", "redo")})`} aria-label="Redo ink">Redo {kb("drawRedo")}</button>
            {selected && <button className="mini" onClick={deleteSelected} title="Delete the picked drawing (Delete)">Delete</button>}
            {/* Clear asks nothing, also with others' ink on the page: U (or Undo) brings all of it back (Zhinü D0384). */}
            <button className="mini" onClick={clear} disabled={!clearable && !sketchedTargets.length} title="Erase every drawing in the windows shown (on the 3D view: at every camera); Undo brings it back">Clear {kb("drawClear")}</button>
            {agentTools?.(agentInk)}
            {/* Over a 3D window: what a stroke started on it becomes (Q0035, Q0088). */}
            {has3d && (
              <span className="ink-scope" role="group" aria-label="On the 3D window">
                <span className="sep" />
                <button className={`chip${scopeNow === "in3d" ? " on" : ""}`} aria-pressed={scopeNow === "in3d"} onClick={() => switchFlat("in3d")} title="A stroke that starts on the 3D window is in 3D: on the part where it touches it, else hung in space beside it. It turns with the view">In 3D</button>
                <button className={`chip${scopeNow === "flat" ? " on" : ""}`} aria-pressed={scopeNow === "flat"} onClick={() => switchFlat("flat")} title={`The next strokes stay flat over the 3D window, kept with its camera${dk.drawFaces?.[0] ? ` (${showCombo(dk.drawFaces[0])} switches)` : ""}`}>Flat {kb("drawFaces")}</button>
              </span>
            )}
            {toggles.map((t) => (
              <span key={t.id} className="ink-toggles">
                <span className="sep" />
                <button className={`chip ink-shapes${t.shapes!.on ? " on" : ""}`} aria-pressed={t.shapes!.on} onClick={() => t.shapes!.toggle(!t.shapes!.on)} title={t.shapes!.title}>{t.shapes!.label}</button>
                {t.shapes!.on && t.shapes!.extra}
              </span>
            ))}
            <span className="sep" />
            {whiteboards && <button className="mini" onClick={() => whiteboards.open()} disabled={!!whiteboards.disabled} title="Whiteboards: named pages for ideas, anything mixed (blocks, a board, notes, pictures); you and agents draw on them (D0142)" aria-label="Whiteboards">Whiteboards</button>}
            {!addToChat && <button className="primary ink-send" onClick={() => void showChat()} disabled={!inkShown.length && !ink.length && !toggles.some((t) => t.shapes?.on && t.shapes.strokes.length)} title="Attach the places you drew on (a picture of each, cropped round the ink, and what it marks in words) to your next chat message">Show the chat {kb("drawShowChat")}</button>}
  </>;
  const shapeName = SHAPES.find((x) => x.tool === prefs.tool);
  const tools = () => (
          <div className={`ink-tools${phone ? " in-bar" : ""}`} role="toolbar" aria-label="Ink" onPointerDown={(e) => e.stopPropagation()}>
            {/* The tool chips are shared with Zhinü's symbol window (DrawTools, D0507). */}
            <DrawTools<InkTool>
              {...(phone ? { part: "first" as const } : {})}
              tool={prefs.tool}
              onTool={pressTool}
              shapes={SHAPES}
              lastShape={prefs.shape}
              menu={menu}
              onMenu={setMenu}
              pen
              eraser
              keyHint={(t) => kb(({ select: "drawSelect", pen: "drawPen", eraser: "drawEraser", shapes: "drawShapes", text: "drawText" } as const)[t])}
            />
            {phone ? (
              <>
                {/* The colour in use, and behind it the others and everything that finds no room in the row (Q0126). */}
                <button type="button" className={`chip ink-swatch ink-more-button${colours ? " on" : ""}`} aria-haspopup="true" aria-expanded={colours} aria-label={`Colour ${prefs.color === "ink" ? "black" : prefs.color}, shapes, text and more`} onClick={() => setColours(!colours)}>
                  <b className="ink-more-name">{prefs.tool === "text" ? "Text" : shapeName?.short ?? shapeName?.label}</b><span style={{ background: inkColor(prefs.color, dark) }} />▾
                </button>
                {undo}
                {colours && <div className="ink-more" role="group" aria-label="Colours, shapes and more" onClick={(e) => (e.target as Element).closest(".ink-swatch, [role=menuitemradio], .ink-send, [data-tool=text]") && setColours(false)}>
                  {swatches}
                  <DrawTools<InkTool> part="rest" tool={prefs.tool} onTool={pressTool} shapes={SHAPES} lastShape={prefs.shape} menu={menu} onMenu={setMenu} />
                  {rest}
                </div>}
              </>
            ) : <>{swatches}<span className="sep" />{undo}{rest}{done}</>}
          </div>
  );

  // What couldn't be saved stays in sight and is said, drawing or not; and where a drawing goes, before it is made (Q0575).
  const unsaved = nested ? undefined : store?.refused?.(), noticeAt = place && drawing ? side.inkTalk : null;
  const tell = drawing && note && !nested && !ink.some((o) => store?.onPage?.(o.id)) ? note : undefined;
  const notice = unsaved ? (
    <div className="ink-note" role="alert" onPointerDown={(e) => e.stopPropagation()}>
      <span>{unsaved.maybe ? (unsaved.count === 1 ? "1 drawing may not be saved." : `${unsaved.count} drawings may not be saved.`) : unsaved.count === 1 ? "1 drawing isn't saved." : `${unsaved.count} drawings aren't saved.`} {unsaved.why} {unsaved.maybe ? "It stays here." : "It stays here, and only you see it."}</span>
      <button type="button" className="mini primary" onClick={() => void store!.saveAgain!().catch((e: Error) => toast(plainError(e)))}>Try again</button>
      <button type="button" className="mini" onClick={() => void showChat()}>Add to chat</button>
      <button type="button" className="mini" onClick={() => store!.discard!()}>Discard</button>
    </div>
  ) : tell ? <div className="ink-note" role="status"><span>{tell}</span></div> : null;

  return (
    <div className="uink" ref={root} data-window={nested ? "popout" : "main"} data-drawing={drawing ? "on" : "off"} data-scope={scopeNow} data-across={acrossShownText}>
      {!drawing && hasPassive && <canvas ref={passive} className="uink-passive" aria-hidden />}
      <WhoseInk win={W} marks={othersInk} targets={() => drawTargets.all().filter((t) => visibleRect(t, D))} whole={shownList.flatMap((x) => (x.across && isOthers(x.across) ? [{ across: x.across, stroke: x.shown }] : []))} />
      {playing && !nested && (
        <div className="agent-ink-play" role="status" aria-live="polite">
          <span className="dot" aria-hidden />
          An agent is sketching…
          <button className="chip" onClick={() => inkPlayback.skip()} title="Show the whole sketch now">Skip</button>
        </div>
      )}
      {noticeAt ? createPortal(notice, noticeAt) : notice}
      {drawing && (
        <>
          <InkSurface
            toSpace={(x, y) => ({ x, y })}
            toScreen={(p) => p}
            pxPerUnit={1}
            tool={prefs.tool}
            color={prefs.color}
            widthPx={widthOf(prefs.tool)}
            chosen={() => ({ tool: chosen.current.tool, color: chosen.current.color, widthPx: widthOf(chosen.current.tool) })}
            dark={dark}
            strokes={shownList.filter((s) => s.did !== typing?.edit?.did).map((s) => s.shown)}
            clipOf={clipOf}
            onStroke={onStroke}
            onErase={onErase}
            eraseAlso={eraseAlso}
            viewKey={frame}
            onText={(at) => {
              finishText(true);
              // On Draw text already there: open it again (D0175); elsewhere, new words.
              const d = textAt(at);
              if (d) editText(d);
              else setTyping({ at, text: "" });
            }}
            onDouble={(at) => {
              const d = textAt(at);
              if (d) (finishText(true), editText(d));
            }}
            nextStep={nextStep}
            selected={selected}
            onSelect={setSelected}
            onMove={onMove}
            pickExtra={pickExtra}
            extraBox={extraBox}
          />
          <Refused why={typing?.why} at={typing?.at} />
          {typing && (
            <input
              className="ink-text"
              // Opened again by a refusal, it doesn't take the keys from a box the person is typing in now.
              autoFocus={!typing.why || (!typing.left && !D.activeElement?.matches("input, textarea, select, [contenteditable]"))}
              aria-label={typing.edit ? "Edit text" : "Text to write"}
              placeholder={typing.edit ? "Empty deletes it" : "Type, then Enter"}
              value={typing.text}
              size={Math.max(8, typing.text.length + 2)}
              style={{ left: typing.at.x - 7.5, top: typing.at.y - 3.5, color: inkColor(typing.edit?.color ?? prefs.color, dark), fontSize: typing.edit?.px ?? TEXT_PX }}
              onChange={(e) => setTyping({ ...typing, text: e.target.value })}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") finishText();
                else if (e.key === "Escape") setTyping(undefined);
              }}
              onBlur={() => finishText(true)}
              onPointerDown={(e) => e.stopPropagation()}
            />
          )}
          {place ? createPortal(tools(), place) : tools()}
          {addToChat && createPortal(addToChat, addTo!)}
        </>
      )}
    </div>
  );
}
