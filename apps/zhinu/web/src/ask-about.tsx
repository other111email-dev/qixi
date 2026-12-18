/**
 * "Ask about this" (D0165): right-click a mark (an agent's highlight or note,
 * an ERC marker, a probe, a proposal, a comment, ink), a part, pin, net or
 * wire, or a table row, and the chat's input gets a reference chip for it,
 * e.g. "⟨ERC: pin not connected (SW_MAIN.BR)⟩". Nothing is sent: the person
 * types the question. The message then carries what the chip stands for
 * (kind, id, text, anchor, who made it) as a text attachment, so the agent
 * can find it; with no model, `/why` answers what plain code knows about it.
 *
 * Speak-while-drawing (item 28) puts its stroke chips in the input the same way.
 */
import type { Anchor, ChatAttachment } from "@zhinu/core";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type RefKind =
  | "ERC"
  | "agent highlight"
  | "agent note"
  | "note"
  | "comment"
  | "probe"
  | "proposal"
  | "ink"
  | "agent ink"
  | "out of date"
  | "part"
  | "library part"
  | "pin"
  | "net"
  | "wire"
  | "interconnect row"
  | "table row"
  | "item";

/** What a chip stands for. */
export interface ChatRef {
  /** The item's own id: overlay uuid, comment uuid, ERC marker id, proposal id, row id, part uuid… */
  id: string;
  kind: RefKind;
  /** The chip's words, short ("ERC: pin not connected (SW_MAIN.BR)", "R4"). */
  label: string;
  /** Everything it says, in full. */
  text: string;
  anchor?: Anchor;
  /** Who made it: "AI · claude-opus-5-5", "Ben", "Zhinü ERC". */
  by?: string;
}

const clip = (s: string, n = 60) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

/** "⟨R4⟩", "⟨agent note: Sender is a 2-terminal rheostat…⟩" */
export const chipOf = (r: Pick<ChatRef, "label">) => `⟨${clip(r.label, 70)}⟩`;

/** A label for a ref: kind first unless it's the thing's own name (a part, a net). */
export const refLabel = (kind: RefKind, text: string) => (kind === "part" || kind === "pin" ? clip(text) : kind === "net" ? `net ${clip(text)}` : `${kind}: ${clip(text, 56)}`);

/** What the agent gets for a chip: words only, no picture (D0165). */
export function refAttachment(r: ChatRef): ChatAttachment {
  return {
    title: `Reference ${chipOf(r)}`,
    text: [`The person points at this ${r.kind}${r.by ? `, made by ${r.by}` : ""} (id ${r.id}):`, r.text].join("\n"),
    anchors: r.anchor ? [r.anchor] : [],
  };
}

// ---------- The chips waiting in the chat's input (lives outside the panel, which may be closed) ----------

let refs: ChatRef[] = [];
/** Text to put in the input next time it renders (chips, a spoken transcript). */
let insert = "";
let version = 0;
const fns = new Set<() => void>();
const emit = () => (version++, fns.forEach((f) => f()));

export const askStore = {
  get refs() {
    return refs;
  },
  get version() {
    return version;
  },
  subscribe(f: () => void) {
    fns.add(f);
    return () => void fns.delete(f);
  },
  /** Take the text waiting to go into the input (the input calls this). */
  takeInsert(): string {
    const t = insert;
    insert = "";
    return t;
  },
  /** Refs to go with the next message, without words in the input (a spoken message sent at once, D0356). */
  add(list: ChatRef[]) {
    refs = [...refs, ...list.filter((r) => !refs.some((x) => x.id === r.id && x.kind === r.kind))].slice(-12);
    emit();
  },
  remove(r: ChatRef) {
    refs = refs.filter((x) => x !== r);
    emit();
  },
  /** The chips to send with a message: those whose words are still in it; all are cleared. */
  take(text: string): ChatRef[] {
    const out = refs.filter((r) => text.includes(chipOf(r)));
    refs = [];
    emit();
    return out;
  },
  clear() {
    refs = [];
    emit();
  },
};

/**
 * Put chips (and words around them) into the chat's input, focus it, and open the chat (D0165).
 * `text` defaults to the chips one after another; a ref already waiting isn't added twice.
 */
export function askInChat(list: ChatRef[], text?: string): void {
  const fresh = list.filter((r) => !refs.some((x) => x.id === r.id && x.kind === r.kind));
  refs = [...refs, ...fresh].slice(-12);
  insert += (insert ? " " : "") + (text ?? list.map(chipOf).join(" "));
  emit();
  window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "chat" }));
}

// ---------- The small right-click menu ----------

export interface MenuItem {
  label: string;
  run(): void;
  disabled?: boolean;
  /** A submenu ("Mark ▸", D0518): shown beside the entry; `run` is then unused. */
  items?: MenuItem[];
}

/** A right-click menu (shared `.ctx-menu` look): "Ask about this" first, then whatever else the place offers. */
export function AskMenu({ x, y, title, ask, items = [], onClose }: { x: number; y: number; title?: string; ask?: ChatRef | ChatRef[]; items?: MenuItem[]; onClose: () => void }) {
  // Registered once, `onClose` read through a ref (n4): a parent that re-renders while a key is being handled (the
  // layout editor's own Escape) would otherwise swap the listener mid-event, and the new one isn't called for it.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // The open submenu's close (fix C): Escape or ← closes only it, as in any menu. Handled here, in the one capturing
  // listener, since it hears keys before React does; and stopped, so the layout editor doesn't act on them too.
  const subClose = useRef<(() => void) | null>(null);
  useEffect(() => {
    const close = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.(".ask-menu")) closeRef.current();
    };
    const key = (e: KeyboardEvent) => {
      const inSub = (e.target as Element | null)?.closest?.(".ask-menu-sub");
      if (subClose.current && (e.key === "Escape" || (inSub && e.key === "ArrowLeft"))) {
        e.preventDefault();
        e.stopPropagation();
        return subClose.current();
      }
      if (e.key === "Escape") return closeRef.current();
      // ↑ / ↓ move between the entries of the menu (or submenu) that has the focus.
      const list = (e.target as Element | null)?.closest?.(".ask-menu-sub, .ask-menu");
      if (list && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        e.stopPropagation();
        moveFocus(list, e.target as Element, e.key === "ArrowDown" ? 1 : -1);
      }
    };
    // On the window, capturing: the layout editor takes its keys there and stops them going on, so a listener on the
    // document never heard Escape over the layout; one on the window itself still does.
    const win = document.defaultView ?? window;
    document.addEventListener("pointerdown", close, true);
    win.addEventListener("keydown", key, true);
    return () => (document.removeEventListener("pointerdown", close, true), win.removeEventListener("keydown", key, true));
  }, []);
  const asks = ask ? (Array.isArray(ask) ? ask : [ask]) : [];
  const named = (r: ChatRef) => r.kind === "part" || r.kind === "net" || r.kind === "pin";
  const all: MenuItem[] = [
    ...asks.map((r, i) => ({ label: named(r) ? `Ask about ${clip(r.label, 30)}` : i === 0 ? "Ask about this" : `Ask about this ${r.kind}`, run: () => askInChat([r]) })),
    ...items,
  ];
  return createPortal(
    <div className="ctx-menu ask-menu" role="menu" aria-label={title ?? "Menu"} style={{ left: Math.max(4, Math.min(x, window.innerWidth - 240)), top: Math.max(4, Math.min(y, window.innerHeight - 40 - all.length * 32)) }}>
      {title && <div className="menu-label">{clip(title, 48)}</div>}
      {all.map((it) => (it.items ? <SubMenu key={it.label} item={it} onClose={onClose} closeRef={subClose} /> : (
        <button key={it.label} role="menuitem" type="button" onClick={() => (onClose(), it.run())}>
          {it.label}
        </button>
      )))}
    </div>,
    document.body,
  );
}

/** Focus the next (`dir` 1) or previous enabled entry of a menu, round the ends; a submenu's entries aren't the menu's. */
function moveFocus(list: Element, from: Element, dir: 1 | -1): void {
  const own = [...list.querySelectorAll<HTMLButtonElement>("button[role=menuitem]:not(:disabled)")].filter((b) => b.closest(".ask-menu-sub, .ask-menu") === list);
  if (!own.length) return;
  const i = own.indexOf(from as HTMLButtonElement);
  own[i < 0 ? (dir > 0 ? 0 : own.length - 1) : (i + dir + own.length) % own.length]!.focus();
}

/**
 * An entry with a submenu (Mark ▸, D0518): hover, click, Enter or → opens it beside the entry, ← or Escape closes it.
 * The submenu is inside the menu's element, so a click in it counts as inside the menu.
 */
function SubMenu({ item, onClose, closeRef }: { item: MenuItem; onClose: () => void; closeRef: { current: (() => void) | null } }) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  const btn = useRef<HTMLButtonElement>(null);
  // While open, the menu's key listener closes it (Escape, ←), giving the focus back to its entry.
  useEffect(() => {
    if (!at) return;
    const shut = () => (setAt(undefined), btn.current?.focus());
    closeRef.current = shut;
    return () => void (closeRef.current === shut && (closeRef.current = null));
  }, [!!at]);
  const first = useRef<HTMLButtonElement>(null);
  // Closing waits a moment, so the pointer can cross to the submenu on a slant without it closing on the way.
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stay = () => clearTimeout(closing.current);
  const leave = () => (stay(), (closing.current = setTimeout(() => setAt(undefined), 250)));
  useEffect(() => stay, []);
  const open = (focus = false) => {
    stay();
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const n = item.items?.length ?? 0;
    const left = r.right + 200 + 4 > window.innerWidth ? Math.max(4, r.left - 196) : r.right - 4;
    setAt({ x: left, y: Math.max(4, Math.min(r.top - 4, window.innerHeight - 16 - n * 32)) });
    if (focus) setTimeout(() => first.current?.focus(), 0);
  };
  return (
    <div className="menu-sub-wrap" onMouseLeave={leave} onMouseEnter={stay}>
      <button ref={btn} role="menuitem" type="button" aria-haspopup="menu" aria-expanded={!!at} onMouseEnter={() => open()} onClick={() => (at ? setAt(undefined) : open(true))}
        onKeyDown={(e) => (e.key === "ArrowRight" || e.key === "Enter") && (e.preventDefault(), open(true))}>
        {item.label}<span className="menu-sub-arrow" aria-hidden>▸</span>
      </button>
      {at && (
        <div className="ctx-menu ask-menu-sub" role="menu" aria-label={item.label} style={{ left: at.x, top: at.y }}>
          {item.items!.map((s, i) => (
            <button key={s.label} ref={i === 0 ? first : undefined} role="menuitem" type="button" disabled={s.disabled} onClick={() => (onClose(), s.run())}>
              {s.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
