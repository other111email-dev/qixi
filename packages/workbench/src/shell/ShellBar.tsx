/**
 * The app shell's top bar (batch 10 item 4, D0234), the same in Zhinü and Niulang: Files at the top left, the
 * tool's name (a button that calls the companion when it's on), the tool's own controls, Draw, the tool's
 * windows; then, on the right, Settings, Chat, the theme (System / Light / Dark), and one pill for the connection
 * and whether anything leaves this computer ("local" / "online", batch 26 d5a; batch 22 item O, Zhinü D0437: the
 * session map is a Settings section). Markup and classes are Zhinü's bar as
 * it was (App.tsx before batch 10), so Zhinü looks the same; each tool fills the slots from its manifest.
 */
import { useLineSays } from "../reconnect.ts";
import { closeLostWords, useLostWords, useNotSaved } from "../settings/not-saved.ts";
import { useDrawFirst } from "../ink/draw-mode.ts";
import { usePopoutWindows } from "./popout-windows.ts";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** As @qixi/ui's (not a dependency of this package). */
export type ShellTheme = "system" | "light" | "dark";

export interface ShellToggle {
  on: boolean;
  toggle(): void;
}

export interface ShellBarProps {
  /** The tool's name as shown ("织女 Zhinü", "牛郎 Niulang"). */
  brand: string;
  /** With the companion on: the name is a button that calls it over. */
  companion?: { call(): void; title: string };
  /** `badge`: things waiting in the Files window (Niulang: cells that just arrived, batch 25 review), with its words. */
  files: ShellToggle & { title: string; badge?: { n: number; label: string } };
  /** Right after the name (Zhinü: the design picker and its hidden file input). */
  afterBrand?: ReactNode;
  draw: ShellToggle & { title: string };
  /** The tool's own windows and actions, between Draw and Session map. */
  tools?: ReactNode;
  /**
   * The "what leaves this computer" marker beside the connection (D0437): plain while nothing leaves, a warning
   * when something does; click opens the session map, which is a Settings section now. Shown with the add-on on.
   */
  leaves?: { out: boolean; title: string; open(): void };
  /** Settings (Zhinü D0295, was Features): shown with a live session; `pending`: what agents ask for, and people who ask to join. */
  settings?: ShellToggle & { pending: number };
  chat: ShellToggle;
  theme: { choice: ShellTheme; set(c: ShellTheme): void };
  conn: { mode: string; label: string; title: string };
  /** After the connection (Zhinü: the technician badge, the agents' presence chips). */
  afterConn?: ReactNode;
  status?: string;
  /** Text that isn't saved and came over a reload (D0534): its words, and a way to have it when its file is gone. */
  kept?: { words: string; copy(): void } | undefined;
}

/** Under the bar, on a phone too: no connection, and what to do; or what was kept over a reload. */
/** Under the bar: the connection, and settings that aren't saved. The same above each popped-out window (batch 47 item 7). */
function ConnectionNote({ kept }: Pick<ShellBarProps, "kept">) {
  const lost = useLineSays(), notSaved = useNotSaved(), words = useLostWords(), popouts = usePopoutWindows();
  const notes = (kept?: ShellBarProps["kept"]) => (<>
    {(lost || kept) && (
      <div className="file-note" role="status" data-testid="connection-note">
        {lost && <span>{lost.words}</span>}{" "}
        {lost?.button && <button type="button" className="mini" title={lost.button.title} onClick={lost.button.run}>{lost.button.label}</button>}{" "}
        {kept && <><span>{kept.words}</span>{" "}<button type="button" className="mini" title="Copies this text, for when its file isn't there any more" onClick={kept.copy}>Copy</button></>}
      </div>
    )}
    {notSaved && <div className="file-note" role="alert" data-testid="not-saved">{notSaved}</div>}
    {words.map((x, i) => <div key={i} className="file-note" role="alert" data-testid="lost-words">{x} <button type="button" className="mini" onClick={() => closeLostWords(x)}>Close</button></div>)}
  </>);
  return (<>
    {notes(kept)}
    {(lost || notSaved || words.length > 0) && popouts.map((w, i) => createPortal(<div className="popout-note">{notes()}</div>, w.document.body, `note-${i}`))}
  </>);
}

/**
 * The left group's scroll edge (batch 26 d5a; Ben, 2026-12-04: "use a > to tell bar scrolls"): true while buttons
 * are hidden past the right edge, so a › shows there; clicking it scrolls the group.
 */
function useScrollEdge() {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    const mo = new MutationObserver(() => { for (const c of el.children) ro.observe(c); check(); });
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    el.addEventListener("scroll", check, { passive: true });
    return () => { ro.disconnect(); mo.disconnect(); el.removeEventListener("scroll", check); };
  }, []);
  const scroll = () => ref.current?.scrollBy({ left: Math.max(120, (ref.current.clientWidth * 2) / 3), behavior: "smooth" });
  return { ref, more, scroll };
}

export function ShellBar(p: ShellBarProps) {
  const edge = useScrollEdge(), drawFirst = useDrawFirst();
  const draw = <button data-ink-through className={`icon draw-toggle${p.draw.on ? " on" : ""}`} onClick={p.draw.toggle} aria-pressed={p.draw.on} title={p.draw.title}>Draw</button>;
  // One pill for the connection and what leaves this computer (batch 26 d5a; Ben, 2026-12-04: "combine "Live Ben" and
  // "Something leaves this computer" into one pill, and that brings you to session map"; words, not emoji: ""local" /
  // "online" i think that's way more clear").
  const where = p.leaves ? (p.leaves.out ? "online" : "local") : undefined;
  return (<>
    <header className="bar">
      {/* The left group scrolls sideways when it doesn't fit, so the right group stays on the first row (batch 22 bar polish);
          a › at its edge says so (batch 26 d5a). */}
      <div className="bar-left-wrap">
      <div className="bar-left" ref={edge.ref}>
      {drawFirst && draw}
      <button className={`icon${p.files.on ? " on" : ""}`} onClick={p.files.toggle} aria-label="Show files" aria-pressed={p.files.on} title={p.files.badge?.n ? `${p.files.title}. ${p.files.badge.label}` : p.files.title}>Files{p.files.badge?.n ? <sup className="badge" aria-label={p.files.badge.label} data-testid="files-badge">{p.files.badge.n}</sup> : null}</button>
      {/* The companion (Zhinü D0131, D0147): with its add-on on, the name calls it over (no extra header width). */}
      {p.companion ? (
        <button className="brand brand-button" onClick={p.companion.call} title={p.companion.title} aria-label="Companion">{p.brand}</button>
      ) : (
        <strong className="brand">{p.brand}</strong>
      )}
      {p.afterBrand}
      {!drawFirst && draw}
      {p.tools}
      </div>
      {edge.more && <button type="button" className="bar-more" onClick={edge.scroll} aria-label="More buttons: scroll the bar" title="More buttons this way: the bar scrolls">›</button>}
      </div>
      {/* The right side (D0437): settings, chat, the theme, the connection; the work is on the left. */}
      <div className="bar-right" role="group" aria-label="Settings, chat and connection">
      {p.settings && (
        <button className={`icon${p.settings.on ? " on" : ""}`} onClick={p.settings.toggle} aria-pressed={p.settings.on} aria-label="Settings" title="Settings: add-ons, chat and models, hotkeys, display, the companion, the knowledge base (Zhinü D0295)">
          Settings{p.settings.pending ? <sup className="badge" aria-label={`${p.settings.pending} requests waiting`}>{p.settings.pending}</sup> : null}
        </button>
      )}
      <button className={`icon${p.chat.on ? " on" : ""}`} onClick={p.chat.toggle} aria-pressed={p.chat.on} title="Chat with an AI agent">Chat</button>
      <select value={p.theme.choice} onChange={(e) => p.theme.set(e.target.value as ShellTheme)} aria-label="Theme" title="Theme">
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
      {p.leaves ? (
        <button
          type="button"
          className={`conn conn-${p.conn.mode} conn-pill${p.leaves.out ? " out" : ""}`}
          onClick={p.leaves.open}
          title={`${p.conn.title}. ${p.leaves.title}. Click: the session map`}
          aria-label={`${p.conn.label}, ${where}. What leaves this computer: open the session map in Settings`}
        >
          <i className="conn-dot" aria-hidden />
          {p.conn.label}
          <span className="conn-where">{where}</span>
        </button>
      ) : (
        <span className={`conn conn-${p.conn.mode}`} title={p.conn.title}>{p.conn.mode === "live" && <i className="conn-dot" aria-hidden />}{p.conn.label}</span>
      )}
      {p.afterConn}
      {p.status ? <span className="status">{p.status}</span> : null}
      </div>
    </header>
    <ConnectionNote kept={p.kept} />
  </>);
}
